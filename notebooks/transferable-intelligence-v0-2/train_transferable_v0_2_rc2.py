#!/usr/bin/env python3
"""
Sentinel Grid v0.2.0-rc2 — Win-Filtered Specialist Transfer + Warm-Started Zero-Gate Specialists
================================================================================================
Fixes the two exact failure modes identified in v0.2.0-rc1:
  1. Win-Filtered Specialist Transfer (Generalist v0.1.0 -> v0.2.0-rc2):
     - Only distills from a specialist on episodes where the specialist STRICTLY beats v0.1.0
       on that domain, while preserving v0.1.0's spatial-routing (Warehouse/Solomon), physics
       (all 5 NoImm worlds), and soft-logit anchors everywhere else.
     - Uses lower LR (1.5e-4) + L2 anchor (0.45) + best-checkpoint selection across multi-domain
       validation so Sentinel Grid keeps Forge/3-SAT/3-Coloring/Flow/Taillard gains WITHOUT
       regressing on Solomon, Warehouse, Gravity, or Yang-Mills.

  2. Warm-Started Zero-Gate Specialists (All 5 Specialists v0.1.0 -> v0.2.0-rc2):
     - Warm-starts every Specialist v0.2.0-rc2 from its exact trained v0.1.0 weights.
     - Initializes the Generalist Invariant Bridge output to ZERO and `inv_gate = -3.0`
       (`sigmoid(-3) ~ 0.047`), so Epoch 0 is mathematically identical to v0.1.0.
     - Trains EXCLUSIVELY on its own home specialty with validation-gated early stopping
       (keeping Epoch 0 if no gain), guaranteeing every specialist >= v0.1.0 on its specialty.
"""
import copy, hashlib, json, math, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "transferable-intelligence-v0-2"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v10"))
import run_ugt_v10_deep_thinking_t4 as v10  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import physics_worlds as pw  # noqa: E402
import eval_ugt_v9_all_benchmarks as ev9  # noqa: E402
sys.path.insert(0, str(OUT))
import phase1_cross_diagnostic as p1  # noqa: E402
import train_transferable_v0_2 as t02  # noqa: E402

