#!/usr/bin/env python3
"""
Paired Base-Model vs. Fine-Tuned Forgetting Audit (Stratified Local Subset)
Runs the EXACT same MMLU (n=20), GSM8K (n=15), HumanEval (n=15) suite on the
un-tuned base models (qwen2.5-coder:7b and qwen3:4b-instruct-2507-q4_K_M)
and computes paired BEFORE -> AFTER deltas against sentinel-forge:7b-q4_K_M
and sentinel-archimedes:4b-q4_K_M.
"""
import json, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_llm_text_benchmarks as bench  # noqa: E402

OUT = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/external-10-benchmarks")
BASE_MODELS = ["qwen2.5-coder:7b", "qwen3:4b-instruct-2507-q4_K_M"]


def main():
    ft = json.loads((OUT / "llm_text_benchmark_results.json").read_text())
    base_res = {}
    for m in BASE_MODELS:
        print(f"Benchmarking BASE {m} on MMLU (n=20), GSM8K (n=15), HumanEval (n=15)...", flush=True)
        r = bench.eval_model(m)
        base_res[m] = r
        print(f"  BASE {m:30s} | MMLU={r['mmlu_pct']:5.1f}% ({r['mmlu_score']}) | GSM8K={r['gsm8k_pct']:5.1f}% ({r['gsm8k_score']}) | HumanEval={r['humaneval_pass1_pct']:5.1f}% ({r['humaneval_score']}) | {r['elapsed_sec']}s", flush=True)

    pairs = [
        ("forge", "qwen2.5-coder:7b", "sentinel-forge:7b-q4_K_M"),
        ("archimedes", "qwen3:4b-instruct-2507-q4_K_M", "sentinel-archimedes:4b-q4_K_M"),
    ]
    paired = {}
    for role, b_name, f_name in pairs:
        b, f = base_res[b_name], ft[f_name]
        paired[role] = {
            "base_model": b_name,
            "finetuned_model": f_name,
            "base": b,
            "finetuned": f,
            "delta_pct": {
                "mmlu": round(f["mmlu_pct"] - b["mmlu_pct"], 1),
                "gsm8k": round(f["gsm8k_pct"] - b["gsm8k_pct"], 1),
                "humaneval": round(f["humaneval_pass1_pct"] - b["humaneval_pass1_pct"], 1),
            },
        }
    (OUT / "llm_paired_forgetting_audit.json").write_text(json.dumps({
        "note": "Stratified local subset (MMLU n=20, GSM8K n=15, HumanEval n=15) — NOT full official leaderboards.",
        "paired": paired,
    }, indent=2))
    print("\nPAIRED FORGETTING SUMMARY:", json.dumps({k: v["delta_pct"] for k, v in paired.items()}, indent=2))


if __name__ == "__main__":
    main()
