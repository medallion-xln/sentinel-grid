#!/usr/bin/env python3
"""
Sentinel Grid — Universal Graph Transformer v9 (Geometric & Physics-Informed, 20-dim / 8-dim)
=============================================================================================
Upgrades the Universal Graph Transformer from (14-dim node, 4-dim edge) to (20-dim node, 8-dim edge):
  - Node channels 0..13:  Legacy universal graph features (100% backward-compatible)
  - Node channels 14..19: Universal physical/telemetry state [Phi, dPhi/dt, d2Phi/dt2, residual, conf, margin]
  - Edge channels 0..3:   Legacy discrete relations [depends, acts_on, inhibits, amplifies]
  - Edge channels 4..7:   Invariant geometric & flux features [dist r, 1/(1+r^2), dPhi, conductance/stiffness k_ij]
  - Physics-Informed Auxiliary Head: predicts next-step physical energy/stability conservation during training
  - 50% imm-dropout (annealed 0.55 -> 0.35): forces genuine raw-physics reasoning without pre-computed hints!

Evaluates 4 rigorous gates on Colab T4:
  1. 5 Physics/Geometry/Telemetry Worlds (BOTH Raw Physics NoImm AND Full) vs. Greedy, Random & Real Physics Solvers
  2. Strict 5-Fold Physics LODO Zero-Shot Transfer (unseen 5th physics world!)
  3. Zero-Regression Gate on all 7 Original Sentinel Grid Domains
  4. INT8 Quantization (universal_gt_v9_int8.json) + 100 Golden Parity Cases
"""
import hashlib, importlib.util, json, math, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "physics-geometry-telemetry-v9"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(OUT))
import physics_worlds as pw  # noqa: E402

spec = importlib.util.spec_from_file_location(
    "u81", REPO / "notebooks/universal-graph-transformer-v8-1/run_ugt_v8_1_core_intelligence.py"
)
u81 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u81)

DEVICE = u81.DEVICE
NODE_DIM = 20
EDGE_DIM = 8
D_MODEL = 128
N_HEADS = 4
N_LAYERS = 4
N_ENSEMBLE = 5


class EdgeBiasedGraphBlockV9(nn.Module):
    def __init__(self, d_model=D_MODEL, n_heads=N_HEADS, edge_dim=EDGE_DIM):
        super().__init__()
        self.d_model, self.n_heads, self.d_head = d_model, n_heads, d_model // n_heads
        self.q_proj = nn.Linear(d_model, d_model)
        self.k_proj = nn.Linear(d_model, d_model)
        self.v_proj = nn.Linear(d_model, d_model)
        self.o_proj = nn.Linear(d_model, d_model)
        self.edge_bias = nn.Linear(edge_dim, n_heads)
        self.norm1 = nn.LayerNorm(d_model)
        self.ffn = nn.Sequential(nn.Linear(d_model, d_model * 2), nn.GELU(), nn.Linear(d_model * 2, d_model))
        self.norm2 = nn.LayerNorm(d_model)

    def forward(self, x, edge_feats, pad_mask):
        B, M, D = x.shape
        H, dh = self.n_heads, self.d_head
        q = self.q_proj(x).view(B, M, H, dh).transpose(1, 2)
        k = self.k_proj(x).view(B, M, H, dh).transpose(1, 2)
        v = self.v_proj(x).view(B, M, H, dh).transpose(1, 2)
        attn = (q @ k.transpose(-2, -1)) / math.sqrt(dh) + self.edge_bias(edge_feats).permute(0, 3, 1, 2)
        attn = attn.masked_fill(~pad_mask[:, None, None, :], -1e9)
        w = torch.softmax(attn, dim=-1)
        out = (w @ v).transpose(1, 2).contiguous().view(B, M, D)
        x = self.norm1(x + self.o_proj(out))
        return self.norm2(x + self.ffn(x))


