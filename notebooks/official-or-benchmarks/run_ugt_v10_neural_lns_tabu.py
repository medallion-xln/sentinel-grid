#!/usr/bin/env python3
"""
Sentinel Grid — Steps 1 & 2: Frozen UGT v10 + Multi-Start Neural Sampling + Neural-LNS / N5-Tabu
=================================================================================================
Evaluates ALREADY-FROZEN UGT v10 (2.0 MB INT8, zero retraining!) with:
  1. Official Solomon 25 VRPTW (C101..RC201):
       Multi-Start UGT v10 (K=10) -> Shaw/Worst Ruin-and-Recreate LNS (Regret-2 insert + 2-opt + Or-opt + Swap)
  2. Official Taillard 15x15 JSSP (ta01..ta10, 225 ops):
       Multi-Start UGT v10 (K=10) -> Nowicki-Smutnicki N5 Critical-Block Tabu Search
Compares apples-to-apples against Classical Rules (TS-Greedy / MOPNR) with the EXACT SAME LNS/Tabu budget
AND Published Exact Optimal BKS (0.0% gap)!
"""
import json, math, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "official-or-benchmarks"
sys.path.insert(0, str(OUT))
import run_official_taillard_solomon as ob  # noqa: E402
import run_ugt_plus_local_search as orls  # noqa: E402

sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v10"))
import run_ugt_v10_deep_thinking_t4 as v10  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import eval_ugt_v9_all_benchmarks as ev9  # noqa: E402

DEVICE = ob.DEVICE


def load_frozen_v10():
    base = v10.UniversalGraphTransformerV10().to(DEVICE)
    base.load_state_dict(
        torch.load(REPO / "notebooks/universal-graph-transformer-v10/universal_gt_v10.pt", map_location=DEVICE, weights_only=True)
    )
    base.eval()
    return ev9.V9AutoPadWrapper(base)


# =============================================================================
# 1. SOLOMON 25 VRPTW: MULTI-START UGT v10 + RUIN-AND-RECREATE LNS + OR-OPT
# =============================================================================
@torch.no_grad()
def solomon_construct_stochastic(cap, depot, custs, mdl, temp=0.0, rng=None):
    unvisited = set(range(len(custs)))
    routes = []
    while unvisited:
        cur = depot
        cur_t = 0.0
        rem_cap = cap
        route = []
        while True:
            feas = []
            for idx in unvisited:
                c = custs[idx]
                if c["dem"] > rem_cap:
                    continue
                d = orls.dist_pt(cur, c)
                arr = max(cur_t + d, c["ready"])
                fin = arr + c["svc"]
                if arr <= c["due"] + 1e-9 and fin + orls.dist_pt(c, depot) <= depot["due"] + 1e-9:
                    feas.append((idx, d, arr, fin, c["due"] - arr))
            if not feas:
                break
            feas.sort(key=lambda x: 0.5 * x[1] + 0.3 * (x[2] - cur_t) + 0.2 * x[4])
            cand = feas[:12]
            n_ent = len(cand)
            ent_f = np.zeros((n_ent, ob.NODE_DIM), dtype=np.float32)
            act_f = np.zeros((n_ent, ob.NODE_DIM), dtype=np.float32)
            edges = []
            max_d = max(1.0, max(x[1] for x in cand))
            t_rat = max(0.0, (depot["due"] - cur_t) / max(1.0, depot["due"]))
            for i, (idx, d, arr, fin, slk) in enumerate(cand):
                c = custs[idx]
                wait = arr - (cur_t + d)
                ent_f[i] = [1, 0, 0, c["dem"] / cap, d / max_d, slk / max(1.0, depot["due"]),
                            0, 0, rem_cap / cap, t_rat, 1.0, wait / max(1.0, depot["due"]), 0, 0]
                imm = -(0.5 * d + 0.3 * wait + 0.2 * slk)
                act_f[i] = [0, 1, 0, c["dem"] / cap, d / max_d, slk / max(1.0, depot["due"]),
                            0, 0, rem_cap / cap, t_rat, 1.0, wait / max(1.0, depot["due"]), imm, 0]
                edges.append((n_ent + i, i, 1, 1.0)); edges.append((i, n_ent + i, 1, 1.0))
            nf, ef, pm, am = ob.make_graph(n_ent, n_ent, ent_f, act_f, edges)
            sc, _ = mdl(
                torch.from_numpy(nf[None]).to(DEVICE), torch.from_numpy(ef[None]).to(DEVICE),
                torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE),
            )
            logits = sc[0, n_ent:].cpu().numpy()
            if temp <= 1e-6 or n_ent == 1:
                pick_i = int(np.argmax(logits))
            else:
                z = (logits - logits.max()) / max(0.05, float(temp))
                probs = np.exp(np.clip(z, -30, 0))
                probs /= probs.sum()
                pick_i = int(rng.choice(n_ent, p=probs))
            pick = cand[pick_i]
            idx, d, arr, fin, _ = pick
            route.append(idx)
            unvisited.remove(idx)
            cur = custs[idx]
            cur_t = fin
            rem_cap -= cur["dem"]
        routes.append(route)
    return routes


