#!/usr/bin/env python3
"""
Sentinel Grid v0.2.0 — Phase 1: Bidirectional Cross-Diagnostic Matrix (BEFORE)
==============================================================================
1. Trains 5 true Specialist Graph Adapters (2-layer Edge-Biased Graph Transformer, ~85K params each),
   each trained EXCLUSIVELY on its own specialty:
     - CivicGridAdapter      (CivicGridEnv)
     - WarehouseAdapter      (WarehouseRoboticsEnv)
     - AoeAdapter            (AoeTriageEnv)
     - SupplyChainAdapter    (SupplyChainEnv)
     - ForgeAdapter          (ForgeWorldEnv)

2. Generalist -> Specialist Benchmarks:
   Tests frozen Sentinel Grid v0.1.0 (UGT v11, 2.0 MB) on all 5 Specialist Adapter benchmarks.

3. Each Specialist Individually -> All of Sentinel Grid's Generalist Benchmarks (Zero-Shot):
   Tests each of the 5 Specialists individually on:
     - 5 Physics / Geometry / Telemetry Worlds (Raw NoImm)
     - Official Solomon 25 VRPTW (Raw) & Official Taillard 15x15 JSSP (Raw)
     - 5 Millennium Prize Computational Proxies (Raw)
     - The 4 Other Specialist Benchmarks (Leave-Self-Out)

4. Shared-Attribute & Channel Attribution Analysis:
   Measures gradient saliency over the 20 node channels & 8 edge channels to discover:
     (a) Which shared attributes from each Specialist transfer best to Generalist tasks.
     (b) Which shared generalist invariants from Sentinel Grid v0.1.0 can make each Specialist
         EVEN BETTER at its own specialty (without turning it into a generalist).
"""
import importlib.util, json, math, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "transferable-intelligence-v0-2"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v10"))
import run_ugt_v10_deep_thinking_t4 as v10  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import physics_worlds as pw  # noqa: E402
import eval_ugt_v9_all_benchmarks as ev9  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v7"))
import run_ugt_v7_7domain_lodo as v7  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "ugt-v8-1-full-benchmark-sweep"))
import run_v8_v8_1_fusion_experiment as fex  # noqa: E402

DEVICE = v10.DEVICE
NODE_DIM = 20
EDGE_DIM = 8

SPECIALIST_ENVS = {
    "civic": v7.CivicGridEnv,
    "warehouse": v7.WarehouseRoboticsEnv,
    "aoe": v7.AoeTriageEnv,
    "supply": v7.SupplyChainEnv,
    "forge": v7.ForgeWorldEnv,
}

NODE_CHANNEL_NAMES = [
    "is_entity", "is_action", "resource_val", "cost_load", "urgency_deadline",
    "flow_demand", "capacity_slack", "degree_hub", "active_flag", "budget_ratio",
    "risk_conflict", "efficiency", "imm_gain", "aux_slot",
    "phys_potential_Phi", "phys_dPhi_dt", "phys_d2Phi_dt2", "phys_residual",
    "epistemic_conf", "safety_margin",
]
EDGE_CHANNEL_NAMES = [
    "depends", "acts_on", "inhibits", "amplifies",
    "geom_dist_r", "geom_inv_r2", "flux_dPhi", "conductance_k",
]


# =============================================================================
# True Specialist Graph Adapter (~85K params, 2-layer Edge-Biased Transformer)
# =============================================================================
class EdgeBiasedBlock(nn.Module):
    def __init__(self, d_model=64, n_heads=4):
        super().__init__()
        self.nh = n_heads
        self.dh = d_model // n_heads
        self.q = nn.Linear(d_model, d_model)
        self.k = nn.Linear(d_model, d_model)
        self.v = nn.Linear(d_model, d_model)
        self.o = nn.Linear(d_model, d_model)
        self.eb = nn.Linear(EDGE_DIM, n_heads)
        self.n1 = nn.LayerNorm(d_model)
        self.ffn = nn.Sequential(nn.Linear(d_model, d_model * 2), nn.GELU(), nn.Linear(d_model * 2, d_model))
        self.n2 = nn.LayerNorm(d_model)

    def forward(self, x, ef, pm):
        B, M, D = x.shape
        q = self.q(x).view(B, M, self.nh, self.dh).transpose(1, 2)
        k = self.k(x).view(B, M, self.nh, self.dh).transpose(1, 2)
        v = self.v(x).view(B, M, self.nh, self.dh).transpose(1, 2)
        att = (q @ k.transpose(-2, -1)) / math.sqrt(self.dh)
        att = att + self.eb(ef).permute(0, 3, 1, 2)
        att = att.masked_fill(~pm[:, None, None, :], -1e9)
        w = F.softmax(att, dim=-1)
        out = (w @ v).transpose(1, 2).contiguous().view(B, M, D)
        x = self.n1(x + self.o(out))
        return self.n2(x + self.ffn(x))