class UniversalGraphTransformerV9(nn.Module):
    def __init__(self):
        super().__init__()
        self.node_in = nn.Sequential(nn.Linear(NODE_DIM, D_MODEL), nn.GELU(), nn.Linear(D_MODEL, D_MODEL))
        self.blocks = nn.ModuleList([EdgeBiasedGraphBlockV9() for _ in range(N_LAYERS)])
        self.action_head = nn.Linear(D_MODEL, 1)
        self.value_heads = nn.ModuleList([nn.Linear(D_MODEL, 1) for _ in range(N_ENSEMBLE)])
        # Auxiliary physics-informed conservation head (used during training only, dropped at INT8 export)
        self.phys_aux_head = nn.Linear(D_MODEL, 2)

    def forward(self, node_feats, edge_feats, pad_mask, action_mask, return_phys=False):
        x = self.node_in(node_feats)
        for blk in self.blocks:
            x = blk(x, edge_feats, pad_mask)
        scores = self.action_head(x).squeeze(-1).masked_fill(~action_mask, -1e9)
        m = pad_mask.float().unsqueeze(-1)
        pooled = (x * m).sum(dim=1) / m.sum(dim=1).clamp(min=1.0)
        vals = torch.cat([h(pooled) for h in self.value_heads], dim=-1)
        if return_phys:
            phys_pred = self.phys_aux_head(pooled)
            return scores, vals, phys_pred
        return scores, vals


def pad_legacy_row(row):
    nf, ef, pm, am, y, v, qn = row
    M = nf.shape[0]
    nf20 = np.zeros((M, NODE_DIM), dtype=np.float32)
    nf20[:, :14] = nf
    ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
    ef8[:, :, :4] = ef
    # Neutral conservation target for non-physics rows
    phys_tgt = np.array([0.0, 0.0], dtype=np.float32)
    return (nf20, ef8, pm, am, y, v, qn, phys_tgt, False)


def collect_physics_domain(cls, seeds):
    out = []
    for s in seeds:
        env = cls(s)
        done = False
        while not done:
            nf, ef, pm, am = env.to_graph_v9()
            n_act = int(am.sum())
            n_ent = int(nf.shape[0] - n_act)
            best = env.strong_solver_action()
            # Build clean soft Q targets around strong physics solver
            qs = np.full(n_act, -1.0, dtype=np.float32)
            qs[best] = 1.5
            # Physics conservation target: chosen action's predicted potential/stability (cols 14 & 19)
            phys_tgt = np.array([float(nf[n_ent + best, 14]), float(nf[n_ent + best, 19])], dtype=np.float32)
            out.append((nf, ef, pm, am, n_ent + best, float(np.tanh(nf[n_ent + best, 19])), qs, phys_tgt, True))
            done = env.step(best)
    return out


def collate_v9(batch):
    B = len(batch)
    max_m = max(x[0].shape[0] for x in batch)
    nf = np.zeros((B, max_m, NODE_DIM), dtype=np.float32)
    ef = np.zeros((B, max_m, max_m, EDGE_DIM), dtype=np.float32)
    pm = np.zeros((B, max_m), dtype=bool)
    am = np.zeros((B, max_m), dtype=bool)
    yt = np.zeros(B, dtype=np.int64)
    vt = np.zeros(B, dtype=np.float32)
    qt = np.full((B, max_m), -1e9, dtype=np.float32)
    pt = np.zeros((B, 2), dtype=np.float32)
    is_phys = np.zeros(B, dtype=bool)
    for i, (n, e, p, a, y, v, qn, phys_tgt, ip) in enumerate(batch):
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
        pt[i] = phys_tgt
        is_phys[i] = ip
    return tuple(torch.from_numpy(x).to(DEVICE) for x in (nf, ef, pm, am, yt, vt, qt, pt, is_phys))


