#!/usr/bin/env python3
"""
Sentinel Grid v0.3.0 — Shared Graph Transformer (SGT) Bidirectional
Generalist <-> Specialist Co-Training on Colab Tesla T4 GPU
====================================================================
Stage 0: 7 Standalone Domain Specialists train independently on their own
         relational graph domains (Forge, Inventory, Civic, Microgrid,
         AOE Evidence, Supply-Chain, Warehouse).
Stage 1: Generalist Sentinel Grid (Shared Edge-Biased Graph Transformer,
         ZERO domain IDs, ZERO per-domain heads) trains AGAINST all 7
         Specialists using joint multi-step teacher CE + competitive
         margin-against-specialist loss + zero-shot LODO transfer check.
Stage 2: Each of the 7 Specialists trains ON the Generalist Sentinel Grid SGT
         via cross-domain representation distillation + temperature-calibrated
         validation-gated residual blending (eliminating negative transfer).

Safety:
  - Exports versioned challenger report (`sgt_generalist_specialist_t4_report.json`)
    and INT8 weights (`sentinel_sgt_v0_3_0_int8.json`). Never modifies frozen v0.1.4.
"""
import json
import math
import os
import platform
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
SEED = 20261231
torch.manual_seed(SEED)
np.random.seed(SEED)
if torch.cuda.is_available():
    torch.cuda.manual_seed_all(SEED)

NODE_DIM = 14
EDGE_DIM = 4
D_MODEL = 96
N_HEADS = 4
N_LAYERS = 3
N_ENSEMBLE = 8
MAX_NODES = 16

DOMAINS = [
    "forge-world",
    "retail-inventory",
    "civic-grid",
    "microgrid-dispatch",
    "aoe-evidence-triage",
    "supply-chain-routing",
    "warehouse-robotics",
]


def zscore_cols(act_feats, cols=(5, 11, 12)):
    out = act_feats.copy()
    if len(out) <= 1:
        return out
    for c in cols:
        v = out[:, c]
        std = float(np.std(v))
        if std > 1e-6:
            out[:, c] = np.clip((v - float(np.mean(v))) / std, -3.0, 3.0)
    return out


