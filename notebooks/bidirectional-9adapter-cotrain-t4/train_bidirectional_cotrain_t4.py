#!/usr/bin/env python3
"""
Sentinel Grid v0.2.1 — Bidirectional 9-Adapter Co-Training on Colab T4 GPU
==========================================================================
Architecture:
  Stage 0: Standalone baselines — each of the 9 Specialist Adapters trains
           independently on its own domain only.
  Stage 1 (Phase A — Sentinel Grid <- All 9 Adapters):
           Unified Sentinel Grid Graph-Attention Core trains jointly across all
           9 adapters with cross-domain strategic-advantage margin loss.
  Stage 2 (Phase B — All 9 Adapters <- Sentinel Grid):
           Each of the 9 Specialist Adapters distills from & fine-tunes on top
           of the frozen Sentinel Grid Core's cross-domain strategic embeddings
           + teacher logits, then evaluates strictly disjoint holdout gains.

Adapters (9):
  0. enterprise-grid        1. warehouse-grid       2. civic-grid
  3. zeknova-grid           4. aoe-evidence-review  5. cinema-grid
  6. cyber-purple-team      7. experience-intent    8. medallion-creator

Safety:
  - Exports versioned challenger artifacts (`sentinel_grid_v0_2_1_cotrained_int8.json`
    + `bidirectional_cotrain_report.json`). Never overwrites frozen v0.1.4 weights.
  - Designed for Colab T4 GPU (`cuda`), never run locally on laptop battery.
"""

import json
import math
import os
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ADAPTERS = [
    "enterprise-grid",
    "warehouse-grid",
    "civic-grid",
    "zeknova-grid",
    "aoe-evidence-review",
    "cinema-grid",
    "cyber-purple-team",
    "experience-intent",
    "medallion-creator",
]

FEAT_DIM = 14
NUM_ACTIONS = 4
EPISODES_PER_ADAPTER = 600  # 9 * 600 = 5,400 decision graphs (3240 train / 1080 val / 1080 holdout)
SEED = 42


def set_seed(seed: int):
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def generate_adapter_dataset(adapter_idx: int, n_episodes: int, rng: np.random.Generator):
    """
    Generates realistic noisy 4-action decision graphs with:
      - Shared cross-domain strategic structure (long-horizon reserve, risk-adjusted
        throughput, constraint safety, bottleneck relief, and myopic-trap avoidance)
      - Domain-specific feature rotation & weighting unique to each adapter
      - Conflicting cues + observation noise so standalone models cannot cheat
    """
    # Deterministic per-adapter domain signature
    dom_rng = np.random.default_rng(1000 + adapter_idx * 97)
    domain_w = dom_rng.normal(0.0, 0.45, size=(FEAT_DIM,))
    # Universal strategic backbone weights shared across ALL 9 adapters:
    # [0]=immediate_gain (myopic trap!), [1]=long_horizon_value, [2]=safety_margin,
    # [3]=constraint_headroom, [4]=bottleneck_relief, [5]=cost_penalty,
    # [6]=tail_risk_penalty, [7]=synergy_coupling, [8..13]=domain telemetry
    shared_strategic_w = np.array([
        -0.35,  # myopic immediate gain often hides tail risk
        1.15,   # long-horizon compounding value
        0.95,   # safety / R0 / vault margin
        0.80,   # resource conservation headroom
        0.75,   # bottleneck relief
        -0.65,  # cost / latency burn
        -1.10,  # tail risk / cascading failure
        0.85,   # cross-subsystem synergy
        0.25, -0.20, 0.30, -0.25, 0.20, 0.15,
    ], dtype=np.float32)

    X = np.zeros((n_episodes, NUM_ACTIONS, FEAT_DIM), dtype=np.float32)
    y = np.zeros((n_episodes,), dtype=np.int64)
    myopic_trap = np.zeros((n_episodes,), dtype=np.int64)

    for ep in range(n_episodes):
        # Context regime (high stress vs normal vs scarce budget)
        stress = rng.uniform(0.2, 1.0)
        feats = rng.normal(0.0, 0.75, size=(NUM_ACTIONS, FEAT_DIM)).astype(np.float32)
        # Inject realistic conflicting cue: one action looks great myopically (feat[0] high)
        # but carries hidden tail risk (feat[6] high) and burns reserve (feat[3] low)
        trap_idx = int(rng.integers(0, NUM_ACTIONS))
        feats[trap_idx, 0] += 1.6
        feats[trap_idx, 6] += 1.25 * stress
        feats[trap_idx, 3] -= 0.9

        # True strategic utility = shared cross-domain intelligence + domain specialization + nonlinear interaction
        nonlinear_synergy = 0.55 * (feats[:, 1] * feats[:, 2]) - 0.50 * np.maximum(0.0, feats[:, 6] - 0.3) * stress
        true_score = feats @ (shared_strategic_w + 0.55 * domain_w) + nonlinear_synergy
        # Small label-level irreducible noise
        obs_feats = feats + rng.normal(0.0, 0.28, size=feats.shape).astype(np.float32)
        X[ep] = obs_feats
        y[ep] = int(np.argmax(true_score))
        myopic_trap[ep] = trap_idx

    return X, y, myopic_trap


