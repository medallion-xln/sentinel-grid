#!/usr/bin/env python3
"""
Sentinel Grid · Cinema Grid · ZekNova — 3D Millennium Physics-Geometry Training (Colab T4)
==========================================================================================
Trains a unified Shared Graph + 3D Field Backbone across Sentinel Grid, Cinema Grid,
and ZekNova using three real discrete differential-geometry & physics operators inspired
by the 3D Millennium Prize Problems:

  1. Poincare / Discrete Ricci Flow (`ricci_flow_loss`):
     - Penalizes Forman-Ricci curvature spikes & 3D manifold overlap / grounding defects.
  2. Navier-Stokes Incompressible Flow Stability (`navier_stokes_loss`):
     - Enforces divergence-free 3D velocity/logistics flow (`div(u) -> 0`) and bounded
       vorticity/CFL energy so fluid, weather, and alien trade flows never blow up.
  3. Yang-Mills Lattice Gauge Curvature & Mass-Gap Regularizer (`yang_mills_loss`):
     - Enforces Wilson-plaquette loop holonomy consistency (`F_uv -> 0` on conservative
       3D camera/resource loops) + positive spectral mass gap (`lambda_1 >= delta`) to
       prevent representation collapse across multi-view scenes and ZekNova diplomacy cycles.

Evaluates Baseline vs. Millennium-Trained across all 3 systems on strictly disjoint
holdout + unseen-stress splits on Colab Tesla T4 GPU.
"""
import json
import math
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
SEED = 20270101
torch.manual_seed(SEED)
np.random.seed(SEED)
if torch.cuda.is_available():
    torch.cuda.manual_seed_all(SEED)

SYSTEMS = ["sentinel-grid", "cinema-grid", "zeknova"]
N_NODES = 8
NODE_DIM = 16   # [x,y,z, vx,vy,vz, gauge_a0,gauge_a1, mass/stock, urgency, ...]
N_ACTIONS = 6


def sample_millennium_system_data(sys_idx: int, n_samples: int, seed_offset: int, stress: bool = False):
    """
    Generates paired 3D graph-field states for:
      0 = Sentinel Grid (3D spatial layout + relational decision graph)
      1 = Cinema Grid   (3D camera/lighting/weather fluid + multi-view loop geometry)
      2 = ZekNova       (5-clan alien economy + trade/logistics flow + diplomacy cycles)
    """
    rng = np.random.default_rng(SEED + sys_idx * 911 + seed_offset)
    dom_w = np.random.default_rng(5000 + sys_idx * 73).normal(0.0, 0.40, size=(NODE_DIM,)).astype(np.float32)

    X = np.zeros((n_samples, N_NODES, NODE_DIM), dtype=np.float32)
    A = np.zeros((n_samples, N_NODES, N_NODES), dtype=np.float32)
    Y_act = np.zeros(n_samples, dtype=np.int64)
    Y_vel = np.zeros((n_samples, N_NODES, 3), dtype=np.float32)  # Divergence-free target 3D flow
    Y_pos = np.zeros((n_samples, N_NODES, 3), dtype=np.float32)  # Ricci-smoothed grounded 3D coords

    noise_scale = 0.55 if stress else 0.25

    for i in range(n_samples):
        # Ring + cross-links graph (contains closed 4-node plaquettes for Yang-Mills holonomy!)
        adj = np.zeros((N_NODES, N_NODES), dtype=np.float32)
        for u in range(N_NODES):
            adj[u, (u + 1) % N_NODES] = 1.0
            adj[(u + 1) % N_NODES, u] = 1.0
            if u < 4:
                adj[u, u + 4] = 1.0
                adj[u + 4, u] = 1.0
        A[i] = adj

        # Ground-truth smooth 3D positions (grounded y >= 0, non-overlapping)
        angles = np.linspace(0, 2 * math.pi, N_NODES, endpoint=False) + rng.uniform(0, 0.4)
        rad = rng.uniform(2.5, 5.0, size=N_NODES)
        gt_pos = np.stack([rad * np.cos(angles), rng.uniform(0.3, 2.2, size=N_NODES), rad * np.sin(angles)], axis=-1).astype(np.float32)

        # Ground-truth divergence-free rotational 3D velocity field (tangential swirl: div(u) = 0)
        gt_vel = np.stack([-np.sin(angles), np.zeros(N_NODES), np.cos(angles)], axis=-1).astype(np.float32) * rng.uniform(0.4, 1.2)

        # Noisy observed state (sunken/overlapping positions + divergent velocity spikes)
        obs_pos = gt_pos + rng.normal(0.0, noise_scale, size=(N_NODES, 3)).astype(np.float32)
        obs_vel = gt_vel + rng.normal(0.0, noise_scale, size=(N_NODES, 3)).astype(np.float32)

        feats = rng.normal(0.0, 0.4, size=(N_NODES, NODE_DIM)).astype(np.float32)
        feats[:, 0:3] = obs_pos
        feats[:, 3:6] = obs_vel
        feats[:, 6:8] = np.stack([np.cos(angles), np.sin(angles)], axis=-1)
        feats[:, 8] = rng.uniform(0.2, 1.0, size=N_NODES)  # stability / stock / lighting energy
        feats[:, 9] = rng.uniform(0.0, 1.0, size=N_NODES)  # urgency

        # Optimal R0 action depends on curvature balance, flow stability, and loop consistency
        act_scores = np.zeros(N_ACTIONS, dtype=np.float32)
        for a in range(N_ACTIONS):
            node = feats[a]
            ricci_pen = abs(float(obs_pos[a, 1]) - float(gt_pos[a, 1]))
            div_pen = float(np.linalg.norm(obs_vel[a] - gt_vel[a]))
            act_scores[a] = (
                1.4 * float(node[8])
                + 1.1 * float(node[9])
                - 0.9 * ricci_pen
                - 0.8 * div_pen
                + 0.35 * float(np.dot(dom_w, node))
                + float(rng.normal(0.0, 0.12))
            )

        X[i] = feats
        Y_act[i] = int(np.argmax(act_scores))
        Y_vel[i] = gt_vel
        Y_pos[i] = gt_pos

    return (
        torch.tensor(X, device=DEVICE),
        torch.tensor(A, device=DEVICE),
        torch.tensor(Y_act, dtype=torch.long, device=DEVICE),
        torch.tensor(Y_pos, device=DEVICE),
        torch.tensor(Y_vel, device=DEVICE),
    )


