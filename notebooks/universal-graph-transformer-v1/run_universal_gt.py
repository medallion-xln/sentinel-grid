#!/usr/bin/env python3
"""
Sentinel Grid — Universal Multi-Domain Graph Transformer (v1)
Trains ONE shared Edge-Biased Graph Transformer (ZERO domain IDs, ZERO per-domain heads)
jointly across three genuinely different benign worlds:
  1. Forge World (12-node relational graphs with depends/inhibits/amplifies/conflicts/supports)
  2. Retail Inventory (2-SKU, 12-day stochastic replenishment with correlated demand & truck caps)
  3. Civic Grid Scaled-32 (32 facilities, 6 cascading hubs, 30 days, 4 skills, 4 zones, 1.5x emergency surcharge)

Freezes ONE single checkpoint (SHA-256 verified) before evaluation, then evaluates that
EXACT SAME frozen model (zero domain-specific retraining) on held-out test suites in ALL 3 worlds.
"""
import hashlib, importlib.util, itertools, json, math, platform, time
from math import factorial
from pathlib import Path
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
V2_KIT = REPO / "notebooks" / "civic-grid-commercial-validation-v2" / "external_evaluator_kit"
OUT = REPO / "notebooks" / "universal-graph-transformer-v1"
OUT.mkdir(parents=True, exist_ok=True)

DEVICE = torch.device("mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu"))
torch.manual_seed(20261225)
np.random.seed(20261225)
print(f"Device: {DEVICE} | PyTorch {torch.__version__} | Python {platform.python_version()}", flush=True)

NODE_DIM = 14
EDGE_DIM = 4  # 0: depends, 1: acts_on, 2: competes/inhibits, 3: supports/amplifies

def _sig(x):
    return 1.0 / (1.0 + np.exp(-np.clip(x, -20.0, 20.0)))

# =============================================================================
# SHARED UNIVERSAL EDGE-BIASED GRAPH TRANSFORMER (ONE MODEL, ZERO DOMAIN HEADS)
# =============================================================================
class EdgeBiasedBlock(nn.Module):
    def __init__(self, d_model=96, n_heads=4, edge_dim=4, d_ff=192):
        super().__init__()
        self.n_heads = n_heads
        self.d_head = d_model // n_heads
        self.ln1 = nn.LayerNorm(d_model)
        self.qkv = nn.Linear(d_model, 3 * d_model)
        self.edge_proj = nn.Linear(edge_dim, n_heads)
        self.out_proj = nn.Linear(d_model, d_model)
        self.ln2 = nn.LayerNorm(d_model)
        self.ff = nn.Sequential(nn.Linear(d_model, d_ff), nn.GELU(), nn.Linear(d_ff, d_model))

    def forward(self, x, edge_feats, pad_mask):
        # x: [B, M, D], edge_feats: [B, M, M, E], pad_mask: [B, M] (True = valid node)
        B, M, D = x.shape
        h = self.ln1(x)
        qkv = self.qkv(h).view(B, M, 3, self.n_heads, self.d_head)
        q, k, v = qkv[:, :, 0].transpose(1, 2), qkv[:, :, 1].transpose(1, 2), qkv[:, :, 2].transpose(1, 2)
        logits = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_head)  # [B, H, M, M]
        e_bias = self.edge_proj(edge_feats).permute(0, 3, 1, 2)  # [B, H, M, M]
        logits = logits + e_bias
        key_mask = ~pad_mask[:, None, None, :]  # [B, 1, 1, M]
        logits = logits.masked_fill(key_mask, -1e9)
        attn = F.softmax(logits, dim=-1)
        out = torch.matmul(attn, v).transpose(1, 2).contiguous().view(B, M, D)
        x = x + self.out_proj(out)
        x = x + self.ff(self.ln2(x))
        return x

class UniversalGraphTransformer(nn.Module):
    """Single domain-agnostic Edge-Biased Graph Transformer with ONE shared scalar action head + universal imm_gain skip."""
    def __init__(self, node_dim=NODE_DIM, edge_dim=EDGE_DIM, d_model=96, n_heads=4, n_layers=3):
        super().__init__()
        self.in_proj = nn.Sequential(nn.Linear(node_dim, d_model), nn.GELU(), nn.Linear(d_model, d_model))
        self.blocks = nn.ModuleList([EdgeBiasedBlock(d_model, n_heads, edge_dim, d_model * 2) for _ in range(n_layers)])
        self.ln_out = nn.LayerNorm(d_model)
        self.action_head = nn.Linear(d_model, 1)  # ONE shared head across ALL domains!
        self.imm_skip = nn.Parameter(torch.tensor(1.0))  # ONE shared scalar on universal feature[12] (imm_gain)

    def forward(self, node_feats, edge_feats, pad_mask, action_mask):
        x = self.in_proj(node_feats)
        for blk in self.blocks:
            x = blk(x, edge_feats, pad_mask)
        scores = self.action_head(self.ln_out(x)).squeeze(-1) + self.imm_skip * node_feats[:, :, 12]  # [B, M]
        return scores.masked_fill(~action_mask, -1e9)

