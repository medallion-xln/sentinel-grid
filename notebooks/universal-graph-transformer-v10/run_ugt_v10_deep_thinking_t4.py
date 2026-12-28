#!/usr/bin/env python3
"""
Sentinel Grid — Universal Graph Transformer v10 ("Deep-Thinking" 8-Hop Recurrent, 2.0 MB INT8)
==============================================================================================
Three benchmark-agnostic core intelligence upgrades (ZERO LLM benchmarks in training!):
  1. Recurrent 8-Hop Deep Thinking: loops the 4 edge-biased transformer blocks 2x with a learned
     residual gate + think-step embedding -> 8 message-passing hops inside the same ~2.0 MB INT8!
  2. Two New Purely Procedural Reasoning Motifs (zero benchmark leakage):
     - Motif 8: Random Graph Reachability & Dead-End Trap Avoidance (BFS shortest-path teacher)
     - Motif 9: Random Constraint Propagation / Arc-Consistency (AC-3 lookahead teacher)
  3. Sharp Hard-Negative Pairwise Margin Loss + Feature-Scale Jitter:
     - Pushes exact-best action cleanly above the hardest wrong decoy (margin = 1.2)
"""
import hashlib, json, math, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "universal-graph-transformer-v10"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import physics_worlds as pw  # noqa: E402
import run_ugt_v9_physics_t4 as v9  # noqa: E402

DEVICE = v9.DEVICE
NODE_DIM = 20
EDGE_DIM = 8
D_MODEL = 128
N_HEADS = 4
N_LAYERS = 4
N_ENSEMBLE = 5
N_THINK = 2


class UniversalGraphTransformerV10(nn.Module):
    """8-Hop Deep-Thinking Recurrent Geometric Graph Transformer (~551K params, ~2.0 MB INT8)."""
    def __init__(self, n_think=N_THINK):
        super().__init__()
        self.n_think = n_think
        self.node_in = nn.Sequential(nn.Linear(NODE_DIM, D_MODEL), nn.GELU(), nn.Linear(D_MODEL, D_MODEL))
        self.blocks = nn.ModuleList([v9.EdgeBiasedGraphBlockV9() for _ in range(N_LAYERS)])
        self.think_emb = nn.Parameter(torch.zeros(n_think, D_MODEL))
        self.think_gate = nn.Parameter(torch.tensor(-0.5))  # sigmoid(-0.5) ~= 0.38 smooth warm-start
        self.action_head = nn.Linear(D_MODEL, 1)
        self.value_heads = nn.ModuleList([nn.Linear(D_MODEL, 1) for _ in range(N_ENSEMBLE)])
        self.phys_aux_head = nn.Linear(D_MODEL, 2)

    def forward(self, node_feats, edge_feats, pad_mask, action_mask, return_phys=False):
        x = self.node_in(node_feats)
        # Pass 1 (4 hops)
        h = x + self.think_emb[0]
        for blk in self.blocks:
            h = blk(h, edge_feats, pad_mask)
        # Pass 2..n_think (8 effective hops with learned residual gate!)
        g = torch.sigmoid(self.think_gate)
        for t in range(1, self.n_think):
            h2 = h + self.think_emb[t]
            for blk in self.blocks:
                h2 = blk(h2, edge_feats, pad_mask)
            h = h + g * (h2 - h)

        scores = self.action_head(h).squeeze(-1).masked_fill(~action_mask, -1e9)
        m = pad_mask.float().unsqueeze(-1)
        pooled = (h * m).sum(dim=1) / m.sum(dim=1).clamp(min=1.0)
        vals = torch.cat([vh(pooled) for vh in self.value_heads], dim=-1)
        if return_phys:
            return scores, vals, self.phys_aux_head(pooled)
        return scores, vals


