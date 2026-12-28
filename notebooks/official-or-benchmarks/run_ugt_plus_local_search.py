#!/usr/bin/env python3
"""
Sentinel Grid — Frozen UGT v8 + Lightweight Local Search Hybrid (Zero Retraining!)
Tests adding fast, hard-constraint-verified local search on top of Frozen UGT v8:
  1. Official Solomon 25-Customer VRPTW (C101..RC201):
       UGT v8 warm-start -> Intra-route 2-opt + Intra/Inter-route Relocate + Inter-route Swap
  2. Official Taillard 15x15 JSSP (ta01..ta10, 225 ops):
       UGT v8 warm-start -> Critical-path machine-adjacent swap (N1 local search)
Compares head-to-head against Classic Rules + the EXACT SAME local search AND Published Exact BKS!
"""
import importlib.util, json, math, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "official-or-benchmarks"
sys.path.insert(0, str(OUT))
import run_official_taillard_solomon as ob  # noqa: E402


def dist_pt(a, b):
    return math.hypot(a["x"] - b["x"], a["y"] - b["y"])


def eval_route(route, depot, custs, cap):
    """Returns (feasible, total_distance) for a single truck route."""
    load = 0
    cur = depot
    t = 0.0
    d_sum = 0.0
    for idx in route:
        c = custs[idx]
        load += c["dem"]
        if load > cap:
            return False, 1e18
        d = dist_pt(cur, c)
        d_sum += d
        arr = max(t + d, c["ready"])
        if arr > c["due"] + 1e-9:
            return False, 1e18
        t = arr + c["svc"]
        cur = c
    d_back = dist_pt(cur, depot)
    if t + d_back > depot["due"] + 1e-9:
        return False, 1e18
    return True, d_sum + d_back


def solomon_construct_routes(cap, depot, custs, policy="wait_dist", mdl=None):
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
                d = dist_pt(cur, c)
                arr = max(cur_t + d, c["ready"])
                fin = arr + c["svc"]
                if arr <= c["due"] + 1e-9 and fin + dist_pt(c, depot) <= depot["due"] + 1e-9:
                    feas.append((idx, d, arr, fin, c["due"] - arr))
            if not feas:
                break
            if policy == "wait_dist":
                pick = min(feas, key=lambda x: 0.5 * x[1] + 0.3 * (x[2] - cur_t) + 0.2 * x[4])
            else:
                feas.sort(key=lambda x: 0.5 * x[1] + 0.3 * (x[2] - cur_t) + 0.2 * x[4])
                cand = feas[:12]
                n_ent = len(cand)
                ent_f = np.zeros((n_ent, ob.NODE_DIM), dtype=np.float32)
                act_f = np.zeros((n_ent, ob.NODE_DIM), dtype=np.float32)
                edges = []
                max_d = max(1.0, max(x[1] for x in cand))
                for i, (idx, d, arr, fin, slack) in enumerate(cand):
                    c = custs[idx]
                    urg = 1.0 / (1.0 + slack / 40.0)
                    wait = arr - (cur_t + d)
                    ent_f[i] = [1, 0, 0, c["dem"] / cap, d / max_d, urg, 0, 0, rem_cap / cap,
                                (depot["due"] - fin) / depot["due"], 1.0, urg, 0.0, 0.0]
                    for i2 in range(i + 1, n_ent):
                        d12 = dist_pt(c, custs[cand[i2][0]])
                        if d12 < 20.0:
                            w = 1.0 - d12 / 20.0
                            edges.append((i, i2, 3, w)); edges.append((i2, i, 3, w))
                    imm = -(0.5 * d + 0.3 * (d + wait) + 0.2 * slack)
                    act_f[i] = [0, 1, 0, c["dem"] / cap, d / max_d, urg, 0, 0, rem_cap / cap,
                                (depot["due"] - fin) / depot["due"], 1.0, urg, imm, 0.0]
                    edges.append((n_ent + i, i, 1, 1.0)); edges.append((i, n_ent + i, 1, 1.0))
                nf, ef, pm, am = ob.make_graph(n_ent, n_ent, ent_f, act_f, edges)
                with torch.no_grad():
                    sc, _ = mdl(torch.from_numpy(nf[None]).to(ob.DEVICE), torch.from_numpy(ef[None]).to(ob.DEVICE),
                                torch.from_numpy(pm[None]).to(ob.DEVICE), torch.from_numpy(am[None]).to(ob.DEVICE))
                pick = cand[int(sc[0].argmax().item()) - n_ent]
            idx, d, arr, fin, _ = pick
            route.append(idx)
            cur = custs[idx]
            cur_t = fin
            rem_cap -= cur["dem"]
            unvisited.remove(idx)
        routes.append(route)
    return routes


