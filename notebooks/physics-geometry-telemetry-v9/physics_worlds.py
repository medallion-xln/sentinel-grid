#!/usr/bin/env python3
"""
Sentinel Grid — Phase 1: Five Ground-Truth Physics, Geometry & Telemetry Worlds
================================================================================
Each world uses a REAL numerical physics engine and exports BOTH:
  - to_graph_v8(): 14-dim node / 4-dim edge (legacy schema for Frozen UGT v8.2 BEFORE baseline)
  - to_graph_v9(): 20-dim node / 8-dim edge (invariant geometric & physics-informed schema for UGT v9)

Worlds:
  1. GravityOrbitalEnv        — 2D N-Body Newtonian Gravity (1/r^2 Velocity-Verlet integrator)
  2. EnergyFlowKirchhoffEnv   — 10-Bus Power/Thermal Network (exact Kirchhoff L*V=P & I^2*R losses)
  3. TrussGeometryEnv         — 2D Pin-Jointed Structural Truss (exact 2D FEM K*u=F & Euler buckling)
  4. HeatWavePDEEnv           — 3x3 2D Advection-Diffusion-Reaction Energy Flux PDE
  5. TelemetryFaultTriageEnv  — Multi-Sensor Noisy/Drifting/Spoofed Telemetry & Physics-Residual Isolation
"""
import math
import numpy as np

NODE_DIM_V8 = 14
EDGE_DIM_V8 = 4
NODE_DIM_V9 = 20
EDGE_DIM_V9 = 8


def zscore_inplace(arr, cols):
    if arr.shape[0] <= 1:
        return
    for c in cols:
        m = arr[:, c].mean()
        s = arr[:, c].std()
        if s > 1e-6:
            arr[:, c] = np.clip((arr[:, c] - m) / s, -4.0, 4.0)


def pack_graph(n_ent, n_act, ent_f, act_f, edges, node_dim, edge_dim, zcols=(5, 11, 12)):
    M = n_ent + n_act
    act_c = act_f.copy()
    zscore_inplace(act_c, zcols)
    nf = np.zeros((M, node_dim), dtype=np.float32)
    nf[:n_ent] = ent_f
    nf[n_ent:] = act_c
    ef = np.zeros((M, M, edge_dim), dtype=np.float32)
    for e in edges:
        u, v = e[0], e[1]
        if len(e) == 4:
            ef[u, v, e[2]] = e[3]
        else:
            ef[u, v, :len(e[2])] = e[2]
    pm = np.ones(M, dtype=bool)
    am = np.zeros(M, dtype=bool)
    am[n_ent:] = True
    return nf, ef, pm, am


