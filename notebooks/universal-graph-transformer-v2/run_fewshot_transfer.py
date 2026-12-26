#!/usr/bin/env python3
"""
Experiment 2 — Few-Shot Adaptation Benchmark (K = 2, 5, 10 Episodes)
Compares:
  - Pretrained Procedural Backbone (`procedural_universal_gt_v1.pt`, sha256:ffd945330962, 0% target exposure)
  - Identical Architecture Trained From Scratch (random init)
when adapted on ONLY K = 2, 5, or 10 dev episodes of a brand-new unseen world:
  - Target A: Forge World (128 unseen graphs, seeds 20001..20128)
  - Target B: Civic Grid Scaled-32 (64 unseen 30-day campaigns, seeds 71001..71064, 1.5x surcharge)
"""
import json, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

V1_DIR = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/universal-graph-transformer-v1")
OUT = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/universal-graph-transformer-v2")
OUT.mkdir(parents=True, exist_ok=True)

# Load procedural invariant library cleanly
src = (V1_DIR / "run_procedural_pretrain.py").read_text()
lib_src = src.split("# =============================================================================\n# PRETRAIN ON 120 PROCEDURAL WORLDS")[0]
ns = {}
exec(compile(lib_src, "proc_lib.py", "exec"), ns)

DEVICE = ns["DEVICE"]
INV_NODE_DIM, INV_EDGE_DIM = ns["INV_NODE_DIM"], ns["INV_EDGE_DIM"]
InvariantUniversalGT = ns["InvariantUniversalGT"]
ForgeWorld = ns["ForgeWorld"]
forge_to_invariant = ns["forge_to_invariant"]
civic_build_scenario = ns["civic_build_scenario"]
CivicEnv = ns["CivicEnv"]
civic_to_invariant = ns["civic_to_invariant"]
v2_teacher_sel = ns["ns"]["v2_teacher_sel"]

ckpt_proc = torch.load(V1_DIR / "procedural_universal_gt_v1.pt", map_location=DEVICE, weights_only=True)

def collate(items):
    max_m = max(it[0].shape[0] for it in items); B = len(items)
    nf = torch.zeros((B, max_m, INV_NODE_DIM)); ef = torch.zeros((B, max_m, max_m, INV_EDGE_DIM))
    pm = torch.zeros((B, max_m), dtype=torch.bool); am = torch.zeros((B, max_m), dtype=torch.bool)
    tgt = torch.zeros(B, dtype=torch.long)
    for b, (n_i, e_i, a_i, y_i) in enumerate(items):
        m = n_i.shape[0]
        nf[b, :m] = torch.from_numpy(n_i); ef[b, :m, :m] = torch.from_numpy(e_i)
        pm[b, :m] = True; am[b, :m] = torch.from_numpy(a_i); tgt[b] = y_i
    return nf.to(DEVICE), ef.to(DEVICE), pm.to(DEVICE), am.to(DEVICE), tgt.to(DEVICE)

@torch.no_grad()
def pred(mdl, nf, ef, am, acts):
    t_nf = torch.from_numpy(nf).unsqueeze(0).to(DEVICE)
    t_ef = torch.from_numpy(ef).unsqueeze(0).to(DEVICE)
    t_pm = torch.ones((1, nf.shape[0]), dtype=torch.bool, device=DEVICE)
    t_am = torch.from_numpy(am).unsqueeze(0).to(DEVICE)
    best = int(torch.argmax(mdl(t_nf, t_ef, t_pm, t_am)[0]).item())
    return acts[np.flatnonzero(am).tolist().index(best)]

def adapt_and_eval(samples, pretrained, eval_fn, steps=45, lr=1e-3, seed=42):
    torch.manual_seed(seed)
    mdl = InvariantUniversalGT().to(DEVICE)
    if pretrained:
        mdl.load_state_dict(ckpt_proc["state_dict"])
    opt = torch.optim.AdamW(mdl.parameters(), lr=lr, weight_decay=2e-4)
    rng = np.random.default_rng(seed)
    mdl.train()
    for _ in range(steps):
        idxs = rng.integers(0, len(samples), size=min(32, len(samples)))
        nf, ef, pm, am, tgt = collate([samples[int(i)] for i in idxs])
        loss = F.cross_entropy(mdl(nf, ef, pm, am), tgt)
        opt.zero_grad(); loss.backward()
        nn.utils.clip_grad_norm_(mdl.parameters(), 1.0)
        opt.step()
    mdl.eval()
    return eval_fn(mdl)