def vrptw_route_swap_local_search(routes, depot, custs, cap, max_iters=60):
    routes = [list(r) for r in routes if r]
    costs = [eval_route(r, depot, custs, cap)[1] for r in routes]

    for _ in range(max_iters):
        improved = False
        # 1. Intra-route 2-opt
        for ri in range(len(routes)):
            r = routes[ri]
            n = len(r)
            for i in range(n - 1):
                for j in range(i + 1, n):
                    cand = r[:i] + r[i:j + 1][::-1] + r[j + 1:]
                    ok, c = eval_route(cand, depot, custs, cap)
                    if ok and c < costs[ri] - 1e-6:
                        routes[ri] = cand; costs[ri] = c; improved = True; break
                if improved: break
        if improved: continue

        # 2. Intra-route & Inter-route Relocate (moving a stop to a better truck/position — can eliminate trucks!)
        for r1 in range(len(routes)):
            for i in range(len(routes[r1])):
                node = routes[r1][i]
                rem1 = routes[r1][:i] + routes[r1][i + 1:]
                ok1, c1 = (True, 0.0) if not rem1 else eval_route(rem1, depot, custs, cap)
                if not ok1: continue
                for r2 in range(len(routes)):
                    base_r2 = rem1 if r2 == r1 else routes[r2]
                    old_pair = costs[r1] if r2 == r1 else (costs[r1] + costs[r2])
                    for pos in range(len(base_r2) + 1):
                        if r2 == r1 and pos == i: continue
                        ins2 = base_r2[:pos] + [node] + base_r2[pos:]
                        ok2, c2 = eval_route(ins2, depot, custs, cap)
                        new_pair = c2 if r2 == r1 else (c1 + c2)
                        if ok2 and new_pair < old_pair - 1e-6:
                            if r2 == r1:
                                routes[r1] = ins2; costs[r1] = c2
                            else:
                                routes[r1] = rem1; costs[r1] = c1
                                routes[r2] = ins2; costs[r2] = c2
                            improved = True; break
                    if improved: break
                if improved: break
            if improved: break
        if improved:
            routes = [r for r in routes if r]
            costs = [eval_route(r, depot, custs, cap)[1] for r in routes]
            continue

        # 3. Inter-route Swap (swap two stops across two trucks)
        for r1 in range(len(routes)):
            for r2 in range(r1 + 1, len(routes)):
                for i in range(len(routes[r1])):
                    for j in range(len(routes[r2])):
                        c_r1 = routes[r1][:i] + [routes[r2][j]] + routes[r1][i + 1:]
                        c_r2 = routes[r2][:j] + [routes[r1][i]] + routes[r2][j + 1:]
                        ok1, c1 = eval_route(c_r1, depot, custs, cap)
                        if not ok1: continue
                        ok2, c2 = eval_route(c_r2, depot, custs, cap)
                        if ok2 and (c1 + c2) < (costs[r1] + costs[r2]) - 1e-6:
                            routes[r1], routes[r2] = c_r1, c_r2
                            costs[r1], costs[r2] = c1, c2
                            improved = True; break
                    if improved: break
                if improved: break
            if improved: break
        if not improved:
            break

    # Final hard verification across all routes
    seen = set()
    total = 0.0
    for r in routes:
        ok, c = eval_route(r, depot, custs, cap)
        assert ok, "Infeasible VRPTW route produced!"
        total += c
        seen.update(r)
    assert len(seen) == len(custs), "Missing customer in VRPTW solution!"
    return round(total, 1), len(routes)


# =============================================================================
# Taillard JSSP: Constructive Sequence + Critical-Path Adjacent-Swap Local Search
# =============================================================================
def jssp_eval_schedule(n_jobs, n_mach, jobs, mach_orders):
    """Exact topological makespan + critical path extraction. Returns (None, None) if cycle."""
    n_ops = n_jobs * n_mach
    indeg = [0] * n_ops
    adj = [[] for _ in range(n_ops)]
    dur = [0] * n_ops
    for j in range(n_jobs):
        for k in range(n_mach):
            op = j * n_mach + k
            dur[op] = jobs[j][k][1]
            if k + 1 < n_mach:
                adj[op].append(op + 1)
                indeg[op + 1] += 1
    for m in range(n_mach):
        seq = mach_orders[m]
        for idx in range(len(seq) - 1):
            u, v = seq[idx], seq[idx + 1]
            adj[u].append(v)
            indeg[v] += 1
    q = [u for u in range(n_ops) if indeg[u] == 0]
    start = [0] * n_ops
    pred = [-1] * n_ops
    visited = 0
    while q:
        u = q.pop()
        visited += 1
        fin = start[u] + dur[u]
        for v in adj[u]:
            if fin > start[v]:
                start[v] = fin
                pred[v] = u
            indeg[v] -= 1
            if indeg[v] == 0:
                q.append(v)
    if visited != n_ops:
        return None, None
    end_op = max(range(n_ops), key=lambda u: start[u] + dur[u])
    makespan = start[end_op] + dur[end_op]
    cp = set()
    cur = end_op
    while cur != -1:
        cp.add(cur)
        cur = pred[cur]
    return makespan, cp