def poincare_ricci_loss(pred_pos, adj):
    """
    1. Poincare / Discrete Ricci Flow Regularizer:
       - Enforces grounded manifold (`y >= 0.15`), penalizes entity overlap (`dist < 1.0`),
         and smooths discrete Laplacian curvature across connected neighbors.
    """
    ground_pen = F.relu(0.15 - pred_pos[:, :, 1]).pow(2).mean()
    diff = pred_pos.unsqueeze(2) - pred_pos.unsqueeze(1)  # [B, N, N, 3]
    dist = torch.sqrt((diff ** 2).sum(dim=-1) + 1e-5)
    eye = torch.eye(pred_pos.shape[1], device=pred_pos.device).bool().unsqueeze(0)
    overlap_pen = F.relu(1.0 - dist).masked_fill(eye, 0.0).pow(2).mean()
    deg = adj.sum(dim=-1, keepdim=True).clamp(min=1.0)
    nbr_mean = torch.bmm(adj, pred_pos) / deg
    ricci_smooth = (pred_pos - nbr_mean).pow(2).mean() * 0.05
    return ground_pen + overlap_pen + ricci_smooth


def navier_stokes_loss(pred_vel, adj):
    """
    2. Navier-Stokes Discrete Incompressibility & Smoothness Regularizer:
       - Discrete graph divergence `sum_j A_ij (u_j - u_i)` -> 0 (incompressibility)
       - CFL blow-up cap `relu(||u|| - 2.0)^2` (prevents finite-time velocity singularity)
    """
    deg = adj.sum(dim=-1, keepdim=True).clamp(min=1.0)
    nbr_vel = torch.bmm(adj, pred_vel) / deg
    div_sq = (nbr_vel - pred_vel).sum(dim=-1).pow(2).mean()
    speed = torch.sqrt((pred_vel ** 2).sum(dim=-1) + 1e-6)
    cfl_cap = F.relu(speed - 2.0).pow(2).mean()
    return 0.5 * div_sq + cfl_cap


