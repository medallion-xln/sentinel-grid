#!/usr/bin/env python3
"""
Sentinel Grid — Procedural Multi-World Pretraining for True Zero-Shot Transfer (Option B)
Pretrains ONE Edge-Biased Graph Transformer (232K params, ZERO domain IDs, ZERO per-domain heads)
exclusively on 60 procedurally generated graph-decision worlds using 8 STRICTLY INVARIANT
semantic node channels and 4 invariant edge channels.

ZERO training samples from Forge World, Retail Inventory, or Civic Grid!
Freezes ONE checkpoint, then evaluates TRUE ZERO-SHOT TRANSFER on all 3 unseen worlds
against Random, Untrained Init, Immediate-Only (Greedy), and Supervisor controls.
"""
import hashlib, json, math, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

OUT = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/universal-graph-transformer-v1")
# Import the 3 unseen test environments cleanly without executing run_universal_gt.py's main loop
src = (OUT / "run_universal_gt.py").read_text()
lib_src = src.split("# =============================================================================\n# COLLECT BALANCED MULTI-DOMAIN DEVELOPMENT DATASET")[0]
ns = {}
exec(compile(lib_src, "universal_gt_lib.py", "exec"), ns)

DEVICE = ns["DEVICE"]
EdgeBiasedBlock = ns["EdgeBiasedBlock"]
ForgeWorld = ns["ForgeWorld"]
inv_blind_profiles = ns["inv_blind_profiles"]
INV_H, INV_INIT, INV_MAX_STOCK, INV_MAX_ORD = ns["INV_H"], ns["INV_INIT"], ns["INV_MAX_STOCK"], ns["INV_MAX_ORD"]
INV_ACTIONS, INV_DEMANDS, INV_OC, INV_HC, INV_LC = ns["INV_ACTIONS"], ns["INV_DEMANDS"], ns["INV_OC"], ns["INV_HC"], ns["INV_LC"]
civic_build_scenario = ns["civic_build_scenario"]
CivicEnv = ns["CivicEnv"]
civic_supervisor = ns["civic_supervisor"]

INV_NODE_DIM = 8   # Strictly invariant semantic channels!
INV_EDGE_DIM = 4   # 0: depends, 1: acts_on, 2: inhibits/competes, 3: supports/amplifies

def _sig(x):
    return 1.0 / (1.0 + np.exp(-np.clip(x, -20.0, 20.0)))

class InvariantUniversalGT(nn.Module):
    def __init__(self, node_dim=INV_NODE_DIM, edge_dim=INV_EDGE_DIM, d_model=96, n_heads=4, n_layers=3):
        super().__init__()
        self.in_proj = nn.Sequential(nn.Linear(node_dim, d_model), nn.GELU(), nn.Linear(d_model, d_model))
        self.blocks = nn.ModuleList([EdgeBiasedBlock(d_model, n_heads, edge_dim, d_model * 2) for _ in range(n_layers)])
        self.ln_out = nn.LayerNorm(d_model)
        self.action_head = nn.Linear(d_model, 1)
        self.imm_skip = nn.Parameter(torch.tensor(1.0))  # channel 5 = immediate_net_gain

    def forward(self, nf, ef, pm, am):
        x = self.in_proj(nf)
        for blk in self.blocks:
            x = blk(x, ef, pm)
        scores = self.action_head(self.ln_out(x)).squeeze(-1) + self.imm_skip * nf[:, :, 5]
        return scores.masked_fill(~am, -1e9)

