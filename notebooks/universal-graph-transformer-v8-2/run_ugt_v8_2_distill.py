#!/usr/bin/env python3
"""
Sentinel Grid — Universal Graph Transformer v8.2 (Dual-Teacher Confidence-Ensemble Distillation)
================================================================================================
Distills the complementary strengths of TWO frozen teachers into ONE single 2 MB INT8 model
(exact same 4L-128d / 549,850-param architecture, ZERO domain IDs, ZERO external benchmark leakage):
  - Teacher A (UGT v8):   Spatial routing, dispatch & crisis-SLA champion
  - Teacher B (UGT v8.1): Pure-graph topology (NoImm), cascade dynamics & 3-Coloring champion
  - Student Init:         50/50 Weight Soup (same linear loss basin!)
  - Teacher Target:       Confidence-weighted (inverse-entropy) z-scored logit blend, with a mild
                          +0.15 prior weight on Teacher A for spatial-routing graphs during target
                          construction ONLY (student sees ZERO domain IDs!).
"""
import hashlib, importlib.util, json, math, time
from pathlib import Path
import numpy as np
import torch
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "universal-graph-transformer-v8-2"
OUT.mkdir(parents=True, exist_ok=True)

spec = importlib.util.spec_from_file_location(
    "u81", REPO / "notebooks/universal-graph-transformer-v8-1/run_ugt_v8_1_core_intelligence.py"
)
u81 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u81)

DEVICE = u81.DEVICE
NODE_DIM = u81.NODE_DIM
EDGE_DIM = u81.EDGE_DIM
D_MODEL = u81.D_MODEL
N_HEADS = u81.N_HEADS
N_LAYERS = u81.N_LAYERS
N_ENSEMBLE = u81.N_ENSEMBLE


def load_teacher(rel_path):
    mdl = u81.UniversalGraphTransformerV6().to(DEVICE)
    sd = torch.load(REPO / rel_path, map_location=DEVICE, weights_only=True)
    mdl.load_state_dict(sd)
    mdl.eval()
    for p in mdl.parameters():
        p.requires_grad_(False)
    return mdl, sd


def init_student_soup(sd_a, sd_b, alpha=0.5):
    mdl = u81.UniversalGraphTransformerV6().to(DEVICE)
    soup = {}
    for k in sd_a:
        if torch.is_floating_point(sd_a[k]):
            soup[k] = alpha * sd_a[k] + (1.0 - alpha) * sd_b[k]
        else:
            soup[k] = sd_a[k]
    mdl.load_state_dict(soup)
    return mdl


@torch.no_grad()
def dual_teacher_target(t8, t81, nf_full, ef, pm, am, spatial_prior):
    """Returns soft target probabilities p_ens (B, M) from confidence-weighted z-scored logits."""
    sc8, vh8 = t8(nf_full, ef, pm, am)
    sc81, vh81 = t81(nf_full, ef, pm, am)
    B, M = sc8.shape
    z_ens = torch.full((B, M), -1e9, device=DEVICE)
    for b in range(B):
        mask = am[b].bool()
        k = int(mask.sum().item())
        if k <= 1:
            z_ens[b, mask] = 0.0
            continue
        v8 = sc8[b, mask]
        v81 = sc81[b, mask]
        z8 = (v8 - v8.mean()) / v8.std(unbiased=False).clamp(min=1e-6)
        z81 = (v81 - v81.mean()) / v81.std(unbiased=False).clamp(min=1e-6)
        p8 = torch.softmax(z8, dim=0)
        p81 = torch.softmax(z81, dim=0)
        max_h = math.log(k)
        c8 = max(0.05, 1.0 - float(-(p8 * p8.clamp(min=1e-9).log()).sum().item()) / max_h)
        c81 = max(0.05, 1.0 - float(-(p81 * p81.clamp(min=1e-9).log()).sum().item()) / max_h)
        w8 = min(0.85, max(0.25, c8 / (c8 + c81) + float(spatial_prior[b].item())))
        z_ens[b, mask] = w8 * z8 + (1.0 - w8) * z81
    p_ens = F.softmax(z_ens * 2.0, dim=-1)
    v_ens = 0.5 * (vh8 + vh81)
    return p_ens, v_ens