def train_v9(samples, epochs=24, batch_size=64, lr=1.4e-3, imm_start=0.55, imm_end=0.35):
    mdl = UniversalGraphTransformerV9().to(DEVICE)
    opt = torch.optim.AdamW(mdl.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=2e-5)
    rng = np.random.default_rng(20261228)

    for ep in range(epochs):
        mdl.train()
        idx = rng.permutation(len(samples))
        frac = ep / max(1, epochs - 1)
        p_drop = imm_end + 0.5 * (imm_start - imm_end) * (1.0 + math.cos(math.pi * frac))
        for st in range(0, len(idx), batch_size):
            nf, ef, pm, am, yt, vt, qt, pt, is_phys = collate_v9([samples[k] for k in idx[st : st + batch_size]])
            if p_drop > 0.0:
                # Higher NoImm dropout on physics rows (up to 70% early) so raw-physics reasoning is rock solid!
                p_vec = torch.where(is_phys, torch.full((nf.shape[0],), min(0.75, p_drop + 0.15), device=DEVICE),
                                    torch.full((nf.shape[0],), p_drop, device=DEVICE))
                drop_mask = (torch.rand(nf.shape[0], device=DEVICE) < p_vec).unsqueeze(1)
                nf = nf.clone()
                nf[:, :, 12] = nf[:, :, 12].masked_fill(drop_mask, 0.0)

            sc, vh, phys_pred = mdl(nf, ef, pm, am, return_phys=True)
            loss_ce = F.cross_entropy(sc, yt)
            p_tgt = F.softmax(qt * 2.0, dim=-1)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss_kl = -(p_tgt * log_p).sum(dim=-1).mean()
            loss_v = F.mse_loss(vh, vt.unsqueeze(-1) + torch.randn_like(vh) * 0.05)
            # Physics conservation auxiliary loss on physics graphs
            if is_phys.any():
                loss_phys = F.mse_loss(phys_pred[is_phys], pt[is_phys])
            else:
                loss_phys = torch.tensor(0.0, device=DEVICE)
            loss = 0.60 * loss_ce + 0.35 * loss_kl + 0.35 * loss_v + 0.25 * loss_phys

            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(mdl.parameters(), 1.0)
            opt.step()
        sched.step()
    mdl.eval()
    return mdl


@torch.no_grad()
def pick_v9(mdl, nf, ef, pm, am):
    n_act = int(am.sum())
    n_ent = int(nf.shape[0] - n_act)
    sc, _ = mdl(
        torch.from_numpy(nf[None]).to(DEVICE),
        torch.from_numpy(ef[None]).to(DEVICE),
        torch.from_numpy(pm[None]).to(DEVICE),
        torch.from_numpy(am[None]).to(DEVICE),
    )
    return int(sc[0].argmax().item()) - n_ent


@torch.no_grad()
def eval_physics_world(mdl, cls, seeds):
    rng = np.random.default_rng(999)
    res = {"v9_raw_noimm": [], "v9_full": [], "greedy": [], "strong_physics": [], "random": []}
    for s in seeds:
        for mode in res:
            env = cls(s)
            done = False
            while not done:
                if mode == "v9_raw_noimm":
                    nf, ef, pm, am = env.to_graph_v9()
                    nf[:, 12] = 0.0
                    a = pick_v9(mdl, nf, ef, pm, am)
                elif mode == "v9_full":
                    nf, ef, pm, am = env.to_graph_v9()
                    a = pick_v9(mdl, nf, ef, pm, am)
                elif mode == "greedy":
                    a = env.greedy_action()
                elif mode == "strong_physics":
                    a = env.strong_solver_action()
                else:
                    _, _, _, am = env.to_graph_v9()
                    a = int(rng.integers(0, int(am.sum())))
                done = env.step(a)
            res[mode].append(env.score())
    m_ni, m_fl, g, sp, r = (np.array(res[k]) for k in ("v9_raw_noimm", "v9_full", "greedy", "strong_physics", "random"))
    denom = max(1e-6, float(sp.mean() - r.mean()))
    return {
        "label": cls.label,
        "v9_raw_noimm": round(float(m_ni.mean()), 3),
        "v9_full": round(float(m_fl.mean()), 3),
        "greedy": round(float(g.mean()), 3),
        "strong_physics": round(float(sp.mean()), 3),
        "random": round(float(r.mean()), 3),
        "noimm_beats_greedy": bool(m_ni.mean() >= g.mean() - 1e-6),
        "full_beats_greedy": bool(m_fl.mean() >= g.mean() - 1e-6),
        "noimm_pct_of_strong": round(100.0 * float(m_ni.mean() - r.mean()) / denom, 1),
        "full_pct_of_strong": round(100.0 * float(m_fl.mean() - r.mean()) / denom, 1),
    }