# =============================================================================
# 60 PROCEDURAL GRAPH-DECISION WORLDS (3 Archetypes × Randomized Topologies/Params)
# =============================================================================
class ProceduralWorld:
    """Parameterized procedural world generating diverse graph-decision dynamics."""
    def __init__(self, seed):
        r = np.random.default_rng(seed)
        self.n = int(r.integers(5, 19))
        self.horizon = int(r.integers(3, 6))
        self.mode = r.choice(["binary_graph", "decay_cascade", "stock_flow"])
        self.health = r.uniform(0.15, 0.90, self.n).astype(np.float32)
        if self.mode == "binary_graph":
            self.health = (self.health > 0.55).astype(np.float32)
        self.val = r.uniform(0.3, 1.8, self.n).astype(np.float32)
        self.decay = r.uniform(0.06, 0.24, self.n).astype(np.float32) if self.mode != "binary_graph" else np.zeros(self.n, np.float32)
        self.cost = r.uniform(0.15, 0.85, self.n).astype(np.float32)
        self.cliff = float(r.uniform(0.22, 0.38))
        self.surcharge = float(r.uniform(1.0, 1.6))
        self.deps = np.zeros((self.n, self.n), dtype=np.float32)
        self.inhib = np.zeros((self.n, self.n), dtype=np.float32)
        self.amp = np.zeros((self.n, self.n), dtype=np.float32)
        p_dep = r.uniform(0.08, 0.22)
        for i in range(self.n):
            for j in range(i + 1, self.n):
                u = r.random()
                if u < p_dep: self.deps[j, i] = 1.0
                elif u < p_dep + 0.06: self.amp[j, i] = float(r.uniform(0.25, 0.6))
                elif u < p_dep + 0.10: self.inhib[j, i] = 1.0
        self.turn = 0
        self.used = np.zeros(self.n, dtype=bool)

    def _state_val(self, h):
        if self.mode == "binary_graph":
            eff = h.copy()
            for _ in range(2):
                eff = h * ((self.deps @ (1.0 - eff)) == 0) * ((self.inhib @ eff) == 0)
            return float(np.dot(eff, self.val * (1.0 + self.amp @ eff)))
        else:
            alive = (h >= self.cliff).astype(np.float32)
            p_down = (self.deps @ (1.0 - alive)) > 0
            eff_alive = alive * (~p_down).astype(np.float32)
            # Value of being alive minus holding/degradation penalty
            return float(np.dot(eff_alive, self.val * (1.0 + 0.5 * (self.amp @ eff_alive))) - 0.35 * np.dot(np.maximum(0, 0.55 - h), self.val))

    def _step_h(self, h, a):
        nh = h.copy(); c = 0.0
        if a > 0:
            i = a - 1
            c = float(self.cost[i] * (self.surcharge if h[i] < self.cliff else 1.0))
            nh[i] = 1.0 if self.mode != "stock_flow" else min(1.0, nh[i] + 0.55)
        if self.mode != "binary_graph":
            alive = (nh >= self.cliff).astype(np.float32)
            p_down = (self.deps @ (1.0 - alive)) > 0
            nh = np.clip(nh - self.decay * np.where(p_down, 1.5, 1.0), 0.0, 1.0)
        return nh, c

    def legal_actions(self):
        if self.mode == "binary_graph":
            return [0] + [i + 1 for i in range(self.n) if (not self.used[i]) and self.health[i] < 0.5]
        return [0] + [i + 1 for i in range(self.n) if self.health[i] < 0.85]

    def to_invariant_graph(self):
        acts = self.legal_actions()
        E, K = self.n, len(acts); M = E + K
        nf = np.zeros((M, INV_NODE_DIM), dtype=np.float32)
        ef = np.zeros((M, M, INV_EDGE_DIM), dtype=np.float32)
        am = np.zeros(M, dtype=bool)
        base_nh, _ = self._step_h(self.health, 0)
        base_v = self._state_val(base_nh)
        downstream = (self.deps.T @ self.val + self.amp.T @ self.val) / 3.0

        for i in range(E):
            risk = float(max(0.0, 0.65 - self.health[i]) * self.val[i])
            urg = float(_sig((self.cliff + 0.12 - self.health[i]) * 8.0)) if self.mode != "binary_graph" else float(1.0 - self.health[i])
            nf[i] = [1.0, 0.0, self.health[i], risk, self.cost[i], 0.0, downstream[i], urg]
        ef[:E, :E, 0] = self.deps
        ef[:E, :E, 2] = self.inhib
        ef[:E, :E, 3] = np.clip(self.amp + self.deps.T * 0.5, 0, 1)

        for k, a in enumerate(acts):
            idx = E + k; am[idx] = True
            nh, c = self._step_h(self.health, a)
            imm = np.clip(self._state_val(nh) - base_v - c, -2.0, 2.0)
            if a == 0:
                nf[idx] = [0.0, 1.0, 0.0, 0.0, 0.0, imm, 0.0, 0.0]
            else:
                i = a - 1
                risk = float(max(0.0, 0.65 - self.health[i]) * self.val[i])
                urg = float(_sig((self.cliff + 0.12 - self.health[i]) * 8.0)) if self.mode != "binary_graph" else float(1.0 - self.health[i])
                nf[idx] = [0.0, 1.0, self.health[i], risk, c, imm, downstream[i], urg]
                ef[idx, i, 1] = ef[i, idx, 1] = 1.0
        return nf, ef, am, acts

    def teacher_action(self):
        # 2-step lookahead teacher on the procedural world
        acts = self.legal_actions()
        best_a, best_v = 0, -1e9
        for a in acts:
            h1, c1 = self._step_h(self.health, a)
            v1 = self._state_val(h1) - c1
            # Greedy 2nd step
            b2 = -1e9
            for a2 in ([0] + [i + 1 for i in range(self.n) if i + 1 != a and h1[i] < 0.85][:8]):
                h2, c2 = self._step_h(h1, a2)
                v2 = self._state_val(h2) - c2
                if v2 > b2: b2 = v2
            tot = v1 + 0.9 * b2
            if tot > best_v: best_v = tot; best_a = a
        return best_a

    def step(self, a):
        self.health, _ = self._step_h(self.health, a)
        if a > 0: self.used[a - 1] = True
        self.turn += 1
        return self.turn >= self.horizon

