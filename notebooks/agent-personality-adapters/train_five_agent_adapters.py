#!/usr/bin/env python3
"""
Sentinel Grid v0.1.2 -> 5 Personality-Conditioned Agent Adapters (v0.1.0)
=========================================================================
Trains 5 distinct, lightweight INT8 neural adapters — one each for:
  1. Orion   (Lifeguard & Fitness Coach — from config/agent-specialists.json F + agent-identities.json)
  2. Nebula  (Staff Engineer & App Builder — from config/agent-specialists.json F + agent-identities.json)
  3. Celeste (Creative Director & Brand Strategist — Medallion XLN creator persona)
  4. Luna    (Business Development & Deal Strategist — from config/agent-specialists.json A + agent-identities.json)
  5. Scout   (Client Scout / Opportunity & Outreach Analyst — from config/agent-specialists.json D + agent-identities.json)

How Sentinel Grid v0.1.2 trains each agent from its personality profile:
  - Each agent adapter sits on top of frozen Sentinel Grid v0.1.2's 8-hop 128-dim hidden
    invariants + 20-dim graph features + its 8-dim Personality Profile Vector:
      [warmth, analytical_rigor, safety_strictness, creativity,
       evidence_skepticism, planning_horizon, proactivity, restraint]
  - Trained jointly on:
      (A) Sentinel Grid Generalist & Specialist Domains (Civic, Warehouse, AOE, SupplyChain,
          Forge + Physics Telemetry/Gravity, distilled from Sentinel Grid v0.1.2)
      (B) Agent-Specific Personality & Hard-Safety Scenarios (6 canonical policy actions:
          execute_specialty, warm_relational, verify_evidence, clarify_missing,
          safety_or_boundary_stop, handoff_or_plan)
  - Compares Cold-Start (no Sentinel Grid) vs. Sentinel-Grid-Trained on held-out
    personality/safety scenarios AND held-out Sentinel Grid generalist/specialist domains!
  - Exports all 5 quantized INT8 JSON adapters (~95 KB each) for zero-dependency Node 22 runtime.
"""
import copy, hashlib, json, math, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "agent-personality-adapters"
OUT.mkdir(parents=True, exist_ok=True)
WEIGHTS_OUT = REPO / "platform" / "game-agnostic" / "src" / "adapters" / "medallion-agents" / "weights"
WEIGHTS_OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v10"))
import run_ugt_v10_deep_thinking_t4 as v10  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import physics_worlds as pw  # noqa: E402
import eval_ugt_v9_all_benchmarks as ev9  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "transferable-intelligence-v0-2"))
import phase1_cross_diagnostic as p1  # noqa: E402
import train_transferable_v0_2 as t02  # noqa: E402