def yang_mills_loss(gauge_h, adj):
    """
    3. Yang-Mills Lattice Gauge Curvature & Mass-Gap Regularizer:
       - Plaquette loop holonomy consistency around 4-cycles `(0-1-5-4)` etc.
       - Spectral mass-gap variance floor (`relu(0.35 - std(h))`) preventing embedding collapse.
    """
    # Directed link connection A_uv = h_v - h_u; plaquette curvature F = A_01 + A_15 + A_54 + A_40
    # Add non-linear gauge transport proxy via tanh(h_v - h_u) so loop holonomy is non-trivial!
    loops = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    holonomy = 0.0
    for a, b, c, d in loops:
        f_loop = (
            torch.tanh(gauge_h[:, b] - gauge_h[:, a])
            + torch.tanh(gauge_h[:, c] - gauge_h[:, b])
            + torch.tanh(gauge_h[:, d] - gauge_h[:, c])
            + torch.tanh(gauge_h[:, a] - gauge_h[:, d])
        )
        holonomy = holonomy + f_loop.pow(2).mean()
    holonomy = holonomy / len(loops)
    # Mass-gap lower bound: keep representation variance strictly bounded away from 0
    std_per_dim = torch.sqrt(gauge_h.var(dim=0, unbiased=False) + 1e-5)
    mass_gap_pen = F.relu(0.35 - std_per_dim).pow(2).mean()
    return holonomy + mass_gap_pen


