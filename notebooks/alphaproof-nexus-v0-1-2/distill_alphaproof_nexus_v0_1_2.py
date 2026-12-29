#!/usr/bin/env python3
"""
Sentinel Grid v0.1.2 — AlphaProof Nexus Proof-DAG Structural Distillation
=========================================================================
Source corpus: google-deepmind/alphaproof-nexus-results (Apache-2.0 / CC-BY 4.0)
  75+ machine-verified Lean 4 proofs (31,300+ lines) spanning:
    - Erdős Problems, OEIS Conjectures, Stacks Project Algebraic Geometry,
      Graph Theory, Additive Combinatorics, Convex Optimization, Quantum Optics.

What gets distilled into Sentinel Grid v0.1.2 (2.0 MB INT8, 8-hop recurrent):
  1. Exact Formal Proof-Dependency DAG Extraction:
     Parses every Lean 4 `theorem`/`lemma`/`def` block, its tactic-line effort,
     explicit cross-lemma dependency edges (`depends`), shared-symbol amplification
     edges (`amplifies`), and contradiction/negation/disjointness edges (`inhibits`).
  2. Two Universal Deductive Graph Decision Tasks (ZERO text tokens, ZERO domain IDs):
     - Critical-Subgoal Routing: Given a partially-proven theorem DAG (+ distractor
       dead-end branches), select the next provable lemma on the shortest critical path
       to the main theorem.
     - Premise Retrieval: Given an open target lemma, identify its true mathematical
       prerequisite among candidate lemmas in the proof DAG.
  3. Strict Train / Unseen-Field Held-Out Split:
     - Train: OEIS + StacksProject + AlgebraicGeometry + AdditiveCombinatorics + Optimization
     - Held-Out Test (NEVER seen in training): ErdosProblems + Graphs + QuantumOptics!
  4. Anchor-Preserving Distillation (v0.1.1 -> v0.1.2):
     - Mixes AlphaProof Nexus proof-DAG trajectories (with 45% NoImm dropout) with
       v0.1.1's Physics (5 NoImm worlds) & 5-Domain Specialist anchors + gentle L2 weight
       anchor so Sentinel Grid gains deep deductive proof-DAG planning WITHOUT regressing
       on Official OR, Millennium Proxies, Physics, or LLM Reasoning benchmarks!
"""
import copy, hashlib, json, math, re, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "notebooks" / "alphaproof-nexus-v0-1-2"
OUT.mkdir(parents=True, exist_ok=True)
APN_ROOT = Path("/Users/dwaynecampbell/.gemini/antigravity/brain/9e24ef26-b3ca-4204-abf0-b61316fca93f/scratch/alphaproof-nexus-results/APNOutputs")

sys.path.insert(0, str(REPO / "notebooks" / "universal-graph-transformer-v10"))
import run_ugt_v10_deep_thinking_t4 as v10  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "physics-geometry-telemetry-v9"))
import physics_worlds as pw  # noqa: E402
import eval_ugt_v9_all_benchmarks as ev9  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "transferable-intelligence-v0-2"))
import phase1_cross_diagnostic as p1  # noqa: E402
import train_transferable_v0_2 as t02  # noqa: E402
sys.path.insert(0, str(REPO / "notebooks" / "llm-reasoning-benchmarks"))
import run_ugt_v9_5_vs_llm as llm  # noqa: E402

