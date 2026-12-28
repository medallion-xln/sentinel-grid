#!/usr/bin/env python3
"""
Full Zero-Shot Benchmark Sweep for Frozen UGT v8.2 (Dual-Teacher Distilled, 2 MB INT8):
  1. Official Solomon 25 VRPTW (Raw & +LS)
  2. Official Taillard 15x15 JSSP (Raw & +LS)
  3. 5 Millennium Prize Computational Proxies (Raw & +LS)
  4. 10-Benchmark External Graph-Proxy + NoImm Pure-Graph Ablation Audit
"""
import importlib.util, json, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "universal-graph-transformer-v8-2"

sys.path.insert(0, str(REPO / "notebooks" / "ugt-v8-1-full-benchmark-sweep"))
import run_v8_v8_1_fusion_experiment as fex  # noqa: E402

# Also load 10-benchmark external strong comparator + NoImm ablation audit
sys.path.insert(0, str(REPO / "notebooks" / "external-10-benchmarks"))
import run_strong_comparator_ablation_audit as ext10  # noqa: E402


def run_ext10_ablation(mdl):
    envs = [
        ext10.e10.MultiDimKnapsackEnv, ext10.e10.TaillardJSSPEnv, ext10.e10.SolomonVRPTWEnv,
        ext10.e10.IPCPlanningEnv, ext10.e10.SNAPMWISEnv, ext10.e10.GNNMaxCutEnv,
        ext10.e10.TSPLIBOrienteeringEnv, ext10.e10.CLRSActivityEnv,
        ext10.e10.MiniGridKeyDoorEnv, ext10.e10.CrafterTechTreeEnv,
    ]
    out = {}
    full_ge_strong = 0
    noimm_ge_weak = 0
    for cls in envs:
        r = ext10.eval_one(mdl, cls, n_seeds=20)
        out[cls.name] = r
        if r["ugt_full_ge_strong"]:
            full_ge_strong += 1
        if r["ugt_no_imm_ge_weak_greedy"]:
            noimm_ge_weak += 1
    return {
        "ugt_full_beats_or_ties_strong": f"{full_ge_strong}/10",
        "ugt_no_imm_beats_weak_greedy": f"{noimm_ge_weak}/10",
        "taillard_no_imm": out["2_taillard_jssp"]["ugt_no_imm_ablation"],
        "taillard_strong_mwkr": out["2_taillard_jssp"]["strong_comparator"],
        "benchmarks": out,
    }


def main():
    t0 = time.time()
    m82, _ = fex.load_ckpt("notebooks/universal-graph-transformer-v8-2/universal_gt_v8_2.pt")
    print("=== FULL BENCHMARK SWEEP: UGT v8.2 (SINGLE 2 MB DISTILLED BRAIN, ZERO RETRAINING) ===", flush=True)
    core = fex.eval_model("UGT-v8.2-Distilled", m82)
    ext = run_ext10_ablation(m82)
    print(
        f"  [External-10 Ablation] Full>=Strong={ext['ugt_full_beats_or_ties_strong']} | "
        f"NoImm>=WeakGreedy={ext['ugt_no_imm_beats_weak_greedy']} | "
        f"Taillard NoImm={ext['taillard_no_imm']} vs Strong MWKR={ext['taillard_strong_mwkr']}",
        flush=True,
    )
    report = {
        "model": "universal_gt_v8_2.pt (2 MB INT8, dual-teacher distilled, zero external benchmark training)",
        "elapsed_sec": round(time.time() - t0, 1),
        "official_or_and_millennium": core,
        "external_10_ablation": ext,
    }
    (OUT / "v8_2_full_benchmark_results.json").write_text(json.dumps(report, indent=2))
    print(f"SAVED -> {OUT / 'v8_2_full_benchmark_results.json'}", flush=True)


if __name__ == "__main__":
    main()
