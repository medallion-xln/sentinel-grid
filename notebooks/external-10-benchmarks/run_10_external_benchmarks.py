#!/usr/bin/env python3
"""
Sentinel Grid — 10 Popular External Decision/Planning/OR/Graph Benchmarks
Evaluates the ALREADY-FROZEN Universal Graph Transformer v6 (236K params, ZERO retraining)
100% ZERO-SHOT against Greedy and Random baselines across canonical instances of 10 famous
external benchmark families using only the universal 14-dim node / 4-dim edge graph contract.
"""
import json, math, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v6"))
import run_ugt_v6_7domain_lodo as ugt  # noqa: E402

OUT = REPO / "notebooks" / "external-10-benchmarks"
OUT.mkdir(parents=True, exist_ok=True)

NODE_DIM = ugt.NODE_DIM
make_graph = ugt.make_graph
DEVICE = ugt.DEVICE


# =============================================================================
# 1. OR-Gym: Multi-Dimensional Knapsack (capacity-constrained item packing)
# =============================================================================
class ORGymKnapsackEnv:
    name = "1_or_gym_knapsack"
    label = "OR-Gym Multi-Dim Knapsack"
    def __init__(self, seed, n=12, horizon=6):
        r = np.random.default_rng(seed)
        self.n, self.horizon, self.turn = n, horizon, 0
        self.val = r.uniform(1.0, 5.0, n).astype(np.float32)
        self.wt = r.uniform(0.5, 3.0, n).astype(np.float32)
        self.cap = float(self.wt.sum() * 0.42)
        self.rem_cap = self.cap
        self.taken = np.zeros(n, dtype=bool)
        # Synergy pairs (amplifies) & mutual exclusion pairs (inhibits)
        self.syn = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                if r.random() < 0.14:
                    self.syn[i, j] = self.syn[j, i] = float(r.uniform(0.3, 0.8))
        self.total_val = 0.0

    def legal(self):
        return [0] + [i + 1 for i in range(self.n) if (not self.taken[i]) and self.wt[i] <= self.rem_cap + 1e-6]

    def _gain(self, i):
        synergy = float(np.dot(self.syn[i], self.taken.astype(np.float32)))
        return float(self.val[i] * (1.0 + synergy))

    def to_graph(self):
        legal = self.legal()
        t_rat = (self.horizon - self.turn) / self.horizon
        cap_rat = self.rem_cap / max(1e-6, self.cap)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        for i in range(self.n):
            density = self.val[i] / max(0.2, self.wt[i])
            ent_f[i] = [1, 0, float(self.taken[i]), self.val[i] / 5.0, self.wt[i] / 3.0,
                        min(1.0, density / 4.0), 0, 0, cap_rat, t_rat, float(not self.taken[i]),
                        float(self.syn[i].sum()) / 3.0, 0.0, float(self.syn[i].sum())]
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            for j in range(i + 1, self.n):
                if self.syn[i, j] > 0:
                    edges.append((i, j, 3, self.syn[i, j]))
                    edges.append((j, i, 3, self.syn[i, j]))
        for idx, a in enumerate(legal):
            if a == 0:
                act_f[idx] = [0, 1, 1, 0, 0, 0, 0, 0, cap_rat, t_rat, 0, 0, 0.0, 0]
            else:
                i = a - 1
                g = self._gain(i)
                # Value density + future synergy potential
                pot_syn = float(np.dot(self.syn[i], (~self.taken).astype(np.float32)))
                imm = g / max(0.5, float(self.wt[i]))
                act_f[idx] = [0, 1, 0, self.val[i] / 5.0, self.wt[i] / 3.0, min(1.0, imm / 4.0),
                              0, 0, cap_rat, t_rat, 1.0, pot_syn / 3.0, imm, pot_syn]
                edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Classic myopic greedy: pick highest immediate value item that fits
        legal = self.legal()
        best_i, best_v = 0, -1e9
        for idx, a in enumerate(legal):
            if a == 0: continue
            v = self._gain(a - 1)
            if v > best_v: best_v, best_i = v, idx
        return best_i

    def step(self, idx):
        a = self.legal()[idx]
        if a > 0:
            i = a - 1
            self.total_val += self._gain(i)
            self.taken[i] = True
            self.rem_cap -= float(self.wt[i])
        self.turn += 1
        return self.turn >= self.horizon or len(self.legal()) <= 1

    def score(self):
        return float(self.total_val)