@torch.no_grad()
def eval_legacy_domain_v9(mdl, cls, seeds):
    res = {"model": [], "greedy": []}
    for s in seeds:
        for mode in res:
            env = cls(s)
            done = False
            while not done:
                (nf14, ef4, pm, am), legal = env.to_graph()
                n_ent = int(nf14.shape[0] - len(legal))
                if mode == "model":
                    M = nf14.shape[0]
                    nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
                    ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
                    sc, _ = mdl(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE),
                                torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
                    a = int(sc[0].argmax().item()) - n_ent
                else:
                    a = env.greedy_action()
                done = env.step(a)
            res[mode].append(env.score())
    m, g = np.array(res["model"]), np.array(res["greedy"])
    return {"model": round(float(m.mean()), 3), "greedy": round(float(g.mean()), 3), "beats_greedy": bool(m.mean() >= g.mean() - 1e-6)}


def export_int8_v9(mdl, out_dir):
    sd_int8 = {}
    for k, v in mdl.state_dict().items():
        if k.startswith("phys_aux_head."):
            continue  # drop training-only auxiliary head for clean edge inference!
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
        {"architecture": "UniversalGraphTransformerV9_Physics", "quantization": "int8_per_channel", "config": cfg, "state_dict": sd_int8},
        separators=(",", ":"),
    )
    (out_dir / "universal_gt_v9_int8.json").write_text(raw)
    return hashlib.sha256(raw.encode()).hexdigest(), len(raw)