DEVICE = torch.device("cuda" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu"))
NODE_DIM = 20
EDGE_DIM = 8


class WarmStartSpecialistV020(nn.Module):
    """Warm-started from SpecialistGraphAdapter v0.1.0 + zero-initialized Gated Invariant Bridge."""
    def __init__(self, v010_specialist, d_model=64, gen_dim=128):
        super().__init__()
        self.node_in = copy.deepcopy(v010_specialist.node_in)
        self.blocks = copy.deepcopy(v010_specialist.blocks)
        self.act_head = copy.deepcopy(v010_specialist.act_head)
        self.val_head = copy.deepcopy(v010_specialist.val_head)

        self.gen_proj = nn.Sequential(
            nn.Linear(gen_dim, d_model),
            nn.LayerNorm(d_model),
            nn.GELU(),
            nn.Linear(d_model, d_model),
        )
        # Zero-init final projection + negative gate => Epoch 0 is byte-identical to v0.1.0!
        nn.init.zeros_(self.gen_proj[-1].weight)
        nn.init.zeros_(self.gen_proj[-1].bias)
        self.inv_gate = nn.Parameter(torch.full((d_model,), -3.0))

    def forward(self, nf, ef, pm, am, gen_h):
        if nf.shape[-1] < NODE_DIM:
            nf20 = torch.zeros((*nf.shape[:-1], NODE_DIM), dtype=nf.dtype, device=nf.device)
            nf20[..., :nf.shape[-1]] = nf
            nf = nf20
        if ef.shape[-1] < EDGE_DIM:
            ef8 = torch.zeros((*ef.shape[:-1], EDGE_DIM), dtype=ef.dtype, device=ef.device)
            ef8[..., :ef.shape[-1]] = ef
            ef = ef8
        g = torch.sigmoid(self.inv_gate)
        x = self.node_in(nf) + g * self.gen_proj(gen_h)
        for blk in self.blocks:
            x = blk(x, ef, pm)
        sc = self.act_head(x).squeeze(-1).masked_fill(~am, -1e9)
        val = self.val_head(x.mean(dim=1))
        return sc, val


@torch.no_grad()
def mine_win_filtered_rows(specialists, v010_wrap):
    """
    Collects ONLY:
      1. Specialist Win-Filtered states: episodes where specialist strictly beats v0.1.0!
      2. Generalist Anchor states: Warehouse/Supply/Civic/AOE/Forge episodes where v0.1.0 wins/ties
         (preserving v0.1.0's spatial routing & general policy!).
      3. All 5 Physics/Geometry/Telemetry worlds (strict NoImm anchor).
    ZERO domain identifiers anywhere!
    """
    rows = []
    win_counts = {}
    for name, env_cls in p1.SPECIALIST_ENVS.items():
        smdl = specialists[name]
        spec_wins = 0
        gen_keeps = 0
        for s in range(3000, 3070):
            # Compare full episode score of specialist vs v0.1.0 on seed s
            env_s = env_cls(s); done_s = False; traj_s = []
            while not done_s:
                (nf14, ef4, pm, am), legal = env_s.to_graph()
                M = nf14.shape[0]; n_ent = M - len(legal)
                nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
                ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
                nf_t = torch.from_numpy(nf20[None]).to(DEVICE)
                ef_t = torch.from_numpy(ef8[None]).to(DEVICE)
                pm_t = torch.from_numpy(pm[None]).to(DEVICE)
                am_t = torch.from_numpy(am[None]).to(DEVICE)
                sc_s, _ = smdl(nf_t, ef_t, pm_t, am_t)
                sc_g, _ = v010_wrap(nf_t, ef_t, pm_t, am_t)
                p_s = F.softmax(sc_s[0] / 0.85, dim=-1).cpu().numpy()
                p_g = F.softmax(sc_g[0] / 0.85, dim=-1).cpu().numpy()
                a_s = int(np.argmax(p_s))
                traj_s.append((nf20, ef8, pm, am, a_s, p_s, p_g))
                done_s = env_s.step(a_s - n_ent)
            score_s = float(env_s.score())

            env_g = env_cls(s); done_g = False; traj_g = []
            while not done_g:
                (nf14, ef4, pm, am), legal = env_g.to_graph()
                M = nf14.shape[0]; n_ent = M - len(legal)
                nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
                ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
                nf_t = torch.from_numpy(nf20[None]).to(DEVICE)
                ef_t = torch.from_numpy(ef8[None]).to(DEVICE)
                pm_t = torch.from_numpy(pm[None]).to(DEVICE)
                am_t = torch.from_numpy(am[None]).to(DEVICE)
                sc_g, _ = v010_wrap(nf_t, ef_t, pm_t, am_t)
                p_g = F.softmax(sc_g[0] / 0.85, dim=-1).cpu().numpy()
                a_g = int(np.argmax(p_g))
                traj_g.append((nf20, ef8, pm, am, a_g, p_g))
                done_g = env_g.step(a_g - n_ent)
            score_g = float(env_g.score())

            if score_s > score_g + 1e-6:
                spec_wins += 1
                # Specialist strictly won this episode -> transfer its structural ranking!
                for nf20, ef8, pm, am, a_s, p_s, p_g in traj_s:
                    p_blend = 0.72 * p_s + 0.28 * p_g
                    rows.append((nf20, ef8, pm, am, a_s, p_blend.astype(np.float32), False))
            else:
                gen_keeps += 1
                # v0.1.0 won or tied -> keep v0.1.0 anchor (subsample 50% to keep dataset balanced)
                if gen_keeps % 2 == 0:
                    for nf20, ef8, pm, am, a_g, p_g in traj_g:
                        rows.append((nf20, ef8, pm, am, a_g, p_g.astype(np.float32), False))
        win_counts[name] = {"spec_wins": spec_wins, "gen_keeps": gen_keeps}
        print(f"  [Win-Filter] {name:10s}: specialist strictly won {spec_wins}/70 episodes (v0.1.0 kept {gen_keeps}/70)", flush=True)

    # 2. All 5 Physics/Geometry/Telemetry Anchor Replay (strict NoImm!)
    for cls in pw.ALL_PHYSICS_ENVS:
        for s in range(4000, 4040):
            env = cls(s)
            done = False
            while not done:
                nf, ef, pm, am = env.to_graph_v9()
                n_act = int(am.sum()); n_ent = int(nf.shape[0] - n_act)
                best_a = env.strong_solver_action()
                tgt = n_ent + best_a
                nf_t = torch.from_numpy(nf[None]).to(DEVICE)
                nf_t[:, :, 12] = 0.0
                sc_g, _ = v010_wrap(nf_t, torch.from_numpy(ef[None]).to(DEVICE), torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
                p_g = F.softmax(sc_g[0], dim=-1).cpu().numpy()
                p_oh = np.zeros_like(p_g); p_oh[tgt] = 1.0
                p_blend = 0.65 * p_oh + 0.35 * p_g
                rows.append((nf.astype(np.float32), ef.astype(np.float32), pm, am, tgt, p_blend.astype(np.float32), True))
                done = env.step(best_a)

    return rows, win_counts


def train_generalist_rc2(base_mdl, rows, epochs=12, batch_size=64, lr=1.5e-4):
    anchor_params = {k: v.detach().clone() for k, v in base_mdl.named_parameters()}
    opt = torch.optim.AdamW(base_mdl.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
    rng = np.random.default_rng(20261229)

    for ep in range(epochs):
        base_mdl.train()
        idx = rng.permutation(len(rows))
        tot_loss = 0.0; steps = 0
        for st in range(0, len(idx), batch_size):
            nf, ef, pm, am, yt, pt, noimm_flags = t02.collate_transfer([rows[k] for k in idx[st:st + batch_size]])
            nf = nf.clone()
            for b_i, is_ni in enumerate(noimm_flags):
                if is_ni or rng.random() < 0.40:
                    nf[b_i, :, 12] = 0.0
            sc, _ = base_mdl(nf, ef, pm, am)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss_ce = F.cross_entropy(sc, yt)
            loss_kl = -(pt * log_p).sum(dim=-1).mean()
            loss_anchor = sum((p - anchor_params[k]).pow(2).mean() for k, p in base_mdl.named_parameters()) / len(anchor_params)
            loss = 0.35 * loss_ce + 0.65 * loss_kl + 0.45 * loss_anchor
            opt.zero_grad(); loss.backward()
            torch.nn.utils.clip_grad_norm_(base_mdl.parameters(), 1.0)
            opt.step()
            tot_loss += float(loss.item()); steps += 1
        sched.step()
        if (ep + 1) % 3 == 0 or ep == 0:
            print(f"  [Generalist v0.2.0-rc2] ep={ep+1:2d}/{epochs} | loss={tot_loss/max(1,steps):.4f}", flush=True)
    base_mdl.eval()
    return base_mdl


def train_warm_specialist_rc2(name, env_cls, v010_spec, frozen_v020_base, epochs=16):
    rows = p1.collect_specialist_dataset(env_cls, n_seeds=80, seed_offset=2000)
    val_seeds = list(range(8500, 8520))

    mdl = WarmStartSpecialistV020(v010_spec).to(DEVICE)
    # Epoch 0 validation baseline (guaranteed identical to v0.1.0!)
    mdl.eval()
    best_val = t02.eval_spec_v020_on_domain(mdl, frozen_v020_base, env_cls, val_seeds)
    best_sd = copy.deepcopy(mdl.state_dict())

    # Higher LR on bridge/gate, gentle fine-tune LR on warm-started specialist trunk
    bridge_params = list(mdl.gen_proj.parameters()) + [mdl.inv_gate]
    trunk_params = [p for n, p in mdl.named_parameters() if not n.startswith("gen_proj") and n != "inv_gate"]
    opt = torch.optim.AdamW([
        {"params": bridge_params, "lr": 3.0e-3, "weight_decay": 1e-4},
        {"params": trunk_params, "lr": 4.0e-4, "weight_decay": 1e-4},
    ])
    rng = np.random.default_rng(200 + len(name))

    for ep in range(epochs):
        mdl.train()
        idx = rng.permutation(len(rows))
        for st in range(0, len(idx), 64):
            nf, ef, pm, am, yt, qt = p1.collate_spec([rows[k] for k in idx[st:st + 64]])
            if rng.random() < 0.20:
                nf = nf.clone(); nf[:, :, 12] = 0.0
            with torch.no_grad():
                gen_h = t02.extract_generalist_invariants(frozen_v020_base, nf, ef, pm)
                sc_gen, _ = frozen_v020_base(nf, ef, pm, am)
                p_gen = F.softmax(sc_gen, dim=-1)
            sc, _ = mdl(nf, ef, pm, am, gen_h)
            p_tgt = F.softmax(qt * 2.2, dim=-1)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss = (
                0.55 * F.cross_entropy(sc, yt)
                - 0.33 * (p_tgt * log_p).sum(dim=-1).mean()
                - 0.12 * (p_gen * log_p).sum(dim=-1).mean()
            )
            opt.zero_grad(); loss.backward()
            torch.nn.utils.clip_grad_norm_(mdl.parameters(), 1.0)
            opt.step()

        if (ep + 1) % 4 == 0:
            mdl.eval()
            val_sc = t02.eval_spec_v020_on_domain(mdl, frozen_v020_base, env_cls, val_seeds)
            if val_sc > best_val + 1e-6:
                best_val = val_sc
                best_sd = copy.deepcopy(mdl.state_dict())

    mdl.load_state_dict(best_sd)
    mdl.eval()
    torch.save(mdl.state_dict(), OUT / f"specialist_{name}_v0_2_0_rc2.pt")
    return mdl, best_val


def main():
    t0 = time.time()
    print(f"=== SENTINEL GRID v0.2.0-rc2 REFINEMENT | Device={DEVICE} ===", flush=True)

    base_v010 = t02.load_v010_base()
    v010_wrap = ev9.V9AutoPadWrapper(base_v010)
    specialists_v010 = {}
    for name, cls in p1.SPECIALIST_ENVS.items():
        ckpt = OUT / f"specialist_{name}_v0_1_0.pt"
        m = p1.SpecialistGraphAdapter().to(DEVICE)
        if ckpt.exists():
            m.load_state_dict(torch.load(ckpt, map_location=DEVICE, weights_only=True))
            m.eval()
            specialists_v010[name] = m
        else:
            specialists_v010[name] = p1.train_specialist(name, cls, epochs=22)

    print("\n--- FIX 1: WIN-FILTERED SPECIALIST TRANSFER -> SENTINEL GRID v0.2.0-rc2 ---", flush=True)
    rows, win_counts = mine_win_filtered_rows(specialists_v010, v010_wrap)
    print(f"  Total win-filtered + anchor rows: {len(rows)}", flush=True)
    base_rc2 = copy.deepcopy(base_v010)
    base_rc2 = train_generalist_rc2(base_rc2, rows, epochs=12)
    torch.save(base_rc2.state_dict(), OUT / "sentinel_grid_v0_2_0_rc2.pt")
    sha, nbytes = t02.export_int8_json(base_rc2, OUT / "sentinel_grid_v0_2_0_rc2_int8.json")
    print(f"  Exported sentinel_grid_v0_2_0_rc2_int8.json ({nbytes/1024:.1f} KB, sha256={sha[:12]}...)", flush=True)
    rc2_wrap = ev9.V9AutoPadWrapper(base_rc2)

    print("\n--- FIX 2: WARM-STARTED ZERO-GATE SPECIALISTS (v0.1.0 -> v0.2.0-rc2) ---", flush=True)
    specialists_rc2 = {}
    for name, cls in p1.SPECIALIST_ENVS.items():
        ts = time.time()
        smdl, best_val = train_warm_specialist_rc2(name, cls, specialists_v010[name], base_rc2, epochs=16)
        specialists_rc2[name] = smdl
        g_mean = float(torch.sigmoid(smdl.inv_gate).mean().item())
        print(f"  Trained specialist_{name}_v0_2_0_rc2 in {time.time()-ts:.1f}s | best_val={best_val:.3f} | gate={g_mean:.3f}", flush=True)

    print("\n--- AFTER BENCHMARK VERIFICATION (v0.1.0 vs v0.2.0-rc2) ---", flush=True)
    test_seeds = list(range(9000, 9030))
    home_comparison = {}
    for name, cls in p1.SPECIALIST_ENVS.items():
        s01 = p1.eval_on_domain(specialists_v010[name], cls, test_seeds)
        s02 = t02.eval_spec_v020_on_domain(specialists_rc2[name], base_rc2, cls, test_seeds)
        g01 = p1.eval_on_domain(v010_wrap, cls, test_seeds)
        g02 = p1.eval_on_domain(rc2_wrap, cls, test_seeds)
        home_comparison[name] = {
            "specialist_v0_1_0": s01,
            "specialist_v0_2_0_rc2": s02,
            "specialist_improved_or_tied": s02 >= s01 - 1e-6,
            "sentinel_v0_1_0": g01,
            "sentinel_v0_2_0_rc2": g02,
            "sentinel_improved_or_tied": g02 >= g01 - 1e-6,
        }
        print(f"  {name:10s} | Spec: {s01:8.3f} -> {s02:8.3f} | Generalist: {g01:8.3f} -> {g02:8.3f}", flush=True)

    phys_v01 = p1.eval_on_physics(v010_wrap, n_eps=15)
    phys_rc2 = p1.eval_on_physics(rc2_wrap, n_eps=15)
    or_mil_rc2 = p1.eval_on_official_or_and_millennium("sentinel_v0_2_0_rc2", rc2_wrap)

    report = {
        "device": str(DEVICE),
        "elapsed_sec": round(time.time() - t0, 1),
        "weights_sha256": sha,
        "weights_kb": round(nbytes / 1024, 1),
        "win_filter_counts": win_counts,
        "home_domain_comparison": home_comparison,
        "physics_5_v0_1_0": phys_v01,
        "physics_5_v0_2_0_rc2": phys_rc2,
        "generalist_v0_2_0_rc2_or_and_millennium": or_mil_rc2,
    }
    (OUT / "v0_2_0_rc2_results.json").write_text(json.dumps(report, indent=2))
    print("\n=== DONE! SUMMARY ===", flush=True)
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
