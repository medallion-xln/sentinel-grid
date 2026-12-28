#!/usr/bin/env python3
"""
Sentinel Grid — Millennium Prize Problems: Computational Proxy Benchmark Suite
================================================================================
IMPORTANT SCIENTIFIC DISCLAIMER:
  This suite does NOT attempt to prove any Millennium Prize theorem.
  It evaluates ALREADY-FROZEN Universal Graph Transformer v8 (2 MB INT8 / 550K params,
  ZERO retraining) on 5 famous NP-hard / discrete-physics computational proxy problems
  that sit directly underneath three Millennium Prize Problems:
    1. P vs. NP (Cook-Levin):       Random 3-SAT at the hard phase transition (ratio ~ 4.26)
    2. P vs. NP (Karp-21):          Minimum Vertex Cover on Erdos-Renyi graphs
    3. P vs. NP (Karp-21):          Graph 3-Coloring (conflict minimization)
    4. Yang-Mills (Lattice Proxy):  2D Frustrated Spin-Glass Ground-State Energy Minimization
    5. Navier-Stokes (Flow Proxy):  Nonlinear Coupled Flow-Network Instability / Blow-Up Control

  Pure formal-proof Millennium problems (Riemann Hypothesis, Birch & Swinnerton-Dyer,
  Hodge Conjecture, Poincare [proved by Perelman 2003]) are explicitly marked N/A for UGT.
"""
import importlib.util, json, math, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "millennium-computational-proxies"
OUT.mkdir(parents=True, exist_ok=True)

spec = importlib.util.spec_from_file_location(
    "u8", REPO / "notebooks/universal-graph-transformer-v8/run_ugt_v8_core_intelligence.py"
)
u8 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u8)

DEVICE = u8.DEVICE
NODE_DIM = u8.NODE_DIM
make_graph = u8.make_graph


def load_ugt_v8():
    mdl = u8.UniversalGraphTransformerV6().to(DEVICE)
    mdl.load_state_dict(
        torch.load(REPO / "notebooks/universal-graph-transformer-v8/universal_gt_v8.pt", map_location=DEVICE, weights_only=True)
    )
    mdl.eval()
    return mdl


@torch.no_grad()
def ugt_pick(mdl, nf, ef, pm, am, n_ent):
    sc, _ = mdl(
        torch.from_numpy(nf[None]).to(DEVICE),
        torch.from_numpy(ef[None]).to(DEVICE),
        torch.from_numpy(pm[None]).to(DEVICE),
        torch.from_numpy(am[None]).to(DEVICE),
    )
    return int(sc[0].argmax().item()) - n_ent


