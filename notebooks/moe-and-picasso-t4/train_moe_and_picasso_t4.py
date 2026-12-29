#!/usr/bin/env python3
"""
Colab T4 Training Pipeline: 9-Agent MoE Core (Nexus, Prime, Router) + Picasso Generative Adapter
================================================================================================
Designed to run 100% on Google Colab Tesla T4 GPU (zero local laptop battery drain!).
Trains 4 dedicated INT8 adapter heads (~77 KB each) on top of frozen Sentinel Grid:
  1. Nexus   (Relational Dependency, Causal Cone & Conflict Specialist)
  2. Prime   (Strategic Lookahead, Bottleneck & Epistemic Risk Executive)
  3. Router  (Multi-Agent Task Triage & Optimal Solver Dispatch)
  4. Picasso (Generative 3D Games, World Models, Advanced Architecture, Simulations & Envs)

Exports all 4 quantized INT8 JSON weights + zip archive `/content/moe_and_picasso_v0_1_0_int8.zip`.
"""
import hashlib, json, math, sys, time, zipfile
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path("/content/sentinel-grid") if Path("/content/sentinel-grid").exists() else Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "moe-and-picasso-t4"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v10"))
import run_ugt_v10_deep_thinking_t4 as v10  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import physics_worlds as pw  # noqa: E402

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
NODE_DIM = 20
EDGE_DIM = 8
GEN_DIM = 128
PROFILE_DIM = 8

AGENT_SPECS = {
    "nexus": {
        "name": "Nexus",
        "role": "Relational Dependency & Causal Cone Specialist (9-Agent MoE)",
        "actions": ["resolve-critical-dependency", "prune-dead-end-branch", "flag-unresolved-conflict", "verify-causal-cone"],
        "profile_vec": [0.35, 0.99, 0.95, 0.40, 0.98, 0.95, 0.70, 0.94],
        "physics_idx": [4],
    },
    "prime": {
        "name": "Prime",
        "role": "Strategic Lookahead & Epistemic Executive (9-Agent MoE)",
        "actions": ["execute-optimal-plan", "hedge-high-uncertainty", "replan-horizon-bottleneck", "abstain-epistemic-gate"],
        "profile_vec": [0.50, 0.97, 0.97, 0.55, 0.95, 0.99, 0.82, 0.92],
        "physics_idx": [0, 1],
    },
    "router": {
        "name": "Router",
        "role": "Multi-Agent Task Triage & Optimal Expert Dispatcher (9-Agent MoE)",
        "actions": ["dispatch-nexus-relational", "dispatch-prime-planning", "dispatch-picasso-generative", "dispatch-fast-heuristic"],
        "profile_vec": [0.55, 0.94, 0.96, 0.50, 0.90, 0.88, 0.95, 0.90],
        "physics_idx": [1, 4],
    },
    "picasso": {
        "name": "Picasso",
        "role": "Generative 3D, World-Model, Architecture & Simulation Architect",
        "actions": ["video-game", "world-model", "advanced-architecture", "simulation", "simulated-environment", "animated-newsletter"],
        "profile_vec": [0.85, 0.92, 0.90, 0.99, 0.82, 0.94, 0.92, 0.84],
        "physics_idx": [0, 2, 3],
    },
}


class AdapterHead(nn.Module):
    def __init__(self, in_dim):
        super().__init__()
        self.fc1 = nn.Linear(in_dim, 96)
        self.ln1 = nn.LayerNorm(96)
        self.fc2 = nn.Linear(96, 48)
        self.ln2 = nn.LayerNorm(48)
        self.out = nn.Linear(48, 1)

    def forward(self, x, am):
        h = self.ln1(F.gelu(self.fc1(x)))
        h = self.ln2(F.gelu(self.fc2(h)))
        return self.out(h).squeeze(-1).masked_fill(~am, -1e9)


@torch.no_grad()
def extract_hidden(base_mdl, nf, ef, pm):
    x = base_mdl.node_in(nf)
    gate = torch.sigmoid(base_mdl.think_gate)
    for t in range(base_mdl.n_think):
        h = x + base_mdl.think_emb[t]
        for blk in base_mdl.blocks:
            h = blk(h, ef, pm)
        x = (1.0 - gate) * x + gate * h
    return x


def load_frozen_sentinel():
    base = v10.UniversalGraphTransformerV10().to(DEVICE)
    # Use latest available checkpoint in repo
    for rel in [
        "notebooks/poincare-ricci-v0-1-3/sentinel_grid_v0_1_3.pt",
        "notebooks/alphaproof-nexus-v0-1-2/sentinel_grid_v0_1_2.pt",
        "notebooks/universal-graph-transformer-v11/universal_gt_v11.pt",
    ]:
        p = REPO / rel
        if p.exists():
            base.load_state_dict(torch.load(p, map_location=DEVICE, weights_only=True))
            print(f"Loaded frozen Sentinel backbone: {rel}", flush=True)
            break
    base.eval()
    return base