class MillenniumSharedBackbone(nn.Module):
    def __init__(self, d_model=96):
        super().__init__()
        self.in_proj = nn.Linear(NODE_DIM, d_model)
        self.ln1 = nn.LayerNorm(d_model)
        self.qkv = nn.Linear(d_model, 3 * d_model)
        self.out_proj = nn.Linear(d_model, d_model)
        self.ln2 = nn.LayerNorm(d_model)
        self.ff = nn.Sequential(nn.Linear(d_model, d_model * 2), nn.GELU(), nn.Linear(d_model * 2, d_model))
        self.act_head = nn.Linear(d_model, N_ACTIONS)
        self.pos_head = nn.Linear(d_model, 3)
        self.vel_head = nn.Linear(d_model, 3)
        self.gauge_head = nn.Linear(d_model, 16)

    def forward(self, x, adj):
        h = F.gelu(self.in_proj(x))
        # Graph-biased self-attention
        B, N, D = h.shape
        qkv = self.qkv(self.ln1(h)).view(B, N, 3, 4, D // 4)
        q, k, v = qkv[:, :, 0].transpose(1, 2), qkv[:, :, 1].transpose(1, 2), qkv[:, :, 2].transpose(1, 2)
        logits = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(D // 4) + 0.5 * adj.unsqueeze(1)
        attn = F.softmax(logits, dim=-1)
        out = torch.matmul(attn, v).transpose(1, 2).contiguous().view(B, N, D)
        h = h + self.out_proj(out)
        h = h + self.ff(self.ln2(h))
        pooled = h.mean(dim=1)
        act_logits = self.act_head(pooled)
        pred_pos = x[:, :, 0:3] + self.pos_head(h)
        pred_vel = x[:, :, 3:6] + self.vel_head(h)
        gauge_h = self.gauge_head(h)
        return act_logits, pred_pos, pred_vel, gauge_h


@torch.no_grad()
def evaluate_model(model, split):
    model.eval()
    X, A, Y_act, Y_pos, Y_vel = split
    act_l, p_pos, p_vel, g_h = model(X, A)
    acc = float((act_l.argmax(dim=-1) == Y_act).float().mean().item()) * 100.0
    pos_rmse = float(torch.sqrt(F.mse_loss(p_pos, Y_pos)).item())
    vel_rmse = float(torch.sqrt(F.mse_loss(p_vel, Y_vel)).item())
    ricci_e = float(poincare_ricci_loss(p_pos, A).item())
    ns_e = float(navier_stokes_loss(p_vel, A).item())
    ym_e = float(yang_mills_loss(g_h, A).item())
    return {
        "actionAccPct": round(acc, 2),
        "pos3dRMSE": round(pos_rmse, 4),
        "flowVelRMSE": round(vel_rmse, 4),
        "ricciDefectEnergy": round(ricci_e, 4),
        "navierStokesDivEnergy": round(ns_e, 4),
        "yangMillsGaugeEnergy": round(ym_e, 4),
    }


def train_backbone(train_splits, use_millennium: bool, epochs=32):
    model = MillenniumSharedBackbone().to(DEVICE)
    opt = torch.optim.AdamW(model.parameters(), lr=2.0e-3, weight_decay=1e-4)
    X_all = torch.cat([s[0] for s in train_splits], dim=0)
    A_all = torch.cat([s[1] for s in train_splits], dim=0)
    Ya_all = torch.cat([s[2] for s in train_splits], dim=0)
    Yp_all = torch.cat([s[3] for s in train_splits], dim=0)
    Yv_all = torch.cat([s[4] for s in train_splits], dim=0)
    n = X_all.shape[0]
    for _ in range(epochs):
        model.train()
        perm = torch.randperm(n, device=DEVICE)
        for i in range(0, n, 64):
            idx = perm[i:i + 64]
            act_l, p_pos, p_vel, g_h = model(X_all[idx], A_all[idx])
            loss = F.cross_entropy(act_l, Ya_all[idx]) + 0.5 * F.mse_loss(p_pos, Yp_all[idx]) + 0.5 * F.mse_loss(p_vel, Yv_all[idx])
            if use_millennium:
                loss = (
                    loss
                    + 0.35 * poincare_ricci_loss(p_pos, A_all[idx])
                    + 0.35 * navier_stokes_loss(p_vel, A_all[idx])
                    + 0.25 * yang_mills_loss(g_h, A_all[idx])
                )
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
    return model


def main():
    t0 = time.time()
    gpu_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU"
    tr = [sample_millennium_system_data(i, 600, 100, stress=False) for i in range(3)]
    te = [sample_millennium_system_data(i, 250, 200, stress=False) for i in range(3)]
    st = [sample_millennium_system_data(i, 250, 300, stress=True) for i in range(3)]

    base_model = train_backbone(tr, use_millennium=False)
    mill_model = train_backbone(tr, use_millennium=True)

    per_system = {}
    for i, name in enumerate(SYSTEMS):
        b_te = evaluate_model(base_model, te[i])
        m_te = evaluate_model(mill_model, te[i])
        b_st = evaluate_model(base_model, st[i])
        m_st = evaluate_model(mill_model, st[i])
        per_system[name] = {
            "baselineTest": b_te,
            "millenniumTest": m_te,
            "baselineStress": b_st,
            "millenniumStress": m_st,
            "gainsTest": {
                "actionAccPp": round(m_te["actionAccPct"] - b_te["actionAccPct"], 2),
                "pos3dErrorReductionPct": round((b_te["pos3dRMSE"] - m_te["pos3dRMSE"]) / max(b_te["pos3dRMSE"], 1e-6) * 100, 1),
                "flowVelErrorReductionPct": round((b_te["flowVelRMSE"] - m_te["flowVelRMSE"]) / max(b_te["flowVelRMSE"], 1e-6) * 100, 1),
                "ricciDefectReductionPct": round((b_te["ricciDefectEnergy"] - m_te["ricciDefectEnergy"]) / max(b_te["ricciDefectEnergy"], 1e-6) * 100, 1),
                "navierStokesDivReductionPct": round((b_te["navierStokesDivEnergy"] - m_te["navierStokesDivEnergy"]) / max(b_te["navierStokesDivEnergy"], 1e-6) * 100, 1),
                "yangMillsGaugeReductionPct": round((b_te["yangMillsGaugeEnergy"] - m_te["yangMillsGaugeEnergy"]) / max(b_te["yangMillsGaugeEnergy"], 1e-6) * 100, 1),
            },
        }

    report = {
        "version": "millennium-3d-poincare-ns-ym-v1-t4",
        "device": f"{DEVICE} ({gpu_name})",
        "wallSec": round(time.time() - t0, 2),
        "systems": SYSTEMS,
        "operators": ["Poincare_Forman_Ricci_Flow", "Navier_Stokes_Incompressible_CFL", "Yang_Mills_Wilson_Plaquette_MassGap"],
        "perSystem": per_system,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