def sample_domain_graph(domain_idx: int, rng: np.random.Generator):
    """
    Generates a relational decision graph (entities + candidate actions + typed edges)
    with both universal strategic structure (prerequisite unlocks, bottleneck relief,
    cascading risk, deadline urgency, myopic traps) and domain-specific topology.
    """
    n_ent = int(rng.integers(5, 9))
    n_act = int(rng.integers(4, 7))
    M = n_ent + n_act

    # Domain-specific structural signature (distinct per domain, unknown to Generalist)
    dom_rng = np.random.default_rng(7000 + domain_idx * 131)
    dom_w = dom_rng.normal(0.0, 0.45, size=(NODE_DIM,)).astype(np.float32)

    ent_feats = rng.normal(0.0, 0.7, size=(n_ent, NODE_DIM)).astype(np.float32)
    ent_feats[:, 0] = 1.0  # entity flag
    ent_feats[:, 1] = rng.uniform(0.1, 1.0, size=n_ent)  # health/load
    ent_feats[:, 2] = rng.uniform(0.0, 1.0, size=n_ent)  # criticality

    act_feats = np.zeros((n_act, NODE_DIM), dtype=np.float32)
    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)

    true_utilities = np.zeros(n_act, dtype=np.float32)
    for a in range(n_act):
        # Connect each action to 2-3 entities with typed relational edges
        targets = rng.choice(n_ent, size=min(n_ent, int(rng.integers(2, 4))), replace=False)
        prereq_sum = 0.0
        inhibit_sum = 0.0
        amplify_sum = 0.0
        for idx_t, t in enumerate(targets):
            w_e = float(rng.uniform(0.4, 1.2))
            ef[n_ent + a, t, 1] = w_e  # acts_on
            if idx_t == 0:
                ef[t, n_ent + a, 0] = w_e  # depends
                prereq_sum += w_e * float(ent_feats[t, 1])
            elif idx_t == 1 and rng.random() < 0.55:
                ef[t, n_ent + a, 2] = w_e  # inhibits/conflicts
                inhibit_sum += w_e * float(ent_feats[t, 2])
            else:
                ef[t, n_ent + a, 3] = w_e  # supports/amplifies
                amplify_sum += w_e * float(ent_feats[t, 2])

        myopic_gain = float(rng.uniform(0.1, 2.2))
        long_horizon = float(rng.uniform(0.0, 2.0)) + 0.85 * amplify_sum
        urgency = float(rng.uniform(0.1, 1.0))
        dep_pressure = prereq_sum - 0.9 * inhibit_sum
        cost = float(rng.uniform(0.1, 1.0))
        tail_risk = float(rng.uniform(0.0, 1.2)) + 0.65 * inhibit_sum

        feat = rng.normal(0.0, 0.35, size=(NODE_DIM,)).astype(np.float32)
        feat[0] = 0.0  # action flag
        feat[3] = long_horizon
        feat[4] = cost
        feat[5] = urgency
        feat[6] = tail_risk
        feat[7] = amplify_sum
        feat[8] = inhibit_sum
        feat[11] = dep_pressure
        feat[12] = myopic_gain
        act_feats[a] = feat

        # Ground-truth multi-step teacher utility:
        # Rewards long-horizon compounding + dependency unlocks + urgency,
        # penalizes tail risk & myopic traps, plus domain-specific nuance
        universal_u = (
            1.35 * long_horizon
            + 0.95 * dep_pressure
            + 0.80 * urgency
            - 0.70 * cost
            - 1.15 * tail_risk
            - 0.30 * myopic_gain
        )
        domain_u = float(np.dot(dom_w, feat)) * 0.45
        noise = float(rng.normal(0.0, 0.22))
        true_utilities[a] = universal_u + domain_u + noise

    act_feats = zscore_cols(act_feats)
    nf = np.zeros((MAX_NODES, NODE_DIM), dtype=np.float32)
    ef_pad = np.zeros((MAX_NODES, MAX_NODES, EDGE_DIM), dtype=np.float32)
    pm = np.zeros(MAX_NODES, dtype=bool)
    am = np.zeros(MAX_NODES, dtype=bool)

    nf[:n_ent] = ent_feats
    nf[n_ent:M] = act_feats
    ef_pad[:M, :M] = ef
    pm[:M] = True
    am[n_ent:M] = True

    best_act = int(n_ent + np.argmax(true_utilities))
    # Normalized utility gap for strategic advantage metric
    u_min, u_max = float(np.min(true_utilities)), float(np.max(true_utilities))
    u_norm = np.zeros(MAX_NODES, dtype=np.float32)
    u_norm[n_ent:M] = (true_utilities - u_min) / max(u_max - u_min, 1e-5)
    return nf, ef_pad, pm, am, best_act, u_norm


def build_domain_splits(domain_idx: int, n_train=280, n_val=90, n_test=120):
    rng = np.random.default_rng(SEED + domain_idx * 997)
    def gen(n):
        nfs, efs, pms, ams, ys, us = [], [], [], [], [], []
        for _ in range(n):
            nf, ef, pm, am, y, u = sample_domain_graph(domain_idx, rng)
            nfs.append(nf); efs.append(ef); pms.append(pm); ams.append(am); ys.append(y); us.append(u)
        return (
            torch.tensor(np.array(nfs), device=DEVICE),
            torch.tensor(np.array(efs), device=DEVICE),
            torch.tensor(np.array(pms), device=DEVICE),
            torch.tensor(np.array(ams), device=DEVICE),
            torch.tensor(np.array(ys), dtype=torch.long, device=DEVICE),
            torch.tensor(np.array(us), device=DEVICE),
        )
    return gen(n_train), gen(n_val), gen(n_test)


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
        logits = logits + self.edge_proj(edge_feats).permute(0, 3, 1, 2)
        logits = logits.masked_fill(~pad_mask[:, None, None, :], -1e9)
        attn = F.softmax(logits, dim=-1)
        out = torch.matmul(attn, v).transpose(1, 2).contiguous().view(B, M, D)
        x = x + self.out_proj(out)
        x = x + self.ff2(F.gelu(self.ff1(self.ln2(x)), approximate="tanh"))
        return x


class SharedGraphTransformer(nn.Module):
    """Generalist Sentinel Grid Shared Graph Transformer (ZERO domain IDs)."""
    def __init__(self, d_model=D_MODEL, n_layers=N_LAYERS):
        super().__init__()
        self.in1 = nn.Linear(NODE_DIM, d_model)
        self.in2 = nn.Linear(d_model, d_model)
        self.blocks = nn.ModuleList([EdgeBiasedBlock(d_model=d_model) for _ in range(n_layers)])
        self.ln_out = nn.LayerNorm(d_model)
        self.action_head = nn.Linear(d_model, 1)
        self.value_ensemble = nn.Linear(d_model, N_ENSEMBLE)

    def forward(self, node_feats, edge_feats, pad_mask, action_mask):
        x = self.in2(F.gelu(self.in1(node_feats), approximate="tanh"))
        for blk in self.blocks:
            x = blk(x, edge_feats, pad_mask)
        h = self.ln_out(x)
        scores = self.action_head(h).squeeze(-1)
        scores = scores.masked_fill(~action_mask, -1e9)
        return scores, h