# =============================================================================
# 1. P vs. NP — Random 3-SAT at the Hard Phase Transition (m/n = 4.25, n=12, m=51)
# =============================================================================
class Random3SATEnv:
    name = "1_p_vs_np_3sat_phase_transition"
    label = "P vs. NP: 3-SAT (Phase Transition 4.25)"
    def __init__(self, seed, n_vars=12, n_clauses=51, steps=18):
        r = np.random.default_rng(seed)
        self.n, self.m, self.max_steps = n_vars, n_clauses, steps
        # Generate planted-satisfiable 3-SAT instance at the hard phase-transition ratio!
        planted = r.integers(0, 2, size=n_vars).astype(bool)
        self.clauses = []
        for _ in range(n_clauses):
            vs = r.choice(n_vars, size=3, replace=False)
            signs = r.integers(0, 2, size=3).astype(bool)
            # Ensure planted assignment satisfies clause
            if not any((planted[vs[k]] == signs[k]) for k in range(3)):
                flip = int(r.integers(0, 3))
                signs[flip] = planted[vs[flip]]
            self.clauses.append([(int(vs[k]), bool(signs[k])) for k in range(3)])
        self.assign = r.integers(0, 2, size=n_vars).astype(bool)
        self.step_i = 0

    def _sat_count(self, asg):
        return sum(1 for cl in self.clauses if any(asg[v] == s for v, s in cl))

    def _flip_gain(self, v):
        cur = self._sat_count(self.assign)
        self.assign[v] = not self.assign[v]
        nxt = self._sat_count(self.assign)
        self.assign[v] = not self.assign[v]
        return nxt - cur

    def to_graph(self):
        t_rat = (self.max_steps - self.step_i) / self.max_steps
        # Variable-variable co-occurrence in unsatisfied clauses
        unsat_deg = np.zeros(self.n, dtype=np.float32)
        co = np.zeros((self.n, self.n), dtype=np.float32)
        for cl in self.clauses:
            if not any(self.assign[v] == s for v, s in cl):
                for a, _ in cl:
                    unsat_deg[a] += 1.0
                    for b, _ in cl:
                        if a != b:
                            co[a, b] += 1.0
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            ent_f[i] = [1, 0, float(self.assign[i]), unsat_deg[i] / 10.0, 0.1, unsat_deg[i] / 10.0,
                        0, 0, 1.0, t_rat, 1.0, unsat_deg[i] / 10.0, 0, 0]
            for j in range(i + 1, self.n):
                if co[i, j] > 0:
                    w = min(1.0, co[i, j] / 4.0)
                    edges.append((i, j, 2, w)); edges.append((j, i, 2, w))
        # Actions: 0=keep, 1..n=flip variable i
        act_f = np.zeros((self.n + 1, NODE_DIM), dtype=np.float32)
        act_f[0] = [0, 1, 1, 0, 0, 0, 0, 0, 1.0, t_rat, 0, 0, 0.0, 0]
        for i in range(self.n):
            g = float(self._flip_gain(i))
            act_f[i + 1] = [0, 1, float(self.assign[i]), unsat_deg[i] / 10.0, 0.1, unsat_deg[i] / 10.0,
                            0, 0, 1.0, t_rat, 1.0, unsat_deg[i] / 10.0, g, 0]
            edges.append((self.n + i + 1, i, 1, 1.0)); edges.append((i, self.n + i + 1, 1, 1.0))
        return make_graph(self.n, self.n + 1, ent_f, act_f, edges)

    def greedy_action(self):
        # Classic GSAT greedy: flip variable with highest immediate satisfied-clause gain
        gains = [0.0] + [float(self._flip_gain(i)) for i in range(self.n)]
        return int(np.argmax(gains))

    def step(self, act):
        if act > 0:
            self.assign[act - 1] = not self.assign[act - 1]
        self.step_i += 1
        return self.step_i >= self.max_steps or self._sat_count(self.assign) == self.m

    def score(self):
        return 100.0 * self._sat_count(self.assign) / self.m  # % clauses satisfied (100% = SAT solved!)