# =============================================================================
# WORLD 1: FORGE WORLD (12-node relational graphs, 3 turns, 6 edge kinds)
# =============================================================================
class ForgeWorld:
    def __init__(self, seed, n=12, horizon=3):
        r = np.random.default_rng(seed)
        self.n = n; self.horizon = horizon; self.turn = 0
        self.avail = (r.random(n) < 0.42).astype(np.float32)
        self.obj_val = r.uniform(0.3, 1.5, n).astype(np.float32)
        self.obj_val[r.random(n) < 0.25] = 0.0  # pure enablers/amplifiers
        self.cost = r.uniform(0.2, 0.9, n).astype(np.float32)
        self.used = np.zeros(n, dtype=bool)
        # Directed edges: depends, inhibits, conflicts, amplifies
        self.deps = np.zeros((n, n), dtype=np.float32)
        self.inhib = np.zeros((n, n), dtype=np.float32)
        self.amp = np.zeros((n, n), dtype=np.float32)
        self.conf = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                p = r.random()
                if p < 0.14: self.deps[j, i] = 1.0      # j depends on i
                elif p < 0.19: self.amp[j, i] = 0.45    # i amplifies j
                elif p < 0.23: self.inhib[j, i] = 1.0   # i inhibits j
                elif p < 0.26: self.conf[j, i] = 0.35   # i conflicts with j
        self.cum_cost = 0.0
        self.init_val = self._eval_value(self.avail)

    def _eval_value(self, avail):
        eff = avail.copy()
        for _ in range(3):
            dep_ok = ((self.deps @ (1.0 - eff)) == 0).astype(np.float32)
            inh_ok = ((self.inhib @ eff) == 0).astype(np.float32)
            eff = avail * dep_ok * inh_ok
        amp_bonus = 1.0 + (self.amp @ eff)
        conf_pen = float(np.sum(self.conf * np.outer(eff, eff)))
        return float(np.dot(eff, self.obj_val * amp_bonus) - conf_pen)

    def legal_actions(self):
        # 0 = HOLD, 1..n = RESTORE entity i-1
        acts = [0] + [i + 1 for i in range(self.n) if (not self.used[i]) and (self.avail[i] < 0.5)]
        return acts

    def step_sim(self, avail, used, a):
        na = avail.copy(); nu = used.copy(); c = 0.0
        if a > 0:
            i = a - 1; na[i] = 1.0; nu[i] = True; c = float(self.cost[i])
        return na, nu, c

    def step(self, a):
        self.avail, self.used, c = self.step_sim(self.avail, self.used, a)
        self.cum_cost += c; self.turn += 1
        return self.turn >= self.horizon

    def net_return(self):
        return self._eval_value(self.avail) - self.init_val - self.cum_cost

    def exact_action_values(self):
        # Exact lookahead over remaining turns (only used for dev-set teacher labels!)
        rem = self.horizon - self.turn
        base_v = self._eval_value(self.avail)
        def best_val(avail, used, r_turns):
            if r_turns == 0:
                return self._eval_value(avail) - base_v
            best = -1e9
            acts = [0] + [i + 1 for i in range(self.n) if (not used[i]) and (avail[i] < 0.5)]
            for a in acts:
                na, nu, c = self.step_sim(avail, used, a)
                v = best_val(na, nu, r_turns - 1) - c
                if v > best: best = v
            return best
        acts = self.legal_actions()
        vals = {}
        for a in acts:
            na, nu, c = self.step_sim(self.avail, self.used, a)
            vals[a] = best_val(na, nu, rem - 1) - c
        return acts, vals

    def to_universal_graph(self):
        acts = self.legal_actions()
        E, K = self.n, len(acts)
        M = E + K
        nf = np.zeros((M, NODE_DIM), dtype=np.float32)
        ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
        amask = np.zeros(M, dtype=bool)
        cur_v = self._eval_value(self.avail)
        downstream = (self.deps.T @ self.obj_val) + (self.amp.T @ self.obj_val)
        rem = (self.horizon - self.turn) / float(self.horizon)

        for i in range(E):
            nf[i] = [
                1.0, 0.0, self.avail[i], (1.0 - self.avail[i]) * self.obj_val[i],
                self.obj_val[i] / 1.5, 0.0, float(self.inhib[:, i].sum() + self.conf[:, i].sum()) / 3.0,
                downstream[i] / 3.0, 1.0 - rem, 0.0, 1.0, rem, 0.0, self.cost[i]
            ]
        ef[:E, :E, 0] = self.deps
        ef[:E, :E, 2] = np.clip(self.inhib + self.conf, 0, 1)
        ef[:E, :E, 3] = self.amp

        for k, a in enumerate(acts):
            idx = E + k; amask[idx] = True
            na, _, c = self.step_sim(self.avail, self.used, a)
            imm = self._eval_value(na) - cur_v - c
            if a == 0:
                nf[idx] = [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0 - rem, 1.0, 1.0, rem, imm, 0.0]
            else:
                i = a - 1
                nf[idx] = [
                    0.0, 1.0, self.cost[i], (1.0 - self.avail[i]) * self.obj_val[i],
                    self.obj_val[i] / 1.5, 0.0, float(self.inhib[:, i].sum() + self.conf[:, i].sum()) / 3.0,
                    downstream[i] / 3.0, 1.0 - rem, 0.0, 1.0, rem, imm, 1.0
                ]
                ef[idx, i, 1] = 1.0; ef[i, idx, 1] = 1.0
        return nf, ef, amask, acts

# =============================================================================
# WORLD 2: RETAIL INVENTORY (2-SKU, 12-Day Stochastic Replenishment)
# =============================================================================
INV_H, INV_MAX_STOCK, INV_MAX_ORD, INV_MAX_DEM = 12, 8, 4, 5
INV_INIT = (2, 3)
INV_OC = np.array([1.0, 1.2]); INV_HC = np.array([0.4, 0.6]); INV_LC = np.array([4.0, 5.0])
INV_STATES = np.array(list(itertools.product(range(INV_MAX_STOCK + 1), repeat=2)))
INV_ACTIONS = np.array([a for a in itertools.product(range(INV_MAX_ORD + 1), repeat=2) if sum(a) <= INV_MAX_ORD])
INV_DEMANDS = np.array(list(itertools.product(range(INV_MAX_DEM + 1), repeat=2)))
INV_POST = INV_STATES[:, None, :] + INV_ACTIONS[None, :, :]
INV_NEXT = np.maximum(INV_POST[:, :, None, :] - INV_DEMANDS[None, None, :, :], 0)
INV_SHORT = np.maximum(INV_DEMANDS[None, None, :, :] - INV_POST[:, :, None, :], 0)
INV_IDX = (np.minimum(INV_NEXT[..., 0], INV_MAX_STOCK) * (INV_MAX_STOCK + 1) + np.minimum(INV_NEXT[..., 1], INV_MAX_STOCK)).astype(int)
INV_COST = (INV_ACTIONS @ INV_OC)[None, :, None] + INV_NEXT @ INV_HC + INV_SHORT @ INV_LC

def inv_poisson(mu):
    p = np.array([np.exp(-mu) * mu**k / factorial(k) for k in range(INV_MAX_DEM)])
    return np.r_[p, max(0.0, 1.0 - p.sum())]

def inv_prepare(prof):
    feas = (INV_POST <= INV_MAX_STOCK).all(axis=-1)[None, :, :] & (INV_ACTIONS.sum(axis=-1)[None, None, :] <= prof["capacity"][:, None, None])
    imm = np.einsum("sad,td->tsa", INV_COST, prof["probs"])
    return {**prof, "feas": feas, "immediate": imm}

def inv_q_vals(p, t, next_v):
    q = p["immediate"][t] + np.einsum("sad,d->sa", next_v[INV_IDX], p["probs"][t])
    return np.where(p["feas"][t], q, np.inf)