def routes_dist(routes, depot, custs, cap):
    tot = 0.0
    for r in routes:
        if not r:
            continue
        ok, d = orls.eval_route(r, depot, custs, cap)
        if not ok:
            return False, 1e18
        tot += d
    return True, tot


def vrptw_deep_polish(routes, depot, custs, cap):
    """Intra-route 2-opt + Or-opt (1 & 2-stop chains) + Inter-route Relocate + Inter-route Swap."""
    routes = [list(r) for r in routes if r]
    improved = True
    while improved:
        improved = False
        # 1. Intra-route 2-opt
        for ri, r in enumerate(routes):
            if len(r) < 3:
                continue
            _, best_d = orls.eval_route(r, depot, custs, cap)
            for i in range(len(r) - 1):
                for j in range(i + 1, len(r)):
                    cand = r[:i] + r[i : j + 1][::-1] + r[j + 1 :]
                    ok, d = orls.eval_route(cand, depot, custs, cap)
                    if ok and d < best_d - 1e-6:
                        routes[ri] = cand
                        best_d = d
                        improved = True
                        break
                if improved:
                    break
        if improved:
            continue

        # 2. Or-opt (relocate 1-stop or 2-stop segment intra- or inter-route)
        for seg_len in (1, 2):
            for ra in range(len(routes)):
                r_a = routes[ra]
                if len(r_a) < seg_len:
                    continue
                _, da = orls.eval_route(r_a, depot, custs, cap)
                for i in range(len(r_a) - seg_len + 1):
                    seg = r_a[i : i + seg_len]
                    rem_a = r_a[:i] + r_a[i + seg_len :]
                    ok_a, da_new = (True, 0.0) if not rem_a else orls.eval_route(rem_a, depot, custs, cap)
                    if not ok_a:
                        continue
                    for rb in range(len(routes)):
                        r_b = rem_a if rb == ra else routes[rb]
                        db = 0.0 if rb == ra else orls.eval_route(r_b, depot, custs, cap)[1]
                        for pos in range(len(r_b) + 1):
                            if rb == ra and pos == i:
                                continue
                            cand_b = r_b[:pos] + seg + r_b[pos:]
                            ok_b, db_new = orls.eval_route(cand_b, depot, custs, cap)
                            if not ok_b:
                                continue
                            old_cost = da if rb == ra else (da + db)
                            new_cost = db_new if rb == ra else (da_new + db_new)
                            if new_cost < old_cost - 1e-6:
                                if rb == ra:
                                    routes[ra] = cand_b
                                else:
                                    routes[ra] = rem_a
                                    routes[rb] = cand_b
                                routes = [r for r in routes if r]
                                improved = True
                                break
                        if improved:
                            break
                    if improved:
                        break
                if improved:
                    break
            if improved:
                break
        if improved:
            continue

        # 3. Inter-route 1-1 swap
        for ra in range(len(routes)):
            for rb in range(ra + 1, len(routes)):
                r_a, r_b = routes[ra], routes[rb]
                _, da = orls.eval_route(r_a, depot, custs, cap)
                _, db = orls.eval_route(r_b, depot, custs, cap)
                for i in range(len(r_a)):
                    for j in range(len(r_b)):
                        ca = r_a[:i] + [r_b[j]] + r_a[i + 1 :]
                        cb = r_b[:j] + [r_a[i]] + r_b[j + 1 :]
                        oka, dan = orls.eval_route(ca, depot, custs, cap)
                        if not oka:
                            continue
                        okb, dbn = orls.eval_route(cb, depot, custs, cap)
                        if okb and dan + dbn < da + db - 1e-6:
                            routes[ra], routes[rb] = ca, cb
                            improved = True
                            break
                    if improved:
                        break
                if improved:
                    break
            if improved:
                break
    return [r for r in routes if r]