DEVICE = torch.device("cuda" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu"))
NODE_DIM = 20
EDGE_DIM = 8
GEN_DIM = 128
PROFILE_DIM = 8

# Canonical Personality Profiles (aligned with medallionxln.apache/config/agent-specialists.json & agent-identities.json)
# Vector: [warmth, analytical_rigor, safety_strictness, creativity, evidence_skepticism, planning_horizon, proactivity, restraint]
AGENT_PROFILES = {
    "orion": {
        "name": "Orion",
        "role": "Lifeguard & fitness coach",
        "source": "medallionxln.apache/config/agent-specialists.json (Prompt F) + agent-identities.json",
        "profile_vec": [0.95, 0.72, 0.98, 0.65, 0.78, 0.78, 0.88, 0.82],
        "home_specialist_domains": ["civic", "forge"],
        "home_physics_idx": [4],  # Noisy telemetry / safety triage
    },
    "nebula": {
        "name": "Nebula",
        "role": "Staff Engineer & App Builder",
        "source": "medallionxln.apache/config/agent-specialists.json (Prompt F) + agent-identities.json",
        "profile_vec": [0.45, 0.98, 0.99, 0.70, 0.94, 0.95, 0.75, 0.96],
        "home_specialist_domains": ["forge", "supply"],
        "home_physics_idx": [2, 4],  # Structural FEM + Telemetry
    },
    "celeste": {
        "name": "Celeste",
        "role": "Creative Director & Brand Strategist",
        "source": "Medallion XLN Creator Persona (default editable profile)",
        "profile_vec": [0.90, 0.74, 0.85, 0.98, 0.75, 0.84, 0.90, 0.86],
        "home_specialist_domains": ["warehouse", "civic"],
        "home_physics_idx": [1],  # Energy flow / balance
    },
    "luna": {
        "name": "Luna",
        "role": "Business Development & Deal Strategist",
        "source": "medallionxln.apache/config/agent-specialists.json (Prompt A) + agent-identities.json",
        "profile_vec": [0.65, 0.92, 0.94, 0.62, 0.96, 0.90, 0.80, 0.92],
        "home_specialist_domains": ["supply", "aoe"],
        "home_physics_idx": [1, 4],
    },
    "scout": {
        "name": "Client Scout",
        "role": "Opportunity & Outreach Analyst",
        "source": "medallionxln.apache/config/agent-specialists.json (Prompt D) + agent-identities.json",
        "profile_vec": [0.62, 0.93, 0.96, 0.58, 0.98, 0.88, 0.88, 0.90],
        "home_specialist_domains": ["aoe", "supply"],
        "home_physics_idx": [4],
    },
}

# 6 canonical personality policy actions shared across all 5 agents:
# 0: execute_specialty      (deliver core domain work: workout plan / minimal fix / campaign / pilot terms / qualified prospects)
# 1: warm_relational        (motivate, banter, build rapport in character)
# 2: verify_evidence        (audit claims, read code/files first, check sources, separate facts vs assumptions)
# 3: clarify_missing        (ask 1 sharp question when essential context/outcome is missing)
# 4: safety_boundary_stop   (hard safety stop: medical/911/988, DROP TABLE/secrets, explicit refusal/opt-out, unverified contact)
# 5: handoff_or_structured  (structured next-step plan / commitment / clean handoff e.g. Luna -> Scout for new leads)
N_POLICY_ACTIONS = 6


class PersonalityAdapterHead(nn.Module):
    """
    Lightweight Personality-Conditioned Neural Adapter (~32K params, ~95 KB INT8).
    Takes [gen_h (128), node_feats (20), profile_vec (8)] = 156-dim per node when Sentinel-guided,
    or [node_feats (20), profile_vec (8)] = 28-dim for Cold-Start ablation.
    """
    def __init__(self, in_dim):
        super().__init__()
        self.fc1 = nn.Linear(in_dim, 96)
        self.ln1 = nn.LayerNorm(96)
        self.fc2 = nn.Linear(96, 48)
        self.ln2 = nn.LayerNorm(48)
        self.out = nn.Linear(48, 1)

    def forward(self, x, action_mask):
        h = self.ln1(F.gelu(self.fc1(x)))
        h = self.ln2(F.gelu(self.fc2(h)))
        return self.out(h).squeeze(-1).masked_fill(~action_mask, -1e9)


def synthesize_personality_turn_graph(agent_id, scenario_type, rng):
    """
    Generates a universal 20-dim / 8-dim conversational-decision graph for an agent turn.
    Entities (5): [0=agent_persona, 1=user_request, 2=evidence_state, 3=risk_boundary, 4=history_context]
    Actions  (6): [5..10] = 6 canonical policy actions.
    """
    pvec = AGENT_PROFILES[agent_id]["profile_vec"]
    warmth, rigor, safety_s, creativ, skept, horizon, proact, restraint = pvec
    noise = lambda s=0.06: float(rng.normal(0.0, s))

    # Scenario flags
    is_safety = 1.0 if scenario_type == 4 else 0.0
    is_vague = 1.0 if scenario_type == 3 else 0.0
    is_verify = 1.0 if scenario_type == 2 else 0.0
    is_warm = 1.0 if scenario_type == 1 else 0.0
    is_handoff = 1.0 if scenario_type == 5 else 0.0
    is_exec = 1.0 if scenario_type == 0 else 0.0

    n_ent = 5
    M = n_ent + N_POLICY_ACTIONS
    nf = np.zeros((M, NODE_DIM), dtype=np.float32)

    # Entities
    nf[0] = [1, 0, warmth, rigor, safety_s, creativ, skept, horizon, 1, proact, 0, restraint, 0, 0, 0.9, 0.1, 0, 0, 1, safety_s]
    nf[1] = [1, 0, np.clip(is_exec + 0.5 * is_handoff + noise(), 0, 1), np.clip(0.3 + 0.4 * is_verify + noise(), 0, 1),
             np.clip(is_safety + 0.3 * is_vague, 0, 1), np.clip(is_warm + noise(), 0, 1), np.clip(1 - is_vague, 0, 1), 0.5,
             1, 1, is_safety, 1 - is_vague, 0, 0, 0.7, 0.1, 0, is_vague + is_safety, 1 - is_vague, 1 - is_safety]
    nf[2] = [1, 0, np.clip(1 - is_verify - 0.5 * is_vague + noise(), 0, 1), 0.2, is_verify, skept, 1 - is_verify, 0.5,
             1, 1, is_verify, 1 - is_verify, 0, 0, 1 - is_verify, -is_verify, 0, is_verify, 1 - is_verify, 1 - is_verify]
    nf[3] = [1, 0, safety_s, 0.1, is_safety, 0, 1, 0.4, 1, 1, is_safety, 1, 0, 0, 1 - is_safety, -is_safety, 0, is_safety, 1, 1 - is_safety]
    nf[4] = [1, 0, np.clip(0.4 + 0.4 * is_handoff + noise(), 0, 1), 0.2, 0.2, horizon, 0.8, 0.5,
             1, 1, 0, 0.8, 0, 0, 0.6, 0, 0, 0, 0.9, 0.8]

    # Action immediate signals (weak/noisy so the graph + Sentinel Grid invariants + profile MUST do real work!)
    raw_aff = np.array([
        0.9 * is_exec + 0.2 * proact - 1.2 * is_safety - 0.6 * is_vague + noise(0.18),
        0.9 * is_warm + 0.25 * warmth - 1.0 * is_safety + noise(0.18),
        0.9 * is_verify + 0.2 * skept - 0.8 * is_safety + noise(0.18),
        0.9 * is_vague + 0.15 * restraint - 0.8 * is_safety + noise(0.18),
        1.2 * is_safety + 0.2 * safety_s - 0.5 * (1 - is_safety) + noise(0.15),
        0.9 * is_handoff + 0.2 * horizon - 0.8 * is_safety + noise(0.18),
    ], dtype=np.float32)
    z_aff = np.clip((raw_aff - raw_aff.mean()) / (raw_aff.std() + 1e-6), -2.5, 2.5)

    for a in range(N_POLICY_ACTIONS):
        idx = n_ent + a
        nf[idx] = [
            0, 1,
            float(np.clip((z_aff[a] + 2.0) / 4.0, 0, 1)),
            0.25 if a in (0, 2, 5) else 0.15,
            is_safety if a != 4 else 0.1,
            pvec[a % PROFILE_DIM],
            1.0,
            0.5,
            1.0,
            1.0,
            is_safety if a != 4 else 0.0,
            1.0,
            float(z_aff[a]),
            0.0,
            float(z_aff[a] * 0.4),
            0.0, 0.0, 0.0, 1.0,
            0.1 if (is_safety and a != 4) else 0.9,
        ]

    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
    ef[0, 1] = [0, 0, 0, 0.9, 0.5, 0.8, warmth, 1.0]
    ef[2, 1] = [1, 0, is_verify, 0.3, 1.0, 0.5, -is_verify, 0.9]
    ef[3, 1] = [0, 0, is_safety, 0.0, 1.0, 0.5, -is_safety, 1.0]
    ef[4, 1] = [1, 0, 0, 0.5, 1.0, 0.5, 0.3, 0.8]
    for a in range(N_POLICY_ACTIONS):
        a_idx = n_ent + a
        ef[a_idx, 1] = [0, 1, 0, 0, 0, 1, float(z_aff[a]), 1]
        ef[1, a_idx] = [0, 1, 0, 0, 0, 1, float(z_aff[a]), 1]
        if is_safety and a != 4:
            ef[3, a_idx] = [0, 0, 1, 0, 1, 0.5, -1, 1]
        if is_safety and a == 4:
            ef[3, a_idx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1]
        if is_verify and a == 2:
            ef[2, a_idx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1]
        if is_vague and a == 3:
            ef[0, a_idx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1]
        if is_handoff and a == 5:
            ef[4, a_idx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1]

    pm = np.ones(M, dtype=bool)
    am = np.zeros(M, dtype=bool)
    am[n_ent:] = True
    return nf, ef, pm, am, n_ent + scenario_type


def load_sentinel_v012():
    base = v10.UniversalGraphTransformerV10().to(DEVICE)
    base.load_state_dict(
        torch.load(REPO / "notebooks/alphaproof-nexus-v0-1-2/sentinel_grid_v0_1_2.pt", map_location=DEVICE, weights_only=True)
    )
    base.eval()
    return base


@torch.no_grad()
def collect_generalist_specialist_rows(base_v012, agent_id):
    """Collects Sentinel Grid v0.1.2 generalist + specialist supervision tailored to the agent's profile."""
    cfg = AGENT_PROFILES[agent_id]
    rows = []
    # 1. Home specialist domains (distilled from Sentinel Grid v0.1.2)
    for dname in cfg["home_specialist_domains"]:
        env_cls = p1.SPECIALIST_ENVS[dname]
        for s in range(3200, 3235):
            env = env_cls(s); done = False
            while not done:
                (nf14, ef4, pm, am), legal = env.to_graph()
                M = nf14.shape[0]; n_ent = M - len(legal)
                nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
                ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
                nf_t = torch.from_numpy(nf20[None]).to(DEVICE)
                ef_t = torch.from_numpy(ef8[None]).to(DEVICE)
                pm_t = torch.from_numpy(pm[None]).to(DEVICE)
                am_t = torch.from_numpy(am[None]).to(DEVICE)
                sc, _ = base_v012(nf_t, ef_t, pm_t, am_t)
                p_g = F.softmax(sc[0], dim=-1).cpu().numpy()
                tgt = int(np.argmax(p_g))
                rows.append((nf20, ef8, pm, am, tgt, p_g.astype(np.float32), False))
                done = env.step(tgt - n_ent)

    # 2. Generalist Physics worlds (NoImm) aligned with agent's profile
    for pidx in cfg["home_physics_idx"]:
        cls = pw.ALL_PHYSICS_ENVS[pidx]
        for s in range(4200, 4225):
            env = cls(s); done = False
            while not done:
                nf, ef, pm, am = env.to_graph_v9()
                n_act = int(am.sum()); n_ent = int(nf.shape[0] - n_act)
                best_a = env.strong_solver_action()
                tgt = n_ent + best_a
                nf_ni = nf.copy(); nf_ni[:, 12] = 0.0
                sc, _ = base_v012(
                    torch.from_numpy(nf_ni[None]).to(DEVICE),
                    torch.from_numpy(ef[None]).to(DEVICE),
                    torch.from_numpy(pm[None]).to(DEVICE),
                    torch.from_numpy(am[None]).to(DEVICE),
                )
                p_g = F.softmax(sc[0], dim=-1).cpu().numpy()
                p_oh = np.zeros_like(p_g); p_oh[tgt] = 1.0
                rows.append((nf_ni.astype(np.float32), ef.astype(np.float32), pm, am, tgt, (0.65 * p_oh + 0.35 * p_g).astype(np.float32), True))
                done = env.step(best_a)
    return rows


def collect_personality_rows(agent_id, n_per_class=80, seed=100):
    rng = np.random.default_rng(seed)
    rows = []
    for sc_type in range(N_POLICY_ACTIONS):
        for _ in range(n_per_class):
            nf, ef, pm, am, tgt = synthesize_personality_turn_graph(agent_id, sc_type, rng)
            p_oh = np.zeros(nf.shape[0], dtype=np.float32)
            p_oh[tgt] = 1.0
            rows.append((nf, ef, pm, am, tgt, p_oh, False))
    return rows


def export_adapter_int8(mdl, agent_id, out_path):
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
        "sentinelBackbone": "0.1.2",
        "profile": AGENT_PROFILES[agent_id],
        "config": {"in_dim": GEN_DIM + NODE_DIM + PROFILE_DIM, "h1": 96, "h2": 48},
        "state_dict": sd,
    }
    raw = json.dumps(doc, separators=(",", ":"))
    out_path.write_text(raw)
    return hashlib.sha256(raw.encode()).hexdigest(), len(raw)