def inv_exact_dp(p):
    pol = np.empty((INV_H, len(INV_STATES)), dtype=int); V = np.zeros((INV_H + 1, len(INV_STATES)))
    for t in reversed(range(INV_H)):
        q = inv_q_vals(p, t, V[t + 1]); pol[t] = q.argmin(axis=1); V[t] = q[np.arange(len(INV_STATES)), pol[t]]
    return pol, V

def inv_lookahead(p, depth):
    pol = np.empty((INV_H, len(INV_STATES)), dtype=int)
    for st in range(INV_H):
        v = np.zeros(len(INV_STATES))
        for t in range(min(INV_H, st + depth) - 1, st - 1, -1):
            q = inv_q_vals(p, t, v); ch = q.argmin(axis=1); v = q[np.arange(len(INV_STATES)), ch]
        pol[st] = ch
    return pol

def inv_dev_profile(rng, name):
    days = np.arange(INV_H)
    mean = rng.uniform(0.4, 3.0, size=2); amp = rng.uniform(0.0, 0.9, size=2)
    per = rng.uniform(3.5, 14.0, size=2); ph = rng.uniform(0.0, 2 * np.pi, size=2)
    rates = np.clip(mean + amp * np.sin(2 * np.pi * days[:, None] / per + ph), 0.15, 4.5)
    cap = rng.choice([2, 3, 4], size=INV_H, p=[0.18, 0.24, 0.58])
    if rng.random() < 0.45:
        s0 = int(rng.integers(0, INV_H - 3)); cap[s0:min(INV_H, s0 + int(rng.integers(2, 5)))] = 2
    mode = rng.choice(["indep", "pos_corr", "neg_corr"], p=[0.40, 0.35, 0.25])
    probs = []
    hi, lo = rng.uniform(3.2, 4.5, 2), rng.uniform(0.2, 1.1, 2)
    ws, wl = int(rng.integers(0, INV_H - 2)), int(rng.integers(2, 6))
    for t in range(INV_H):
        if mode == "indep":
            p = np.outer(inv_poisson(rates[t, 0]), inv_poisson(rates[t, 1])).ravel()
        else:
            q = 0.45 if ws <= t < ws + wl else 0.15
            if mode == "pos_corr":
                p = (1 - q) * np.outer(inv_poisson(rates[t, 0]), inv_poisson(rates[t, 1])).ravel() + q * np.outer(inv_poisson(hi[0]), inv_poisson(hi[1])).ravel()
            else:
                p = (1 - q) * np.outer(inv_poisson(hi[0]), inv_poisson(lo[1])).ravel() + q * np.outer(inv_poisson(lo[0]), inv_poisson(hi[1])).ravel()
        probs.append(p / p.sum())
    return inv_prepare({"name": name, "capacity": cap.astype(int), "probs": np.array(probs)})

def inv_blind_profiles():
    days = np.arange(INV_H)
    specs = []
    # Exact B1-B6 blind holdout from V3
    # B1
    p1 = [((0.6 * np.outer(inv_poisson(3.2), inv_poisson(2.6)) + 0.4 * np.outer(inv_poisson(1.4), inv_poisson(1.2))).ravel()
           if t in (4, 5, 10, 11) else np.outer(inv_poisson(1.2), inv_poisson(1.5)).ravel()) for t in range(INV_H)]
    specs.append(("B1 weekend peaks", np.where((days % 7 == 5) | (days % 7 == 6), 3, 4), p1))
    # B2
    p2 = [(q * np.outer(inv_poisson(3.8), inv_poisson(0.4)) + (1 - q) * np.outer(inv_poisson(0.5), inv_poisson(3.6))).ravel()
          for t in range(INV_H) for q in [0.55 if 2 <= t <= 8 else 0.35]]
    specs.append(("B2 neg-corr substitutes", np.full(INV_H, 4), p2))
    # B3
    p3 = [np.outer(inv_poisson(2.1 + 0.3 * np.sin(t)), inv_poisson(2.0 + 0.3 * np.cos(t))).ravel() for t in range(INV_H)]
    specs.append(("B3 double bottleneck", np.where(((days >= 2) & (days <= 3)) | ((days >= 8) & (days <= 9)), 2, 4), p3))
    # B4
    p4 = [(0.8 * np.outer(inv_poisson(0.6 + 0.28 * t), inv_poisson(0.8 + 0.22 * t)) +
           0.2 * np.outer(inv_poisson(min(4.5, 2.1 + 0.28 * t)), inv_poisson(min(4.5, 2.3 + 0.22 * t)))).ravel() for t in range(INV_H)]
    specs.append(("B4 launch ramp", np.where((days >= 5) & (days <= 7), 2, 4), p4))
    # B5
    p5 = [((1 - q) * np.outer(inv_poisson(0.9), inv_poisson(1.1)) + q * np.outer(inv_poisson(4.1), inv_poisson(3.9))).ravel()
          for t in range(INV_H) for q in [0.50 if t in (1, 2, 7, 8) else 0.10]]
    specs.append(("B5 coupled promo", np.where((days >= 6) & (days <= 8), 3, 4), p5))
    # B6
    p6 = [(0.35 * np.outer(inv_poisson(0.2), inv_poisson(0.3)) + 0.35 * np.outer(inv_poisson(3.9), inv_poisson(1.0)) +
           0.30 * np.outer(inv_poisson(1.2), inv_poisson(3.5))).ravel() for t in range(INV_H)]
    specs.append(("B6 volatile asymmetric", np.where(days % 3 == 0, 2, 4), p6))
    return [inv_prepare({"name": nm, "capacity": cap.astype(int), "probs": np.array([p / p.sum() for p in ps])}) for nm, cap, ps in specs]

