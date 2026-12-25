#!/usr/bin/env python3
"""
Scaled-32 Civic Grid Head-to-Head Benchmark:
  1. reactive
  2. calendar
  3. rolling_mpc_lookahead (2-day cascade lookahead)
  4. highs_milp_solver (commercial-grade scipy.optimize.milp / HiGHS 3-day MILP)
  5. sentinel_nine_experts_v4 (ACTUAL 130 KB nine-experts-v4/bundle/nine.mjs via Node 22)
  6. scaled32_blackbox (frozen standalone black-box bundle, SHA-256 verified)

Evaluated on identical matched blind holdout campaigns (71001..71064, 50% shifted).
"""
import argparse, importlib.util, json, subprocess, sys, time
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.optimize import LinearConstraint, Bounds, milp

REPO = Path(__file__).resolve().parents[2]
BUNDLE_DIR = REPO / "notebooks" / "civic-grid-scaled32-bundle"
WORKER_JS = Path(__file__).resolve().parent / "scaled32-nine-v4-worker.mjs"

N = 32
N_HUBS = 6
DAYS = 30
N_ZONES = 4
N_SKILLS = 4
SEED = 20261227
ZONE = np.arange(N) % N_ZONES
SKILL = np.arange(N) % N_SKILLS

def build_scenario(seed, shifted=False):
    r = np.random.default_rng(seed)
    start = r.uniform(38, 86, N)
    use = r.uniform(0.8, 2.4, N)
    use[:N_HUBS] *= 1.35
    wear = r.uniform(1.8, 4.8, N)
    repair_cost = r.integers(4, 11, N)
    repair_days = np.where(repair_cost >= 8, 2, 1)
    budget = int(r.integers(150, 195))
    due = r.integers(5, DAYS - 2, N)
    noise = r.uniform(0.6, 1.45, (DAYS, N))
    attendance = np.ones((DAYS, N))
    for _ in range(2):
        pk = int(r.integers(4, DAYS - 5)); dur = int(r.integers(2, 5))
        attendance[pk:min(DAYS, pk + dur), r.choice(N, 8, replace=False)] *= r.uniform(1.5, 2.4)
    deps = np.zeros((N, N), dtype=bool)
    for child in range(N_HUBS, N):
        parents = r.choice(N_HUBS, size=int(r.choice([1, 2], p=[0.65, 0.35])), replace=False)
        deps[child, parents] = True
    if shifted:
        start = np.clip(start - 8, 20, 88)
        start[:N_HUBS] = np.clip(start[:N_HUBS] - 6, 18, 85)
        noise[8:16] *= 1.28
        budget = max(110, budget - 20)
        attendance[18:24, :16] *= 1.35
    crew = []
    for t in range(DAYS):
        slots = [0, 1, 2, 3]
        drop_p = 0.28 if shifted else 0.12
        slots = [s for s in slots if r.random() >= drop_p] or [int(r.integers(0, N_SKILLS))]
        crew.append(tuple(slots))
    init_rep = np.clip(start + r.normal(0, 7.5, N), 0, 100)
    return dict(seed=seed, shifted=shifted, start=start, use=use, wear=wear, repair_cost=repair_cost,
                repair_days=repair_days, budget=budget, due=due, wear_noise=noise, attendance=attendance,
                deps=deps, crew=crew, initial_report=init_rep)

