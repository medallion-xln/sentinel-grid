#!/usr/bin/env python3
"""
CIVIC GRID — Independent Civilian Commercial Validation (v1)
Role: Independent Operations Research evaluator challenging the Scaled-32 results.
Does NOT modify existing evidence, checkpoints, or nine-experts-v4.
Writes all outputs exclusively to notebooks/civic-grid-commercial-validation-v1/.
"""
import hashlib, importlib.util, json, platform, resource, subprocess, sys, time
from pathlib import Path
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from scipy.optimize import LinearConstraint, Bounds, milp

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
BUNDLE_DIR = REPO / "notebooks" / "civic-grid-scaled32-bundle"
EXISTING_EVIDENCE = REPO / "notebooks" / "civic-grid-scaled32-evidence"
OUT = REPO / "notebooks" / "civic-grid-commercial-validation-v1"
PLOTS = OUT / "plots"
OUT.mkdir(parents=True, exist_ok=True)
PLOTS.mkdir(parents=True, exist_ok=True)

SEED_BOOT = 20261229

# =============================================================================
# PRE-REGISTERED EXPERIMENTAL ACCEPTANCE THRESHOLDS (LOCKED BEFORE EVALUATION)
# Labeled explicitly as experimental assumptions (no customer-defined SLA exists).
# =============================================================================
PRE_REGISTERED_GATES = {
    "status_note": "Experimental assumptions pre-registered before evaluation (no customer-defined targets exist).",
    "Gate_A_constraints": {"max_hard_violations": 0, "max_failed_decisions": 0},
    "Gate_B_economics": {
        "criterion": "Paired 95% CI lower bound > 0 on total cost savings vs strongest conventional comparator.",
    },
    "Gate_C_service_quality": {
        "max_high_priority_ontime_drop_pp": 5.0,
        "max_availability_drop_pp": 1.0,
        "max_overdue_backlog_increase_orders": 1.5,
        "max_overdue_duration_increase_days": 3.0,
    },
    "Gate_D_independent_holdout": {
        "criterion": "Must be evaluated on holdouts authored and retained by an independent third-party evaluator.",
        "independent_evaluator_commissioned": False,
    },
    "Gate_E_compute": {
        "criterion": "End-to-end decision latency (median and p95) materially faster than rolling MILP (>= 2x) with bounded memory.",
    },
}

# =============================================================================
# 1. PRESERVE EVIDENCE & HASHES
# =============================================================================
def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()

git_head = subprocess.check_output(["git", "-C", str(REPO), "rev-parse", "--short", "HEAD"], text=True).strip()
existing_hashes = {}
for folder in [BUNDLE_DIR, EXISTING_EVIDENCE]:
    for f in sorted(folder.iterdir()):
        if f.is_file():
            existing_hashes[str(f.relative_to(REPO))] = sha256_file(f)

# Load frozen black-box bundle strictly via load_bundle (verifies SHA-256)
spec = importlib.util.spec_from_file_location("scaled32_policy", BUNDLE_DIR / "policy.py")
policy_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy_mod)
t_setup0 = time.perf_counter()
frozen_blackbox_policy, bundle_manifest = policy_mod.load_bundle(BUNDLE_DIR)
bundle_setup_ms = (time.perf_counter() - t_setup0) * 1000.0
assert bundle_manifest["weights_sha256"].startswith("e14bf11f2598"), "Checkpoint hash mismatch!"