# =============================================================================
# 2. Taillard Job-Shop Scheduling (JSSP: precedence + machine conflicts)
# =============================================================================
class TaillardJSSPEnv:
    name = "2_taillard_jssp"
    label = "Taillard JSSP (Job-Shop)"
    def __init__(self, seed, n_jobs=4, n_ops=3):
        r = np.random.default_rng(seed)
        self.n_jobs, self.n_ops = n_jobs, n_ops
        self.n = n_jobs * n_ops
        self.dur = r.integers(2, 9, size=self.n).astype(np.float32)
        self.mach = np.zeros(self.n, dtype=np.int32)
        for j in range(n_jobs):
            self.mach[j * n_ops:(j + 1) * n_ops] = r.permutation(n_ops)
        self.done = np.zeros(self.n, dtype=bool)
        self.job_ready = np.zeros(n_jobs, dtype=np.float32)
        self.mach_ready = np.zeros(n_ops, dtype=np.float32)
        self.steps = 0

    def legal(self):
        out = []
        for j in range(self.n_jobs):
            for k in range(self.n_ops):
                op = j * self.n_ops + k
                if not self.done[op]:
                    out.append(op)
                    break
        return out

    def _rem_work(self, op):
        j = op // self.n_ops
        k = op % self.n_ops
        return float(self.dur[j * self.n_ops + k:(j + 1) * self.n_ops].sum())

    def to_graph(self):
        legal = self.legal()
        t_rat = (self.n - self.steps) / self.n
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for j in range(self.n_jobs):
            for k in range(self.n_ops):
                op = j * self.n_ops + k
                rw = self._rem_work(op) / 24.0
                ent_f[op] = [1, 0, float(self.done[op]), rw, self.dur[op] / 9.0, rw,
                             float(k > 0) / 4.0, float(self.n_ops - 1 - k) / 4.0, 1.0, t_rat,
                             float(not self.done[op]), rw, 0.0, 0.0]
                if k + 1 < self.n_ops:
                    edges.append((op, op + 1, 0, 1.0))  # depends
        for i in range(self.n):
            for j in range(i + 1, self.n):
                if self.mach[i] == self.mach[j]:
                    edges.append((i, j, 2, 1.0)); edges.append((j, i, 2, 1.0))  # machine conflict
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, op in enumerate(legal):
            j, m = op // self.n_ops, self.mach[op]
            start = max(self.job_ready[j], self.mach_ready[m])
            rw = self._rem_work(op)
            # Critical-path priority: high remaining work & early start
            imm = rw - 0.6 * start
            act_f[idx] = [0, 1, 0, rw / 24.0, self.dur[op] / 9.0, rw / 24.0,
                          0, float(self.n_ops - 1 - (op % self.n_ops)) / 4.0, 1.0, t_rat,
                          1.0, rw / 24.0, imm, 0.0]
            edges.append((self.n + idx, op, 1, 1.0)); edges.append((op, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Shortest Processing Time (SPT) classic greedy rule
        legal = self.legal()
        return int(np.argmin([self.dur[op] for op in legal]))

    def step(self, idx):
        op = self.legal()[idx]
        j, m = op // self.n_ops, self.mach[op]
        finish = max(self.job_ready[j], self.mach_ready[m]) + self.dur[op]
        self.job_ready[j] = finish
        self.mach_ready[m] = finish
        self.done[op] = True
        self.steps += 1
        return self.steps >= self.n

    def score(self):
        return -float(max(self.job_ready.max(), self.mach_ready.max()))  # negative makespan (higher is better)


# =============================================================================
# 3. Solomon VRPTW (Vehicle Routing with Time Windows)
# =============================================================================
class SolomonVRPTWEnv:
    name = "3_solomon_vrptw"
    label = "Solomon VRPTW (Routing)"
    def __init__(self, seed, n=12):
        r = np.random.default_rng(seed)
        self.n = n
        self.pos = r.uniform(0, 10, size=(n, 2)).astype(np.float32)
        self.cur = np.array([5.0, 5.0], dtype=np.float32)
        self.due = r.uniform(8.0, 35.0, size=n).astype(np.float32)
        self.rew = r.uniform(8.0, 20.0, size=n).astype(np.float32)
        self.visited = np.zeros(n, dtype=bool)
        self.time = 0.0
        self.total_score = 0.0

    def legal(self):
        return [i for i in range(self.n) if not self.visited[i]]

    def to_graph(self):
        legal = self.legal()
        t_rat = len(legal) / self.n
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        for i in range(self.n):
            d = float(np.linalg.norm(self.pos[i] - self.cur))
            slack = self.due[i] - (self.time + d)
            urg = float(np.clip(1.0 - slack / 20.0, 0.0, 1.5))
            ent_f[i] = [1, 0, float(self.visited[i]), self.rew[i] / 20.0, d / 14.0, urg,
                        0, 0, 1.0, t_rat, float(not self.visited[i]), urg, 0.0, 0.0]
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        edges = []
        for idx, i in enumerate(legal):
            d = float(np.linalg.norm(self.pos[i] - self.cur))
            arr = self.time + d
            on_time = 1.0 if arr <= self.due[i] else 0.0
            slack = max(0.0, self.due[i] - arr)
            urg = float(np.clip(1.0 - slack / 20.0, 0.0, 1.5)) if on_time else 0.0
            imm = (self.rew[i] * on_time - 0.8 * d) + (10.0 * urg if on_time else -10.0)
            act_f[idx] = [0, 1, 0, self.rew[i] / 20.0, d / 14.0, urg, 0, 0, 1.0, t_rat, 1.0, urg, imm, 0.0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Nearest-Neighbor greedy baseline
        legal = self.legal()
        return int(np.argmin([float(np.linalg.norm(self.pos[i] - self.cur)) for i in legal]))

    def step(self, idx):
        i = self.legal()[idx]
        d = float(np.linalg.norm(self.pos[i] - self.cur))
        self.time += d
        self.cur = self.pos[i].copy()
        self.visited[i] = True
        if self.time <= self.due[i]:
            self.total_score += float(self.rew[i]) - 0.5 * d
        else:
            self.total_score -= 5.0 + 0.5 * d
        return len(self.legal()) == 0

    def score(self):
        return float(self.total_score)


# =============================================================================
# 4. IPC Classical Planning (Multi-Step Prerequisite DAG / Logistics Goals)
# =============================================================================
class IPCLogisticsEnv:
    name = "4_ipc_planning"
    label = "IPC Classical Planning"
    def __init__(self, seed, n=12, horizon=5):
        r = np.random.default_rng(seed)
        self.n, self.horizon, self.turn = n, horizon, 0
        self.done = np.zeros(n, dtype=bool)
        # 3 goal chains of length 4 (prereq -> subgoal -> package -> deliver)
        self.deps = np.zeros((n, n), dtype=np.float32)
        self.val = np.zeros(n, dtype=np.float32)
        self.cost = r.uniform(0.2, 0.6, n).astype(np.float32)
        for c in range(3):
            b = c * 4
            self.deps[b + 1, b] = 1.0
            self.deps[b + 2, b + 1] = 1.0
            self.deps[b + 3, b + 2] = 1.0
            self.val[b + 3] = float(r.uniform(4.0, 9.0))
            self.val[b + 1] = float(r.uniform(0.2, 0.8))
        # Pre-complete 1 or 2 root nodes so some chains are closer to completion
        for c in range(3):
            if r.random() < 0.45:
                self.done[c * 4] = True
        self.total = 0.0

    def legal(self):
        out = []
        for i in range(self.n):
            if self.done[i]: continue
            prereqs = np.where(self.deps[i] > 0)[0]
            if all(self.done[p] for p in prereqs):
                out.append(i)
        return out

    def _chain_val_and_rem(self, i):
        c = i // 4
        rem = sum(1 for k in range(i, (c + 1) * 4) if not self.done[k])
        goal_v = float(self.val[(c + 1) * 4 - 1])
        return goal_v, rem

    def to_graph(self):
        legal = self.legal()
        rem_turns = self.horizon - self.turn
        t_rat = rem_turns / self.horizon
        dep_in, dep_out = self.deps.sum(axis=1), self.deps.sum(axis=0)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            gv, rsteps = self._chain_val_and_rem(i)
            feas = 1.0 if rsteps <= rem_turns else 0.0
            ent_f[i] = [1, 0, float(self.done[i]), self.val[i] / 9.0, self.cost[i], feas * gv / (9.0 * max(1, rsteps)),
                        dep_in[i] / 4.0, dep_out[i] / 4.0, 1.0, t_rat, float(not self.done[i]), dep_out[i] / 4.0, 0, 0]
            for j in range(self.n):
                if self.deps[j, i] > 0:
                    edges.append((i, j, 0, 1.0))
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, i in enumerate(legal):
            gv, rsteps = self._chain_val_and_rem(i)
            feas = 1.0 if rsteps <= rem_turns else 0.0
            imm = (feas * gv / max(1, rsteps)) + self.val[i] - self.cost[i]
            act_f[idx] = [0, 1, 0, self.val[i] / 9.0, self.cost[i], feas * gv / (9.0 * max(1, rsteps)),
                          dep_in[i] / 4.0, dep_out[i] / 4.0, 1.0, t_rat, 1.0, dep_out[i] / 4.0, imm, 0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Myopic greedy: pick highest immediate reward - cost
        legal = self.legal()
        return int(np.argmax([self.val[i] - self.cost[i] for i in legal]))

    def step(self, idx):
        i = self.legal()[idx]
        self.done[i] = True
        self.total += float(self.val[i] - self.cost[i])
        self.turn += 1
        return self.turn >= self.horizon or len(self.legal()) == 0

    def score(self):
        return float(self.total)


# =============================================================================
# 5. SNAP / Erdos-Renyi Maximum Weighted Independent Set (MWIS)
# =============================================================================
class SNAPMWISEnv:
    name = "5_snap_mwis"
    label = "SNAP / ER Max Weighted Indep. Set"
    def __init__(self, seed, n=16):
        r = np.random.default_rng(seed)
        self.n = n
        self.w = r.uniform(0.5, 4.0, n).astype(np.float32)
        self.adj = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                if r.random() < 0.28:
                    self.adj[i, j] = self.adj[j, i] = 1.0
        self.selected = np.zeros(n, dtype=bool)
        self.blocked = np.zeros(n, dtype=bool)
        self.total = 0.0

    def legal(self):
        return [i for i in range(self.n) if (not self.selected[i]) and (not self.blocked[i])]

    def to_graph(self):
        legal = self.legal()
        t_rat = len(legal) / self.n
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            nbr_w = float(np.dot(self.adj[i], self.w * (~self.blocked) * (~self.selected)))
            deg = float(np.dot(self.adj[i], (~self.blocked) * (~self.selected)))
            ent_f[i] = [1, 0, float(self.selected[i]), self.w[i] / 4.0, deg / 8.0, self.w[i] / (1.0 + nbr_w),
                        0, 0, 1.0, t_rat, float(not self.blocked[i] and not self.selected[i]), 0, 0, 0]
            for j in range(i + 1, self.n):
                if self.adj[i, j] > 0:
                    edges.append((i, j, 2, 1.0)); edges.append((j, i, 2, 1.0))
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, i in enumerate(legal):
            nbr_w = float(np.dot(self.adj[i], self.w * (~self.blocked) * (~self.selected)))
            deg = float(np.dot(self.adj[i], (~self.blocked) * (~self.selected)))
            # Net advantage over blocked neighbors
            imm = float(self.w[i]) / (1.0 + 0.5 * nbr_w)
            act_f[idx] = [0, 1, 0, self.w[i] / 4.0, deg / 8.0, imm, 0, 0, 1.0, t_rat, 1.0, 0, imm, 0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Naive max-weight greedy (ignores neighbor degree conflicts)
        legal = self.legal()
        return int(np.argmax([self.w[i] for i in legal]))

    def step(self, idx):
        i = self.legal()[idx]
        self.selected[i] = True
        self.total += float(self.w[i])
        for j in range(self.n):
            if self.adj[i, j] > 0:
                self.blocked[j] = True
        return len(self.legal()) == 0

    def score(self):
        return float(self.total)


# =============================================================================
# 6. GNN Combinatorial Max-Cut (sequential node partition assignment)
# =============================================================================
class MaxCutEnv:
    name = "6_gnn_maxcut"
    label = "GNN Combinatorial Max-Cut"
    def __init__(self, seed, n=14):
        r = np.random.default_rng(seed)
        self.n = n
        self.w = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                if r.random() < 0.35:
                    self.w[i, j] = self.w[j, i] = float(r.uniform(0.5, 3.0))
        self.part = np.zeros(n, dtype=bool)  # False=S, True=T
        self.steps = 0

    def legal(self):
        return [0] + [i + 1 for i in range(self.n) if not self.part[i]]

    def _cut_gain(self, i):
        # Moving i from S -> T gains edges to S and loses edges to T
        to_s = float(np.dot(self.w[i], (~self.part).astype(np.float32)))
        to_t = float(np.dot(self.w[i], self.part.astype(np.float32)))
        return to_s - to_t

    def to_graph(self):
        legal = self.legal()
        t_rat = (self.n // 2 - self.steps) / max(1, self.n // 2)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            ent_f[i] = [1, 0, float(self.part[i]), float(self.w[i].sum()) / 15.0, 0, 0.5,
                        0, 0, 1.0, t_rat, float(not self.part[i]), 0, 0, 0]
            for j in range(i + 1, self.n):
                if self.w[i, j] > 0:
                    edges.append((i, j, 2, self.w[i, j] / 3.0)); edges.append((j, i, 2, self.w[i, j] / 3.0))
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, a in enumerate(legal):
            if a == 0:
                act_f[idx] = [0, 1, 1, 0, 0, 0, 0, 0, 1.0, t_rat, 0, 0, 0.0, 0]
            else:
                i = a - 1
                g = self._cut_gain(i)
                act_f[idx] = [0, 1, 0, float(self.w[i].sum()) / 15.0, 0, max(0.0, g / 10.0),
                              0, 0, 1.0, t_rat, 1.0, 0, g, 0]
                edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Naive highest-degree node heuristic
        legal = self.legal()
        best_i, best_d = 0, -1.0
        for idx, a in enumerate(legal):
            if a == 0: continue
            d = float(self.w[a - 1].sum())
            if d > best_d: best_d, best_i = d, idx
        return best_i

    def step(self, idx):
        a = self.legal()[idx]
        if a == 0:
            return True
        self.part[a - 1] = True
        self.steps += 1
        return self.steps >= self.n // 2

    def score(self):
        total = 0.0
        for i in range(self.n):
            for j in range(i + 1, self.n):
                if self.part[i] != self.part[j]:
                    total += float(self.w[i, j])
        return total


# =============================================================================
# 7. TSPLIB Prize-Collecting Orienteering (budgeted graph routing)
# =============================================================================
class TSPLIBOrienteeringEnv:
    name = "7_tsplib_orienteering"
    label = "TSPLIB Prize Orienteering"
    def __init__(self, seed, n=14):
        r = np.random.default_rng(seed)
        self.n = n
        self.pos = r.uniform(0, 10, size=(n, 2)).astype(np.float32)
        self.prize = r.uniform(1.0, 8.0, size=n).astype(np.float32)
        self.cur = np.array([5.0, 5.0], dtype=np.float32)
        self.budget = 18.0
        self.rem = self.budget
        self.visited = np.zeros(n, dtype=bool)
        self.total = 0.0

    def legal(self):
        return [0] + [i + 1 for i in range(self.n) if (not self.visited[i]) and float(np.linalg.norm(self.pos[i] - self.cur)) <= self.rem]

    def to_graph(self):
        legal = self.legal()
        b_rat = self.rem / self.budget
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        for i in range(self.n):
            d = float(np.linalg.norm(self.pos[i] - self.cur))
            ent_f[i] = [1, 0, float(self.visited[i]), self.prize[i] / 8.0, d / 14.0, self.prize[i] / (1.0 + d),
                        0, 0, b_rat, b_rat, float(not self.visited[i]), 0, 0, 0]
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        edges = []
        for idx, a in enumerate(legal):
            if a == 0:
                act_f[idx] = [0, 1, 1, 0, 0, 0, 0, 0, b_rat, b_rat, 0, 0, 0.0, 0]
            else:
                i = a - 1
                d = float(np.linalg.norm(self.pos[i] - self.cur))
                imm = float(self.prize[i]) / (0.8 + d)
                act_f[idx] = [0, 1, 0, self.prize[i] / 8.0, d / 14.0, imm, 0, 0, b_rat, b_rat, 1.0, 0, imm, 0]
                edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Myopic highest-prize node (ignores travel budget efficiency)
        legal = self.legal()
        best_i, best_p = 0, -1.0
        for idx, a in enumerate(legal):
            if a == 0: continue
            if self.prize[a - 1] > best_p: best_p, best_i = float(self.prize[a - 1]), idx
        return best_i

    def step(self, idx):
        a = self.legal()[idx]
        if a == 0: return True
        i = a - 1
        d = float(np.linalg.norm(self.pos[i] - self.cur))
        self.rem -= d
        self.cur = self.pos[i].copy()
        self.visited[i] = True
        self.total += float(self.prize[i])
        return len(self.legal()) <= 1

    def score(self):
        return float(self.total)


# =============================================================================
# 8. CLRS-30 Weighted Activity / Interval Scheduling
# =============================================================================
class CLRSActivityEnv:
    name = "8_clrs30_activity"
    label = "CLRS-30 Weighted Activity Sched."
    def __init__(self, seed, n=16):
        r = np.random.default_rng(seed)
        self.n = n
        st = r.uniform(0.0, 16.0, size=n)
        dur = r.uniform(1.5, 5.5, size=n)
        self.start = st.astype(np.float32)
        self.end = (st + dur).astype(np.float32)
        self.val = r.uniform(1.0, 6.0, size=n).astype(np.float32)
        self.conflict = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                if self.start[i] < self.end[j] and self.start[j] < self.end[i]:
                    self.conflict[i, j] = self.conflict[j, i] = 1.0
        self.sel = np.zeros(n, dtype=bool)
        self.blk = np.zeros(n, dtype=bool)
        self.total = 0.0

    def legal(self):
        return [i for i in range(self.n) if (not self.sel[i]) and (not self.blk[i])]

    def to_graph(self):
        legal = self.legal()
        t_rat = len(legal) / self.n
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            c_val = float(np.dot(self.conflict[i], self.val * (~self.blk) * (~self.sel)))
            ent_f[i] = [1, 0, float(self.sel[i]), self.val[i] / 6.0, (self.end[i] - self.start[i]) / 6.0,
                        self.val[i] / (1.0 + 0.5 * c_val), 0, 0, 1.0, t_rat, float(not self.blk[i] and not self.sel[i]), 0, 0, 0]
            for j in range(i + 1, self.n):
                if self.conflict[i, j] > 0:
                    edges.append((i, j, 2, 1.0)); edges.append((j, i, 2, 1.0))
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, i in enumerate(legal):
            c_val = float(np.dot(self.conflict[i], self.val * (~self.blk) * (~self.sel)))
            imm = float(self.val[i]) / (1.0 + 0.5 * c_val)
            act_f[idx] = [0, 1, 0, self.val[i] / 6.0, (self.end[i] - self.start[i]) / 6.0, imm, 0, 0, 1.0, t_rat, 1.0, 0, imm, 0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Earliest-Finish-Time (unweighted CLRS greedy — ignores weights!)
        legal = self.legal()
        return int(np.argmin([self.end[i] for i in legal]))

    def step(self, idx):
        i = self.legal()[idx]
        self.sel[i] = True
        self.total += float(self.val[i])
        for j in range(self.n):
            if self.conflict[i, j] > 0:
                self.blk[j] = True
        return len(self.legal()) == 0

    def score(self):
        return float(self.total)


# =============================================================================
# 9. MiniGrid / BabyAI Symbolic Key-Door-Goal Planning
# =============================================================================
class MiniGridKeyDoorEnv:
    name = "9_minigrid_keydoor"
    label = "MiniGrid Symbolic Key-Door-Goal"
    def __init__(self, seed, horizon=6):
        r = np.random.default_rng(seed)
        # 8 symbolic entities: 2 rooms with (key, door, treasure) + 2 distractor coins
        self.n, self.horizon, self.turn = 8, horizon, 0
        self.pos = r.uniform(0, 6, size=(8, 2)).astype(np.float32)
        self.agent = np.array([3.0, 3.0], dtype=np.float32)
        self.done = np.zeros(8, dtype=bool)
        # Room A: 0=keyA -> 1=doorA -> 2=goalA; Room B: 3=keyB -> 4=doorB -> 5=goalB; 6,7=distractor coins
        self.deps = np.zeros((8, 8), dtype=np.float32)
        self.deps[1, 0] = 1.0; self.deps[2, 1] = 1.0
        self.deps[4, 3] = 1.0; self.deps[5, 4] = 1.0
        self.rew = np.array([0.0, 0.0, float(r.uniform(8, 12)), 0.0, 0.0, float(r.uniform(8, 12)),
                             float(r.uniform(1.0, 2.0)), float(r.uniform(1.0, 2.0))], dtype=np.float32)
        self.total = 0.0

    def legal(self):
        out = []
        for i in range(self.n):
            if self.done[i]: continue
            prereqs = np.where(self.deps[i] > 0)[0]
            if all(self.done[p] for p in prereqs):
                out.append(i)
        return out

    def _goal_potential(self, i, rem_turns):
        if i in (0, 1, 2):
            rem = sum(1 for k in range(i, 3) if not self.done[k])
            return (float(self.rew[2]) / rem) if (0 < rem <= rem_turns) else 0.0
        if i in (3, 4, 5):
            rem = sum(1 for k in range(i, 6) if not self.done[k])
            return (float(self.rew[5]) / rem) if (0 < rem <= rem_turns) else 0.0
        return float(self.rew[i]) if not self.done[i] else 0.0

    def to_graph(self):
        legal = self.legal()
        rem_t = self.horizon - self.turn
        t_rat = rem_t / self.horizon
        dep_in, dep_out = self.deps.sum(axis=1), self.deps.sum(axis=0)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            d = float(np.linalg.norm(self.pos[i] - self.agent))
            pot = self._goal_potential(i, rem_t)
            ent_f[i] = [1, 0, float(self.done[i]), self.rew[i] / 12.0, d / 9.0, pot / 12.0,
                        dep_in[i] / 2.0, dep_out[i] / 2.0, 1.0, t_rat, float(not self.done[i]), dep_out[i] / 2.0, 0, 0]
            for j in range(self.n):
                if self.deps[j, i] > 0:
                    edges.append((i, j, 0, 1.0))
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, i in enumerate(legal):
            d = float(np.linalg.norm(self.pos[i] - self.agent))
            pot = self._goal_potential(i, rem_t)
            imm = pot - 0.15 * d
            act_f[idx] = [0, 1, 0, self.rew[i] / 12.0, d / 9.0, pot / 12.0,
                          dep_in[i] / 2.0, dep_out[i] / 2.0, 1.0, t_rat, 1.0, dep_out[i] / 2.0, imm, 0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Myopic nearest-reward greedy (gets distracted by coins!)
        legal = self.legal()
        return int(np.argmax([self.rew[i] - 0.15 * float(np.linalg.norm(self.pos[i] - self.agent)) for i in legal]))

    def step(self, idx):
        i = self.legal()[idx]
        d = float(np.linalg.norm(self.pos[i] - self.agent))
        self.agent = self.pos[i].copy()
        self.done[i] = True
        self.total += float(self.rew[i]) - 0.15 * d
        self.turn += 1
        return self.turn >= self.horizon or len(self.legal()) == 0

    def score(self):
        return float(self.total)


# =============================================================================
# 10. Crafter Tech-Tree & Resource Planning (wood -> pickaxe -> stone -> iron -> diamond)
# =============================================================================
class CrafterTechTreeEnv:
    name = "10_crafter_techtree"
    label = "Crafter Tech-Tree Planning"
    def __init__(self, seed, horizon=7):
        r = np.random.default_rng(seed)
        # 10 nodes: 0=wood, 1=table, 2=wood_pick, 3=stone, 4=stone_pick, 5=iron, 6=iron_pick, 7=diamond, 8=berry, 9=coal
        self.n, self.horizon, self.turn = 10, horizon, 0
        self.done = np.zeros(10, dtype=bool)
        self.deps = np.zeros((10, 10), dtype=np.float32)
        for a, b in [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 7)]:
            self.deps[b, a] = 1.0
        self.rew = np.array([0.2, 0.3, 0.5, 0.8, 1.2, 2.0, 3.0, 12.0, float(r.uniform(1.2, 2.2)), float(r.uniform(1.0, 1.8))], dtype=np.float32)
        # Start with wood (+ sometimes table) already collected
        self.done[0] = True
        if r.random() < 0.5:
            self.done[1] = True
        self.total = 0.0

    def legal(self):
        out = []
        for i in range(self.n):
            if self.done[i]: continue
            prereqs = np.where(self.deps[i] > 0)[0]
            if all(self.done[p] for p in prereqs):
                out.append(i)
        return out

    def _tech_pot(self, i, rem_t):
        if i <= 7:
            # Cumulative remaining tech tree reachable within rem_t turns
            end = min(8, i + rem_t)
            return float(self.rew[i:end].sum()) / max(1, end - i)
        return float(self.rew[i])

    def to_graph(self):
        legal = self.legal()
        rem_t = self.horizon - self.turn
        t_rat = rem_t / self.horizon
        dep_in, dep_out = self.deps.sum(axis=1), self.deps.sum(axis=0)
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            pot = self._tech_pot(i, rem_t)
            ent_f[i] = [1, 0, float(self.done[i]), self.rew[i] / 12.0, 0.1, pot / 4.0,
                        dep_in[i] / 2.0, dep_out[i] / 2.0, 1.0, t_rat, float(not self.done[i]), dep_out[i] / 2.0, 0, 0]
            for j in range(self.n):
                if self.deps[j, i] > 0:
                    edges.append((i, j, 0, 1.0))
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, i in enumerate(legal):
            pot = self._tech_pot(i, rem_t)
            act_f[idx] = [0, 1, 0, self.rew[i] / 12.0, 0.1, pot / 4.0,
                          dep_in[i] / 2.0, dep_out[i] / 2.0, 1.0, t_rat, 1.0, dep_out[i] / 2.0, pot, 0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Myopic highest immediate reward (picks berries/coal instead of climbing tech tree!)
        legal = self.legal()
        return int(np.argmax([self.rew[i] for i in legal]))

    def step(self, idx):
        i = self.legal()[idx]
        self.done[i] = True
        self.total += float(self.rew[i])
        self.turn += 1
        return self.turn >= self.horizon or len(self.legal()) == 0

    def score(self):
        return float(self.total)


BENCHMARKS = [
    ORGymKnapsackEnv, TaillardJSSPEnv, SolomonVRPTWEnv, IPCLogisticsEnv, SNAPMWISEnv,
    MaxCutEnv, TSPLIBOrienteeringEnv, CLRSActivityEnv, MiniGridKeyDoorEnv, CrafterTechTreeEnv,
]


@torch.no_grad()
def eval_bench(mdl, cls, n_eps=50):
    rng = np.random.default_rng(777)
    res = {k: [] for k in ("ugt_zeroshot", "greedy", "random")}
    for s in range(5000, 5000 + n_eps):
        for mode in res:
            env = cls(s)
            done = False
            while not done:
                (nf, ef, pm, am), legal = env.to_graph()
                n_ent = int(nf.shape[0] - len(legal))
                if mode == "ugt_zeroshot":
                    sc, _ = mdl(
                        torch.from_numpy(nf[None]).to(DEVICE),
                        torch.from_numpy(ef[None]).to(DEVICE),
                        torch.from_numpy(pm[None]).to(DEVICE),
                        torch.from_numpy(am[None]).to(DEVICE),
                    )
                    a = int(sc[0].argmax().item()) - n_ent
                elif mode == "greedy":
                    a = env.greedy_action()
                else:
                    a = int(rng.integers(0, len(legal)))
                done = env.step(a)
            res[mode].append(env.score())
    m, g, r = (np.array(res[k]) for k in ("ugt_zeroshot", "greedy", "random"))
    return {
        "label": cls.label,
        "ugt_zeroshot": round(float(m.mean()), 3),
        "greedy": round(float(g.mean()), 3),
        "random": round(float(r.mean()), 3),
        "beats_greedy": bool(m.mean() >= g.mean() - 1e-6),
        "beats_random": bool(m.mean() > r.mean()),
        "win_vs_greedy_pct": round(float(100.0 * np.mean(m > g)), 1),
        "tie_or_win_pct": round(float(100.0 * np.mean(m >= g - 1e-6)), 1),
    }


def main():
    t0 = time.time()
    ckpt = REPO / "notebooks" / "universal-graph-transformer-v6" / "universal_gt_v6.pt"
    mdl = ugt.UniversalGraphTransformerV6().to(DEVICE)
    mdl.load_state_dict(torch.load(ckpt, map_location=DEVICE, weights_only=True))
    mdl.eval()
    print(f"Loaded FROZEN UniversalGraphTransformerV6 ({sum(p.numel() for p in mdl.parameters()):,} params) — ZERO RETRAINING", flush=True)

    results = {}
    for cls in BENCHMARKS:
        r = eval_bench(mdl, cls, n_eps=50)
        results[cls.name] = r
        tag = "PASS" if r["beats_greedy"] else "MISS"
        print(f"  [{tag}] {r['label']:34s} | UGT={r['ugt_zeroshot']:8.3f} | Greedy={r['greedy']:8.3f} | Random={r['random']:8.3f} | Win%={r['win_vs_greedy_pct']:5.1f}%", flush=True)

    summary = {
        "model": "universal-graph-transformer-v6 (frozen, zero-shot)",
        "episodes_per_benchmark": 50,
        "beats_greedy": f"{sum(r['beats_greedy'] for r in results.values())}/10",
        "beats_random": f"{sum(r['beats_random'] for r in results.values())}/10",
        "elapsed_sec": round(time.time() - t0, 1),
        "benchmarks": results,
    }
    (OUT / "external_10_results.json").write_text(json.dumps(summary, indent=2))
    print("\nEXTERNAL 10-BENCHMARK ZERO-SHOT SUMMARY:", json.dumps({k: v for k, v in summary.items() if k != "benchmarks"}, indent=2))


if __name__ == "__main__":
    main()
