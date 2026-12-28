#!/usr/bin/env python3
"""
Sentinel Grid <-> Adapters Bidirectional Co-Evolution (UGT v9 -> UGT v9.5 Co-Evolved)
=====================================================================================
Tests TRUE Bidirectional Transferable Intelligence in 2 phases:
  Phase A (Top-Down — Sentinel Grid trains the Adapters):
    - Trains 4 specialized Domain Adapters (Forge, Gravity Raw-NoImm, 2D PDE Raw-NoImm, Warehouse)
      using frozen UGT v9's internal 128-dim graph embeddings + soft logits + deep domain lookahead.
    - Benchmarks against identical-budget Cold-Start Adapters (no UGT v9) on unseen test seeds!
  Phase B (Bottom-Up — Upgraded Adapters help Sentinel Grid train):
    - Upgraded adapters mine hard counterexample states where they beat UGT v9 and provide soft-logit
      supervision back into UGT v9 (with replay of all 7 original + 5 physics + procedural graphs,
      ZERO domain IDs!) to produce one single 2.0 MB INT8 UGT v9.5 Co-Evolved brain.
"""
import hashlib, importlib.util, json, math, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "coevolution-v9-5"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import physics_worlds as pw  # noqa: E402
import run_ugt_v9_physics_t4 as v9  # noqa: E402

DEVICE = v9.DEVICE
NODE_DIM = v9.NODE_DIM
EDGE_DIM = v9.EDGE_DIM
D_MODEL = v9.D_MODEL


# =============================================================================
# Lightweight Neural Domain Adapter (~33K params)
# =============================================================================
class DomainAdapter(nn.Module):
    """Tiny domain specialist: either sits on UGT v9's 128-dim hidden states (UGT-guided)
    or runs directly on 20-dim raw node features (cold-start baseline, zero UGT knowledge)."""
    def __init__(self, in_dim):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(in_dim, 128),
            nn.GELU(),
            nn.LayerNorm(128),
            nn.Linear(128, 64),
            nn.GELU(),
            nn.Linear(64, 1),
        )

    def forward(self, h, action_mask):
        return self.net(h).squeeze(-1).masked_fill(~action_mask, -1e9)


@torch.no_grad()
def extract_v9_hidden(mdl, nf, ef, pm):
    x = mdl.node_in(nf)
    for blk in mdl.blocks:
        x = blk(x, ef, pm)
    return x


def train_adapter_pair(v9_mdl, rows, is_noimm=False, epochs=18, batch_size=64, lr=2e-3):
    """Trains BOTH a Cold-Start Adapter (raw features only) AND a UGT-v9-Guided Adapter
    on the EXACT same training rows and epoch budget, proving Top-Down Transfer!"""
    cold = DomainAdapter(NODE_DIM).to(DEVICE)
    guided = DomainAdapter(D_MODEL + NODE_DIM).to(DEVICE)
    opt_c = torch.optim.AdamW(cold.parameters(), lr=lr, weight_decay=1e-4)
    opt_g = torch.optim.AdamW(guided.parameters(), lr=lr, weight_decay=1e-4)
    rng = np.random.default_rng(20261228)

    for ep in range(epochs):
        cold.train(); guided.train()
        idx = rng.permutation(len(rows))
        for st in range(0, len(idx), batch_size):
            nf, ef, pm, am, yt, vt, qt, pt, _ = v9.collate_v9([rows[k] for k in idx[st : st + batch_size]])
            if is_noimm:
                nf = nf.clone()
                nf[:, :, 12] = 0.0
            h_v9 = extract_v9_hidden(v9_mdl, nf, ef, pm)
            with torch.no_grad():
                sc_v9, _ = v9_mdl(nf, ef, pm, am)
                p_v9 = F.softmax(sc_v9, dim=-1)

            p_tgt = F.softmax(qt * 2.5, dim=-1)

            # 1. Cold-Start Adapter (NO Sentinel Grid transfer)
            sc_c = cold(nf, am)
            loss_c = 0.65 * F.cross_entropy(sc_c, yt) - 0.35 * (p_tgt * F.log_softmax(sc_c, dim=-1).clamp(min=-30.0)).sum(dim=-1).mean()
            opt_c.zero_grad(); loss_c.backward(); opt_c.step()

            # 2. Sentinel-Grid-Trained Adapter (receives UGT v9 embeddings + soft distillation + deep teacher!)
            h_in = torch.cat([h_v9, nf], dim=-1)
            sc_g = guided(h_in, am)
            log_pg = F.log_softmax(sc_g, dim=-1).clamp(min=-30.0)
            loss_g = (
                0.55 * F.cross_entropy(sc_g, yt)
                - 0.30 * (p_tgt * log_pg).sum(dim=-1).mean()
                - 0.15 * (p_v9 * log_pg).sum(dim=-1).mean()
            )
            opt_g.zero_grad(); loss_g.backward(); opt_g.step()

    cold.eval(); guided.eval()
    return cold, guided


