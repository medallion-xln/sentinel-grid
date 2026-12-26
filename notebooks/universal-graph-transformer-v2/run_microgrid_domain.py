#!/usr/bin/env python3
"""
Experiment 3 — 4th Commercial Domain: Microgrid Battery, Solar & EV Feeder Dispatch
30-day (120 six-hour intervals) simulated microgrid with:
  - 8 Battery/Solar/EV feeders connected to 2 Substation Transformers (cascading overload penalties!)
  - Time-of-Use (TOU) tariffs ($0.08 off-peak, $0.18 mid-peak, $0.42 peak)
  - Battery SoC limits [0.10, 0.95], 92% round-trip efficiency, cycling degradation cost
  - Stochastic solar dips & EV charging surges

Benchmarks 4 policies on 64 fresh blind 30-day microgrid campaigns (seeds 85001..85064):
  1. reactive_rule (discharge only on transformer overload)
  2. tou_threshold_rule (charge off-peak, discharge peak)
  3. highs_milp_microgrid (rolling 8-interval / 48-hour commercial HiGHS MILP)
  4. microgrid_universal_gt (SAME UniversalGraphTransformer architecture, fine-tuned from procedural backbone!)
"""
import hashlib, json, time
from pathlib import Path
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
from scipy.optimize import LinearConstraint, Bounds, milp

V1_DIR = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/universal-graph-transformer-v1")
OUT = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/universal-graph-transformer-v2")
OUT.mkdir(parents=True, exist_ok=True)

src = (V1_DIR / "run_procedural_pretrain.py").read_text()
lib_src = src.split("# =============================================================================\n# PRETRAIN ON 120 PROCEDURAL WORLDS")[0]
ns = {}
exec(compile(lib_src, "proc_lib.py", "exec"), ns)
DEVICE = ns["DEVICE"]
INV_NODE_DIM, INV_EDGE_DIM = ns["INV_NODE_DIM"], ns["INV_EDGE_DIM"]
InvariantUniversalGT = ns["InvariantUniversalGT"]

N_FEEDERS = 8
N_TRANS = 2
STEPS = 120  # 30 days x 4 six-hour blocks (0: night/off-peak, 1: morning/mid, 2: afternoon/peak, 3: evening/peak)
TOU_RATES = np.array([0.08, 0.18, 0.42, 0.36])  # $/kWh
SOC_MIN, SOC_MAX = 0.10, 0.95
BAT_CAP = 100.0   # kWh per feeder battery
P_STEP = 25.0     # kWh charge/discharge step per 6h block
EFF = 0.92
DEG_COST = 0.03   # $/kWh cycled
OVERLOAD_PEN = 1.60  # $/kWh above substation transformer limit

def build_microgrid(seed, shifted=False):
    r = np.random.default_rng(seed)
    base_load = r.uniform(18.0, 36.0, (STEPS, N_FEEDERS))
    # Diurnal load curve
    block = np.arange(STEPS) % 4
    mult = np.array([0.65, 0.95, 1.30, 1.20])[block][:, None]
    load = base_load * mult
    solar = np.zeros((STEPS, N_FEEDERS))
    solar[block == 1] = r.uniform(8.0, 18.0, (int((block == 1).sum()), N_FEEDERS))
    solar[block == 2] = r.uniform(12.0, 26.0, (int((block == 2).sum()), N_FEEDERS))
    # EV evening surges
    for _ in range(6):
        t0 = int(r.integers(8, STEPS - 8))
        load[t0:t0 + 2, r.choice(N_FEEDERS, 3, replace=False)] += r.uniform(18.0, 32.0)
    if shifted:
        solar *= 0.72  # cloudy week / solar drought
        load[40:72] *= 1.25  # heatwave AC + EV surge
    trans_map = np.arange(N_FEEDERS) // (N_FEEDERS // N_TRANS)  # 4 feeders per transformer
    trans_limit = np.full(N_TRANS, 105.0)
    init_soc = r.uniform(0.35, 0.70, N_FEEDERS)
    return dict(seed=seed, shifted=shifted, load=load, solar=solar, trans_map=trans_map,
                trans_limit=trans_limit, init_soc=init_soc)

