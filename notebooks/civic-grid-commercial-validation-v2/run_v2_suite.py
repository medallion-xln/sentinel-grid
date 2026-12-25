#!/usr/bin/env python3
"""
CIVIC GRID Commercial Validation v2 — Implements Upgrades 1, 2, 3, and 4:
  1. Realistic Emergency-Repair Surcharge (1.5x credits when condition < 25),
     7-Day Rolling HiGHS MILP comparator, and N=32..128 Scale Curve.
  2. SLA-Constrained V2 Policy (Lagrangian training targeting >=78% high-prio on-time,
     >=50% preventive ratio, <=0.23 zone equity spread) while keeping V1 (e14bf11f2598) frozen.
  3. Standalone External Evaluator Kit (policy.py + weights.json + manifest.json + obs_schema.json + verify_kit.py).
  4. Hybrid Architecture: V2 proposes top-3 candidates -> ACTUAL 130 KB nine-experts-v4 verifies & selects under R0.

Writes exclusively to notebooks/civic-grid-commercial-validation-v2/. Does NOT modify existing evidence or commit.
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
V1_BUNDLE = REPO / "notebooks" / "civic-grid-scaled32-bundle"
OUT = REPO / "notebooks" / "civic-grid-commercial-validation-v2"
KIT = OUT / "external_evaluator_kit"
PLOTS = OUT / "plots"
WORKER_JS = OUT / "hybrid-nine-v4-worker.mjs"
for d in (OUT, KIT, PLOTS):
    d.mkdir(parents=True, exist_ok=True)

EMERGENCY_MULT = 1.5
SEED_BOOT = 20261230

# Load frozen V1 policy untouched
spec_v1 = importlib.util.spec_from_file_location("v1_policy", V1_BUNDLE / "policy.py")
mod_v1 = importlib.util.module_from_spec(spec_v1); spec_v1.loader.exec_module(mod_v1)
v1_frozen_policy, v1_manifest = mod_v1.load_bundle(V1_BUNDLE)

# =============================================================================
# 1. REALISTIC MAINTENANCE ENVIRONMENT (1.5x Emergency-Repair Surcharge, N=32..128)
# =============================================================================
def build_scenario(seed, n=32, n_hubs=6, days=30, shifted=False, stress_overhead=False):
    r = np.random.default_rng(seed)
    start = r.uniform(38, 86, n)
    use = r.uniform(0.8, 2.4, n)
    use[:n_hubs] *= 1.35
    wear = r.uniform(1.8, 4.8, n)
    repair_cost = r.integers(4, 11, n)
    repair_days = np.where(repair_cost >= 8, 2, 1)
    scale = (n * days) / (32.0 * 30.0)
    budget = int(r.integers(max(20, int(round(160 * scale))), max(25, int(round(205 * scale)))))
    due = r.integers(max(3, int(round(5 * days / 30.0))), max(6, days - 2), n)
    noise = r.uniform(0.6, 1.45, (days, n))
    attendance = np.ones((days, n))
    for _ in range(2):
        pk = int(r.integers(max(1, int(4 * days / 30)), max(2, days - max(2, int(5 * days / 30)))))
        dur = int(r.integers(2, min(5, max(3, days - pk))))
        attendance[pk:min(days, pk + dur), r.choice(n, max(2, n // 4), replace=False)] *= r.uniform(1.5, 2.4)
    deps = np.zeros((n, n), dtype=bool)
    for child in range(n_hubs, n):
        k_par = 1 if n_hubs == 1 else int(r.choice([1, 2], p=[0.65, 0.35]))
        deps[child, r.choice(n_hubs, size=k_par, replace=False)] = True
    if shifted:
        start = np.clip(start - 8, 20, 88)
        start[:n_hubs] = np.clip(start[:n_hubs] - 6, 18, 85)
        s0, s1 = int(round(8 * days / 30)), int(round(16 * days / 30))
        noise[s0:max(s0 + 1, s1)] *= 1.28
        budget = max(int(round(120 * scale)), budget - int(round(20 * scale)))
        a0, a1 = int(round(18 * days / 30)), int(round(24 * days / 30))
        attendance[a0:max(a0 + 1, a1), :max(1, n // 2)] *= 1.35
    slots_per_skill = max(1, n // 32)
    crew = []
    for t in range(days):
        base_slots = [sk for _ in range(slots_per_skill) for sk in range(4)]
        drop_p = (0.28 if shifted else 0.12) + (0.08 if stress_overhead else 0.0)
        slots = [s for s in base_slots if r.random() >= min(0.42, drop_p)] or [int(r.integers(0, 4))]
        crew.append(tuple(slots))
    report_sigma = 14.0 if stress_overhead else 7.5
    init_rep = np.clip(start + r.normal(0, report_sigma, n), 0, 100)
    init_report_day = np.full(n, -1, dtype=int)
    if stress_overhead:
        stale_mask = r.random(n) < 0.25
        init_report_day[stale_mask] = -r.integers(4, 8, size=int(stale_mask.sum()))
    return dict(
        seed=seed, n=n, n_hubs=n_hubs, days=days, shifted=shifted, stress_overhead=stress_overhead,
        start=start, use=use, wear=wear, repair_cost=repair_cost, repair_days=repair_days,
        budget=budget, due=due, wear_noise=noise, attendance=attendance, deps=deps, crew=crew,
        initial_report=init_rep, init_report_day=init_report_day, emergency_mult=EMERGENCY_MULT,
    )

class CivicV2Env:
    """Realistic civilian maintenance env with 1.5x emergency-repair surcharge when condition < 25."""
    def __init__(self, cfg):
        self.c = cfg; self.n = cfg["n"]; self.n_hubs = cfg["n_hubs"]; self.days = cfg["days"]
        self.zone = np.arange(self.n) % 4; self.skill = np.arange(self.n) % 4
        self.em_mult = cfg.get("emergency_mult", EMERGENCY_MULT)
        self.day = 0; self.slot = 0
        self.cond = cfg["start"].copy(); self.report = cfg["initial_report"].copy()
        self.report_day = cfg["init_report_day"].copy()
        self.budget = cfg["budget"]; self.spent = 0
        self.in_repair = np.zeros(self.n, int)
        self.completed = np.zeros(self.n, bool); self.comp_day = np.full(self.n, 999)
        self.used = np.zeros(self.n, bool); self.done = False
        self.cost = 0.0; self.service = 0.0; self.service_total = 0.0
        self.inspections = 0; self.repairs = 0
        self.preventive_repairs = 0; self.reactive_repairs = 0
        self.total_shifts = 0; self.active_shifts = 0
        self.daily_zone_spreads = []; self.violations = 0
        q75 = np.quantile(cfg["use"], 0.75); q25 = np.quantile(cfg["use"], 0.25)
        self.tier = np.where((np.arange(self.n) < self.n_hubs) | (cfg["use"] >= q75), "high",
                             np.where(cfg["use"] >= q25, "medium", "low"))

    def eff_repair_costs(self):
        base = self.c["repair_cost"]
        return np.where(self.cond < 25.0, np.ceil(base * self.em_mult).astype(int), base)

    def legal(self):
        mask = np.zeros(1 + 2 * self.n, bool); mask[0] = True
        if self.done: return mask
        sk = self.c["crew"][self.day][self.slot]
        route = (~self.used) & (self.in_repair == 0) & (self.skill == sk)
        if self.budget >= 1: mask[1:self.n + 1] = route
        mask[self.n + 1:] = route & (self.budget >= self.eff_repair_costs())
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
            effective_repair_cost=self.eff_repair_costs().copy(),
            repair_days=self.c["repair_days"].copy(), zone=self.zone.copy(), skill=self.skill.copy(),
            deadline=self.c["due"].copy(), completed=self.completed.copy(),
            deps=self.c["deps"].copy(), legal=self.legal(), emergency_mult=self.em_mult,
        )

    def step(self, a):
        if self.done: raise RuntimeError("Done")
        if not isinstance(a, (int, np.integer)) or not (0 <= a <= 2 * self.n) or not self.legal()[a]:
            self.violations += 1; raise ValueError(f"Illegal action {a}")
        t = self.day; before = self.budget; self.total_shifts += 1
        if a:
            self.active_shifts += 1; i = (a - 1) % self.n; self.used[i] = True
            if a <= self.n:
                self.budget -= 1; self.inspections += 1
                self.report[i] = self.cond[i]; self.report_day[i] = t
            else:
                ec = int(self.eff_repair_costs()[i])
                self.budget -= ec; self.repairs += 1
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
            zone_av = np.array([available[self.zone == z].mean() for z in range(4)])
            spread = float(zone_av.max() - zone_av.min())
            self.daily_zone_spreads.append(spread)
            self.cost += float(np.dot(priority, ~available) * 7.0 + np.dot(priority, degraded) * 1.8
                               + np.dot(priority, (self.c["due"] <= t) & (~self.completed)) * 2.5 + 6.0 * spread)
            self.day += 1; self.slot = 0; self.used[:] = False
            if self.day == self.days:
                self.cost += float(np.dot(self.c["use"], np.maximum(0, 55 - self.cond) / 55) * 5.0
                                   + np.dot(self.c["use"], ~self.completed) * 3.5)
                self.done = True
        assert self.budget >= 0 and self.spent + self.budget == self.c["budget"]
        return self.observe(), self.done

    def result(self):
        avail = float(self.service / max(self.service_total, 1e-9))
        ontime = self.comp_day <= self.c["due"]
        eff_end = np.where(self.completed, self.comp_day, self.days)
        overdue_days = np.maximum(0, eff_end - self.c["due"])
        tot_rep = max(1, self.preventive_repairs + self.reactive_repairs)
        return dict(
            cost=float(self.cost), availability=avail,
            ontime_all=float(ontime.mean()),
            ontime_high=float(ontime[self.tier == "high"].mean()),
            ontime_hubs=float(ontime[:self.n_hubs].mean()),
            ontime_low=float(ontime[self.tier == "low"].mean()),
            preventive_ratio=float(self.preventive_repairs / tot_rep),
            preventive_repairs=self.preventive_repairs, reactive_repairs=self.reactive_repairs,
            overdue_backlog=int(np.sum((~self.completed) & (self.c["due"] < self.days))),
            max_overdue_days=int(overdue_days.max()),
            zone_equity_spread_mean=float(np.mean(self.daily_zone_spreads)),
            spend=self.spent, budget_left=self.budget, violations=self.violations,
        )

# =============================================================================
# 2. COMPARATORS (Supervisor + 3-Day MILP + 7-Day MILP)
# =============================================================================
def estimate(obs):
    return np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)

def supervisor_deadline_skill(obs):
    n = len(obs["last_report"]); est = estimate(obs)
    downstream = obs["deps"].astype(float).T @ obs["priority"]
    eff_prio = obs["priority"] + 0.75 * downstream
    rcost = obs["effective_repair_cost"].astype(float)
    days_to_due = obs["deadline"] - obs["day"]
    est_av = (~obs["outage"]).astype(float) * (~obs["in_repair"]).astype(float)
    z_av = np.array([est_av[obs["zone"] == z].mean() for z in range(4)])
    z_lag = z_av.max() - z_av[obs["zone"]]
    tight = 1.0 if (obs["budget"] / max(1, obs["days_left"])) < 5.0 else 0.0
    scores = np.full(1 + 2 * n, -1e6); scores[0] = 0.0
    scores[1:n + 1] = np.where((obs["age"] >= 5) & (est < 52) & (eff_prio > 2.2), 0.35 * eff_prio - 0.8, -1.0)
    imminent = np.clip((38.0 - est) / 14.0, 0.0, 1.6)
    outage_val = np.where(obs["outage"], 2.0, 0.0) + imminent
    due_urg = np.where(~obs["completed"], np.where(days_to_due <= 0, 1.9, np.where(days_to_due <= 2, 1.25, np.where(days_to_due <= 4, 0.45, 0.0))), 0.0)
    scores[n + 1:] = (eff_prio * (outage_val + 0.55 * due_urg) + 1.5 * z_lag * np.maximum(obs["outage"], imminent > 0.4)) / (rcost ** (0.65 if tight else 0.45)) - 0.55
    return int(np.argmax(np.where(obs["legal"], scores, -np.inf)))

def make_highs_milp(horizon_days=3):
    def solver(obs):
        n = len(obs["last_report"])
        legal_rep = [i for i in range(n) if obs["legal"][n + 1 + i]]
        if not legal_rep: return 0
        H_L = min(horizon_days, max(1, obs["days_left"]))
        n_x = H_L * n; n_u = H_L * n; n_vars = n_x + n_u
        est = estimate(obs); wear = obs["expected_wear"]; prio = obs["priority"]
        base_rc = obs["repair_cost"]; em_mult = obs.get("emergency_mult", EMERGENCY_MULT)
        due = obs["deadline"]; comp = obs["completed"]; deps = obs["deps"]; t = obs["day"]; skill = obs["skill"]
        slots_per_sk = max(1, n // 32)

        c = np.zeros(n_vars)
        rc_mat = np.zeros((H_L, n))
        for k in range(H_L):
            disc = 0.94 ** k
            for i in range(n):
                est_k = max(0.0, est[i] - wear[i] * (k + 1))
                est_before = est[i] - wear[i] * k
                ec = float(np.ceil(base_rc[i] * em_mult)) if (est_before < 25.0 or (k == 0 and obs["outage"][i])) else float(base_rc[i])
                rc_mat[k, i] = ec
                deg_saved = prio[i] * max(0.0, 45.0 - est_k) / 45.0 * 1.8 * (H_L - k)
                due_saved = prio[i] * 2.5 * (H_L - k) if (not comp[i] and due[i] <= t + k) else 0.0
                c[k * n + i] = disc * (ec - deg_saved - due_saved)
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
        min_ec = float(min(rc_mat[0, i] for i in legal_rep))
        paced = max(min_ec, min(float(obs["budget"]), float(obs["budget"]) * (H_L + 1.5) / max(1, obs["days_left"])))
        row = np.zeros(n_vars)
        for k in range(H_L): row[k * n:(k + 1) * n] = rc_mat[k]
        rows_A.append(row); rows_ub.append(paced)

        for k in range(H_L):
            for i in range(n):
                est_k = est[i] - wear[i] * (k + 1)
                if (est_k < 25.0) or (obs["in_repair"][i] and k == 0):
                    row = np.zeros(n_vars); row[n_x + k * n + i] = -1.0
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
                   bounds=Bounds(lb, ub), constraints=LinearConstraint(np.array(rows_A), -np.inf, np.array(rows_ub)),
                   options={"time_limit": 0.15})
        if res.success and res.x is not None:
            picked = [i for i in legal_rep if res.x[i] > 0.5]
            if picked: return int(n + 1 + picked[0])
        return 0
    return solver

highs_milp_3d = make_highs_milp(3)
highs_milp_7d = make_highs_milp(7)

# =============================================================================
# 3. SLA-CONSTRAINED V2 POLICY & EXTERNAL EVALUATOR KIT (Zero Simulator Code)
# =============================================================================
V2_POLICY_PY = '''"""Standalone Frozen External Evaluator Kit — Civic Grid SLA-Constrained V2 Policy.
Zero simulator code, zero seeds, zero external dependencies beyond NumPy.
Contract: select_action(obs) -> int (strictly legal action in 0..2*N).
          top_k_repairs(obs, k=3) -> list[int] (top-K legal facility indices for hybrid verification).