# =============================================================================
# 2. P vs. NP (Karp-21) — Minimum Vertex Cover (maximize uncovered-free nodes = n - |VC|)
# =============================================================================
class MinVertexCoverEnv:
    name = "2_p_vs_np_vertex_cover"
    label = "P vs. NP: Min Vertex Cover (Karp-21)"
    def __init__(self, seed, n=16):
        r = np.random.default_rng(seed)
        self.n = n
        self.adj = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                if r.random() < 0.30:
                    self.adj[i, j] = self.adj[j, i] = 1.0
        self.in_vc = np.zeros(n, dtype=bool)
        self.rem_adj = self.adj.copy()

    def _uncovered_edges(self):
        return int(self.rem_adj.sum() // 2)

    def legal(self):
        return [i for i in range(self.n) if (not self.in_vc[i]) and self.rem_adj[i].sum() > 0]

    def to_graph(self):
        legal = self.legal()
        t_rat = len(legal) / self.n
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            deg = float(self.rem_adj[i].sum())
            ent_f[i] = [1, 0, float(self.in_vc[i]), deg / 8.0, 0.1, deg / 8.0, 0, 0, 1.0, t_rat,
                        float(deg > 0), deg / 8.0, 0, 0]
            for j in range(i + 1, self.n):
                if self.rem_adj[i, j] > 0:
                    edges.append((i, j, 2, 1.0)); edges.append((j, i, 2, 1.0))
        act_f = np.zeros((len(legal), NODE_DIM), dtype=np.float32)
        for idx, i in enumerate(legal):
            deg = float(self.rem_adj[i].sum())
            # 2-hop leverage: covering a node whose neighbors have low degree avoids redundant picks
            nbrs = np.where(self.rem_adj[i] > 0)[0]
            min_nbr_deg = min(float(self.rem_adj[nb].sum()) for nb in nbrs) if len(nbrs) else 1.0
            imm = deg + 0.5 / max(1.0, min_nbr_deg)
            act_f[idx] = [0, 1, 0, deg / 8.0, 0.1, deg / 8.0, 0, 0, 1.0, t_rat, 1.0, deg / 8.0, imm, 0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(legal), ent_f, act_f, edges), legal

    def greedy_action(self):
        # Standard 2-approx naive arbitrary-edge endpoint vs max-degree greedy (use max-degree!)
        legal = self.legal()
        return int(np.argmax([self.rem_adj[i].sum() for i in legal]))

    def step(self, idx):
        i = self.legal()[idx]
        self.in_vc[i] = True
        self.rem_adj[i, :] = 0.0
        self.rem_adj[:, i] = 0.0
        return self._uncovered_edges() == 0

    def score(self):
        return -float(self.in_vc.sum())  # negative VC size (higher = smaller cover = better!)


# =============================================================================
# 3. P vs. NP (Karp-21) — Graph 3-Coloring (minimize conflicting monochromatic edges)
# =============================================================================
class Graph3ColorEnv:
    name = "3_p_vs_np_3coloring"
    label = "P vs. NP: Graph 3-Coloring (Karp-21)"
    def __init__(self, seed, n=15):
        r = np.random.default_rng(seed)
        self.n = n
        # Planted 3-colorable graph at critical density
        true_c = r.integers(0, 3, size=n)
        self.adj = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            for j in range(i + 1, n):
                if true_c[i] != true_c[j] and r.random() < 0.42:
                    self.adj[i, j] = self.adj[j, i] = 1.0
        self.color = np.full(n, -1, dtype=np.int32)
        self.step_i = 0

    def _conflicts_if(self, i, c):
        return int(sum(1 for j in range(self.n) if self.adj[i, j] > 0 and self.color[j] == c))

    def _legal_pairs(self):
        # Pick among highest-saturation uncolored nodes (DSATUR frontier)
        uncol = [i for i in range(self.n) if self.color[i] == -1]
        if not uncol:
            return []
        uncol.sort(key=lambda i: (-len({self.color[j] for j in range(self.n) if self.adj[i, j] > 0 and self.color[j] != -1}), -self.adj[i].sum()))
        cand_nodes = uncol[:4]
        return [(i, c) for i in cand_nodes for c in range(3)]

    def to_graph(self):
        pairs = self._legal_pairs()
        t_rat = (self.n - self.step_i) / self.n
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            sat = len({self.color[j] for j in range(self.n) if self.adj[i, j] > 0 and self.color[j] != -1})
            ent_f[i] = [1, 0, float(self.color[i] != -1), self.adj[i].sum() / 10.0, sat / 3.0, sat / 3.0,
                        0, 0, 1.0, t_rat, float(self.color[i] == -1), sat / 3.0, 0, 0]
            for j in range(i + 1, self.n):
                if self.adj[i, j] > 0:
                    edges.append((i, j, 2, 1.0)); edges.append((j, i, 2, 1.0))
        act_f = np.zeros((len(pairs), NODE_DIM), dtype=np.float32)
        for idx, (i, c) in enumerate(pairs):
            conf = self._conflicts_if(i, c)
            sat = len({self.color[j] for j in range(self.n) if self.adj[i, j] > 0 and self.color[j] != -1})
            # Minimize conflicts & prefer saturating high-constraint nodes cleanly
            imm = -5.0 * conf + 0.8 * sat + 0.1 * float(self.adj[i].sum())
            act_f[idx] = [0, 1, 0, self.adj[i].sum() / 10.0, conf / 4.0, sat / 3.0, 0, 0, 1.0, t_rat, 1.0, sat / 3.0, imm, 0]
            edges.append((self.n + idx, i, 1, 1.0)); edges.append((i, self.n + idx, 1, 1.0))
        return make_graph(self.n, len(pairs), ent_f, act_f, edges), pairs

    def greedy_action(self):
        # Naive first-available-order greedy coloring (ignores saturation order!)
        pairs = self._legal_pairs()
        return int(np.argmin([self._conflicts_if(i, c) for i, c in pairs]))

    def step(self, idx):
        i, c = self._legal_pairs()[idx]
        self.color[i] = c
        self.step_i += 1
        return self.step_i >= self.n

    def score(self):
        conf = sum(1 for i in range(self.n) for j in range(i + 1, self.n) if self.adj[i, j] > 0 and self.color[i] == self.color[j])
        return -float(conf)  # 0.0 = valid 3-coloring!


# =============================================================================
# 4. Yang-Mills (Discrete Lattice Gauge Proxy) — 2D Frustrated Spin-Glass Ground State
# =============================================================================
class LatticeSpinGlassEnv:
    name = "4_yang_mills_lattice_groundstate"
    label = "Yang-Mills Proxy: 2D Lattice Ground State"
    def __init__(self, seed, L=4, steps=16):
        r = np.random.default_rng(seed)
        self.L, self.n, self.max_steps = L, L * L, steps
        self.J = np.zeros((self.n, self.n), dtype=np.float32)
        for y in range(L):
            for x in range(L):
                u = y * L + x
                for dy, dx in [(0, 1), (1, 0)]:
                    v = ((y + dy) % L) * L + ((x + dx) % L)
                    # Frustrated +-1 gauge couplings
                    w = float(r.choice([-1.0, 1.0]) * r.uniform(0.6, 1.6))
                    self.J[u, v] = self.J[v, u] = w
        self.spin = r.choice([-1.0, 1.0], size=self.n).astype(np.float32)
        self.step_i = 0

    def _energy(self):
        return -0.5 * float(self.spin @ self.J @ self.spin)

    def _flip_delta_e(self, i):
        # Energy reduction from flipping spin i (positive = lower energy = better!)
        local_field = float(np.dot(self.J[i], self.spin))
        return -2.0 * float(self.spin[i]) * local_field

    def to_graph(self):
        t_rat = (self.max_steps - self.step_i) / self.max_steps
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            de = self._flip_delta_e(i)
            ent_f[i] = [1, 0, float(self.spin[i] > 0), max(0.0, de) / 6.0, 0.1, max(0.0, de) / 6.0,
                        0, 0, 1.0, t_rat, 1.0, 0, 0, 0]
            for j in range(i + 1, self.n):
                if self.J[i, j] > 0:
                    edges.append((i, j, 3, self.J[i, j] / 2.0)); edges.append((j, i, 3, self.J[i, j] / 2.0))
                elif self.J[i, j] < 0:
                    edges.append((i, j, 2, -self.J[i, j] / 2.0)); edges.append((j, i, 2, -self.J[i, j] / 2.0))
        act_f = np.zeros((self.n + 1, NODE_DIM), dtype=np.float32)
        act_f[0] = [0, 1, 1, 0, 0, 0, 0, 0, 1.0, t_rat, 0, 0, 0.0, 0]
        for i in range(self.n):
            de = self._flip_delta_e(i)
            act_f[i + 1] = [0, 1, float(self.spin[i] > 0), abs(de) / 6.0, 0.1, max(0.0, de) / 6.0,
                            0, 0, 1.0, t_rat, 1.0, 0, de, 0]
            edges.append((self.n + i + 1, i, 1, 1.0)); edges.append((i, self.n + i + 1, 1, 1.0))
        return make_graph(self.n, self.n + 1, ent_f, act_f, edges)

    def greedy_action(self):
        des = [0.0] + [self._flip_delta_e(i) for i in range(self.n)]
        return int(np.argmax(des))

    def step(self, act):
        if act > 0:
            self.spin[act - 1] = -self.spin[act - 1]
        self.step_i += 1
        return self.step_i >= self.max_steps or act == 0

    def score(self):
        return -self._energy()  # higher = lower ground-state energy!


# =============================================================================
# 5. Navier-Stokes (Discrete Flow-Stability Proxy) — Coupled Nonlinear Pressure Control
# =============================================================================
class NonlinearFlowStabilityEnv:
    name = "5_navier_stokes_flow_stability"
    label = "Navier-Stokes Proxy: Nonlinear Flow Control"
    def __init__(self, seed, n=10, horizon=10):
        self.r = np.random.default_rng(seed)
        self.n, self.horizon, self.turn = n, horizon, 0
        self.u = self.r.uniform(0.3, 1.2, size=n).astype(np.float32)  # local velocity/vorticity magnitude
        self.adj = np.zeros((n, n), dtype=np.float32)
        for i in range(n):
            self.adj[i, (i + 1) % n] = 0.28
            self.adj[i, (i + 2) % n] = 0.14
        self.blowup_pen = 0.0

    def _next_u(self, u, damp_idx):
        un = u.copy()
        if damp_idx >= 0:
            un[damp_idx] *= 0.35  # apply local viscosity/damper control
        # Nonlinear advection + convective amplification: u_{t+1} = 0.85 u + 0.18 u^2 + A u
        return np.clip(0.85 * un + 0.18 * (un ** 2) + (self.adj @ un), 0.0, 8.0)

    def to_graph(self):
        t_rat = (self.horizon - self.turn) / self.horizon
        ent_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        edges = []
        for i in range(self.n):
            out_w = float(self.adj[:, i].sum())
            ent_f[i] = [1, 0, min(1.0, self.u[i] / 3.0), self.u[i] / 3.0, 0.1, min(1.5, (self.u[i] ** 2) / 4.0),
                        0, out_w, 1.0, t_rat, 1.0, out_w * self.u[i], 0, out_w]
            for j in range(self.n):
                if self.adj[j, i] > 0:
                    edges.append((i, j, 3, self.adj[j, i]))
        act_f = np.zeros((self.n, NODE_DIM), dtype=np.float32)
        base_next = float(np.sum(np.maximum(0.0, self._next_u(self.u, -1) - 1.5) ** 2))
        for i in range(self.n):
            nxt = self._next_u(self.u, i)
            pen = float(np.sum(np.maximum(0.0, nxt - 1.5) ** 2))
            # 2-step blow-up avoidance gain
            imm = base_next - pen
            act_f[i] = [0, 1, 0, self.u[i] / 3.0, 0.1, min(1.5, (self.u[i] ** 2) / 4.0),
                        0, float(self.adj[:, i].sum()), 1.0, t_rat, 1.0, float(self.adj[:, i].sum()) * self.u[i], imm, 0]
            edges.append((self.n + i, i, 1, 1.0)); edges.append((i, self.n + i, 1, 1.0))
        return make_graph(self.n, self.n, ent_f, act_f, edges)

    def greedy_action(self):
        # Naive local-peak damper (damps highest current u[i], ignoring downstream advection!)
        return int(np.argmax(self.u))

    def step(self, act):
        self.u = self._next_u(self.u, act) + self.r.uniform(0.0, 0.12, size=self.n).astype(np.float32)
        self.blowup_pen += float(np.sum(np.maximum(0.0, self.u - 1.5) ** 2))
        self.turn += 1
        return self.turn >= self.horizon

    def score(self):
        return -float(self.blowup_pen)  # higher (closer to 0) = stable flow, no blow-up!


def main():
    t0 = time.time()
    mdl = load_ugt_v8()
    envs = [Random3SATEnv, MinVertexCoverEnv, Graph3ColorEnv, LatticeSpinGlassEnv, NonlinearFlowStabilityEnv]
    rng = np.random.default_rng(20261228)
    results = {}

    print("=== MILLENNIUM PRIZE COMPUTATIONAL PROXIES (FROZEN UGT v8 — ZERO RETRAINING!) ===", flush=True)
    for cls in envs:
        scores = {"ugt_v8": [], "greedy": [], "random": []}
        for s in range(6000, 6050):
            for mode in scores:
                env = cls(s)
                done = False
                while not done:
                    g = env.to_graph()
                    if isinstance(g[0], tuple):
                        (nf, ef, pm, am), legal = g
                        n_act = len(legal)
                    else:
                        nf, ef, pm, am = g
                        n_act = int(am.sum())
                    n_ent = int(nf.shape[0] - n_act)
                    if mode == "ugt_v8":
                        a = ugt_pick(mdl, nf, ef, pm, am, n_ent)
                    elif mode == "greedy":
                        a = env.greedy_action()
                    else:
                        a = int(rng.integers(0, n_act))
                    done = env.step(a)
                scores[mode].append(env.score())
        m, g_arr, r_arr = (np.array(scores[k]) for k in ("ugt_v8", "greedy", "random"))
        rec = {
            "label": cls.label,
            "ugt_v8_zeroshot": round(float(m.mean()), 3),
            "greedy": round(float(g_arr.mean()), 3),
            "random": round(float(r_arr.mean()), 3),
            "beats_or_ties_greedy": bool(m.mean() >= g_arr.mean() - 1e-6),
            "beats_random": bool(m.mean() > r_arr.mean()),
            "win_or_tie_vs_greedy_pct": round(float(100.0 * np.mean(m >= g_arr - 1e-6)), 1),
        }
        results[cls.name] = rec
        tag = "PASS" if rec["beats_or_ties_greedy"] else "MISS"
        print(f"  [{tag}] {rec['label']:44s} | UGTv8={rec['ugt_v8_zeroshot']:8.3f} | Greedy={rec['greedy']:8.3f} | Random={rec['random']:8.3f} | >=Greedy%={rec['win_or_tie_vs_greedy_pct']:5.1f}%", flush=True)

    summary = {
        "disclaimer": "Computational proxy benchmarks inspired by Millennium Prize Problems — NOT theorem proving.",
        "pure_proof_problems_na_for_ugt": ["Riemann Hypothesis", "Birch and Swinnerton-Dyer", "Hodge Conjecture", "Poincare Conjecture (proved by Perelman 2003)"],
        "beats_or_ties_greedy": f"{sum(r['beats_or_ties_greedy'] for r in results.values())}/5",
        "beats_random": f"{sum(r['beats_random'] for r in results.values())}/5",
        "elapsed_sec": round(time.time() - t0, 1),
        "proxies": results,
    }
    (OUT / "millennium_proxy_results.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY:", json.dumps({k: v for k, v in summary.items() if k != "proxies"}, indent=2))


if __name__ == "__main__":
    main()