# =============================================================================
# MOTIF 8: PROCEDURAL RANDOM GRAPH REACHABILITY & DEAD-END TRAP AVOIDANCE (BFS)
# =============================================================================
def sample_reachability_trap_step(rng):
    n = int(rng.integers(9, 14))
    coords = rng.uniform(0.0, 1.0, size=(n, 2)).astype(np.float32)
    start = 0
    goal = n - 1
    coords[start] = [0.05, 0.05]
    coords[goal] = [0.95, 0.95]

    adj = [set() for _ in range(n)]
    # Build a guaranteed path from start to goal (possibly winding!)
    mid = list(range(1, n - 1))
    rng.shuffle(mid)
    path_len = int(rng.integers(3, min(7, len(mid) + 1)))
    main_path = [start] + mid[:path_len] + [goal]
    for a, b in zip(main_path[:-1], main_path[1:]):
        adj[a].add(b); adj[b].add(a)

    # Add 1-2 deceptive dead-end trap branches starting from `start` that look geometrically closer to `goal`!
    rest = mid[path_len:]
    if rest:
        trap = rest[0]
        coords[trap] = [0.55, 0.55]  # looks closer to goal than main_path[1]!
        adj[start].add(trap); adj[trap].add(start)
        for k in range(1, len(rest)):
            adj[rest[k - 1]].add(rest[k]); adj[rest[k]].add(rest[k - 1])
    # Add sparse random cross-edges (never connecting trap to goal directly)
    for i in range(1, n - 1):
        for j in range(i + 1, n - 1):
            if rest and (i in rest or j in rest):
                continue
            if rng.random() < 0.22:
                adj[i].add(j); adj[j].add(i)

    # Exact BFS distances to goal
    dist = [99] * n
    dist[goal] = 0
    q = [goal]
    while q:
        u = q.pop(0)
        for nb in adj[u]:
            if dist[nb] > dist[u] + 1:
                dist[nb] = dist[u] + 1
                q.append(nb)

    nbrs = sorted(list(adj[start]))
    n_act = len(nbrs)
    ent_f = np.zeros((n, NODE_DIM), dtype=np.float32)
    act_f = np.zeros((n_act, NODE_DIM), dtype=np.float32)
    edges = []
    for i in range(n):
        dg = float(np.hypot(coords[goal, 0] - coords[i, 0], coords[goal, 1] - coords[i, 1]))
        deg = len(adj[i]) / 5.0
        ent_f[i, :14] = [1, 0, coords[i, 0], coords[i, 1], dg, float(i == goal), 0, deg, 1.0, 0.8, float(i == start), dg, 0, 0]
        ent_f[i, 14:20] = [-dg, deg, 0.0, float(i == goal), 1.0, min(1.0, deg)]
        for j in adj[i]:
            if j > i:
                r_ij = float(np.hypot(coords[j, 0] - coords[i, 0], coords[j, 1] - coords[i, 1]))
                ev = np.array([1, 0, 0, 0, r_ij, 1.0 / (1.0 + r_ij * r_ij), 0.0, 1.0], dtype=np.float32)
                edges.append((i, j, ev)); edges.append((j, i, ev))

    qs = np.zeros(n_act, dtype=np.float32)
    for idx, nb in enumerate(nbrs):
        dg = float(np.hypot(coords[goal, 0] - coords[nb, 0], coords[goal, 1] - coords[nb, 1]))
        # Notice: imm is myopic Euclidean closeness (deceptive on traps!), while teacher q is true -BFS distance!
        imm = -dg
        true_q = -float(dist[nb]) if dist[nb] < 99 else -12.0
        qs[idx] = true_q
        act_f[idx, :14] = [0, 1, coords[nb, 0], coords[nb, 1], dg, len(adj[nb]) / 5.0, 0, len(adj[nb]) / 5.0, 1.0, 0.8, 1.0, -dg, imm, 0]
        act_f[idx, 14:20] = [-dg, len(adj[nb]) / 5.0, 0, 0, 1.0, min(1.0, len(adj[nb]) / 4.0)]
        ev = np.array([0, 1, 0, 0, dg, 1.0 / (1.0 + dg * dg), -dg, 1.0], dtype=np.float32)
        edges.append((n + idx, nb, ev)); edges.append((nb, n + idx, ev))

    nf, ef, pm, am = pw.pack_graph(n, n_act, ent_f, act_f, edges, NODE_DIM, EDGE_DIM)
    best = int(np.argmax(qs))
    q_norm = (qs - qs.max()) / max(0.3, float(np.std(qs)))
    return (nf, ef, pm, am, n + best, float(np.tanh(qs[best] / 5.0)), q_norm.astype(np.float32), np.array([0.0, 0.0], dtype=np.float32), False)