# =============================================================================
# 1. GRAVITY & ORBITAL SLINGSHOT CONTROL (2D N-Body Velocity-Verlet, 1/r^2)
# =============================================================================
class GravityOrbitalEnv:
    name = "1_gravity_orbital"
    label = "Gravity & Orbital Control (Velocity-Verlet 1/r^2)"

    def __init__(self, seed, horizon=12):
        r = np.random.default_rng(seed)
        self.horizon = horizon
        self.turn = 0
        self.G = 1.0
        # Central star + 3 perturbing planets
        self.masses = np.array([10.0, float(r.uniform(0.9, 1.8)), float(r.uniform(0.8, 1.5)), float(r.uniform(0.6, 1.3))], dtype=np.float64)
        angles = r.uniform(0, 2 * math.pi, size=3)
        radii = np.array([2.2, 3.6, 5.0])
        self.body_pos = np.zeros((4, 2), dtype=np.float64)
        self.body_vel = np.zeros((4, 2), dtype=np.float64)
        for k in range(3):
            rad = radii[k]
            ang = angles[k]
            self.body_pos[k + 1] = [rad * math.cos(ang), rad * math.sin(ang)]
            v_circ = math.sqrt(self.G * self.masses[0] / rad)
            self.body_vel[k + 1] = [-v_circ * math.sin(ang), v_circ * math.cos(ang)]

        # Probe starts on a perturbed elliptical orbit; target is circular orbit at R_target
        self.r_target = float(r.uniform(2.6, 4.0))
        self.e_target = -0.5 * self.G * self.masses[0] / self.r_target
        p_ang = float(r.uniform(0, 2 * math.pi))
        p_rad = self.r_target * float(r.uniform(0.68, 1.35))
        self.pos = np.array([p_rad * math.cos(p_ang), p_rad * math.sin(p_ang)], dtype=np.float64)
        v_nom = math.sqrt(self.G * self.masses[0] / p_rad) * float(r.uniform(0.78, 1.22))
        self.vel = np.array([-v_nom * math.sin(p_ang), v_nom * math.cos(p_ang)], dtype=np.float64)
        self.fuel = 1.0
        self.total_cost = 0.0
        self.prev_e = self._specific_energy(self.pos, self.vel)
        self.prev_de = 0.0

    def _accel(self, pos, bpos):
        acc = np.zeros(2, dtype=np.float64)
        for j in range(len(self.masses)):
            d = pos - bpos[j]
            r2 = float(d[0] * d[0] + d[1] * d[1]) + 0.12
            inv_r3 = 1.0 / (r2 * math.sqrt(r2))
            acc -= self.G * self.masses[j] * d * inv_r3
        return acc

    def _specific_energy(self, pos, vel):
        r0 = math.hypot(pos[0], pos[1]) + 0.05
        return 0.5 * float(vel[0] ** 2 + vel[1] ** 2) - self.G * self.masses[0] / r0

    def _action_dv(self, act, pos, vel):
        # 7 actions: coast, prograde, retrograde, radial-out, radial-in, strong-prograde, strong-retrograde
        vnorm = math.hypot(vel[0], vel[1]) + 1e-8
        rnorm = math.hypot(pos[0], pos[1]) + 1e-8
        t_hat = vel / vnorm
        r_hat = pos / rnorm
        table = [
            (0.0, np.zeros(2)),
            (0.14, 0.14 * t_hat),
            (0.14, -0.14 * t_hat),
            (0.14, 0.14 * r_hat),
            (0.14, -0.14 * r_hat),
            (0.28, 0.28 * t_hat),
            (0.28, -0.28 * t_hat),
        ]
        return table[act]

    def _simulate_step(self, pos, vel, bpos, bvel, act):
        fuel_cost, dv = self._action_dv(act, pos, vel)
        p = pos.copy()
        v = vel.copy() + dv
        bp = bpos.copy()
        bv = bvel.copy()
        dt = 0.06
        min_clear = 1e9
        for _ in range(5):
            # Velocity-Verlet for probe + circular-ish star gravity for planets
            a0 = self._accel(p, bp)
            p = p + v * dt + 0.5 * a0 * dt * dt
            # Advance planets around star
            for k in range(1, 4):
                d = bp[k]
                r2 = float(d[0] * d[0] + d[1] * d[1]) + 0.05
                ap = -self.G * self.masses[0] * d / (r2 * math.sqrt(r2))
                bv[k] += ap * dt
                bp[k] += bv[k] * dt
            a1 = self._accel(p, bp)
            v = v + 0.5 * (a0 + a1) * dt
            for k in range(4):
                min_clear = min(min_clear, math.hypot(p[0] - bp[k][0], p[1] - bp[k][1]))

        rad = math.hypot(p[0], p[1])
        e_now = self._specific_energy(p, v)
        # Orbital error + radius tracking + collision penalty + fuel penalty
        step_cost = 1.8 * abs(e_now - self.e_target) + 0.9 * abs(rad - self.r_target) + 0.35 * fuel_cost
        if min_clear < 0.55:
            step_cost += 6.0 * (0.55 - min_clear)
        if rad > 7.5 or rad < 0.7:
            step_cost += 3.0
        return p, v, bp, bv, step_cost

    def _build_graph(self, v9=False):
        t_rat = (self.horizon - self.turn) / self.horizon
        n_ent = 5  # 0=probe, 1..4=star + 3 planets
        n_act = 7
        nd = NODE_DIM_V9 if v9 else NODE_DIM_V8
        ed = EDGE_DIM_V9 if v9 else EDGE_DIM_V8
        ent_f = np.zeros((n_ent, nd), dtype=np.float32)
        act_f = np.zeros((n_act, nd), dtype=np.float32)
        edges = []

        e_now = self._specific_energy(self.pos, self.vel)
        rad = math.hypot(self.pos[0], self.pos[1])
        spd = math.hypot(self.vel[0], self.vel[1])
        acc = self._accel(self.pos, self.body_pos)
        acc_mag = math.hypot(acc[0], acc[1])

        ent_f[0, :14] = [1, 0, rad / 6.0, spd / 4.0, abs(e_now - self.e_target) / 3.0, abs(rad - self.r_target) / 3.0,
                         0, 0, self.fuel, t_rat, 1.0, (e_now - self.e_target) / 3.0, 0, 0]
        if v9:
            ent_f[0, 14:20] = [e_now / 3.0, spd / 4.0, acc_mag / 4.0, (rad - self.r_target) / 3.0, 1.0, max(0.0, 1.0 - abs(rad - self.r_target) / 3.0)]

        for k in range(4):
            d = self.body_pos[k] - self.pos
            dist = math.hypot(d[0], d[1])
            inv_r2 = 1.0 / (1.0 + dist * dist)
            phi_k = -self.G * self.masses[k] / (dist + 0.2)
            ent_f[k + 1, :14] = [1, 0, self.masses[k] / 10.0, dist / 6.0, inv_r2, abs(phi_k) / 5.0,
                                 0, 0, 1.0, t_rat, 0, inv_r2, 0, 0]
            if v9:
                ent_f[k + 1, 14:20] = [phi_k / 5.0, math.hypot(*self.body_vel[k]) / 4.0, 0.0, 0.0, 1.0, min(1.0, dist / 2.0)]
                evec = np.array([0, 0, 1.0 if dist < 1.2 else 0.0, inv_r2, dist / 6.0, inv_r2, (phi_k - e_now) / 5.0, self.masses[k] / 10.0], dtype=np.float32)
                edges.append((k + 1, 0, evec)); edges.append((0, k + 1, evec))
            else:
                edges.append((k + 1, 0, 3, float(inv_r2))); edges.append((0, k + 1, 3, float(inv_r2)))

        # Actions
        _, _, _, _, c_coast = self._simulate_step(self.pos, self.vel, self.body_pos, self.body_vel, 0)
        for a in range(n_act):
            p1, v1, _, _, c1 = self._simulate_step(self.pos, self.vel, self.body_pos, self.body_vel, a)
            fc, _ = self._action_dv(a, self.pos, self.vel)
            e1 = self._specific_energy(p1, v1)
            r1 = math.hypot(p1[0], p1[1])
            imm = c_coast - c1  # 1-step orbital gain
            act_f[a, :14] = [0, 1, r1 / 6.0, math.hypot(v1[0], v1[1]) / 4.0, fc, abs(e1 - self.e_target) / 3.0,
                             0, 0, self.fuel, t_rat, 1.0, (e1 - self.e_target) / 3.0, imm, 0]
            if v9:
                act_f[a, 14:20] = [e1 / 3.0, (e1 - e_now), acc_mag / 4.0, (r1 - self.r_target) / 3.0, 1.0, max(0.0, 1.0 - c1 / 5.0)]
                evec = np.array([0, 1.0, 0, 0, abs(r1 - rad) / 2.0, 1.0 / (1.0 + fc), (e1 - e_now) / 3.0, 1.0], dtype=np.float32)
                edges.append((n_ent + a, 0, evec)); edges.append((0, n_ent + a, evec))
            else:
                edges.append((n_ent + a, 0, 1, 1.0)); edges.append((0, n_ent + a, 1, 1.0))

        return pack_graph(n_ent, n_act, ent_f, act_f, edges, nd, ed)

    def to_graph_v8(self): return self._build_graph(v9=False)
    def to_graph_v9(self): return self._build_graph(v9=True)

    def greedy_action(self):
        # Naive 1-step orbital energy rule (prograde if below target energy, retrograde if above)
        e_now = self._specific_energy(self.pos, self.vel)
        if abs(e_now - self.e_target) < 0.08:
            return 0
        return 1 if e_now < self.e_target else 2

    def strong_solver_action(self):
        # Real Physics Comparator: 2-Step Velocity-Verlet Optimal Delta-V Lookahead
        best_a, best_c = 0, 1e18
        for a1 in range(7):
            p1, v1, bp1, bv1, c1 = self._simulate_step(self.pos, self.vel, self.body_pos, self.body_vel, a1)
            for a2 in range(7):
                _, _, _, _, c2 = self._simulate_step(p1, v1, bp1, bv1, a2)
                if c1 + c2 < best_c:
                    best_c, best_a = c1 + c2, a1
        return best_a

    def step(self, act):
        self.pos, self.vel, self.body_pos, self.body_vel, c = self._simulate_step(self.pos, self.vel, self.body_pos, self.body_vel, act)
        fc, _ = self._action_dv(act, self.pos, self.vel)
        self.fuel = max(0.0, self.fuel - 0.15 * fc)
        self.total_cost += c
        self.turn += 1
        return self.turn >= self.horizon

    def score(self):
        return -float(self.total_cost)