class ScaledCivicEnv:
    def __init__(self, cfg):
        self.c = cfg; self.day = 0; self.slot = 0
        self.cond = cfg["start"].copy(); self.report = cfg["initial_report"].copy()
        self.report_day = np.full(N, -1); self.budget = cfg["budget"]; self.spent = 0
        self.in_repair = np.zeros(N, int)
        self.completed = np.zeros(N, bool); self.comp_day = np.full(N, 999)
        self.used = np.zeros(N, bool); self.done = False
        self.cost = 0.0; self.service = 0.0; self.service_total = 0.0
        self.inspections = 0; self.repairs = 0

    def legal(self):
        mask = np.zeros(1 + 2 * N, bool); mask[0] = True
        if self.done: return mask
        sk = self.c["crew"][self.day][self.slot]
        route = (~self.used) & (self.in_repair == 0) & (SKILL == sk)
        if self.budget >= 1: mask[1:N + 1] = route
        mask[N + 1:] = route & (self.budget >= self.c["repair_cost"])
        return mask

    def observe(self):
        if self.done: return None
        t = self.day
        return dict(
            day=t, slot=self.slot, days_left=DAYS - t, crew_skill=self.c["crew"][t][self.slot],
            budget=self.budget, budget_initial=self.c["budget"],
            last_report=self.report.copy(), age=(t - self.report_day).copy(),
            outage=(self.cond < 25).copy(), in_repair=(self.in_repair > 0).copy(),
            priority=(self.c["use"] * self.c["attendance"][t]).copy(),
            expected_wear=self.c["wear"].copy(), repair_cost=self.c["repair_cost"].copy(),
            repair_days=self.c["repair_days"].copy(), zone=ZONE.copy(), skill=SKILL.copy(),
            deadline=self.c["due"].copy(), completed=self.completed.copy(),
            deps=self.c["deps"].copy(), legal=self.legal(),
        )

    def step(self, a):
        if self.done: raise RuntimeError("Done")
        if not isinstance(a, (int, np.integer)) or not (0 <= a <= 2 * N) or not self.legal()[a]:
            raise ValueError(f"Illegal action {a}")
        t = self.day; before = self.budget
        if a:
            i = (a - 1) % N; self.used[i] = True
            if a <= N:
                self.budget -= 1; self.inspections += 1
                self.report[i] = self.cond[i]; self.report_day[i] = t
            else:
                self.budget -= int(self.c["repair_cost"][i]); self.repairs += 1
                if self.c["repair_days"][i] <= 1:
                    self.cond[i] = 95.0; self.report[i] = 95.0; self.report_day[i] = t
                    if not self.completed[i]: self.completed[i] = True; self.comp_day[i] = t
                else:
                    self.in_repair[i] = int(self.c["repair_days"][i])
        spend = before - self.budget; self.spent += spend; self.cost += spend
        self.slot += 1
        if self.slot == len(self.c["crew"][t]):
            finishing = self.in_repair == 1
            self.in_repair = np.maximum(0, self.in_repair - 1)
            if finishing.any():
                self.cond[finishing] = 95.0; self.report[finishing] = 95.0; self.report_day[finishing] = t
                newly = finishing & (~self.completed)
                self.completed[newly] = True; self.comp_day[newly] = t
            hub_down = (self.cond < 25) | (self.in_repair > 0)
            parent_down = (self.c["deps"] @ hub_down.astype(int)) > 0
            self.cond = np.clip(self.cond - self.c["wear"] * self.c["wear_noise"][t] * np.sqrt(self.c["attendance"][t]) * np.where(parent_down, 1.6, 1.0), 0, 100)
            priority = self.c["use"] * self.c["attendance"][t]
            available = (self.cond >= 25) & (self.in_repair == 0) & (~parent_down)
            self.service += float(np.dot(priority, available)); self.service_total += float(priority.sum())
            degraded = np.maximum(0.0, 45.0 - self.cond) / 45.0
            zone_av = np.array([available[ZONE == z].mean() for z in range(N_ZONES)])
            self.cost += float(np.dot(priority, ~available) * 7.0 + np.dot(priority, degraded) * 1.8
                               + np.dot(priority, (self.c["due"] <= t) & (~self.completed)) * 2.5
                               + 6.0 * (zone_av.max() - zone_av.min()))
            self.day += 1; self.slot = 0; self.used[:] = False
            if self.day == DAYS:
                self.cost += float(np.dot(self.c["use"], np.maximum(0, 55 - self.cond) / 55) * 5.0
                                   + np.dot(self.c["use"], ~self.completed) * 3.5)
                self.done = True
        assert self.budget >= 0 and self.spent + self.budget == self.c["budget"]
        return self.observe(), self.done

    def result(self):
        return dict(cost=float(self.cost), availability=float(self.service / max(self.service_total, 1e-9)),
                    deadline_completion=float((self.comp_day <= self.c["due"]).mean()),
                    spend=self.spent, budget_left=self.budget, inspections=self.inspections, repairs=self.repairs)