class SpecialistGraphAdapter(nn.Module):
    """Compact domain-specialist Graph Transformer (20-dim node / 8-dim edge, ~85K params)."""
    def __init__(self, d_model=64, n_heads=4, n_layers=2):
        super().__init__()
        self.node_in = nn.Sequential(nn.Linear(NODE_DIM, d_model), nn.GELU(), nn.Linear(d_model, d_model))
        self.blocks = nn.ModuleList([EdgeBiasedBlock(d_model, n_heads) for _ in range(n_layers)])
        self.act_head = nn.Linear(d_model, 1)
        self.val_head = nn.Linear(d_model, 1)

    def forward(self, nf, ef, pm, am):
        # Auto-pad 14-dim / 4-dim inputs cleanly
        if nf.shape[-1] < NODE_DIM:
            nf20 = torch.zeros((*nf.shape[:-1], NODE_DIM), dtype=nf.dtype, device=nf.device)
            nf20[..., :nf.shape[-1]] = nf
            nf = nf20
        if ef.shape[-1] < EDGE_DIM:
            ef8 = torch.zeros((*ef.shape[:-1], EDGE_DIM), dtype=ef.dtype, device=ef.device)
            ef8[..., :ef.shape[-1]] = ef
            ef = ef8
        x = self.node_in(nf)
        for blk in self.blocks:
            x = blk(x, ef, pm)
        sc = self.act_head(x).squeeze(-1).masked_fill(~am, -1e9)
        val = self.val_head(x.mean(dim=1))
        return sc, val


def load_sentinel_v010():
    base = v10.UniversalGraphTransformerV10().to(DEVICE)
    base.load_state_dict(
        torch.load(REPO / "notebooks/universal-graph-transformer-v11/universal_gt_v11.pt", map_location=DEVICE, weights_only=True)
    )
    base.eval()
    return ev9.V9AutoPadWrapper(base)


def collect_specialist_dataset(env_cls, n_seeds=80, seed_offset=1000):
    rows = []
    for s in range(seed_offset, seed_offset + n_seeds):
        env = env_cls(s)
        done = False
        while not done:
            (nf14, ef4, pm, am), legal = env.to_graph()
            M = nf14.shape[0]
            n_ent = M - len(legal)
            nf20 = np.zeros((M, NODE_DIM), dtype=np.float32)
            nf20[:, :14] = nf14
            ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
            ef8[:, :, :4] = ef4
            # 1-step rollout + value teacher on the specialist's own domain
            q_vals = np.full(M, -1e9, dtype=np.float32)
            best_a = 0
            best_sc = -1e18
            for idx in range(len(legal)):
                sim = env.clone() if hasattr(env, "clone") else None
                if sim is None:
                    import copy
                    sim = copy.deepcopy(env)
                d_sim = sim.step(idx)
                # 2-step greedy continuation for stronger specialist supervision
                steps_left = 2
                while not d_sim and steps_left > 0:
                    ga = sim.greedy_action() if hasattr(sim, "greedy_action") else 0
                    d_sim = sim.step(ga)
                    steps_left -= 1
                sc = float(sim.score())
                q_vals[n_ent + idx] = sc
                if sc > best_sc:
                    best_sc = sc
                    best_a = idx
            rows.append((nf20, ef8, pm, am, n_ent + best_a, q_vals))
            done = env.step(best_a)
    return rows


