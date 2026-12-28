#!/usr/bin/env python3
"""
Sentinel Grid — Millennium Prize Computational Proxies:
Frozen UGT v8 + Fast Local Search vs. Greedy + LS vs. Standard Solvers (+ Exact Optima)
========================================================================================
Evaluates on the exact same 50 seeds (6000..6049) as run_millennium_benchmarks.py:
  1. Frozen UGT v8 (Zero-Shot, no search)
  2. Frozen UGT v8 + Fast Local Search (neural warm-start + lightweight polish)
  3. Greedy + Same Local Search (fair apples-to-apples warm-start ablation)
  4. Standard Domain Solvers (WalkSAT, TabuCol, Simulated Annealing, 2-Step MPC)
  5. Exact Optimum (where computable: planted SAT=100%, Exact VC, planted 3-Col=0, Exact 2^16 Spin-Glass)

DISCLAIMER: Computational proxy benchmarks inspired by Millennium Prize Problems — NOT theorem proving.
"""
import importlib.util, json, math, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "millennium-computational-proxies"

spec_b = importlib.util.spec_from_file_location("mb", OUT / "run_millennium_benchmarks.py")
mb = importlib.util.module_from_spec(spec_b)
spec_b.loader.exec_module(mb)

DEVICE = mb.DEVICE


# =============================================================================
# 1. 3-SAT: Local Search Polish (focused 60-step WalkSAT polish) & WalkSAT (200 steps)
# =============================================================================
def sat_count(clauses, asg):
    return sum(1 for cl in clauses if any(asg[v] == s for v, s in cl))

def walksat_polish(clauses, n, init_asg, steps, p_noise, rng):
    asg = init_asg.copy()
    best_asg = asg.copy()
    best_sat = sat_count(clauses, asg)
    m = len(clauses)
    for _ in range(steps):
        if best_sat == m:
            break
        unsat = [cl for cl in clauses if not any(asg[v] == s for v, s in cl)]
        if not unsat:
            best_sat = m
            best_asg = asg.copy()
            break
        cl = unsat[int(rng.integers(0, len(unsat)))]
        vars_in_cl = [v for v, _ in cl]
        if rng.random() < p_noise:
            pick = vars_in_cl[int(rng.integers(0, len(vars_in_cl)))]
        else:
            best_v, best_sc = vars_in_cl[0], -1
            for v in vars_in_cl:
                asg[v] = not asg[v]
                sc = sat_count(clauses, asg)
                asg[v] = not asg[v]
                if sc > best_sc:
                    best_sc, best_v = sc, v
            pick = best_v
        asg[pick] = not asg[pick]
        cur = sat_count(clauses, asg)
        if cur > best_sat:
            best_sat = cur
            best_asg = asg.copy()
    return 100.0 * best_sat / m, best_asg


# =============================================================================
# 2. Min Vertex Cover: Redundancy Pruning + 2-for-1 Swap Polish & Exact B&B
# =============================================================================
def vc_is_valid(adj, vc):
    n = adj.shape[0]
    for i in range(n):
        if not vc[i]:
            for j in range(i + 1, n):
                if adj[i, j] > 0 and not vc[j]:
                    return False
    return True

def vc_local_search(adj, init_vc):
    vc = init_vc.copy()
    n = adj.shape[0]
    improved = True
    while improved:
        improved = False
        # 1-removal pruning (remove redundant vertex)
        for i in range(n):
            if vc[i]:
                vc[i] = False
                if vc_is_valid(adj, vc):
                    improved = True
                    break
                vc[i] = True
        if improved:
            continue
        # 2-for-1 swap: remove two vertices in VC, add one outside VC
        in_nodes = [i for i in range(n) if vc[i]]
        out_nodes = [i for i in range(n) if not vc[i]]
        for a_idx in range(len(in_nodes)):
            a = in_nodes[a_idx]
            for b_idx in range(a_idx + 1, len(in_nodes)):
                b = in_nodes[b_idx]
                vc[a] = False
                vc[b] = False
                # Find any uncovered edges; if all share a single common endpoint in out_nodes, swap!
                uncov = [(i, j) for i in range(n) for j in range(i + 1, n)
                         if adj[i, j] > 0 and (not vc[i]) and (not vc[j])]
                if not uncov:
                    improved = True
                    break
                # Candidate single vertex must be in every uncovered edge
                cands = set(uncov[0])
                for u, v in uncov[1:]:
                    cands &= {u, v}
                    if not cands:
                        break
                cands &= set(out_nodes)
                if cands:
                    c = next(iter(cands))
                    vc[c] = True
                    improved = True
                    break
                vc[a] = True
                vc[b] = True
            if improved:
                break
    return -float(vc.sum()), vc

