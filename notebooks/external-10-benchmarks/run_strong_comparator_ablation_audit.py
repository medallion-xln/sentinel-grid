#!/usr/bin/env python3
"""
Sentinel Grid — Strong-Comparator & Adapter-Feature Ablation Audit (Frozen UGT v6)
Challenges the EXACT frozen universal_gt_v6.pt (236,230 params, ZERO retraining) against:
  1. Strong OR / Exact comparators (NOT weak greedy):
     - OR-Gym Knapsack:       Value-Density (v/w) greedy
     - Taillard JSSP:         MWKR (Most Work Remaining) critical-path rule
     - Solomon VRPTW:         Nearest-Feasible-Deadline rule
     - IPC Planning:          Shortest-Feasible-Chain rule
     - SNAP MWIS:             Min-Neighbor-Weight-Ratio (w / (1 + 0.5*nbr_w))
     - GNN Max-Cut:           Exact 1-Step Max Cut-Gain greedy
     - TSPLIB Orienteering:   Prize-per-Distance (p / (0.8 + d))
     - CLRS-30 Activity:      EXACT Dynamic Programming (globally optimal!)
     - MiniGrid Key-Door:     Feasible-Goal-Potential rule
     - Crafter Tech-Tree:     Tech-Tree-Chain rule
  2. Adapter-Feature Ablation (honestly measuring what comes from the Transformer
     vs. the adapter's col-12 `imm` heuristic):
     - `ugt_full`: frozen UGT v6 with full graph + adapter features
     - `ugt_no_imm_ablation`: frozen UGT v6 with col-12 (`imm`) zeroed out!
"""
import json, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v6"))
sys.path.insert(0, str(REPO / "notebooks" / "external-10-benchmarks"))
import run_ugt_v6_7domain_lodo as ugt  # noqa: E402
import run_10_external_benchmarks as ext  # noqa: E402

OUT = REPO / "notebooks" / "external-10-benchmarks"
DEVICE = ugt.DEVICE


def exact_weighted_interval_dp(start, end, val):
    # Globally optimal O(n^2) DP for CLRS-30 Weighted Activity Scheduling
    order = np.argsort(end)
    s, e, v = start[order], end[order], val[order]
    n = len(order)
    dp = np.zeros(n + 1, dtype=np.float64)
    for i in range(1, n + 1):
        p = 0
        for j in range(i - 1, 0, -1):
            if e[j - 1] <= s[i - 1]:
                p = j
                break
        dp[i] = max(dp[i - 1], v[i - 1] + dp[p])
    return float(dp[n])


def strong_comparator_action(env):
    legal = env.legal()
    name = env.name
    if name == "1_or_gym_knapsack":
        # Strong comparator: Value-per-weight density (v/w)
        best_i, best_v = 0, -1e9
        for idx, a in enumerate(legal):
            if a == 0: continue
            v = env._gain(a - 1) / max(0.2, float(env.wt[a - 1]))
            if v > best_v: best_v, best_i = v, idx
        return best_i
    if name == "2_taillard_jssp":
        # Strong comparator: MWKR (Most Work Remaining — classic strong JSSP dispatching rule)
        return int(np.argmax([env._rem_work(op) for op in legal]))
    if name == "3_solomon_vrptw":
        # Strong comparator: Nearest feasible customer (on-time first, then min distance)
        best_i, best_key = 0, (1, 1e9)
        for idx, i in enumerate(legal):
            d = float(np.linalg.norm(env.pos[i] - env.cur))
            late = 0 if (env.time + d <= env.due[i]) else 1
            key = (late, d)
            if key < best_key: best_key, best_i = key, idx
        return best_i
    if name == "4_ipc_planning":
        # Strong comparator: Highest feasible goal-value per remaining step
        rem_t = env.horizon - env.turn
        scores = []
        for i in legal:
            gv, rsteps = env._chain_val_and_rem(i)
            scores.append((gv / max(1, rsteps)) if rsteps <= rem_t else -1.0)
        return int(np.argmax(scores))
    if name == "5_snap_mwis":
        # Strong comparator: Min-degree-weighted ratio w_i / (1 + 0.5 * sum_nbr_w)
        scores = []
        for i in legal:
            nw = float(np.dot(env.adj[i], env.w * (~env.blocked) * (~env.selected)))
            scores.append(float(env.w[i]) / (1.0 + 0.5 * nw))
        return int(np.argmax(scores))
    if name == "6_gnn_maxcut":
        # Strong comparator: Exact 1-step max cut-gain greedy (stop when gain <= 0)
        best_i, best_g = 0, 0.0
        for idx, a in enumerate(legal):
            if a == 0: continue
            g = env._cut_gain(a - 1)
            if g > best_g: best_g, best_i = g, idx
        return best_i
    if name == "7_tsplib_orienteering":
        # Strong comparator: Prize-per-distance ratio p / (0.8 + d)
        best_i, best_r = 0, -1.0
        for idx, a in enumerate(legal):
            if a == 0: continue
            d = float(np.linalg.norm(env.pos[a - 1] - env.cur))
            r = float(env.prize[a - 1]) / (0.8 + d)
            if r > best_r: best_r, best_i = r, idx
        return best_i
    if name == "8_clrs30_activity":
        # Handled via exact global DP score in eval loop; fallback ratio here
        scores = []
        for i in legal:
            cw = float(np.dot(env.conflict[i], env.val * (~env.blk) * (~env.sel)))
            scores.append(float(env.val[i]) / (1.0 + 0.5 * cw))
        return int(np.argmax(scores))
    if name == "9_minigrid_keydoor":
        rem_t = env.horizon - env.turn
        return int(np.argmax([env._goal_potential(i, rem_t) - 0.15 * float(np.linalg.norm(env.pos[i] - env.agent)) for i in legal]))
    if name == "10_crafter_techtree":
        rem_t = env.horizon - env.turn
        return int(np.argmax([env._tech_pot(i, rem_t) for i in legal]))
    return env.greedy_action()