def collate_spec(batch):
    max_m = max(r[0].shape[0] for r in batch)
    B = len(batch)
    nf = torch.zeros((B, max_m, NODE_DIM), dtype=torch.float32, device=DEVICE)
    ef = torch.zeros((B, max_m, max_m, EDGE_DIM), dtype=torch.float32, device=DEVICE)
    pm = torch.zeros((B, max_m), dtype=torch.bool, device=DEVICE)
    am = torch.zeros((B, max_m), dtype=torch.bool, device=DEVICE)
    yt = torch.zeros((B,), dtype=torch.long, device=DEVICE)
    qt = torch.full((B, max_m), -1e9, dtype=torch.float32, device=DEVICE)
    for i, (n, e, p, a, y, q) in enumerate(batch):
        m = n.shape[0]
        nf[i, :m] = torch.from_numpy(n)
        ef[i, :m, :m] = torch.from_numpy(e)
        pm[i, :m] = torch.from_numpy(p)
        am[i, :m] = torch.from_numpy(a)
        yt[i] = y
        # Normalize valid Q values per sample
        valid = q[a]
        if len(valid) > 1 and np.std(valid) > 1e-6:
            qn = (valid - np.mean(valid)) / (np.std(valid) + 1e-6)
        else:
            qn = np.zeros_like(valid)
        qt[i, :m][torch.from_numpy(a).to(DEVICE)] = torch.from_numpy(qn.astype(np.float32)).to(DEVICE)
    return nf, ef, pm, am, yt, qt


def train_specialist(name, env_cls, epochs=22):
    rows = collect_specialist_dataset(env_cls, n_seeds=65, seed_offset=1000)
    mdl = SpecialistGraphAdapter().to(DEVICE)
    opt = torch.optim.AdamW(mdl.parameters(), lr=2.5e-3, weight_decay=1e-4)
    rng = np.random.default_rng(42 + len(name))
    for ep in range(epochs):
        mdl.train()
        idx = rng.permutation(len(rows))
        for st in range(0, len(idx), 64):
            nf, ef, pm, am, yt, qt = collate_spec([rows[k] for k in idx[st:st + 64]])
            # 25% imm dropout so the specialist genuinely uses its graph layers too
            if np.random.random() < 0.25:
                nf = nf.clone()
                nf[:, :, 12] = 0.0
            sc, _ = mdl(nf, ef, pm, am)
            p_tgt = F.softmax(qt * 2.0, dim=-1)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss = 0.65 * F.cross_entropy(sc, yt) - 0.35 * (p_tgt * log_p).sum(dim=-1).mean()
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(mdl.parameters(), 1.0)
            opt.step()
    mdl.eval()
    torch.save(mdl.state_dict(), OUT / f"specialist_{name}_v0_1_0.pt")
    return mdl


@torch.no_grad()
def eval_on_domain(mdl, env_cls, seeds):
    scores = []
    for s in seeds:
        env = env_cls(s)
        done = False
        while not done:
            (nf14, ef4, pm, am), legal = env.to_graph()
            M = nf14.shape[0]
            n_ent = M - len(legal)
            nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
            ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
            sc, _ = mdl(
                torch.from_numpy(nf20[None]).to(DEVICE),
                torch.from_numpy(ef8[None]).to(DEVICE),
                torch.from_numpy(pm[None]).to(DEVICE),
                torch.from_numpy(am[None]).to(DEVICE),
            )
            done = env.step(int(sc[0].argmax().item()) - n_ent)
        scores.append(env.score())
    return round(float(np.mean(scores)), 3)


def eval_greedy_domain(env_cls, seeds):
    scores = []
    for s in seeds:
        env = env_cls(s)
        done = False
        while not done:
            a = env.greedy_action() if hasattr(env, "greedy_action") else 0
            done = env.step(a)
        scores.append(env.score())
    return round(float(np.mean(scores)), 3)


