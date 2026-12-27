#!/usr/bin/env python3
"""
Sentinel Grid — Milestone 1: Official Published OR Benchmarks (Zero Retraining!)
Evaluates ALREADY-FROZEN UGT v6 (900 KB INT8 / 236K) and UGT v8 (2 MB INT8 / 550K)
on REAL official published benchmark files:
  1. Taillard 15x15 JSSP (ta01..ta10, 225 operations each, JSPLIB) vs. SPT, MWKR, MOPNR, Published Optimal BKS
  2. Solomon 25-Customer VRPTW (C101, C201, R101, R201, RC101, RC201) vs. Nearest-Feasible, EDD, Published Optimal BKS
"""
import json, math, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
DATA = REPO / "notebooks" / "official-or-benchmarks" / "data"
OUT = REPO / "notebooks" / "official-or-benchmarks"

sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v6"))
import run_ugt_v6_7domain_lodo as ugt6  # noqa: E402

DEVICE = ugt6.DEVICE
NODE_DIM = ugt6.NODE_DIM
make_graph = ugt6.make_graph

# Published exact optimal Best-Known Solutions (BKS)
TAILLARD_BKS = {
    "ta01": 1231, "ta02": 1244, "ta03": 1218, "ta04": 1175, "ta05": 1224,
    "ta06": 1238, "ta07": 1227, "ta08": 1217, "ta09": 1274, "ta10": 1241,
}
SOLOMON25_BKS = {
    "C101": 191.3, "C201": 214.7, "R101": 617.1, "R201": 463.3, "RC101": 461.1, "RC201": 360.2,
}


def load_frozen_models():
    m6 = ugt6.UniversalGraphTransformerV6().to(DEVICE)
    m6.load_state_dict(torch.load(REPO / "notebooks/universal-graph-transformer-v6/universal_gt_v6.pt", map_location=DEVICE, weights_only=True))
    m6.eval()

    # Load UGT v8 (4L, 128d) cleanly via its own module
    import importlib.util
    spec = importlib.util.spec_from_file_location("ugt8_mod", REPO / "notebooks/universal-graph-transformer-v8/run_ugt_v8_core_intelligence.py")
    u8 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(u8)
    m8 = u8.UniversalGraphTransformerV6().to(DEVICE)
    m8.load_state_dict(torch.load(REPO / "notebooks/universal-graph-transformer-v8/universal_gt_v8.pt", map_location=DEVICE, weights_only=True))
    m8.eval()
    return m6, m8


def parse_taillard(path):
    lines = [ln.strip() for ln in path.read_text().splitlines() if ln.strip() and not ln.strip().startswith("#")]
    n_jobs, n_mach = map(int, lines[0].split())
    jobs = []
    for ln in lines[1:1 + n_jobs]:
        nums = list(map(int, ln.split()))
        jobs.append([(nums[2 * k], nums[2 * k + 1]) for k in range(n_mach)])
    return n_jobs, n_mach, jobs