# =============================================================================
# 2. ENERGY FLOW & KIRCHHOFF GRID CONSERVATION (L*V = P, I^2*R Loss & Thermal Limits)
# =============================================================================
class EnergyFlowKirchhoffEnv:
    name = "2_energy_flow_kirchhoff"
    label = "Energy Flow & Grid Conservation (Kirchhoff I^2*R)"

    def __init__(self, seed, n=10, horizon=10):
        self.r = np.random.default_rng(seed)
        self.n, self.horizon, self.turn = n, horizon, 0
        # Build connected symmetric conductance graph G_ij
        self.G = np.zeros((n, n), dtype=np.float64)
        for i in range(n):
            j = (i + 1) % n
            g = float(self.r.uniform(1.2, 3.0))
            self.G[i, j] = self.G[j, i] = g
        for i in range(0, n, 2):
            j = (i + 3) % n
            g = float(self.r.uniform(0.8, 2.2))
            self.G[i, j] = self.G[j, i] = g
        self.I_max = np.where(self.G > 0, 1.35 * np.sqrt(self.G), 0.0)
        self.L = np.diag(self.G.sum(axis=1)) - self.G
        # Ground reference bus 0 for unique Kirchhoff solution
        self.L_red_inv = np.linalg.inv(self.L[1:, 1:])
        self.P = self.r.uniform(-1.6, 1.6, size=n).astype(np.float64)
        self.P -= self.P.mean()
        self.total_loss = 0.0

    def _solve_kirchhoff(self, P):
        # Enforce zero-sum conservation via slack bus 0
        V = np.zeros(self.n, dtype=np.float64)
        V[1:] = self.L_red_inv @ P[1:]
        dV = V[:, None] - V[None, :]
        I = self.G * dV
        # Resistive loss P_loss = 0.5 * sum(G_ij * (V_i - V_j)^2) = 0.5 * sum(I_ij^2 / G_ij)
        loss = 0.5 * float(np.sum(self.G * (dV ** 2)))
        overload = 0.5 * float(np.sum(np.maximum(0.0, np.abs(I) - self.I_max) ** 2))
        return V, I, loss + 8.0 * overload

    def _apply_action(self, P, act):
        P2 = P.copy()
        # Dispatch battery/shunt injection to cancel local imbalance at bus `act`
        delta = -0.75 * P2[act]
        P2[act] += delta
        P2[0] -= delta  # slack bus conservation
        return P2

    def _build_graph(self, v9=False):
        t_rat = (self.horizon - self.turn) / self.horizon
        nd = NODE_DIM_V9 if v9 else NODE_DIM_V8
        ed = EDGE_DIM_V9 if v9 else EDGE_DIM_V8
        V, I, base_cost = self._solve_kirchhoff(self.P)
        ent_f = np.zeros((self.n, nd), dtype=np.float32)
        act_f = np.zeros((self.n, nd), dtype=np.float32)
        edges = []

        for i in range(self.n):
            max_line_ratio = float(np.max(np.abs(I[i]) / np.maximum(self.I_max[i], 1e-6)))
            ent_f[i, :14] = [1, 0, V[i] / 2.0, abs(self.P[i]) / 2.0, max_line_ratio, abs(self.P[i]) / 2.0,
                             0, float(self.G[i].sum()) / 10.0, 1.0, t_rat, 1.0, max_line_ratio, 0, 0]
            if v9:
                ent_f[i, 14:20] = [V[i] / 2.0, self.P[i] / 2.0, 0.0, self.P[i] / 2.0, 1.0, max(0.0, 1.0 - max_line_ratio)]
            for j in range(i + 1, self.n):
                if self.G[i, j] > 0:
                    if v9:
                        dv = float(V[j] - V[i])
                        g = float(self.G[i, j])
                        evec = np.array([0, 0, 1.0 if abs(I[i, j]) > self.I_max[i, j] else 0.0, g / 3.0,
                                         1.0 / (g + 0.2), g / (1.0 + g), dv / 2.0, g / 3.0], dtype=np.float32)
                        edges.append((i, j, evec))
                        evec_rev = evec.copy(); evec_rev[6] = -evec_rev[6]
                        edges.append((j, i, evec_rev))
                    else:
                        edges.append((i, j, 3, float(self.G[i, j] / 3.0)))
                        edges.append((j, i, 3, float(self.G[i, j] / 3.0)))

        for i in range(self.n):
            P2 = self._apply_action(self.P, i)
            V2, _, c2 = self._solve_kirchhoff(P2)
            imm = base_cost - c2
            act_f[i, :14] = [0, 1, V2[i] / 2.0, abs(self.P[i]) / 2.0, 0.1, abs(self.P[i]) / 2.0,
                             0, float(self.G[i].sum()) / 10.0, 1.0, t_rat, 1.0, abs(V[i]), imm, 0]
            if v9:
                act_f[i, 14:20] = [V2[i] / 2.0, (V2[i] - V[i]), 0.0, P2[i] / 2.0, 1.0, max(0.0, 1.0 - c2 / 5.0)]
                evec = np.array([0, 1.0, 0, 0, 0.0, 1.0, float(V2[i] - V[i]), 1.0], dtype=np.float32)
                edges.append((self.n + i, i, evec)); edges.append((i, self.n + i, evec))
            else:
                edges.append((self.n + i, i, 1, 1.0)); edges.append((i, self.n + i, 1, 1.0))

        return pack_graph(self.n, self.n, ent_f, act_f, edges, nd, ed)

    def to_graph_v8(self): return self._build_graph(v9=False)
    def to_graph_v9(self): return self._build_graph(v9=True)

    def greedy_action(self):
        # Naive local imbalance damper (picks largest |P[i]| ignoring network conductance & thermal bottleneck!)
        return int(np.argmax(np.abs(self.P[1:]))) + 1

    def strong_solver_action(self):
        # Exact Kirchhoff Sensitivity Dispatch
        best_a, best_c = 0, 1e18
        for i in range(self.n):
            _, _, c = self._solve_kirchhoff(self._apply_action(self.P, i))
            if c < best_c:
                best_c, best_a = c, i
        return best_a

    def step(self, act):
        self.P = self._apply_action(self.P, act)
        _, _, c = self._solve_kirchhoff(self.P)
        self.total_loss += c
        # Next-step renewable/load drift
        self.P += self.r.normal(0.0, 0.55, size=self.n)
        self.P -= self.P.mean()
        self.turn += 1
        return self.turn >= self.horizon

    def score(self):
        return -float(self.total_loss)