@torch.no_grad()
def eval_on_physics(mdl, n_eps=15):
    out = {}
    for cls in pw.ALL_PHYSICS_ENVS:
        vals = []
        for s in range(7000, 7000 + n_eps):
            env = cls(s)
            done = False
            while not done:
                nf, ef, pm, am = env.to_graph_v9()
                nf_c = nf.copy(); nf_c[:, 12] = 0.0
                n_act = int(am.sum()); n_ent = int(nf_c.shape[0] - n_act)
                sc, _ = mdl(
                    torch.from_numpy(nf_c[None]).to(DEVICE),
                    torch.from_numpy(ef[None]).to(DEVICE),
                    torch.from_numpy(pm[None]).to(DEVICE),
                    torch.from_numpy(am[None]).to(DEVICE),
                )
                done = env.step(int(sc[0].argmax().item()) - n_ent)
            vals.append(env.score())
        out[cls.name] = round(float(np.mean(vals)), 3)
    return out


@torch.no_grad()
def eval_on_official_or_and_millennium(name, mdl):
    res = fex.eval_model(name, mdl)
    return {
        "solomon_25_raw_gap_pct": res["solomon_raw_gap"],
        "solomon_25_ls_gap_pct": res["solomon_ls_gap"],
        "taillard_15x15_raw_gap_pct": res["taillard_raw_gap"],
        "taillard_15x15_ls_gap_pct": res["taillard_ls_gap"],
        "millennium": res["millennium"],
    }


def compute_channel_saliency(mdl, env_cls, seeds):
    """Gradient x Input attribution over the 20 node channels and 8 edge channels."""
    node_imp = np.zeros(NODE_DIM, dtype=np.float64)
    edge_imp = np.zeros(EDGE_DIM, dtype=np.float64)
    count = 0
    for s in seeds[:10]:
        env = env_cls(s)
        done = False
        steps = 0
        while not done and steps < 6:
            if hasattr(env, "to_graph_v9"):
                nf, ef, pm, am = env.to_graph_v9()
                n_act = int(am.sum()); n_ent = int(nf.shape[0] - n_act)
            else:
                (nf14, ef4, pm, am), legal = env.to_graph()
                M = nf14.shape[0]; n_ent = M - len(legal)
                nf = np.zeros((M, NODE_DIM), dtype=np.float32); nf[:, :14] = nf14
                ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef[:, :, :4] = ef4
            nf_t = torch.from_numpy(nf[None]).to(DEVICE).requires_grad_(True)
            ef_t = torch.from_numpy(ef[None]).to(DEVICE).requires_grad_(True)
            pm_t = torch.from_numpy(pm[None]).to(DEVICE)
            am_t = torch.from_numpy(am[None]).to(DEVICE)
            sc, _ = mdl(nf_t, ef_t, pm_t, am_t)
            top = sc[0].max()
            mdl.zero_grad()
            top.backward()
            node_imp += (nf_t.grad.abs() * nf_t.abs()).detach().cpu().numpy().mean(axis=(0, 1))
            edge_imp += (ef_t.grad.abs() * ef_t.abs()).detach().cpu().numpy().mean(axis=(0, 1, 2))
            count += 1
            done = env.step(int(sc[0].argmax().item()) - n_ent)
            steps += 1
    node_imp /= max(1, count)
    edge_imp /= max(1, count)
    top_nodes = sorted(
        [(NODE_CHANNEL_NAMES[i], round(float(node_imp[i]), 4)) for i in range(NODE_DIM)],
        key=lambda x: -x[1],
    )[:6]
    top_edges = sorted(
        [(EDGE_CHANNEL_NAMES[i], round(float(edge_imp[i]), 4)) for i in range(EDGE_DIM)],
        key=lambda x: -x[1],
    )[:4]
    return {"top_node_channels": top_nodes, "top_edge_channels": top_edges}


