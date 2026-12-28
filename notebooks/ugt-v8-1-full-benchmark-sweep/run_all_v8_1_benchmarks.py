#!/usr/bin/env python3
"""
Sentinel Grid — Full Benchmark Sweep for Latest Model: UGT v8.1 (Annealed, Zero Retraining)
===========================================================================================
Re-runs ALL Python benchmark suites with frozen universal_gt_v8_1.pt and compares head-to-head
against frozen UGT v8, classical heuristics, standard domain solvers, and exact optima:
  Suite A: Official Published OR Benchmarks (Unmodified Taillard ta01-ta10 15x15 + Solomon 25)
           — Raw Zero-Shot AND + Lightweight Local Search
  Suite B: 5 Millennium Prize Computational Proxies (P vs NP, Yang-Mills, Navier-Stokes)
           — Raw Zero-Shot AND + Fast Local Search vs. Greedy+LS & Standard Solvers
  Suite C: 10-Benchmark External Graph-Proxy + NoImm Ablation (loaded from v8.1 audit JSON)
"""
import importlib.util, json, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "ugt-v8-1-full-benchmark-sweep"
OUT.mkdir(parents=True, exist_ok=True)

# Load official OR + local search modules
sys.path.insert(0, str(REPO / "notebooks" / "official-or-benchmarks"))
import run_official_taillard_solomon as ob  # noqa: E402
import run_ugt_plus_local_search as orls  # noqa: E402

# Load Millennium proxy + hybrid modules
sys.path.insert(0, str(REPO / "notebooks" / "millennium-computational-proxies"))
import run_millennium_benchmarks as mb  # noqa: E402
import run_millennium_hybrid_vs_solvers as mhs  # noqa: E402

DEVICE = ob.DEVICE


def load_ugt_v8_1():
    mdl = mb.u8.UniversalGraphTransformerV6().to(DEVICE)
    ckpt = REPO / "notebooks/universal-graph-transformer-v8-1/universal_gt_v8_1.pt"
    mdl.load_state_dict(torch.load(ckpt, map_location=DEVICE, weights_only=True))
    mdl.eval()
    return mdl


def run_suite_a_official_or(mdl):
    print("\n=== SUITE A: OFFICIAL PUBLISHED OR BENCHMARKS (UGT v8.1 — ZERO RETRAINING) ===", flush=True)
    # 1. Solomon 25-Customer VRPTW (C101..RC201)
    sol_rows = []
    for name, bks in ob.SOLOMON25_BKS.items():
        cap, depot, custs = ob.parse_solomon(ob.DATA / f"solomon25_{name}.txt")
        r_raw = orls.solomon_construct_routes(cap, depot, custs, policy="ugt", mdl=mdl)
        d_raw = round(sum(orls.eval_route(r, depot, custs, cap)[1] for r in r_raw), 2)
        d_ls, v_ls = orls.vrptw_route_swap_local_search(r_raw, depot, custs, cap)
        g_raw = 100.0 * (d_raw - bks) / bks
        g_ls = 100.0 * (d_ls - bks) / bks
        sol_rows.append({
            "instance": name, "bks": bks,
            "v8_1_raw_dist": round(d_raw, 2), "v8_1_raw_gap_pct": round(g_raw, 2),
            "v8_1_ls_dist": round(d_ls, 2), "v8_1_ls_veh": int(v_ls), "v8_1_ls_gap_pct": round(g_ls, 2),
        })
        print(f"  Solomon {name:5s} (BKS={bks:6.1f}) | v8.1 Raw={d_raw:6.1f} (+{g_raw:5.2f}%) | v8.1+LS={d_ls:6.1f} ({v_ls}v, +{g_ls:5.2f}%)", flush=True)

    # 2. Taillard 15x15 JSSP (ta01..ta10)
    tai_rows = []
    for name, bks in ob.TAILLARD_BKS.items():
        n_jobs, n_mach, jobs = ob.parse_taillard(ob.DATA / f"{name}.txt")
        o_raw = orls.jssp_construct_mach_orders(n_jobs, n_mach, jobs, policy="ugt", mdl=mdl)
        mk_raw, _ = orls.jssp_eval_schedule(n_jobs, n_mach, jobs, o_raw)
        mk_ls = orls.jssp_critical_swap_search(n_jobs, n_mach, jobs, o_raw)
        g_raw = 100.0 * (mk_raw - bks) / bks
        g_ls = 100.0 * (mk_ls - bks) / bks
        tai_rows.append({
            "instance": name, "bks": bks,
            "v8_1_raw_mk": int(mk_raw), "v8_1_raw_gap_pct": round(g_raw, 2),
            "v8_1_ls_mk": int(mk_ls), "v8_1_ls_gap_pct": round(g_ls, 2),
        })
        print(f"  Taillard {name:4s} (BKS={bks:4d}) | v8.1 Raw={mk_raw:4d} (+{g_raw:5.2f}%) | v8.1+LS={mk_ls:4d} (+{g_ls:5.2f}%)", flush=True)

    sol_raw_avg = round(float(np.mean([r["v8_1_raw_gap_pct"] for r in sol_rows])), 2)
    sol_ls_avg = round(float(np.mean([r["v8_1_ls_gap_pct"] for r in sol_rows])), 2)
    tai_raw_avg = round(float(np.mean([r["v8_1_raw_gap_pct"] for r in tai_rows])), 2)
    tai_ls_avg = round(float(np.mean([r["v8_1_ls_gap_pct"] for r in tai_rows])), 2)
    print(f"  >> OFFICIAL SUMMARY: Solomon Raw=+{sol_raw_avg}% | Solomon+LS=+{sol_ls_avg}% | Taillard Raw=+{tai_raw_avg}% | Taillard+LS=+{tai_ls_avg}%", flush=True)
    return {
        "solomon_25": {"avg_raw_gap_pct": sol_raw_avg, "avg_ls_gap_pct": sol_ls_avg, "instances": sol_rows},
        "taillard_15x15": {"avg_raw_gap_pct": tai_raw_avg, "avg_ls_gap_pct": tai_ls_avg, "instances": tai_rows},
    }