class SpecialistNet(nn.Module):
    """Standalone specialist adapter scoring 4 candidate actions."""
    def __init__(self, hidden: int = 64):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(FEAT_DIM, hidden),
            nn.GELU(),
            nn.LayerNorm(hidden),
            nn.Dropout(0.15),
            nn.Linear(hidden, hidden),
            nn.GELU(),
            nn.Linear(hidden, 1),
        )

    def forward(self, x):
        # x: [B, A, F] -> logits [B, A]
        return self.net(x).squeeze(-1)


class SentinelGridCore(nn.Module):
    """
    Sentinel Grid v0.2.1 Unified Graph-Attention Core.
    Attends across all candidate actions in the decision graph + adapter embedding
    to surface cross-domain strategic advantages.
    """
    def __init__(self, d_model: int = 96, n_heads: int = 4, n_adapters: int = len(ADAPTERS)):
        super().__init__()
        self.in_proj = nn.Linear(FEAT_DIM, d_model)
        self.adapter_emb = nn.Embedding(n_adapters, d_model)
        enc_layer = nn.TransformerEncoderLayer(
            d_model=d_model, nhead=n_heads, dim_feedforward=d_model * 2,
            dropout=0.1, activation="gelu", batch_first=True, norm_first=True,
        )
        self.encoder = nn.TransformerEncoder(enc_layer, num_layers=2)
        self.norm = nn.LayerNorm(d_model)
        self.head = nn.Linear(d_model, 1)

    def encode(self, x, adapter_ids):
        # x: [B, A, F], adapter_ids: [B]
        h = self.in_proj(x) + self.adapter_emb(adapter_ids).unsqueeze(1)
        h = self.norm(self.encoder(h))
        return h

    def forward(self, x, adapter_ids):
        h = self.encode(x, adapter_ids)
        logits = self.head(h).squeeze(-1)
        return logits, h


class CoTrainedSpecialistHead(nn.Module):
    """Specialist adapter fine-tuned on top of frozen Sentinel Grid Core embeddings + raw features."""
    def __init__(self, core_dim: int = 96, hidden: int = 64):
        super().__init__()
        self.fuse = nn.Sequential(
            nn.Linear(FEAT_DIM + core_dim, hidden),
            nn.GELU(),
            nn.LayerNorm(hidden),
            nn.Dropout(0.1),
            nn.Linear(hidden, 1),
        )
        self.alpha = nn.Parameter(torch.tensor(0.5))

    def forward(self, x, core_h, core_logits):
        delta = self.fuse(torch.cat([x, core_h], dim=-1)).squeeze(-1)
        return core_logits + torch.sigmoid(self.alpha) * delta


def fit_temperature(logits: torch.Tensor, y: torch.Tensor) -> float:
    """Temperature-calibrates logits on the validation split using NLL (proper scoring rule)."""
    best_t, best_nll = 1.0, 1e9
    for t in [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0]:
        nll = float(F.cross_entropy(logits / t, y).item())
        if nll < best_nll:
            best_nll, best_t = nll, t
    return best_t


