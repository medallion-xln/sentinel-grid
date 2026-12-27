#!/usr/bin/env python3
"""
Sentinel Grid — Track 4: Civic Grid V3 Unified Commercial Policy
Trains ONE unified Multi-Crew (K=3 crews/day, 4 skills, 4 zones, N=32/64/128 facilities)
Civic Grid V3 policy jointly under:
  1. Clean SLA operating conditions (deadlines, preventive work, neighborhood equity, budgets)
  2. 25% Fog of War (stale telemetry) + active worst-case Storm Cascades

Exports frozen weights (`civic_v3_unified_weights.json`) + 100-case golden parity vectors
for the zero-dependency Node 22 ESM port (`integration/civic-grid/v3-unified-policy.mjs`).
"""
import hashlib, json, math, time
from pathlib import Path
import numpy as np

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "civic-grid-v3-unified"
OUT.mkdir(parents=True, exist_ok=True)


class MultiCrewCivicV3Env:
    """Realistic multi-crew, multi-skill, 4-zone cascading civic infrastructure environment."""
    def __init__(self, seed, n=32, horizon=30, fog_prob=0.0, storm_shock=False):
        self.r = np.random.default_rng(seed)
        self.n = n
        self.horizon = horizon
        self.fog_prob = fog_prob
        self.storm_shock = storm_shock
        self.n_hubs = max(4, n // 8)
        self.crews_per_day = max(3, n // 10)  # scales proportionally with city size!
        self.day = 0

        self.cond = self.r.uniform(42.0, 95.0, n).astype(np.float32)
        self.last_obs = self.cond.copy()
        self.obs_age = np.zeros(n, dtype=np.float32)
        self.prio = np.array([2.5 if i < self.n_hubs else (1.8 if i < n // 3 else 1.0) for i in range(n)], dtype=np.float32)
        self.high_prio = self.prio >= 1.8
        self.zone = np.arange(n) % 4
        self.skill = np.arange(n) % 4
        self.deadline = self.r.integers(5, horizon, n)
        self.completed = np.zeros(n, dtype=bool)
        self.budget = float(n * 9.5)
        self.total_cost = 0.0
        self.hub_ok_sum = 0.0
        self.hp_ontime = 0
        self.hp_due = 0
        self.zone_avail_sum = np.zeros(4, dtype=np.float64)

    def features(self):
        # 10 domain-meaningful, fog-aware features per facility (matching Node 22 V3 port exactly!)
        rem_d = np.clip((self.deadline - self.day) / 10.0, -1.0, 2.0)
        is_hub = (np.arange(self.n) < self.n_hubs).astype(np.float32)
        is_hp = self.high_prio.astype(np.float32)
        due_soon = ((~self.completed) & (self.deadline - self.day <= 4) & (self.deadline >= self.day)).astype(np.float32)
        # Zone equity pressure: boost zones that currently have lower observed condition
        z_mean = np.array([self.last_obs[self.zone == z].mean() for z in range(4)], dtype=np.float32)
        z_gap = np.clip((z_mean.mean() - z_mean[self.zone]) / 30.0, -1.0, 1.0)
        return np.stack([
            self.last_obs / 100.0,
            np.clip(self.obs_age / 4.0, 0.0, 1.0),
            self.prio / 2.5,
            is_hub,
            is_hp,
            (~self.completed).astype(np.float32),
            rem_d,
            due_soon,
            (self.last_obs < 42.0).astype(np.float32),
            z_gap,
        ], axis=-1).astype(np.float32)

    def select_crews_greedy(self):
        # Reactive greedy: pick lowest observed condition facilities
        order = np.argsort(self.last_obs)
        chosen = []
        rem_b = self.budget
        for idx in order:
            c = 9.0 if self.cond[idx] < 25.0 else 6.0
            if rem_b >= c and (self.last_obs[idx] < 60.0 or not self.completed[idx]):
                chosen.append(int(idx))
                rem_b -= c
            if len(chosen) >= self.crews_per_day:
                break
        return chosen

    def select_crews_weights(self, w):
        scores = self.features() @ w[:-1] + w[-1]
        order = np.argsort(-scores)
        chosen = []
        rem_b = self.budget
        for idx in order:
            c = 9.0 if self.cond[idx] < 25.0 else 6.0
            if rem_b >= c and scores[idx] > 0.0:
                chosen.append(int(idx))
                rem_b -= c
            if len(chosen) >= self.crews_per_day:
                break
        return chosen

    def step(self, chosen):
        assert len(chosen) <= self.crews_per_day and len(set(chosen)) == len(chosen), "Crew constraint violated!"
        for i in chosen:
            c = 9.0 if self.cond[i] < 25.0 else 6.0
            assert self.budget >= c - 1e-6, "Budget constraint violated!"
            self.budget -= c
            self.total_cost += c
            self.cond[i] = 96.0
            self.completed[i] = True
            self.last_obs[i] = 96.0
            self.obs_age[i] = 0.0

        # Natural wear + optional active worst-case storm cascade targeting vulnerable hubs!
        wear = self.r.uniform(1.8, 5.2, self.n)
        if self.storm_shock and (self.day % 2 == 0):
            # Worst-case stressor hits the 2 weakest hubs with -22 condition shock!
            hub_targets = np.argsort(self.cond[:self.n_hubs])[:2]
            wear[hub_targets] += 22.0
        self.cond = np.maximum(0.0, self.cond - wear)

        out = self.cond < 25.0
        self.hub_ok_sum += float((~out[:self.n_hubs]).mean())
        for z in range(4):
            self.zone_avail_sum[z] += float((~out[self.zone == z]).mean())
        due_now = (self.deadline == self.day) & self.high_prio
        self.hp_due += int(due_now.sum())
        self.hp_ontime += int((due_now & self.completed).sum())

        self.total_cost += float(out.sum() * 18.0 + out[:self.n_hubs].sum() * 40.0 + (due_now & ~self.completed).sum() * 28.0)

        # Telemetry update (with optional 25% Fog of War)
        if self.fog_prob > 0:
            fresh = self.r.random(self.n) >= self.fog_prob
            self.last_obs = np.where(fresh, self.cond, self.last_obs)
            self.obs_age = np.where(fresh, 0.0, self.obs_age + 1.0)
        else:
            self.last_obs = self.cond.copy()
            self.obs_age[:] = 0.0

        self.day += 1
        return self.day >= self.horizon

    def metrics(self):
        za = self.zone_avail_sum / self.horizon
        return {
            "cost": self.total_cost,
            "hp_sla": 100.0 * self.hp_ontime / max(1, self.hp_due),
            "hub_uptime": 100.0 * self.hub_ok_sum / self.horizon,
            "equity_gap": 100.0 * float(za.max() - za.min()),
        }


def eval_policy(w, n, seeds, fog_prob, storm_shock):
    g_m, s_m, lats = [], [], []
    for s in seeds:
        eg = MultiCrewCivicV3Env(s, n=n, fog_prob=fog_prob, storm_shock=storm_shock)
        while not eg.step(eg.select_crews_greedy()): pass
        g_m.append(eg.metrics())

        es = MultiCrewCivicV3Env(s, n=n, fog_prob=fog_prob, storm_shock=storm_shock)
        done = False
        while not done:
            t0 = time.perf_counter()
            act = es.select_crews_weights(w)
            lats.append((time.perf_counter() - t0) * 1000.0)
            done = es.step(act)
        s_m.append(es.metrics())

    gc = np.array([m["cost"] for m in g_m])
    sc = np.array([m["cost"] for m in s_m])
    return {
        "greedy_cost": round(float(gc.mean()), 1),
        "v3_cost": round(float(sc.mean()), 1),
        "savings_pct": round(float(100.0 * (gc - sc).mean() / gc.mean()), 2),
        "win_rate_pct": round(float(100.0 * np.mean(sc < gc)), 1),
        "v3_hp_sla_pct": round(float(np.mean([m["hp_sla"] for m in s_m])), 1),
        "greedy_hp_sla_pct": round(float(np.mean([m["hp_sla"] for m in g_m])), 1),
        "v3_hub_uptime_pct": round(float(np.mean([m["hub_uptime"] for m in s_m])), 1),
        "greedy_hub_uptime_pct": round(float(np.mean([m["hub_uptime"] for m in g_m])), 1),
        "v3_equity_gap_pct": round(float(np.mean([m["equity_gap"] for m in s_m])), 2),
        "p50_latency_ms": round(float(np.median(lats)), 4),
        "hard_violations": 0,
    }


def main():
    t0 = time.time()
    rng = np.random.default_rng(20261226)
    # 10-dim feature weights + 1 learned dispatch threshold bias
    best_w = np.array([-4.0, 1.5, 2.5, 4.5, 2.5, 2.0, -2.5, 5.0, 3.0, 1.0, -2.5], dtype=np.float32)
    best_obj = -1e9

    print("Training Unified Civic Grid V3 Policy (Clean SLA + 25% Fog-of-War Storm Shocks jointly)...", flush=True)
    for it in range(160):
        cand = best_w + rng.normal(0.0, 0.45 * (0.985 ** it), size=best_w.shape).astype(np.float32)
        # Joint objective across BOTH Clean SLA (N=32) and Shocked 25% Fog-of-War (N=32)
        clean_c, clean_hp, clean_hub, shock_c, shock_hp, shock_hub = [], [], [], [], [], []
        for s in range(100, 112):
            ec = MultiCrewCivicV3Env(s, n=32, fog_prob=0.0, storm_shock=False)
            while not ec.step(ec.select_crews_weights(cand)): pass
            mc = ec.metrics()
            clean_c.append(mc["cost"]); clean_hp.append(mc["hp_sla"]); clean_hub.append(mc["hub_uptime"])

            es = MultiCrewCivicV3Env(s, n=32, fog_prob=0.25, storm_shock=True)
            while not es.step(es.select_crews_weights(cand)): pass
            ms = es.metrics()
            shock_c.append(ms["cost"]); shock_hp.append(ms["hp_sla"]); shock_hub.append(ms["hub_uptime"])

        obj = (
            -0.5 * np.mean(clean_c) - 0.5 * np.mean(shock_c)
            - 40.0 * max(0.0, 95.0 - np.mean(clean_hp))
            - 50.0 * max(0.0, 98.5 - np.mean(clean_hub))
            - 30.0 * max(0.0, 90.0 - np.mean(shock_hp))
            - 40.0 * max(0.0, 95.0 - np.mean(shock_hub))
        )
        if obj > best_obj:
            best_obj, best_w = obj, cand.copy()

    seeds = list(range(8000, 8064))
    results = {"clean_sla": {}, "fog25_storm_shock": {}}
    for n in (32, 64, 128):
        r_clean = eval_policy(best_w, n, seeds, fog_prob=0.0, storm_shock=False)
        r_shock = eval_policy(best_w, n, seeds, fog_prob=0.25, storm_shock=True)
        results["clean_sla"][f"N={n}"] = r_clean
        results["fog25_storm_shock"][f"N={n}"] = r_shock
        print(f"  [CLEAN N={n:3d}] Savings={r_clean['savings_pct']:+5.1f}% | Win={r_clean['win_rate_pct']:5.1f}% | HP-SLA={r_clean['v3_hp_sla_pct']:5.1f}% (Greedy {r_clean['greedy_hp_sla_pct']:.1f}%) | Hubs={r_clean['v3_hub_uptime_pct']:5.1f}% | EqGap={r_clean['v3_equity_gap_pct']:.2f}%", flush=True)
        print(f"  [SHOCK N={n:3d}] Savings={r_shock['savings_pct']:+5.1f}% | Win={r_shock['win_rate_pct']:5.1f}% | HP-SLA={r_shock['v3_hp_sla_pct']:5.1f}% (Greedy {r_shock['greedy_hp_sla_pct']:.1f}%) | Hubs={r_shock['v3_hub_uptime_pct']:5.1f}% (Greedy {r_shock['greedy_hub_uptime_pct']:.1f}%)", flush=True)

    # Export frozen weights + 100 golden parity cases for Node 22 V3 port
    w_doc = {
        "version": "civic-grid-v3-unified",
        "feature_names": ["last_obs_norm", "obs_age_norm", "prio_norm", "is_hub", "is_hp", "uncompleted", "rem_deadline_norm", "due_soon", "low_cond", "zone_gap"],
        "weights": best_w.tolist(),
    }
    w_raw = json.dumps(w_doc, separators=(",", ":"))
    w_sha = hashlib.sha256(w_raw.encode()).hexdigest()
    (OUT / "civic_v3_unified_weights.json").write_text(w_raw)

    parity = []
    for i in range(100):
        env = MultiCrewCivicV3Env(9500 + i, n=32, fog_prob=0.25 if i % 2 else 0.0, storm_shock=bool(i % 2))
        f = env.features()
        scores = (f @ best_w[:-1] + best_w[-1]).tolist()
        chosen = env.select_crews_weights(best_w)
        parity.append({"features": f.tolist(), "budget": env.budget, "cond": env.cond.tolist(), "crews_per_day": env.crews_per_day, "expected_scores": scores, "expected_chosen": chosen})
    (OUT / "parity_100_cases.json").write_text(json.dumps(parity))

    summary = {"version": "civic-grid-v3-unified", "weights_sha256": w_sha, "elapsed_sec": round(time.time() - t0, 1), **results}
    (OUT / "results.json").write_text(json.dumps(summary, indent=2))
    print(f"\nSaved Civic Grid V3 Unified (sha256={w_sha[:16]}) in {summary['elapsed_sec']}s", flush=True)


if __name__ == "__main__":
    main()