"""
import hashlib, json
from pathlib import Path
import numpy as np

def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-np.clip(x, -20.0, 20.0)))

def extract_features_v2(obs):
    est = np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)
    n = len(est)
    risk = (100.0 - est) / 100.0
    age = np.minimum(obs["age"] / 8.0, 1.5)
    p = obs["priority"] / 2.0
    rem = np.full(n, obs["days_left"] / 30.0)
    bud = np.full(n, obs["budget"] / max(1, obs["budget_initial"]))
    eff_rc = obs.get("effective_repair_cost", obs["repair_cost"]).astype(float)
    rcost = eff_rc / 12.0
    rdays = (obs["repair_days"] > 1).astype(float)
    outage = obs["outage"].astype(float)
    unc = np.minimum(obs["age"] / 6.0, 1.0)

    # Cascading graph features
    deps = obs["deps"].astype(float)
    downstream_prio = (deps.T @ obs["priority"]) / 6.0
    imminent = _sigmoid((35.0 - est) / 4.5)
    hub_cascade_risk = downstream_prio * np.maximum(outage, imminent)
    parent_at_risk = np.clip(deps @ np.maximum(outage, imminent), 0.0, 1.0)

    # NEW V2 SLA features:
    # (a) Preventive window: asset is NOT yet in outage (cond >= 25), but est is in [25, 44] -> avoids 1.5x emergency surcharge!
    preventive_window = ((~obs["outage"]) & (est <= 44.0)).astype(float) * _sigmoid((40.0 - est) / 5.0)
    surcharge_saved = preventive_window * (0.5 * obs["repair_cost"] / 10.0)

    # (b) High-priority deadline urgency (separates hubs + top-quartile priority deadlines from low-priority)
    q75 = np.quantile(obs["priority"], 0.75)
    is_high_prio = ((downstream_prio > 0) | (obs["priority"] >= q75)).astype(float)
    days_to_due = obs["deadline"] - obs["day"]
    due_ramp = np.maximum(0.0, 1.0 - days_to_due / 6.0) * (~obs["completed"]).astype(float)
    high_prio_due_urgent = is_high_prio * (~obs["completed"]).astype(float) * (
        ((days_to_due <= 3).astype(float)) + 1.5 * ((days_to_due <= 1).astype(float))
    )

    # (c) 4-zone equity lag (uses actual outage + preventive risk)
    est_avail = (~obs["outage"]).astype(float) * (~obs["in_repair"]).astype(float) * (1.0 - 0.4 * imminent)
    zones = obs["zone"]
    z_means = np.array([est_avail[zones == z].mean() for z in range(4)])
    zone_deficit = z_means.max() - z_means[zones]
    zone_equity_gain = np.maximum(outage, preventive_window) * zone_deficit

    val_per_credit = (p + downstream_prio) * (100.0 - est) / (100.0 * eff_rc)

    inspect = np.column_stack([
        np.ones(n), risk, p, age, unc, downstream_prio, hub_cascade_risk,
        rem, bud, zone_deficit, (est < 48).astype(float) * unc * (p + downstream_prio), parent_at_risk
    ])
    repair = np.column_stack([
        np.ones(n), risk, p, rcost, rdays, outage, imminent, hub_cascade_risk,
        preventive_window, surcharge_saved, high_prio_due_urgent, due_ramp,
        val_per_credit, zone_equity_gain, parent_at_risk, bud
    ])
    feats = np.zeros((1 + 2 * n, 28))
    feats[1:n + 1, :12] = inspect
    feats[n + 1:, 12:] = repair
    return feats

def load_bundle(bundle_dir):
    bundle_dir = Path(bundle_dir)
    manifest = json.loads((bundle_dir / "manifest.json").read_text())
    w_bytes = (bundle_dir / "weights.json").read_bytes()
    p_bytes = (bundle_dir / "policy.py").read_bytes()
    assert hashlib.sha256(w_bytes).hexdigest() == manifest["weights_sha256"], "weights.json SHA-256 mismatch"
    assert hashlib.sha256(p_bytes).hexdigest() == manifest["policy_sha256"], "policy.py SHA-256 mismatch"
    w = np.array(json.loads(w_bytes.decode())["weights"], dtype=float)
    w.flags.writeable = False

    def select_action(obs):
        q = extract_features_v2(obs) @ w
        return int(np.argmax(np.where(obs["legal"], q, -np.inf)))

    def top_k_repairs(obs, k=3):
        n = len(obs["last_report"])
        q = extract_features_v2(obs) @ w
        rep_q = np.where(obs["legal"][n + 1:], q[n + 1:], -np.inf)
        idx = np.argsort(-rep_q)
        return [int(i) for i in idx[:k] if np.isfinite(rep_q[i])]

    return select_action, top_k_repairs, manifest
'''

(KIT / "policy.py").write_text(V2_POLICY_PY)
spec_v2 = importlib.util.spec_from_file_location("v2_sla_policy", KIT / "policy.py")
mod_v2 = importlib.util.module_from_spec(spec_v2); spec_v2.loader.exec_module(mod_v2)

def run_campaign(cfg, pol):
    env = CivicV2Env(cfg)
    dec_us, e2e_us = [], []
    while not env.done:
        t_e0 = time.perf_counter_ns()
        obs = env.observe()
        t_d0 = time.perf_counter_ns()
        a = pol(obs)
        t_d1 = time.perf_counter_ns()
        env.step(a)
        t_e1 = time.perf_counter_ns()
        dec_us.append((t_d1 - t_d0) / 1000.0)
        e2e_us.append((t_e1 - t_e0) / 1000.0)
    res = env.result()
    res.update(
        seed=cfg["seed"], shifted=cfg["shifted"],
        dec_us_p50=float(np.median(dec_us)), dec_us_p95=float(np.percentile(dec_us, 95)),
        e2e_us_p50=float(np.median(e2e_us)), e2e_us_p95=float(np.percentile(e2e_us, 95)),
        e2e_us_mean=float(np.mean(e2e_us)),
    )
    return res

# Train V2 SLA-Constrained policy on dev seeds 61001..61024, val 65001..65012
DEV_SEEDS = np.arange(61001, 61025)
VAL_SEEDS = np.arange(65001, 65013)

def eval_lagrangian(w, seeds):
    w = np.array(w, copy=True)
    pol = lambda obs: int(np.argmax(np.where(obs["legal"], mod_v2.extract_features_v2(obs) @ w, -np.inf)))
    res = [run_campaign(build_scenario(int(s), shifted=(j % 2 == 1)), pol) for j, s in enumerate(seeds)]
    cost = float(np.mean([r["cost"] for r in res]))
    hi_ot = float(np.mean([r["ontime_high"] for r in res]))
    prev_r = float(np.mean([r["preventive_ratio"] for r in res]))
    z_sp = float(np.mean([r["zone_equity_spread_mean"] for r in res]))
    # Lagrangian SLA penalties (encourage >=78% high-prio on-time, >=55% preventive, <=0.23 zone spread)
    sla_pen = 2200.0 * max(0.0, 0.78 - hi_ot) + 1400.0 * max(0.0, 0.55 - prev_r) + 1200.0 * max(0.0, z_sp - 0.23)
    return cost + sla_pen, cost, hi_ot, prev_r, z_sp

base_w2 = np.array([
    -2.5, 0.3, 0.2, 0.4, 0.5, 0.6, 0.8, 0.1, 0.0, 0.2, 0.4, 0.2,
    -2.0, 2.0, 0.6, -0.7, -0.3, 1.8, 2.2, 3.0, 2.4, 1.4, 2.6, 0.8, 2.2, 1.8, -0.3, 0.2
])

print("=== TRAINING V2 SLA-CONSTRAINED POLICY (Dev 61001..61024, Val 65001..65012) ===", flush=True)
rng = np.random.default_rng(20269999)
t0 = time.perf_counter()
center = base_w2.copy(); best = base_w2.copy()
best_obj, best_c, best_hi, best_pr, best_z = eval_lagrangian(best, VAL_SEEDS)
for gen in range(16):
    scale = 0.75 * (0.86 ** gen)
    samples = [center.copy()] + [center + rng.normal(0, scale, len(center)) for _ in range(13)]
    objs = [eval_lagrangian(w, DEV_SEEDS)[0] + 0.002 * float(np.dot(w, w)) for w in samples]
    idx = np.argsort(objs)[:4]; center = np.mean([samples[j] for j in idx], axis=0)
    for cand in [samples[idx[0]], center]:
        o, c, hi, pr, z = eval_lagrangian(cand, VAL_SEEDS)
        if o < best_obj:
            best_obj, best_c, best_hi, best_pr, best_z, best = o, c, hi, pr, z, cand.copy()
    if (gen + 1) in (1, 6, 11, 16):
        print(f"  [V2-SLA Gen {gen+1:02d}/16] val_cost={best_c:.1f} | hi_ontime={best_hi*100:.1f}% | prev={best_pr*100:.1f}% | z_spread={best_z:.3f}", flush=True)
v2_train_s = time.perf_counter() - t0

# Export External Evaluator Kit (Upgrade #3)
(KIT / "weights.json").write_text(json.dumps({"version": "civic-grid-v2-sla", "weights": best.tolist()}, indent=2))
obs_schema = {
    "description": "Strict public observation contract for Civic Grid V2 SLA external evaluator kit.",
    "required_keys": {
        "day": "int >= 0", "days_left": "int >= 1", "budget": "int >= 0", "budget_initial": "int >= 1",
        "last_report": "float[N] in [0,100]", "age": "int[N] >= 0", "outage": "bool[N]",
        "in_repair": "bool[N]", "priority": "float[N] > 0", "expected_wear": "float[N] > 0",
        "repair_cost": "int[N] > 0", "effective_repair_cost": "int[N] > 0 (optional, defaults to repair_cost)",
        "repair_days": "int[N] >= 1", "zone": "int[N] in {0,1,2,3}", "deadline": "int[N]",
        "completed": "bool[N]", "deps": "bool[N,N] (deps[child,parent])", "legal": "bool[1+2*N]"
    },
    "output_contract": "int action in 0..2*N where obs['legal'][action] == True (0=wait, 1..N=inspect, N+1..2N=repair)"
}
(KIT / "obs_schema.json").write_text(json.dumps(obs_schema, indent=2))
kit_manifest = {
    "version": "civic-grid-v2-sla",
    "weights_sha256": hashlib.sha256((KIT / "weights.json").read_bytes()).hexdigest(),
    "policy_sha256": hashlib.sha256((KIT / "policy.py").read_bytes()).hexdigest(),
    "schema_sha256": hashlib.sha256((KIT / "obs_schema.json").read_bytes()).hexdigest(),
    "training_seconds": v2_train_s,
    "train_seeds": DEV_SEEDS.tolist(),
    "val_seeds": VAL_SEEDS.tolist(),
    "note": "Zero-simulator external evaluator kit. Hand this folder to an independent third-party evaluator to close Gate D.",
}
(KIT / "manifest.json").write_text(json.dumps(kit_manifest, indent=2))
(KIT / "verify_kit.py").write_text('''#!/usr/bin/env python3
"""Standalone verification script for External Evaluators (checks SHA-256, determinism, legality)."""
from pathlib import Path
import numpy as np
from policy import load_bundle

here = Path(__file__).resolve().parent
select_action, top_k_repairs, manifest = load_bundle(here)
rng = np.random.default_rng(42)
n = 32
obs = {
    "day": 5, "days_left": 25, "budget": 100, "budget_initial": 180,
    "last_report": rng.uniform(20, 90, n), "age": rng.integers(0, 6, n),
    "outage": rng.random(n) < 0.15, "in_repair": np.zeros(n, bool),
    "priority": rng.uniform(1.0, 3.0, n), "expected_wear": rng.uniform(2.0, 4.5, n),
    "repair_cost": rng.integers(4, 10, n), "effective_repair_cost": rng.integers(4, 14, n),
    "repair_days": np.ones(n, int), "zone": np.arange(n) % 4, "deadline": rng.integers(5, 25, n),
    "completed": np.zeros(n, bool), "deps": np.zeros((n, n), bool), "legal": np.ones(1 + 2 * n, bool),
}
a1 = select_action(obs); a2 = select_action(obs)
assert a1 == a2 and obs["legal"][a1], "Determinism or legality check failed!"
tk = top_k_repairs(obs, k=3)
assert len(tk) <= 3 and all(obs["legal"][n + 1 + i] for i in tk)
print(f"PASS External Evaluator Kit verified: weights_sha256={manifest['weights_sha256'][:12]} action={a1} top3={tk}")
''')
print(f"Exported External Evaluator Kit: weights_sha256={kit_manifest['weights_sha256'][:12]} | train_s={v2_train_s:.1f}s", flush=True)

# Reload strictly from the frozen External Evaluator Kit
v2_sla_policy, v2_top_k, _ = mod_v2.load_bundle(KIT)

# =============================================================================
# 4. HYBRID V2 + ACTUAL nine-experts-v4 CLIENT (Upgrade #4)
# =============================================================================
class HybridNineV4Client:
    def __init__(self, top_k_fn):
        self.top_k_fn = top_k_fn
        self.proc = subprocess.Popen(
            ["node", str(WORKER_JS)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1
        )
        self.telemetry = []

    def __call__(self, obs):
        top3 = self.top_k_fn(obs, k=3)
        payload = {
            "topK": top3,
            "emergencyMult": float(obs.get("emergency_mult", EMERGENCY_MULT)),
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
            },
        }
        self.proc.stdin.write(json.dumps(payload) + "\n"); self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line: raise RuntimeError(f"Hybrid worker died: {self.proc.stderr.read()}")
        resp = json.loads(line)
        self.telemetry.append(resp)
        return int(resp["action"])

    def close(self):
        self.proc.stdin.close(); self.proc.wait(timeout=5)

hybrid_v2_nine = HybridNineV4Client(v2_top_k)

# =============================================================================
# EVALUATE ALL POLICIES ON BLIND-64 (71001..71064) & INTERNAL STRESS-64 (81001..81064)
# =============================================================================
POLICIES = {
    "supervisor_deadline_skill": supervisor_deadline_skill,
    "highs_milp_3d": highs_milp_3d,
    "highs_milp_7d": highs_milp_7d,
    "v1_frozen_blackbox": v1_frozen_policy,
    "v2_sla_blackbox": v2_sla_policy,
    "hybrid_v2_nine_v4": hybrid_v2_nine,
}

def paired_ci(delta, seed):
    r = np.random.default_rng(seed); a = np.asarray(delta)
    b = a[r.integers(0, len(a), (2000, len(a)))].mean(1)
    return dict(mean=float(a.mean()), ci_lo=float(np.quantile(b, 0.025)), ci_hi=float(np.quantile(b, 0.975)),
                win_pct=100.0 * float((a > 1e-9).mean()))

all_rows = []
try:
    for suite_name, start_seed, stress in [("blind_64_surcharge", 71001, False), ("internal_stress_64_surcharge", 81001, True)]:
        print(f"\n=== EVALUATING {suite_name} (64 campaigns, 1.5x emergency surcharge) ===", flush=True)
        seeds = np.arange(start_seed, start_seed + 64)
        for name, pol in POLICIES.items():
            t0 = time.perf_counter()
            for j, s in enumerate(seeds):
                r = run_campaign(build_scenario(int(s), n=32, n_hubs=6, days=30, shifted=(j % 2 == 1), stress_overhead=stress), pol)
                r["policy"] = name; r["suite"] = suite_name; all_rows.append(r)
            print(f"  [{name}] 64 campaigns in {time.perf_counter() - t0:.1f}s", flush=True)
finally:
    hybrid_v2_nine.close()

df = pd.DataFrame(all_rows)
assert df["violations"].sum() == 0

# Scale Curve N=32, 64, 128 (Upgrade #1)
print("\n=== SCALE CURVE N=32, 64, 128 (with 1.5x Emergency Surcharge & 3d/7d HiGHS MILP) ===", flush=True)
SCALE_CFGS = [
    ("N=32 (6 hubs, 30d)", 32, 6, 30, 16),
    ("N=64 (12 hubs, 30d)", 64, 12, 30, 12),
    ("N=128 (24 hubs, 30d)", 128, 24, 30, 8),
]
scale_rows = []
for label, nf, nh, nd, nep in SCALE_CFGS:
    seeds_s = np.arange(95001, 95001 + nep)
    for name in ["supervisor_deadline_skill", "highs_milp_3d", "highs_milp_7d", "v2_sla_blackbox"]:
        pol = POLICIES[name]
        t0 = time.perf_counter()
        rs = [run_campaign(build_scenario(int(s), n=nf, n_hubs=nh, days=nd, shifted=(j % 2 == 1)), pol) for j, s in enumerate(seeds_s)]
        ds = pd.DataFrame(rs)
        scale_rows.append(dict(
            size=label, N=nf, policy=name, mean_cost=float(ds["cost"].mean()),
            availability=float(ds["availability"].mean()), ontime_high=float(ds["ontime_high"].mean()),
            preventive_ratio=float(ds["preventive_ratio"].mean()),
            e2e_us_p50=float(ds["e2e_us_p50"].mean()), e2e_us_p95=float(ds["e2e_us_p95"].mean()),
            wall_s=time.perf_counter() - t0,
        ))
    print(f"  Completed {label}", flush=True)
scale_df = pd.DataFrame(scale_rows)

# Summaries & Paired CIs
cols_show = ["cost", "availability", "ontime_all", "ontime_high", "ontime_hubs", "preventive_ratio", "overdue_backlog", "max_overdue_days", "zone_equity_spread_mean", "e2e_us_p50", "e2e_us_p95"]
for sname in ["blind_64_surcharge", "internal_stress_64_surcharge"]:
    sub = df[df.suite == sname].groupby("policy")[cols_show].mean().loc[list(POLICIES.keys())]
    sub.to_csv(OUT / f"summary_{sname}.csv")
    print(f"\n=== SUMMARY: {sname} ===")
    print(sub.round(3).to_string())

paired_rows = []
for sname in ["blind_64_surcharge", "internal_stress_64_surcharge"]:
    sdf = df[df.suite == sname]
    pc = sdf.pivot(index="seed", columns="policy", values="cost")
    ph = sdf.pivot(index="seed", columns="policy", values="ontime_high")
    pa = sdf.pivot(index="seed", columns="policy", values="availability")
    pp = sdf.pivot(index="seed", columns="policy", values="preventive_ratio")
    for target in ["v2_sla_blackbox", "hybrid_v2_nine_v4"]:
        for cmp_name in ["supervisor_deadline_skill", "highs_milp_3d", "highs_milp_7d", "v1_frozen_blackbox"]:
            sc = paired_ci(pc[cmp_name] - pc[target], SEED_BOOT)
            sh = paired_ci((ph[target] - ph[cmp_name]) * 100.0, SEED_BOOT + 1)
            sa = paired_ci((pa[target] - pa[cmp_name]) * 100.0, SEED_BOOT + 2)
            paired_rows.append(dict(
                suite=sname, policy=target, comparator=cmp_name,
                cost_savings=sc["mean"], cost_ci_lo=sc["ci_lo"], cost_ci_hi=sc["ci_hi"],
                cost_pct=sc["mean"] / float(pc[cmp_name].mean()) * 100.0, win_pct=sc["win_pct"],
                hi_ontime_delta_pp=sh["mean"], hi_ontime_ci_lo=sh["ci_lo"],
                avail_delta_pp=sa["mean"], prev_ratio_delta_pp=float((pp[target] - pp[cmp_name]).mean() * 100.0),
            ))
paired_df = pd.DataFrame(paired_rows)
paired_df.to_csv(OUT / "paired_comparisons_v2.csv", index=False)
scale_df.to_csv(OUT / "scale_curve_N32_to_N128.csv", index=False)

# Hybrid nine-experts-v4 telemetry
tel = pd.DataFrame(hybrid_v2_nine.telemetry)
act = tel[tel["nineStatus"] != "NO_LEGAL_REPAIR"]
hybrid_tel = {
    "total_calls": int(len(tel)), "active_calls": int(len(act)),
    "r0_intact_pct": float(100 * tel["r0Intact"].mean()),
    "forge_order_stable_pct": float(100 * tel["orderStable"].mean()),
    "forge_replay_exact_pct": float(100 * tel["replayExact"].mean()),
    "incomplete_search_pct": float(100 * (act["nineStatus"] == "INCOMPLETE_SEARCH").mean()),
    "advice_diff_prime_pct": float(100 * act["adviceDiffPrime"].mean()),
    "mean_node_ms": float(tel["decisionMs"].mean()),
    "active_node_ms": float(act["decisionMs"].mean()),
    "status_counts": {str(k): int(v) for k, v in act["nineStatus"].value_counts().items()},
}
(OUT / "hybrid_nine_v4_telemetry.json").write_text(json.dumps(hybrid_tel, indent=2))

print("\n=== PAIRED 95% CIs (V2 SLA & Hybrid vs Comparators) ===")
print(paired_df.round(3).to_string(index=False))
print("\n=== SCALE CURVE (N=32, 64, 128) ===")
print(scale_df[["size", "policy", "mean_cost", "availability", "ontime_high", "preventive_ratio", "e2e_us_p50", "e2e_us_p95"]].round(2).to_string(index=False))
print("\n=== HYBRID V2 + ACTUAL nine-experts-v4 TELEMETRY ===")
print(json.dumps(hybrid_tel, indent=2))