# =============================================================================
# MOTIF 9: PROCEDURAL CONSTRAINT PROPAGATION / ARC-CONSISTENCY (AC-3)
# =============================================================================
def sample_constraint_prop_step(rng):
    # 5 variables, each with domain {0, 1, 2}; planted valid assignment + random != constraints
    n_var = 5
    dom = 3
    planted = rng.integers(0, dom, size=n_var)
    # Build random != constraint graph consistent with planted assignment
    neq = []
    for i in range(n_var):
        for j in range(i + 1, n_var):
            if planted[i] != planted[j] and rng.random() < 0.65:
                neq.append((i, j))
    # Partially assign 2 random variables to their planted values, ask to pick value for variable `v_cur`
    order = rng.permutation(n_var)
    assigned = {int(order[0]): int(planted[order[0]]), int(order[1]): int(planted[order[1]])}
    v_cur = int(order[2])
    rem_vars = [int(order[3]), int(order[4])]

    def count_completions(val):
        asg = dict(assigned)
        asg[v_cur] = val
        # Check immediate consistency
        for a, b in neq:
            if a in asg and b in asg and asg[a] == asg[b]:
                return 0
        cnt = 0
        for x3 in range(dom):
            asg[rem_vars[0]] = x3
            ok3 = all(not (a in asg and b in asg and asg[a] == asg[b]) for a, b in neq if rem_vars[1] not in (a, b))
            if not ok3:
                continue
            for x4 in range(dom):
                asg[rem_vars[1]] = x4
                if all(asg[a] != asg[b] for a, b in neq):
                    cnt += 1
        return cnt

    ent_f = np.zeros((n_var, NODE_DIM), dtype=np.float32)
    act_f = np.zeros((dom, NODE_DIM), dtype=np.float32)
    edges = []
    for i in range(n_var):
        is_asg = float(i in assigned)
        val_n = (assigned[i] / 2.0) if i in assigned else -0.5
        deg = sum(1 for a, b in neq if i in (a, b)) / 4.0
        ent_f[i, :14] = [1, 0, is_asg, val_n, deg, float(i == v_cur), 0, deg, 1.0, 0.6, float(i == v_cur), deg, 0, 0]
        ent_f[i, 14:20] = [val_n, is_asg, 0.0, float(i == v_cur), 1.0, 1.0 - deg * 0.5]
    for a, b in neq:
        ev = np.array([0, 0, 1.0, 0, 1.0, 0.5, 0.0, 1.0], dtype=np.float32)
        edges.append((a, b, ev)); edges.append((b, a, ev))

    qs = np.zeros(dom, dtype=np.float32)
    for val in range(dom):
        imm_conf = sum(1 for a, b in neq if (a == v_cur and b in assigned and assigned[b] == val) or (b == v_cur and a in assigned and assigned[a] == val))
        comps = count_completions(val)
        qs[val] = float(comps) - 2.0 * imm_conf
        imm = -float(imm_conf)
        act_f[val, :14] = [0, 1, val / 2.0, float(imm_conf == 0), imm_conf / 3.0, imm_conf / 3.0, 0, 0, 1.0, 0.6, 1.0, imm, imm, 0]
        act_f[val, 14:20] = [val / 2.0, float(imm_conf == 0), 0, imm_conf / 3.0, 1.0, float(imm_conf == 0)]
        ev = np.array([0, 1, 0, 0, 0.0, 1.0, imm, 1.0], dtype=np.float32)
        edges.append((n_var + val, v_cur, ev)); edges.append((v_cur, n_var + val, ev))

    nf, ef, pm, am = pw.pack_graph(n_var, dom, ent_f, act_f, edges, NODE_DIM, EDGE_DIM)
    best = int(np.argmax(qs))
    q_norm = (qs - qs.max()) / max(0.3, float(np.std(qs)))
    return (nf, ef, pm, am, n_var + best, float(np.tanh(qs[best] / 4.0)), q_norm.astype(np.float32), np.array([0.0, 0.0], dtype=np.float32), False)