# =============================================================================
# 3. 2D GEOMETRIC TRUSS & STRUCTURAL EQUILIBRIUM (Exact 2D FEM K*u = F & Buckling)
# =============================================================================
class TrussGeometryEnv:
    name = "3_truss_geometry"
    label = "2D Structural Truss Geometry (FEM K*u=F & Buckling)"

    def __init__(self, seed, horizon=6):
        self.r = np.random.default_rng(seed)
        self.horizon = horizon
        self.turn = 0
        # 6-node 2D bridge/cantilever truss: nodes 0,1 pinned; nodes 2..5 free
        self.coords = np.array([
            [0.0, 0.0], [0.0, 2.0],
            [2.0, 0.1 + self.r.uniform(-0.2, 0.2)], [2.0, 2.0 + self.r.uniform(-0.2, 0.2)],
            [4.0, 0.2 + self.r.uniform(-0.2, 0.2)], [4.0, 1.9 + self.r.uniform(-0.2, 0.2)],
        ], dtype=np.float64)
        self.members = [
            (0, 2), (1, 3), (0, 3), (1, 2), (2, 3),
            (2, 4), (3, 5), (2, 5), (3, 4), (4, 5),
        ]
        self.n_nodes = len(self.coords)
        self.n_mem = len(self.members)
        self.EA = self.r.uniform(8.0, 16.0, size=self.n_mem).astype(np.float64)
        self.lengths = np.array([
            math.hypot(*(self.coords[v] - self.coords[u])) for u, v in self.members
        ], dtype=np.float64)
        self.loads = np.zeros((self.n_nodes, 2), dtype=np.float64)
        self._sample_loads()
        self.total_strain = 0.0

    def _sample_loads(self):
        self.loads[:] = 0.0
        for i in range(2, self.n_nodes):
            self.loads[i, 0] = float(self.r.uniform(-1.5, 1.5))
            self.loads[i, 1] = float(self.r.uniform(-4.5, -0.5))

    def _solve_fem(self, EA):
        n = self.n_nodes
        K = np.zeros((2 * n, 2 * n), dtype=np.float64)
        for m, (u, v) in enumerate(self.members):
            d = self.coords[v] - self.coords[u]
            L = self.lengths[m]
            c, s = d[0] / L, d[1] / L
            k = EA[m] / L
            ke = k * np.array([
                [c * c, c * s, -c * c, -c * s],
                [c * s, s * s, -c * s, -s * s],
                [-c * c, -c * s, c * c, c * s],
                [-c * s, -s * s, c * s, s * s],
            ])
            idx = [2 * u, 2 * u + 1, 2 * v, 2 * v + 1]
            K[np.ix_(idx, idx)] += ke
        # Free DOFs: nodes 2..5 (DOFs 4..11)
        free = list(range(4, 2 * n))
        F = self.loads.reshape(-1)
        u_vec = np.zeros(2 * n, dtype=np.float64)
        u_vec[free] = np.linalg.solve(K[np.ix_(free, free)] + 1e-6 * np.eye(len(free)), F[free])
        strain_e = 0.5 * float(F[free] @ u_vec[free])
        # Compute axial forces & Euler buckling penalty (compression < -P_cr)
        axial = np.zeros(self.n_mem, dtype=np.float64)
        buckle_pen = 0.0
        for m, (u, v) in enumerate(self.members):
            d = self.coords[v] - self.coords[u]
            L = self.lengths[m]
            c, s = d[0] / L, d[1] / L
            du = u_vec[2 * v] - u_vec[2 * u]
            dv = u_vec[2 * v + 1] - u_vec[2 * u + 1]
            axial[m] = (EA[m] / L) * (c * du + s * dv)
            p_cr = 0.65 * EA[m] / (L * L)
            if axial[m] < -p_cr:
                buckle_pen += 2.5 * ((-axial[m]) - p_cr) ** 2
        return u_vec, axial, strain_e + buckle_pen

    def _build_graph(self, v9=False):
        t_rat = (self.horizon - self.turn) / self.horizon
        nd = NODE_DIM_V9 if v9 else NODE_DIM_V8
        ed = EDGE_DIM_V9 if v9 else EDGE_DIM_V8
        u_vec, axial, base_c = self._solve_fem(self.EA)
        ent_f = np.zeros((self.n_nodes, nd), dtype=np.float32)
        act_f = np.zeros((self.n_mem, nd), dtype=np.float32)
        edges = []

        for i in range(self.n_nodes):
            disp = math.hypot(u_vec[2 * i], u_vec[2 * i + 1])
            fmag = math.hypot(self.loads[i, 0], self.loads[i, 1])
            ent_f[i, :14] = [1, 0, self.coords[i, 0] / 4.0, self.coords[i, 1] / 2.0, disp, fmag / 5.0,
                             0, float(i >= 2), 1.0, t_rat, 1.0, disp, 0, 0]
            if v9:
                ent_f[i, 14:20] = [disp, fmag / 5.0, 0.0, 0.0, 1.0, max(0.0, 1.0 - disp)]

        for m, (u, v) in enumerate(self.members):
            L = float(self.lengths[m])
            stiff = float(self.EA[m] / L)
            if v9:
                evec = np.array([0, 0, 1.0 if axial[m] < 0 else 0.0, 1.0 if axial[m] > 0 else 0.0,
                                 L / 4.0, 1.0 / (1.0 + L * L), float(axial[m]) / 10.0, stiff / 10.0], dtype=np.float32)
                edges.append((u, v, evec)); edges.append((v, u, evec))
            else:
                edges.append((u, v, 2 if axial[m] < 0 else 3, min(1.0, abs(float(axial[m])) / 10.0)))
                edges.append((v, u, 2 if axial[m] < 0 else 3, min(1.0, abs(float(axial[m])) / 10.0)))

            EA2 = self.EA.copy(); EA2[m] *= 1.65
            _, _, c2 = self._solve_fem(EA2)
            imm = base_c - c2
            act_f[m, :14] = [0, 1, L / 4.0, stiff / 10.0, abs(float(axial[m])) / 10.0, max(0.0, -float(axial[m])) / 10.0,
                             0, 0, 1.0, t_rat, 1.0, abs(float(axial[m])) / 10.0, imm, 0]
            if v9:
                act_f[m, 14:20] = [abs(float(axial[m])) / 10.0, float(axial[m]) / 10.0, 0.0, 0.0, 1.0, max(0.0, 1.0 - c2 / 10.0)]
                ev_a = np.array([0, 1.0, 0, 0, L / 4.0, 1.0 / (1.0 + L * L), float(axial[m]) / 10.0, stiff / 10.0], dtype=np.float32)
                edges.append((self.n_nodes + m, u, ev_a)); edges.append((self.n_nodes + m, v, ev_a))
                edges.append((u, self.n_nodes + m, ev_a)); edges.append((v, self.n_nodes + m, ev_a))
            else:
                edges.append((self.n_nodes + m, u, 1, 1.0)); edges.append((self.n_nodes + m, v, 1, 1.0))

        return pack_graph(self.n_nodes, self.n_mem, ent_f, act_f, edges, nd, ed)

    def to_graph_v8(self): return self._build_graph(v9=False)
    def to_graph_v9(self): return self._build_graph(v9=True)

    def greedy_action(self):
        # Naive stress heuristic: reinforce highest |axial force| member (ignores buckling L^2 and global redistribution!)
        _, axial, _ = self._solve_fem(self.EA)
        return int(np.argmax(np.abs(axial)))

    def strong_solver_action(self):
        # Exact FEM sensitivity solver
        best_m, best_c = 0, 1e18
        for m in range(self.n_mem):
            EA2 = self.EA.copy(); EA2[m] *= 1.65
            _, _, c2 = self._solve_fem(EA2)
            if c2 < best_c:
                best_c, best_m = c2, m
        return best_m

    def step(self, act):
        self.EA[act] *= 1.65
        _, _, c = self._solve_fem(self.EA)
        self.total_strain += c
        self._sample_loads()
        self.turn += 1
        return self.turn >= self.horizon

    def score(self):
        return -float(self.total_strain)