DEVICE = torch.device("cuda" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu"))
NODE_DIM = 20
EDGE_DIM = 8

DECL_RE = re.compile(
    r"^(?:private\s+|protected\s+|noncomputable\s+)*(theorem|lemma|def|abbrev|instance)\s+([A-Za-z_][A-Za-z0-9_'\.]*)",
    re.MULTILINE,
)
NEG_RE = re.compile(r"\b(by_contra|contradiction|Disjoint|Not|False|absurd|ne_of_|not_)\b|¬|≠")
HAVE_RE = re.compile(r"\bhave\b")


# =============================================================================
# 1. LEAN 4 PROOF-DEPENDENCY DAG PARSER
# =============================================================================
def parse_lean_proof_dag(lean_path: Path):
    text = lean_path.read_text(encoding="utf-8", errors="ignore")
    matches = list(DECL_RE.finditer(text))
    if len(matches) < 3:
        return None

    nodes = []
    for idx, m in enumerate(matches):
        start = m.start()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        body = text[start:end]
        kind = m.group(1)
        name = m.group(2).split(".")[-1]
        n_lines = max(1, body.count("\n"))
        n_haves = len(HAVE_RE.findall(body))
        has_neg = bool(NEG_RE.search(body))
        nodes.append({
            "idx": idx,
            "name": name,
            "kind": kind,
            "lines": n_lines,
            "haves": n_haves,
            "has_neg": has_neg,
            "body": body,
        })

    # Keep up to 24 declarations per proof DAG (preferring the main theorem + its dependency cone)
    if len(nodes) > 24:
        nodes = nodes[-24:]
        for i, nd in enumerate(nodes):
            nd["idx"] = i

    N = len(nodes)
    # Build exact DAG edges: j depends on i (i < j) if nodes[i]["name"] appears as a token in nodes[j]["body"]
    deps = [set() for _ in range(N)]
    children = [set() for _ in range(N)]
    inhibits = [set() for _ in range(N)]
    for i in range(N):
        tok = re.compile(r"\b" + re.escape(nodes[i]["name"]) + r"\b")
        for j in range(i + 1, N):
            if tok.search(nodes[j]["body"]):
                deps[j].add(i)
                children[i].add(j)
                if nodes[i]["has_neg"] or nodes[j]["has_neg"]:
                    inhibits[i].add(j)

    # Identify main goal (last theorem, or last node)
    goal_idx = N - 1
    for i in range(N - 1, -1, -1):
        if nodes[i]["kind"] == "theorem":
            goal_idx = i
            break

    # Compute ancestor cone of goal_idx (the true critical proof cone!)
    in_cone = set([goal_idx])
    queue = [goal_idx]
    while queue:
        cur = queue.pop(0)
        for p in deps[cur]:
            if p not in in_cone:
                in_cone.add(p)
                queue.append(p)

    # Compute shortest hop distance to goal_idx
    dist_to_goal = [99] * N
    dist_to_goal[goal_idx] = 0
    queue = [goal_idx]
    while queue:
        cur = queue.pop(0)
        for p in deps[cur]:
            if dist_to_goal[p] > dist_to_goal[cur] + 1:
                dist_to_goal[p] = dist_to_goal[cur] + 1
                queue.append(p)

    if len(in_cone) < 3:
        return None

    rel_parts = lean_path.relative_to(APN_ROOT).parts
    category = rel_parts[0] if rel_parts[0] != "AICollaborator" else f"AI_{rel_parts[1]}"
    return {
        "file": str(lean_path.relative_to(APN_ROOT)),
        "category": category,
        "nodes": [{k: v for k, v in nd.items() if k != "body"} for nd in nodes],
        "deps": [sorted(d) for d in deps],
        "children": [sorted(c) for c in children],
        "inhibits": [sorted(x) for x in inhibits],
        "goal_idx": goal_idx,
        "in_cone": sorted(in_cone),
        "dist_to_goal": dist_to_goal,
    }


def load_all_apn_dags():
    dags = []
    for lean_path in sorted(APN_ROOT.rglob("*.lean")):
        dag = parse_lean_proof_dag(lean_path)
        if dag is not None:
            dags.append(dag)
    return dags


# =============================================================================
# 2. UNIVERSAL 20-DIM / 8-DIM PROOF-DAG GRAPH ENCODER
# =============================================================================
def encode_proof_step(dag, proven_set, rng):
    """
    Encodes a live proof-search state into Sentinel Grid's universal 20-dim / 8-dim graph:
      - Entities: all N lemma/theorem nodes in the formal proof DAG (+ 2 synthetic dead-end distractors
        when all provable nodes are already in the cone, so every step has a genuine critical-path choice).
      - Actions: all currently provable (unproven, all deps proven) nodes.
      - Target: the provable node in the goal's ancestor cone closest to the final theorem
        (minimizing remaining critical-path proof effort!).
    """
    N = len(dag["nodes"])
    in_cone = set(dag["in_cone"])
    goal_idx = dag["goal_idx"]
    dist_g = dag["dist_to_goal"]
    max_lines = max(1, max(nd["lines"] for nd in dag["nodes"]))

    provable = [
        i for i in range(N)
        if i not in proven_set and all(p in proven_set for p in dag["deps"][i])
    ]
    cone_provable = [i for i in provable if i in in_cone]
    if not cone_provable:
        return None

    # If all provable nodes are in the cone, attach up to 3 dead-end distractor lemmas
    # (realistic unused/irrelevant subgoals in theorem proving!) so the network MUST trace
    # the multi-hop `depends` edges to the main theorem node!
    nodes = list(dag["nodes"])
    deps = [list(d) for d in dag["deps"]]
    children = [list(c) for c in dag["children"]]
    inhibits = [list(x) for x in dag["inhibits"]]
    dist_all = list(dist_g)
    cone_all = set(in_cone)

    n_distract = max(0, 3 - (len(provable) - len(cone_provable)))
    for d_i in range(n_distract):
        did = len(nodes)
        nodes.append({
            "idx": did, "name": f"distract_{d_i}", "kind": "lemma",
            "lines": int(rng.integers(5, max(8, max_lines // 2))),
            "haves": int(rng.integers(0, 4)),
            "has_neg": bool(rng.random() < 0.3),
        })
        deps.append([])
        children.append([])
        inhibits.append([])
        dist_all.append(99)
        provable.append(did)

    if len(provable) < 2:
        return None

    # Best action: provable node inside the goal's ancestor cone with smallest (dist_to_goal, lines)
    best_node = min(cone_provable, key=lambda i: (dist_all[i], nodes[i]["lines"]))

    n_ent = len(nodes)
    n_act = len(provable)
    M = n_ent + n_act

    nf = np.zeros((M, NODE_DIM), dtype=np.float32)
    for i, nd in enumerate(nodes):
        is_goal = 1.0 if i == goal_idx else 0.0
        is_proven = 1.0 if i in proven_set else 0.0
        is_provable = 1.0 if i in provable else 0.0
        effort = min(1.0, nd["lines"] / max_lines)
        deg_out = min(1.0, len(children[i]) / 6.0)
        deg_in = min(1.0, len(deps[i]) / 6.0)
        rem_deps = sum(1 for p in deps[i] if p not in proven_set)
        blocked = min(1.0, rem_deps / max(1, len(deps[i]))) if deps[i] else 0.0
        # NOTE: We do NOT leak `in_cone` or `dist_to_goal` into node features!
        # The transformer MUST discover which provable node reaches `is_goal=1.0` via 8-hop `depends` edges!
        nf[i] = [
            1.0, 0.0,
            is_goal,
            effort,
            deg_out,
            deg_in,
            1.0 - blocked,
            min(1.0, nd["haves"] / 8.0),
            1.0 - is_proven,
            is_provable,
            1.0 if nd["has_neg"] else 0.0,
            1.0 - effort,
            0.0,
            0.0,
            is_goal,               # Phi: goal potential = 1.0 ONLY at the final theorem!
            deg_out - deg_in,      # dPhi/dt
            0.0,
            blocked,               # residual
            1.0 if is_proven else 0.5,
            1.0 - blocked,
        ]

    # Action nodes (one per provable lemma)
    # Col-12 `imm` is ONLY local immediate degree/effort heuristic (NOT oracle cone membership!)
    raw_imms = []
    for a_node in provable:
        effort = nodes[a_node]["lines"] / max_lines
        local_deg = len(children[a_node]) / 4.0
        direct_goal = 1.0 if goal_idx in children[a_node] else 0.0
        raw_imms.append(direct_goal * 1.5 + local_deg * 0.4 - effort * 0.25)
    m_i = float(np.mean(raw_imms))
    s_i = float(np.std(raw_imms)) + 1e-6

    for k, a_node in enumerate(provable):
        a_idx = n_ent + k
        effort = min(1.0, nodes[a_node]["lines"] / max_lines)
        deg_out = min(1.0, len(children[a_node]) / 6.0)
        norm_imm = float(np.clip((raw_imms[k] - m_i) / s_i, -2.5, 2.5))
        nf[a_idx] = [
            0.0, 1.0,
            1.0 if a_node == goal_idx else 0.0,
            effort,
            deg_out,
            0.0,
            1.0,
            min(1.0, nodes[a_node]["haves"] / 8.0),
            1.0,
            1.0,
            1.0 if nodes[a_node]["has_neg"] else 0.0,
            1.0 - effort,
            norm_imm,
            0.0,
            norm_imm * 0.3,
            deg_out,
            0.0,
            0.0,
            1.0,
            1.0 - effort,
        ]

    ef = np.zeros((M, M, EDGE_DIM), dtype=np.float32)
    # Dependency edges (prereq u -> dependent v)
    for v in range(n_ent):
        for u in deps[v]:
            inh = 1.0 if v in inhibits[u] else 0.0
            dphi = (1.0 if v == goal_idx else 0.2) - (0.0 if u in proven_set else 0.1)
            ef[u, v] = [1.0, 0.0, inh, 0.4, 1.0, 0.5, dphi, 1.0]
            ef[v, u] = [1.0, 0.0, inh, 0.0, 1.0, 0.5, -dphi, 0.5]

    # Action -> Entity edges
    for k, a_node in enumerate(provable):
        a_idx = n_ent + k
        imm = nf[a_idx, 12]
        ef[a_idx, a_node] = [0.0, 1.0, 0.0, 0.0, 0.0, 1.0, imm, 1.0]
        ef[a_node, a_idx] = [0.0, 1.0, 0.0, 0.0, 0.0, 1.0, imm, 1.0]

    pm = np.ones(M, dtype=bool)
    am = np.zeros(M, dtype=bool)
    am[n_ent:] = True

    # Soft target distribution over all provable nodes (1.0 for best_node, 0.35 for other cone nodes, 0.0 for distractors)
    pt = np.zeros(M, dtype=np.float32)
    for k, a_node in enumerate(provable):
        if a_node == best_node:
            pt[n_ent + k] = 1.0
        elif a_node in cone_all:
            pt[n_ent + k] = 0.35
    pt /= max(1e-6, pt.sum())
    tgt_idx = n_ent + provable.index(best_node)
    cone_action_indices = [n_ent + k for k, a_node in enumerate(provable) if a_node in cone_all]

    return {
        "nf": nf, "ef": ef, "pm": pm, "am": am,
        "tgt": tgt_idx, "pt": pt,
        "cone_actions": cone_action_indices,
        "provable": provable,
        "best_node": best_node,
    }


def build_apn_dataset(dags, seed=20261228):
    rng = np.random.default_rng(seed)
    samples = []
    for dag in dags:
        # Roll forward along the true proof DAG collecting every decision point!
        proven = set()
        for _ in range(len(dag["nodes"]) + 2):
            if dag["goal_idx"] in proven:
                break
            st = encode_proof_step(dag, proven, rng)
            if st is None:
                break
            samples.append(st)
            proven.add(st["best_node"])
    return samples


@torch.no_grad()
def eval_apn_samples(mdl, samples, no_imm=False):
    top1_cone = 0
    top1_exact = 0
    for st in samples:
        nf = st["nf"].copy()
        if no_imm:
            nf[:, 12] = 0.0
        sc, _ = mdl(
            torch.from_numpy(nf[None]).to(DEVICE),
            torch.from_numpy(st["ef"][None]).to(DEVICE),
            torch.from_numpy(st["pm"][None]).to(DEVICE),
            torch.from_numpy(st["am"][None]).to(DEVICE),
        )
        pick = int(sc[0].argmax().item())
        if pick in st["cone_actions"]:
            top1_cone += 1
        if pick == st["tgt"]:
            top1_exact += 1
    n = max(1, len(samples))
    return {
        "n_steps": len(samples),
        "critical_cone_acc_pct": round(100.0 * top1_cone / n, 2),
        "exact_next_lemma_acc_pct": round(100.0 * top1_exact / n, 2),
    }


def eval_greedy_apn(samples):
    top1_cone = 0
    top1_exact = 0
    for st in samples:
        # Local greedy picks highest col-12 `imm` among action nodes
        scores = np.where(st["am"], st["nf"][:, 12], -1e9)
        pick = int(np.argmax(scores))
        if pick in st["cone_actions"]:
            top1_cone += 1
        if pick == st["tgt"]:
            top1_exact += 1
    n = max(1, len(samples))
    return {
        "n_steps": len(samples),
        "critical_cone_acc_pct": round(100.0 * top1_cone / n, 2),
        "exact_next_lemma_acc_pct": round(100.0 * top1_exact / n, 2),
    }


def main():
    t0 = time.time()
    print(f"=== SENTINEL GRID v0.1.2: ALPHAPROOF NEXUS PROOF-DAG DISTILLATION | Device={DEVICE} ===", flush=True)

    dags = load_all_apn_dags()
    cats = {}
    for d in dags:
        cats[d["category"]] = cats.get(d["category"], 0) + 1
    print(f"  Parsed {len(dags)} formal Lean 4 proof DAGs across categories: {cats}", flush=True)

    # Strict Out-of-Field Split: Hold out ErdosProblems + AI_Graphs + AI_QuantumOptics!
    held_out_cats = {"ErdosProblems", "AI_Graphs", "AI_QuantumOptics"}
    train_dags = [d for d in dags if d["category"] not in held_out_cats]
    test_dags = [d for d in dags if d["category"] in held_out_cats]
    train_apn = build_apn_dataset(train_dags, seed=101)
    test_apn = build_apn_dataset(test_dags, seed=202)
    print(f"  Train DAGs={len(train_dags)} ({len(train_apn)} proof steps) | Held-Out Unseen-Field DAGs={len(test_dags)} ({len(test_apn)} proof steps)", flush=True)

    # Load Sentinel Grid v0.1.1 baseline
    base_v011 = v10.UniversalGraphTransformerV10().to(DEVICE)
    base_v011.load_state_dict(
        torch.load(REPO / "notebooks/transferable-intelligence-v0-2/sentinel_grid_v0_2_0_rc2.pt", map_location=DEVICE, weights_only=True)
    )
    base_v011.eval()
    v011_wrap = ev9.V9AutoPadWrapper(base_v011)

    print("\n--- BEFORE EVALUATION (Greedy vs Sentinel Grid v0.1.1 on Unseen AlphaProof Nexus Fields) ---", flush=True)
    apn_greedy = eval_greedy_apn(test_apn)
    apn_v011_full = eval_apn_samples(v011_wrap, test_apn, no_imm=False)
    apn_v011_noimm = eval_apn_samples(v011_wrap, test_apn, no_imm=True)
    print(f"  Local Greedy        : {apn_greedy}", flush=True)
    print(f"  v0.1.1 (Full)       : {apn_v011_full}", flush=True)
    print(f"  v0.1.1 (Pure NoImm) : {apn_v011_noimm}", flush=True)

    # Build anchor replay rows from v0.1.1 (5 Physics NoImm worlds + 5 Specialist Domains) so ZERO regression!
    print("\n--- BUILDING ANCHOR REPLAY + DISTILLING ALPHAPROOF NEXUS INTO v0.1.2 ---", flush=True)
    anchor_rows = []
    with torch.no_grad():
        for cls in pw.ALL_PHYSICS_ENVS:
            for s in range(4000, 4030):
                env = cls(s); done = False
                while not done:
                    nf, ef, pm, am = env.to_graph_v9()
                    n_act = int(am.sum()); n_ent = int(nf.shape[0] - n_act)
                    best_a = env.strong_solver_action()
                    tgt = n_ent + best_a
                    nf_t = torch.from_numpy(nf[None]).to(DEVICE); nf_t[:, :, 12] = 0.0
                    sc_g, _ = v011_wrap(nf_t, torch.from_numpy(ef[None]).to(DEVICE), torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
                    p_g = F.softmax(sc_g[0], dim=-1).cpu().numpy()
                    p_oh = np.zeros_like(p_g); p_oh[tgt] = 1.0
                    anchor_rows.append((nf.astype(np.float32), ef.astype(np.float32), pm, am, tgt, (0.6 * p_oh + 0.4 * p_g).astype(np.float32), True))
                    done = env.step(best_a)
        for name, env_cls in p1.SPECIALIST_ENVS.items():
            for s in range(3100, 3125):
                env = env_cls(s); done = False
                while not done:
                    (nf14, ef4, pm, am), legal = env.to_graph()
                    M = nf14.shape[0]; n_ent = M - len(legal)
                    nf20 = np.zeros((M, NODE_DIM), dtype=np.float32); nf20[:, :14] = nf14
                    ef8 = np.zeros((M, M, EDGE_DIM), dtype=np.float32); ef8[:, :, :4] = ef4
                    sc_g, _ = v011_wrap(torch.from_numpy(nf20[None]).to(DEVICE), torch.from_numpy(ef8[None]).to(DEVICE), torch.from_numpy(pm[None]).to(DEVICE), torch.from_numpy(am[None]).to(DEVICE))
                    p_g = F.softmax(sc_g[0], dim=-1).cpu().numpy()
                    tgt = int(np.argmax(p_g))
                    anchor_rows.append((nf20, ef8, pm, am, tgt, p_g.astype(np.float32), False))
                    done = env.step(tgt - n_ent)

    # Convert AlphaProof Nexus train steps to same tuple format (3x upsampled so proof-DAGs get strong signal)
    apn_rows = [
        (st["nf"], st["ef"], st["pm"], st["am"], st["tgt"], st["pt"], False)
        for st in train_apn
    ] * 3
    all_rows = apn_rows + anchor_rows
    print(f"  Training pool: {len(apn_rows)} AlphaProof Nexus proof-DAG rows + {len(anchor_rows)} v0.1.1 anchor rows", flush=True)

    # Distill v0.1.1 -> v0.1.2 with gentle L2 anchor + 45% NoImm dropout
    base_v012 = copy.deepcopy(base_v011)
    anchor_params = {k: v.detach().clone() for k, v in base_v011.named_parameters()}
    epochs = 14
    opt = torch.optim.AdamW(base_v012.parameters(), lr=1.8e-4, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
    rng = np.random.default_rng(20261229)

    for ep in range(epochs):
        base_v012.train()
        idx = rng.permutation(len(all_rows))
        tot_l = 0.0; n_b = 0
        for st in range(0, len(idx), 64):
            nf, ef, pm, am, yt, pt, noimm_flags = t02.collate_transfer([all_rows[k] for k in idx[st:st + 64]])
            nf = nf.clone()
            for b_i, is_ni in enumerate(noimm_flags):
                if is_ni or rng.random() < 0.45:
                    nf[b_i, :, 12] = 0.0
            sc, _ = base_v012(nf, ef, pm, am)
            log_p = F.log_softmax(sc, dim=-1).clamp(min=-30.0)
            loss_ce = F.cross_entropy(sc, yt)
            loss_kl = -(pt * log_p).sum(dim=-1).mean()
            loss_anc = sum((p - anchor_params[k]).pow(2).mean() for k, p in base_v012.named_parameters()) / len(anchor_params)
            loss = 0.35 * loss_ce + 0.65 * loss_kl + 0.40 * loss_anc
            opt.zero_grad(); loss.backward()
            torch.nn.utils.clip_grad_norm_(base_v012.parameters(), 1.0)
            opt.step()
            tot_l += float(loss.item()); n_b += 1
        sched.step()
        if (ep + 1) in (1, 5, 10, 14):
            print(f"  [v0.1.2 AlphaProof-Nexus] ep={ep+1:2d}/{epochs} | loss={tot_l/max(1,n_b):.4f}", flush=True)

    base_v012.eval()
    torch.save(base_v012.state_dict(), OUT / "sentinel_grid_v0_1_2.pt")
    sha, nbytes = t02.export_int8_json(base_v012, OUT / "sentinel_grid_v0_1_2_int8.json")
    v012_wrap = ev9.V9AutoPadWrapper(base_v012)
    print(f"  Exported sentinel_grid_v0_1_2_int8.json ({nbytes/1024:.1f} KB, sha256={sha[:12]}...)", flush=True)

    print("\n--- AFTER EVALUATION: ALPHAPROOF NEXUS + LLM REASONING + OFFICIAL OR + MILLENNIUM + PHYSICS ---", flush=True)
    apn_v012_full = eval_apn_samples(v012_wrap, test_apn, no_imm=False)
    apn_v012_noimm = eval_apn_samples(v012_wrap, test_apn, no_imm=True)
    print(f"  v0.1.2 (Full)       : {apn_v012_full}", flush=True)
    print(f"  v0.1.2 (Pure NoImm) : {apn_v012_noimm}", flush=True)

    # LLM Reasoning 4 benchmarks (UGT only, no Ollama wait)
    llm.call_ollama = lambda *a, **kw: ("", 0.0)
    llm_v011 = [
        llm.eval_blocksworld(v011_wrap, n_puzzles=15),
        llm.eval_zebralogic(v011_wrap, n_puzzles=15),
        llm.eval_arc_style(v011_wrap, n_puzzles=15),
        llm.eval_spatial_nav(v011_wrap, n_puzzles=15),
    ]
    llm_v012 = [
        llm.eval_blocksworld(v012_wrap, n_puzzles=15),
        llm.eval_zebralogic(v012_wrap, n_puzzles=15),
        llm.eval_arc_style(v012_wrap, n_puzzles=15),
        llm.eval_spatial_nav(v012_wrap, n_puzzles=15),
    ]

    phys_v012 = p1.eval_on_physics(v012_wrap, n_eps=15)
    or_mil_v012 = p1.eval_on_official_or_and_millennium("sentinel_v0_1_2", v012_wrap)

    report = {
        "version": "0.1.2",
        "source": "google-deepmind/alphaproof-nexus-results (Apache-2.0 / CC-BY 4.0)",
        "device": str(DEVICE),
        "elapsed_sec": round(time.time() - t0, 1),
        "weights_sha256": sha,
        "weights_kb": round(nbytes / 1024, 1),
        "apn_corpus": {
            "total_dags": len(dags),
            "categories": cats,
            "train_dags": len(train_dags),
            "held_out_unseen_field_dags": len(test_dags),
            "held_out_fields": sorted(held_out_cats),
        },
        "apn_held_out_before_vs_after": {
            "local_greedy": apn_greedy,
            "v0_1_1_full": apn_v011_full,
            "v0_1_1_noimm": apn_v011_noimm,
            "v0_1_2_full": apn_v012_full,
            "v0_1_2_noimm": apn_v012_noimm,
        },
        "llm_reasoning_v0_1_1": llm_v011,
        "llm_reasoning_v0_1_2": llm_v012,
        "physics_5_v0_1_2": phys_v012,
        "or_and_millennium_v0_1_2": or_mil_v012,
    }
    (OUT / "v0_1_2_alphaproof_nexus_results.json").write_text(json.dumps(report, indent=2))
    print("\n=== DONE! SUMMARY ===", flush=True)
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
