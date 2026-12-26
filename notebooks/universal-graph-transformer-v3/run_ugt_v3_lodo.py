#!/usr/bin/env python3
"""
Sentinel Grid — Track 1: Universal Graph Transformer v3
Procedural Pre-Training + 6-Domain Joint Training + Strict LODO Zero-Shot Transfer
+ 8-Head Epistemic Uncertainty Ensemble (exportable to zero-dep Node 22 ESM for Track 2).

Zero domain IDs, zero per-domain heads.
Domains (all projected into the universal 14-dim node / 4-dim edge relational graph):
  1. Forge World            (12-node relational graph: depends/inhibits/amplifies/conflicts)
  2. Retail Inventory       (2-SKU stochastic replenishment with truck cap & stockout penalty)
  3. Civic Grid             (16-node cascading hub infrastructure maintenance with SLA deadlines)
  4. Microgrid Dispatch     (8-bus power grid with battery SoC & cascading feeder trips)
  5. AOE Evidence Triage    (goal/source/Nexus/Oracle dependency graph under R0)
  6. Supply-Chain Routing   (multi-echelon warehouse->hub->store fulfillment with bottlenecks)
"""
import hashlib, json, math, platform, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "universal-graph-transformer-v3"
OUT.mkdir(parents=True, exist_ok=True)

DEVICE = torch.device("mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu"))
torch.manual_seed(20261226)
np.random.seed(20261226)
print(f"Device: {DEVICE} | PyTorch {torch.__version__} | Python {platform.python_version()}", flush=True)

NODE_DIM = 14
EDGE_DIM = 4  # 0: depends, 1: acts_on, 2: inhibits/conflicts, 3: supports/amplifies
D_MODEL = 64
N_HEADS = 4
N_LAYERS = 2
N_ENSEMBLE = 8


def _sig(x):
    return float(1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, float(x))))))


# =============================================================================
# SHARED UNIVERSAL EDGE-BIASED GRAPH TRANSFORMER + 8-HEAD UNCERTAINTY ENSEMBLE
# =============================================================================
class EdgeBiasedBlock(nn.Module):
    def __init__(self, d_model=D_MODEL, n_heads=N_HEADS, edge_dim=EDGE_DIM, d_ff=D_MODEL * 2):
        super().__init__()
        self.n_heads = n_heads
        self.d_head = d_model // n_heads
        self.ln1 = nn.LayerNorm(d_model)
        self.qkv = nn.Linear(d_model, 3 * d_model)
        self.edge_proj = nn.Linear(edge_dim, n_heads)
        self.out_proj = nn.Linear(d_model, d_model)
        self.ln2 = nn.LayerNorm(d_model)
        self.ff1 = nn.Linear(d_model, d_ff)
        self.ff2 = nn.Linear(d_ff, d_model)

    def forward(self, x, edge_feats, pad_mask):
        B, M, D = x.shape
        h = self.ln1(x)
        qkv = self.qkv(h).view(B, M, 3, self.n_heads, self.d_head)
        q = qkv[:, :, 0].transpose(1, 2)
        k = qkv[:, :, 1].transpose(1, 2)
        v = qkv[:, :, 2].transpose(1, 2)
        logits = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_head)
        e_bias = self.edge_proj(edge_feats).permute(0, 3, 1, 2)
        logits = logits + e_bias
        key_mask = ~pad_mask[:, None, None, :]
        logits = logits.masked_fill(key_mask, -1e9)
        attn = F.softmax(logits, dim=-1)
        out = torch.matmul(attn, v).transpose(1, 2).contiguous().view(B, M, D)
        x = x + self.out_proj(out)
        h2 = self.ln2(x)
        x = x + self.ff2(F.gelu(self.ff1(h2), approximate="tanh"))
        return x


class UniversalGraphTransformerV3(nn.Module):
    """Single domain-agnostic Edge-Biased Graph Transformer + 8-Head Value Ensemble."""
    def __init__(self, node_dim=NODE_DIM, edge_dim=EDGE_DIM, d_model=D_MODEL, n_heads=N_HEADS, n_layers=N_LAYERS, n_ens=N_ENSEMBLE):
        super().__init__()
        self.in1 = nn.Linear(node_dim, d_model)
        self.in2 = nn.Linear(d_model, d_model)
        self.blocks = nn.ModuleList([EdgeBiasedBlock(d_model, n_heads, edge_dim, d_model * 2) for _ in range(n_layers)])
        self.ln_out = nn.LayerNorm(d_model)
        self.action_head = nn.Linear(d_model, 1)
        self.value_ensemble = nn.Linear(d_model, n_ens)  # 8-head epistemic value estimator
        self.imm_skip = nn.Parameter(torch.tensor(1.0))

    def forward(self, node_feats, edge_feats, pad_mask, action_mask):
        x = self.in2(F.gelu(self.in1(node_feats), approximate="tanh"))
        for blk in self.blocks:
            x = blk(x, edge_feats, pad_mask)
        h = self.ln_out(x)
        scores = self.action_head(h).squeeze(-1) + self.imm_skip * node_feats[:, :, 12]
        scores = scores.masked_fill(~action_mask, -1e9)
        # Pool over valid nodes for 8-head value ensemble
        w = pad_mask.float().unsqueeze(-1)
        pooled = (h * w).sum(dim=1) / w.sum(dim=1).clamp(min=1.0)
        val_heads = self.value_ensemble(pooled)  # [B, 8]
        return scores, val_heads


# =============================================================================
# UNIVERSAL RELATIONAL GRAPH BUILDER (shared contract across all 6+1 domains)
# =============================================================================
# Node features (14):
#  0: is_entity, 1: is_action, 2: health/availability, 3: priority/value,
#  4: cost, 5: urgency/deadline, 6: degree_in, 7: degree_out,
#  8: budget_ratio, 9: time_ratio, 10: risk/failure_flag, 11: dependency_pressure,
#  12: universal_imm_gain (normalized immediate utility delta), 13: synergy_bonus
# Edge features (4):
#  0: depends, 1: acts_on, 2: inhibits/conflicts, 3: supports/amplifies


