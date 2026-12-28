#!/usr/bin/env python3
"""
Full Zero-Shot Benchmark Sweep for Frozen UGT v9 (20-dim / 8-dim Geometric & Physics-Informed, 2.0 MB INT8):
  1. Official Solomon 25 VRPTW (Raw & +LS)
  2. Official Taillard 15x15 JSSP (Raw & +LS)
  3. 5 Millennium Prize Computational Proxies (Raw & +LS)
  4. 10-Benchmark External Graph-Proxy + NoImm Pure-Graph Ablation Audit (50 eps/benchmark)
"""
import json, sys, time
from pathlib import Path
import torch
import torch.nn as nn

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "physics-geometry-telemetry-v9"

sys.path.insert(0, str(OUT))
import run_ugt_v9_physics_t4 as v9  # noqa: E402

sys.path.insert(0, str(REPO / "notebooks" / "ugt-v8-1-full-benchmark-sweep"))
import run_v8_v8_1_fusion_experiment as fex  # noqa: E402

sys.path.insert(0, str(REPO / "notebooks" / "external-10-benchmarks"))
import run_strong_comparator_ablation_audit as ext10  # noqa: E402


class V9AutoPadWrapper(nn.Module):
    """Auto-pads legacy 14-dim node / 4-dim edge tensors to UGT v9's 20-dim / 8-dim schema."""
    def __init__(self, mdl):
        super().__init__()
        self.mdl = mdl

    @torch.no_grad()
    def forward(self, nf, ef, pm, am):
        if nf.shape[-1] < 20:
            B, M, D = nf.shape
            nf20 = torch.zeros((B, M, 20), dtype=nf.dtype, device=nf.device)
            nf20[:, :, :D] = nf
            nf = nf20
        if ef.shape[-1] < 8:
            B, M, _, E = ef.shape
            ef8 = torch.zeros((B, M, M, 8), dtype=ef.dtype, device=ef.device)
            ef8[:, :, :, :E] = ef
            ef = ef8
        return self.mdl(nf, ef, pm, am)


def main():
    t0 = time.time()
    base = v9.UniversalGraphTransformerV9().to(v9.DEVICE)
    base.load_state_dict(torch.load(OUT / "universal_gt_v9.pt", map_location=v9.DEVICE, weights_only=True))
    base.eval()
    mdl = V9AutoPadWrapper(base)

    print("=== FULL ZERO-SHOT BENCHMARK SWEEP: UGT v9 (GEOMETRIC & PHYSICS-INFORMED, 2.0 MB INT8) ===", flush=True)
    core = fex.eval_model("UGT-v9-Physics", mdl)

    out_ext = {}
    for cls in ext10.ext.BENCHMARKS:
        out_ext[cls.name] = ext10.eval_audit(mdl, cls, n_eps=50)
    k1, k2 = "ugt_full_ge_strong", "ugt_no_imm_ge_weak_greedy"
    ext_summary = {
        "ugt_full_beats_or_ties_strong": f"{sum(v[k1] for v in out_ext.values())}/10",
        "ugt_no_imm_beats_weak_greedy": f"{sum(v[k2] for v in out_ext.values())}/10",
        "taillard_no_imm": out_ext["2_taillard_jssp"]["ugt_no_imm_ablation"],
        "taillard_strong_mwkr": out_ext["2_taillard_jssp"]["strong_comparator"],
        "benchmarks": out_ext,
    }
    print(
        f"  [External-10 Ablation] Full>=Strong={ext_summary['ugt_full_beats_or_ties_strong']} | "
        f"NoImm>=WeakGreedy={ext_summary['ugt_no_imm_beats_weak_greedy']} | "
        f"Taillard NoImm={ext_summary['taillard_no_imm']} vs Strong MWKR={ext_summary['taillard_strong_mwkr']}",
        flush=True,
    )

    report = {
        "model": "universal_gt_v9.pt (20-dim/8-dim geometric & physics-informed, 2,003 KB INT8, zero external benchmark training)",
        "elapsed_sec": round(time.time() - t0, 1),
        "official_or_and_millennium": core,
        "external_10_ablation": ext_summary,
    }
    (OUT / "v9_all_benchmarks_results.json").write_text(json.dumps(report, indent=2))
    print(f"DONE in {report['elapsed_sec']}s -> {OUT / 'v9_all_benchmarks_results.json'}", flush=True)


if __name__ == "__main__":
    main()
