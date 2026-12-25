#!/usr/bin/env python3
"""
Sentinel Grid — Leave-One-Domain-Out (LODO) Zero-Shot Transfer Test
Tests whether ONE Universal Graph Transformer learns genuinely transferable
decision intelligence on a domain COMPLETELY OMITTED from training:
  - LODO-1: Train on (Inventory + Civic) ONLY -> Evaluate ZERO-SHOT on Forge World (128 graphs)
  - LODO-2: Train on (Forge + Civic)     ONLY -> Evaluate ZERO-SHOT on Retail Inventory (B1-B6, 768 eps)
  - LODO-3: Train on (Forge + Inventory) ONLY -> Evaluate ZERO-SHOT on Civic Grid Scaled-32 (64 campaigns)

Includes an Untrained Random-Init Control AND Random-Legal Control so any zero-shot gain
is strictly separated from feature engineering / imm_skip!
"""
import importlib.util, json, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

OUT = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/universal-graph-transformer-v1")
# Reuse the exact environments, graph encoders, and UniversalGraphTransformer from run_universal_gt.py
# without executing its top-level script: load definitions cleanly by reading up to the data-collection banner.
src = (OUT / "run_universal_gt.py").read_text()
lib_src = src.split("# =============================================================================\n# COLLECT BALANCED MULTI-DOMAIN DEVELOPMENT DATASET")[0]
ns = {}
exec(compile(lib_src, "universal_gt_lib.py", "exec"), ns)

DEVICE = ns["DEVICE"]
NODE_DIM = ns["NODE_DIM"]
EDGE_DIM = ns["EDGE_DIM"]
UniversalGraphTransformer = ns["UniversalGraphTransformer"]
ForgeWorld = ns["ForgeWorld"]
inv_dev_profile = ns["inv_dev_profile"]
inv_exact_dp = ns["inv_exact_dp"]
inv_blind_profiles = ns["inv_blind_profiles"]
inv_lookahead = ns["inv_lookahead"]
inv_to_universal_graph = ns["inv_to_universal_graph"]
INV_H, INV_INIT, INV_MAX_STOCK = ns["INV_H"], ns["INV_INIT"], ns["INV_MAX_STOCK"]
INV_ACTIONS, INV_DEMANDS, INV_OC, INV_HC, INV_LC = ns["INV_ACTIONS"], ns["INV_DEMANDS"], ns["INV_OC"], ns["INV_HC"], ns["INV_LC"]
civic_build_scenario = ns["civic_build_scenario"]
CivicEnv = ns["CivicEnv"]
civic_supervisor = ns["civic_supervisor"]
civic_to_universal_graph = ns["civic_to_universal_graph"]
v2_teacher_sel = ns["v2_teacher_sel"]

def collate_batch(items):
    max_m = max(it[0].shape[0] for it in items)
    B = len(items)
    nf = torch.zeros((B, max_m, NODE_DIM), dtype=torch.float32)
    ef = torch.zeros((B, max_m, max_m, EDGE_DIM), dtype=torch.float32)
    pm = torch.zeros((B, max_m), dtype=torch.bool)
    am = torch.zeros((B, max_m), dtype=torch.bool)
    tgt = torch.zeros(B, dtype=torch.long)
    for b, (n_i, e_i, a_i, y_i) in enumerate(items):
        m = n_i.shape[0]
        nf[b, :m] = torch.from_numpy(n_i)
        ef[b, :m, :m] = torch.from_numpy(e_i)
        pm[b, :m] = True; am[b, :m] = torch.from_numpy(a_i); tgt[b] = y_i
    return nf.to(DEVICE), ef.to(DEVICE), pm.to(DEVICE), am.to(DEVICE), tgt.to(DEVICE)

print("=== Collecting Dev Pools for LODO (Dev Seeds Only) ===", flush=True)
pools = {"forge": [], "inventory": [], "civic": []}
for s in range(10001, 10641):
    fw = ForgeWorld(s)
    for _ in range(fw.horizon):
        nf, ef, am, acts = fw.to_universal_graph()
        _, vals = fw.exact_action_values()
        best_a = max(acts, key=lambda a: vals[a])
        pools["forge"].append((nf, ef, am, int(np.flatnonzero(am)[acts.index(best_a)])))
        fw.step(best_a)