def jssp_construct_mach_orders(n_jobs, n_mach, jobs, policy="mopnr", mdl=None):
    job_op = [0] * n_jobs
    job_ready = [0.0] * n_jobs
    mach_ready = [0.0] * n_mach
    rem_work = [sum(d for _, d in jobs[j]) for j in range(n_jobs)]
    max_rw = max(rem_work)
    max_dur = max(d for j in jobs for _, d in j)
    total_ops = n_jobs * n_mach
    mach_orders = [[] for _ in range(n_mach)]

    for step in range(total_ops):
        legal = [j for j in range(n_jobs) if job_op[j] < n_mach]
        if policy == "mopnr":
            pick = max(legal, key=lambda j: n_mach - job_op[j])
        else:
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
            with torch.no_grad():
                sc, _ = mdl(torch.from_numpy(nf[None]).to(ob.DEVICE), torch.from_numpy(ef[None]).to(ob.DEVICE),
                            torch.from_numpy(pm[None]).to(ob.DEVICE), torch.from_numpy(am[None]).to(ob.DEVICE))
            pick = legal[int(sc[0].argmax().item()) - n_ent]
        k = job_op[pick]
        m, d = jobs[pick][k]
        mach_orders[m].append(pick * n_mach + k)
        fin = max(job_ready[pick], mach_ready[m]) + d
        job_ready[pick] = fin; mach_ready[m] = fin; rem_work[pick] -= d; job_op[pick] += 1
    return mach_orders


def jssp_critical_swap_search(n_jobs, n_mach, jobs, mach_orders, max_iters=120):
    orders = [list(seq) for seq in mach_orders]
    best_mk, cp = jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
    for _ in range(max_iters):
        best_move = None
        best_new_mk = best_mk
        for m in range(n_mach):
            seq = orders[m]
            for i in range(len(seq) - 1):
                if seq[i] in cp and seq[i + 1] in cp:
                    seq[i], seq[i + 1] = seq[i + 1], seq[i]
                    mk, _ = jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
                    seq[i], seq[i + 1] = seq[i + 1], seq[i]
                    if mk is not None and mk < best_new_mk:
                        best_new_mk = mk
                        best_move = (m, i)
        if best_move is None:
            break
        m, i = best_move
        orders[m][i], orders[m][i + 1] = orders[m][i + 1], orders[m][i]
        best_mk, cp = jssp_eval_schedule(n_jobs, n_mach, jobs, orders)
    return best_mk