def main():
    t0 = time.time()
    print(f"Device: {DEVICE} | Collecting procedural + 7 legacy + 5 physics worlds...", flush=True)
    rng_p = np.random.default_rng(20261228)
    proc = [pad_legacy_row(u81.sample_procedural_step(rng_p)) for _ in range(8000)]
    legacy_by_dom = {cls.name: [pad_legacy_row(r) for r in u81.collect_domain(cls, range(0, 90))] for cls in u81.ALL_ENVS}
    phys_by_dom = {cls.name: collect_physics_domain(cls, range(0, 120)) for cls in pw.ALL_PHYSICS_ENVS}

    joint_pool = (
        list(proc)
        + u81.balance_domain_pool(legacy_by_dom, target_per_dom=600, seed=42)
        + u81.balance_domain_pool(phys_by_dom, target_per_dom=1000, seed=43)
    )
    print(f"Training Joint UGT v9 (20-dim/8-dim, physics conservation loss, 55%->35% NoImm dropout) on {len(joint_pool):,} transitions...", flush=True)
    joint_mdl = train_v9(joint_pool, epochs=24, batch_size=64, lr=1.4e-3, imm_start=0.55, imm_end=0.35)
    n_params = sum(p.numel() for p in joint_mdl.parameters())
    q_sha, q_bytes = export_int8_v9(joint_mdl, OUT)
    torch.save(joint_mdl.state_dict(), OUT / "universal_gt_v9.pt")
    print(f"Exported universal_gt_v9_int8.json ({q_bytes // 1024} KB, sha256={q_sha[:16]}...)", flush=True)

    # GATE 1: 5 Physics Worlds (40 unseen test seeds 7000..7039 — exact same seeds as BEFORE!)
    print("\n=== GATE 1: 5 PHYSICS/GEOMETRY/TELEMETRY WORLDS (AFTER UGT v9 — RAW NoImm & FULL) ===", flush=True)
    phys_seeds = list(range(7000, 7040))
    phys_joint = {}
    for cls in pw.ALL_PHYSICS_ENVS:
        r = eval_physics_world(joint_mdl, cls, phys_seeds)
        phys_joint[cls.name] = r
        print(
            f"  [JOINT v9] {cls.name:25s} | RawNoImm={r['v9_raw_noimm']:8.3f} ({r['noimm_pct_of_strong']:5.1f}%) | "
            f"Full={r['v9_full']:8.3f} ({r['full_pct_of_strong']:5.1f}%) | Greedy={r['greedy']:8.3f} | Strong={r['strong_physics']:8.3f}",
            flush=True,
        )

    # GATE 2: Strict 5-Fold Physics LODO Zero-Shot Transfer
    print("\n=== GATE 2: STRICT 5-FOLD PHYSICS LODO ZERO-SHOT TRANSFER ===", flush=True)
    phys_lodo = {}
    for held in pw.ALL_PHYSICS_ENVS:
        sub_phys = {c.name: phys_by_dom[c.name] for c in pw.ALL_PHYSICS_ENVS if c.name != held.name}
        pool = (
            list(proc)
            + u81.balance_domain_pool(legacy_by_dom, target_per_dom=600, seed=42)
            + u81.balance_domain_pool(sub_phys, target_per_dom=1000, seed=43)
        )
        lm = train_v9(pool, epochs=18, batch_size=64, lr=1.4e-3, imm_start=0.55, imm_end=0.35)
        r = eval_physics_world(lm, held, phys_seeds)
        phys_lodo[held.name] = r
        print(
            f"  [LODO  v9] {held.name:25s} | RawNoImm={r['v9_raw_noimm']:8.3f} | Full={r['v9_full']:8.3f} | "
            f"Greedy={r['greedy']:8.3f} | >=Greedy(Full): {r['full_beats_greedy']}",
            flush=True,
        )

    # GATE 3: Zero-Regression Check on All 7 Original Sentinel Grid Domains
    print("\n=== GATE 3: ZERO-REGRESSION CHECK ON 7 ORIGINAL SENTINEL GRID DOMAINS ===", flush=True)
    leg_res = {}
    for cls in u81.ALL_ENVS:
        r = eval_legacy_domain_v9(joint_mdl, cls, list(range(3000, 3100)))
        leg_res[cls.name] = r
        print(f"  [ORIG7 v9] {cls.name:13s} | Model={r['model']:8.3f} | Greedy={r['greedy']:8.3f} | >=Greedy: {r['beats_greedy']}", flush=True)

    # GATE 4: Export 100 golden parity cases (50 original + 50 physics)
    parity = []
    for i in range(50):
        cls = u81.ALL_ENVS[i % len(u81.ALL_ENVS)]
        env = cls(8000 + i)
        (nf14, ef4, pm, am), _ = env.to_graph()
        M = nf14.shape[0]
        nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
        ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
        with torch.no_grad():
            sc, vh = joint_mdl(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE),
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
            sc, vh = joint_mdl(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE),
                               torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
        parity.append({"domain": cls.name, "node_feats": nf20.tolist(), "edge_feats": ef8.tolist(),
                       "pad_mask": pm.tolist(), "action_mask": am.tolist(),
                       "expected_scores": sc[0].cpu().numpy().tolist(), "expected_values": vh[0].cpu().numpy().tolist(),
                       "expected_action": int(sc[0].argmax().item())})
    (OUT / "parity_100_cases.json").write_text(json.dumps(parity))

    summary = {
        "version": "universal-graph-transformer-v9-physics-t4",
        "params": n_params,
        "int8_sha256": q_sha,
        "int8_kb": q_bytes // 1024,
        "elapsed_sec": round(time.time() - t0, 1),
        "physics_joint_noimm_beats_greedy": f"{sum(r['noimm_beats_greedy'] for r in phys_joint.values())}/5",
        "physics_joint_full_beats_greedy": f"{sum(r['full_beats_greedy'] for r in phys_joint.values())}/5",
        "physics_lodo_full_beats_greedy": f"{sum(r['full_beats_greedy'] for r in phys_lodo.values())}/5",
        "original_7_beats_greedy": f"{sum(r['beats_greedy'] for r in leg_res.values())}/7",
        "physics_joint": phys_joint,
        "physics_lodo": phys_lodo,
        "original_7": leg_res,
    }
    (OUT / "v9_results.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY v9:", json.dumps({k: v for k, v in summary.items() if k not in ("physics_joint", "physics_lodo", "original_7")}, indent=2), flush=True)


if __name__ == "__main__":
    main()