class MicrogridEnv:
    """Action space: 0=HOLD ALL, 1..N=CHARGE feeder i, N+1..2N=DISCHARGE feeder i (plus bulk actions via single-feeder dispatch per slot)."""
    def __init__(self, cfg):
        self.c = cfg; self.t = 0; self.soc = cfg["init_soc"].copy()
        self.cost = 0.0; self.overloads = 0; self.overload_kwh = 0.0; self.violations = 0; self.done = False
        self.sub_slot = 0  # 2 dispatch decisions per 6h block so 2 feeders can act per block

    def legal(self):
        m = np.zeros(1 + 2 * N_FEEDERS, bool); m[0] = True
        if self.done: return m
        m[1:N_FEEDERS + 1] = (self.soc + P_STEP / BAT_CAP) <= SOC_MAX + 1e-6
        m[N_FEEDERS + 1:] = (self.soc - P_STEP / BAT_CAP) >= SOC_MIN - 1e-6
        return m

    def observe(self):
        if self.done: return None
        t = self.t; blk = t % 4
        net_load = np.maximum(0.0, self.c["load"][t] - self.c["solar"][t])
        fut_tou = np.array([TOU_RATES[(t + k) % 4] for k in range(4)])
        return dict(t=t, block=blk, steps_left=STEPS - t, soc=self.soc.copy(), net_load=net_load,
                    tou=TOU_RATES[blk], fut_tou=fut_tou, trans_map=self.c["trans_map"].copy(),
                    trans_limit=self.c["trans_limit"].copy(), legal=self.legal())

    def step(self, a):
        if not self.legal()[a]:
            self.violations += 1; raise ValueError(f"Illegal microgrid action {a}")
        if not hasattr(self, "_delta"): self._delta = np.zeros(N_FEEDERS)
        if a > 0:
            i = (a - 1) % N_FEEDERS
            if a <= N_FEEDERS:
                self.soc[i] += P_STEP / BAT_CAP; self._delta[i] += P_STEP / EFF
                self.cost += P_STEP * DEG_COST
            else:
                self.soc[i] -= P_STEP / BAT_CAP; self._delta[i] -= P_STEP * EFF
                self.cost += P_STEP * DEG_COST
        assert (self.soc >= SOC_MIN - 1e-5).all() and (self.soc <= SOC_MAX + 1e-5).all()
        self.sub_slot += 1
        if self.sub_slot == 2:
            t = self.t; blk = t % 4
            grid_draw = np.maximum(0.0, self.c["load"][t] - self.c["solar"][t] + self._delta)
            self.cost += float(grid_draw.sum() * TOU_RATES[blk])
            for tr in range(N_TRANS):
                tr_load = float(grid_draw[self.c["trans_map"] == tr].sum())
                if tr_load > self.c["trans_limit"][tr]:
                    ov = tr_load - self.c["trans_limit"][tr]
                    self.overloads += 1; self.overload_kwh += ov
                    self.cost += ov * OVERLOAD_PEN
            self._delta = np.zeros(N_FEEDERS); self.sub_slot = 0; self.t += 1
            if self.t == STEPS: self.done = True
        return self.observe(), self.done

    def result(self):
        return dict(cost=float(self.cost), overloads=self.overloads, overload_kwh=float(self.overload_kwh), violations=self.violations)

def reactive_rule(obs):
    legal = obs["legal"]
    tr_loads = [obs["net_load"][obs["trans_map"] == tr].sum() for tr in range(N_TRANS)]
    best_a, best_s = 0, 0.0
    for i in range(N_FEEDERS):
        tr = obs["trans_map"][i]
        if tr_loads[tr] > obs["trans_limit"][tr] and legal[N_FEEDERS + 1 + i]:
            s = tr_loads[tr] - obs["trans_limit"][tr] + obs["soc"][i]
            if s > best_s: best_s = s; best_a = N_FEEDERS + 1 + i
    return best_a

def tou_threshold_rule(obs):
    legal = obs["legal"]
    tr_loads = [obs["net_load"][obs["trans_map"] == tr].sum() for tr in range(N_TRANS)]
    if obs["tou"] <= 0.18:
        # Charge lowest-SoC feeder if transformer has headroom
        cands = [i for i in range(N_FEEDERS) if legal[1 + i] and tr_loads[obs["trans_map"][i]] + P_STEP / EFF <= obs["trans_limit"][obs["trans_map"][i]]]
        if cands: return 1 + min(cands, key=lambda i: obs["soc"][i])
    else:
        # Discharge highest-SoC feeder on peak / overloaded transformer
        cands = [i for i in range(N_FEEDERS) if legal[N_FEEDERS + 1 + i]]
        if cands:
            return N_FEEDERS + 1 + max(cands, key=lambda i: (tr_loads[obs["trans_map"][i]] - obs["trans_limit"][obs["trans_map"][i]]) * 0.2 + obs["soc"][i])
    return 0