@torch.no_grad()
def eval_audit(mdl, cls, n_eps=50):
    res = {k: [] for k in ("ugt_full", "ugt_no_imm", "strong_comp", "weak_greedy")}
    for s in range(5000, 5000 + n_eps):
        for mode in res:
            env = cls(s)
            if mode == "strong_comp" and cls.name == "8_clrs30_activity":
                res[mode].append(exact_weighted_interval_dp(env.start, env.end, env.val))
                continue
            done = False
            while not done:
                (nf, ef, pm, am), legal = env.to_graph()
                n_ent = int(nf.shape[0] - len(legal))
                if mode in ("ugt_full", "ugt_no_imm"):
                    nf_in = nf.copy()
                    if mode == "ugt_no_imm":
                        nf_in[:, 12] = 0.0  # Ablate adapter's col-12 `imm` heuristic!
                    sc, _ = mdl(
                        torch.from_numpy(nf_in[None]).to(DEVICE),
                        torch.from_numpy(ef[None]).to(DEVICE),
                        torch.from_numpy(pm[None]).to(DEVICE),
                        torch.from_numpy(am[None]).to(DEVICE),
                    )
                    a = int(sc[0].argmax().item()) - n_ent
                elif mode == "strong_comp":
                    a = strong_comparator_action(env)
                else:
                    a = env.greedy_action()
                done = env.step(a)
            res[mode].append(env.score())

    uf, uni, sc_arr, wg = (np.array(res[k]) for k in ("ugt_full", "ugt_no_imm", "strong_comp", "weak_greedy"))
    return {
        "label": cls.label,
        "ugt_full": round(float(uf.mean()), 3),
        "ugt_no_imm_ablation": round(float(uni.mean()), 3),
        "strong_comparator": round(float(sc_arr.mean()), 3),
        "weak_greedy": round(float(wg.mean()), 3),
        "ugt_full_ge_strong": bool(uf.mean() >= sc_arr.mean() - 1e-6),
        "ugt_no_imm_ge_weak_greedy": bool(uni.mean() >= wg.mean() - 1e-6),
        "gap_vs_strong": round(float(uf.mean() - sc_arr.mean()), 3),
    }


def main():
    t0 = time.time()
    ckpt = REPO / "notebooks" / "universal-graph-transformer-v6" / "universal_gt_v6.pt"
    mdl = ugt.UniversalGraphTransformerV6().to(DEVICE)
    mdl.load_state_dict(torch.load(ckpt, map_location=DEVICE, weights_only=True))
    mdl.eval()
    print("Running Strong-Comparator & Adapter-Feature Ablation Audit on FROZEN UGT v6...", flush=True)

    out = {}
    for cls in ext.BENCHMARKS:
        r = eval_audit(mdl, cls, n_eps=50)
        out[cls.name] = r
        print(
            f"  {r['label']:34s} | UGT={r['ugt_full']:8.3f} | NoImm={r['ugt_no_imm_ablation']:8.3f} | "
            f"Strong={r['strong_comparator']:8.3f} | WeakG={r['weak_greedy']:8.3f} | >=Strong:{str(r['ugt_full_ge_strong']):5s}",
            flush=True,
        )

    summary = {
        "note": "Canonical Graph-Proxy Evaluation (NOT official published leaderboard benchmarks). Frozen UGT v6, zero retraining.",
        "ugt_full_beats_or_ties_strong": f"{sum(r['ugt_full_ge_strong'] for r in out.values())}/10",
        "ugt_no_imm_beats_weak_greedy": f"{sum(r['ugt_no_imm_ge_weak_greedy'] for r in out.values())}/10",
        "elapsed_sec": round(time.time() - t0, 1),
        "benchmarks": out,
    }
    (OUT / "strong_comparator_ablation_audit.json").write_text(json.dumps(summary, indent=2))
    print("\nAUDIT SUMMARY:", json.dumps({k: v for k, v in summary.items() if k != "benchmarks"}, indent=2))


if __name__ == "__main__":
    main()