inv_rng = np.random.default_rng(712104)
for k in range(48):
    prof = inv_dev_profile(inv_rng, f"dev_{k}")
    pol_dp, _ = inv_exact_dp(prof)
    for _ in range(2):
        st = np.array(INV_INIT)
        for t in range(INV_H):
            nf, ef, am, acts = inv_to_universal_graph(prof, t, st)
            s_idx = int(st[0]) * (INV_MAX_STOCK + 1) + int(st[1])
            best_a = int(pol_dp[t, s_idx])
            pools["inventory"].append((nf, ef, am, int(np.flatnonzero(am)[acts.index(best_a)])))
            d = int(inv_rng.choice(len(INV_DEMANDS), p=prof["probs"][t]))
            st = np.maximum(st + INV_ACTIONS[best_a] - INV_DEMANDS[d], 0)

for j, s in enumerate(range(61001, 61025)):
    env = CivicEnv(civic_build_scenario(s, shifted=(j % 2 == 1)))
    while not env.done:
        obs = env.observe()
        nf, ef, am, acts = civic_to_universal_graph(obs)
        best_a = v2_teacher_sel(obs)
        if len(acts) > 1:
            pools["civic"].append((nf, ef, am, int(np.flatnonzero(am)[acts.index(best_a)])))
        env.step(best_a)

print({k: len(v) for k, v in pools.items()}, flush=True)

def train_on_domains(train_doms, seed=2026):
    torch.manual_seed(seed)
    mdl = UniversalGraphTransformer(NODE_DIM, EDGE_DIM, d_model=96, n_heads=4, n_layers=3).to(DEVICE)
    opt = torch.optim.AdamW(mdl.parameters(), lr=1.5e-3, weight_decay=1e-4)
    epochs, steps = 35, 60
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs * steps)
    rng = np.random.default_rng(seed)
    t0 = time.perf_counter()
    for _ in range(epochs):
        mdl.train()
        for _ in range(steps):
            batch = []
            for dom in train_doms:
                p = pools[dom]
                batch.extend(p[int(i)] for i in rng.integers(0, len(p), size=24))
            nf, ef, pm, am, tgt = collate_batch(batch)
            loss = F.cross_entropy(mdl(nf, ef, pm, am), tgt)
            opt.zero_grad(); loss.backward()
            nn.utils.clip_grad_norm_(mdl.parameters(), 1.0)
            opt.step(); sched.step()
    mdl.eval()
    print(f"  Trained LODO on {train_doms} in {time.perf_counter()-t0:.1f}s | learned imm_skip={float(mdl.imm_skip.item()):.3f}", flush=True)
    return mdl

@torch.no_grad()
def predict(mdl, nf, ef, am, acts):
    t_nf = torch.from_numpy(nf).unsqueeze(0).to(DEVICE)
    t_ef = torch.from_numpy(ef).unsqueeze(0).to(DEVICE)
    t_pm = torch.ones((1, nf.shape[0]), dtype=torch.bool, device=DEVICE)
    t_am = torch.from_numpy(am).unsqueeze(0).to(DEVICE)
    best_node = int(torch.argmax(mdl(t_nf, t_ef, t_pm, t_am)[0]).item())
    return acts[np.flatnonzero(am).tolist().index(best_node)]

def eval_forge(mdl, mode="model"):
    rng = np.random.default_rng(99)
    vals = []
    for s in range(20001, 20129):
        fw = ForgeWorld(s)
        for _ in range(fw.horizon):
            nf, ef, am, acts = fw.to_universal_graph()
            if mode == "random": a = int(rng.choice(acts))
            elif mode == "imm_only":
                imm = nf[am, 12]; a = acts[int(np.argmax(imm))]
            else: a = predict(mdl, nf, ef, am, acts)
            fw.step(a)
        vals.append(fw.net_return())
    return float(np.mean(vals))

def eval_inventory(mdl, mode="model"):
    blind_inv = inv_blind_profiles()
    rng_act = np.random.default_rng(99)
    costs = []
    for idx_p, prof in enumerate(blind_inv):
        rng = np.random.default_rng(np.random.SeedSequence([20261226, idx_p, 834]))
        draws = np.stack([rng.choice(len(INV_DEMANDS), size=64, p=prof["probs"][t]) for t in range(INV_H)], axis=1)
        for ep in range(64):
            st = np.array(INV_INIT); cost = 0.0
            for t, d in enumerate(draws[ep]):
                nf, ef, am, acts = inv_to_universal_graph(prof, t, st)
                if mode == "random": a = int(rng_act.choice(acts))
                elif mode == "imm_only": a = acts[int(np.argmax(nf[am, 12]))]
                else: a = predict(mdl, nf, ef, am, acts)
                post = st + INV_ACTIONS[a]; dem = INV_DEMANDS[d]
                ns = np.maximum(post - dem, 0); sh = np.maximum(dem - post, 0)
                cost += float(INV_ACTIONS[a] @ INV_OC + ns @ INV_HC + sh @ INV_LC)
                st = ns
            costs.append(cost)
    return float(np.mean(costs))