def run_suite_b_millennium(mdl):
    print("\n=== SUITE B: 5 MILLENNIUM PRIZE COMPUTATIONAL PROXIES (UGT v8.1 — ZERO RETRAINING) ===", flush=True)
    rng = np.random.default_rng(20261228)
    seeds = list(range(6000, 6050))
    res = {}

    # 1. 3-SAT
    s_raw, s_ls = [], []
    for s in seeds:
        env = mb.Random3SATEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        s_raw.append(env.score())
        sc_ls, _ = mhs.walksat_polish(env.clauses, env.n, env.assign, steps=60, p_noise=0.35, rng=rng)
        s_ls.append(sc_ls)
    res["1_p_vs_np_3sat"] = {
        "v8_1_raw": round(float(np.mean(s_raw)), 3),
        "v8_1_plus_ls": round(float(np.mean(s_ls)), 3),
        "v8_1_ls_exact_pct": round(float(100.0 * np.mean(np.array(s_ls) >= 99.999)), 1),
    }

    # 2. Min Vertex Cover
    s_raw, s_ls, s_opt = [], [], []
    for s in seeds:
        env = mb.MinVertexCoverEnv(s)
        done = False
        while not done:
            (nf, ef, pm, am), _ = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        s_raw.append(env.score())
        sc_ls, _ = mhs.vc_local_search(env.adj, env.in_vc)
        s_ls.append(sc_ls)
        s_opt.append(mhs.vc_exact_opt(env.adj))
    res["2_p_vs_np_vertex_cover"] = {
        "v8_1_raw": round(float(np.mean(s_raw)), 3),
        "v8_1_plus_ls": round(float(np.mean(s_ls)), 3),
        "v8_1_ls_exact_pct": round(float(100.0 * np.mean(np.array(s_ls) >= np.array(s_opt) - 1e-6)), 1),
    }

    # 3. Graph 3-Coloring
    s_raw, s_ls = [], []
    for s in seeds:
        env = mb.Graph3ColorEnv(s)
        done = False
        while not done:
            (nf, ef, pm, am), _ = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        s_raw.append(env.score())
        s_ls.append(mhs.color_local_search(env.adj, env.color, steps=60, rng=rng))
    res["3_p_vs_np_3coloring"] = {
        "v8_1_raw": round(float(np.mean(s_raw)), 3),
        "v8_1_plus_ls": round(float(np.mean(s_ls)), 3),
        "v8_1_ls_valid_pct": round(float(100.0 * np.mean(np.array(s_ls) >= -1e-6)), 1),
    }

    # 4. Yang-Mills 2D Frustrated Spin-Glass
    s_raw, s_ls, s_opt = [], [], []
    for s in seeds:
        env = mb.LatticeSpinGlassEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        s_raw.append(env.score())
        s_ls.append(mhs.spin_local_search(env.J, env.spin, rng=rng, restarts=2))
        s_opt.append(mhs.spin_exact_ground_state(env.J))
    res["4_yang_mills_spin_glass"] = {
        "v8_1_raw": round(float(np.mean(s_raw)), 3),
        "v8_1_plus_ls": round(float(np.mean(s_ls)), 3),
        "v8_1_ls_exact_pct": round(float(100.0 * np.mean(np.array(s_ls) >= np.array(s_opt) - 1e-4)), 1),
    }

    # 5. Navier-Stokes Nonlinear Flow Control
    s_raw, s_ls = [], []
    for s in seeds:
        env = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            done = env.step(mb.ugt_pick(mdl, nf, ef, pm, am, env.n))
        s_raw.append(env.score())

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
        s_ls.append(env_ul.score())
    res["5_navier_stokes_flow"] = {
        "v8_1_raw": round(float(np.mean(s_raw)), 3),
        "v8_1_plus_ls": round(float(np.mean(s_ls)), 3),
    }

    for k, v in res.items():
        print(f"  {k:26s} | v8.1 Raw={v['v8_1_raw']:8.3f} | v8.1+LS={v['v8_1_plus_ls']:8.3f}", flush=True)
    return res