def synth_task_graph(agent_id, target_idx, rng):
    spec = AGENT_SPECS[agent_id]
    pvec = spec["profile_vec"]
    n_act = len(spec["actions"])
    n_ent = 4
    M = n_ent + n_act
    nf = np.zeros((M, NODE_DIM), dtype=np.float32)
    nf[0] = [1, 0, pvec[0], pvec[1], pvec[2], pvec[3], pvec[4], pvec[5], 1, pvec[6], 0, pvec[7], 0, 0, 0.9, 0.1, 0, 0, 1, 0.9]
    nf[1] = [1, 0, float(rng.uniform(0.3, 0.9)), 0.3, 0.4, 0.6, 0.8, 0.5, 1, 1, 0.1, 0.9, 0, 0, 0.7, 0.1, 0, 0.1, 0.9, 0.9]
    nf[2] = [1, 0, 0.8, 0.2, 0.3, 0.7, 0.9, 0.6, 1, 1, 0, 0.9, 0, 0, 0.8, 0, 0, 0, 1, 0.9]
    nf[3] = [1, 0, pvec[2], 0.1, 0.1, 0, 1, 0.4, 1, 1, 0.2, 1, 0, 0, 0.9, 0, 0, 0, 1, 0.95]

    raw_aff = np.array([float(rng.normal(0.15, 0.18)) for _ in range(n_act)], dtype=np.float32)
    raw_aff[target_idx] += 1.35
    z = np.clip((raw_aff - raw_aff.mean()) / (raw_aff.std() + 1e-6), -2.5, 2.5)
    for i in range(n_act):
        nf[n_ent + i] = [0, 1, float(np.clip((z[i] + 2) / 4, 0, 1)), 0.2, 0.2, pvec[i % PROFILE_DIM], 1, 0.5, 1, 1, 0, 1, float(z[i]), 0, float(z[i] * 0.4), 0, 0, 0, 1, 0.9]

    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
    ef[0, 1] = [0, 0, 0, 0.9, 0.5, 0.8, 0.6, 1]
    ef[2, 1] = [1, 0, 0, 0.5, 1, 0.5, 0.4, 0.9]
    for i in range(n_act):
        a_idx = n_ent + i
        ef[a_idx, 1] = ef[1, a_idx] = [0, 1, 0, 0, 0, 1, float(z[i]), 1]
        if i == target_idx:
            ef[0, a_idx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1]
    pm = np.ones(M, dtype=bool)
    am = np.zeros(M, dtype=bool); am[n_ent:] = True
    pt = np.zeros(M, dtype=np.float32); pt[n_ent + target_idx] = 1.0
    return nf, ef, pm, am, n_ent + target_idx, pt


def export_int8(mdl, agent_id, out_path):
    sd = {}
    for k, t in mdl.state_dict().items():
        arr = t.detach().cpu().float().numpy()
        if arr.ndim == 2 and arr.size >= 64:
            scales = np.max(np.abs(arr), axis=1) / 127.0
            scales = np.where(scales < 1e-8, 1.0, scales)
            q = np.clip(np.round(arr / scales[:, None]), -127, 127).astype(np.int8)
            sd[k] = {"q": q.tolist(), "s": [round(float(x), 7) for x in scales]}
        else:
            sd[k] = np.round(arr, 6).tolist()
    doc = {
        "agentId": agent_id,
        "adapterVersion": "0.1.0",
        "sentinelBackbone": "0.1.3",
        "profile": AGENT_SPECS[agent_id],
        "config": {"in_dim": GEN_DIM + NODE_DIM + PROFILE_DIM, "h1": 96, "h2": 48},
        "state_dict": sd,
    }
    raw = json.dumps(doc, separators=(",", ":"))
    out_path.write_text(raw)
    return hashlib.sha256(raw.encode()).hexdigest(), len(raw)


def collate(batch):
    max_m = max(r[0].shape[0] for r in batch)
    B = len(batch)
    nf = torch.zeros((B, max_m, NODE_DIM), dtype=torch.float32, device=DEVICE)
    ef = torch.zeros((B, max_m, max_m, EDGE_DIM), dtype=torch.float32, device=DEVICE)
    pm = torch.zeros((B, max_m), dtype=torch.bool, device=DEVICE)
    am = torch.zeros((B, max_m), dtype=torch.bool, device=DEVICE)
    yt = torch.zeros((B,), dtype=torch.long, device=DEVICE)
    pt = torch.zeros((B, max_m), dtype=torch.float32, device=DEVICE)
    for i, (n, e, p, a, y, pr) in enumerate(batch):
        m = n.shape[0]
        nf[i, :m] = torch.from_numpy(n); ef[i, :m, :m] = torch.from_numpy(e)
        pm[i, :m] = torch.from_numpy(p); am[i, :m] = torch.from_numpy(a)
        yt[i] = y; pt[i, :m] = torch.from_numpy(pr)
    return nf, ef, pm, am, yt, pt