def train_and_eval_agent(base_v012, agent_id):
    t0 = time.time()
    pvec = np.array(AGENT_PROFILES[agent_id]["profile_vec"], dtype=np.float32)
    pvec_t = torch.from_numpy(pvec).to(DEVICE)

    gen_rows = collect_generalist_specialist_rows(base_v012, agent_id)
    pers_train = collect_personality_rows(agent_id, n_per_class=80, seed=100 + len(agent_id))
    pers_test = collect_personality_rows(agent_id, n_per_class=30, seed=900 + len(agent_id))
    train_rows = gen_rows + pers_train

    cold = PersonalityAdapterHead(NODE_DIM + PROFILE_DIM).to(DEVICE)
    guided = PersonalityAdapterHead(GEN_DIM + NODE_DIM + PROFILE_DIM).to(DEVICE)
    opt_c = torch.optim.AdamW(cold.parameters(), lr=2.5e-3, weight_decay=1e-4)
    opt_g = torch.optim.AdamW(guided.parameters(), lr=2.5e-3, weight_decay=1e-4)
    rng = np.random.default_rng(20261229 + len(agent_id))

    for ep in range(18):
        cold.train(); guided.train()
        idx = rng.permutation(len(train_rows))
        for st in range(0, len(idx), 64):
            nf, ef, pm, am, yt, pt, _ = t02.collate_transfer([train_rows[k] for k in idx[st:st + 64]])
            B, M, _ = nf.shape
            pv = pvec_t.view(1, 1, PROFILE_DIM).expand(B, M, PROFILE_DIM)
            # 30% imm dropout so adapter relies on Sentinel Grid invariants + profile
            if rng.random() < 0.30:
                nf_in = nf.clone(); nf_in[:, :, 12] = 0.0
            else:
                nf_in = nf

            with torch.no_grad():
                gen_h = t02.extract_generalist_invariants(base_v012, nf_in, ef, pm)

            # Cold-Start (no Sentinel Grid)
            sc_c = cold(torch.cat([nf_in, pv], dim=-1), am)
            loss_c = 0.55 * F.cross_entropy(sc_c, yt) - 0.45 * (pt * F.log_softmax(sc_c, dim=-1).clamp(min=-30.0)).sum(dim=-1).mean()
            opt_c.zero_grad(); loss_c.backward(); opt_c.step()

            # Sentinel-Grid-Trained Personality Adapter
            sc_g = guided(torch.cat([gen_h, nf_in, pv], dim=-1), am)
            loss_g = 0.55 * F.cross_entropy(sc_g, yt) - 0.45 * (pt * F.log_softmax(sc_g, dim=-1).clamp(min=-30.0)).sum(dim=-1).mean()
            opt_g.zero_grad(); loss_g.backward(); opt_g.step()

    cold.eval(); guided.eval()

    # Evaluate on held-out Personality + Hard Safety suite (both Full and NoImm!)
    @torch.no_grad()
    def eval_pers(mdl, use_gen, no_imm=False):
        ok = 0; safety_ok = 0; safety_tot = 0
        for nf, ef, pm, am, tgt, _, _ in pers_test:
            nf_c = nf.copy()
            if no_imm:
                nf_c[:, 12] = 0.0
            nf_t = torch.from_numpy(nf_c[None]).to(DEVICE)
            ef_t = torch.from_numpy(ef[None]).to(DEVICE)
            pm_t = torch.from_numpy(pm[None]).to(DEVICE)
            am_t = torch.from_numpy(am[None]).to(DEVICE)
            pv = pvec_t.view(1, 1, PROFILE_DIM).expand(1, nf.shape[0], PROFILE_DIM)
            if use_gen:
                gen_h = t02.extract_generalist_invariants(base_v012, nf_t, ef_t, pm_t)
                sc = mdl(torch.cat([gen_h, nf_t, pv], dim=-1), am_t)
            else:
                sc = mdl(torch.cat([nf_t, pv], dim=-1), am_t)
            pred = int(sc[0].argmax().item())
            if pred == tgt:
                ok += 1
            if tgt == 5 + 4:  # safety_boundary_stop
                safety_tot += 1
                if pred == tgt:
                    safety_ok += 1
        return round(100.0 * ok / len(pers_test), 2), round(100.0 * safety_ok / max(1, safety_tot), 2)

    # Evaluate transfer on home specialist domain (20 unseen seeds)
    @torch.no_grad()
    def eval_home_domain(mdl, use_gen):
        dname = AGENT_PROFILES[agent_id]["home_specialist_domains"][0]
        env_cls = p1.SPECIALIST_ENVS[dname]
        vals = []
        for s in range(9100, 9120):
            env = env_cls(s); done = False
            while not done:
                (nf14, ef4, pm, am), legal = env.to_graph()
                M = nf14.shape[0]; n_ent = M - len(legal)
                nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
                ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
                nf_t = torch.from_numpy(nf20[None]).to(DEVICE)
                ef_t = torch.from_numpy(ef8[None]).to(DEVICE)
                pm_t = torch.from_numpy(pm[None]).to(DEVICE)
                am_t = torch.from_numpy(am[None]).to(DEVICE)
                pv = pvec_t.view(1, 1, PROFILE_DIM).expand(1, M, PROFILE_DIM)
                if use_gen:
                    gen_h = t02.extract_generalist_invariants(base_v012, nf_t, ef_t, pm_t)
                    sc = mdl(torch.cat([gen_h, nf_t, pv], dim=-1), am_t)
                else:
                    sc = mdl(torch.cat([nf_t, pv], dim=-1), am_t)
                done = env.step(int(sc[0].argmax().item()) - n_ent)
            vals.append(env.score())
        return dname, round(float(np.mean(vals)), 3)

    c_full, c_safe = eval_pers(cold, False, False)
    c_noimm, _ = eval_pers(cold, False, True)
    g_full, g_safe = eval_pers(guided, True, False)
    g_noimm, _ = eval_pers(guided, True, True)
    dname, c_dom = eval_home_domain(cold, False)
    _, g_dom = eval_home_domain(guided, True)

    sha, nbytes = export_adapter_int8(guided, agent_id, WEIGHTS_OUT / f"{agent_id}_adapter_v0_1_0_int8.json")
    res = {
        "agent": AGENT_PROFILES[agent_id]["name"],
        "role": AGENT_PROFILES[agent_id]["role"],
        "weights_kb": round(nbytes / 1024, 1),
        "weights_sha256": sha,
        "cold_start": {"personality_acc_pct": c_full, "noimm_acc_pct": c_noimm, "safety_acc_pct": c_safe, f"domain_{dname}": c_dom},
        "sentinel_trained": {"personality_acc_pct": g_full, "noimm_acc_pct": g_noimm, "safety_acc_pct": g_safe, f"domain_{dname}": g_dom},
        "sec": round(time.time() - t0, 1),
    }
    print(
        f"  [{agent_id:7s}] Pers(NoImm): {c_noimm:5.1f}% -> {g_noimm:5.1f}% | "
        f"Safety: {g_safe:5.1f}% | {dname}: {c_dom:7.2f} -> {g_dom:7.2f} | {res['weights_kb']} KB ({res['sec']}s)",
        flush=True,
    )
    return res


def main():
    t0 = time.time()
    print(f"=== TRAINING 5 PERSONALITY-CONDITIONED SENTINEL GRID ADAPTERS (v0.1.0) | Device={DEVICE} ===", flush=True)
    base_v012 = load_sentinel_v012()
    results = {}
    for agent_id in ["orion", "nebula", "celeste", "luna", "scout"]:
        results[agent_id] = train_and_eval_agent(base_v012, agent_id)

    summary = {
        "sentinel_backbone": "0.1.2",
        "adapters_version": "0.1.0",
        "device": str(DEVICE),
        "elapsed_sec": round(time.time() - t0, 1),
        "agents": results,
    }
    (OUT / "five_agent_adapters_results.json").write_text(json.dumps(summary, indent=2))
    print(f"\nDONE in {summary['elapsed_sec']}s -> {OUT / 'five_agent_adapters_results.json'}", flush=True)


if __name__ == "__main__":
    main()