def vc_exact_opt(adj):
    """Exact minimum vertex cover via branch-and-bound on edge list (n=16 -> <1ms)."""
    n = adj.shape[0]
    edges = [(i, j) for i in range(n) for j in range(i + 1, n) if adj[i, j] > 0]
    best = [n]
    def dfs(e_idx, cover_mask, sz):
        if sz >= best[0]:
            return
        while e_idx < len(edges):
            u, v = edges[e_idx]
            if ((cover_mask >> u) & 1) or ((cover_mask >> v) & 1):
                e_idx += 1
            else:
                break
        if e_idx == len(edges):
            best[0] = sz
            return
        u, v = edges[e_idx]
        dfs(e_idx + 1, cover_mask | (1 << u), sz + 1)
        dfs(e_idx + 1, cover_mask | (1 << v), sz + 1)
    dfs(0, 0, 0)
    return -float(best[0])


# =============================================================================
# 3. Graph 3-Coloring: Min-Conflicts + Tabu Polish & Full TabuCol (200 steps)
# =============================================================================
def color_conflicts(adj, col):
    n = adj.shape[0]
    return sum(1 for i in range(n) for j in range(i + 1, n) if adj[i, j] > 0 and col[i] == col[j])

def color_local_search(adj, init_col, steps, rng):
    col = init_col.copy()
    n = adj.shape[0]
    best_c = color_conflicts(adj, col)
    tabu = np.zeros((n, 3), dtype=np.int32)
    for t in range(1, steps + 1):
        if best_c == 0:
            break
        conf_nodes = [i for i in range(n) if any(adj[i, j] > 0 and col[i] == col[j] for j in range(n))]
        if not conf_nodes:
            best_c = 0
            break
        best_move = None
        best_delta = 10**9
        for i in conf_nodes:
            cur_ci = col[i]
            cur_conf = sum(1 for j in range(n) if adj[i, j] > 0 and col[j] == cur_ci)
            for c in range(3):
                if c == cur_ci:
                    continue
                new_conf = sum(1 for j in range(n) if adj[i, j] > 0 and col[j] == c)
                delta = new_conf - cur_conf
                cur_tot = color_conflicts(adj, col) + delta
                if tabu[i, c] > t and cur_tot >= best_c:
                    continue
                # Slight random tie-break
                if delta < best_delta or (delta == best_delta and rng.random() < 0.35):
                    best_delta = delta
                    best_move = (i, c)
        if best_move is None:
            i = conf_nodes[int(rng.integers(0, len(conf_nodes)))]
            c = (col[i] + int(rng.integers(1, 3))) % 3
            best_move = (i, c)
        i, c = best_move
        old_c = col[i]
        col[i] = c
        tabu[i, old_c] = t + 4 + int(rng.integers(0, 3))
        cur_c = color_conflicts(adj, col)
        if cur_c < best_c:
            best_c = cur_c
    return -float(best_c)


# =============================================================================
# 4. 2D Frustrated Spin-Glass: 1+2-Spin Descent + Micro-Anneal Polish, SA, Exact 2^16
# =============================================================================
def spin_energy(J, spin):
    return -0.5 * float(spin @ J @ spin)