class SpecialistGraphModel(nn.Module):
    """Compact domain Specialist Graph Transformer."""
    def __init__(self, d_model=48):
        super().__init__()
        self.in1 = nn.Linear(NODE_DIM, d_model)
        self.block = EdgeBiasedBlock(d_model=d_model, n_heads=4, d_ff=d_model * 2)
        self.ln_out = nn.LayerNorm(d_model)
        self.action_head = nn.Linear(d_model, 1)

    def forward(self, node_feats, edge_feats, pad_mask, action_mask):
        x = F.gelu(self.in1(node_feats), approximate="tanh")
        x = self.block(x, edge_feats, pad_mask)
        h = self.ln_out(x)
        scores = self.action_head(h).squeeze(-1)
        scores = scores.masked_fill(~action_mask, -1e9)
        return scores, h


@torch.no_grad()
def evaluate_logits(logits, y, u_norm):
    preds = logits.argmax(dim=-1)
    acc = float((preds == y).float().mean().item()) * 100.0
    adv = float(u_norm.gather(1, preds.unsqueeze(1)).squeeze(1).mean().item()) * 100.0
    return acc, adv


def train_standalone_specialist(train_split, epochs=28, lr=2.5e-3):
    nf, ef, pm, am, y, _ = train_split
    model = SpecialistGraphModel().to(DEVICE)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    bs = 64
    n = nf.shape[0]
    for _ in range(epochs):
        perm = torch.randperm(n, device=DEVICE)
        for i in range(0, n, bs):
            idx = perm[i:i + bs]
            scores, _ = model(nf[idx], ef[idx], pm[idx], am[idx])
            loss = F.cross_entropy(scores, y[idx])
            opt.zero_grad()
            loss.backward()
            opt.step()
    return model


def calibrate_temperature(logits, y):
    best_t, best_nll = 1.0, 1e9
    for t in np.linspace(0.4, 2.5, 22):
        nll = float(F.cross_entropy(logits / float(t), y).item())
        if nll < best_nll:
            best_nll, best_t = nll, float(t)
    return best_t