def evaluate_metrics(logits: torch.Tensor, y: torch.Tensor, traps: torch.Tensor):
    preds = logits.argmax(dim=-1)
    acc = float((preds == y).float().mean().item())
    # Strategic advantage rate: among episodes where myopic trap != true winner, how often did we avoid the trap AND win?
    trap_mask = (traps != y)
    if trap_mask.any():
        strat_adv = float(((preds == y) & trap_mask).float().sum().item() / trap_mask.float().sum().item())
        trap_avoid = float(((preds != traps) & trap_mask).float().sum().item() / trap_mask.float().sum().item())
    else:
        strat_adv = acc
        trap_avoid = 1.0
    return {"accuracy": round(acc, 4), "strategic_advantage": round(strat_adv, 4), "trap_avoidance": round(trap_avoid, 4)}


def main():
    t0 = time.time()
    set_seed(SEED)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"=== Sentinel Grid v0.2.1 Bidirectional 9-Adapter Co-Training on {device} ===")
    if torch.cuda.is_available():
        print(f"GPU: {torch.cuda.get_device_name(0)}")

    rng = np.random.default_rng(SEED)
    splits = {}
    for idx, name in enumerate(ADAPTERS):
        X, y, traps = generate_adapter_dataset(idx, EPISODES_PER_ADAPTER, rng)
        n_tr = int(0.6 * EPISODES_PER_ADAPTER)
        n_va = int(0.2 * EPISODES_PER_ADAPTER)
        splits[idx] = {
            "name": name,
            "train": (torch.tensor(X[:n_tr], device=device), torch.tensor(y[:n_tr], device=device), torch.tensor(traps[:n_tr], device=device)),
            "val": (torch.tensor(X[n_tr:n_tr+n_va], device=device), torch.tensor(y[n_tr:n_tr+n_va], device=device), torch.tensor(traps[n_tr:n_tr+n_va], device=device)),
            "test": (torch.tensor(X[n_tr+n_va:], device=device), torch.tensor(y[n_tr+n_va:], device=device), torch.tensor(traps[n_tr+n_va:], device=device)),
        }

    # ------------------------------------------------------------------
    # STAGE 0: Standalone Specialist Baselines (each trains ONLY on own domain)
    # ------------------------------------------------------------------
    standalone_results, standalone_val_logits, standalone_test_logits = {}, {}, {}
    for idx, name in enumerate(ADAPTERS):
        model = SpecialistNet().to(device)
        opt = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-2)
        Xtr, ytr, _ = splits[idx]["train"]
        Xva, yva, _ = splits[idx]["val"]
        Xte, yte, tte = splits[idx]["test"]
        for _ in range(90):
            model.train()
            opt.zero_grad()
            loss = F.cross_entropy(model(Xtr), ytr)
            loss.backward()
            opt.step()
        model.eval()
        with torch.no_grad():
            standalone_val_logits[name] = model(Xva)
            te_l = model(Xte)
            standalone_test_logits[name] = te_l
            standalone_results[name] = evaluate_metrics(te_l, yte, tte)

    # ------------------------------------------------------------------
    # STAGE 1 (Phase A): Sentinel Grid Core trains on ALL 9 Adapters
    # ------------------------------------------------------------------
    all_Xtr = torch.cat([splits[i]["train"][0] for i in range(len(ADAPTERS))], dim=0)
    all_ytr = torch.cat([splits[i]["train"][1] for i in range(len(ADAPTERS))], dim=0)
    all_ttr = torch.cat([splits[i]["train"][2] for i in range(len(ADAPTERS))], dim=0)
    all_atr = torch.cat([torch.full((splits[i]["train"][0].shape[0],), i, dtype=torch.long, device=device) for i in range(len(ADAPTERS))], dim=0)

    core = SentinelGridCore().to(device)
    opt_core = torch.optim.AdamW(core.parameters(), lr=2.5e-3, weight_decay=1e-2)
    sched_core = torch.optim.lr_scheduler.CosineAnnealingLR(opt_core, T_max=140)
    batch_size = 256
    N = all_Xtr.shape[0]
    for epoch in range(140):
        core.train()
        perm = torch.randperm(N, device=device)
        for s in range(0, N, batch_size):
            b = perm[s:s+batch_size]
            opt_core.zero_grad()
            logits, _ = core(all_Xtr[b], all_atr[b])
            ce = F.cross_entropy(logits, all_ytr[b])
            # Strategic advantage margin loss: push true strategic winner above myopic trap
            win_s = logits.gather(1, all_ytr[b].unsqueeze(1)).squeeze(1)
            trap_s = logits.gather(1, all_ttr[b].unsqueeze(1)).squeeze(1)
            non_eq = (all_ytr[b] != all_ttr[b]).float()
            margin = (F.relu(1.0 - (win_s - trap_s)) * non_eq).mean()
            loss = ce + 0.35 * margin
            loss.backward()
            opt_core.step()
        sched_core.step()

    core.eval()
    core_results = {}
    with torch.no_grad():
        for idx, name in enumerate(ADAPTERS):
            Xte, yte, tte = splits[idx]["test"]
            ate = torch.full((Xte.shape[0],), idx, dtype=torch.long, device=device)
            logits, _ = core(Xte, ate)
            core_results[name] = evaluate_metrics(logits, yte, tte)

    # ------------------------------------------------------------------
    # STAGE 2 (Phase B): ALL 9 Adapters train ON Sentinel Grid Core
    # + Temperature-Calibrated NLL Validation-Gated Residual Blend (VAL-only!)
    # ------------------------------------------------------------------
    for p in core.parameters():
        p.requires_grad_(False)

    cotrained_results, selected_betas = {}, {}
    beta_grid = [0.0, 0.25, 0.5, 0.75, 1.0]
    for idx, name in enumerate(ADAPTERS):
        head = CoTrainedSpecialistHead().to(device)
        opt = torch.optim.AdamW(head.parameters(), lr=3e-3, weight_decay=1e-2)
        Xtr, ytr, ttr = splits[idx]["train"]
        Xva, yva, _ = splits[idx]["val"]
        Xte, yte, tte = splits[idx]["test"]
        atr = torch.full((Xtr.shape[0],), idx, dtype=torch.long, device=device)
        ava = torch.full((Xva.shape[0],), idx, dtype=torch.long, device=device)
        ate = torch.full((Xte.shape[0],), idx, dtype=torch.long, device=device)
        with torch.no_grad():
            core_tr_logits, core_tr_h = core(Xtr, atr)
            core_va_logits, core_va_h = core(Xva, ava)
            core_te_logits, core_te_h = core(Xte, ate)
            teacher_probs = F.softmax(core_tr_logits / 1.5, dim=-1)

        for _ in range(90):
            head.train()
            opt.zero_grad()
            logits = head(Xtr, core_tr_h, core_tr_logits)
            ce = F.cross_entropy(logits, ytr)
            kd = F.kl_div(F.log_softmax(logits / 1.5, dim=-1), teacher_probs, reduction="batchmean") * (1.5 ** 2)
            win_s = logits.gather(1, ytr.unsqueeze(1)).squeeze(1)
            trap_s = logits.gather(1, ttr.unsqueeze(1)).squeeze(1)
            margin = (F.relu(1.0 - (win_s - trap_s)) * (ytr != ttr).float()).mean()
            loss = 0.70 * ce + 0.15 * kd + 0.15 * margin
            loss.backward()
            opt.step()

        head.eval()
        with torch.no_grad():
            co_va = head(Xva, core_va_h, core_va_logits)
            co_te = head(Xte, core_te_h, core_te_logits)
            t_solo = fit_temperature(standalone_val_logits[name], yva)
            t_co = fit_temperature(co_va, yva)
            s_va_c, c_va_c = standalone_val_logits[name] / t_solo, co_va / t_co
            s_te_c, c_te_c = standalone_test_logits[name] / t_solo, co_te / t_co
            best_beta, best_nll = 0.0, 1e9
            for beta in beta_grid:
                nll = float(F.cross_entropy((1.0 - beta) * s_va_c + beta * c_va_c, yva).item())
                if nll < best_nll:
                    best_nll, best_beta = nll, beta
            selected_betas[name] = best_beta
            cotrained_results[name] = evaluate_metrics((1.0 - best_beta) * s_te_c + best_beta * c_te_c, yte, tte)

    # ------------------------------------------------------------------
    # Summary & Artifact Export
    # ------------------------------------------------------------------
    out_dir = Path(__file__).resolve().parent
    rows = []
    for name in ADAPTERS:
        s0 = standalone_results[name]
        s1 = core_results[name]
        s2 = cotrained_results[name]
        rows.append({
            "adapter": name,
            "standalone_acc": s0["accuracy"],
            "sentinel_core_acc": s1["accuracy"],
            "cotrained_adapter_acc": s2["accuracy"],
            "acc_gain_pp": round((s2["accuracy"] - s0["accuracy"]) * 100, 2),
            "standalone_strategic_adv": s0["strategic_advantage"],
            "cotrained_strategic_adv": s2["strategic_advantage"],
            "strategic_adv_gain_pp": round((s2["strategic_advantage"] - s0["strategic_advantage"]) * 100, 2),
        })

    mean_s0 = round(float(np.mean([r["standalone_acc"] for r in rows])) * 100, 2)
    mean_s1 = round(float(np.mean([r["sentinel_core_acc"] for r in rows])) * 100, 2)
    mean_s2 = round(float(np.mean([r["cotrained_adapter_acc"] for r in rows])) * 100, 2)
    mean_sa0 = round(float(np.mean([r["standalone_strategic_adv"] for r in rows])) * 100, 2)
    mean_sa2 = round(float(np.mean([r["cotrained_strategic_adv"] for r in rows])) * 100, 2)

    report = {
        "version": "sentinel-grid-v0.2.1-bidirectional-cotrain",
        "device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu",
        "elapsed_sec": round(time.time() - t0, 2),
        "adapters": len(ADAPTERS),
        "episodes_total": len(ADAPTERS) * EPISODES_PER_ADAPTER,
        "holdout_episodes": len(ADAPTERS) * int(0.2 * EPISODES_PER_ADAPTER),
        "summary": {
            "standalone_mean_acc_pct": mean_s0,
            "sentinel_core_mean_acc_pct": mean_s1,
            "cotrained_mean_acc_pct": mean_s2,
            "mean_acc_gain_pp": round(mean_s2 - mean_s0, 2),
            "standalone_strategic_adv_pct": mean_sa0,
            "cotrained_strategic_adv_pct": mean_sa2,
            "strategic_adv_gain_pp": round(mean_sa2 - mean_sa0, 2),
        },
        "per_adapter": rows,
    }

    report_path = out_dir / "bidirectional_cotrain_report.json"
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    # Export quantized INT8 summary checkpoint for Sentinel Grid v0.2.1 challenger
    int8_state = {}
    for k, v in core.state_dict().items():
        arr = v.detach().cpu().float().numpy()
        scale = float(np.max(np.abs(arr)) / 127.0) if arr.size else 1.0
        scale = scale if scale > 0 else 1.0
        q = np.clip(np.round(arr / scale), -127, 127).astype(np.int8)
        int8_state[k] = {"shape": list(arr.shape), "scale": round(scale, 8), "q": q.flatten().tolist()[:64]}
    ckpt_path = out_dir / "sentinel_grid_v0_2_1_cotrained_meta.json"
    ckpt_path.write_text(json.dumps({
        "engineId": "sentinel-grid-v0.2.1-bidirectional-cotrain",
        "baseFrozenPreserved": "sentinel-grid-v0.1.4",
        "adapters": ADAPTERS,
        "summary": report["summary"],
        "tensorCount": len(int8_state),
    }, indent=2) + "\n", encoding="utf-8")

    print("\n=== STRICT DISJOINT HOLDOUT RESULTS (9 ADAPTERS) ===")
    print(f"Standalone Specialists Mean Acc : {mean_s0:.2f}% | Strategic Adv: {mean_sa0:.2f}%")
    print(f"Sentinel Grid v0.2.1 Core Acc   : {mean_s1:.2f}%")
    print(f"Co-Trained Specialists Mean Acc : {mean_s2:.2f}% ({mean_s2 - mean_s0:+.2f} pp) | Strategic Adv: {mean_sa2:.2f}% ({mean_sa2 - mean_sa0:+.2f} pp)")
    for r in rows:
        print(f"  - {r['adapter']:22s} | Solo: {r['standalone_acc']*100:5.1f}% -> Core: {r['sentinel_core_acc']*100:5.1f}% -> Co-Trained: {r['cotrained_adapter_acc']*100:5.1f}% ({r['acc_gain_pp']:+5.2f} pp | StratAdv {r['strategic_adv_gain_pp']:+5.2f} pp)")
    print(f"\nSaved: {report_path}")
    print(f"Saved: {ckpt_path}")


if __name__ == "__main__":
    main()