def collate_with_prior(batch):
    B = len(batch)
    max_m = max(x[0].shape[0] for x in batch)
    nf = np.zeros((B, max_m, NODE_DIM), dtype=np.float32)
    ef = np.zeros((B, max_m, max_m, EDGE_DIM), dtype=np.float32)
    pm = np.zeros((B, max_m), dtype=bool)
    am = np.zeros((B, max_m), dtype=bool)
    yt = np.zeros(B, dtype=np.int64)
    vt = np.zeros(B, dtype=np.float32)
    qt = np.full((B, max_m), -1e9, dtype=np.float32)
    sp = np.zeros(B, dtype=np.float32)
    for i, (n, e, p, a, y, v, qn, prior) in enumerate(batch):
        m = n.shape[0]
        n_act = len(qn)
        n_ent = m - n_act
        nf[i, :m] = n
        ef[i, :m, :m] = e
        pm[i, :m] = p
        am[i, :m] = a
        yt[i] = y
        vt[i] = v
        qt[i, n_ent:m] = qn
        sp[i] = prior
    return tuple(torch.from_numpy(x).to(DEVICE) for x in (nf, ef, pm, am, yt, vt, qt, sp))


def distill_v8_2(student, t8, t81, samples, epochs=18, batch_size=64, lr=3.5e-4, imm_start=0.28, imm_end=0.08):
    opt = torch.optim.AdamW(student.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=1e-5)
    rng = np.random.default_rng(20261228)

    for ep in range(epochs):
        student.train()
        idx = rng.permutation(len(samples))
        frac = ep / max(1, epochs - 1)
        p_drop = imm_end + 0.5 * (imm_start - imm_end) * (1.0 + math.cos(math.pi * frac))
        ep_loss = 0.0
        n_batches = 0
        for st in range(0, len(idx), batch_size):
            nf, ef, pm, am, yt, vt, qt, sp = collate_with_prior([samples[k] for k in idx[st : st + batch_size]])
            # Compute confidence-weighted dual-teacher soft targets on full features
            p_ens, v_ens = dual_teacher_target(t8, t81, nf, ef, pm, am, sp)

            # Apply annealed imm-dropout to student input to preserve pure-graph NoImm reasoning
            nf_in = nf
            if p_drop > 0.0:
                drop_mask = torch.rand((nf.shape[0], 1), device=DEVICE) < p_drop
                nf_in = nf.clone()
                nf_in[:, :, 12] = nf_in[:, :, 12].masked_fill(drop_mask, 0.0)

            sc, vh = student(nf_in, ef, pm, am)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss_distill = -(p_ens * log_p).sum(dim=-1).mean()
            loss_ce = F.cross_entropy(sc, yt)
            p_q = F.softmax(qt * 2.0, dim=-1)
            loss_q = -(p_q * log_p).sum(dim=-1).mean()
            loss_v = 0.5 * F.mse_loss(vh, v_ens) + 0.5 * F.mse_loss(vh, vt.unsqueeze(-1))
            loss = 0.50 * loss_distill + 0.30 * loss_ce + 0.20 * loss_q + 0.30 * loss_v

            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(student.parameters(), 1.0)
            opt.step()
            ep_loss += float(loss.item())
            n_batches += 1
        sched.step()
        if (ep + 1) in (1, 6, 12, epochs):
            print(f"  [Epoch {ep+1:2d}/{epochs}] loss={ep_loss/max(1,n_batches):.4f} | p_drop={p_drop:.3f} | lr={sched.get_last_lr()[0]:.2e}", flush=True)
    student.eval()
    return student


def export_int8_v8_2(mdl, out_dir):
    sd_int8 = {}
    for k, v in mdl.state_dict().items():
        arr = v.detach().cpu().float().numpy()
        if arr.ndim == 2:
            scales = np.maximum(np.max(np.abs(arr), axis=1) / 127.0, 1e-8).astype(np.float32)
            q = np.clip(np.round(arr / scales[:, None]), -127, 127).astype(np.int8)
            sd_int8[k] = {"q": q.tolist(), "s": scales.tolist()}
        else:
            sd_int8[k] = arr.tolist()
    cfg = {
        "node_dim": NODE_DIM, "edge_dim": EDGE_DIM, "d_model": D_MODEL,
        "n_heads": N_HEADS, "n_layers": N_LAYERS, "n_ensemble": N_ENSEMBLE,
        "zscore_cols": [5, 11, 12],
    }
    raw = json.dumps(
        {"architecture": "UniversalGraphTransformerV8_2", "quantization": "int8_per_channel", "config": cfg, "state_dict": sd_int8},
        separators=(",", ":"),
    )
    (out_dir / "universal_gt_v8_2_int8.json").write_text(raw)
    return hashlib.sha256(raw.encode()).hexdigest(), len(raw)