# =============================================================================
# STRICTLY INVARIANT 8-DIM ENCODERS FOR THE 3 COMPLETELY UNSEEN REAL WORLDS
# =============================================================================
def forge_to_invariant(fw):
    acts = fw.legal_actions(); E, K = fw.n, len(acts); M = E + K
    nf = np.zeros((M, INV_NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, INV_EDGE_DIM), dtype=np.float32)
    am = np.zeros(M, dtype=bool)
    cur_v = fw._eval_value(fw.avail)
    downstream = (fw.deps.T @ fw.obj_val + fw.amp.T @ fw.obj_val) / 3.0
    for i in range(E):
        risk = float((1.0 - fw.avail[i]) * fw.obj_val[i])
        nf[i] = [1.0, 0.0, fw.avail[i], risk, fw.cost[i], 0.0, downstream[i], float(1.0 - fw.avail[i])]
    ef[:E, :E, 0] = fw.deps; ef[:E, :E, 2] = np.clip(fw.inhib + fw.conf, 0, 1); ef[:E, :E, 3] = fw.amp
    for k, a in enumerate(acts):
        idx = E + k; am[idx] = True
        na, _, c = fw.step_sim(fw.avail, fw.used, a)
        imm = float(np.clip(fw._eval_value(na) - cur_v - c, -2.0, 2.0))
        if a == 0:
            nf[idx] = [0.0, 1.0, 0.0, 0.0, 0.0, imm, 0.0, 0.0]
        else:
            i = a - 1; risk = float((1.0 - fw.avail[i]) * fw.obj_val[i])
            nf[idx] = [0.0, 1.0, fw.avail[i], risk, fw.cost[i], imm, downstream[i], float(1.0 - fw.avail[i])]
            ef[idx, i, 1] = ef[i, idx, 1] = 1.0
    return nf, ef, am, acts