def train_v10(samples, warmstart_v95_path, epochs=18, batch_size=64, lr=6e-4, imm_start=0.42, imm_end=0.22):
    mdl = UniversalGraphTransformerV10(n_think=N_THINK).to(DEVICE)
    if warmstart_v95_path.exists():
        sd = torch.load(warmstart_v95_path, map_location=DEVICE, weights_only=True)
        missing, unexpected = mdl.load_state_dict(sd, strict=False)
        print(f"Warm-started UGT v10 from UGT v9.5 (new recurrent params: {missing})", flush=True)

    opt = torch.optim.AdamW(mdl.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=1.5e-5)
    rng = np.random.default_rng(20261230)

    for ep in range(epochs):
        mdl.train()
        idx = rng.permutation(len(samples))
        frac = ep / max(1, epochs - 1)
        p_drop = imm_end + 0.5 * (imm_start - imm_end) * (1.0 + math.cos(math.pi * frac))
        ep_loss = 0.0
        nb = 0
        for st in range(0, len(idx), batch_size):
            nf, ef, pm, am, yt, vt, qt, pt, is_phys = v9.collate_v9([samples[k] for k in idx[st : st + batch_size]])
            # Mild feature-scale jitter (+-6%) on continuous channels for invariance
            nf = nf.clone()
            jitter = 1.0 + (torch.rand_like(nf) - 0.5) * 0.12
            nf[:, :, 2:] = nf[:, :, 2:] * jitter[:, :, 2:]

            if p_drop > 0.0:
                p_vec = torch.where(is_phys, torch.full((nf.shape[0],), min(0.65, p_drop + 0.18), device=DEVICE),
                                    torch.full((nf.shape[0],), p_drop, device=DEVICE))
                drop_mask = (torch.rand(nf.shape[0], device=DEVICE) < p_vec).unsqueeze(1)
                nf[:, :, 12] = nf[:, :, 12].masked_fill(drop_mask, 0.0)

            sc, vh, phys_pred = mdl(nf, ef, pm, am, return_phys=True)
            loss_ce = F.cross_entropy(sc, yt)
            p_tgt = F.softmax(qt * 2.0, dim=-1)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss_kl = -(p_tgt * log_p).sum(dim=-1).mean()

            # Upgrade 3: Hard-Negative Pairwise Margin Loss (exact best vs hardest wrong decoy!)
            B = sc.shape[0]
            sc_best = sc[torch.arange(B, device=DEVICE), yt]
            wrong_mask = am.clone()
            wrong_mask[torch.arange(B, device=DEVICE), yt] = False
            sc_wrong = sc.masked_fill(~wrong_mask, -1e9).max(dim=-1).values
            has_wrong = wrong_mask.any(dim=-1)
            if has_wrong.any():
                loss_margin = F.relu(1.2 - (sc_best[has_wrong] - sc_wrong[has_wrong])).mean()
            else:
                loss_margin = torch.tensor(0.0, device=DEVICE)

            loss_v = F.mse_loss(vh, vt.unsqueeze(-1) + torch.randn_like(vh) * 0.04)
            loss_phys = F.mse_loss(phys_pred[is_phys], pt[is_phys]) if is_phys.any() else torch.tensor(0.0, device=DEVICE)
            loss = 0.50 * loss_ce + 0.35 * loss_kl + 0.25 * loss_margin + 0.30 * loss_v + 0.25 * loss_phys

            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(mdl.parameters(), 1.0)
            opt.step()
            ep_loss += float(loss.item())
            nb += 1
        sched.step()
        if (ep + 1) in (1, 6, 12, epochs):
            print(f"  [Epoch {ep+1:2d}/{epochs}] loss={ep_loss/max(1,nb):.4f} | p_drop={p_drop:.3f} | gate={torch.sigmoid(mdl.think_gate).item():.3f}", flush=True)
    mdl.eval()
    return mdl


def export_int8_v10(mdl, out_dir):
    sd_int8 = {}
    for k, v in mdl.state_dict().items():
        if k.startswith("phys_aux_head."):
            continue
        arr = v.detach().cpu().float().numpy()
        if arr.ndim == 2 and arr.shape[0] > 4:
            scales = np.maximum(np.max(np.abs(arr), axis=1) / 127.0, 1e-8).astype(np.float32)
            q = np.clip(np.round(arr / scales[:, None]), -127, 127).astype(np.int8)
            sd_int8[k] = {"q": q.tolist(), "s": scales.tolist()}
        else:
            sd_int8[k] = arr.tolist()
    cfg = {
        "node_dim": NODE_DIM, "edge_dim": EDGE_DIM, "d_model": D_MODEL,
        "n_heads": N_HEADS, "n_layers": N_LAYERS, "n_ensemble": N_ENSEMBLE,
        "n_think": N_THINK, "zscore_cols": [5, 11, 12],
    }
    raw = json.dumps(
        {"architecture": "UniversalGraphTransformerV10_DeepThinking", "quantization": "int8_per_channel", "config": cfg, "state_dict": sd_int8},
        separators=(",", ":"),
    )
    (out_dir / "universal_gt_v10_int8.json").write_text(raw)
    return hashlib.sha256(raw.encode()).hexdigest(), len(raw)