# Collect K-episode pools for Target A (Forge) and Target B (Civic-32)
def get_forge_k(K):
    out = []
    for s in range(10001, 10001 + K):
        fw = ForgeWorld(s)
        for _ in range(fw.horizon):
            nf, ef, am, acts = forge_to_invariant(fw)
            _, vals = fw.exact_action_values()
            ba = max(acts, key=lambda a: vals[a])
            out.append((nf, ef, am, int(np.flatnonzero(am)[acts.index(ba)])))
            fw.step(ba)
    return out

def eval_forge(mdl):
    vals = []
    for s in range(20001, 20129):
        fw = ForgeWorld(s)
        for _ in range(fw.horizon):
            nf, ef, am, acts = forge_to_invariant(fw)
            fw.step(pred(mdl, nf, ef, am, acts))
        vals.append(fw.net_return())
    return float(np.mean(vals))

def get_civic_k(K):
    out = []
    for j, s in enumerate(range(61001, 61001 + K)):
        env = CivicEnv(civic_build_scenario(s, shifted=(j % 2 == 1)))
        while not env.done:
            obs = env.observe()
            nf, ef, am, acts = civic_to_invariant(obs)
            ba = v2_teacher_sel(obs)
            if len(acts) > 1:
                out.append((nf, ef, am, int(np.flatnonzero(am)[acts.index(ba)])))
            env.step(ba)
    return out

def eval_civic(mdl):
    costs, his = [], []
    for j, s in enumerate(range(71001, 71033)):  # 32 blind campaigns for fast few-shot curve
        env = CivicEnv(civic_build_scenario(s, shifted=(j % 2 == 1)))
        while not env.done:
            obs = env.observe()
            nf, ef, am, acts = civic_to_invariant(obs)
            env.step(pred(mdl, nf, ef, am, acts))
        r = env.result(); costs.append(r["cost"]); his.append(r["ontime_high"])
    return float(np.mean(costs)), float(100.0 * np.mean(his))

print("=== Experiment 2: Few-Shot Transfer (Pretrained Procedural vs From-Scratch) ===", flush=True)
res = {"forge": [], "civic32": []}

for K in [2, 5, 10]:
    f_samp = get_forge_k(K)
    f_scr = adapt_and_eval(f_samp, False, eval_forge, steps=40, seed=100 + K)
    f_pre = adapt_and_eval(f_samp, True, eval_forge, steps=40, seed=100 + K)
    print(f"  [Forge K={K:2d} eps ({len(f_samp):2d} steps)] Scratch: {f_scr:.3f} | Pretrained: {f_pre:.3f} | Gain: {f_pre - f_scr:+.3f}", flush=True)
    res["forge"].append({"K": K, "samples": len(f_samp), "scratch": f_scr, "pretrained": f_pre, "gain": f_pre - f_scr})

for K in [2, 5, 10]:
    c_samp = get_civic_k(K)
    c_scr, hi_scr = adapt_and_eval(c_samp, False, eval_civic, steps=55, seed=200 + K)
    c_pre, hi_pre = adapt_and_eval(c_samp, True, eval_civic, steps=55, seed=200 + K)
    print(f"  [Civic K={K:2d} eps ({len(c_samp):3d} steps)] Scratch: {c_scr:.1f} ({hi_scr:.1f}% hi) | Pretrained: {c_pre:.1f} ({hi_pre:.1f}% hi) | Savings: {c_scr - c_pre:+.1f}", flush=True)
    res["civic32"].append({"K": K, "samples": len(c_samp), "scratch_cost": c_scr, "scratch_hi_pct": hi_scr,
                           "pretrained_cost": c_pre, "pretrained_hi_pct": hi_pre, "savings": c_scr - c_pre})

(OUT / "exp2_fewshot_transfer_results.json").write_text(json.dumps(res, indent=2))
print("Saved", OUT / "exp2_fewshot_transfer_results.json")