# =============================================================================
# PARAMETRIC CIVILIAN MAINTENANCE ENVIRONMENT (Supports N=8, 16, 32, 64)
# At N=32, N_HUBS=6, DAYS=30, stress_mode=False -> BIT-IDENTICAL to Scaled-32!
# =============================================================================
def build_scenario(seed, n=32, n_hubs=6, days=30, shifted=False, stress_overhead=False):
    r = np.random.default_rng(seed)
    start = r.uniform(38, 86, n)
    use = r.uniform(0.8, 2.4, n)
    use[:n_hubs] *= 1.35
    wear = r.uniform(1.8, 4.8, n)
    repair_cost = r.integers(4, 11, n)
    repair_days = np.where(repair_cost >= 8, 2, 1)
    # Budget scales linearly with N * DAYS / (32 * 30)
    scale = (n * days) / (32.0 * 30.0)
    if n == 32 and days == 30:
        budget = int(r.integers(150, 195))
    else:
        budget = int(r.integers(max(20, int(round(150 * scale))), max(25, int(round(195 * scale)))))
    due = r.integers(max(3, int(round(5 * days / 30.0))), max(6, days - 2), n)
    noise = r.uniform(0.6, 1.45, (days, n))
    attendance = np.ones((days, n))
    for _ in range(2):
        pk = int(r.integers(max(1, int(4 * days / 30)), max(2, days - max(2, int(5 * days / 30)))))
        dur = int(r.integers(2, min(5, max(3, days - pk))))
        k_aff = max(2, n // 4)
        attendance[pk:min(days, pk + dur), r.choice(n, k_aff, replace=False)] *= r.uniform(1.5, 2.4)
    deps = np.zeros((n, n), dtype=bool)
    for child in range(n_hubs, n):
        k_par = 1 if n_hubs == 1 else int(r.choice([1, 2], p=[0.65, 0.35]))
        parents = r.choice(n_hubs, size=k_par, replace=False)
        deps[child, parents] = True
    if shifted:
        start = np.clip(start - 8, 20, 88)
        start[:n_hubs] = np.clip(start[:n_hubs] - 6, 18, 85)
        s0, s1 = int(round(8 * days / 30)), int(round(16 * days / 30))
        noise[s0:max(s0 + 1, s1)] *= 1.28
        budget = max(int(round(110 * scale)), budget - int(round(20 * scale)))
        a0, a1 = int(round(18 * days / 30)), int(round(24 * days / 30))
        attendance[a0:max(a0 + 1, a1), :max(1, n // 2)] *= 1.35
    # Realistic internal stress variations: incomplete records, admin overhead, staffing dips
    n_skills = 4
    n_zones = 4
    slots_per_skill = max(1, n // 32)  # 1 slot/skill for N<=32, 2 slots/skill for N=64
    crew = []
    for t in range(days):
        base_slots = [sk for _ in range(slots_per_skill) for sk in range(n_skills)]
        drop_p = 0.28 if shifted else 0.12
        if stress_overhead:
            drop_p = min(0.42, drop_p + 0.08)  # administrative overhead / staffing disruption
        slots = [s for s in base_slots if r.random() >= drop_p] or [int(r.integers(0, n_skills))]
        crew.append(tuple(slots))
    report_sigma = 14.0 if stress_overhead else 7.5
    init_rep = np.clip(start + r.normal(0, report_sigma, n), 0, 100)
    init_report_day = np.full(n, -1, dtype=int)
    if stress_overhead:
        # 25% of work-order records are stale (4-7 days old) at campaign start
        stale_mask = r.random(n) < 0.25
        init_report_day[stale_mask] = -r.integers(4, 8, size=int(stale_mask.sum()))
    return dict(
        seed=seed, n=n, n_hubs=n_hubs, days=days, n_zones=n_zones, n_skills=n_skills,
        shifted=shifted, stress_overhead=stress_overhead, start=start, use=use, wear=wear,
        repair_cost=repair_cost, repair_days=repair_days, budget=budget, due=due,
        wear_noise=noise, attendance=attendance, deps=deps, crew=crew,
        initial_report=init_rep, init_report_day=init_report_day,
    )

class CivicAuditEnv:
    """Identical dynamics to ScaledCivicEnv with rich service-quality telemetry."""
    def __init__(self, cfg):
        self.c = cfg
        self.n = cfg["n"]; self.n_hubs = cfg["n_hubs"]; self.days = cfg["days"]
        self.n_zones = cfg["n_zones"]; self.n_skills = cfg["n_skills"]
        self.zone = np.arange(self.n) % self.n_zones
        self.skill = np.arange(self.n) % self.n_skills
        self.day = 0; self.slot = 0
        self.cond = cfg["start"].copy(); self.report = cfg["initial_report"].copy()
        self.report_day = cfg["init_report_day"].copy()
        self.budget = cfg["budget"]; self.spent = 0
        self.in_repair = np.zeros(self.n, int)
        self.completed = np.zeros(self.n, bool); self.comp_day = np.full(self.n, 999)
        self.used = np.zeros(self.n, bool); self.done = False
        self.cost = 0.0; self.service = 0.0; self.service_total = 0.0
        self.inspections = 0; self.repairs = 0
        # Detailed service-quality audit counters
        self.preventive_repairs = 0  # repair started while cond >= 25
        self.reactive_repairs = 0    # repair started while cond < 25
        self.total_shifts = 0; self.active_shifts = 0
        self.daily_zone_spreads = []
        self.violations = 0; self.failed_decisions = 0
        # Priority tiers (fixed exogenous from base `use` & hub role, independent of policy)
        q75 = np.quantile(cfg["use"], 0.75)
        q25 = np.quantile(cfg["use"], 0.25)
        self.tier = np.where((np.arange(self.n) < self.n_hubs) | (cfg["use"] >= q75), "high",
                             np.where(cfg["use"] >= q25, "medium", "low"))

    def legal(self):
        mask = np.zeros(1 + 2 * self.n, bool); mask[0] = True
        if self.done: return mask
        sk = self.c["crew"][self.day][self.slot]
        route = (~self.used) & (self.in_repair == 0) & (self.skill == sk)
        if self.budget >= 1: mask[1:self.n + 1] = route
        mask[self.n + 1:] = route & (self.budget >= self.c["repair_cost"])
        return mask

    def observe(self):
        if self.done: return None
        t = self.day
        return dict(
            day=t, slot=self.slot, days_left=self.days - t, crew_skill=self.c["crew"][t][self.slot],
            budget=self.budget, budget_initial=self.c["budget"],
            last_report=self.report.copy(), age=(t - self.report_day).copy(),
            outage=(self.cond < 25).copy(), in_repair=(self.in_repair > 0).copy(),
            priority=(self.c["use"] * self.c["attendance"][t]).copy(),
            expected_wear=self.c["wear"].copy(), repair_cost=self.c["repair_cost"].copy(),
            repair_days=self.c["repair_days"].copy(), zone=self.zone.copy(), skill=self.skill.copy(),
            deadline=self.c["due"].copy(), completed=self.completed.copy(),
            deps=self.c["deps"].copy(), legal=self.legal(),
        )

    def step(self, a):
        if self.done: raise RuntimeError("Done")
        if not isinstance(a, (int, np.integer)) or not (0 <= a <= 2 * self.n) or not self.legal()[a]:
            self.violations += 1; self.failed_decisions += 1
            raise ValueError(f"Illegal action {a}")
        t = self.day; before = self.budget
        self.total_shifts += 1
        if a:
            self.active_shifts += 1
            i = (a - 1) % self.n; self.used[i] = True
            if a <= self.n:
                self.budget -= 1; self.inspections += 1
                self.report[i] = self.cond[i]; self.report_day[i] = t
            else:
                self.budget -= int(self.c["repair_cost"][i]); self.repairs += 1
                if self.cond[i] >= 25.0: self.preventive_repairs += 1
                else: self.reactive_repairs += 1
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
            zone_av = np.array([available[self.zone == z].mean() for z in range(self.n_zones)])
            spread = float(zone_av.max() - zone_av.min())
            self.daily_zone_spreads.append(spread)
            self.cost += float(np.dot(priority, ~available) * 7.0 + np.dot(priority, degraded) * 1.8
                               + np.dot(priority, (self.c["due"] <= t) & (~self.completed)) * 2.5
                               + 6.0 * spread)
            self.day += 1; self.slot = 0; self.used[:] = False
            if self.day == self.days:
                self.cost += float(np.dot(self.c["use"], np.maximum(0, 55 - self.cond) / 55) * 5.0
                                   + np.dot(self.c["use"], ~self.completed) * 3.5)
                self.done = True
        if self.budget < 0 or self.spent + self.budget != self.c["budget"]:
            self.violations += 1
            raise AssertionError("Budget invariant violated")
        return self.observe(), self.done

    def result(self):
        avail = float(self.service / max(self.service_total, 1e-9))
        ontime = self.comp_day <= self.c["due"]
        # Overdue duration per facility: if completed late -> comp_day - due; if never completed -> days - due
        eff_end = np.where(self.completed, self.comp_day, self.days)
        overdue_days = np.maximum(0, eff_end - self.c["due"])
        overdue_backlog = int(np.sum((~self.completed) & (self.c["due"] < self.days)))
        completed_orders = int(self.completed.sum())
        out = dict(
            cost=float(self.cost),
            cost_per_completed_order=float(self.cost / max(1, completed_orders)),
            availability=avail,
            downtime=1.0 - avail,
            ontime_all=float(ontime.mean()),
            ontime_high=float(ontime[self.tier == "high"].mean()),
            ontime_medium=float(ontime[self.tier == "medium"].mean()),
            ontime_low=float(ontime[self.tier == "low"].mean()),
            ontime_hubs=float(ontime[:self.n_hubs].mean()),
            completed_orders=completed_orders,
            preventive_repairs=self.preventive_repairs,
            reactive_repairs=self.reactive_repairs,
            overdue_backlog=overdue_backlog,
            max_overdue_days=int(overdue_days.max()),
            mean_overdue_days=float(overdue_days.mean()),
            crew_utilization=float(self.active_shifts / max(1, self.total_shifts)),
            overtime_shifts=0,  # Hard shift cap enforced by simulator
            zone_equity_spread_mean=float(np.mean(self.daily_zone_spreads)),
            zone_equity_spread_max=float(np.max(self.daily_zone_spreads)),
            spend=self.spent,
            budget_left=self.budget,
            inspections=self.inspections,
            repairs=self.repairs,
            violations=self.violations,
            failed_decisions=self.failed_decisions,
        )
        return out

# =============================================================================
# 2. COMPARATOR POLICIES (All receive identical public `obs`)
# =============================================================================
def estimate(obs):
    return np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)

def reactive(obs):
    n = len(obs["last_report"])
    scores = np.full(1 + 2 * n, -1.0); scores[0] = 0.0
    scores[n + 1:] = obs["outage"] * (obs["priority"] + 1.0) - 0.1
    return int(np.argmax(np.where(obs["legal"], scores, -np.inf)))

def calendar(obs):
    n = len(obs["last_report"])
    est = estimate(obs); scores = np.full(1 + 2 * n, -1.0); scores[0] = 0.0
    scores[1:n + 1] = obs["age"] / 5.0 - 1.2
    scores[n + 1:] = (55.0 - est) / 20.0 + 0.25 * obs["priority"] - obs["repair_cost"] / 15.0 + (obs["day"] >= obs["deadline"] - 2) * (~obs["completed"]) * 1.8
    return int(np.argmax(np.where(obs["legal"], scores, -np.inf)))

def supervisor_deadline_skill(obs):
    """
    Competent municipal supervisor schedule (human-authored OR heuristic):
    - Protects upstream hubs with high downstream fan-out before they cross condition < 32
    - Prioritizes active outages weighted by (priority + downstream priority) / repair_cost
    - Enforces deadline commitments for uncompleted work orders (strong boost at <=2 days or overdue)
    - Paces budget over remaining horizon and checks neighborhood equity lag
    """
    n = len(obs["last_report"])
    est = estimate(obs)
    deps = obs["deps"].astype(float)
    downstream = deps.T @ obs["priority"]
    eff_prio = obs["priority"] + 0.75 * downstream
    rcost = obs["repair_cost"].astype(float)
    days_to_due = obs["deadline"] - obs["day"]
    # Zone equity
    est_av = (~obs["outage"]).astype(float) * (~obs["in_repair"]).astype(float)
    z_av = np.array([est_av[obs["zone"] == z].mean() for z in range(4)])
    z_lag = z_av.max() - z_av[obs["zone"]]
    # Budget pacing threshold
    paced_target = obs["budget"] / max(1, obs["days_left"])
    tight = 1.0 if paced_target < 4.5 else 0.0

    scores = np.full(1 + 2 * n, -1e6)
    scores[0] = 0.0  # Wait baseline
    # Inspections only for high-value hubs with stale reports (>4 days) and uncertain condition
    scores[1:n + 1] = np.where((obs["age"] >= 5) & (est < 52) & (eff_prio > 2.2), 0.35 * eff_prio - 0.8, -1.0)
    # Repairs: combine cascade outage risk, preventive hub protection, deadline urgency, equity, and credit efficiency
    imminent = np.clip((35.0 - est) / 15.0, 0.0, 1.5)
    outage_val = np.where(obs["outage"], 2.2, 0.0) + imminent
    due_urg = np.where(~obs["completed"], np.where(days_to_due <= 0, 1.9, np.where(days_to_due <= 2, 1.25, np.where(days_to_due <= 4, 0.45, 0.0))), 0.0)
    rep_score = (eff_prio * (outage_val + 0.55 * due_urg) + 1.5 * z_lag * np.maximum(obs["outage"], imminent > 0.4)) / (rcost ** (0.65 if tight else 0.45)) - 0.55
    scores[n + 1:] = rep_score
    return int(np.argmax(np.where(obs["legal"], scores, -np.inf)))

def rolling_mpc_lookahead(obs):
    n = len(obs["last_report"])
    est0 = estimate(obs); legal_actions = np.flatnonzero(obs["legal"])
    best_a = 0; best_score = np.inf
    deps, priority, wear, due, comp0, t = obs["deps"], obs["priority"], obs["expected_wear"], obs["deadline"], obs["completed"], obs["day"]
    for a in legal_actions:
        c = est0.copy(); in_rep = obs["in_repair"].copy(); comp = comp0.copy(); act_cost = 0.0
        if a > 0:
            i = (a - 1) % n
            if a <= n: act_cost = 1.0 - 0.35 * min(obs["age"][i] / 6.0, 1.0) * priority[i]
            else:
                act_cost = float(obs["repair_cost"][i])
                if obs["repair_days"][i] <= 1: c[i] = 95.0; comp[i] = True
                else: in_rep[i] = True
        total = act_cost
        for k in range(2):
            hub_down = (c < 25) | in_rep
            parent_down = (deps @ hub_down.astype(int)) > 0
            c = np.clip(c - wear * np.where(parent_down, 1.6, 1.0), 0.0, 100.0)
            if k == 0 and a > n and obs["repair_days"][(a - 1) % n] > 1:
                idx = (a - 1) % n; in_rep[idx] = False; c[idx] = 95.0; comp[idx] = True
            avail = (c >= 25) & (~in_rep) & (~parent_down)
            deg = np.maximum(0.0, 45.0 - c) / 45.0
            z_av = np.array([avail[obs["zone"] == z].mean() for z in range(4)])
            total += float(np.dot(priority, ~avail) * 7.0 + np.dot(priority, deg) * 1.8
                           + np.dot(priority, (due <= t + k) & (~comp)) * 2.5 + 6.0 * (z_av.max() - z_av.min()))
        if total < best_score: best_score = total; best_a = int(a)
    return best_a

def highs_milp_solver(obs):
    """Rolling 3-day MILP (NOT globally optimal over the full campaign; uses expected wear & 3-day horizon)."""
    n = len(obs["last_report"])
    legal_rep = [i for i in range(n) if obs["legal"][n + 1 + i]]
    if not legal_rep: return 0
    H_L = 3; n_x = H_L * n; n_u = H_L * n; n_vars = n_x + n_u
    est = estimate(obs); wear = obs["expected_wear"]; prio = obs["priority"]
    rcost = obs["repair_cost"]; due = obs["deadline"]; comp = obs["completed"]
    deps = obs["deps"]; t = obs["day"]; skill = obs["skill"]
    slots_per_sk = max(1, n // 32)

    c = np.zeros(n_vars)
    for k in range(H_L):
        disc = 0.92 ** k
        for i in range(n):
            est_k = max(0.0, est[i] - wear[i] * (k + 1))
            deg_saved = prio[i] * max(0.0, 45.0 - est_k) / 45.0 * 1.8 * (H_L - k)
            due_saved = prio[i] * 2.5 * (H_L - k) if (not comp[i] and due[i] <= t + k) else 0.0
            c[k * n + i] = disc * (rcost[i] - deg_saved - due_saved)
            c[n_x + k * n + i] = disc * prio[i] * 7.0

    lb = np.zeros(n_vars); ub = np.ones(n_vars)
    for i in range(n):
        if not obs["legal"][n + 1 + i]: ub[i] = 0.0

    rows_A, rows_ub = [], []
    row = np.zeros(n_vars)
    for i in legal_rep: row[i] = 1.0
    rows_A.append(row); rows_ub.append(1.0)
    for k in range(1, H_L):
        for sk in range(4):
            row = np.zeros(n_vars)
            for i in range(n):
                if skill[i] == sk: row[k * n + i] = 1.0
            rows_A.append(row); rows_ub.append(float(slots_per_sk))
    paced_budget = max(float(min(rcost[i] for i in legal_rep)), min(float(obs["budget"]), float(obs["budget"]) * (H_L + 1.5) / max(1, obs["days_left"])))
    row = np.zeros(n_vars)
    for k in range(H_L):
        for i in range(n): row[k * n + i] = float(rcost[i])
    rows_A.append(row); rows_ub.append(paced_budget)

    for k in range(H_L):
        for i in range(n):
            est_k = est[i] - wear[i] * (k + 1)
            if (est_k < 25.0) or (obs["in_repair"][i] and k == 0):
                row = np.zeros(n_vars)
                row[n_x + k * n + i] = -1.0
                for m in range(k + 1):
                    if obs["repair_days"][i] <= 1 or k > m: row[m * n + i] = -1.0
                rows_A.append(row); rows_ub.append(-1.0)

    for k in range(H_L):
        for child in range(n):
            for parent in np.flatnonzero(deps[child]):
                row = np.zeros(n_vars)
                row[n_x + k * n + parent] = 1.0; row[n_x + k * n + child] = -1.0
                rows_A.append(row); rows_ub.append(0.0)

    res = milp(c=c, integrality=np.concatenate([np.ones(n_x, int), np.zeros(n_u, int)]),
               bounds=Bounds(lb, ub), constraints=LinearConstraint(np.array(rows_A), -np.inf, np.array(rows_ub)))
    if res.success and res.x is not None:
        picked = [i for i in legal_rep if res.x[i] > 0.5]
        if picked: return int(n + 1 + picked[0])
    return 0

def run_campaign(cfg, pol):
    env = CivicAuditEnv(cfg)
    dec_lat_us = []
    e2e_lat_us = []
    while not env.done:
        t_e2e0 = time.perf_counter_ns()
        obs = env.observe()
        t_dec0 = time.perf_counter_ns()
        a = pol(obs)
        t_dec1 = time.perf_counter_ns()
        env.step(a)
        t_e2e1 = time.perf_counter_ns()
        dec_lat_us.append((t_dec1 - t_dec0) / 1000.0)
        e2e_lat_us.append((t_e2e1 - t_e2e0) / 1000.0)
    res = env.result()
    res.update(
        seed=cfg["seed"], shifted=cfg["shifted"],
        dec_us_mean=float(np.mean(dec_lat_us)),
        dec_us_p50=float(np.median(dec_lat_us)),
        dec_us_p95=float(np.percentile(dec_lat_us, 95)),
        dec_us_p99=float(np.percentile(dec_lat_us, 99)),
        e2e_us_mean=float(np.mean(e2e_lat_us)),
        e2e_us_p50=float(np.median(e2e_lat_us)),
        e2e_us_p95=float(np.percentile(e2e_lat_us, 95)),
        e2e_us_p99=float(np.percentile(e2e_lat_us, 99)),
        steps=len(dec_lat_us),
    )
    return res

def paired_ci(delta, seed):
    r = np.random.default_rng(seed); a = np.asarray(delta)
    b = a[r.integers(0, len(a), (2000, len(a)))].mean(1)
    return dict(mean=float(a.mean()), ci_lo=float(np.quantile(b, 0.025)), ci_hi=float(np.quantile(b, 0.975)),
                win_pct=100.0 * float((a > 1e-9).mean()), loss_pct=100.0 * float((a < -1e-9).mean()),
                worst_delta=float(a.min()), best_delta=float(a.max()))

POLICIES = {
    "reactive": reactive,
    "calendar": calendar,
    "supervisor_deadline_skill": supervisor_deadline_skill,
    "rolling_mpc_lookahead": rolling_mpc_lookahead,
    "highs_milp_solver": highs_milp_solver,
    "scaled32_blackbox": frozen_blackbox_policy,
}

# =============================================================================
# STEP A: EXACT REPRODUCTION OF SCALED-32 (Seeds 71001..71064) + SERVICE AUDIT
# =============================================================================
print("=== STEP A: Reproducing Scaled-32 (71001..71064, 64 campaigns) + Full Service Audit ===", flush=True)
repro_seeds = np.arange(71001, 71065)
repro_rows = []
for name, pol in POLICIES.items():
    t0 = time.perf_counter()
    for j, s in enumerate(repro_seeds):
        cfg = build_scenario(int(s), n=32, n_hubs=6, days=30, shifted=(j % 2 == 1), stress_overhead=False)
        r = run_campaign(cfg, pol)
        r["policy"] = name; r["suite"] = "scaled32_repro_64"
        repro_rows.append(r)
    print(f"  [{name}] 64 campaigns in {time.perf_counter() - t0:.1f}s", flush=True)

repro_df = pd.DataFrame(repro_rows)
repro_sum = repro_df.groupby("policy").mean(numeric_only=True).loc[list(POLICIES.keys())]
# Verify exact reproduction against commit 43a132c
prior_sum = pd.read_csv(EXISTING_EVIDENCE / "full_benchmark_summary.csv", index_col=0)
repro_check = {}
for p in ["reactive", "calendar", "rolling_mpc_lookahead", "highs_milp_solver", "scaled32_blackbox"]:
    diff = abs(float(repro_sum.loc[p, "cost"]) - float(prior_sum.loc[p, "cost"]))
    repro_check[p] = {"prior_cost": float(prior_sum.loc[p, "cost"]), "repro_cost": float(repro_sum.loc[p, "cost"]), "abs_diff": diff, "exact_match": diff < 1e-6}
print("Reproduction check vs commit 43a132c:", json.dumps(repro_check, indent=2), flush=True)

# =============================================================================
# STEP B: INTERNAL STRESS HOLDOUT (81001..81064, realistic overhead & stale records)
# Labeled explicitly INTERNAL (not third-party independent).
# =============================================================================
print("\n=== STEP B: Internal Stress Holdout (81001..81064, 64 campaigns, stale records & admin overhead) ===", flush=True)
stress_seeds = np.arange(81001, 81065)
stress_rows = []
for name, pol in POLICIES.items():
    t0 = time.perf_counter()
    for j, s in enumerate(stress_seeds):
        cfg = build_scenario(int(s), n=32, n_hubs=6, days=30, shifted=(j % 2 == 1), stress_overhead=True)
        r = run_campaign(cfg, pol)
        r["policy"] = name; r["suite"] = "internal_stress_64"
        stress_rows.append(r)
    print(f"  [{name}] 64 stress campaigns in {time.perf_counter() - t0:.1f}s", flush=True)

stress_df = pd.DataFrame(stress_rows)
stress_sum = stress_df.groupby("policy").mean(numeric_only=True).loc[list(POLICIES.keys())]

# =============================================================================
# STEP C: SCALE HYPOTHESIS TEST (Same maintenance family at N=8, 16, 32, 64)
# =============================================================================
print("\n=== STEP C: Scale Analysis (N=8, 16, 32, 64 — same problem family, frozen blackbox) ===", flush=True)
SCALE_CONFIGS = [
    ("N=8 (2 hubs, 14d)", 8, 2, 14, 32),
    ("N=16 (3 hubs, 20d)", 16, 3, 20, 32),
    ("N=32 (6 hubs, 30d)", 32, 6, 30, 32),
    ("N=64 (12 hubs, 30d)", 64, 12, 30, 16),
]
scale_rows = []
for label, n_f, n_h, n_d, n_ep in SCALE_CONFIGS:
    seeds_sc = np.arange(91001, 91001 + n_ep)
    for name in ["supervisor_deadline_skill", "rolling_mpc_lookahead", "highs_milp_solver", "scaled32_blackbox"]:
        pol = POLICIES[name]
        t0 = time.perf_counter()
        ep_res = [run_campaign(build_scenario(int(s), n=n_f, n_hubs=n_h, days=n_d, shifted=(j % 2 == 1)), pol)
                  for j, s in enumerate(seeds_sc)]
        df_s = pd.DataFrame(ep_res)
        scale_rows.append(dict(
            size_label=label, N=n_f, hubs=n_h, days=n_d, episodes=n_ep, policy=name,
            mean_cost=float(df_s["cost"].mean()),
            availability=float(df_s["availability"].mean()),
            ontime_high=float(df_s["ontime_high"].mean()),
            ontime_all=float(df_s["ontime_all"].mean()),
            dec_us_p50=float(df_s["dec_us_p50"].mean()),
            dec_us_p95=float(df_s["dec_us_p95"].mean()),
            e2e_us_p50=float(df_s["e2e_us_p50"].mean()),
            e2e_us_p95=float(df_s["e2e_us_p95"].mean()),
            wall_s=time.perf_counter() - t0,
        ))
    print(f"  Completed scale {label}", flush=True)
scale_df = pd.DataFrame(scale_rows)

# =============================================================================
# PAIRED CIs & PRE-REGISTERED GATE EVALUATION
# =============================================================================
paired_rows = []
for suite_name, dframe in [("scaled32_repro_64", repro_df), ("internal_stress_64", stress_df)]:
    piv_cost = dframe.pivot(index="seed", columns="policy", values="cost")
    piv_hi = dframe.pivot(index="seed", columns="policy", values="ontime_high")
    piv_av = dframe.pivot(index="seed", columns="policy", values="availability")
    piv_ov = dframe.pivot(index="seed", columns="policy", values="overdue_backlog")
    for cmp_name in ["reactive", "calendar", "supervisor_deadline_skill", "rolling_mpc_lookahead", "highs_milp_solver"]:
        st = paired_ci(piv_cost[cmp_name] - piv_cost["scaled32_blackbox"], SEED_BOOT)
        st_hi = paired_ci((piv_hi["scaled32_blackbox"] - piv_hi[cmp_name]) * 100.0, SEED_BOOT + 1)
        st_av = paired_ci((piv_av["scaled32_blackbox"] - piv_av[cmp_name]) * 100.0, SEED_BOOT + 2)
        paired_rows.append(dict(
            suite=suite_name, comparator=cmp_name,
            cost_savings_mean=st["mean"], cost_ci_lo=st["ci_lo"], cost_ci_hi=st["ci_hi"],
            cost_pct_savings=st["mean"] / float(piv_cost[cmp_name].mean()) * 100.0,
            win_pct=st["win_pct"], worst_delta=st["worst_delta"],
            high_ontime_delta_pp=st_hi["mean"], high_ontime_ci_lo=st_hi["ci_lo"],
            avail_delta_pp=st_av["mean"], avail_ci_lo=st_av["ci_lo"],
            overdue_backlog_delta=float((piv_ov["scaled32_blackbox"] - piv_ov[cmp_name]).mean()),
        ))
paired_df = pd.DataFrame(paired_rows)

# Peak RSS memory (MB)
rss_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 * 1024)  # macOS bytes -> MB

# Export all artifacts
svc_cols = [
    "cost", "cost_per_completed_order", "availability", "downtime",
    "ontime_all", "ontime_high", "ontime_medium", "ontime_low", "ontime_hubs",
    "completed_orders", "preventive_repairs", "reactive_repairs",
    "overdue_backlog", "max_overdue_days", "mean_overdue_days",
    "crew_utilization", "overtime_shifts", "zone_equity_spread_mean", "zone_equity_spread_max",
    "violations", "failed_decisions",
]
lat_cols = ["dec_us_mean", "dec_us_p50", "dec_us_p95", "dec_us_p99", "e2e_us_mean", "e2e_us_p50", "e2e_us_p95", "e2e_us_p99"]

repro_sum[svc_cols].to_csv(OUT / "service_quality_scaled32_repro.csv")
stress_sum[svc_cols].to_csv(OUT / "service_quality_internal_stress.csv")
repro_sum[lat_cols].to_csv(OUT / "latency_report_scaled32_repro.csv")
stress_sum[lat_cols].to_csv(OUT / "latency_report_internal_stress.csv")
paired_df.to_csv(OUT / "paired_comparisons.csv", index=False)
scale_df.to_csv(OUT / "scale_analysis_N8_to_N64.csv", index=False)
(OUT / "reproduction_check.json").write_text(json.dumps(repro_check, indent=2))

# Plot: Cost vs High-Priority On-Time + Scale Curve
fig, axes = plt.subplots(1, 2, figsize=(13, 5))
# Left: Cost vs High-Priority On-Time (Scaled-32)
for p in POLICIES:
    x = repro_sum.loc[p, "ontime_high"] * 100.0
    y = repro_sum.loc[p, "cost"]
    axes[0].scatter(x, y, s=90, label=p)
    axes[0].annotate(p, (x, y), xytext=(4, 4), textcoords="offset points", fontsize=8)
axes[0].set_xlabel("High-Priority Work-Order On-Time Completion (%)")
axes[0].set_ylabel("Mean Total Campaign Cost (lower is better)")
axes[0].set_title("Scaled-32: Cost vs. High-Priority Service Commitment")
axes[0].grid(True, alpha=0.3)

# Right: Scale Curve (% savings of frozen blackbox vs HiGHS MILP & Supervisor)
sc_piv = scale_df.pivot(index="N", columns="policy", values="mean_cost")
ns = sc_piv.index.to_numpy()
sav_milp = (sc_piv["highs_milp_solver"] - sc_piv["scaled32_blackbox"]) / sc_piv["highs_milp_solver"] * 100.0
sav_sup = (sc_piv["supervisor_deadline_skill"] - sc_piv["scaled32_blackbox"]) / sc_piv["supervisor_deadline_skill"] * 100.0
axes[1].plot(ns, sav_milp, marker="o", label="vs HiGHS MILP (%)")
axes[1].plot(ns, sav_sup, marker="s", label="vs Supervisor Rule (%)")
axes[1].axhline(0, color="gray", linestyle="--", linewidth=1)
axes[1].set_xlabel("Number of Facilities (N)")
axes[1].set_ylabel("Cost Savings of Frozen Blackbox (%)")
axes[1].set_title("Scale Hypothesis: Same Maintenance Family (N=8..64)")
axes[1].legend(); axes[1].grid(True, alpha=0.3)
plt.tight_layout()
plt.savefig(PLOTS / "cost_vs_service_and_scale.png", dpi=150)

# Manifest
manifest = {
    "validation_version": "civic-grid-commercial-validation-v1",
    "source_commit": git_head,
    "frozen_checkpoint_sha256": bundle_manifest["weights_sha256"],
    "bundle_setup_ms": bundle_setup_ms,
    "training_wall_s_from_bundle_manifest": bundle_manifest["training_seconds"],
    "peak_rss_mb": rss_mb,
    "python": platform.python_version(),
    "platform": platform.platform(),
    "pre_registered_gates": PRE_REGISTERED_GATES,
    "preserved_existing_hashes": existing_hashes,
    "reproduction_all_exact": all(v["exact_match"] for v in repro_check.values()),
    "note": "Internal independent-style OR audit. Holdout 81001..81064 is INTERNAL (no external evaluator commissioned).",
}
(OUT / "validation_manifest.json").write_text(json.dumps(manifest, indent=2))

print("\n=== SERVICE QUALITY (Scaled-32 Repro, 64 campaigns) ===")
print(repro_sum[["cost", "cost_per_completed_order", "availability", "ontime_all", "ontime_high", "ontime_hubs", "ontime_low", "overdue_backlog", "max_overdue_days", "crew_utilization", "zone_equity_spread_mean"]].round(3).to_string())

print("\n=== SERVICE QUALITY (Internal Stress Holdout, 64 campaigns) ===")
print(stress_sum[["cost", "cost_per_completed_order", "availability", "ontime_all", "ontime_high", "ontime_hubs", "ontime_low", "overdue_backlog", "max_overdue_days", "crew_utilization", "zone_equity_spread_mean"]].round(3).to_string())

print("\n=== PAIRED COMPARISONS (Cost + Service Deltas) ===")
print(paired_df.round(3).to_string(index=False))

print("\n=== SCALE ANALYSIS (N=8, 16, 32, 64) ===")
print(scale_df[["size_label", "policy", "mean_cost", "availability", "ontime_high", "dec_us_p50", "e2e_us_p50", "e2e_us_p95"]].round(2).to_string(index=False))

print("\n=== LATENCY (Scaled-32 Repro: Decision-Only vs End-to-End, us) ===")
print(repro_sum[lat_cols].round(1).to_string())
print(f"\nPeak RSS: {rss_mb:.1f} MB | Bundle setup: {bundle_setup_ms:.2f} ms")
print("Saved all validation artifacts to", OUT)
