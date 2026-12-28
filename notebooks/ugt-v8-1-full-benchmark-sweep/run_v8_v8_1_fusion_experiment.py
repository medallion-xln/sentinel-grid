#!/usr/bin/env python3
"""
Sentinel Grid — UGT v8 + UGT v8.1 Fusion Experiment (Zero Retraining!)
======================================================================
Compares 3 fusion methods head-to-head against standalone UGT v8 and UGT v8.1 on:
  - Official Solomon 25 VRPTW (Raw & +LS)
  - Official Taillard 15x15 JSSP (Raw & +LS)
  - 5 Millennium Prize Computational Proxies (Raw & +LS)

Methods tested:
  1. Option 1 (Weight Soup 50/50):   W = 0.5 * W_v8 + 0.5 * W_v8.1 (single 2 MB model)
  2. Option 2A (Equal Ensemble):     0.5 * zscore(sc_v8) + 0.5 * zscore(sc_v8.1)
  3. Option 2B (Confidence Ensemble): inverse-entropy weighted combination of zscore(sc_v8) & zscore(sc_v8.1)
"""
import json, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "ugt-v8-1-full-benchmark-sweep"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(REPO / "notebooks" / "official-or-benchmarks"))
import run_official_taillard_solomon as ob  # noqa: E402
import run_ugt_plus_local_search as orls  # noqa: E402

sys.path.insert(0, str(REPO / "notebooks" / "millennium-computational-proxies"))
import run_millennium_benchmarks as mb  # noqa: E402
import run_millennium_hybrid_vs_solvers as mhs  # noqa: E402

DEVICE = ob.DEVICE


def load_ckpt(rel_path):
    mdl = mb.u8.UniversalGraphTransformerV6().to(DEVICE)
    sd = torch.load(REPO / rel_path, map_location=DEVICE, weights_only=True)
    mdl.load_state_dict(sd)
    mdl.eval()
    return mdl, sd


def build_weight_soup(sd_a, sd_b, alpha=0.5):
    mdl = mb.u8.UniversalGraphTransformerV6().to(DEVICE)
    soup = {}
    for k in sd_a:
        if torch.is_floating_point(sd_a[k]):
            soup[k] = alpha * sd_a[k] + (1.0 - alpha) * sd_b[k]
        else:
            soup[k] = sd_a[k]
    mdl.load_state_dict(soup)
    mdl.eval()
    return mdl


class DualUGTEnsemble(nn.Module):
    def __init__(self, m8, m81, mode="equal"):
        super().__init__()
        self.m8 = m8
        self.m81 = m81
        self.mode = mode

    def _zscore_valid(self, sc, am):
        # sc: (B, M), am: (B, M) bool mask of valid actions
        out = sc.clone()
        for b in range(sc.shape[0]):
            mask = am[b].bool()
            vals = sc[b, mask]
            if vals.numel() > 1:
                std = vals.std(unbiased=False).clamp(min=1e-6)
                out[b, mask] = (vals - vals.mean()) / std
            out[b, ~mask] = -1e9
        return out

    @torch.no_grad()
    def forward(self, nf, ef, pm, am):
        sc8, aux8 = self.m8(nf, ef, pm, am)
        sc81, _ = self.m81(nf, ef, pm, am)
        z8 = self._zscore_valid(sc8, am)
        z81 = self._zscore_valid(sc81, am)
        if self.mode == "equal":
            comb = 0.5 * z8 + 0.5 * z81
        else:
            # Confidence-weighted: higher softmax peak / lower entropy -> higher weight
            comb = torch.full_like(z8, -1e9)
            for b in range(z8.shape[0]):
                mask = am[b].bool()
                p8 = torch.softmax(z8[b, mask], dim=0)
                p81 = torch.softmax(z81[b, mask], dim=0)
                # Confidence = 1 - normalized entropy in [0, 1]
                k = max(2, int(mask.sum().item()))
                max_h = float(np.log(k))
                c8 = max(0.05, 1.0 - float(-(p8 * p8.clamp(min=1e-9).log()).sum().item()) / max_h)
                c81 = max(0.05, 1.0 - float(-(p81 * p81.clamp(min=1e-9).log()).sum().item()) / max_h)
                w8 = c8 / (c8 + c81)
                comb[b, mask] = w8 * z8[b, mask] + (1.0 - w8) * z81[b, mask]
        return comb, aux8