def main():
    t0 = time.time()
    mdl = load_ugt_v8_1()
    suite_a = run_suite_a_official_or(mdl)
    suite_b = run_suite_b_millennium(mdl)
    suite_c = json.loads((REPO / "notebooks/universal-graph-transformer-v8-1/strong_comparator_ablation_audit.json").read_text())

    # Load prior v8 baselines for direct comparison
    v8_or = json.loads((REPO / "notebooks/official-or-benchmarks/ugt_v8_plus_local_search_results.json").read_text())
    v8_mil = json.loads((REPO / "notebooks/millennium-computational-proxies/millennium_hybrid_vs_solvers.json").read_text())

    report = {
        "model": "universal_gt_v8_1.pt (4L-128d, 549,850 params, annealed, ZERO retraining on any benchmark)",
        "elapsed_sec": round(time.time() - t0, 1),
        "suite_a_official_or": suite_a,
        "suite_b_millennium_proxies": suite_b,
        "suite_c_external_10_ablation": {
            "ugt_full_beats_or_ties_strong": suite_c["ugt_full_beats_or_ties_strong"],
            "ugt_no_imm_beats_weak_greedy": suite_c["ugt_no_imm_beats_weak_greedy"],
            "taillard_no_imm_vs_strong_mwkr": {
                "v8_1_no_imm": suite_c["benchmarks"]["2_taillard_jssp"]["ugt_no_imm_ablation"],
                "strong_mwkr": suite_c["benchmarks"]["2_taillard_jssp"]["strong_comparator"],
            },
        },
        "v8_reference": {
            "official_or_solomon_raw": v8_or["solomon25_mean_gap_pct"]["ugt_v8_raw"],
            "official_or_solomon_ls": v8_or["solomon25_mean_gap_pct"]["ugt_v8_plus_ls"],
            "official_or_taillard_raw": v8_or["taillard15x15_mean_gap_pct"]["ugt_v8_raw"],
            "official_or_taillard_ls": v8_or["taillard15x15_mean_gap_pct"]["ugt_v8_plus_ls"],
            "millennium": {k: {"v8_raw": v["ugt_v8_raw"], "v8_ls": v["ugt_v8_plus_ls"], "greedy_ls": v["greedy_plus_ls"], "std": v["std_solver"]} for k, v in v8_mil["proxies"].items()},
        },
    }
    (OUT / "v8_1_full_benchmark_results.json").write_text(json.dumps(report, indent=2))
    print(f"\nDONE in {report['elapsed_sec']}s -> {OUT / 'v8_1_full_benchmark_results.json'}", flush=True)


if __name__ == "__main__":
    main()