@torch.no_grad()
def solve_taillard(n_jobs, n_mach, jobs, policy="mwkr", mdl=None):
    t0 = time.perf_counter()
    job_op = [0] * n_jobs
    job_ready = [0.0] * n_jobs
    mach_ready = [0.0] * n_mach
    rem_work = [sum(d for _, d in jobs[j]) for j in range(n_jobs)]
    max_rw = max(rem_work)
    max_dur = max(d for j in jobs for _, d in j)
    total_ops = n_jobs * n_mach

    for step in range(total_ops):
        legal = [j for j in range(n_jobs) if job_op[j] < n_mach]
        if policy == "spt":
            pick = min(legal, key=lambda j: jobs[j][job_op[j]][1])
        elif policy == "mwkr":
            pick = max(legal, key=lambda j: rem_work[j])
        elif policy == "mopnr":
            pick = max(legal, key=lambda j: n_mach - job_op[j])
        else:
            # Build compact 15-job frontier relational graph (each job = entity + next op = action)
            n_ent = len(legal)
            ent_f = np.zeros((n_ent, NODE_DIM), dtype=np.float32)
            act_f = np.zeros((n_ent, NODE_DIM), dtype=np.float32)
            edges = []
            t_rat = (total_ops - step) / total_ops
            for i, j in enumerate(legal):
                m, d = jobs[j][job_op[j]]
                start = max(job_ready[j], mach_ready[m])
                rw_n = rem_work[j] / max_rw
                rem_ops_n = (n_mach - job_op[j]) / n_mach
                ent_f[i] = [1, 0, 0, rw_n, d / max_dur, rw_n, 0, rem_ops_n, 1.0, t_rat, 1.0, rw_n, 0.0, 0.0]
                # Machine conflict edges between frontier operations competing for same machine
                for i2 in range(i + 1, n_ent):
                    if jobs[legal[i2]][job_op[legal[i2]]][0] == m:
                        edges.append((i, i2, 2, 1.0)); edges.append((i2, i, 2, 1.0))
                # Universal critical-path priority: remaining work minus earliest-start delay
                imm = rem_work[j] - 0.5 * start
                act_f[i] = [0, 1, 0, rw_n, d / max_dur, rw_n, 0, rem_ops_n, 1.0, t_rat, 1.0, rw_n, imm, 0.0]
                edges.append((n_ent + i, i, 1, 1.0)); edges.append((i, n_ent + i, 1, 1.0))
            nf, ef, pm, am = make_graph(n_ent, n_ent, ent_f, act_f, edges)
            sc, _ = mdl(torch.from_numpy(nf[None]).to(DEVICE), torch.from_numpy(ef[None]).to(DEVICE),
                        torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
            pick = legal[int(sc[0].argmax().item()) - n_ent]

        m, d = jobs[pick][job_op[pick]]
        finish = max(job_ready[pick], mach_ready[m]) + d
        job_ready[pick] = finish
        mach_ready[m] = finish
        rem_work[pick] -= d
        job_op[pick] += 1

    ms = (time.perf_counter() - t0) * 1000.0
    return int(max(job_ready)), round(ms, 1)


def parse_solomon(path):
    lines = [ln.strip() for ln in path.read_text().splitlines() if ln.strip()]
    cap = 200
    for i, ln in enumerate(lines):
        if ln.startswith("NUMBER") and i + 1 < len(lines):
            cap = int(lines[i + 1].split()[1])
            break
    custs = []
    for ln in lines:
        parts = ln.split()
        if len(parts) == 7 and all(p.lstrip("-").isdigit() for p in parts):
            cid, x, y, dem, rdy, due, svc = map(int, parts)
            custs.append({"id": cid, "x": float(x), "y": float(y), "dem": dem, "ready": float(rdy), "due": float(due), "svc": float(svc)})
    return cap, custs[0], custs[1:]


@torch.no_grad()
def solve_solomon(cap, depot, custs, policy="nearest", mdl=None):
    t0 = time.perf_counter()
    unvisited = set(range(len(custs)))
    total_dist = 0.0
    vehicles = 0

    def dist(a, b):
        return math.hypot(a["x"] - b["x"], a["y"] - b["y"])

    while unvisited:
        vehicles += 1
        cur = depot
        cur_t = 0.0
        rem_cap = cap
        while True:
            feas = []
            for idx in unvisited:
                c = custs[idx]
                if c["dem"] > rem_cap:
                    continue
                d = dist(cur, c)
                arr = max(cur_t + d, c["ready"])
                fin = arr + c["svc"]
                back = fin + dist(c, depot)
                if arr <= c["due"] + 1e-9 and back <= depot["due"] + 1e-9:
                    feas.append((idx, d, arr, fin, c["due"] - arr))
            if not feas:
                total_dist += dist(cur, depot)
                break

            if policy == "nearest":
                pick = min(feas, key=lambda x: x[1])
            elif policy == "edd":
                pick = min(feas, key=lambda x: (custs[x[0]]["due"], x[1]))
            elif policy == "wait_dist":
                # Classic Solomon nearest-in-time-and-space heuristic
                pick = min(feas, key=lambda x: 0.5 * x[1] + 0.3 * (x[2] - cur_t) + 0.2 * x[4])
            else:
                # Top-12 feasible candidates in universal graph
                feas.sort(key=lambda x: 0.5 * x[1] + 0.3 * (x[2] - cur_t) + 0.2 * x[4])
                cand = feas[:12]
                n_ent = len(cand)
                ent_f = np.zeros((n_ent, NODE_DIM), dtype=np.float32)
                act_f = np.zeros((n_ent, NODE_DIM), dtype=np.float32)
                edges = []
                max_d = max(1.0, max(x[1] for x in cand))
                for i, (idx, d, arr, fin, slack) in enumerate(cand):
                    c = custs[idx]
                    urg = 1.0 / (1.0 + slack / 40.0)
                    wait = arr - (cur_t + d)
                    ent_f[i] = [1, 0, 0, c["dem"] / cap, d / max_d, urg, 0, 0, rem_cap / cap,
                                (depot["due"] - fin) / depot["due"], 1.0, urg, 0.0, 0.0]
                    # Spatial proximity support edges between nearby feasible customers
                    for i2 in range(i + 1, n_ent):
                        d12 = dist(c, custs[cand[i2][0]])
                        if d12 < 20.0:
                            w = 1.0 - d12 / 20.0
                            edges.append((i, i2, 3, w)); edges.append((i2, i, 3, w))
                    imm = -(0.5 * d + 0.3 * (d + wait) + 0.2 * slack)
                    act_f[i] = [0, 1, 0, c["dem"] / cap, d / max_d, urg, 0, 0, rem_cap / cap,
                                (depot["due"] - fin) / depot["due"], 1.0, urg, imm, 0.0]
                    edges.append((n_ent + i, i, 1, 1.0)); edges.append((i, n_ent + i, 1, 1.0))
                nf, ef, pm, am = make_graph(n_ent, n_ent, ent_f, act_f, edges)
                sc, _ = mdl(torch.from_numpy(nf[None]).to(DEVICE), torch.from_numpy(ef[None]).to(DEVICE),
                            torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
                pick = cand[int(sc[0].argmax().item()) - n_ent]

            idx, d, arr, fin, _ = pick
            total_dist += d
            cur = custs[idx]
            cur_t = fin
            rem_cap -= cur["dem"]
            unvisited.remove(idx)

    ms = (time.perf_counter() - t0) * 1000.0
    return round(total_dist, 1), vehicles, round(ms, 1)


def main():
    m6, m8 = load_frozen_models()
    print("=== OFFICIAL TAILLARD 15x15 JSSP (ta01..ta10, 225 ops each, ZERO RETRAINING) ===", flush=True)
    ta_res = {}
    for name, bks in TAILLARD_BKS.items():
        nj, nm, jobs = parse_taillard(DATA / f"{name}.txt")
        spt, _ = solve_taillard(nj, nm, jobs, "spt")
        mwkr, _ = solve_taillard(nj, nm, jobs, "mwkr")
        mopnr, _ = solve_taillard(nj, nm, jobs, "mopnr")
        v6, t6 = solve_taillard(nj, nm, jobs, "ugt", m6)
        v8, t8 = solve_taillard(nj, nm, jobs, "ugt", m8)
        ta_res[name] = {
            "bks_opt": bks, "spt": spt, "mwkr": mwkr, "mopnr": mopnr,
            "ugt_v6": v6, "ugt_v6_ms": t6, "ugt_v8": v8, "ugt_v8_ms": t8,
            "v6_gap_pct": round(100.0 * (v6 - bks) / bks, 2),
            "v8_gap_pct": round(100.0 * (v8 - bks) / bks, 2),
            "mwkr_gap_pct": round(100.0 * (mwkr - bks) / bks, 2),
        }
        print(f"  {name} | BKS={bks:4d} | SPT={spt:4d} | MWKR={mwkr:4d} | MOPNR={mopnr:4d} | UGTv6={v6:4d} ({t6:5.0f}ms) | UGTv8={v8:4d} ({t8:5.0f}ms)", flush=True)

    print("\n=== OFFICIAL SOLOMON 25-CUSTOMER VRPTW (C101..RC201, ZERO RETRAINING) ===", flush=True)
    sol_res = {}
    for name, bks in SOLOMON25_BKS.items():
        cap, depot, custs = parse_solomon(DATA / f"solomon25_{name}.txt")
        near, near_v, _ = solve_solomon(cap, depot, custs, "nearest")
        edd, edd_v, _ = solve_solomon(cap, depot, custs, "edd")
        wd, wd_v, _ = solve_solomon(cap, depot, custs, "wait_dist")
        v6, v6_v, t6 = solve_solomon(cap, depot, custs, "ugt", m6)
        v8, v8_v, t8 = solve_solomon(cap, depot, custs, "ugt", m8)
        sol_res[name] = {
            "bks_opt": bks, "nearest": near, "edd": edd, "time_space_greedy": wd,
            "ugt_v6": v6, "ugt_v6_veh": v6_v, "ugt_v6_ms": t6,
            "ugt_v8": v8, "ugt_v8_veh": v8_v, "ugt_v8_ms": t8,
            "v6_gap_pct": round(100.0 * (v6 - bks) / bks, 2),
            "v8_gap_pct": round(100.0 * (v8 - bks) / bks, 2),
        }
        print(f"  {name:5s} | BKS={bks:5.1f} | Near={near:5.1f} | EDD={edd:5.1f} | TS-Gr={wd:5.1f} | UGTv6={v6:5.1f} ({v6_v}v, {t6:4.0f}ms) | UGTv8={v8:5.1f} ({v8_v}v, {t8:4.0f}ms)", flush=True)

    summary = {
        "taillard_15x15_mean_gap_vs_opt_pct": {
            "spt": round(float(np.mean([100.0 * (r["spt"] - r["bks_opt"]) / r["bks_opt"] for r in ta_res.values()])), 2),
            "mwkr": round(float(np.mean([r["mwkr_gap_pct"] for r in ta_res.values()])), 2),
            "mopnr": round(float(np.mean([100.0 * (r["mopnr"] - r["bks_opt"]) / r["bks_opt"] for r in ta_res.values()])), 2),
            "ugt_v6": round(float(np.mean([r["v6_gap_pct"] for r in ta_res.values()])), 2),
            "ugt_v8": round(float(np.mean([r["v8_gap_pct"] for r in ta_res.values()])), 2),
        },
        "solomon25_mean_gap_vs_opt_pct": {
            "nearest": round(float(np.mean([100.0 * (r["nearest"] - r["bks_opt"]) / r["bks_opt"] for r in sol_res.values()])), 2),
            "edd": round(float(np.mean([100.0 * (r["edd"] - r["bks_opt"]) / r["bks_opt"] for r in sol_res.values()])), 2),
            "time_space_greedy": round(float(np.mean([100.0 * (r["time_space_greedy"] - r["bks_opt"]) / r["bks_opt"] for r in sol_res.values()])), 2),
            "ugt_v6": round(float(np.mean([r["v6_gap_pct"] for r in sol_res.values()])), 2),
            "ugt_v8": round(float(np.mean([r["v8_gap_pct"] for r in sol_res.values()])), 2),
        },
        "taillard": ta_res,
        "solomon25": sol_res,
    }
    (OUT / "official_taillard_solomon_results.json").write_text(json.dumps(summary, indent=2))
    print("\nOFFICIAL BENCHMARK MEAN GAP VS PUBLISHED OPTIMAL (LOWER IS BETTER):")
    print(json.dumps({k: v for k, v in summary.items() if k not in ("taillard", "solomon25")}, indent=2))


if __name__ == "__main__":
    main()