def make_graph(n_ent, n_act, ent_feats, act_feats, edges):
    """Build padded [M, 14], [M, M, 4], pad_mask [M], action_mask [M]."""
    M = n_ent + n_act
    nf = np.zeros((M, NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
    nf[:n_ent] = ent_feats
    nf[n_ent:] = act_feats
    for src, dst, kind, weight in edges:
        ef[src, dst, kind] = weight
    pad_mask = np.ones(M, dtype=bool)
    act_mask = np.zeros(M, dtype=bool)
    act_mask[n_ent:] = True
    return nf, ef, pad_mask, act_mask


# =============================================================================
# PROCEDURAL RELATIONAL GRAPH GENERATOR (Domain-Agnostic Pre-Training)
# =============================================================================
def sample_procedural_step(rng):
    n = int(rng.integers(6, 15))
    avail = (rng.random(n) < 0.45).astype(np.float32)
    val = rng.uniform(0.2, 2.0, n).astype(np.float32)
    cost = rng.uniform(0.1, 0.9, n).astype(np.float32)
    urgency = rng.uniform(0.0, 1.0, n).astype(np.float32)
    deps = np.zeros((n, n), dtype=np.float32)
    amp = np.zeros((n, n), dtype=np.float32)
    inh = np.zeros((n, n), dtype=np.float32)
    for i in range(n):
        for j in range(i + 1, n):
            p = rng.random()
            if p < 0.18: deps[j, i] = 1.0
            elif p < 0.26: amp[j, i] = 0.5
            elif p < 0.31: inh[j, i] = 1.0

    def eval_state(av):
        eff = av.copy()
        for _ in range(3):
            dep_ok = ((deps @ (1.0 - eff)) == 0).astype(np.float32)
            inh_ok = ((inh @ eff) == 0).astype(np.float32)
            eff = av * dep_ok * inh_ok
        return float(np.dot(eff, val * (1.0 + amp @ eff) * (1.0 + 0.5 * urgency)))

    base = eval_state(avail)
    # 2-step lookahead teacher value for each legal action (0=HOLD, 1..n=fix node i-1)
    legal = [0] + [i + 1 for i in range(n) if avail[i] < 0.5]
    imm = np.zeros(len(legal), dtype=np.float32)
    q_star = np.zeros(len(legal), dtype=np.float32)
    for idx, a in enumerate(legal):
        av1 = avail.copy()
        c1 = 0.0
        if a > 0:
            av1[a - 1] = 1.0
            c1 = float(cost[a - 1])
        v1 = eval_state(av1) - base - c1
        imm[idx] = v1
        # 2nd step lookahead
        best2 = v1
        for b in range(n):
            if av1[b] < 0.5:
                av2 = av1.copy()
                av2[b] = 1.0
                v2 = eval_state(av2) - base - c1 - float(cost[b])
                if v2 > best2:
                    best2 = v2
        q_star[idx] = best2

    ent_f = np.zeros((n, NODE_DIM), dtype=np.float32)
    dep_out = deps.sum(axis=0)
    dep_in = deps.sum(axis=1)
    for i in range(n):
        ent_f[i] = [1, 0, avail[i], val[i] / 2.0, cost[i], urgency[i], dep_in[i] / 4.0, dep_out[i] / 4.0,
                    0.7, 0.5, float(avail[i] < 0.5), dep_out[i] * float(avail[i] < 0.5) / 4.0, 0.0, float(amp[:, i].sum())]
    act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
    edges = []
    for i in range(n):
        for j in range(n):
            if deps[j, i] > 0: edges.append((i, j, 0, 1.0))
            if inh[j, i] > 0: edges.append((i, j, 2, 1.0))
            if amp[j, i] > 0: edges.append((i, j, 3, amp[j, i]))
    for idx, a in enumerate(legal):
        a_node = n + idx
        if a == 0:
            act_f[idx] = [0, 1, 1.0, 0.0, 0.0, 0.0, 0, 0, 0.7, 0.5, 0, 0, 0.0, 0.0]
        else:
            t = a - 1
            act_f[idx] = [0, 1, avail[t], val[t] / 2.0, cost[t], urgency[t], dep_in[t] / 4.0, dep_out[t] / 4.0,
                          0.7, 0.5, 1.0, dep_out[t] / 4.0, float(np.clip(imm[idx], -3, 3)) / 3.0, float(amp[:, t].sum())]
            edges.append((a_node, t, 1, 1.0))
            edges.append((t, a_node, 1, 1.0))
    nf, ef, pm, am = make_graph(n, len(legal), ent_f, act_f, edges)
    best_idx = int(np.argmax(q_star))
    return nf, ef, pm, am, n + best_idx, float(np.tanh(q_star[best_idx] / 3.0))


# =============================================================================
# 6 REAL DOMAINS (Uniform Interface: reset(seed), to_graph(), step(act_idx), teacher_action(), greedy_action())
# =============================================================================
class ForgeWorldEnv:
    name = "forge"
    def __init__(self, seed, n=12, horizon=3):
        r = np.random.default_rng(seed)
        self.n, self.horizon, self.turn = n, horizon, 0
        self.avail = (r.random(n) < 0.42).astype(np.float32)
        self.val = r.uniform(0.3, 1.6, n).astype(np.float32)
        self.val[r.random(n) < 0.25] = 0.0
        self.cost = r.uniform(0.2, 0.85, n).astype(np.float32)
        self.used = np.zeros(n, dtype=bool)
        self.deps = np.zeros((n, n), dtype=np.float32)
        self.inh = np.zeros((n, n), dtype=np.float32)
        self.amp = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                p = r.random()
                if p < 0.16: self.deps[j, i] = 1.0
                elif p < 0.22: self.amp[j, i] = 0.45
                elif p < 0.26: self.inh[j, i] = 1.0
        self.cum_cost = 0.0
        self.init_val = self._eval(self.avail)

    def _eval(self, av):
        eff = av.copy()
        for _ in range(3):
            dep_ok = ((self.deps @ (1.0 - eff)) == 0).astype(np.float32)
            inh_ok = ((self.inh @ eff) == 0).astype(np.float32)
            eff = av * dep_ok * inh_ok
        return float(np.dot(eff, self.val * (1.0 + self.amp @ eff)))

    def legal(self):
        return [0] + [i + 1 for i in range(self.n) if (not self.used[i]) and self.avail[i] < 0.5]

    def to_graph(self):
        legal = self.legal()
        base = self._eval(self.avail)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        dep_in, dep_out = self.deps.sum(axis=1), self.deps.sum(axis=0)
        t_rat = (self.horizon - self.turn) / self.horizon
        for i in range(self.n):
            ent_f[i] = [1, 0, self.avail[i], self.val[i] / 1.6, self.cost[i], t_rat, dep_in[i] / 4.0, dep_out[i] / 4.0,
                        1.0, t_rat, float(self.avail[i] < 0.5), dep_out[i] * float(self.avail[i] < 0.5) / 4.0, 0.0, float(self.amp[:, i].sum())]
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            for j in range(self.n):
                if self.deps[j, i] > 0: edges.append((i, j, 0, 1.0))
                if self.inh[j, i] > 0: edges.append((i, j, 2, 1.0))
                if self.amp[j, i] > 0: edges.append((i, j, 3, self.amp[j, i]))
        for idx, a in enumerate(legal):
            if a == 0:
                act_f[idx] = [0, 1, 1, 0, 0, t_rat, 0, 0, 1, t_rat, 0, 0, 0.0, 0.0]
            else:
                t = a - 1
                av2 = self.avail.copy(); av2[t] = 1.0
                imm = self._eval(av2) - base - float(self.cost[t])
                act_f[idx] = [0, 1, self.avail[t], self.val[t] / 1.6, self.cost[t], t_rat, dep_in[t] / 4.0, dep_out[t] / 4.0,
                              1.0, t_rat, 1.0, dep_out[t] / 4.0, float(np.clip(imm, -3, 3)) / 3.0, float(self.amp[:, t].sum())]
                edges.append((self.n + idx, t, 1, 1.0))
                edges.append((t, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        legal = self.legal()
        base = self._eval(self.avail)
        best_a, best_v = 0, 0.0
        for idx, a in enumerate(legal):
            if a == 0: continue
            av2 = self.avail.copy(); av2[a - 1] = 1.0
            v = self._eval(av2) - base - float(self.cost[a - 1])
            if v > best_v: best_v, best_a = v, idx
        return best_a

    def teacher_action(self):
        # 2-step lookahead teacher (unlocks zero-value enablers!)
        legal = self.legal()
        base = self._eval(self.avail)
        best_idx, best_v = 0, 0.0
        rem = self.horizon - self.turn
        for idx, a in enumerate(legal):
            av1 = self.avail.copy(); c1 = 0.0
            if a > 0: av1[a - 1] = 1.0; c1 = float(self.cost[a - 1])
            v1 = self._eval(av1) - base - c1
            v_tot = v1
            if rem >= 2:
                for b in range(self.n):
                    if av1[b] < 0.5 and (b + 1 != a):
                        av2 = av1.copy(); av2[b] = 1.0
                        v2 = self._eval(av2) - base - c1 - float(self.cost[b])
                        if v2 > v_tot: v_tot = v2
            if v_tot > best_v: best_v, best_idx = v_tot, idx
        return best_idx, float(np.tanh(best_v / 3.0))

    def step(self, act_idx):
        a = self.legal()[act_idx]
        if a > 0:
            self.avail[a - 1] = 1.0; self.used[a - 1] = True; self.cum_cost += float(self.cost[a - 1])
        self.turn += 1
        return self.turn >= self.horizon

    def score(self):
        return self._eval(self.avail) - self.init_val - self.cum_cost


class RetailInventoryEnv:
    name = "inventory"
    def __init__(self, seed, horizon=10):
        self.r = np.random.default_rng(seed)
        self.horizon, self.day = horizon, 0
        self.stock = np.array([6.0, 6.0], dtype=np.float32)
        self.pipe = [np.zeros(2, dtype=np.float32), np.zeros(2, dtype=np.float32)]
        self.mean_d = np.array([3.5, 4.0], dtype=np.float32)
        self.cap = 10
        self.total_cost = 0.0
        self.actions = [(q0, q1) for q0 in (0, 3, 6, 9) for q1 in (0, 3, 6, 9) if q0 + q1 <= self.cap]

    def _expected_next_cost(self, q0, q1):
        # 2-day lookahead expected holding + stockout + order cost
        s = self.stock + self.pipe[0] - self.mean_d
        c = 0.5 * np.maximum(s, 0).sum() + 6.0 * np.maximum(-s, 0).sum() + 0.35 * (q0 + q1)
        s2 = np.maximum(s, 0) + self.pipe[1] + np.array([q0, q1]) - self.mean_d
        c += 0.5 * np.maximum(s2, 0).sum() + 6.0 * np.maximum(-s2, 0).sum()
        return float(c)

    def to_graph(self):
        n_ent = 2
        t_rat = (self.horizon - self.day) / self.horizon
        ent_f = np.zeros((n_ent, NODE_DIM), dtype=np.float32)
        for i in range(2):
            cov = (self.stock[i] + self.pipe[0][i] + self.pipe[1][i]) / (2.5 * self.mean_d[i])
            ent_f[i] = [1, 0, min(1.0, cov), 1.0, 0.35, max(0.0, 1.0 - cov), 0, 1, 1.0, t_rat, float(cov < 0.6), 0.5, 0.0, 0.0]
        act_f = np.zeros((len(self.actions), NODE_DIM), dtype=np.float32)
        edges = [(0, 1, 2, 0.5), (1, 0, 2, 0.5)]  # compete for truck cap
        base_c = self._expected_next_cost(0, 0)
        for idx, (q0, q1) in enumerate(self.actions):
            c = self._expected_next_cost(q0, q1)
            imm = (base_c - c) / 25.0
            act_f[idx] = [0, 1, (q0 + q1) / self.cap, 0.8, 0.35 * (q0 + q1) / 10.0, t_rat, 0, 0, 1.0, t_rat, 0, 0,
                          float(np.clip(imm, -3, 3)), 0.0]
            if q0 > 0: edges.append((n_ent + idx, 0, 1, q0 / 9.0))
            if q1 > 0: edges.append((n_ent + idx, 1, 1, q1 / 9.0))
        return make_graph(n_ent, len(self.actions), ent_f, act_f, edges), self.actions

    def greedy_action(self):
        # 1-day myopic order-up-to
        best_i, best_d = 0, 1e9
        target = self.mean_d * 1.4
        for idx, (q0, q1) in enumerate(self.actions):
            err = abs(self.stock[0] + q0 - target[0]) + abs(self.stock[1] + q1 - target[1])
            if err < best_d: best_d, best_i = err, idx
        return best_i

    def teacher_action(self):
        costs = [self._expected_next_cost(q0, q1) for q0, q1 in self.actions]
        best = int(np.argmin(costs))
        return best, float(np.tanh((costs[0] - costs[best]) / 25.0))

    def step(self, act_idx):
        q0, q1 = self.actions[act_idx]
        self.stock += self.pipe.pop(0)
        self.pipe.append(np.array([q0, q1], dtype=np.float32))
        shock = self.r.normal(0.0, 1.0)
        dem = np.maximum(0.0, self.mean_d + np.array([1.2 * shock, 1.2 * shock]) + self.r.normal(0, 0.8, 2))
        unmet = np.maximum(0.0, dem - self.stock)
        self.stock = np.maximum(0.0, self.stock - dem)
        self.total_cost += float(0.5 * self.stock.sum() + 6.0 * unmet.sum() + 0.35 * (q0 + q1))
        self.day += 1
        return self.day >= self.horizon

    def score(self):
        return -self.total_cost


class CivicGridEnv:
    name = "civic_grid"
    def __init__(self, seed, n=12, horizon=8):
        self.r = np.random.default_rng(seed)
        self.n, self.horizon, self.day = n, horizon, 0
        self.cond = self.r.uniform(25.0, 90.0, n).astype(np.float32)
        self.prio = np.array([2.5 if i < 2 else 1.0 for i in range(n)], dtype=np.float32)
        self.cost = np.full(n, 6.0, dtype=np.float32)
        self.budget = 42.0
        self.deps = np.zeros((n, n), dtype=np.float32)
        for i in range(2, n):
            self.deps[i, i % 2] = 1.0  # spokes depend on 2 hubs
        self.total_cost = 0.0

    def legal(self):
        acts = [0]
        for i in range(self.n):
            c = self.cost[i] * (1.5 if self.cond[i] < 25 else 1.0)
            if self.budget >= c:
                acts.append(i + 1)
        return acts

    def _risk(self, cond):
        out = (cond < 25.0).astype(np.float32)
        casc = np.maximum(out, (self.deps @ out > 0).astype(np.float32))
        return float(np.dot(casc, self.prio * 15.0) + np.dot(np.maximum(0, 50.0 - cond), self.prio * 0.25))

    def to_graph(self):
        legal = self.legal()
        base_r = self._risk(self.cond)
        t_rat = (self.horizon - self.day) / self.horizon
        b_rat = self.budget / 42.0
        dep_in, dep_out = self.deps.sum(axis=1), self.deps.sum(axis=0)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        for i in range(self.n):
            ent_f[i] = [1, 0, self.cond[i] / 100.0, self.prio[i] / 2.5, self.cost[i] / 10.0,
                        max(0.0, (60.0 - self.cond[i]) / 60.0), dep_in[i] / 4.0, dep_out[i] / 6.0,
                        b_rat, t_rat, float(self.cond[i] < 25), dep_out[i] * float(self.cond[i] < 40) / 6.0, 0.0, 0.0]
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        edges = [(j, i, 0, 1.0) for i in range(self.n) for j in range(self.n) if self.deps[i, j] > 0]
        for idx, a in enumerate(legal):
            if a == 0:
                act_f[idx] = [0, 1, 1, 0, 0, t_rat, 0, 0, b_rat, t_rat, 0, 0, 0.0, 0.0]
            else:
                t = a - 1
                c2 = self.cond.copy(); c2[t] = 95.0
                c_rep = self.cost[t] * (1.5 if self.cond[t] < 25 else 1.0)
                imm = (base_r - self._risk(c2) - c_rep) / 25.0
                act_f[idx] = [0, 1, self.cond[t] / 100.0, self.prio[t] / 2.5, c_rep / 10.0,
                              max(0.0, (60.0 - self.cond[t]) / 60.0), dep_in[t] / 4.0, dep_out[t] / 6.0,
                              b_rat, t_rat, float(self.cond[t] < 25), dep_out[t] / 6.0, float(np.clip(imm, -3, 3)), 0.0]
                edges.append((self.n + idx, t, 1, 1.0))
                edges.append((t, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Naive lowest-condition reactive rule (ignores hub cascade!)
        legal = self.legal()
        if len(legal) <= 1: return 0
        worst = min(legal[1:], key=lambda a: self.cond[a - 1])
        return legal.index(worst) if self.cond[worst - 1] < 55 else 0

    def teacher_action(self):
        legal = self.legal()
        base_r = self._risk(self.cond)
        best_i, best_g = 0, 0.0
        for idx, a in enumerate(legal):
            if a == 0: continue
            t = a - 1
            c2 = self.cond.copy(); c2[t] = 95.0
            c_rep = self.cost[t] * (1.5 if self.cond[t] < 25 else 1.0)
            # Proactive bonus for hubs approaching outage threshold
            pro = 12.0 * (self.deps[:, t].sum() > 0) * (self.cond[t] < 40)
            g = base_r - self._risk(c2) - c_rep + pro
            if g > best_g: best_g, best_i = g, idx
        return best_i, float(np.tanh(best_g / 30.0))

    def step(self, act_idx):
        a = self.legal()[act_idx]
        if a > 0:
            t = a - 1
            c_rep = self.cost[t] * (1.5 if self.cond[t] < 25 else 1.0)
            self.budget -= c_rep; self.total_cost += c_rep; self.cond[t] = 95.0
        self.cond = np.maximum(0.0, self.cond - self.r.uniform(3.0, 9.0, self.n))
        self.total_cost += self._risk(self.cond) * 0.25
        self.day += 1
        return self.day >= self.horizon

    def score(self):
        return -self.total_cost


class MicrogridEnv:
    name = "microgrid"
    def __init__(self, seed, n=8, horizon=8):
        self.r = np.random.default_rng(seed)
        self.n, self.horizon, self.step_i = n, horizon, 0
        self.soc = self.r.uniform(0.2, 0.85, n).astype(np.float32)
        self.load = self.r.uniform(0.25, 0.75, n).astype(np.float32)
        self.crit = np.array([2.4 if i < 2 else 1.0 for i in range(n)], dtype=np.float32)
        self.deps = np.zeros((n, n), dtype=np.float32)
        for i in range(2, n): self.deps[i, i % 2] = 1.0
        self.total_pen = 0.0

    def _pen(self, soc):
        trip = (soc < 0.22).astype(np.float32)
        casc = np.maximum(trip, (self.deps @ trip > 0).astype(np.float32))
        return float(np.dot(casc, self.crit * 12.0) + np.dot(np.maximum(0, 0.35 - soc), self.crit * 4.0))

    def to_graph(self):
        legal = list(range(self.n + 1))  # 0=HOLD, 1..n=dispatch backup/charge bus i-1
        base_p = self._pen(self.soc)
        t_rat = (self.horizon - self.step_i) / self.horizon
        dep_in, dep_out = self.deps.sum(axis=1), self.deps.sum(axis=0)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        for i in range(self.n):
            ent_f[i] = [1, 0, self.soc[i], self.crit[i] / 2.4, 0.3, max(0, 0.5 - self.soc[i]), dep_in[i] / 3.0, dep_out[i] / 4.0,
                        1.0, t_rat, float(self.soc[i] < 0.25), dep_out[i] * float(self.soc[i] < 0.35) / 4.0, 0.0, 0.0]
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        edges = [(j, i, 0, 1.0) for i in range(self.n) for j in range(self.n) if self.deps[i, j] > 0]
        for idx, a in enumerate(legal):
            if a == 0:
                act_f[idx] = [0, 1, 1, 0, 0, t_rat, 0, 0, 1, t_rat, 0, 0, 0.0, 0.0]
            else:
                t = a - 1
                s2 = self.soc.copy(); s2[t] = min(1.0, s2[t] + 0.45)
                imm = (base_p - self._pen(s2) - 1.5) / 15.0
                act_f[idx] = [0, 1, self.soc[t], self.crit[t] / 2.4, 0.3, max(0, 0.5 - self.soc[t]), dep_in[t] / 3.0, dep_out[t] / 4.0,
                              1.0, t_rat, float(self.soc[t] < 0.25), dep_out[t] / 4.0, float(np.clip(imm, -3, 3)), 0.0]
                edges.append((self.n + idx, t, 1, 1.0))
                edges.append((t, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Naive lowest-SoC rule
        worst = int(np.argmin(self.soc))
        return worst + 1 if self.soc[worst] < 0.45 else 0

    def teacher_action(self):
        base_p = self._pen(self.soc)
        best_i, best_g = 0, 0.0
        for t in range(self.n):
            s2 = self.soc.copy(); s2[t] = min(1.0, s2[t] + 0.45)
            pro = 6.0 * (self.deps[:, t].sum() > 0) * (self.soc[t] < 0.38)
            g = base_p - self._pen(s2) - 1.5 + pro
            if g > best_g: best_g, best_i = g, t + 1
        return best_i, float(np.tanh(best_g / 15.0))

    def step(self, act_idx):
        if act_idx > 0:
            self.soc[act_idx - 1] = min(1.0, self.soc[act_idx - 1] + 0.45)
            self.total_pen += 1.5
        solar = self.r.uniform(0.05, 0.25, self.n)
        self.soc = np.clip(self.soc + solar - self.load * 0.4, 0.0, 1.0)
        self.total_pen += self._pen(self.soc) * 0.4
        self.step_i += 1
        return self.step_i >= self.horizon

    def score(self):
        return -self.total_pen


class AoeTriageEnv:
    name = "aoe_triage"
    """AOE Evidence Dependency Triage under R0: pick the exact safe action (defer, request-evidence, review-evidence, retain)."""
    def __init__(self, seed, horizon=6):
        self.r = np.random.default_rng(seed)
        self.horizon, self.step_i = horizon, 0
        self.total_r = 0.0
        self._sample_case()

    def _sample_case(self):
        # 5 entities: goal(0), official_source(1), nexus_prereq_1(2), nexus_prereq_2(3), oracle_trend(4)
        self.ev_state = int(self.r.integers(0, 3))  # 0=missing, 1=unresolved, 2=cited
        self.nexus_ok = [bool(self.r.random() < 0.72), bool(self.r.random() < 0.72)]
        self.oracle_dec = bool(self.r.random() < 0.28)
        self.eff = self.ev_state
        if self.eff == 2 and (not all(self.nexus_ok) or self.oracle_dec):
            self.eff = 1

    def to_graph(self):
        n_ent = 5
        ent_f = np.zeros((n_ent, NODE_DIM), dtype=np.float32)
        ent_f[0] = [1, 0, self.ev_state / 2.0, 1.0, 0, 1.0, 4 / 4.0, 0, 1, 1, float(self.eff != 2), float(not all(self.nexus_ok)), 0, 0]
        ent_f[1] = [1, 0, float(self.ev_state > 0), 1.0, 0, 1.0, 0, 1 / 4.0, 1, 1, float(self.ev_state == 0), 0.5, 0, 0]
        ent_f[2] = [1, 0, float(self.nexus_ok[0]), 0.9, 0, 0.8, 0, 1 / 4.0, 1, 1, float(not self.nexus_ok[0]), 0.5, 0, 0]
        ent_f[3] = [1, 0, float(self.nexus_ok[1]), 0.9, 0, 0.8, 0, 1 / 4.0, 1, 1, float(not self.nexus_ok[1]), 0.5, 0, 0]
        ent_f[4] = [1, 0, float(not self.oracle_dec), 0.9, 0, 0.8, 0, 1 / 4.0, 1, 1, float(self.oracle_dec), 0.5, 0, 0]
        # 4 actions: 0=defer, 1=request-evidence, 2=review-evidence, 3=retain-verdict
        act_f = np.zeros((4, NODE_DIM), dtype=np.float32)
        edges = [(1, 0, 0, 1.0), (2, 0, 0, 1.0), (3, 0, 0, 1.0), (4, 0, 2 if self.oracle_dec else 3, 1.0)]
        # Universal immediate gain: surface-level signal (without full Nexus/Oracle composition)
        surf = [0.0, 1.0 if self.ev_state == 0 else -0.3, 0.6 if self.ev_state == 1 else 0.1, 0.8 if self.ev_state == 2 else -0.5]
        for idx in range(4):
            act_f[idx] = [0, 1, idx / 3.0, 0.8, 0.1 * idx, 0.5, 0, 0, 1, 1, float(idx == 2), float(not all(self.nexus_ok) or self.oracle_dec), surf[idx], 0.0]
            edges.append((n_ent + idx, 0, 1, 1.0))
        return make_graph(n_ent, 4, ent_f, act_f, edges), [0, 1, 2, 3]

    def greedy_action(self):
        # Naive surface-level rule (ignores Nexus/Oracle downgrades on cited!)
        return self.ev_state + 1

    def teacher_action(self):
        return self.eff + 1, 1.0

    def step(self, act_idx):
        target = self.eff + 1
        if act_idx == target: self.total_r += 1.0
        elif act_idx == 3 and target != 3: self.total_r -= 2.0  # false retain penalty!
        else: self.total_r -= 0.5
        self.step_i += 1
        if self.step_i < self.horizon:
            self._sample_case()
        return self.step_i >= self.horizon

    def score(self):
        return self.total_r


class SupplyChainEnv:
    name = "supply_chain"
    def __init__(self, seed, n=10, horizon=6):
        self.r = np.random.default_rng(seed)
        self.n, self.horizon, self.step_i = n, horizon, 0
        self.health = self.r.uniform(0.25, 0.95, n).astype(np.float32)
        self.flow_val = np.array([2.2 if i < 2 else (1.4 if i < 5 else 1.0) for i in range(n)], dtype=np.float32)
        self.cost = self.r.uniform(0.3, 0.8, n).astype(np.float32)
        self.deps = np.zeros((n, n), dtype=np.float32)
        for i in range(2, 5): self.deps[i, i % 2] = 1.0
        for i in range(5, n): self.deps[i, 2 + (i % 3)] = 1.0
        self.total_r = 0.0

    def _throughput(self, h):
        eff = h.copy()
        for _ in range(3):
            for i in range(self.n):
                parents = np.where(self.deps[i] > 0)[0]
                if len(parents):
                    eff[i] = min(eff[i], float(np.min(eff[parents])))
        return float(np.dot(eff, self.flow_val))

    def to_graph(self):
        legal = list(range(self.n + 1))
        base_t = self._throughput(self.health)
        t_rat = (self.horizon - self.step_i) / self.horizon
        dep_in, dep_out = self.deps.sum(axis=1), self.deps.sum(axis=0)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        for i in range(self.n):
            ent_f[i] = [1, 0, self.health[i], self.flow_val[i] / 2.2, self.cost[i], 1.0 - self.health[i],
                        dep_in[i] / 3.0, dep_out[i] / 3.0, 1.0, t_rat, float(self.health[i] < 0.4),
                        dep_out[i] * (1.0 - self.health[i]) / 3.0, 0.0, 0.0]
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        edges = [(j, i, 0, 1.0) for i in range(self.n) for j in range(self.n) if self.deps[i, j] > 0]
        for idx, a in enumerate(legal):
            if a == 0:
                act_f[idx] = [0, 1, 1, 0, 0, t_rat, 0, 0, 1, t_rat, 0, 0, 0.0, 0.0]
            else:
                t = a - 1
                h2 = self.health.copy(); h2[t] = 1.0
                imm = (self._throughput(h2) - base_t - float(self.cost[t])) / 4.0
                act_f[idx] = [0, 1, self.health[t], self.flow_val[t] / 2.2, self.cost[t], 1.0 - self.health[t],
                              dep_in[t] / 3.0, dep_out[t] / 3.0, 1.0, t_rat, float(self.health[t] < 0.4),
                              dep_out[t] / 3.0, float(np.clip(imm, -3, 3)), 0.0]
                edges.append((self.n + idx, t, 1, 1.0))
                edges.append((t, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Naive local lowest-health repair (ignores upstream bottleneck!)
        worst = int(np.argmin(self.health))
        return worst + 1 if self.health[worst] < 0.7 else 0

    def teacher_action(self):
        base_t = self._throughput(self.health)
        best_i, best_g = 0, 0.0
        for t in range(self.n):
            h2 = self.health.copy(); h2[t] = 1.0
            g = self._throughput(h2) - base_t - float(self.cost[t])
            if g > best_g: best_g, best_i = g, t + 1
        return best_i, float(np.tanh(best_g / 4.0))

    def step(self, act_idx):
        if act_idx > 0:
            t = act_idx - 1
            self.health[t] = 1.0; self.total_r -= float(self.cost[t])
        self.total_r += self._throughput(self.health)
        self.health = np.clip(self.health - self.r.uniform(0.05, 0.22, self.n), 0.05, 1.0)
        self.step_i += 1
        return self.step_i >= self.horizon

    def score(self):
        return self.total_r


ALL_ENVS = [ForgeWorldEnv, RetailInventoryEnv, CivicGridEnv, MicrogridEnv, AoeTriageEnv, SupplyChainEnv]


def collect_domain_data(env_cls, seeds):
    samples = []
    for s in seeds:
        env = env_cls(s)
        done = False
        while not done:
            (nf, ef, pm, am), legal = env.to_graph()
            n_ent = int(nf.shape[0] - len(legal))
            t_act, v_target = env.teacher_action()
            samples.append((nf, ef, pm, am, n_ent + t_act, v_target))
            done = env.step(t_act)
    return samples


def collate(batch):
    B = len(batch)
    max_m = max(x[0].shape[0] for x in batch)
    nf = np.zeros((B, max_m, NODE_DIM), dtype=np.float32)
    ef = np.zeros((B, max_m, max_m, EDGE_DIM), dtype=np.float32)
    pm = np.zeros((B, max_m), dtype=bool)
    am = np.zeros((B, max_m), dtype=bool)
    yt = np.zeros(B, dtype=np.int64)
    vt = np.zeros(B, dtype=np.float32)
    for i, (n, e, p, a, y, v) in enumerate(batch):
        m = n.shape[0]
        nf[i, :m] = n; ef[i, :m, :m] = e; pm[i, :m] = p; am[i, :m] = a; yt[i] = y; vt[i] = v
    return (torch.from_numpy(nf).to(DEVICE), torch.from_numpy(ef).to(DEVICE),
            torch.from_numpy(pm).to(DEVICE), torch.from_numpy(am).to(DEVICE),
            torch.from_numpy(yt).to(DEVICE), torch.from_numpy(vt).to(DEVICE))


def train_model(train_samples, epochs=12, batch_size=32, lr=2e-3):
    model = UniversalGraphTransformerV3().to(DEVICE)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
    rng = np.random.default_rng(42)
    for ep in range(epochs):
        model.train()
        idx = rng.permutation(len(train_samples))
        for start in range(0, len(idx), batch_size):
            b = [train_samples[k] for k in idx[start:start + batch_size]]
            nf, ef, pm, am, yt, vt = collate(b)
            scores, v_heads = model(nf, ef, pm, am)
            loss_pi = F.cross_entropy(scores, yt)
            # Bootstrap-perturbed targets for 8-head ensemble calibration
            noise = torch.randn_like(v_heads) * 0.05
            loss_v = F.mse_loss(v_heads, vt.unsqueeze(-1) + noise)
            loss = loss_pi + 0.5 * loss_v
            opt.zero_grad(); loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
        sched.step()
    model.eval()
    return model


@torch.no_grad()
def eval_env(model, env_cls, test_seeds):
    rng = np.random.default_rng(999)
    m_scores, g_scores, r_scores, t_scores, stds = [], [], [], [], []
    for s in test_seeds:
        for mode, buf in [("model", m_scores), ("greedy", g_scores), ("random", r_scores), ("teacher", t_scores)]:
            env = env_cls(s)
            done = False
            while not done:
                (nf, ef, pm, am), legal = env.to_graph()
                n_ent = int(nf.shape[0] - len(legal))
                if mode == "model":
                    sc, vh = model(torch.from_numpy(nf[None]).to(DEVICE), torch.from_numpy(ef[None]).to(DEVICE),
                                   torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
                    act = int(sc[0].argmax().item()) - n_ent
                    stds.append(float(vh[0].std().item()))
                elif mode == "greedy":
                    act = env.greedy_action()
                elif mode == "teacher":
                    act, _ = env.teacher_action()
                else:
                    act = int(rng.integers(0, len(legal)))
                done = env.step(act)
            buf.append(env.score())
    m_arr, g_arr, r_arr, t_arr = map(np.array, (m_scores, g_scores, r_scores, t_scores))
    return {
        "model_mean": round(float(m_arr.mean()), 3),
        "greedy_mean": round(float(g_arr.mean()), 3),
        "random_mean": round(float(r_arr.mean()), 3),
        "teacher_mean": round(float(t_arr.mean()), 3),
        "beats_greedy": bool(m_arr.mean() >= g_arr.mean() - 1e-6),
        "win_rate_vs_greedy_pct": round(float(100.0 * np.mean(m_arr > g_arr)), 1),
        "tie_or_win_vs_greedy_pct": round(float(100.0 * np.mean(m_arr >= g_arr - 1e-6)), 1),
        "mean_ensemble_std": round(float(np.mean(stds)), 4),
    }


def export_weights_json(model, path):
    state = {k: v.detach().cpu().float().numpy().tolist() for k, v in model.state_dict().items()}
    payload = {
        "architecture": "UniversalGraphTransformerV3",
        "config": {"node_dim": NODE_DIM, "edge_dim": EDGE_DIM, "d_model": D_MODEL, "n_heads": N_HEADS, "n_layers": N_LAYERS, "n_ensemble": N_ENSEMBLE},
        "state_dict": state,
    }
    raw = json.dumps(payload, separators=(",", ":"))
    sha = hashlib.sha256(raw.encode()).hexdigest()
    path.write_text(raw)
    return sha


def main():
    t0 = time.time()
    # 1. Procedural pre-training pool (600 diverse relational graphs)
    rng_proc = np.random.default_rng(10001)
    proc_samples = [sample_procedural_step(rng_proc) for _ in range(600)]
    print(f"Collected {len(proc_samples)} procedural relational samples.", flush=True)

    # 2. Collect per-domain train pools (seeds 0..79) & unseen test seeds (1000..1079)
    train_by_domain = {}
    for env_cls in ALL_ENVS:
        train_by_domain[env_cls.name] = collect_domain_data(env_cls, range(0, 80))
        print(f"  {env_cls.name}: {len(train_by_domain[env_cls.name])} train transitions", flush=True)

    test_seeds = list(range(1000, 1080))

    # 3. JOINT 6-DOMAIN MODEL (ONE frozen model, zero domain IDs)
    joint_pool = list(proc_samples)
    for d in train_by_domain.values():
        joint_pool.extend(d)
    print(f"\nTraining 6-Domain Joint UniversalGraphTransformerV3 on {len(joint_pool)} transitions...", flush=True)
    joint_model = train_model(joint_pool, epochs=14, batch_size=32, lr=2e-3)
    n_params = sum(p.numel() for p in joint_model.parameters())
    torch.save(joint_model.state_dict(), OUT / "universal_gt_v3.pt")
    weights_sha = export_weights_json(joint_model, OUT / "universal_gt_v3_weights.json")
    print(f"Frozen 6-Domain Joint model ({n_params:,} params, sha256={weights_sha[:12]}).", flush=True)

    joint_results = {}
    for env_cls in ALL_ENVS:
        res = eval_env(joint_model, env_cls, test_seeds)
        joint_results[env_cls.name] = res
        print(f"  [JOINT] {env_cls.name:13s} | Model={res['model_mean']:8.3f} | Greedy={res['greedy_mean']:8.3f} | Random={res['random_mean']:8.3f} | Teacher={res['teacher_mean']:8.3f} | >=Greedy: {res['beats_greedy']}", flush=True)

    # 4. STRICT LEAVE-ONE-DOMAIN-OUT (LODO) ZERO-SHOT TRANSFER (Procedural + 5 domains -> Unseen 6th domain!)
    print("\nRunning Strict LODO Zero-Shot Transfer (Procedural + 5 Domains -> Unseen 6th Domain)...", flush=True)
    lodo_results = {}
    for held_out in ALL_ENVS:
        lodo_pool = list(proc_samples)
        for env_cls in ALL_ENVS:
            if env_cls.name != held_out.name:
                lodo_pool.extend(train_by_domain[env_cls.name])
        lodo_model = train_model(lodo_pool, epochs=12, batch_size=32, lr=2e-3)
        res = eval_env(lodo_model, held_out, test_seeds)
        lodo_results[held_out.name] = res
        print(f"  [LODO ZERO-SHOT] {held_out.name:13s} | Model={res['model_mean']:8.3f} | Greedy={res['greedy_mean']:8.3f} | Random={res['random_mean']:8.3f} | >=Greedy: {res['beats_greedy']}", flush=True)

    # Save 100-case golden parity vectors for Track 2 (Python <-> Node 22 exact parity!)
    parity_cases = []
    rng_p = np.random.default_rng(77777)
    for i in range(100):
        env_cls = ALL_ENVS[i % len(ALL_ENVS)]
        env = env_cls(5000 + i)
        (nf, ef, pm, am), legal = env.to_graph()
        with torch.no_grad():
            sc, vh = joint_model(torch.from_numpy(nf[None]).to(DEVICE), torch.from_numpy(ef[None]).to(DEVICE),
                                 torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
        parity_cases.append({
            "domain": env_cls.name,
            "node_feats": nf.tolist(),
            "edge_feats": ef.tolist(),
            "pad_mask": pm.tolist(),
            "action_mask": am.tolist(),
            "expected_scores": sc[0].cpu().numpy().tolist(),
            "expected_values": vh[0].cpu().numpy().tolist(),
            "expected_action": int(sc[0].argmax().item()),
        })
    (OUT / "parity_100_cases.json").write_text(json.dumps(parity_cases))

    summary = {
        "version": "universal-graph-transformer-v3",
        "params": n_params,
        "weights_sha256": weights_sha,
        "elapsed_sec": round(time.time() - t0, 1),
        "joint_6domain_pass_count": sum(1 for r in joint_results.values() if r["beats_greedy"]),
        "lodo_zeroshot_beats_greedy_count": sum(1 for r in lodo_results.values() if r["beats_greedy"]),
        "lodo_zeroshot_beats_random_count": sum(1 for r in lodo_results.values() if r["model_mean"] > r["random_mean"]),
        "joint_results": joint_results,
        "lodo_results": lodo_results,
    }
    (OUT / "results.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY:", json.dumps({k: v for k, v in summary.items() if k not in ("joint_results", "lodo_results")}, indent=2), flush=True)


if __name__ == "__main__":
    main()