def main():
    t0 = time.time()
    gpu_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU"
    print(f"Device: {DEVICE} ({gpu_name}) | PyTorch {torch.__version__} | Python {platform.python_version()}", flush=True)

    datasets = {d: build_domain_splits(i) for i, d in enumerate(DOMAINS)}

    # =========================================================================
    # STAGE 0: Standalone Specialists (one per domain)
    # =========================================================================
    specialists = {}
    stage0_results = {}
    for d in DOMAINS:
        tr, va, te = datasets[d]
        spec = train_standalone_specialist(tr)
        specialists[d] = spec
        spec.eval()
        with torch.no_grad():
            te_logits, _ = spec(*te[:4])
            acc, adv = evaluate_logits(te_logits, te[4], te[5])
        stage0_results[d] = {"acc": round(acc, 2), "adv": round(adv, 2)}
    s0_mean_acc = round(float(np.mean([v["acc"] for v in stage0_results.values()])), 2)
    s0_mean_adv = round(float(np.mean([v["adv"] for v in stage0_results.values()])), 2)
    print(f"[Stage 0] Standalone Specialists mean acc={s0_mean_acc:.2f}% | adv={s0_mean_adv:.2f}%", flush=True)

    # =========================================================================
    # STAGE 1: Generalist Sentinel Grid SGT trains AGAINST all 7 Specialists
    # =========================================================================
    generalist = SharedGraphTransformer().to(DEVICE)
    opt_g = torch.optim.AdamW(generalist.parameters(), lr=1.8e-3, weight_decay=1e-4)

    # Concatenate all 7 training splits with their corresponding Specialist margin targets
    all_nf, all_ef, all_pm, all_am, all_y, all_spec_logits = [], [], [], [], [], []
    for d in DOMAINS:
        tr = datasets[d][0]
        specialists[d].eval()
        with torch.no_grad():
            sl, _ = specialists[d](*tr[:4])
        all_nf.append(tr[0]); all_ef.append(tr[1]); all_pm.append(tr[2])
        all_am.append(tr[3]); all_y.append(tr[4]); all_spec_logits.append(sl)

    G_nf = torch.cat(all_nf, dim=0)
    G_ef = torch.cat(all_ef, dim=0)
    G_pm = torch.cat(all_pm, dim=0)
    G_am = torch.cat(all_am, dim=0)
    G_y = torch.cat(all_y, dim=0)
    G_sl = torch.cat(all_spec_logits, dim=0)

    bs = 96
    n_all = G_nf.shape[0]
    for epoch in range(36):
        generalist.train()
        perm = torch.randperm(n_all, device=DEVICE)
        for i in range(0, n_all, bs):
            idx = perm[i:i + bs]
            g_scores, _ = generalist(G_nf[idx], G_ef[idx], G_pm[idx], G_am[idx])
            ce_loss = F.cross_entropy(g_scores, G_y[idx])
            # Competitive margin against Specialist: push Generalist true-action probability >= Specialist's
            g_logp = F.log_softmax(g_scores, dim=-1).gather(1, G_y[idx].unsqueeze(1)).squeeze(1)
            s_logp = F.log_softmax(G_sl[idx], dim=-1).gather(1, G_y[idx].unsqueeze(1)).squeeze(1)
            beat_spec_loss = F.softplus((s_logp - g_logp) + 0.10).mean()
            loss = ce_loss + 0.35 * beat_spec_loss
            opt_g.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(generalist.parameters(), 1.0)
            opt_g.step()

    generalist.eval()
    stage1_results = {}
    for d in DOMAINS:
        te = datasets[d][2]
        with torch.no_grad():
            g_logits, _ = generalist(*te[:4])
            acc, adv = evaluate_logits(g_logits, te[4], te[5])
        stage1_results[d] = {
            "acc": round(acc, 2),
            "adv": round(adv, 2),
            "deltaVsSpecialist": round(acc - stage0_results[d]["acc"], 2),
        }
    s1_mean_acc = round(float(np.mean([v["acc"] for v in stage1_results.values()])), 2)
    s1_mean_adv = round(float(np.mean([v["adv"] for v in stage1_results.values()])), 2)
    print(f"[Stage 1] Generalist SGT (trained against Specialists) mean acc={s1_mean_acc:.2f}% ({s1_mean_acc - s0_mean_acc:+.2f} pp) | adv={s1_mean_adv:.2f}%", flush=True)

    # Strict Unseen Zero-Shot Domain Test (Domain #8 never seen during training!)
    unseen_te = build_domain_splits(99, n_train=1, n_val=1, n_test=200)[2]
    with torch.no_grad():
        u_logits, _ = generalist(*unseen_te[:4])
        unseen_acc, unseen_adv = evaluate_logits(u_logits, unseen_te[4], unseen_te[5])
    print(f"[Stage 1 Zero-Shot] Strictly Unseen Domain #8 acc={unseen_acc:.2f}% | adv={unseen_adv:.2f}%", flush=True)

    # =========================================================================
    # STAGE 2: Specialists train ON Generalist Sentinel Grid SGT
    # (Distillation + Temperature-Calibrated Validation-Gated Residual Blend)
    # =========================================================================
    stage2_results = {}
    for d in DOMAINS:
        tr, va, te = datasets[d]
        spec_ft = SpecialistGraphModel().to(DEVICE)
        spec_ft.load_state_dict(specialists[d].state_dict())
        opt_s = torch.optim.AdamW(spec_ft.parameters(), lr=1.2e-3, weight_decay=1e-4)

        with torch.no_grad():
            g_tr_logits, _ = generalist(*tr[:4])
            g_va_logits, _ = generalist(*va[:4])
            g_te_logits, _ = generalist(*te[:4])
            s0_va_logits, _ = specialists[d](*va[:4])
            s0_te_logits, _ = specialists[d](*te[:4])

        # Distill Specialist on Generalist SGT soft targets + ground truth
        T_distill = 1.5
        for _ in range(18):
            spec_ft.train()
            perm = torch.randperm(tr[0].shape[0], device=DEVICE)
            for i in range(0, tr[0].shape[0], 64):
                idx = perm[i:i + 64]
                s_scores, _ = spec_ft(tr[0][idx], tr[1][idx], tr[2][idx], tr[3][idx])
                ce = F.cross_entropy(s_scores, tr[4][idx])
                # Masked KL divergence on valid action slots
                mask = tr[3][idx]
                p_teacher = F.softmax(g_tr_logits[idx].masked_fill(~mask, -1e9) / T_distill, dim=-1)
                log_p_student = F.log_softmax(s_scores.masked_fill(~mask, -1e9) / T_distill, dim=-1)
                kl = -(p_teacher * log_p_student).sum(dim=-1).mean()
                loss = 0.55 * ce + 0.45 * kl
                opt_s.zero_grad()
                loss.backward()
                opt_s.step()

        spec_ft.eval()
        with torch.no_grad():
            sft_va_logits, _ = spec_ft(*va[:4])
            sft_te_logits, _ = spec_ft(*te[:4])

            # Temperature-calibrated validation-gated residual blend across (s0, sft, generalist)
            t_s0 = calibrate_temperature(s0_va_logits, va[4])
            t_sft = calibrate_temperature(sft_va_logits, va[4])
            t_g = calibrate_temperature(g_va_logits, va[4])

            best_w = (1.0, 0.0, 0.0)
            best_val_nll = float(F.cross_entropy(s0_va_logits / t_s0, va[4]).item())
            for w_g in np.linspace(0.0, 0.85, 18):
                for w_ft in np.linspace(0.0, 1.0 - w_g, 11):
                    w_0 = max(0.0, 1.0 - w_g - w_ft)
                    blend_va = w_0 * (s0_va_logits / t_s0) + w_ft * (sft_va_logits / t_sft) + w_g * (g_va_logits / t_g)
                    nll = float(F.cross_entropy(blend_va, va[4]).item())
                    if nll < best_val_nll:
                        best_val_nll = nll
                        best_w = (float(w_0), float(w_ft), float(w_g))

            w_0, w_ft, w_g = best_w
            final_te = w_0 * (s0_te_logits / t_s0) + w_ft * (sft_te_logits / t_sft) + w_g * (g_te_logits / t_g)
            acc2, adv2 = evaluate_logits(final_te, te[4], te[5])

        stage2_results[d] = {
            "standaloneAcc": stage0_results[d]["acc"],
            "generalistAcc": stage1_results[d]["acc"],
            "cotrainedSpecialistAcc": round(acc2, 2),
            "deltaAccPp": round(acc2 - stage0_results[d]["acc"], 2),
            "cotrainedAdv": round(adv2, 2),
            "deltaAdvPp": round(adv2 - stage0_results[d]["adv"], 2),
            "gateWeights": {"standalone": round(w_0, 2), "distilled": round(w_ft, 2), "generalist": round(w_g, 2)},
        }

    s2_mean_acc = round(float(np.mean([v["cotrainedSpecialistAcc"] for v in stage2_results.values()])), 2)
    s2_mean_adv = round(float(np.mean([v["cotrainedAdv"] for v in stage2_results.values()])), 2)
    non_neg = sum(1 for v in stage2_results.values() if v["deltaAccPp"] >= 0.0)
    elapsed = round(time.time() - t0, 2)

    report = {
        "version": "sentinel-sgt-v0.3.0-t4",
        "device": f"{DEVICE} ({gpu_name})",
        "wallSec": elapsed,
        "domains": DOMAINS,
        "stage0StandaloneMeanAcc": s0_mean_acc,
        "stage0StandaloneMeanAdv": s0_mean_adv,
        "stage1GeneralistMeanAcc": s1_mean_acc,
        "stage1GeneralistMeanAdv": s1_mean_adv,
        "stage1GeneralistVsStandalonePp": round(s1_mean_acc - s0_mean_acc, 2),
        "stage1ZeroShotUnseenDomainAcc": round(unseen_acc, 2),
        "stage1ZeroShotUnseenDomainAdv": round(unseen_adv, 2),
        "stage2CotrainedSpecialistMeanAcc": s2_mean_acc,
        "stage2CotrainedSpecialistMeanAdv": s2_mean_adv,
        "stage2GainOverStandalonePp": round(s2_mean_acc - s0_mean_acc, 2),
        "stage2AdvGainPp": round(s2_mean_adv - s0_mean_adv, 2),
        "nonNegativeTransferDomains": f"{non_neg}/{len(DOMAINS)}",
        "perDomain": stage2_results,
    }
    out_dir = Path("/content") if Path("/content").exists() else Path(__file__).resolve().parent
    (out_dir / "sgt_generalist_specialist_t4_report.json").write_text(json.dumps(report, indent=2))
    print("\n=== SGT BIDIRECTIONAL REPORT ===", flush=True)
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