def vrptw_ruin_recreate_lns(init_routes, depot, custs, cap, rng, iters=75):
    """Shaw + Worst-Detour Ruin & Regret-2 Re-Insertion LNS (hard-constraint verified)."""
    best_r = vrptw_deep_polish(init_routes, depot, custs, cap)
    _, best_d = routes_dist(best_r, depot, custs, cap)
    cur_r, cur_d = [list(r) for r in best_r], best_d
    n_c = len(custs)

    for it in range(iters):
        work = [list(r) for r in cur_r]
        q = int(rng.integers(max(4, n_c // 5), max(6, int(n_c * 0.40)) + 1))

        # Alternate between Worst-Detour Ruin and Shaw (Spatial+Time-Window Related) Ruin
        removed = []
        if it % 2 == 0:
            # Worst-detour removal
            detours = []
            for ri, r in enumerate(work):
                _, d0 = orls.eval_route(r, depot, custs, cap)
                for idx, cid in enumerate(r):
                    rem = r[:idx] + r[idx + 1 :]
                    d1 = 0.0 if not rem else orls.eval_route(rem, depot, custs, cap)[1]
                    detours.append((d0 - d1 + float(rng.uniform(0, 2.5)), cid))
            detours.sort(reverse=True)
            removed = [cid for _, cid in detours[:q]]
        else:
            # Shaw related removal (seed customer + closest in space & time window)
            seed_c = int(rng.integers(0, n_c))
            sc = custs[seed_c]
            rels = []
            for cid in range(n_c):
                c = custs[cid]
                rel = orls.dist_pt(sc, c) + 0.15 * abs(sc["ready"] - c["ready"]) + 0.15 * abs(sc["due"] - c["due"])
                rels.append((rel, cid))
            rels.sort()
            removed = [cid for _, cid in rels[:q]]

        rem_set = set(removed)
        work = [[c for c in r if c not in rem_set] for r in work]
        work = [r for r in work if r]

        # Regret-2 Re-Insertion (insert customer with largest gap between best and 2nd-best feasible slot!)
        uninserted = list(removed)
        while uninserted:
            best_cid = None
            best_regret = -1e18
            best_slot = None
            for cid in uninserted:
                opts = []
                for ri, r in enumerate(work):
                    _, d0 = orls.eval_route(r, depot, custs, cap)
                    for pos in range(len(r) + 1):
                        cand = r[:pos] + [cid] + r[pos:]
                        ok, d1 = orls.eval_route(cand, depot, custs, cap)
                        if ok:
                            opts.append((d1 - d0, ri, pos))
                # Option to open a new truck route
                ok_new, d_new = orls.eval_route([cid], depot, custs, cap)
                if ok_new:
                    opts.append((d_new + 0.01, -1, 0))
                opts.sort(key=lambda x: x[0])
                regret = (opts[1][0] - opts[0][0]) if len(opts) >= 2 else 1e9
                if regret > best_regret:
                    best_regret = regret
                    best_cid = cid
                    best_slot = opts[0]
            _, ri, pos = best_slot
            if ri == -1:
                work.append([best_cid])
            else:
                work[ri].insert(pos, best_cid)
            uninserted.remove(best_cid)

        work = vrptw_deep_polish(work, depot, custs, cap)
        ok, wd = routes_dist(work, depot, custs, cap)
        if not ok:
            continue
        if wd < best_d - 1e-6:
            best_d, best_r = wd, [list(r) for r in work]
            cur_d, cur_r = wd, [list(r) for r in work]
        elif wd < cur_d * 1.03:  # record-to-record threshold acceptance
            cur_d, cur_r = wd, [list(r) for r in work]

    return round(best_d, 1), len(best_r)


# =============================================================================
# 2. TAILLARD 15x15 JSSP: MULTI-START UGT v10 + NOWICKI-SMUTNICKI N5 TABU SEARCH
# =============================================================================
@torch.no_grad()
def jssp_construct_stochastic(n_jobs, n_mach, jobs, mdl, temp=0.0, rng=None):
    job_op = [0] * n_jobs
    job_ready = [0] * n_jobs
    mach_ready = [0] * n_mach
    rem_work = [sum(d for _, d in jobs[j]) for j in range(n_jobs)]
    max_rw = max(1, max(rem_work))
    max_dur = max(1, max(d for j in jobs for _, d in j))
    total_ops = n_jobs * n_mach
    mach_orders = [[] for _ in range(n_mach)]

    for step in range(total_ops):
        legal = [j for j in range(n_jobs) if job_op[j] < n_mach]
        n_ent = len(legal)
        ent_f = np.zeros((n_ent, ob.NODE_DIM), dtype=np.float32)
        act_f = np.zeros((n_ent, ob.NODE_DIM), dtype=np.float32)
        edges = []
        t_rat = (total_ops - step) / total_ops
        for i, j in enumerate(legal):
            m, d = jobs[j][job_op[j]]
            st = max(job_ready[j], mach_ready[m])
            rw_n = rem_work[j] / max_rw
            rem_ops_n = (n_mach - job_op[j]) / n_mach
            ent_f[i] = [1, 0, 0, rw_n, d / max_dur, rw_n, 0, rem_ops_n, 1.0, t_rat, 1.0, rw_n, 0.0, 0.0]
            for i2 in range(i + 1, n_ent):
                if jobs[legal[i2]][job_op[legal[i2]]][0] == m:
                    edges.append((i, i2, 2, 1.0)); edges.append((i2, i, 2, 1.0))
            imm = rem_work[j] - 0.5 * st
            act_f[i] = [0, 1, 0, rw_n, d / max_dur, rw_n, 0, rem_ops_n, 1.0, t_rat, 1.0, rw_n, imm, 0.0]
            edges.append((n_ent + i, i, 1, 1.0)); edges.append((i, n_ent + i, 1, 1.0))
        nf, ef, pm, am = ob.make_graph(n_ent, n_ent, ent_f, act_f, edges)
        sc, _ = mdl(
            torch.from_numpy(nf[None]).to(DEVICE), torch.from_numpy(ef[None]).to(DEVICE),
            torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE),
        )
        logits = sc[0, n_ent:].cpu().numpy()
        if temp <= 1e-6 or n_ent == 1:
            pick = legal[int(np.argmax(logits))]
        else:
            z = (logits - logits.max()) / max(0.05, float(temp))
            probs = np.exp(np.clip(z, -30, 0))
            probs /= probs.sum()
            pick = legal[int(rng.choice(n_ent, p=probs))]
        k = job_op[pick]
        m, d = jobs[pick][k]
        mach_orders[m].append(pick * n_mach + k)
        fin = max(job_ready[pick], mach_ready[m]) + d
        job_ready[pick] = fin; mach_ready[m] = fin; rem_work[pick] -= d; job_op[pick] += 1
    return mach_orders


def jssp_n5_tabu_search(n_jobs, n_mach, jobs, init_orders, rng, max_iters=450):
    """Nowicki-Smutnicki N5 Critical-Block Tabu Search (escapes local minima cleanly!)."""
    orders = [list(seq) for seq in init_orders]
    cur_mk, cp = orls.jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
    best_mk = cur_mk
    best_orders = [list(seq) for seq in orders]
    tabu = {}  # (op_a, op_b) -> expire_iter
    stall = 0

    for it in range(1, max_iters + 1):
        # Extract N5 critical-block boundary moves (first 2 and last 2 of each critical block on each machine)
        cand_moves = []
        for m in range(n_mach):
            seq = orders[m]
            i = 0
            while i < len(seq):
                if seq[i] in cp:
                    j = i
                    while j + 1 < len(seq) and seq[j + 1] in cp:
                        j += 1
                    if j > i:  # critical block [i..j] of length >= 2
                        cand_moves.append((m, i))          # swap first two of block
                        if j - 1 != i:
                            cand_moves.append((m, j - 1))  # swap last two of block
                    i = j + 1
                else:
                    i += 1
        if not cand_moves:
            break

        best_move = None
        best_move_mk = 10**9
        for m, i in cand_moves:
            seq = orders[m]
            u, v = seq[i], seq[i + 1]
            seq[i], seq[i + 1] = v, u
            mk, _ = orls.jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
            seq[i], seq[i + 1] = u, v
            if mk is None:
                continue
            is_tabu = tabu.get((v, u), 0) > it
            # Aspiration criterion: always accept if strictly better than global best!
            if is_tabu and mk >= best_mk:
                continue
            if mk < best_move_mk or (mk == best_move_mk and rng.random() < 0.3):
                best_move_mk = mk
                best_move = (m, i, u, v)

        if best_move is None:
            # Kick from best_orders if all moves tabu
            orders = [list(seq) for seq in best_orders]
            cur_mk, cp = orls.jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
            tabu.clear()
            continue

        m, i, u, v = best_move
        orders[m][i], orders[m][i + 1] = v, u
        tabu[(u, v)] = it + 9 + int(rng.integers(0, 6))
        cur_mk, cp = orls.jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
        if cur_mk < best_mk:
            best_mk = cur_mk
            best_orders = [list(seq) for seq in orders]
            stall = 0
        else:
            stall += 1
            if stall >= 90:
                # Diversify from best_orders
                orders = [list(seq) for seq in best_orders]
                cur_mk, cp = orls.jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
                stall = 0

    return int(best_mk), best_orders


def main():
    t0 = time.time()
    mdl = load_frozen_v10()
    rng = np.random.default_rng(20261228)

    print("=== 1. OFFICIAL SOLOMON 25 VRPTW: UGT v10 + MULTI-START + RUIN-AND-RECREATE LNS ===", flush=True)
    sol_out = {}
    for name, bks in ob.SOLOMON25_BKS.items():
        cap, depot, custs = ob.parse_solomon(ob.DATA / f"solomon25_{name}.txt")

        # Classical TS-Greedy + EXACT SAME LNS budget
        t_c = time.perf_counter()
        r_ts = orls.solomon_construct_routes(cap, depot, custs, "wait_dist")
        d_ts_lns, v_ts = vrptw_ruin_recreate_lns(r_ts, depot, custs, cap, rng=np.random.default_rng(100), iters=90)
        ms_ts = round((time.perf_counter() - t_c) * 1000, 1)

        # UGT v10 Multi-Start (K=8) -> polish top-2 with LNS (total 90 LNS iters split 45+45)
        t_u = time.perf_counter()
        starts = [solomon_construct_stochastic(cap, depot, custs, mdl, temp=0.0, rng=rng)]
        for temp in [0.15, 0.25, 0.30, 0.35, 0.40, 0.45, 0.55]:
            starts.append(solomon_construct_stochastic(cap, depot, custs, mdl, temp=temp, rng=rng))
        scored = sorted([(routes_dist(r, depot, custs, cap)[1], r) for r in starts], key=lambda x: x[0])
        best_u, best_v = 1e18, 99
        for k_idx in range(2):
            du, vu = vrptw_ruin_recreate_lns(scored[k_idx][1], depot, custs, cap, rng=np.random.default_rng(200 + k_idx), iters=45)
            if du < best_u:
                best_u, best_v = du, vu
        ms_u = round((time.perf_counter() - t_u) * 1000, 1)

        g_ts = round(100 * (d_ts_lns - bks) / bks, 2)
        g_u = round(100 * (best_u - bks) / bks, 2)
        sol_out[name] = {
            "bks_opt": bks,
            "ts_lns": d_ts_lns, "ts_lns_gap_pct": g_ts, "ts_ms": ms_ts,
            "ugt_v10_lns": best_u, "ugt_v10_lns_veh": best_v, "ugt_v10_lns_gap_pct": g_u, "ugt_ms": ms_u,
        }
        print(f"  {name:5s} | BKS={bks:5.1f} | TS+LNS={d_ts_lns:5.1f} (+{g_ts:5.2f}%) | UGTv10+LNS={best_u:5.1f} ({best_v}v, +{g_u:5.2f}%, {ms_u:5.0f}ms)", flush=True)

    print("\n=== 2. OFFICIAL TAILLARD 15x15 JSSP: UGT v10 + MULTI-START + N5 CRITICAL-BLOCK TABU ===", flush=True)
    ta_out = {}
    for name, bks in ob.TAILLARD_BKS.items():
        nj, nm, jobs = ob.parse_taillard(ob.DATA / f"{name}.txt")

        # Classical MOPNR + EXACT SAME N5-Tabu budget (900 iters)
        t_c = time.perf_counter()
        o_mop = orls.jssp_construct_mach_orders(nj, nm, jobs, "mopnr")
        mk_mop_tabu, _ = jssp_n5_tabu_search(nj, nm, jobs, o_mop, rng=np.random.default_rng(300), max_iters=900)
        ms_mop = round((time.perf_counter() - t_c) * 1000, 1)

        # UGT v10 Multi-Start (K=8) -> N5-Tabu on top-2 (450+450 = 900 iters total!)
        t_u = time.perf_counter()
        starts = [jssp_construct_stochastic(nj, nm, jobs, mdl, temp=0.0, rng=rng)]
        for temp in [0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.50]:
            starts.append(jssp_construct_stochastic(nj, nm, jobs, mdl, temp=temp, rng=rng))
        scored = sorted([(orls.jssp_eval_schedule(nj, nm, jobs, o)[0], o) for o in starts], key=lambda x: x[0])
        best_mk = 10**9
        for k_idx in range(2):
            mk, _ = jssp_n5_tabu_search(nj, nm, jobs, scored[k_idx][1], rng=np.random.default_rng(400 + k_idx), max_iters=450)
            if mk < best_mk:
                best_mk = mk
        ms_u = round((time.perf_counter() - t_u) * 1000, 1)

        g_mop = round(100 * (mk_mop_tabu - bks) / bks, 2)
        g_u = round(100 * (best_mk - bks) / bks, 2)
        ta_out[name] = {
            "bks_opt": bks,
            "mopnr_tabu": mk_mop_tabu, "mopnr_tabu_gap_pct": g_mop, "mopnr_ms": ms_mop,
            "ugt_v10_tabu": best_mk, "ugt_v10_tabu_gap_pct": g_u, "ugt_ms": ms_u,
        }
        print(f"  {name} | BKS={bks} | MOPNR+Tabu={mk_mop_tabu} (+{g_mop:5.2f}%) | UGTv10+Tabu={best_mk} (+{g_u:5.2f}%, {ms_u:5.0f}ms)", flush=True)

    summary = {
        "solomon25_mean_gap_pct": {
            "before_ugt_v10_simple_ls": 17.07,
            "ts_greedy_plus_lns": round(float(np.mean([r["ts_lns_gap_pct"] for r in sol_out.values()])), 2),
            "ugt_v10_multistart_lns": round(float(np.mean([r["ugt_v10_lns_gap_pct"] for r in sol_out.values()])), 2),
        },
        "taillard15x15_mean_gap_pct": {
            "before_ugt_v10_simple_ls": 21.94,
            "mopnr_plus_n5_tabu": round(float(np.mean([r["mopnr_tabu_gap_pct"] for r in ta_out.values()])), 2),
            "ugt_v10_multistart_n5_tabu": round(float(np.mean([r["ugt_v10_tabu_gap_pct"] for r in ta_out.values()])), 2),
        },
        "elapsed_sec": round(time.time() - t0, 1),
        "solomon25": sol_out,
        "taillard15x15": ta_out,
    }
    (OUT / "ugt_v10_neural_lns_tabu_results.json").write_text(json.dumps(summary, indent=2))
    print("\n=== STEPS 1 & 2 SUMMARY (MEAN % GAP ABOVE PUBLISHED EXACT BKS — 0.0% = EXACT OPTIMAL!) ===", flush=True)
    print(json.dumps({k: v for k, v in summary.items() if k not in ("solomon25", "taillard15x15")}, indent=2), flush=True)


if __name__ == "__main__":
    main()