@torch.no_grad()
def eval_adapter_domain(v9_mdl, cold, guided, cls, seeds, is_physics=False, is_noimm=False):
    scores = {"cold_adapter": [], "ugt_guided_adapter": [], "ugt_v9": []}
    for s in seeds:
        for mode in scores:
            env = cls(s)
            done = False
            while not done:
                if is_physics:
                    nf, ef, pm, am = env.to_graph_v9()
                    if is_noimm:
                        nf = nf.copy(); nf[:, 12] = 0.0
                    n_act = int(am.sum()); n_ent = int(nf.shape[0] - n_act)
                else:
                    (nf14, ef4, pm, am), legal = env.to_graph()
                    M = nf14.shape[0]; n_ent = M - len(legal)
                    nf = np.zeros((M, NODE_DIM), dtype=np.float32); nf[:, :14] = nf14
                    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef[:, :, :4] = ef4
                nf_t = torch.from_numpy(nf[None]).to(DEVICE)
                ef_t = torch.from_numpy(ef[None]).to(DEVICE)
                pm_t = torch.from_numpy(pm[None]).to(DEVICE)
                am_t = torch.from_numpy(am[None]).to(DEVICE)
                if mode == "cold_adapter":
                    sc = cold(nf_t, am_t)
                elif mode == "ugt_guided_adapter":
                    h_v9 = extract_v9_hidden(v9_mdl, nf_t, ef_t, pm_t)
                    sc = guided(torch.cat([h_v9, nf_t], dim=-1), am_t)
                else:
                    sc, _ = v9_mdl(nf_t, ef_t, pm_t, am_t)
                done = env.step(int(sc[0].argmax().item()) - n_ent)
            scores[mode].append(env.score())
    return {k: round(float(np.mean(v)), 3) for k, v in scores.items()}


@torch.no_grad()
def mine_adapter_feedback(v9_mdl, guided, cls, seeds, is_physics=False, is_noimm=False):
    """Phase B Mining: Upgraded adapter plays fresh training seeds and produces soft-logit
    supervision + hard counterexamples wherever the adapter disagrees with UGT v9!"""
    mined = []
    disagreements = 0
    total = 0
    for s in seeds:
        env = cls(s)
        done = False
        while not done:
            if is_physics:
                nf, ef, pm, am = env.to_graph_v9()
                nf_eval = nf.copy()
                if is_noimm:
                    nf_eval[:, 12] = 0.0
                n_act = int(am.sum()); n_ent = int(nf.shape[0] - n_act)
                best_t = env.strong_solver_action()
                phys_tgt = np.array([float(nf[n_ent + best_t, 14]), float(nf[n_ent + best_t, 19])], dtype=np.float32)
            else:
                (nf14, ef4, pm, am), legal = env.to_graph()
                M = nf14.shape[0]; n_act = len(legal); n_ent = M - n_act
                nf = np.zeros((M, NODE_DIM), dtype=np.float32); nf[:, :14] = nf14
                ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef[:, :, :4] = ef4
                nf_eval = nf
                best_t = int(np.argmax(env.teacher_q()))
                phys_tgt = np.array([0.0, 0.0], dtype=np.float32)

            nf_t = torch.from_numpy(nf_eval[None]).to(DEVICE)
            ef_t = torch.from_numpy(ef[None]).to(DEVICE)
            pm_t = torch.from_numpy(pm[None]).to(DEVICE)
            am_t = torch.from_numpy(am[None]).to(DEVICE)

            h_v9 = extract_v9_hidden(v9_mdl, nf_t, ef_t, pm_t)
            sc_ad = guided(torch.cat([h_v9, nf_t], dim=-1), am_t)[0]
            sc_v9, _ = v9_mdl(nf_t, ef_t, pm_t, am_t)
            a_ad = int(sc_ad.argmax().item()) - n_ent
            a_v9 = int(sc_v9[0].argmax().item()) - n_ent
            total += 1

            # Extract adapter's normalized action logits as soft distillation Q-target
            act_logits = sc_ad[n_ent:].cpu().numpy()
            act_logits = (act_logits - act_logits.max()) / max(0.3, float(act_logits.std()))
            # Combine adapter's learned policy with ground-truth teacher
            if a_ad == best_t:
                target_y = n_ent + a_ad
            else:
                target_y = n_ent + best_t
                act_logits[best_t] = max(act_logits[best_t], 1.2)

            row = (nf, ef, pm, am, target_y, float(np.tanh(1.0)), act_logits.astype(np.float32), phys_tgt, is_physics)
            mined.append(row)
            if a_ad != a_v9:
                disagreements += 1
                # Upweight hard counterexamples where adapter corrects UGT v9!
                mined.append(row)
                mined.append(row)
            done = env.step(best_t)
    return mined, disagreements, total