# =============================================================================
# 4. 2D ADVECTION-DIFFUSION-REACTION HEAT/WAVE FLUX PDE (3x3 Mesh)
# =============================================================================
class HeatWavePDEEnv:
    name = "4_heat_wave_pde"
    label = "2D Advection-Diffusion-Reaction Energy Flux PDE"

    def __init__(self, seed, L=3, horizon=10):
        self.r = np.random.default_rng(seed)
        self.L, self.n, self.horizon, self.turn = L, L * L, horizon, 0
        self.T = self.r.uniform(0.5, 1.5, size=self.n).astype(np.float64)
        self.prev_T = self.T.copy()
        self.D = np.zeros((self.n, self.n), dtype=np.float64)
        self.Adv = np.zeros((self.n, self.n), dtype=np.float64)
        for y in range(L):
            for x in range(L):
                u = y * L + x
                for dy, dx in [(0, 1), (1, 0)]:
                    if y + dy < L and x + dx < L:
                        v = (y + dy) * L + (x + dx)
                        d_coeff = float(self.r.uniform(0.08, 0.20))
                        self.D[u, v] = self.D[v, u] = d_coeff
                        # Directed advection (wind from top-left to bottom-right)
                        self.Adv[v, u] = float(self.r.uniform(0.08, 0.16))
        self.total_cost = 0.0

    def _next_T(self, T, cool_idx):
        Tn = T.copy()
        if cool_idx >= 0:
            Tn[cool_idx] *= 0.40  # localized heat sink / flux absorber
        # Diffusion: sum_j D_ij (T_j - T_i) + Advection: Adv @ T + Nonlinear reaction: 0.14 * T^2
        diff = (self.D @ Tn) - (self.D.sum(axis=1) * Tn)
        adv = (self.Adv @ Tn) - (self.Adv.sum(axis=0) * Tn) * 0.5
        return np.clip(Tn + diff + adv + 0.14 * (Tn ** 2) + 0.04, 0.0, 6.0)

    def _build_graph(self, v9=False):
        t_rat = (self.horizon - self.turn) / self.horizon
        nd = NODE_DIM_V9 if v9 else NODE_DIM_V8
        ed = EDGE_DIM_V9 if v9 else EDGE_DIM_V8
        ent_f = np.zeros((self.n, nd), dtype=np.float32)
        act_f = np.zeros((self.n, nd), dtype=np.float32)
        edges = []
        dT = self.T - self.prev_T

        for i in range(self.n):
            ent_f[i, :14] = [1, 0, self.T[i] / 3.0, dT[i], 0.1, (self.T[i] ** 2) / 5.0,
                             0, float(self.Adv[:, i].sum()), 1.0, t_rat, 1.0, self.T[i] / 3.0, 0, 0]
            if v9:
                ent_f[i, 14:20] = [self.T[i] / 3.0, dT[i], 0.14 * (self.T[i] ** 2), float((self.D @ self.T)[i] - self.D[i].sum() * self.T[i]), 1.0, max(0.0, 1.0 - self.T[i] / 2.0)]
            for j in range(self.n):
                if self.D[i, j] > 0 or self.Adv[j, i] > 0:
                    if v9:
                        evec = np.array([0, 0, 0, float(self.Adv[j, i] * 4.0), 1.0, 0.5, float(self.T[j] - self.T[i]) / 2.0, float(self.D[i, j] * 5.0)], dtype=np.float32)
                        edges.append((i, j, evec))
                    else:
                        edges.append((i, j, 3, float(self.D[i, j] + self.Adv[j, i])))

        base_nxt = self._next_T(self.T, -1)
        base_pen = float(np.sum(np.maximum(0.0, base_nxt - 1.3) ** 2))
        for i in range(self.n):
            nxt = self._next_T(self.T, i)
            pen = float(np.sum(np.maximum(0.0, nxt - 1.3) ** 2))
            imm = base_pen - pen
            act_f[i, :14] = [0, 1, self.T[i] / 3.0, dT[i], 0.1, (self.T[i] ** 2) / 5.0,
                             0, float(self.Adv[:, i].sum()), 1.0, t_rat, 1.0, self.T[i] / 3.0, imm, 0]
            if v9:
                act_f[i, 14:20] = [nxt[i] / 3.0, nxt[i] - self.T[i], 0.0, 0.0, 1.0, max(0.0, 1.0 - pen / 5.0)]
                ev_a = np.array([0, 1.0, 0, 0, 0.0, 1.0, float(nxt[i] - self.T[i]), 1.0], dtype=np.float32)
                edges.append((self.n + i, i, ev_a)); edges.append((i, self.n + i, ev_a))
            else:
                edges.append((self.n + i, i, 1, 1.0)); edges.append((i, self.n + i, 1, 1.0))

        return pack_graph(self.n, self.n, ent_f, act_f, edges, nd, ed)

    def to_graph_v8(self): return self._build_graph(v9=False)
    def to_graph_v9(self): return self._build_graph(v9=True)

    def greedy_action(self):
        return int(np.argmax(self.T))

    def strong_solver_action(self):
        # 2-Step PDE MPC
        best_a, best_c = 0, 1e18
        for a1 in range(self.n):
            t1 = self._next_T(self.T, a1)
            c1 = float(np.sum(np.maximum(0.0, t1 - 1.3) ** 2))
            for a2 in range(self.n):
                t2 = self._next_T(t1, a2)
                c2 = float(np.sum(np.maximum(0.0, t2 - 1.3) ** 2))
                if c1 + c2 < best_c:
                    best_c, best_a = c1 + c2, a1
        return best_a

    def step(self, act):
        self.prev_T = self.T.copy()
        self.T = self._next_T(self.T, act) + self.r.uniform(0.0, 0.08, size=self.n)
        self.total_cost += float(np.sum(np.maximum(0.0, self.T - 1.3) ** 2))
        self.turn += 1
        return self.turn >= self.horizon

    def score(self):
        return -float(self.total_cost)