def highs_milp_microgrid(obs):
    """Rolling 4-interval (24h) HiGHS MILP over TOU tariffs, battery SoC, and transformer overload limits."""
    H_L = min(4, obs["steps_left"])
    # Vars per step k: ch[k,i], dis[k,i] in {0,1} (charge/discharge 1 step), ov[k,tr] >= 0
    n_c = H_L * N_FEEDERS; n_d = H_L * N_FEEDERS; n_ov = H_L * N_TRANS; n_v = n_c + n_d + n_ov
    c = np.zeros(n_v)
    for k in range(H_L):
        rate = obs["fut_tou"][k]
        for i in range(N_FEEDERS):
            c[k * N_FEEDERS + i] = P_STEP * (rate / EFF + DEG_COST)
            c[n_c + k * N_FEEDERS + i] = P_STEP * (-rate * EFF + DEG_COST)
        for tr in range(N_TRANS):
            c[n_c + n_d + k * N_TRANS + tr] = OVERLOAD_PEN

    lb = np.zeros(n_v); ub = np.ones(n_v)
    ub[n_c + n_d:] = 500.0
    for i in range(N_FEEDERS):
        if not obs["legal"][1 + i]: ub[i] = 0.0
        if not obs["legal"][N_FEEDERS + 1 + i]: ub[n_c + i] = 0.0

    rows_A, rows_ub = [], []
    # Max 1 action at current sub-slot (k=0), max 2 actions on future blocks
    for k in range(H_L):
        row = np.zeros(n_v)
        row[k * N_FEEDERS:(k + 1) * N_FEEDERS] = 1.0
        row[n_c + k * N_FEEDERS:n_c + (k + 1) * N_FEEDERS] = 1.0
        rows_A.append(row); rows_ub.append(1.0 if k == 0 else 2.0)
    # SoC bounds at each k
    for k in range(H_L):
        for i in range(N_FEEDERS):
            # soc[i] + sum_{m<=k} (ch - dis)*0.25 <= SOC_MAX
            r1 = np.zeros(n_v); r2 = np.zeros(n_v)
            for m in range(k + 1):
                r1[m * N_FEEDERS + i] = P_STEP / BAT_CAP; r1[n_c + m * N_FEEDERS + i] = -P_STEP / BAT_CAP
                r2[m * N_FEEDERS + i] = -P_STEP / BAT_CAP; r2[n_c + m * N_FEEDERS + i] = P_STEP / BAT_CAP
            rows_A.append(r1); rows_ub.append(SOC_MAX - obs["soc"][i])
            rows_A.append(r2); rows_ub.append(obs["soc"][i] - SOC_MIN)
    # Transformer overload: net_load + sum(ch/EFF - dis*EFF) - ov <= limit
    for k in range(H_L):
        for tr in range(N_TRANS):
            row = np.zeros(n_v)
            for i in range(N_FEEDERS):
                if obs["trans_map"][i] == tr:
                    row[k * N_FEEDERS + i] = P_STEP / EFF
                    row[n_c + k * N_FEEDERS + i] = -P_STEP * EFF
            row[n_c + n_d + k * N_TRANS + tr] = -1.0
            base_tr = float(obs["net_load"][obs["trans_map"] == tr].sum())
            rows_A.append(row); rows_ub.append(float(obs["trans_limit"][tr]) - base_tr)

    res = milp(c=c, integrality=np.concatenate([np.ones(n_c + n_d, int), np.zeros(n_ov, int)]),
               bounds=Bounds(lb, ub), constraints=LinearConstraint(np.array(rows_A), -np.inf, np.array(rows_ub)))
    if res.success and res.x is not None:
        for i in range(N_FEEDERS):
            if res.x[i] > 0.5 and obs["legal"][1 + i]: return 1 + i
            if res.x[n_c + i] > 0.5 and obs["legal"][N_FEEDERS + 1 + i]: return N_FEEDERS + 1 + i
    return 0