def main():
    t0 = time.time()
    test_seeds = list(range(9000, 9030))  # 30 unseen test seeds per adapter benchmark

    print("=== PHASE 1: TRAINING 5 PURE SPECIALIST ADAPTERS (v0.1.0, HOME DOMAIN ONLY) ===", flush=True)
    specialists = {}
    for name, cls in SPECIALIST_ENVS.items():
        ckpt = OUT / f"specialist_{name}_v0_1_0.pt"
        if ckpt.exists():
            m = SpecialistGraphAdapter().to(DEVICE)
            m.load_state_dict(torch.load(ckpt, map_location=DEVICE, weights_only=True))
            m.eval()
            specialists[name] = m
            print(f"  Loaded cached {name:10s} specialist", flush=True)
        else:
            ts = time.time()
            specialists[name] = train_specialist(name, cls, epochs=22)
            print(f"  Trained {name:10s} specialist in {time.time()-ts:.1f}s", flush=True)

    sentinel = load_sentinel_v010()

    print("\n=== STEP A: SENTINEL GRID v0.1.0 + ALL 5 SPECIALISTS ON ALL 5 ADAPTER BENCHMARKS ===", flush=True)
    domain_matrix = {"greedy": {}, "sentinel_v0_1_0": {}}
    for dname, dcls in SPECIALIST_ENVS.items():
        domain_matrix["greedy"][dname] = eval_greedy_domain(dcls, test_seeds)
        domain_matrix["sentinel_v0_1_0"][dname] = eval_on_domain(sentinel, dcls, test_seeds)
    for sname, smdl in specialists.items():
        domain_matrix[f"specialist_{sname}"] = {
            dname: eval_on_domain(smdl, dcls, test_seeds) for dname, dcls in SPECIALIST_ENVS.items()
        }
        print(f"  specialist_{sname:10s} -> {domain_matrix[f'specialist_{sname}']}", flush=True)
    print(f"  sentinel_v0_1_0      -> {domain_matrix['sentinel_v0_1_0']}", flush=True)
    print(f"  greedy               -> {domain_matrix['greedy']}", flush=True)

    print("\n=== STEP B: EACH SPECIALIST INDIVIDUALLY -> ALL SENTINEL GRID GENERALIST BENCHMARKS ===", flush=True)
    generalist_matrix = {}
    for model_name, mdl in [("sentinel_v0_1_0", sentinel)] + [(f"specialist_{k}", v) for k, v in specialists.items()]:
        phys = eval_on_physics(mdl, n_eps=15)
        or_mil = eval_on_official_or_and_millennium(model_name, mdl)
        generalist_matrix[model_name] = {"physics_5_noimm": phys, **or_mil}
        p_vals = list(phys.values())
        print(
            f"  {model_name:20s} | Sol={or_mil['solomon_25_raw_gap_pct']:6.2f}% | "
            f"Tai={or_mil['taillard_15x15_raw_gap_pct']:6.2f}% | "
            f"3SAT={or_mil['millennium']['3sat']['raw']:5.2f} | "
            f"Grav={p_vals[0]:7.2f} | "
            f"Tele={p_vals[-1]:7.2f}",
            flush=True,
        )

    print("\n=== STEP C: SHARED-ATTRIBUTE & CHANNEL SALIENCY ATTRIBUTION ===", flush=True)
    saliency = {
        "sentinel_on_physics_gravity": compute_channel_saliency(sentinel, pw.ALL_PHYSICS_ENVS[0], test_seeds),
        "sentinel_on_physics_kirchhoff": compute_channel_saliency(sentinel, pw.ALL_PHYSICS_ENVS[1], test_seeds),
    }
    for sname, smdl in specialists.items():
        saliency[f"specialist_{sname}_home"] = compute_channel_saliency(smdl, SPECIALIST_ENVS[sname], test_seeds)
        saliency[f"sentinel_on_{sname}"] = compute_channel_saliency(sentinel, SPECIALIST_ENVS[sname], test_seeds)

    report = {
        "phase": "Phase 1 BEFORE Cross-Diagnostic Matrix (Sentinel Grid v0.1.0 vs 5 Specialists v0.1.0)",
        "elapsed_sec": round(time.time() - t0, 1),
        "domain_matrix": domain_matrix,
        "generalist_matrix": generalist_matrix,
        "channel_saliency": saliency,
    }
    out_file = OUT / "phase1_cross_diagnostic_before.json"
    out_file.write_text(json.dumps(report, indent=2))
    print(f"\nDONE in {report['elapsed_sec']}s -> {out_file}", flush=True)


if __name__ == "__main__":
    main()