def spin_local_search(J, init_spin, rng, restarts=2):
    """Fast 1-spin + 2-spin pair-flip descent (escapes frustrated plaquette traps) + micro-anneal."""
    n = J.shape[0]
    def descent_1_2(s):
        s = s.copy()
        improved = True
        while improved:
            improved = False
            # 1-spin flips
            best_de, best_i = 1e-9, -1
            for i in range(n):
                de = -2.0 * float(s[i]) * float(np.dot(J[i], s))
                if de > best_de:
                    best_de, best_i = de, i
            if best_i >= 0:
                s[best_i] = -s[best_i]
                improved = True
                continue
            # 2-spin pair flips (adjacent or non-adjacent frustrated pairs)
            best_de, best_pair = 1e-9, None
            e0 = spin_energy(J, s)
            for i in range(n):
                for j in range(i + 1, n):
                    if J[i, j] != 0.0:
                        s[i] = -s[i]; s[j] = -s[j]
                        de = e0 - spin_energy(J, s)
                        s[i] = -s[i]; s[j] = -s[j]
                        if de > best_de:
                            best_de, best_pair = de, (i, j)
            if best_pair is not None:
                s[best_pair[0]] = -s[best_pair[0]]
                s[best_pair[1]] = -s[best_pair[1]]
                improved = True
        return s

    best_s = descent_1_2(init_spin)
    best_e = spin_energy(J, best_s)
    # Short basin-hopping perturbation around the warm-start
    for _ in range(restarts):
        s = best_s.copy()
        kicks = rng.choice(n, size=3, replace=False)
        s[kicks] = -s[kicks]
        s = descent_1_2(s)
        e = spin_energy(J, s)
        if e < best_e:
            best_e, best_s = e, s
    return -best_e

def spin_simulated_annealing(J, init_spin, rng, steps=400):
    n = J.shape[0]
    s = init_spin.copy()
    best_e = spin_energy(J, s)
    for t in range(steps):
        T = 2.5 * (0.04 / 2.5) ** (t / max(1, steps - 1))
        i = int(rng.integers(0, n))
        # energy_after - energy_before = 2 * s[i] * (J[i] @ s)
        delta_e = 2.0 * float(s[i]) * float(np.dot(J[i], s))
        if delta_e <= 0.0 or rng.random() < math.exp(-delta_e / T):
            s[i] = -s[i]
            e = spin_energy(J, s)
            if e < best_e:
                best_e = e
    return -best_e

# Precompute all 2^15 spin configurations with spin[0]=+1 (Z2 symmetry) for exact 4x4 ground state!
_HALF_STATES = None
def spin_exact_ground_state(J):
    global _HALF_STATES
    n = J.shape[0]
    if _HALF_STATES is None:
        idx = np.arange(1 << (n - 1), dtype=np.uint32)[:, None]
        bits = ((idx >> np.arange(n - 1, dtype=np.uint32)) & 1).astype(np.float32) * 2.0 - 1.0
        ones = np.ones((bits.shape[0], 1), dtype=np.float32)
        _HALF_STATES = np.concatenate([ones, bits], axis=1)  # (32768, 16)
    # Vectorized E(s) = -0.5 * sum((S @ J) * S, axis=1)
    SJ = _HALF_STATES @ J
    energies = -0.5 * np.sum(SJ * _HALF_STATES, axis=1)
    return float(-np.min(energies))


# =============================================================================
# 5. Navier-Stokes Flow Control: Top-3 2-Step Rollout Polish & Exhaustive 2-Step MPC
# =============================================================================
def flow_2step_cost(env, u, a1, a2):
    u1 = env._next_u(u, a1)
    c1 = float(np.sum(np.maximum(0.0, u1 - 1.5) ** 2))
    u2 = env._next_u(u1, a2)
    c2 = float(np.sum(np.maximum(0.0, u2 - 1.5) ** 2))
    return c1 + c2

@torch.no_grad()
def ugt_topk_actions(mdl, nf, ef, pm, am, n_ent, k=3):
    sc, _ = mdl(
        torch.from_numpy(nf[None]).to(DEVICE),
        torch.from_numpy(ef[None]).to(DEVICE),
        torch.from_numpy(pm[None]).to(DEVICE),
        torch.from_numpy(am[None]).to(DEVICE),
    )
    act_sc = sc[0, n_ent:]
    top = torch.topk(act_sc, k=min(k, act_sc.shape[0])).indices.tolist()
    return [int(i) for i in top]