def microgrid_to_invariant(obs):
    acts = np.flatnonzero(obs["legal"]).tolist()
    E = N_FEEDERS + N_TRANS; K = len(acts); M = E + K
    nf = np.zeros((M, INV_NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, INV_EDGE_DIM), dtype=np.float32)
    am = np.zeros(M, dtype=bool)
    tr_loads = np.array([obs["net_load"][obs["trans_map"] == tr].sum() for tr in range(N_TRANS)])
    fut_max_tou = float(obs["fut_tou"][1:].max())
    for i in range(N_FEEDERS):
        tr = obs["trans_map"][i]
        ov_risk = float(max(0.0, tr_loads[tr] - obs["trans_limit"][tr]) / 40.0)
        nf[i] = [1.0, 0.0, obs["soc"][i], ov_risk, obs["tou"], 0.0, obs["net_load"][i] / 50.0, float(obs["tou"] / 0.42)]
        ef[i, N_FEEDERS + tr, 0] = 1.0; ef[N_FEEDERS + tr, i, 3] = 1.0
    for tr in range(N_TRANS):
        ov_r = float(max(0.0, tr_loads[tr] - obs["trans_limit"][tr]) / 40.0)
        nf[N_FEEDERS + tr] = [1.0, 0.0, max(0.0, 1.0 - tr_loads[tr] / obs["trans_limit"][tr]), ov_r, obs["tou"], 0.0, tr_loads[tr] / 120.0, min(1.0, ov_r)]
    for k, a in enumerate(acts):
        idx = E + k; am[idx] = True
        if a == 0:
            nf[idx] = [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        else:
            i = (a - 1) % N_FEEDERS; is_ch = a <= N_FEEDERS; tr = obs["trans_map"][i]
            if is_ch:
                # Charging now pays current TOU + deg, gains future peak arbitrage minus any overload
                ov_add = max(0.0, tr_loads[tr] + P_STEP / EFF - obs["trans_limit"][tr]) - max(0.0, tr_loads[tr] - obs["trans_limit"][tr])
                imm = (P_STEP * (fut_max_tou * EFF - obs["tou"] / EFF - 2 * DEG_COST) - ov_add * OVERLOAD_PEN) / 10.0
                c = obs["tou"]
            else:
                ov_sav = max(0.0, tr_loads[tr] - obs["trans_limit"][tr]) - max(0.0, tr_loads[tr] - P_STEP * EFF - obs["trans_limit"][tr])
                imm = (P_STEP * (obs["tou"] * EFF - 0.08 / EFF - DEG_COST) + ov_sav * OVERLOAD_PEN) / 10.0
                c = 0.05
            nf[idx] = [0.0, 1.0, obs["soc"][i], float(max(0.0, tr_loads[tr] - obs["trans_limit"][tr]) / 40.0),
                       c, float(np.clip(imm, -2.0, 2.0)), 1.0 if is_ch else -1.0, float(obs["tou"] / 0.42)]
            ef[idx, i, 1] = ef[i, idx, 1] = 1.0
    return nf, ef, am, acts

# Fine-tune Procedural Backbone on 12 Dev Microgrid Campaigns (seeds 81001..81012, MILP teacher!)
print("=== Experiment 3: Training Microgrid Universal GT from Procedural Backbone (12 Dev Campaigns) ===", flush=True)
t_d0 = time.perf_counter()
dev_samples = []
for j, s in enumerate(range(81001, 81013)):
    env = MicrogridEnv(build_microgrid(s, shifted=(j % 2 == 1)))
    while not env.done:
        obs = env.observe()
        nf, ef, am, acts = microgrid_to_invariant(obs)
        ba = highs_milp_microgrid(obs)
        if len(acts) > 1:
            dev_samples.append((nf, ef, am, int(np.flatnonzero(am)[acts.index(ba)])))
        env.step(ba)
print(f"Collected {len(dev_samples)} microgrid dev steps in {time.perf_counter()-t_d0:.1f}s", flush=True)

def collate(items):
    max_m = max(it[0].shape[0] for it in items); B = len(items)
    nf = torch.zeros((B, max_m, INV_NODE_DIM)); ef = torch.zeros((B, max_m, max_m, INV_EDGE_DIM))
    pm = torch.zeros((B, max_m), dtype=torch.bool); am = torch.zeros((B, max_m), dtype=torch.bool)
    tgt = torch.zeros(B, dtype=torch.long)
    for b, (n_i, e_i, a_i, y_i) in enumerate(items):
        m = n_i.shape[0]
        nf[b, :m] = torch.from_numpy(n_i); ef[b, :m, :m] = torch.from_numpy(e_i)
        pm[b, :m] = True; am[b, :m] = torch.from_numpy(a_i); tgt[b] = y_i
    return nf.to(DEVICE), ef.to(DEVICE), pm.to(DEVICE), am.to(DEVICE), tgt.to(DEVICE)

ckpt_proc = torch.load(V1_DIR / "procedural_universal_gt_v1.pt", map_location=DEVICE, weights_only=True)
torch.manual_seed(2026)
mg_model = InvariantUniversalGT().to(DEVICE)
mg_model.load_state_dict(ckpt_proc["state_dict"])
opt = torch.optim.AdamW(mg_model.parameters(), lr=1.2e-3, weight_decay=2e-4)
rng = np.random.default_rng(2026)
t_tr0 = time.perf_counter()
for ep in range(25):
    mg_model.train()
    order = rng.permutation(len(dev_samples))
    for k in range(0, len(order), 48):
        nf, ef, pm, am, tgt = collate([dev_samples[int(i)] for i in order[k:k + 48]])
        loss = F.cross_entropy(mg_model(nf, ef, pm, am), tgt)
        opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(mg_model.parameters(), 1.0); opt.step()
mg_model.eval()
train_s = time.perf_counter() - t_tr0
torch.save({"state_dict": mg_model.state_dict()}, OUT / "microgrid_universal_gt_v1.pt")

@torch.no_grad()
def mg_gt_policy(obs):
    nf, ef, am, acts = microgrid_to_invariant(obs)
    t_nf = torch.from_numpy(nf).unsqueeze(0).to(DEVICE)
    t_ef = torch.from_numpy(ef).unsqueeze(0).to(DEVICE)
    t_pm = torch.ones((1, nf.shape[0]), dtype=torch.bool, device=DEVICE)
    t_am = torch.from_numpy(am).unsqueeze(0).to(DEVICE)
    best = int(torch.argmax(mg_model(t_nf, t_ef, t_pm, t_am)[0]).item())
    return acts[np.flatnonzero(am).tolist().index(best)]

# Evaluate all 4 policies on 64 fresh blind 30-day Microgrid campaigns (85001..85064)
print("\n=== EVALUATING 4TH DOMAIN: MICROGRID (64 Fresh 30-Day Blind Campaigns, 85001..85064) ===", flush=True)
policies = {
    "reactive_rule": reactive_rule,
    "tou_threshold_rule": tou_threshold_rule,
    "highs_milp_microgrid": highs_milp_microgrid,
    "microgrid_universal_gt": mg_gt_policy,
}
rows = []
for name, pol in policies.items():
    t0 = time.perf_counter()
    for j, s in enumerate(range(85001, 85065)):
        env = MicrogridEnv(build_microgrid(s, shifted=(j % 2 == 1)))
        e2e = []
        while not env.done:
            te0 = time.perf_counter_ns(); obs = env.observe(); a = pol(obs); env.step(a)
            e2e.append((time.perf_counter_ns() - te0) / 1000.0)
        r = env.result(); r.update(policy=name, seed=s, e2e_us_p50=float(np.median(e2e)), e2e_us_p95=float(np.percentile(e2e, 95)))
        rows.append(r)
    print(f"  [{name}] 64 campaigns in {time.perf_counter()-t0:.1f}s", flush=True)

df = pd.DataFrame(rows)
assert df["violations"].sum() == 0
summary = df.groupby("policy")[["cost", "overloads", "overload_kwh", "e2e_us_p50", "e2e_us_p95"]].mean().loc[list(policies.keys())]
print("\n=== MICROGRID BLIND-64 SUMMARY ===")
print(summary.round(2).to_string())

piv = df.pivot(index="seed", columns="policy", values="cost")
def boot_ci(d):
    r = np.random.default_rng(2026); a = np.asarray(d)
    b = a[r.integers(0, len(a), (2000, len(a)))].mean(1)
    return float(a.mean()), float(np.quantile(b, 0.025)), float(np.quantile(b, 0.975)), 100.0 * float((a > 1e-9).mean())

comps = {}
for cmp_name in ["reactive_rule", "tou_threshold_rule", "highs_milp_microgrid"]:
    m, lo, hi, w = boot_ci(piv[cmp_name] - piv["microgrid_universal_gt"])
    comps[cmp_name] = {"savings": m, "ci_lo": lo, "ci_hi": hi, "pct_savings": m / float(piv[cmp_name].mean()) * 100.0, "win_pct": w}
    print(f"  Universal GT vs {cmp_name:22s}: {m:+.2f} [{lo:+.2f}, {hi:+.2f}] ({m/float(piv[cmp_name].mean())*100:+.2f}%, {w:.1f}% wins)", flush=True)

milp_p50 = float(summary.loc["highs_milp_microgrid", "e2e_us_p50"])
gt_p50 = float(summary.loc["microgrid_universal_gt", "e2e_us_p50"])
print(f"  E2E Speedup vs HiGHS MILP: {milp_p50/gt_p50:.1f}x p50 ({gt_p50:.0f} us vs {milp_p50:.0f} us)")
summary.to_csv(OUT / "exp3_microgrid_summary.csv")
(OUT / "exp3_microgrid_results.json").write_text(json.dumps({"train_s": train_s, "comparisons": comps, "speedup_p50": milp_p50 / gt_p50}, indent=2))