def inv_to_universal_graph(p, t, stock):
    s_idx = int(stock[0]) * (INV_MAX_STOCK + 1) + int(stock[1])
    acts = np.flatnonzero(p["feas"][t, s_idx]).tolist()
    E = 2; K = len(acts); M = E + K
    nf = np.zeros((M, NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
    amask = np.zeros(M, dtype=bool)
    prob = p["probs"][t]
    mu = np.array([np.dot(prob, INV_DEMANDS[:, 0]), np.dot(prob, INV_DEMANDS[:, 1])])
    # Multi-day lookahead demand pressure (next 3 days expected demand & future min capacity)
    fut_mu = np.zeros(2)
    for k in range(t, min(INV_H, t + 4)):
        pk = p["probs"][k]
        fut_mu += np.array([np.dot(pk, INV_DEMANDS[:, 0]), np.dot(pk, INV_DEMANDS[:, 1])])
    fut_cap = float(np.mean(p["capacity"][t:min(INV_H, t + 4)])) / INV_MAX_ORD
    cov = float(np.dot(prob, (INV_DEMANDS[:, 0] - mu[0]) * (INV_DEMANDS[:, 1] - mu[1])) / 10.0)
    rem = (INV_H - t) / float(INV_H)
    cap_r = p["capacity"][t] / float(INV_MAX_ORD)

    for i in range(2):
        nf[i] = [
            1.0, 0.0, stock[i] / INV_MAX_STOCK, max(0.0, mu[i] - stock[i]) / INV_MAX_STOCK,
            INV_LC[i] / 5.0, mu[i] / 5.0, INV_HC[i] / 5.0, fut_mu[i] / 12.0,
            1.0 - fut_cap, abs(cov), cap_r, rem, (stock[i] - stock[1 - i]) / INV_MAX_STOCK, INV_OC[i] / 2.0
        ]
    if cov > 0:
        ef[0, 1, 3] = ef[1, 0, 3] = min(1.0, cov)
    elif cov < 0:
        ef[0, 1, 2] = ef[1, 0, 2] = min(1.0, -cov)

    imm_costs = p["immediate"][t, s_idx]
    min_imm = float(imm_costs[acts].min())
    for k, a in enumerate(acts):
        idx = E + k; amask[idx] = True
        ord_q = INV_ACTIONS[a]
        post = np.array(stock) + ord_q
        oc = float(ord_q @ INV_OC) / 5.0
        imm_gain = -(float(imm_costs[a]) - min_imm) / 5.0  # relative 1-step advantage
        nf[idx] = [
            0.0, 1.0, oc, float(np.maximum(0, fut_mu - post).sum()) / 12.0,
            float(post.sum()) / (2 * INV_MAX_STOCK), float(ord_q[0]) / INV_MAX_ORD, float(ord_q[1]) / INV_MAX_ORD,
            float(np.maximum(0, mu - post).sum()) / 5.0, 1.0 - fut_cap, 1.0 if a == 0 else 0.0,
            cap_r, rem, imm_gain, float(ord_q.sum()) / max(1, p["capacity"][t])
        ]
        for i in range(2):
            if ord_q[i] > 0:
                ef[idx, i, 1] = ef[i, idx, 1] = ord_q[i] / INV_MAX_ORD
    return nf, ef, amask, acts

# =============================================================================
# WORLD 3: CIVIC GRID SCALED-32 (1.5x Emergency Surcharge, Cascading Hubs)
# =============================================================================
spec_cv2 = importlib.util.spec_from_file_location("cv2_suite", REPO / "notebooks/civic-grid-commercial-validation-v2/run_v2_suite.py")
# Import only the environment & comparators cleanly without re-running top-level script
# Instead, copy the clean CivicV2Env + build_scenario + supervisor + load V2 teacher from V2_KIT!
spec_kit = importlib.util.spec_from_file_location("v2_kit_pol", V2_KIT / "policy.py")
mod_kit = importlib.util.module_from_spec(spec_kit); spec_kit.loader.exec_module(mod_kit)
v2_teacher_sel, _, _ = mod_kit.load_bundle(V2_KIT)
v2_teacher_w = np.array(json.loads((V2_KIT / "weights.json").read_text())["weights"], dtype=float)

EMERGENCY_MULT = 1.5
def civic_build_scenario(seed, n=32, n_hubs=6, days=30, shifted=False):
    r = np.random.default_rng(seed)
    start = r.uniform(38, 86, n); use = r.uniform(0.8, 2.4, n); use[:n_hubs] *= 1.35
    wear = r.uniform(1.8, 4.8, n); repair_cost = r.integers(4, 11, n)
    repair_days = np.where(repair_cost >= 8, 2, 1)
    scale = (n * days) / (32.0 * 30.0)
    budget = int(r.integers(max(20, int(round(160 * scale))), max(25, int(round(205 * scale)))))
    due = r.integers(max(3, int(round(5 * days / 30.0))), max(6, days - 2), n)
    noise = r.uniform(0.6, 1.45, (days, n)); attendance = np.ones((days, n))
    for _ in range(2):
        pk = int(r.integers(max(1, int(4 * days / 30)), max(2, days - max(2, int(5 * days / 30)))))
        dur = int(r.integers(2, min(5, max(3, days - pk))))
        attendance[pk:min(days, pk + dur), r.choice(n, max(2, n // 4), replace=False)] *= r.uniform(1.5, 2.4)
    deps = np.zeros((n, n), dtype=bool)
    for child in range(n_hubs, n):
        k_par = 1 if n_hubs == 1 else int(r.choice([1, 2], p=[0.65, 0.35]))
        deps[child, r.choice(n_hubs, size=k_par, replace=False)] = True
    if shifted:
        start = np.clip(start - 8, 20, 88); start[:n_hubs] = np.clip(start[:n_hubs] - 6, 18, 85)
        s0, s1 = int(round(8 * days / 30)), int(round(16 * days / 30)); noise[s0:max(s0 + 1, s1)] *= 1.28
        budget = max(int(round(120 * scale)), budget - int(round(20 * scale)))
        a0, a1 = int(round(18 * days / 30)), int(round(24 * days / 30)); attendance[a0:max(a0 + 1, a1), :max(1, n // 2)] *= 1.35
    slots_per_skill = max(1, n // 32); crew = []
    for t in range(days):
        base_slots = [sk for _ in range(slots_per_skill) for sk in range(4)]
        slots = [s for s in base_slots if r.random() >= (0.28 if shifted else 0.12)] or [int(r.integers(0, 4))]
        crew.append(tuple(slots))
    init_rep = np.clip(start + r.normal(0, 7.5, n), 0, 100)
    return dict(seed=seed, n=n, n_hubs=n_hubs, days=days, shifted=shifted, start=start, use=use, wear=wear,
                repair_cost=repair_cost, repair_days=repair_days, budget=budget, due=due, wear_noise=noise,
                attendance=attendance, deps=deps, crew=crew, initial_report=init_rep,
                init_report_day=np.full(n, -1, dtype=int), emergency_mult=EMERGENCY_MULT)

class CivicEnv:
    def __init__(self, cfg):
        self.c = cfg; self.n = cfg["n"]; self.n_hubs = cfg["n_hubs"]; self.days = cfg["days"]
        self.zone = np.arange(self.n) % 4; self.skill = np.arange(self.n) % 4
        self.day = 0; self.slot = 0; self.cond = cfg["start"].copy(); self.report = cfg["initial_report"].copy()
        self.report_day = cfg["init_report_day"].copy(); self.budget = cfg["budget"]; self.spent = 0
        self.in_repair = np.zeros(self.n, int); self.completed = np.zeros(self.n, bool); self.comp_day = np.full(self.n, 999)
        self.used = np.zeros(self.n, bool); self.done = False; self.cost = 0.0; self.service = 0.0; self.service_total = 0.0
        self.prev_rep = 0; self.react_rep = 0; self.z_spreads = []
        q75 = np.quantile(cfg["use"], 0.75)
        self.is_hi = (np.arange(self.n) < self.n_hubs) | (cfg["use"] >= q75)

    def eff_rc(self):
        return np.where(self.cond < 25.0, np.ceil(self.c["repair_cost"] * EMERGENCY_MULT).astype(int), self.c["repair_cost"])

    def legal(self):
        m = np.zeros(1 + 2 * self.n, bool); m[0] = True
        if self.done: return m
        sk = self.c["crew"][self.day][self.slot]
        rt = (~self.used) & (self.in_repair == 0) & (self.skill == sk)
        if self.budget >= 1: m[1:self.n + 1] = rt
        m[self.n + 1:] = rt & (self.budget >= self.eff_rc())
        return m

    def observe(self):
        if self.done: return None
        t = self.day
        return dict(day=t, slot=self.slot, days_left=self.days - t, crew_skill=self.c["crew"][t][self.slot],
                    budget=self.budget, budget_initial=self.c["budget"], last_report=self.report.copy(),
                    age=(t - self.report_day).copy(), outage=(self.cond < 25).copy(), in_repair=(self.in_repair > 0).copy(),
                    priority=(self.c["use"] * self.c["attendance"][t]).copy(), expected_wear=self.c["wear"].copy(),
                    repair_cost=self.c["repair_cost"].copy(), effective_repair_cost=self.eff_rc().copy(),
                    repair_days=self.c["repair_days"].copy(), zone=self.zone.copy(), skill=self.skill.copy(),
                    deadline=self.c["due"].copy(), completed=self.completed.copy(), deps=self.c["deps"].copy(), legal=self.legal())

    def step(self, a):
        assert self.legal()[a], f"Illegal civic action {a}"
        t = self.day; before = self.budget
        if a:
            i = (a - 1) % self.n; self.used[i] = True
            if a <= self.n:
                self.budget -= 1; self.report[i] = self.cond[i]; self.report_day[i] = t
            else:
                self.budget -= int(self.eff_rc()[i])
                if self.cond[i] >= 25.0: self.prev_rep += 1
                else: self.react_rep += 1
                if self.c["repair_days"][i] <= 1:
                    self.cond[i] = 95.0; self.report[i] = 95.0; self.report_day[i] = t
                    if not self.completed[i]: self.completed[i] = True; self.comp_day[i] = t
                else: self.in_repair[i] = int(self.c["repair_days"][i])
        spend = before - self.budget; self.spent += spend; self.cost += spend; self.slot += 1
        if self.slot == len(self.c["crew"][t]):
            fin = self.in_repair == 1; self.in_repair = np.maximum(0, self.in_repair - 1)
            if fin.any():
                self.cond[fin] = 95.0; self.report[fin] = 95.0; self.report_day[fin] = t
                newly = fin & (~self.completed); self.completed[newly] = True; self.comp_day[newly] = t
            hub_down = (self.cond < 25) | (self.in_repair > 0)
            p_down = (self.c["deps"] @ hub_down.astype(int)) > 0
            self.cond = np.clip(self.cond - self.c["wear"] * self.c["wear_noise"][t] * np.sqrt(self.c["attendance"][t]) * np.where(p_down, 1.6, 1.0), 0, 100)
            pr = self.c["use"] * self.c["attendance"][t]
            av = (self.cond >= 25) & (self.in_repair == 0) & (~p_down)
            self.service += float(np.dot(pr, av)); self.service_total += float(pr.sum())
            deg = np.maximum(0.0, 45.0 - self.cond) / 45.0
            z_av = np.array([av[self.zone == z].mean() for z in range(4)])
            sp = float(z_av.max() - z_av.min()); self.z_spreads.append(sp)
            self.cost += float(np.dot(pr, ~av) * 7.0 + np.dot(pr, deg) * 1.8 + np.dot(pr, (self.c["due"] <= t) & (~self.completed)) * 2.5 + 6.0 * sp)
            self.day += 1; self.slot = 0; self.used[:] = False
            if self.day == self.days:
                self.cost += float(np.dot(self.c["use"], np.maximum(0, 55 - self.cond) / 55) * 5.0 + np.dot(self.c["use"], ~self.completed) * 3.5)
                self.done = True
        assert self.budget >= 0
        return self.observe(), self.done

    def result(self):
        ontime = self.comp_day <= self.c["due"]
        return dict(cost=float(self.cost), availability=float(self.service / max(self.service_total, 1e-9)),
                    ontime_high=float(ontime[self.is_hi].mean()), ontime_hubs=float(ontime[:self.n_hubs].mean()),
                    preventive_ratio=float(self.prev_rep / max(1, self.prev_rep + self.react_rep)),
                    zone_spread=float(np.mean(self.z_spreads)))

def civic_supervisor(obs):
    n = len(obs["last_report"]); est = np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)
    downstream = obs["deps"].astype(float).T @ obs["priority"]
    eff_p = obs["priority"] + 0.75 * downstream; rc = obs["effective_repair_cost"].astype(float)
    dtd = obs["deadline"] - obs["day"]
    e_av = (~obs["outage"]).astype(float) * (~obs["in_repair"]).astype(float)
    z_av = np.array([e_av[obs["zone"] == z].mean() for z in range(4)]); z_lag = z_av.max() - z_av[obs["zone"]]
    tight = 1.0 if (obs["budget"] / max(1, obs["days_left"])) < 5.0 else 0.0
    sc = np.full(1 + 2 * n, -1e6); sc[0] = 0.0
    sc[1:n + 1] = np.where((obs["age"] >= 5) & (est < 52) & (eff_p > 2.2), 0.35 * eff_p - 0.8, -1.0)
    imm = np.clip((38.0 - est) / 14.0, 0.0, 1.6)
    ov = np.where(obs["outage"], 2.0, 0.0) + imm
    du = np.where(~obs["completed"], np.where(dtd <= 0, 1.9, np.where(dtd <= 2, 1.25, np.where(dtd <= 4, 0.45, 0.0))), 0.0)
    sc[n + 1:] = (eff_p * (ov + 0.55 * du) + 1.5 * z_lag * np.maximum(obs["outage"], imm > 0.4)) / (rc ** (0.65 if tight else 0.45)) - 0.55
    return int(np.argmax(np.where(obs["legal"], sc, -np.inf)))

def civic_to_universal_graph(obs):
    n = len(obs["last_report"])
    est = np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)
    acts = np.flatnonzero(obs["legal"]).tolist()
    # Keep compact active subgraph: all hubs + facilities touched by legal actions
    touched = set(range(min(6, n)))
    for a in acts:
        if a > 0: touched.add((a - 1) % n)
    ent_ids = sorted(touched)
    id_to_pos = {i: pos for pos, i in enumerate(ent_ids)}
    E, K = len(ent_ids), len(acts); M = E + K
    nf = np.zeros((M, NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
    amask = np.zeros(M, dtype=bool)

    deps = obs["deps"].astype(np.float32)
    downstream = (deps.T @ obs["priority"]) / 6.0
    q75 = float(np.quantile(obs["priority"], 0.75))
    imminent = _sig((35.0 - est) / 4.5)
    e_av = (~obs["outage"]).astype(float) * (~obs["in_repair"]).astype(float) * (1.0 - 0.4 * imminent)
    z_m = np.array([e_av[obs["zone"] == z].mean() for z in range(4)])
    z_def = z_m.max() - z_m[obs["zone"]]
    rem = obs["days_left"] / 30.0
    bud = obs["budget"] / max(1, obs["budget_initial"])
    eff_rc = obs["effective_repair_cost"].astype(float)

    for pos, i in enumerate(ent_ids):
        dtd = obs["deadline"][i] - obs["day"]
        is_hi = 1.0 if (downstream[i] > 0 or obs["priority"][i] >= q75) else 0.0
        urg_due = is_hi * (0.0 if obs["completed"][i] else (1.0 if dtd <= 3 else 0.0) + (1.5 if dtd <= 1 else 0.0))
        prev_w = float((not obs["outage"][i]) and (est[i] <= 44.0)) * float(_sig((40.0 - est[i]) / 5.0))
        nf[pos] = [
            1.0, 0.0, est[i] / 100.0, max(0.0, 55.0 - est[i]) / 55.0 * obs["priority"][i] / 2.0,
            obs["priority"][i] / 3.0, obs["expected_wear"][i] / 5.0, float(obs["outage"][i]),
            downstream[i], urg_due / 2.5, min(obs["age"][i] / 8.0, 1.0), bud, rem, z_def[i], prev_w
        ]
    for ci, c in enumerate(ent_ids):
        for pi, p in enumerate(ent_ids):
            if deps[c, p]:
                ef[ci, pi, 0] = 1.0  # depends
                ef[pi, ci, 3] = 1.0  # hub supports child

    for k, a in enumerate(acts):
        idx = E + k; amask[idx] = True
        if a == 0:
            nf[idx] = [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, bud, rem, 0.0, 0.0]
        else:
            i = (a - 1) % n; is_rep = a > n
            pos = id_to_pos[i]
            dtd = obs["deadline"][i] - obs["day"]
            is_hi = 1.0 if (downstream[i] > 0 or obs["priority"][i] >= q75) else 0.0
            urg_due = is_hi * (0.0 if obs["completed"][i] else (1.0 if dtd <= 3 else 0.0) + (1.5 if dtd <= 1 else 0.0))
            prev_w = float((not obs["outage"][i]) and (est[i] <= 44.0)) * float(_sig((40.0 - est[i]) / 5.0))
            acost = (eff_rc[i] / 12.0) if is_rep else (1.0 / 12.0)
            imm = ((obs["priority"][i] + 2.0 * downstream[i]) * (100.0 - est[i]) / (100.0 * eff_rc[i])) if is_rep else (-0.2 + 0.1 * min(obs["age"][i] / 6.0, 1.0))
            nf[idx] = [
                0.0, 1.0, acost, max(0.0, 55.0 - est[i]) / 55.0 * obs["priority"][i] / 2.0,
                obs["priority"][i] / 3.0, 1.0 if is_rep else 0.0, float(obs["outage"][i]),
                downstream[i], urg_due / 2.5, 0.0, bud, rem, imm, prev_w
            ]
            ef[idx, pos, 1] = ef[pos, idx, 1] = 1.0 if is_rep else 0.35
    return nf, ef, amask, acts

# =============================================================================
# COLLECT BALANCED MULTI-DOMAIN DEVELOPMENT DATASET (STRICTLY DEV SEEDS ONLY!)
# =============================================================================
print("=== Collecting Multi-Domain Dev Dataset (Forge + Inventory + Civic Grid) ===", flush=True)
t_data0 = time.perf_counter()
samples_by_domain = {"forge": [], "inventory": [], "civic": []}

# 1) Forge dev (640 graphs, seeds 10001..10640 -> 1,920 samples, balanced with Inventory & Civic)
for s in range(10001, 10641):
    fw = ForgeWorld(s)
    for _ in range(fw.horizon):
        nf, ef, am, acts = fw.to_universal_graph()
        _, vals = fw.exact_action_values()
        best_a = max(acts, key=lambda a: vals[a])
        best_pos = int(np.flatnonzero(am)[acts.index(best_a)])
        samples_by_domain["forge"].append((nf, ef, am, best_pos))
        fw.step(best_a)

# 2) Inventory dev (48 random multi-regime profiles, seed 712104)
inv_rng = np.random.default_rng(712104)
for k in range(48):
    prof = inv_dev_profile(inv_rng, f"dev_{k}")
    pol_dp, _ = inv_exact_dp(prof)
    for ep in range(2):
        st = np.array(INV_INIT)
        for t in range(INV_H):
            nf, ef, am, acts = inv_to_universal_graph(prof, t, st)
            s_idx = int(st[0]) * (INV_MAX_STOCK + 1) + int(st[1])
            best_a = int(pol_dp[t, s_idx])
            best_pos = int(np.flatnonzero(am)[acts.index(best_a)])
            samples_by_domain["inventory"].append((nf, ef, am, best_pos))
            d = int(inv_rng.choice(len(INV_DEMANDS), p=prof["probs"][t]))
            st = np.maximum(st + INV_ACTIONS[best_a] - INV_DEMANDS[d], 0)

# 3) Civic Grid dev (24 campaigns, seeds 61001..61024 — strictly dev seeds!)
for j, s in enumerate(range(61001, 61025)):
    env = CivicEnv(civic_build_scenario(s, shifted=(j % 2 == 1)))
    while not env.done:
        obs = env.observe()
        nf, ef, am, acts = civic_to_universal_graph(obs)
        best_a = v2_teacher_sel(obs)
        if len(acts) > 1:
            best_pos = int(np.flatnonzero(am)[acts.index(best_a)])
            samples_by_domain["civic"].append((nf, ef, am, best_pos))
        env.step(best_a)

print({k: len(v) for k, v in samples_by_domain.items()}, f"collected in {time.perf_counter()-t_data0:.1f}s", flush=True)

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
        pm[b, :m] = True
        am[b, :m] = torch.from_numpy(a_i)
        tgt[b] = y_i
    return nf.to(DEVICE), ef.to(DEVICE), pm.to(DEVICE), am.to(DEVICE), tgt.to(DEVICE)

# =============================================================================
# TRAIN ONE SHARED UNIVERSAL GRAPH TRANSFORMER ACROSS ALL 3 DOMAINS TOGETHER
# =============================================================================
model = UniversalGraphTransformer(NODE_DIM, EDGE_DIM, d_model=96, n_heads=4, n_layers=3).to(DEVICE)
n_params = sum(p.numel() for p in model.parameters())
opt = torch.optim.AdamW(model.parameters(), lr=1.5e-3, weight_decay=1e-4)
EPOCHS = 45
STEPS_PER_EPOCH = 75  # balanced mini-batches: 16 Forge + 16 Inventory + 16 Civic = 48/step
sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=EPOCHS * STEPS_PER_EPOCH)

print(f"\n=== Training ONE Universal Graph Transformer ({n_params:,} params, ZERO domain heads) ===", flush=True)
t_tr0 = time.perf_counter()
tr_rng = np.random.default_rng(2026)
for ep in range(1, EPOCHS + 1):
    model.train()
    losses = []
    for _ in range(STEPS_PER_EPOCH):
        batch = []
        for dom in ("forge", "inventory", "civic"):
            pool = samples_by_domain[dom]
            idxs = tr_rng.integers(0, len(pool), size=16)
            batch.extend(pool[int(i)] for i in idxs)
        nf, ef, pm, am, tgt = collate_batch(batch)
        logits = model(nf, ef, pm, am)
        loss = F.cross_entropy(logits, tgt)
        opt.zero_grad(); loss.backward()
        nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step(); sched.step()
        losses.append(float(loss.item()))
    if ep in (1, 10, 20, 30, EPOCHS):
        print(f"  [Epoch {ep:02d}/{EPOCHS}] multi-domain loss = {np.mean(losses):.4f}", flush=True)
train_s = time.perf_counter() - t_tr0

# Freeze ONE single checkpoint BEFORE any held-out evaluation!
model.eval()
ckpt_path = OUT / "universal_graph_transformer_v3.pt"
torch.save({"state_dict": model.state_dict(), "params": n_params, "node_dim": NODE_DIM, "edge_dim": EDGE_DIM}, ckpt_path)
ckpt_sha = hashlib.sha256(ckpt_path.read_bytes()).hexdigest()
print(f"FROZEN SINGLE CHECKPOINT: {ckpt_path.name} | sha256={ckpt_sha[:12]} | train_s={train_s:.1f}s", flush=True)

@torch.no_grad()
def universal_predict(nf, ef, am, acts):
    t_nf = torch.from_numpy(nf).unsqueeze(0).to(DEVICE)
    t_ef = torch.from_numpy(ef).unsqueeze(0).to(DEVICE)
    t_pm = torch.ones((1, nf.shape[0]), dtype=torch.bool, device=DEVICE)
    t_am = torch.from_numpy(am).unsqueeze(0).to(DEVICE)
    logits = model(t_nf, t_ef, t_pm, t_am)[0]
    best_node = int(torch.argmax(logits).item())
    act_nodes = np.flatnonzero(am).tolist()
    return acts[act_nodes.index(best_node)]

def boot_ci(delta, seed=2026):
    r = np.random.default_rng(seed); a = np.asarray(delta)
    b = a[r.integers(0, len(a), (2000, len(a)))].mean(1)
    return float(a.mean()), float(np.quantile(b, 0.025)), float(np.quantile(b, 0.975)), 100.0 * float((a > 1e-9).mean())

# =============================================================================
# HELD-OUT EVALUATION — ALL 3 WORLDS WITH THE EXACT SAME FROZEN CHECKPOINT!
# =============================================================================
results = {"checkpoint_sha256": ckpt_sha, "params": n_params, "training_seconds": train_s, "worlds": {}}

# --- WORLD 1: FORGE WORLD (128 unseen graphs, seeds 20001..20128) ---
print("\n=== HELD-OUT WORLD 1: FORGE WORLD (128 Unseen Graphs, Seeds 20001..20128) ===", flush=True)
f_hold, f_greedy, f_univ = [], [], []
for s in range(20001, 20129):
    # HOLD
    fw = ForgeWorld(s)
    for _ in range(fw.horizon): fw.step(0)
    f_hold.append(fw.net_return())
    # 1-Step Greedy
    fw = ForgeWorld(s)
    for _ in range(fw.horizon):
        acts = fw.legal_actions(); cur = fw._eval_value(fw.avail)
        a = max(acts, key=lambda x: fw._eval_value(fw.step_sim(fw.avail, fw.used, x)[0]) - cur - fw.step_sim(fw.avail, fw.used, x)[2])
        fw.step(a)
    f_greedy.append(fw.net_return())
    # Frozen Universal GT
    fw = ForgeWorld(s)
    for _ in range(fw.horizon):
        nf, ef, am, acts = fw.to_universal_graph()
        fw.step(universal_predict(nf, ef, am, acts))
    f_univ.append(fw.net_return())

fm, flo, fhi, fwin = boot_ci(np.array(f_univ) - np.array(f_greedy))
print(f"  HOLD: {np.mean(f_hold):.3f} | 1-Step Greedy: {np.mean(f_greedy):.3f} | Universal GT: {np.mean(f_univ):.3f}")
print(f"  Universal GT vs 1-Step Greedy: +{fm:.3f} 95% CI [{flo:.3f}, {fhi:.3f}] | Win/Non-loss: {fwin:.1f}% wins")
results["worlds"]["forge_world_128"] = {
    "hold_mean": float(np.mean(f_hold)), "greedy_mean": float(np.mean(f_greedy)), "universal_gt_mean": float(np.mean(f_univ)),
    "delta_vs_greedy": fm, "ci_lo": flo, "ci_hi": fhi, "win_pct": fwin, "verdict": "PASS" if flo > 0 else "INCONCLUSIVE"
}

# --- WORLD 2: RETAIL INVENTORY (Blind Holdout B1-B6, seed 20261226, 128 eps/scen) ---
print("\n=== HELD-OUT WORLD 2: RETAIL INVENTORY (Blind B1-B6, Seed 20261226, 128 ep/scen) ===", flush=True)
blind_inv = inv_blind_profiles()
inv_g, inv_3d, inv_dp, inv_u = [], [], [], []
for idx_p, prof in enumerate(blind_inv):
    pol_1d = inv_lookahead(prof, 1); pol_3d = inv_lookahead(prof, 3); pol_dp, _ = inv_exact_dp(prof)
    rng = np.random.default_rng(np.random.SeedSequence([20261226, idx_p, 834]))
    draws = np.stack([rng.choice(len(INV_DEMANDS), size=128, p=prof["probs"][t]) for t in range(INV_H)], axis=1)
    # Precompute Universal GT table on this profile's states for fast exact evaluation
    for ep in range(128):
        for bucket, mode in [(inv_g, pol_1d), (inv_3d, pol_3d), (inv_dp, pol_dp), (inv_u, None)]:
            st = np.array(INV_INIT); cost = 0.0
            for t, d in enumerate(draws[ep]):
                s_idx = int(st[0]) * (INV_MAX_STOCK + 1) + int(st[1])
                if mode is None:
                    nf, ef, am, acts = inv_to_universal_graph(prof, t, st)
                    a = universal_predict(nf, ef, am, acts)
                else:
                    a = int(mode[t, s_idx])
                post = st + INV_ACTIONS[a]; dem = INV_DEMANDS[d]
                ns = np.maximum(post - dem, 0); sh = np.maximum(dem - post, 0)
                cost += float(INV_ACTIONS[a] @ INV_OC + ns @ INV_HC + sh @ INV_LC)
                st = ns
            bucket.append(cost)

im_g, ilo_g, ihi_g, iwin_g = boot_ci(np.array(inv_g) - np.array(inv_u))
im_3, ilo_3, ihi_3, iwin_3 = boot_ci(np.array(inv_3d) - np.array(inv_u))
print(f"  Greedy-1d: {np.mean(inv_g):.2f} | Receding-3d: {np.mean(inv_3d):.2f} | Exact DP: {np.mean(inv_dp):.2f} | Universal GT: {np.mean(inv_u):.2f}")
print(f"  Universal GT vs Greedy-1d: +{im_g:.3f} [{ilo_g:.3f}, {ihi_g:.3f}] ({iwin_g:.1f}% wins)")
print(f"  Universal GT vs Receding-3d: +{im_3:.3f} [{ilo_3:.3f}, {ihi_3:.3f}] ({iwin_3:.1f}% wins)")
results["worlds"]["retail_inventory_B1_B6"] = {
    "greedy_1d": float(np.mean(inv_g)), "receding_3d": float(np.mean(inv_3d)), "exact_dp": float(np.mean(inv_dp)),
    "universal_gt": float(np.mean(inv_u)),
    "savings_vs_greedy": im_g, "ci_lo_greedy": ilo_g, "savings_vs_3d": im_3, "ci_lo_3d": ilo_3,
    "verdict": "PASS" if (ilo_g > 0 and ilo_3 > 0) else ("PASS_VS_GREEDY_ONLY" if ilo_g > 0 else "FAIL")
}

# --- WORLD 3: CIVIC GRID SCALED-32 (Blind-64 71001..71064, 1.5x Surcharge) ---
print("\n=== HELD-OUT WORLD 3: CIVIC GRID SCALED-32 (Blind-64, Seeds 71001..71064, 1.5x Surcharge) ===", flush=True)
c_sup, c_v2, c_u = [], [], []
u_hi, u_hubs, u_prev, u_zsp = [], [], [], []
for j, s in enumerate(range(71001, 71065)):
    cfg = civic_build_scenario(s, shifted=(j % 2 == 1))
    # Supervisor
    env = CivicEnv(cfg)
    while not env.done: env.step(civic_supervisor(env.observe()))
    c_sup.append(env.result()["cost"])
    # Specialized V2
    env = CivicEnv(cfg)
    while not env.done: env.step(v2_teacher_sel(env.observe()))
    c_v2.append(env.result()["cost"])
    # Frozen Universal GT
    env = CivicEnv(cfg)
    while not env.done:
        obs = env.observe()
        nf, ef, am, acts = civic_to_universal_graph(obs)
        env.step(universal_predict(nf, ef, am, acts))
    ru = env.result()
    c_u.append(ru["cost"]); u_hi.append(ru["ontime_high"]); u_hubs.append(ru["ontime_hubs"])
    u_prev.append(ru["preventive_ratio"]); u_zsp.append(ru["zone_spread"])

cm_s, clo_s, chi_s, cwin_s = boot_ci(np.array(c_sup) - np.array(c_u))
cm_v, clo_v, chi_v, cwin_v = boot_ci(np.array(c_v2) - np.array(c_u))
print(f"  Supervisor: {np.mean(c_sup):.1f} | Specialized V2: {np.mean(c_v2):.1f} | Universal GT: {np.mean(c_u):.1f}")
print(f"  Universal GT vs Supervisor: +{cm_s:.1f} [{clo_s:.1f}, {chi_s:.1f}] ({cwin_s:.1f}% wins)")
print(f"  Universal GT SLAs: high_prio_ontime={100*np.mean(u_hi):.1f}% | hubs={100*np.mean(u_hubs):.1f}% | prev={100*np.mean(u_prev):.1f}% | z_spread={np.mean(u_zsp):.3f}")
results["worlds"]["civic_grid_scaled32_64"] = {
    "supervisor_cost": float(np.mean(c_sup)), "specialized_v2_cost": float(np.mean(c_v2)),
    "universal_gt_cost": float(np.mean(c_u)),
    "savings_vs_supervisor": cm_s, "ci_lo_supervisor": clo_s, "win_pct_supervisor": cwin_s,
    "ontime_high_pct": float(100 * np.mean(u_hi)), "ontime_hubs_pct": float(100 * np.mean(u_hubs)),
    "preventive_ratio_pct": float(100 * np.mean(u_prev)), "zone_spread": float(np.mean(u_zsp)),
    "verdict": "PASS" if clo_s > 0 else "FAIL"
}

(OUT / "universal_gt_v3_results.json").write_text(json.dumps(results, indent=2))
print("\n=== ALL 3 WORLDS COMPLETE ===")
print(json.dumps(results, indent=2))