# =============================================================================
# 5. NOISY TELEMETRY & SENSOR-FUSION FAULT TRIAGE (Kalman Residual vs. Spoofing)
# =============================================================================
class TelemetryFaultTriageEnv:
    name = "5_telemetry_fault_triage"
    label = "Noisy Telemetry & Sensor-Spoofing Fault Triage"

    def __init__(self, seed, n=10, horizon=10):
        self.r = np.random.default_rng(seed)
        self.n, self.horizon, self.turn = n, horizon, 0
        # Physical coupling matrix A (ring + chords)
        self.A = np.zeros((n, n), dtype=np.float64)
        for i in range(n):
            self.A[i, (i + 1) % n] = 0.25
            self.A[i, (i - 1) % n] = 0.25
            self.A[i, (i + 3) % n] = 0.15
        self.x_true = self.r.uniform(0.1, 0.3, size=n).astype(np.float64)
        self.sensor_sigma = self.r.uniform(0.03, 0.25, size=n).astype(np.float64)
        self.real_fault = np.zeros(n, dtype=np.float64)
        self.spoof_bias = np.zeros(n, dtype=np.float64)
        # Inject 2 real physical faults + 2 spoofed/drifting sensors!
        f_nodes = self.r.choice(n, size=4, replace=False)
        for idx in f_nodes[:2]:
            self.real_fault[idx] = float(self.r.uniform(0.55, 0.85))
        for idx in f_nodes[2:]:
            self.spoof_bias[idx] = float(self.r.uniform(0.95, 1.45))  # looks scarier than real faults!
            self.sensor_sigma[idx] = float(self.r.uniform(0.35, 0.65))  # noisier sensor
        self.y_obs = self._observe()
        self.prev_y = self.y_obs.copy()
        self.total_damage = 0.0

    def _observe(self):
        return self.x_true + self.spoof_bias + self.r.normal(0.0, self.sensor_sigma)

    def _physics_fused_estimate(self):
        # Neighbor-corroborated physical estimate: a real fault elevates its neighbors via A!
        conf = 1.0 / (1.0 + 4.0 * self.sensor_sigma ** 2)
        nbr_avg = (self.A @ (self.y_obs * conf)) / np.maximum(self.A @ conf, 1e-6)
        # Residual between raw reading and neighbor-corroborated physical state
        spoof_residual = np.maximum(0.0, self.y_obs - nbr_avg - 0.35)
        fused = conf * self.y_obs + (1.0 - conf) * nbr_avg - 0.6 * spoof_residual
        return fused, spoof_residual, conf

    def _build_graph(self, v9=False):
        t_rat = (self.horizon - self.turn) / self.horizon
        nd = NODE_DIM_V9 if v9 else NODE_DIM_V8
        ed = EDGE_DIM_V9 if v9 else EDGE_DIM_V8
        fused, spoof_res, conf = self._physics_fused_estimate()
        dy = self.y_obs - self.prev_y
        ent_f = np.zeros((self.n, nd), dtype=np.float32)
        act_f = np.zeros((self.n, nd), dtype=np.float32)
        edges = []

        for i in range(self.n):
            ent_f[i, :14] = [1, 0, self.y_obs[i] / 2.0, dy[i], self.sensor_sigma[i], self.y_obs[i] / 2.0,
                             0, conf[i], 1.0, t_rat, 1.0, fused[i], 0, 0]
            if v9:
                ent_f[i, 14:20] = [self.y_obs[i] / 2.0, dy[i], 0.0, spoof_res[i], conf[i], max(0.0, 1.0 - fused[i])]
            for j in range(self.n):
                if self.A[i, j] > 0:
                    if v9:
                        evec = np.array([0, 0, 0, float(self.A[i, j] * 3.0), 1.0, 0.5, float(self.y_obs[j] - self.y_obs[i]), float(self.A[i, j] * 3.0)], dtype=np.float32)
                        edges.append((i, j, evec))
                    else:
                        edges.append((i, j, 3, float(self.A[i, j])))

        for i in range(self.n):
            # Note: in v8, imm only sees raw reading y_obs (so greedy gets fooled by spoofed sensors!),
            # whereas v9 + graph message passing can cross-check neighbors & confidence!
            imm = float(self.y_obs[i]) * float(conf[i])
            act_f[i, :14] = [0, 1, self.y_obs[i] / 2.0, dy[i], self.sensor_sigma[i], self.y_obs[i] / 2.0,
                             0, conf[i], 1.0, t_rat, 1.0, fused[i], imm, 0]
            if v9:
                act_f[i, 14:20] = [fused[i], dy[i], 0.0, spoof_res[i], conf[i], max(0.0, 1.0 - fused[i])]
                ev_a = np.array([0, 1.0, 0, 0, 0.0, float(conf[i]), -float(spoof_res[i]), float(conf[i])], dtype=np.float32)
                edges.append((self.n + i, i, ev_a)); edges.append((i, self.n + i, ev_a))
            else:
                edges.append((self.n + i, i, 1, 1.0)); edges.append((i, self.n + i, 1, 1.0))

        return pack_graph(self.n, self.n, ent_f, act_f, edges, nd, ed)

    def to_graph_v8(self): return self._build_graph(v9=False)
    def to_graph_v9(self): return self._build_graph(v9=True)

    def greedy_action(self):
        # Naive telemetry alarm: trusts the loudest raw sensor reading (gets tricked by spoofed sensors!)
        return int(np.argmax(self.y_obs))

    def strong_solver_action(self):
        # Physics-Residual / Kalman Sensor-Fusion Detector
        fused, _, _ = self._physics_fused_estimate()
        return int(np.argmax(fused))

    def step(self, act):
        # Repairing a node clears any REAL fault at `act` (and recalibrates sensor slightly)
        self.real_fault[act] *= 0.12
        self.x_true[act] *= 0.35
        self.spoof_bias[act] *= 0.85
        # True physical cascade propagation
        self.x_true = np.clip(0.65 * self.x_true + (self.A @ self.x_true) + self.real_fault, 0.0, 5.0)
        self.total_damage += float(np.sum(np.maximum(0.0, self.x_true - 0.75) ** 2))
        self.prev_y = self.y_obs.copy()
        self.y_obs = self._observe()
        self.turn += 1
        return self.turn >= self.horizon

    def score(self):
        return -float(self.total_damage)


ALL_PHYSICS_ENVS = [
    GravityOrbitalEnv,
    EnergyFlowKirchhoffEnv,
    TrussGeometryEnv,
    HeatWavePDEEnv,
    TelemetryFaultTriageEnv,
]