def eval_civic(mdl, mode="model"):
    rng_act = np.random.default_rng(99)
    costs, his = [], []
    for j, s in enumerate(range(71001, 71065)):
        env = CivicEnv(civic_build_scenario(s, shifted=(j % 2 == 1)))
        while not env.done:
            obs = env.observe()
            nf, ef, am, acts = civic_to_universal_graph(obs)
            if mode == "random": a = int(rng_act.choice(acts))
            elif mode == "reactive":
                n = len(obs["last_report"]); sc = np.full(1 + 2 * n, -1.0); sc[0] = 0.0
                sc[n + 1:] = obs["outage"] * (obs["priority"] + 1.0) - 0.1
                a = int(np.argmax(np.where(obs["legal"], sc, -np.inf)))
            elif mode == "imm_only": a = acts[int(np.argmax(nf[am, 12]))]
            else: a = predict(mdl, nf, ef, am, acts)
            env.step(a)
        r = env.result(); costs.append(r["cost"]); his.append(r["ontime_high"])
    return float(np.mean(costs)), float(100.0 * np.mean(his))

# Untrained random-init control (same architecture, zero training)
torch.manual_seed(777)
untrained = UniversalGraphTransformer(NODE_DIM, EDGE_DIM, d_model=96, n_heads=4, n_layers=3).to(DEVICE).eval()

report = {}

print("\n=== LODO-1: Trained on (Inventory + Civic) ONLY -> ZERO-SHOT on FORGE WORLD ===", flush=True)
m_no_forge = train_on_domains(["inventory", "civic"], seed=101)
f_rand = eval_forge(None, "random")
f_untr = eval_forge(untrained, "model")
f_lodo = eval_forge(m_no_forge, "model")
f_imm  = eval_forge(None, "imm_only")
print(f"  Random: {f_rand:.3f} | Untrained Init: {f_untr:.3f} | LODO Zero-Shot: {f_lodo:.3f} | 1-Step Greedy: {f_imm:.3f} | Joint v3: 1.888", flush=True)
report["zero_shot_forge"] = {"random": f_rand, "untrained_init": f_untr, "lodo_zero_shot": f_lodo, "greedy_1step": f_imm, "joint_v3": 1.888}

print("\n=== LODO-2: Trained on (Forge + Civic) ONLY -> ZERO-SHOT on RETAIL INVENTORY ===", flush=True)
m_no_inv = train_on_domains(["forge", "civic"], seed=202)
i_rand = eval_inventory(None, "random")
i_untr = eval_inventory(untrained, "model")
i_lodo = eval_inventory(m_no_inv, "model")
i_imm  = eval_inventory(None, "imm_only")
print(f"  Random: {i_rand:.2f} | Untrained Init: {i_untr:.2f} | LODO Zero-Shot: {i_lodo:.2f} | Greedy-1d: {i_imm:.2f} | Joint v3: 87.11", flush=True)
report["zero_shot_inventory"] = {"random": i_rand, "untrained_init": i_untr, "lodo_zero_shot": i_lodo, "greedy_1d": i_imm, "joint_v3": 87.11}

print("\n=== LODO-3: Trained on (Forge + Inventory) ONLY -> ZERO-SHOT on CIVIC GRID SCALED-32 ===", flush=True)
m_no_civ = train_on_domains(["forge", "inventory"], seed=303)
c_rand, _ = eval_civic(None, "random")
c_reac, _ = eval_civic(None, "reactive")
c_untr, u_hi = eval_civic(untrained, "model")
c_lodo, l_hi = eval_civic(m_no_civ, "model")
c_imm,  i_hi = eval_civic(None, "imm_only")
print(f"  Random: {c_rand:.1f} | Reactive: {c_reac:.1f} | Untrained Init: {c_untr:.1f} ({u_hi:.1f}% hi) | LODO Zero-Shot: {c_lodo:.1f} ({l_hi:.1f}% hi) | Imm-Only: {c_imm:.1f} | Supervisor: 7636.3 | Joint v3: 6306.6", flush=True)
report["zero_shot_civic"] = {
    "random": c_rand, "reactive": c_reac, "untrained_init": c_untr, "lodo_zero_shot": c_lodo,
    "lodo_high_prio_ontime_pct": l_hi, "imm_only": c_imm, "supervisor": 7636.3, "joint_v3": 6306.6
}

(OUT / "lodo_zero_shot_results.json").write_text(json.dumps(report, indent=2))
print("\n=== LODO ZERO-SHOT TRANSFER SUMMARY ===")
print(json.dumps(report, indent=2))