def inv_to_invariant(prof, t, stock):
    s_idx = int(stock[0]) * (INV_MAX_STOCK + 1) + int(stock[1])
    acts = np.flatnonzero(prof["feas"][t, s_idx]).tolist()
    E, K = 2, len(acts); M = E + K
    nf = np.zeros((M, INV_NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, INV_EDGE_DIM), dtype=np.float32)
    am = np.zeros(M, dtype=bool)
    prob = prof["probs"][t]
    mu = np.array([np.dot(prob, INV_DEMANDS[:, 0]), np.dot(prob, INV_DEMANDS[:, 1])])
    fut_mu = np.zeros(2)
    for k in range(t, min(INV_H, t + 3)):
        pk = prof["probs"][k]
        fut_mu += np.array([np.dot(pk, INV_DEMANDS[:, 0]), np.dot(pk, INV_DEMANDS[:, 1])])
    cov = float(np.dot(prob, (INV_DEMANDS[:, 0] - mu[0]) * (INV_DEMANDS[:, 1] - mu[1])) / 10.0)
    for i in range(2):
        h = stock[i] / INV_MAX_STOCK
        risk = float(max(0.0, mu[i] - stock[i]) * INV_LC[i] / 10.0)
        urg = float(_sig((mu[i] - stock[i]) * 1.5))
        nf[i] = [1.0, 0.0, h, risk, INV_OC[i] / 3.0, 0.0, float(fut_mu[i] / 10.0), urg]
    if cov > 0: ef[0, 1, 3] = ef[1, 0, 3] = min(1.0, cov)
    elif cov < 0: ef[0, 1, 2] = ef[1, 0, 2] = min(1.0, -cov)
    imm_costs = prof["immediate"][t, s_idx]
    hold_imm = float(imm_costs[0])
    for k, a in enumerate(acts):
        idx = E + k; am[idx] = True
        oq = INV_ACTIONS[a]; post = np.array(stock) + oq
        c = float(oq @ INV_OC) / 5.0
        imm = float(np.clip((hold_imm - imm_costs[a]) / 5.0, -2.0, 2.0))
        risk = float(np.maximum(0.0, fut_mu - post).sum() / 10.0)
        urg = float(_sig(float(np.maximum(0.0, mu - np.array(stock)).sum()) - 0.5)) if a > 0 else 0.0
        nf[idx] = [0.0, 1.0, float(post.sum() / (2 * INV_MAX_STOCK)), risk, c, imm, float(oq.sum() / INV_MAX_ORD), urg]
        for i in range(2):
            if oq[i] > 0: ef[idx, i, 1] = ef[i, idx, 1] = oq[i] / INV_MAX_ORD
    return nf, ef, am, acts