def estimate(obs):
    return np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)

def reactive(obs):
    scores = np.full(1 + 2 * N, -1.0); scores[0] = 0.0
    scores[N + 1:] = obs["outage"] * (obs["priority"] + 1.0) - 0.1
    return int(np.argmax(np.where(obs["legal"], scores, -np.inf)))

def calendar(obs):
    est = estimate(obs); scores = np.full(1 + 2 * N, -1.0); scores[0] = 0.0
    scores[1:N + 1] = obs["age"] / 5.0 - 1.2
    scores[N + 1:] = (55.0 - est) / 20.0 + 0.25 * obs["priority"] - obs["repair_cost"] / 15.0 + (obs["day"] >= obs["deadline"] - 2) * (~obs["completed"]) * 1.8
    return int(np.argmax(np.where(obs["legal"], scores, -np.inf)))

def rolling_mpc_lookahead(obs):
    est0 = estimate(obs); legal_actions = np.flatnonzero(obs["legal"])
    best_a = 0; best_score = np.inf
    deps, priority, wear, due, comp0, t = obs["deps"], obs["priority"], obs["expected_wear"], obs["deadline"], obs["completed"], obs["day"]
    for a in legal_actions:
        c = est0.copy(); in_rep = obs["in_repair"].copy(); comp = comp0.copy(); act_cost = 0.0
        if a > 0:
            i = (a - 1) % N
            if a <= N: act_cost = 1.0 - 0.35 * min(obs["age"][i] / 6.0, 1.0) * priority[i]
            else:
                act_cost = float(obs["repair_cost"][i])
                if obs["repair_days"][i] <= 1: c[i] = 95.0; comp[i] = True
                else: in_rep[i] = True
        total = act_cost
        for k in range(2):
            hub_down = (c < 25) | in_rep
            parent_down = (deps @ hub_down.astype(int)) > 0
            c = np.clip(c - wear * np.where(parent_down, 1.6, 1.0), 0.0, 100.0)
            if k == 0 and a > N and obs["repair_days"][(a - 1) % N] > 1:
                idx = (a - 1) % N; in_rep[idx] = False; c[idx] = 95.0; comp[idx] = True
            avail = (c >= 25) & (~in_rep) & (~parent_down)
            deg = np.maximum(0.0, 45.0 - c) / 45.0
            z_av = np.array([avail[obs["zone"] == z].mean() for z in range(N_ZONES)])
            total += float(np.dot(priority, ~avail) * 7.0 + np.dot(priority, deg) * 1.8
                           + np.dot(priority, (due <= t + k) & (~comp)) * 2.5 + 6.0 * (z_av.max() - z_av.min()))
        if total < best_score: best_score = total; best_a = int(a)
    return best_a