def main():
    _, m8 = ob.load_frozen_models()

    print("=== 1. OFFICIAL SOLOMON 25 VRPTW: UGT v8 + ROUTE-SWAPPING LOCAL SEARCH ===", flush=True)
    sol_out = {}
    for name, bks in ob.SOLOMON25_BKS.items():
        cap, depot, custs = ob.parse_solomon(ob.DATA / f"solomon25_{name}.txt")
        t0 = time.perf_counter()
        r_ts = solomon_construct_routes(cap, depot, custs, "wait_dist")
        d_ts_raw = round(sum(eval_route(r, depot, custs, cap)[1] for r in r_ts), 1)
        d_ts_ls, v_ts_ls = vrptw_route_swap_local_search(r_ts, depot, custs, cap)
        ms_ts = round((time.perf_counter() - t0) * 1000, 1)

        t0 = time.perf_counter()
        r_u8 = solomon_construct_routes(cap, depot, custs, "ugt", m8)
        d_u8_raw = round(sum(eval_route(r, depot, custs, cap)[1] for r in r_u8), 1)
        d_u8_ls, v_u8_ls = vrptw_route_swap_local_search(r_u8, depot, custs, cap)
        ms_u8 = round((time.perf_counter() - t0) * 1000, 1)

        sol_out[name] = {
            "bks_opt": bks,
            "ts_greedy_raw": d_ts_raw, "ts_greedy_plus_ls": d_ts_ls, "ts_ls_gap_pct": round(100 * (d_ts_ls - bks) / bks, 2),
            "ugt_v8_raw": d_u8_raw, "ugt_v8_plus_ls": d_u8_ls, "ugt_v8_ls_veh": v_u8_ls,
            "ugt_v8_ls_gap_pct": round(100 * (d_u8_ls - bks) / bks, 2), "ugt_v8_ls_ms": ms_u8,
        }
        print(f"  {name:5s} | BKS={bks:5.1f} | TS+LS={d_ts_ls:5.1f} (+{sol_out[name]['ts_ls_gap_pct']:5.2f}%) | UGTv8 raw={d_u8_raw:5.1f} -> +LS={d_u8_ls:5.1f} ({v_u8_ls}v, +{sol_out[name]['ugt_v8_ls_gap_pct']:5.2f}%, {ms_u8:5.0f}ms)", flush=True)

    print("\n=== 2. OFFICIAL TAILLARD 15x15 JSSP: UGT v8 + CRITICAL-SWAP LOCAL SEARCH ===", flush=True)
    ta_out = {}
    for name, bks in ob.TAILLARD_BKS.items():
        nj, nm, jobs = ob.parse_taillard(ob.DATA / f"{name}.txt")
        o_mop = jssp_construct_mach_orders(nj, nm, jobs, "mopnr")
        mk_mop_raw, _ = jssp_eval_schedule(nj, nm, jobs, o_mop)
        mk_mop_ls = jssp_critical_swap_search(nj, nm, jobs, o_mop)

        t0 = time.perf_counter()
        o_u8 = jssp_construct_mach_orders(nj, nm, jobs, "ugt", m8)
        mk_u8_raw, _ = jssp_eval_schedule(nj, nm, jobs, o_u8)
        mk_u8_ls = jssp_critical_swap_search(nj, nm, jobs, o_u8)
        ms_u8 = round((time.perf_counter() - t0) * 1000, 1)

        ta_out[name] = {
            "bks_opt": bks,
            "mopnr_raw": mk_mop_raw, "mopnr_plus_ls": mk_mop_ls, "mopnr_ls_gap_pct": round(100 * (mk_mop_ls - bks) / bks, 2),
            "ugt_v8_raw": mk_u8_raw, "ugt_v8_plus_ls": mk_u8_ls, "ugt_v8_ls_gap_pct": round(100 * (mk_u8_ls - bks) / bks, 2),
            "ugt_v8_ls_ms": ms_u8,
        }
        print(f"  {name} | BKS={bks} | MOPNR+LS={mk_mop_ls} (+{ta_out[name]['mopnr_ls_gap_pct']:5.2f}%) | UGTv8 raw={mk_u8_raw} -> +LS={mk_u8_ls} (+{ta_out[name]['ugt_v8_ls_gap_pct']:5.2f}%, {ms_u8:5.0f}ms)", flush=True)

    summary = {
        "solomon25_mean_gap_pct": {
            "ugt_v8_raw": round(float(np.mean([100 * (r["ugt_v8_raw"] - r["bks_opt"]) / r["bks_opt"] for r in sol_out.values()])), 2),
            "ts_greedy_plus_ls": round(float(np.mean([r["ts_ls_gap_pct"] for r in sol_out.values()])), 2),
            "ugt_v8_plus_ls": round(float(np.mean([r["ugt_v8_ls_gap_pct"] for r in sol_out.values()])), 2),
        },
        "taillard15x15_mean_gap_pct": {
            "ugt_v8_raw": round(float(np.mean([100 * (r["ugt_v8_raw"] - r["bks_opt"]) / r["bks_opt"] for r in ta_out.values()])), 2),
            "mopnr_plus_ls": round(float(np.mean([r["mopnr_ls_gap_pct"] for r in ta_out.values()])), 2),
            "ugt_v8_plus_ls": round(float(np.mean([r["ugt_v8_ls_gap_pct"] for r in ta_out.values()])), 2),
        },
        "solomon25": sol_out,
        "taillard15x15": ta_out,
    }
    (OUT / "ugt_v8_plus_local_search_results.json").write_text(json.dumps(summary, indent=2))
    print("\nHYBRID SUMMARY (MEAN % GAP ABOVE PUBLISHED OPTIMAL BKS — LOWER IS BETTER):")
    print(json.dumps({k: v for k, v in summary.items() if k not in ("solomon25", "taillard15x15")}, indent=2))


if __name__ == "__main__":
    main()