def coevolve_ugt_v9_5(base_v9, all_samples, epochs=16, batch_size=64, lr=3.5e-4, imm_start=0.40, imm_end=0.22):
    """Phase B: Fine-tune UGT v9 -> UGT v9.5 Co-Evolved from adapter-mined counterexamples + anchor replay."""
    mdl = v9.UniversalGraphTransformerV9().to(DEVICE)
    mdl.load_state_dict(base_v9.state_dict())
    opt = torch.optim.AdamW(mdl.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=1e-5)
    rng = np.random.default_rng(20261229)

    for ep in range(epochs):
        mdl.train()
        idx = rng.permutation(len(all_samples))
        frac = ep / max(1, epochs - 1)
        p_drop = imm_end + 0.5 * (imm_start - imm_end) * (1.0 + math.cos(math.pi * frac))
        for st in range(0, len(idx), batch_size):
            nf, ef, pm, am, yt, vt, qt, pt, is_phys = v9.collate_v9([all_samples[k] for k in idx[st : st + batch_size]])
            if p_drop > 0.0:
                p_vec = torch.where(is_phys, torch.full((nf.shape[0],), min(0.65, p_drop + 0.18), device=DEVICE),
                                    torch.full((nf.shape[0],), p_drop, device=DEVICE))
                drop_mask = (torch.rand(nf.shape[0], device=DEVICE) < p_vec).unsqueeze(1)
                nf = nf.clone()
                nf[:, :, 12] = nf[:, :, 12].masked_fill(drop_mask, 0.0)

            sc, vh, phys_pred = mdl(nf, ef, pm, am, return_phys=True)
            loss_ce = F.cross_entropy(sc, yt)
            p_tgt = F.softmax(qt * 2.0, dim=-1)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss_kl = -(p_tgt * log_p).sum(dim=-1).mean()
            loss_v = F.mse_loss(vh, vt.unsqueeze(-1) + torch.randn_like(vh) * 0.04)
            loss_phys = F.mse_loss(phys_pred[is_phys], pt[is_phys]) if is_phys.any() else torch.tensor(0.0, device=DEVICE)
            loss = 0.55 * loss_ce + 0.40 * loss_kl + 0.30 * loss_v + 0.25 * loss_phys

            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(mdl.parameters(), 1.0)
            opt.step()
        sched.step()
    mdl.eval()
    return mdl


def export_int8_v9_5(mdl, out_dir):
    sd_int8 = {}
    for k, v in mdl.state_dict().items():
        if k.startswith("phys_aux_head."):
            continue
        arr = v.detach().cpu().float().numpy()
        if arr.ndim == 2:
            scales = np.maximum(np.max(np.abs(arr), axis=1) / 127.0, 1e-8).astype(np.float32)
            q = np.clip(np.round(arr / scales[:, None]), -127, 127).astype(np.int8)
            sd_int8[k] = {"q": q.tolist(), "s": scales.tolist()}
        else:
            sd_int8[k] = arr.tolist()
    cfg = {
        "node_dim": NODE_DIM, "edge_dim": EDGE_DIM, "d_model": D_MODEL,
        "n_heads": v9.N_HEADS, "n_layers": v9.N_LAYERS, "n_ensemble": v9.N_ENSEMBLE,
        "zscore_cols": [5, 11, 12],
    }
    raw = json.dumps(
        {"architecture": "UniversalGraphTransformerV9_5_CoEvolved", "quantization": "int8_per_channel", "config": cfg, "state_dict": sd_int8},
        separators=(",", ":"),
    )
    (out_dir / "universal_gt_v9_5_int8.json").write_text(raw)
    return hashlib.sha256(raw.encode()).hexdigest(), len(raw)