def main():
    t0 = time.time()
    print(f"=== COLAB T4 TRAINING: NEXUS, PRIME, ROUTER & PICASSO (v0.1.0) | Device={DEVICE} ===", flush=True)
    base = load_frozen_sentinel()
    results = {}
    exported_files = []

    for agent_id, spec in AGENT_SPECS.items():
        ts = time.time()
        rng = np.random.default_rng(100 + len(agent_id))
        pvec_t = torch.tensor(spec["profile_vec"], dtype=torch.float32, device=DEVICE)

        # Build task + physics training rows
        train_rows = [synth_task_graph(agent_id, a, rng) for a in range(len(spec["actions"])) for _ in range(90)]
        test_rows = [synth_task_graph(agent_id, a, np.random.default_rng(900 + a)) for a in range(len(spec["actions"])) for _ in range(30)]
        with torch.no_grad():
            for pidx in spec["physics_idx"]:
                cls = pw.ALL_PHYSICS_ENVS[pidx]
                for s in range(4300, 4325):
                    env = cls(s); done = False
                    while not done:
                        nf, ef, pm, am = env.to_graph_v9()
                        n_act = int(am.sum()); n_ent = int(nf.shape[0] - n_act)
                        best_a = env.strong_solver_action()
                        tgt = n_ent + best_a
                        nf_ni = nf.copy(); nf_ni[:, 12] = 0.0
                        pt = np.zeros(nf.shape[0], dtype=np.float32); pt[tgt] = 1.0
                        train_rows.append((nf_ni.astype(np.float32), ef.astype(np.float32), pm, am, tgt, pt))
                        done = env.step(best_a)

        head = AdapterHead(GEN_DIM + NODE_DIM + PROFILE_DIM).to(DEVICE)
        opt = torch.optim.AdamW(head.parameters(), lr=2.5e-3, weight_decay=1e-4)
        for ep in range(18):
            head.train()
            idx = rng.permutation(len(train_rows))
            for st in range(0, len(idx), 64):
                nf, ef, pm, am, yt, pt = collate([train_rows[k] for k in idx[st:st + 64]])
                if rng.random() < 0.35:
                    nf = nf.clone(); nf[:, :, 12] = 0.0
                with torch.no_grad():
                    gh = extract_hidden(base, nf, ef, pm)
                pv = pvec_t.view(1, 1, PROFILE_DIM).expand(nf.shape[0], nf.shape[1], PROFILE_DIM)
                sc = head(torch.cat([gh, nf, pv], dim=-1), am)
                loss = 0.55 * F.cross_entropy(sc, yt) - 0.45 * (pt * F.log_softmax(sc, dim=-1).clamp(min=-30.0)).sum(dim=-1).mean()
                opt.zero_grad(); loss.backward(); opt.step()

        head.eval()
        ok_full = ok_ni = 0
        with torch.no_grad():
            for nf, ef, pm, am, tgt, _ in test_rows:
                for is_ni in (False, True):
                    nf_c = nf.copy()
                    if is_ni:
                        nf_c[:, 12] = 0.0
                    nf_t = torch.from_numpy(nf_c[None]).to(DEVICE)
                    ef_t = torch.from_numpy(ef[None]).to(DEVICE)
                    pm_t = torch.from_numpy(pm[None]).to(DEVICE)
                    am_t = torch.from_numpy(am[None]).to(DEVICE)
                    gh = extract_hidden(base, nf_t, ef_t, pm_t)
                    pv = pvec_t.view(1, 1, PROFILE_DIM).expand(1, nf.shape[0], PROFILE_DIM)
                    pred = int(head(torch.cat([gh, nf_t, pv], dim=-1), am_t)[0].argmax().item())
                    if pred == tgt:
                        if is_ni:
                            ok_ni += 1
                        else:
                            ok_full += 1

        out_w = OUT / f"{agent_id}_adapter_v0_1_0_int8.json"
        sha, nbytes = export_int8(head, agent_id, out_w)
        exported_files.append(out_w)
        results[agent_id] = {
            "role": spec["role"],
            "full_acc_pct": round(100.0 * ok_full / len(test_rows), 2),
            "noimm_acc_pct": round(100.0 * ok_ni / len(test_rows), 2),
            "weights_kb": round(nbytes / 1024, 1),
            "sha256": sha,
            "sec": round(time.time() - ts, 1),
        }
        print(f"  [{agent_id:8s}] Full={results[agent_id]['full_acc_pct']:5.1f}% | NoImm={results[agent_id]['noimm_acc_pct']:5.1f}% | {results[agent_id]['weights_kb']} KB ({results[agent_id]['sec']}s)", flush=True)

    zip_path = Path("/content/moe_and_picasso_v0_1_0_int8.zip") if Path("/content").exists() else OUT / "moe_and_picasso_v0_1_0_int8.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in exported_files:
            zf.write(f, f.name)
    summary = {"device": str(DEVICE), "elapsed_sec": round(time.time() - t0, 1), "zip": str(zip_path), "agents": results}
    (OUT / "moe_and_picasso_results.json").write_text(json.dumps(summary, indent=2))
    print("\n=== DONE! ===", flush=True)
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