def main():
    t0 = time.time()
    print(f"Device: {DEVICE} | Loading frozen teachers UGT v8 & UGT v8.1...", flush=True)
    t8, sd8 = load_teacher("notebooks/universal-graph-transformer-v8/universal_gt_v8.pt")
    t81, sd81 = load_teacher("notebooks/universal-graph-transformer-v8-1/universal_gt_v8_1.pt")
    student = init_student_soup(sd8, sd81, alpha=0.5)

    # Build 100% internal training pool (ZERO external benchmarks!)
    rng_p = np.random.default_rng(20261228)
    proc_raw = [u81.sample_procedural_step(rng_p) for _ in range(10000)]
    proc = [(*row, 0.0) for row in proc_raw]

    spatial_domains = {"warehouse", "supply_chain", "civic_grid"}
    train_by_dom = {}
    for cls in u81.ALL_ENVS:
        rows = u81.collect_domain(cls, range(0, 100))
        prior = 0.15 if cls.name in spatial_domains else 0.0
        train_by_dom[cls.name] = [(*row, prior) for row in rows]

    joint_pool = list(proc) + u81.balance_domain_pool(train_by_dom, target_per_dom=750, seed=42)
    print(f"Distilling UGT v8.2 (soup-init, dual-teacher confidence-ensemble) on {len(joint_pool):,} transitions...", flush=True)
    student = distill_v8_2(student, t8, t81, joint_pool, epochs=18, batch_size=64, lr=3.5e-4, imm_start=0.28, imm_end=0.08)

    n_params = sum(p.numel() for p in student.parameters())
    q_sha, q_bytes = export_int8_v8_2(student, OUT)
    torch.save(student.state_dict(), OUT / "universal_gt_v8_2.pt")
    print(f"Exported universal_gt_v8_2_int8.json ({q_bytes // 1024} KB, sha256={q_sha[:16]}...)", flush=True)

    # 7-Domain Joint Evaluation Gate (100 unseen test seeds per domain)
    test_seeds = list(range(3000, 3100))
    joint_res = {}
    for cls in u81.ALL_ENVS:
        r = u81.eval_domain(student, cls, test_seeds)
        joint_res[cls.name] = r
        print(f"  [JOINT v8.2] {cls.name:13s} | Model={r['model']:8.3f} | Greedy={r['greedy']:8.3f} | Teacher={r['teacher']:8.3f} | >=Greedy: {r['beats_greedy']}", flush=True)

    # Export 100 golden parity vectors across all 7 domains for nine-experts-v5-kernel.mjs
    parity = []
    for i in range(100):
        cls = u81.ALL_ENVS[i % len(u81.ALL_ENVS)]
        env = cls(8000 + i)
        (nf, ef, pm, am), _ = env.to_graph()
        with torch.no_grad():
            sc, vh = student(
                torch.from_numpy(nf[None]).to(DEVICE), torch.from_numpy(ef[None]).to(DEVICE),
                torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE),
            )
        parity.append({
            "domain": cls.name,
            "node_feats": nf.tolist(), "edge_feats": ef.tolist(),
            "pad_mask": pm.tolist(), "action_mask": am.tolist(),
            "expected_scores": sc[0].cpu().numpy().tolist(),
            "expected_values": vh[0].cpu().numpy().tolist(),
            "expected_action": int(sc[0].argmax().item()),
        })
    (OUT / "parity_100_cases.json").write_text(json.dumps(parity))

    summary = {
        "version": "universal-graph-transformer-v8-2-distilled-t4",
        "params": n_params,
        "int8_sha256": q_sha,
        "int8_kb": q_bytes // 1024,
        "elapsed_sec": round(time.time() - t0, 1),
        "joint_beats_greedy": f"{sum(r['beats_greedy'] for r in joint_res.values())}/7",
        "joint": joint_res,
    }
    (OUT / "results.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY v8.2:", json.dumps({k: v for k, v in summary.items() if k != "joint"}, indent=2), flush=True)


if __name__ == "__main__":
    main()