def highs_milp_solver(obs):
    """
    Commercial-grade rolling 3-day Mixed-Integer Linear Program (scipy.optimize.milp / HiGHS).
    Decision variables:
      x[k, i] in {0, 1}: repair facility i on lookahead day k in {0, 1, 2} (96 binary vars)
      u[k, i] in [0, 1]: facility i unavailable on day k (96 continuous vars, with cascade constraints u[k, child] >= u[k, parent])
    Minimizes repair cost + 3-day cascading outage + degradation + deadline penalties subject to budget & per-skill crew capacity.
    """
    legal_rep = [i for i in range(N) if obs["legal"][N + 1 + i]]
    if not legal_rep:
        return 0
    H_L = 3
    n_x = H_L * N
    n_u = H_L * N
    n_vars = n_x + n_u
    est = estimate(obs)
    wear = obs["expected_wear"]
    prio = obs["priority"]
    rcost = obs["repair_cost"]
    due = obs["deadline"]
    comp = obs["completed"]
    deps = obs["deps"]
    t = obs["day"]
    cur_skill = obs["crew_skill"]

    # Objective coefficients
    c = np.zeros(n_vars)
    for k in range(H_L):
        disc = 0.92 ** k
        for i in range(N):
            # Repair cost minus saved degradation/deadline bonus
            est_k = max(0.0, est[i] - wear[i] * (k + 1))
            deg_saved = prio[i] * max(0.0, 45.0 - est_k) / 45.0 * 1.8 * (H_L - k)
            due_saved = prio[i] * 2.5 * (H_L - k) if (not comp[i] and due[i] <= t + k) else 0.0
            c[k * N + i] = disc * (rcost[i] - deg_saved - due_saved)
            c[n_x + k * N + i] = disc * prio[i] * 7.0

    # Bounds: x[0, i] = 0 if not legally repairable right now
    lb = np.zeros(n_vars)
    ub = np.ones(n_vars)
    for i in range(N):
        if not obs["legal"][N + 1 + i]:
            ub[i] = 0.0
        for k in range(1, H_L):
            if obs["in_repair"][i] and k == 0:
                ub[k * N + i] = 0.0

    rows_A, rows_ub = [], []
    # 1) Current shift crew capacity: at most 1 repair right now (k=0, current skill)
    row = np.zeros(n_vars)
    for i in legal_rep: row[i] = 1.0
    rows_A.append(row); rows_ub.append(1.0)

    # 2) Future days crew capacity: at most 1 repair per skill per day (k=1, 2)
    for k in range(1, H_L):
        for sk in range(N_SKILLS):
            row = np.zeros(n_vars)
            for i in range(N):
                if SKILL[i] == sk: row[k * N + i] = 1.0
            rows_A.append(row); rows_ub.append(1.0)

    # 3) Budget constraint across the 3-day window (paced to preserve remaining-horizon budget)
    paced_budget = max(float(min(rcost[i] for i in legal_rep)), min(float(obs["budget"]), float(obs["budget"]) * (H_L + 1.5) / max(1, obs["days_left"])))
    row = np.zeros(n_vars)
    for k in range(H_L):
        for i in range(N): row[k * N + i] = float(rcost[i])
    rows_A.append(row); rows_ub.append(paced_budget)

    # 4) Facility outage indicator: if est_k < 25 (or in_repair), u[k, i] >= 1 - sum_{m<=k} x[m, i]
    for k in range(H_L):
        for i in range(N):
            est_k = est[i] - wear[i] * (k + 1)
            will_be_down = (est_k < 25.0) or (obs["in_repair"][i] and k == 0)
            if will_be_down:
                row = np.zeros(n_vars)
                row[n_x + k * N + i] = -1.0
                for m in range(k + 1):
                    # 2-day repair doesn't restore until k >= m + 1
                    if obs["repair_days"][i] <= 1 or k > m:
                        row[m * N + i] = -1.0
                rows_A.append(row); rows_ub.append(-1.0)

    # 5) Cascading dependency constraints: u[k, child] >= u[k, parent] => u[k, parent] - u[k, child] <= 0
    for k in range(H_L):
        for child in range(N_HUBS, N):
            for parent in np.flatnonzero(deps[child]):
                row = np.zeros(n_vars)
                row[n_x + k * N + parent] = 1.0
                row[n_x + k * N + child] = -1.0
                rows_A.append(row); rows_ub.append(0.0)

    A = np.array(rows_A)
    b_u = np.array(rows_ub)
    integrality = np.concatenate([np.ones(n_x, dtype=int), np.zeros(n_u, dtype=int)])
    res = milp(c=c, integrality=integrality, bounds=Bounds(lb, ub), constraints=LinearConstraint(A, -np.inf, b_u))
    if res.success and res.x is not None:
        picked = [i for i in legal_rep if res.x[i] > 0.5]
        if picked:
            return int(N + 1 + picked[0])
    return 0