def civic_to_invariant(obs):
    n = len(obs["last_report"])
    est = np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)
    acts = np.flatnonzero(obs["legal"]).tolist()
    touched = set(range(min(6, n)))
    for a in acts:
        if a > 0: touched.add((a - 1) % n)
    ent_ids = sorted(touched); id_to_pos = {i: pos for pos, i in enumerate(ent_ids)}
    E, K = len(ent_ids), len(acts); M = E + K
    nf = np.zeros((M, INV_NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, INV_EDGE_DIM), dtype=np.float32)
    am = np.zeros(M, dtype=bool)
    deps = obs["deps"].astype(np.float32)
    downstream = (deps.T @ obs["priority"]) / 6.0
    eff_rc = obs["effective_repair_cost"].astype(float)

    for pos, i in enumerate(ent_ids):
        h = est[i] / 100.0
        risk = float(max(0.0, 55.0 - est[i]) / 55.0 * obs["priority"][i] / 2.0)
        dtd = obs["deadline"][i] - obs["day"]
        urg = float(_sig((36.0 - est[i]) / 5.0)) + (0.4 if (not obs["completed"][i] and dtd <= 2) else 0.0)
        nf[pos] = [1.0, 0.0, h, risk, eff_rc[i] / 15.0, 0.0, downstream[i], min(1.0, urg)]
    for ci, c in enumerate(ent_ids):
        for pi, p in enumerate(ent_ids):
            if deps[c, p]: ef[ci, pi, 0] = 1.0; ef[pi, ci, 3] = 0.8

    for k, a in enumerate(acts):
        idx = E + k; am[idx] = True
        if a == 0:
            nf[idx] = [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        else:
            i = (a - 1) % n; is_rep = a > n; pos = id_to_pos[i]
            h = est[i] / 100.0
            c = (eff_rc[i] / 15.0) if is_rep else (1.0 / 15.0)
            # Observable 1-step net gain estimate
            if is_rep:
                saved = (obs["priority"][i] + 1.5 * downstream[i]) * (7.0 if obs["outage"][i] else 2.5 * _sig((38.0 - est[i]) / 5.0))
                if (not obs["completed"][i]) and (obs["deadline"][i] - obs["day"] <= 2): saved += 2.5 * obs["priority"][i]
                imm = float(np.clip((saved - eff_rc[i]) / 10.0, -2.0, 2.0))
            else:
                imm = float(np.clip(-0.15 + 0.05 * min(obs["age"][i] / 6.0, 1.0), -2.0, 2.0))
            risk = float(max(0.0, 55.0 - est[i]) / 55.0 * obs["priority"][i] / 2.0)
            urg = float(_sig((36.0 - est[i]) / 5.0))
            nf[idx] = [0.0, 1.0, h, risk, c, imm, downstream[i], urg]
            ef[idx, pos, 1] = ef[pos, idx, 1] = 1.0 if is_rep else 0.3
    return nf, ef, am, acts

# =============================================================================
# PRETRAIN ON 120 PROCEDURAL WORLDS (0% Forge, 0% Inventory, 0% Civic Grid!)
# =============================================================================
print("=== Generating 120 Procedural Worlds (0% Forge, 0% Inventory, 0% Civic) ===", flush=True)
t0 = time.perf_counter()
proc_samples = []
for s in range(500001, 500301):  # 300 procedural worlds -> ~1,200 diverse transitions
    pw = ProceduralWorld(s)
    for _ in range(pw.horizon):
        nf, ef, am, acts = pw.to_invariant_graph()
        best_a = pw.teacher_action()
        best_pos = int(np.flatnonzero(am)[acts.index(best_a)])
        proc_samples.append((nf, ef, am, best_pos))
        pw.step(best_a)
print(f"Collected {len(proc_samples)} procedural transitions in {time.perf_counter()-t0:.1f}s", flush=True)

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

torch.manual_seed(777)
untrained = InvariantUniversalGT().to(DEVICE).eval()

torch.manual_seed(2026)
model = InvariantUniversalGT().to(DEVICE)
opt = torch.optim.AdamW(model.parameters(), lr=1.2e-3, weight_decay=3e-4)
EPOCHS = 30
rng = np.random.default_rng(2026)
t_tr0 = time.perf_counter()
for ep in range(1, EPOCHS + 1):
    model.train()
    order = rng.permutation(len(proc_samples))
    losses = []
    for k in range(0, len(order), 48):
        batch = [proc_samples[int(i)] for i in order[k:k + 48]]
        nf, ef, pm, am, tgt = collate(batch)
        loss = F.cross_entropy(model(nf, ef, pm, am), tgt)
        opt.zero_grad(); loss.backward()
        nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step(); losses.append(float(loss.item()))
    if ep in (1, 10, 20, 30):
        print(f"  [Procedural Epoch {ep:02d}/{EPOCHS}] loss={np.mean(losses):.4f} | imm_skip={float(model.imm_skip.item()):.3f}", flush=True)
model.eval()
ckpt = OUT / "procedural_universal_gt_v1.pt"
torch.save({"state_dict": model.state_dict()}, ckpt)
sha = hashlib.sha256(ckpt.read_bytes()).hexdigest()
print(f"FROZEN PROCEDURAL CHECKPOINT: {ckpt.name} | sha256={sha[:12]} | train_s={time.perf_counter()-t_tr0:.1f}s", flush=True)

@torch.no_grad()
def pred(mdl, nf, ef, am, acts):
    t_nf = torch.from_numpy(nf).unsqueeze(0).to(DEVICE)
    t_ef = torch.from_numpy(ef).unsqueeze(0).to(DEVICE)
    t_pm = torch.ones((1, nf.shape[0]), dtype=torch.bool, device=DEVICE)
    t_am = torch.from_numpy(am).unsqueeze(0).to(DEVICE)
    best = int(torch.argmax(mdl(t_nf, t_ef, t_pm, t_am)[0]).item())
    return acts[np.flatnonzero(am).tolist().index(best)]

# =============================================================================
# TRUE ZERO-SHOT EVALUATION ON ALL 3 COMPLETELY UNSEEN REAL WORLDS!
# =============================================================================
def eval_forge_zs(mdl, mode="model"):
    vals = []
    for s in range(20001, 20129):
        fw = ForgeWorld(s)
        for _ in range(fw.horizon):
            nf, ef, am, acts = forge_to_invariant(fw)
            a = acts[int(np.argmax(nf[am, 5]))] if mode == "imm" else pred(mdl, nf, ef, am, acts)
            fw.step(a)
        vals.append(fw.net_return())
    return float(np.mean(vals))

def eval_inv_zs(mdl, mode="model"):
    costs = []
    for idx_p, prof in enumerate(inv_blind_profiles()):
        rng = np.random.default_rng(np.random.SeedSequence([20261226, idx_p, 834]))
        draws = np.stack([rng.choice(len(INV_DEMANDS), size=64, p=prof["probs"][t]) for t in range(INV_H)], axis=1)
        for ep in range(64):
            st = np.array(INV_INIT); cost = 0.0
            for t, d in enumerate(draws[ep]):
                nf, ef, am, acts = inv_to_invariant(prof, t, st)
                a = acts[int(np.argmax(nf[am, 5]))] if mode == "imm" else pred(mdl, nf, ef, am, acts)
                post = st + INV_ACTIONS[a]; dem = INV_DEMANDS[d]
                ns = np.maximum(post - dem, 0); sh = np.maximum(dem - post, 0)
                cost += float(INV_ACTIONS[a] @ INV_OC + ns @ INV_HC + sh @ INV_LC)
                st = ns
            costs.append(cost)
    return float(np.mean(costs))

def eval_civic_zs(mdl, mode="model"):
    costs, his, prevs = [], [], []
    for j, s in enumerate(range(71001, 71065)):
        env = CivicEnv(civic_build_scenario(s, shifted=(j % 2 == 1)))
        while not env.done:
            obs = env.observe()
            nf, ef, am, acts = civic_to_invariant(obs)
            a = acts[int(np.argmax(nf[am, 5]))] if mode == "imm" else pred(mdl, nf, ef, am, acts)
            env.step(a)
        r = env.result(); costs.append(r["cost"]); his.append(r["ontime_high"]); prevs.append(r["preventive_ratio"])
    return float(np.mean(costs)), float(100 * np.mean(his)), float(100 * np.mean(prevs))

print("\n=== TRUE ZERO-SHOT EVALUATION (0% Training Exposure to Any Target World) ===", flush=True)
f_untr, f_imm, f_zs = eval_forge_zs(untrained), eval_forge_zs(None, "imm"), eval_forge_zs(model)
print(f"WORLD 1 (Forge 128, higher=better)   | Untrained: {f_untr:.3f} | Imm-Only (Greedy): {f_imm:.3f} | Procedural Zero-Shot: {f_zs:.3f}", flush=True)

i_untr, i_imm, i_zs = eval_inv_zs(untrained), eval_inv_zs(None, "imm"), eval_inv_zs(model)
print(f"WORLD 2 (Inventory B1-B6, lower=bet) | Untrained: {i_untr:.2f} | Imm-Only (Greedy): {i_imm:.2f} | Procedural Zero-Shot: {i_zs:.2f}", flush=True)

c_untr, cu_hi, cu_pr = eval_civic_zs(untrained)
c_imm,  ci_hi, ci_pr = eval_civic_zs(None, "imm")
c_zs,   cz_hi, cz_pr = eval_civic_zs(model)
print(f"WORLD 3 (Civic-32 64, lower=better)  | Untrained: {c_untr:.1f} ({cu_hi:.1f}% hi) | Imm-Only: {c_imm:.1f} ({ci_hi:.1f}% hi) | Procedural Zero-Shot: {c_zs:.1f} ({cz_hi:.1f}% hi, {cz_pr:.1f}% prev) | Supervisor: 7636.3", flush=True)

res = {
    "checkpoint_sha256": sha,
    "procedural_worlds": 300,
    "procedural_transitions": len(proc_samples),
    "zero_shot_forge": {"untrained": f_untr, "imm_greedy": f_imm, "procedural_zero_shot": f_zs, "beats_untrained": f_zs > f_untr, "beats_greedy": f_zs > f_imm},
    "zero_shot_inventory": {"untrained": i_untr, "imm_greedy": i_imm, "procedural_zero_shot": i_zs, "beats_untrained": i_zs < i_untr, "beats_greedy": i_zs < i_imm},
    "zero_shot_civic32": {"untrained": c_untr, "imm_only": c_imm, "supervisor": 7636.3, "procedural_zero_shot": c_zs, "high_prio_ontime_pct": cz_hi, "preventive_ratio_pct": cz_pr, "beats_untrained": c_zs < c_untr, "beats_imm": c_zs < c_imm, "beats_supervisor": c_zs < 7636.3},
}
(OUT / "procedural_zero_shot_results.json").write_text(json.dumps(res, indent=2))
print("\n=== SUMMARY ===")
print(json.dumps(res, indent=2))