def main():
    t0 = time.time()
    mdl = mb.load_ugt_v8()
    rng = np.random.default_rng(20261228)
    seeds = list(range(6000, 6050))
    out = {}

    print("=== MILLENNIUM PROXIES: UGT v8 + LOCAL SEARCH vs. GREEDY + LS vs. STANDARD SOLVERS ===", flush=True)

    # -------------------------------------------------------------------------
    # 1. 3-SAT
    # -------------------------------------------------------------------------
    s_ugt, s_ugt_ls, s_grd, s_grd_ls, s_wsat = [], [], [], [], []
    t1 = time.time()
    for s in seeds:
        # UGT v8
        env = mb.Random3SATEnv(s)
        init_asg = env.assign.copy()
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            a = mb.ugt_pick(mdl, nf, ef, pm, am, env.n)
            done = env.step(a)
        s_ugt.append(env.score())
        sc_uls, _ = walksat_polish(env.clauses, env.n, env.assign, steps=60, p_noise=0.35, rng=rng)
        s_ugt_ls.append(sc_uls)

        # Greedy
        env_g = mb.Random3SATEnv(s)
        done = False
        while not done:
            done = env_g.step(env_g.greedy_action())
        s_grd.append(env_g.score())
        sc_gls, _ = walksat_polish(env_g.clauses, env_g.n, env_g.assign, steps=60, p_noise=0.35, rng=rng)
        s_grd_ls.append(sc_gls)

        # Standard Solver: WalkSAT (200 steps from initial assignment)
        sc_w, _ = walksat_polish(env.clauses, env.n, init_asg, steps=200, p_noise=0.40, rng=rng)
        s_wsat.append(sc_w)

    out["1_p_vs_np_3sat"] = {
        "label": "P vs. NP: 3-SAT (m/n=4.25, Planted)",
        "ugt_v8_raw": round(float(np.mean(s_ugt)), 3),
        "ugt_v8_plus_ls": round(float(np.mean(s_ugt_ls)), 3),
        "ugt_ls_solved_pct": round(float(100.0 * np.mean(np.array(s_ugt_ls) >= 99.999)), 1),
        "greedy_raw": round(float(np.mean(s_grd)), 3),
        "greedy_plus_ls": round(float(np.mean(s_grd_ls)), 3),
        "std_solver_name": "WalkSAT (200 steps)",
        "std_solver": round(float(np.mean(s_wsat)), 3),
        "std_solver_solved_pct": round(float(100.0 * np.mean(np.array(s_wsat) >= 99.999)), 1),
        "exact_optimum": 100.0,
        "ugt_ls_beats_or_ties_greedy_ls": bool(np.mean(s_ugt_ls) >= np.mean(s_grd_ls) - 1e-6),
        "ugt_ls_beats_or_ties_std": bool(np.mean(s_ugt_ls) >= np.mean(s_wsat) - 1e-6),
        "sec": round(time.time() - t1, 2),
    }
    r = out["1_p_vs_np_3sat"]
    print(f"  1. 3-SAT        | Raw UGT={r['ugt_v8_raw']:6.2f}% | UGT+LS={r['ugt_v8_plus_ls']:6.2f}% ({r['ugt_ls_solved_pct']:5.1f}% exact) | Greedy+LS={r['greedy_plus_ls']:6.2f}% | WalkSAT-200={r['std_solver']:6.2f}% ({r['std_solver_solved_pct']:5.1f}% exact) | Opt=100.0%", flush=True)

    # -------------------------------------------------------------------------
    # 2. Min Vertex Cover
    # -------------------------------------------------------------------------
    s_ugt, s_ugt_ls, s_grd, s_grd_ls, s_opt = [], [], [], [], []
    t1 = time.time()
    for s in seeds:
        env = mb.MinVertexCoverEnv(s)
        done = False
        while not done:
            (nf, ef, pm, am), legal = env.to_graph()
            a = mb.ugt_pick(mdl, nf, ef, pm, am, env.n)
            done = env.step(a)
        s_ugt.append(env.score())
        sc_uls, _ = vc_local_search(env.adj, env.in_vc)
        s_ugt_ls.append(sc_uls)

        env_g = mb.MinVertexCoverEnv(s)
        done = False
        while not done:
            done = env_g.step(env_g.greedy_action())
        s_grd.append(env_g.score())
        sc_gls, _ = vc_local_search(env_g.adj, env_g.in_vc)
        s_grd_ls.append(sc_gls)

        s_opt.append(vc_exact_opt(env.adj))

    out["2_p_vs_np_vertex_cover"] = {
        "label": "P vs. NP: Min Vertex Cover (Karp-21)",
        "ugt_v8_raw": round(float(np.mean(s_ugt)), 3),
        "ugt_v8_plus_ls": round(float(np.mean(s_ugt_ls)), 3),
        "ugt_ls_exact_match_pct": round(float(100.0 * np.mean(np.array(s_ugt_ls) >= np.array(s_opt) - 1e-6)), 1),
        "greedy_raw": round(float(np.mean(s_grd)), 3),
        "greedy_plus_ls": round(float(np.mean(s_grd_ls)), 3),
        "std_solver_name": "Exact Branch-and-Bound",
        "std_solver": round(float(np.mean(s_opt)), 3),
        "exact_optimum": round(float(np.mean(s_opt)), 3),
        "ugt_ls_beats_or_ties_greedy_ls": bool(np.mean(s_ugt_ls) >= np.mean(s_grd_ls) - 1e-6),
        "ugt_ls_beats_or_ties_std": bool(np.mean(s_ugt_ls) >= np.mean(s_opt) - 1e-6),
        "sec": round(time.time() - t1, 2),
    }
    r = out["2_p_vs_np_vertex_cover"]
    print(f"  2. Vertex Cover | Raw UGT={r['ugt_v8_raw']:6.3f}  | UGT+LS={r['ugt_v8_plus_ls']:6.3f}  ({r['ugt_ls_exact_match_pct']:5.1f}% exact) | Greedy+LS={r['greedy_plus_ls']:6.3f}  | Exact B&B  ={r['std_solver']:6.3f}", flush=True)

    # -------------------------------------------------------------------------
    # 3. Graph 3-Coloring
    # -------------------------------------------------------------------------
    s_ugt, s_ugt_ls, s_grd, s_grd_ls, s_tabu = [], [], [], [], []
    t1 = time.time()
    for s in seeds:
        env = mb.Graph3ColorEnv(s)
        done = False
        while not done:
            (nf, ef, pm, am), pairs = env.to_graph()
            a = mb.ugt_pick(mdl, nf, ef, pm, am, env.n)
            done = env.step(a)
        s_ugt.append(env.score())
        s_ugt_ls.append(color_local_search(env.adj, env.color, steps=60, rng=rng))

        env_g = mb.Graph3ColorEnv(s)
        done = False
        while not done:
            done = env_g.step(env_g.greedy_action())
        s_grd.append(env_g.score())
        s_grd_ls.append(color_local_search(env_g.adj, env_g.color, steps=60, rng=rng))

        # Standard Solver: TabuCol (200 steps from random 3-coloring)
        rand_col = rng.integers(0, 3, size=env.n, dtype=np.int32)
        s_tabu.append(color_local_search(env.adj, rand_col, steps=200, rng=rng))

    out["3_p_vs_np_3coloring"] = {
        "label": "P vs. NP: Graph 3-Coloring (Karp-21)",
        "ugt_v8_raw": round(float(np.mean(s_ugt)), 3),
        "ugt_v8_plus_ls": round(float(np.mean(s_ugt_ls)), 3),
        "ugt_ls_valid_pct": round(float(100.0 * np.mean(np.array(s_ugt_ls) >= -1e-6)), 1),
        "greedy_raw": round(float(np.mean(s_grd)), 3),
        "greedy_plus_ls": round(float(np.mean(s_grd_ls)), 3),
        "std_solver_name": "TabuCol (200 steps)",
        "std_solver": round(float(np.mean(s_tabu)), 3),
        "std_solver_valid_pct": round(float(100.0 * np.mean(np.array(s_tabu) >= -1e-6)), 1),
        "exact_optimum": 0.0,
        "ugt_ls_beats_or_ties_greedy_ls": bool(np.mean(s_ugt_ls) >= np.mean(s_grd_ls) - 1e-6),
        "ugt_ls_beats_or_ties_std": bool(np.mean(s_ugt_ls) >= np.mean(s_tabu) - 1e-6),
        "sec": round(time.time() - t1, 2),
    }
    r = out["3_p_vs_np_3coloring"]
    print(f"  3. 3-Coloring   | Raw UGT={r['ugt_v8_raw']:6.3f}  | UGT+LS={r['ugt_v8_plus_ls']:6.3f}  ({r['ugt_ls_valid_pct']:5.1f}% valid) | Greedy+LS={r['greedy_plus_ls']:6.3f}  | TabuCol-200={r['std_solver']:6.3f}  ({r['std_solver_valid_pct']:5.1f}% valid) | Opt=0.000", flush=True)

    # -------------------------------------------------------------------------
    # 4. Yang-Mills Proxy: 2D Frustrated Spin-Glass Ground State
    # -------------------------------------------------------------------------
    s_ugt, s_ugt_ls, s_grd, s_grd_ls, s_sa, s_opt = [], [], [], [], [], []
    t1 = time.time()
    for s in seeds:
        env = mb.LatticeSpinGlassEnv(s)
        init_spin = env.spin.copy()
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            a = mb.ugt_pick(mdl, nf, ef, pm, am, env.n)
            done = env.step(a)
        s_ugt.append(env.score())
        s_ugt_ls.append(spin_local_search(env.J, env.spin, rng=rng, restarts=2))

        env_g = mb.LatticeSpinGlassEnv(s)
        done = False
        while not done:
            done = env_g.step(env_g.greedy_action())
        s_grd.append(env_g.score())
        s_grd_ls.append(spin_local_search(env_g.J, env_g.spin, rng=rng, restarts=2))

        s_sa.append(spin_simulated_annealing(env.J, init_spin, rng=rng, steps=400))
        s_opt.append(spin_exact_ground_state(env.J))

    out["4_yang_mills_spin_glass"] = {
        "label": "Yang-Mills Proxy: 2D Frustrated Spin-Glass",
        "ugt_v8_raw": round(float(np.mean(s_ugt)), 3),
        "ugt_v8_plus_ls": round(float(np.mean(s_ugt_ls)), 3),
        "ugt_ls_exact_ground_pct": round(float(100.0 * np.mean(np.array(s_ugt_ls) >= np.array(s_opt) - 1e-4)), 1),
        "greedy_raw": round(float(np.mean(s_grd)), 3),
        "greedy_plus_ls": round(float(np.mean(s_grd_ls)), 3),
        "std_solver_name": "Simulated Annealing (400 steps)",
        "std_solver": round(float(np.mean(s_sa)), 3),
        "std_solver_exact_ground_pct": round(float(100.0 * np.mean(np.array(s_sa) >= np.array(s_opt) - 1e-4)), 1),
        "exact_optimum": round(float(np.mean(s_opt)), 3),
        "ugt_ls_beats_or_ties_greedy_ls": bool(np.mean(s_ugt_ls) >= np.mean(s_grd_ls) - 1e-6),
        "ugt_ls_beats_or_ties_std": bool(np.mean(s_ugt_ls) >= np.mean(s_sa) - 1e-6),
        "sec": round(time.time() - t1, 2),
    }
    r = out["4_yang_mills_spin_glass"]
    print(f"  4. Spin-Glass   | Raw UGT={r['ugt_v8_raw']:6.3f}  | UGT+LS={r['ugt_v8_plus_ls']:6.3f}  ({r['ugt_ls_exact_ground_pct']:5.1f}% exact) | Greedy+LS={r['greedy_plus_ls']:6.3f}  | SA-400     ={r['std_solver']:6.3f}  ({r['std_solver_exact_ground_pct']:5.1f}% exact) | Exact={r['exact_optimum']:6.3f}", flush=True)

    # -------------------------------------------------------------------------
    # 5. Navier-Stokes Proxy: Nonlinear Flow Stability Control
    # -------------------------------------------------------------------------
    s_ugt, s_ugt_ls, s_grd, s_grd_ls, s_mpc = [], [], [], [], []
    t1 = time.time()
    for s in seeds:
        # Raw UGT
        env = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph()
            a = mb.ugt_pick(mdl, nf, ef, pm, am, env.n)
            done = env.step(a)
        s_ugt.append(env.score())

        # UGT + Top-3 2-Step Rollout Polish (evaluates only 3x3 = 9 pairs vs 10x10 = 100!)
        env_ul = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            nf, ef, pm, am = env_ul.to_graph()
            top3 = ugt_topk_actions(mdl, nf, ef, pm, am, env_ul.n, k=3)
            best_a, best_c = top3[0], 1e18
            for a1 in top3:
                for a2 in top3:
                    c = flow_2step_cost(env_ul, env_ul.u, a1, a2)
                    if c < best_c:
                        best_c, best_a = c, a1
            done = env_ul.step(best_a)
        s_ugt_ls.append(env_ul.score())

        # Raw Greedy
        env_g = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            done = env_g.step(env_g.greedy_action())
        s_grd.append(env_g.score())

        # Greedy + Top-3 2-Step Rollout Polish (top-3 highest u[i])
        env_gl = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            top3 = list(np.argsort(-env_gl.u)[:3])
            best_a, best_c = int(top3[0]), 1e18
            for a1 in top3:
                for a2 in top3:
                    c = flow_2step_cost(env_gl, env_gl.u, int(a1), int(a2))
                    if c < best_c:
                        best_c, best_a = c, int(a1)
            done = env_gl.step(best_a)
        s_grd_ls.append(env_gl.score())

        # Standard Solver: Exhaustive 2-Step Receding-Horizon MPC (all 10x10 = 100 pairs)
        env_m = mb.NonlinearFlowStabilityEnv(s)
        done = False
        while not done:
            best_a, best_c = 0, 1e18
            for a1 in range(env_m.n):
                for a2 in range(env_m.n):
                    c = flow_2step_cost(env_m, env_m.u, a1, a2)
                    if c < best_c:
                        best_c, best_a = c, a1
            done = env_m.step(best_a)
        s_mpc.append(env_m.score())

    out["5_navier_stokes_flow"] = {
        "label": "Navier-Stokes Proxy: Nonlinear Flow Control",
        "ugt_v8_raw": round(float(np.mean(s_ugt)), 3),
        "ugt_v8_plus_ls": round(float(np.mean(s_ugt_ls)), 3),
        "greedy_raw": round(float(np.mean(s_grd)), 3),
        "greedy_plus_ls": round(float(np.mean(s_grd_ls)), 3),
        "std_solver_name": "Exhaustive 2-Step MPC (100 rollouts/turn)",
        "std_solver": round(float(np.mean(s_mpc)), 3),
        "ugt_ls_beats_or_ties_greedy_raw": bool(np.mean(s_ugt_ls) >= np.mean(s_grd) - 1e-6),
        "ugt_ls_beats_or_ties_greedy_ls": bool(np.mean(s_ugt_ls) >= np.mean(s_grd_ls) - 1e-6),
        "ugt_ls_beats_or_ties_std": bool(np.mean(s_ugt_ls) >= np.mean(s_mpc) - 1e-6),
        "sec": round(time.time() - t1, 2),
    }
    r = out["5_navier_stokes_flow"]
    print(f"  5. Flow Control | Raw UGT={r['ugt_v8_raw']:8.2f} | UGT+LS={r['ugt_v8_plus_ls']:8.2f} | Greedy+LS={r['greedy_plus_ls']:8.2f} | Exhaustive MPC={r['std_solver']:8.2f}", flush=True)

    beats_raw_greedy = sum(
        1 for k, v in out.items() if v["ugt_v8_plus_ls"] >= v["greedy_raw"] - 1e-6
    )
    beats_greedy_ls = sum(
        1 for k, v in out.items() if v["ugt_ls_beats_or_ties_greedy_ls"]
    )
    beats_std = sum(
        1 for k, v in out.items() if v["ugt_ls_beats_or_ties_std"]
    )
    summary = {
        "disclaimer": "Computational proxy benchmarks inspired by Millennium Prize Problems — NOT theorem proving.",
        "ugt_ls_beats_or_ties_raw_greedy": f"{beats_raw_greedy}/5",
        "ugt_ls_beats_or_ties_greedy_ls": f"{beats_greedy_ls}/5",
        "ugt_ls_beats_or_ties_std_solver": f"{beats_std}/5",
        "elapsed_sec": round(time.time() - t0, 1),
        "proxies": out,
    }
    (OUT / "millennium_hybrid_vs_solvers.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY:", json.dumps({k: v for k, v in summary.items() if k != "proxies"}, indent=2), flush=True)


if __name__ == "__main__":
    main()