def eval_model(name, mdl):
    t0 = time.time()
    # 1. Official Solomon 25
    sol_raw_gaps, sol_ls_gaps = [], []
    for inst, bks in ob.SOLOMON25_BKS.items():
        cap, depot, custs = ob.parse_solomon(ob.DATA / f"solomon25_{inst}.txt")
        r_raw = orls.solomon_construct_routes(cap, depot, custs, policy="ugt", mdl=mdl)
        d_raw = sum(orls.eval_route(r, depot, custs, cap)[1] for r in r_raw)
        d_ls, _ = orls.vrptw_route_swap_local_search(r_raw, depot, custs, cap)
        sol_raw_gaps.append(100.0 * (d_raw - bks) / bks)
        sol_ls_gaps.append(100.0 * (d_ls - bks) / bks)

    # 2. Official Taillard 15x15
    tai_raw_gaps, tai_ls_gaps = [], []
    for inst, bks in ob.TAILLARD_BKS.items():
        nj, nm, jobs = ob.parse_taillard(ob.DATA / f"{inst}.txt")
        o_raw = orls.jssp_construct_mach_orders(nj, nm, jobs, policy="ugt", mdl=mdl)
        mk_raw, _ = orls.jssp_eval_schedule(nj, nm, jobs, o_raw)
        mk_ls = orls.jssp_critical_swap_search(nj, nm, jobs, o_raw)
        tai_raw_gaps.append(100.0 * (mk_raw - bks) / bks)
        tai_ls_gaps.append(100.0 * (mk_ls - bks) / bks)

    # 3. 5 Millennium Proxies (50 seeds each)
    rng = np.random.default_rng(20261228)
    seeds = list(range(6000, 6050))
    mil = {}

    # 3-SAT
    sr, sl = [], []
    for s in seeds:
        env = mb.Random3SATEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        sr.append(env.score())
        sc_ls, _ = mhs.walksat_polish(env.clauses, env.n, env.assign, steps=60, p_noise=0.35, rng=rng)
        sl.append(sc_ls)
    mil["3sat"] = {"raw": round(float(np.mean(sr)), 3), "ls": round(float(np.mean(sl)), 3)}

    # Vertex Cover
    sr, sl = [], []
    for s in seeds:
        env = mb.MinVertexCoverEnv(s)
        done = False
        while not done:
            (nf, ef, pm, am), _ = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        sr.append(env.score())
        sc_ls, _ = mhs.vc_local_search(env.adj, env.in_vc)
        sl.append(sc_ls)
    mil["vertex_cover"] = {"raw": round(float(np.mean(sr)), 3), "ls": round(float(np.mean(sl)), 3)}

    # 3-Coloring
    sr, sl = [], []
    for s in seeds:
        env = mb.Graph3ColorEnv(s)
        done = False
        while not done:
            (nf, ef, pm, am), _ = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        sr.append(env.score())
        sl.append(mhs.color_local_search(env.adj, env.color, steps=60, rng=rng))
    mil["3coloring"] = {"raw": round(float(np.mean(sr)), 3), "ls": round(float(np.mean(sl)), 3)}

    # Spin-Glass
    sr, sl = [], []
    for s in seeds:
        env = mb.LatticeSpinGlassEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        sr.append(env.score())
        sl.append(mhs.spin_local_search(env.J, env.spin, rng=rng, restarts=2))
    mil["spin_glass"] = {"raw": round(float(np.mean(sr)), 3), "ls": round(float(np.mean(sl)), 3)}

    # Navier-Stokes Flow
    sr, sl = [], []
    for s in seeds:
        env = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        sr.append(env.score())

        env_ul = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env_ul.to_graph()
            top3 = mhs.ugt_topk_actions(mdl, nf, ef, pm, am, env_ul.n, k=3)
            best_a, best_c = top3[0], 1e18
            for a1 in top3:
                for a2 in top3:
                    c = mhs.flow_2step_cost(env_ul, env_ul.u, a1, a2)
                    if c < best_c:
                        best_c, best_a = c, a1
            done = env_ul.step(best_a)
        sl.append(env_ul.score())
    mil["flow"] = {"raw": round(float(np.mean(sr)), 3), "ls": round(float(np.mean(sl)), 3)}

    rec = {
        "solomon_raw_gap": round(float(np.mean(sol_raw_gaps)), 2),
        "solomon_ls_gap": round(float(np.mean(sol_ls_gaps)), 2),
        "taillard_raw_gap": round(float(np.mean(tai_raw_gaps)), 2),
        "taillard_ls_gap": round(float(np.mean(tai_ls_gaps)), 2),
        "millennium": mil,
        "sec": round(time.time() - t0, 1),
    }
    print(
        f"  [{name:18s}] Sol={rec['solomon_raw_gap']:5.2f}%->{rec['solomon_ls_gap']:5.2f}% | "
        f"Tai={rec['taillard_raw_gap']:5.2f}%->{rec['taillard_ls_gap']:5.2f}% | "
        f"3SAT={mil['3sat']['raw']:5.2f}/{mil['3sat']['ls']:5.2f} | "
        f"VC={mil['vertex_cover']['raw']:6.3f}/{mil['vertex_cover']['ls']:6.3f} | "
        f"3Col={mil['3coloring']['raw']:6.3f}/{mil['3coloring']['ls']:5.3f} | "
        f"Spin={mil['spin_glass']['raw']:5.2f}/{mil['spin_glass']['ls']:5.2f} | "
        f"Flow={mil['flow']['raw']:7.1f}/{mil['flow']['ls']:7.1f} ({rec['sec']}s)",
        flush=True,
    )
    return rec


def main():
    t0 = time.time()
    m8, sd8 = load_ckpt("notebooks/universal-graph-transformer-v8/universal_gt_v8.pt")
    m81, sd81 = load_ckpt("notebooks/universal-graph-transformer-v8-1/universal_gt_v8_1.pt")

    soup = build_weight_soup(sd8, sd81, alpha=0.5)
    ens_eq = DualUGTEnsemble(m8, m81, mode="equal")
    ens_conf = DualUGTEnsemble(m8, m81, mode="confidence")

    print("=== UGT v8 + UGT v8.1 FUSION EXPERIMENT (ZERO RETRAINING) ===", flush=True)
    res = {
        "option1_weight_soup_50_50": eval_model("WeightSoup-50/50", soup),
        "option2a_equal_ensemble": eval_model("Equal-Ensemble", ens_eq),
        "option2b_conf_ensemble": eval_model("Conf-Ensemble", ens_conf),
        "elapsed_sec": round(time.time() - t0, 1),
    }
    (OUT / "v8_v8_1_fusion_results.json").write_text(json.dumps(res, indent=2))
    print(f"\nDONE in {res['elapsed_sec']}s -> {OUT / 'v8_v8_1_fusion_results.json'}", flush=True)


if __name__ == "__main__":
    main()