def main():
    t0 = time.time()
    print(f"Device: {DEVICE} | Building 9-Motif Procedural + 7 Legacy + 5 Physics Pool (ZERO LLM benchmarks!)...", flush=True)
    rng_p = np.random.default_rng(20261230)
    proc_orig = [v9.pad_legacy_row(v9.u81.sample_procedural_step(rng_p)) for _ in range(6000)]
    proc_m8 = [sample_reachability_trap_step(rng_p) for _ in range(2500)]
    proc_m9 = [sample_constraint_prop_step(rng_p) for _ in range(2500)]
    legacy_by_dom = {c.name: [v9.pad_legacy_row(r) for r in v9.u81.collect_domain(c, range(0, 90))] for c in v9.u81.ALL_ENVS}
    phys_by_dom = {c.name: v9.collect_physics_domain(c, range(0, 110)) for c in pw.ALL_PHYSICS_ENVS}

    pool = (
        proc_orig + proc_m8 + proc_m9
        + v9.u81.balance_domain_pool(legacy_by_dom, target_per_dom=600, seed=61)
        + v9.u81.balance_domain_pool(phys_by_dom, target_per_dom=900, seed=62)
    )
    print(f"Training UGT v10 (8-hop recurrent, Motif 8+9, Margin Loss) on {len(pool):,} transitions...", flush=True)
    warm_p = REPO / "notebooks/coevolution-v9-5/universal_gt_v9_5.pt"
    mdl = train_v10(pool, warm_p, epochs=18, batch_size=64, lr=6e-4, imm_start=0.42, imm_end=0.22)

    n_params = sum(p.numel() for p in mdl.parameters())
    q_sha, q_bytes = export_int8_v10(mdl, OUT)
    torch.save(mdl.state_dict(), OUT / "universal_gt_v10.pt")
    print(f"Exported universal_gt_v10_int8.json ({q_bytes // 1024} KB, params={n_params:,}, sha256={q_sha[:16]}...)", flush=True)

    # Evaluate 5 Physics Worlds (Raw NoImm & Full) + 7 Original Domains
    phys_res = {}
    for cls in pw.ALL_PHYSICS_ENVS:
        r = v9.eval_physics_world(mdl, cls, list(range(7000, 7040)))
        phys_res[cls.name] = r
        print(f"  [PHYS v10]  {cls.name:25s} | RawNoImm={r['v9_raw_noimm']:8.3f} ({r['noimm_pct_of_strong']:5.1f}%) | Full={r['v9_full']:8.3f}", flush=True)

    orig7_res = {}
    for cls in v9.u81.ALL_ENVS:
        r = v9.eval_legacy_domain_v9(mdl, cls, list(range(3000, 3100)))
        orig7_res[cls.name] = r
        print(f"  [ORIG7 v10] {cls.name:13s} | Model={r['model']:8.3f} | Greedy={r['greedy']:8.3f} | >=Greedy: {r['beats_greedy']}", flush=True)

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
            sc, vh = mdl(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE),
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
            sc, vh = mdl(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE),
                         torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
        parity.append({"domain": cls.name, "node_feats": nf20.tolist(), "edge_feats": ef8.tolist(),
                       "pad_mask": pm.tolist(), "action_mask": am.tolist(),
                       "expected_scores": sc[0].cpu().numpy().tolist(), "expected_values": vh[0].cpu().numpy().tolist(),
                       "expected_action": int(sc[0].argmax().item())})
    (OUT / "parity_100_cases.json").write_text(json.dumps(parity))

    summary = {
        "version": "universal-graph-transformer-v10-deep-thinking-t4",
        "params": n_params,
        "int8_sha256": q_sha,
        "int8_kb": q_bytes // 1024,
        "think_gate_sigmoid": round(float(torch.sigmoid(mdl.think_gate).item()), 4),
        "elapsed_sec": round(time.time() - t0, 1),
        "physics_noimm_beats_greedy": f"{sum(r['noimm_beats_greedy'] for r in phys_res.values())}/5",
        "original_7_beats_greedy": f"{sum(r['beats_greedy'] for r in orig7_res.values())}/7",
        "physics": phys_res,
        "original_7": orig7_res,
    }
    (OUT / "v10_results.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY v10:", json.dumps({k: v for k, v in summary.items() if k not in ("physics", "original_7")}, indent=2), flush=True)


if __name__ == "__main__":
    main()