class NineExpertsV4Client:
    def __init__(self):
        self.proc = subprocess.Popen(
            ["node", str(WORKER_JS)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1
        )
        self.telemetry = []

    def reset(self):
        self.proc.stdin.write(json.dumps({"cmd": "reset"}) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError(f"Worker died on reset: {self.proc.stderr.read()}")

    def __call__(self, obs):
        payload = {
            "obs": {
                "day": int(obs["day"]), "slot": int(obs["slot"]), "days_left": int(obs["days_left"]),
                "crew_skill": int(obs["crew_skill"]), "budget": int(obs["budget"]),
                "budget_initial": int(obs["budget_initial"]),
                "last_report": obs["last_report"].tolist(), "age": obs["age"].tolist(),
                "outage": obs["outage"].tolist(), "in_repair": obs["in_repair"].tolist(),
                "priority": obs["priority"].tolist(), "expected_wear": obs["expected_wear"].tolist(),
                "repair_cost": obs["repair_cost"].tolist(), "repair_days": obs["repair_days"].tolist(),
                "deadline": obs["deadline"].tolist(), "completed": obs["completed"].tolist(),
                "deps": obs["deps"].tolist(), "legal": obs["legal"].tolist(),
            }
        }
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError(f"Worker died: {self.proc.stderr.read()}")
        resp = json.loads(line)
        self.telemetry.append(resp)
        return int(resp["action"])

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=5)

def run_ep(seed, pol, shifted=False):
    if hasattr(pol, "reset"): pol.reset()
    env = ScaledCivicEnv(build_scenario(seed, shifted))
    elapsed = 0; steps = 0
    while not env.done:
        obs = env.observe()
        t0 = time.perf_counter_ns(); a = pol(obs); elapsed += time.perf_counter_ns() - t0; steps += 1
        env.step(a)
    res = env.result()
    res.update(seed=seed, shifted=shifted, decision_us=elapsed / 1000.0 / max(1, steps), steps=steps)
    return res

def ci(delta, seed):
    r = np.random.default_rng(seed); a = np.asarray(delta)
    b = a[r.integers(0, len(a), (2000, len(a)))].mean(1)
    return float(a.mean()), float(np.quantile(b, 0.025)), float(np.quantile(b, 0.975))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--episodes", type=int, default=64)
    ap.add_argument("--out-dir", type=str, default=str(REPO / "notebooks" / "civic-grid-scaled32-evidence"))
    args = ap.parse_args()

    # Load frozen black-box bundle
    spec = importlib.util.spec_from_file_location("scaled32_policy", BUNDLE_DIR / "policy.py")
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    blackbox_pol, manifest = mod.load_bundle(BUNDLE_DIR)

    nine_v4 = NineExpertsV4Client()
    seeds = np.arange(71001, 71001 + args.episodes)
    policies = {
        "reactive": reactive,
        "calendar": calendar,
        "rolling_mpc_lookahead": rolling_mpc_lookahead,
        "highs_milp_solver": highs_milp_solver,
        "sentinel_nine_experts_v4": nine_v4,
        "scaled32_blackbox": blackbox_pol,
    }

    rows = []
    try:
        for name, pol in policies.items():
            t0 = time.perf_counter()
            for j, s in enumerate(seeds):
                r = run_ep(int(s), pol, shifted=(j % 2 == 1))
                r["policy"] = name; rows.append(r)
            print(f"[{name}] finished {args.episodes} blind campaigns in {time.perf_counter() - t0:.1f}s", flush=True)
    finally:
        nine_v4.close()

    df = pd.DataFrame(rows)
    assert df["budget_left"].min() >= 0
    order = ["reactive", "calendar", "rolling_mpc_lookahead", "highs_milp_solver", "sentinel_nine_experts_v4", "scaled32_blackbox"]
    summary = df.groupby("policy")[["cost", "availability", "deadline_completion", "spend", "decision_us", "inspections", "repairs"]].mean().loc[order]
    print("\n=== SCALED-32 FULL BENCHMARK (Including Actual nine-experts-v4 & HiGHS MILP) ===")
    print(summary.round(3).to_string())

    piv = df.pivot(index="seed", columns="policy", values="cost")
    comps = []
    for target in ["scaled32_blackbox", "sentinel_nine_experts_v4"]:
        for cmp_name in ["reactive", "calendar", "rolling_mpc_lookahead", "highs_milp_solver", "sentinel_nine_experts_v4", "scaled32_blackbox"]:
            if target == cmp_name: continue
            d = piv[cmp_name] - piv[target]
            m, lo, hi = ci(d, SEED + 99)
            comps.append(dict(policy=target, comparator=cmp_name, savings=m, ci_lo=lo, ci_hi=hi,
                              pct_savings=m / piv[cmp_name].mean() * 100, win_pct=100 * float((d > 1e-9).mean())))
    comp_df = pd.DataFrame(comps)
    print("\n=== PAIRED 95% CIs (Comparator - Policy; Positive = Policy Saves Cost) ===")
    print(comp_df.round(3).to_string(index=False))

    # Actual nine-experts-v4 telemetry audit
    tel = pd.DataFrame(nine_v4.telemetry)
    active_tel = tel[tel["nineStatus"] != "NO_LEGAL_REPAIR"]
    print("\n=== ACTUAL SENTINEL GRID nine-experts-v4 INSTRUMENTED TELEMETRY ===")
    print(f"Total calls: {len(tel)} | Active review calls (24 PUCT sims): {len(active_tel)}")
    print(f"R0 authority intact: {100 * tel['r0Intact'].mean():.2f}%")
    print(f"Forge orderStable: {100 * tel['orderStable'].mean():.2f}% | replayExact: {100 * tel['replayExact'].mean():.2f}%")
    print(f"Alexandria mean neighbors (active): {active_tel['memoryNeighbors'].mean():.2f}")
    print(f"Oracle active rate: {100 * active_tel['oracleActive'].mean():.2f}%")
    print(f"Nine-experts advice != Prime rate: {100 * (active_tel['action'] != active_tel['primeAction']).mean():.2f}%")
    print(f"Mean Node nine-experts-v4 latency: {tel['decisionMs'].mean():.2f} ms (active: {active_tel['decisionMs'].mean():.2f} ms)")
    print("Status breakdown:", active_tel["nineStatus"].value_counts().to_dict())

    milp_us = summary.loc["highs_milp_solver", "decision_us"]
    bb_us = summary.loc["scaled32_blackbox", "decision_us"]
    v4_us = summary.loc["sentinel_nine_experts_v4", "decision_us"]
    print(f"\nCOMPUTE SPEEDUP vs HiGHS MILP: scaled32_blackbox is {milp_us / bb_us:.1f}x faster ({bb_us:.1f} us vs {milp_us:.1f} us)")
    print(f"COMPUTE SPEEDUP vs HiGHS MILP: sentinel_nine_experts_v4 is {milp_us / v4_us:.2f}x ({v4_us:.1f} us vs {milp_us:.1f} us)")

    if args.episodes >= 64:
        out = Path(args.out_dir); out.mkdir(parents=True, exist_ok=True)
        summary.to_csv(out / "full_benchmark_summary.csv")
        comp_df.to_csv(out / "full_benchmark_paired_cis.csv", index=False)
        tel_summary = {
            "bundle_version": "nine-experts-v4",
            "episodes": args.episodes,
            "total_calls": int(len(tel)),
            "active_review_calls": int(len(active_tel)),
            "r0_intact_pct": float(100 * tel["r0Intact"].mean()),
            "forge_order_stable_pct": float(100 * tel["orderStable"].mean()),
            "forge_replay_exact_pct": float(100 * tel["replayExact"].mean()),
            "alexandria_mean_neighbors": float(active_tel["memoryNeighbors"].mean()),
            "oracle_active_pct": float(100 * active_tel["oracleActive"].mean()),
            "advice_overrides_prime_pct": float(100 * (active_tel["action"] != active_tel["primeAction"]).mean()),
            "mean_node_ms": float(tel["decisionMs"].mean()),
            "active_node_ms": float(active_tel["decisionMs"].mean()),
            "status_counts": {str(k): int(v) for k, v in active_tel["nineStatus"].value_counts().items()},
        }
        (out / "nine_experts_v4_telemetry.json").write_text(json.dumps(tel_summary, indent=2))
        print("Saved full benchmark evidence to", out)

if __name__ == "__main__":
    main()