def main():
    t0 = time.time()
    print(f"Device: {DEVICE} | Loading frozen UGT v9 (BEFORE checkpoint)...", flush=True)
    v9_mdl = v9.UniversalGraphTransformerV9().to(DEVICE)
    v9_mdl.load_state_dict(
        torch.load(REPO / "notebooks/physics-geometry-telemetry-v9/universal_gt_v9.pt", map_location=DEVICE, weights_only=True)
    )
    v9_mdl.eval()
    for p in v9_mdl.parameters():
        p.requires_grad_(False)

    # Identify the 4 target adapter classes
    env_by_name = {c.name: c for c in v9.u81.ALL_ENVS}
    target_specs = [
        ("forge", env_by_name["forge"], False, False, list(range(3000, 3100))),
        ("gravity_orbital", pw.GravityOrbitalEnv, True, True, list(range(7000, 7040))),
        ("heat_wave_pde", pw.HeatWavePDEEnv, True, True, list(range(7000, 7040))),
        ("warehouse", env_by_name["warehouse"], False, False, list(range(3000, 3100))),
    ]

    # =========================================================================
    # PHASE A: SENTINEL GRID (UGT v9) TRAINS THE 4 DOMAIN ADAPTERS
    # =========================================================================
    print("\n=== PHASE A: TOP-DOWN TRANSFER (UGT v9 TRAINS 4 SPECIALIZED ADAPTERS) ===", flush=True)
    phase_a_res = {}
    guided_adapters = {}
    for name, cls, is_phys, is_noimm, eval_seeds in target_specs:
        tr_rows = v9.collect_physics_domain(cls, range(200, 360)) if is_phys else [v9.pad_legacy_row(r) for r in v9.u81.collect_domain(cls, range(200, 360))]
        cold, guided = train_adapter_pair(v9_mdl, tr_rows, is_noimm=is_noimm, epochs=18)
        ev = eval_adapter_domain(v9_mdl, cold, guided, cls, eval_seeds, is_physics=is_phys, is_noimm=is_noimm)
        phase_a_res[name] = {
            **ev,
            "sentinel_grid_helped_adapter": bool(ev["ugt_guided_adapter"] > ev["cold_adapter"]),
            "adapter_beat_ugt_v9": bool(ev["ugt_guided_adapter"] > ev["ugt_v9"]),
        }
        guided_adapters[name] = guided
        print(
            f"  [PHASE A] {name:16s} | ColdAdapter={ev['cold_adapter']:8.3f} -> "
            f"UGT-GuidedAdapter={ev['ugt_guided_adapter']:8.3f} | UGTv9={ev['ugt_v9']:8.3f} | "
            f"Helped={phase_a_res[name]['sentinel_grid_helped_adapter']}",
            flush=True,
        )

    # =========================================================================
    # PHASE B: UPGRADED ADAPTERS MINE HARD EXAMPLES & TRAIN UGT v9.5 CO-EVOLVED
    # =========================================================================
    print("\n=== PHASE B: BOTTOM-UP TRANSFER (UPGRADED ADAPTERS TRAIN UGT v9.5 CO-EVOLVED) ===", flush=True)
    adapter_feedback_pool = []
    mining_stats = {}
    for name, cls, is_phys, is_noimm, _ in target_specs:
        mined, dis, tot = mine_adapter_feedback(v9_mdl, guided_adapters[name], cls, range(400, 560), is_physics=is_phys, is_noimm=is_noimm)
        adapter_feedback_pool.extend(mined)
        mining_stats[name] = {"disagreements": dis, "total_steps": tot, "mined_rows": len(mined)}
        print(f"  [MINED] {name:16s} | adapter_disagreements={dis}/{tot} -> {len(mined)} feedback rows", flush=True)

    # Anchor replay (prevents catastrophic forgetting on held-out physics & original 7 domains!)
    rng_p = np.random.default_rng(20261229)
    proc = [v9.pad_legacy_row(v9.u81.sample_procedural_step(rng_p)) for _ in range(5000)]
    legacy_replay = {c.name: [v9.pad_legacy_row(r) for r in v9.u81.collect_domain(c, range(0, 70))] for c in v9.u81.ALL_ENVS}
    phys_replay = {c.name: v9.collect_physics_domain(c, range(0, 90)) for c in pw.ALL_PHYSICS_ENVS}

    full_pool = (
        list(adapter_feedback_pool)
        + list(proc)
        + v9.u81.balance_domain_pool(legacy_replay, target_per_dom=500, seed=51)
        + v9.u81.balance_domain_pool(phys_replay, target_per_dom=700, seed=52)
    )
    print(f"Co-evolving UGT v9 -> UGT v9.5 on {len(full_pool):,} transitions ({len(adapter_feedback_pool):,} adapter-mined)...", flush=True)
    v95_mdl = coevolve_ugt_v9_5(v9_mdl, full_pool, epochs=16, batch_size=64, lr=3.5e-4, imm_start=0.40, imm_end=0.22)

    q_sha, q_bytes = export_int8_v9_5(v95_mdl, OUT)
    torch.save(v95_mdl.state_dict(), OUT / "universal_gt_v9_5.pt")
    print(f"Exported universal_gt_v9_5_int8.json ({q_bytes // 1024} KB, sha256={q_sha[:16]}...)", flush=True)

    # =========================================================================
    # PHASE C: STRICT AFTER EVALUATION ON EXACT SAME UNSEEN SEEDS
    # =========================================================================
    print("\n=== PHASE C: AFTER EVALUATION (UGT v9.5 CO-EVOLVED ON UNSEEN SEEDS) ===", flush=True)
    phys_after = {}
    for cls in pw.ALL_PHYSICS_ENVS:
        r = v9.eval_physics_world(v95_mdl, cls, list(range(7000, 7040)))
        phys_after[cls.name] = r
        print(f"  [PHYS v9.5] {cls.name:25s} | RawNoImm={r['v9_raw_noimm']:8.3f} ({r['noimm_pct_of_strong']:5.1f}%) | Full={r['v9_full']:8.3f}", flush=True)

    orig7_after = {}
    for cls in v9.u81.ALL_ENVS:
        r = v9.eval_legacy_domain_v9(v95_mdl, cls, list(range(3000, 3100)))
        orig7_after[cls.name] = r
        print(f"  [ORIG7 v9.5] {cls.name:13s} | Model={r['model']:8.3f} | Greedy={r['greedy']:8.3f} | >=Greedy: {r['beats_greedy']}", flush=True)

    # Export 100 golden parity cases
    parity = []
    for i in range(50):
        cls = v9.u81.ALL_ENVS[i % len(v9.u81.ALL_ENVS)]
        env = cls(8000 + i)
        (nf14, ef4, pm, am), _ = env.to_graph()
        M = nf14.shape[0]
        nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
        ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
        with torch.no_grad():
            sc, vh = v95_mdl(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE),
                             torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
        parity.append({"domain": cls.name, "node_feats": nf20.tolist(), "edge_feats": ef8.tolist(),
                       "pad_mask": pm.tolist(), "action_mask": am.tolist(),
                       "expected_scores": sc[0].cpu().numpy().tolist(), "expected_values": vh[0].cpu().numpy().tolist(),
                       "expected_action": int(sc[0].argmax().item())})
    for i in range(50):
        cls = pw.ALL_PHYSICS_ENVS[i % len(pw.ALL_PHYSICS_ENVS)]
        env = cls(8500 + i)
        nf20, ef8, pm, am = env.to_graph_v9()
        with torch.no_grad():
            sc, vh = v95_mdl(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE),
                             torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
        parity.append({"domain": cls.name, "node_feats": nf20.tolist(), "edge_feats": ef8.tolist(),
                       "pad_mask": pm.tolist(), "action_mask": am.tolist(),
                       "expected_scores": sc[0].cpu().numpy().tolist(), "expected_values": vh[0].cpu().numpy().tolist(),
                       "expected_action": int(sc[0].argmax().item())})
    (OUT / "parity_100_cases.json").write_text(json.dumps(parity))

    summary = {
        "version": "universal-graph-transformer-v9-5-coevolved-t4",
        "int8_sha256": q_sha,
        "int8_kb": q_bytes // 1024,
        "elapsed_sec": round(time.time() - t0, 1),
        "phase_a_sentinel_grid_helped_adapters": f"{sum(v['sentinel_grid_helped_adapter'] for v in phase_a_res.values())}/4",
        "physics_noimm_beats_greedy": f"{sum(r['noimm_beats_greedy'] for r in phys_after.values())}/5",
        "original_7_beats_greedy": f"{sum(r['beats_greedy'] for r in orig7_after.values())}/7",
        "phase_a_adapters": phase_a_res,
        "phase_b_mining": mining_stats,
        "after_physics": phys_after,
        "after_original_7": orig7_after,
    }
    (OUT / "coevolution_results.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY v9.5:", json.dumps({k: v for k, v in summary.items() if k not in ("phase_a_adapters", "phase_b_mining", "after_physics", "after_original_7")}, indent=2), flush=True)


if __name__ == "__main__":
    main()
