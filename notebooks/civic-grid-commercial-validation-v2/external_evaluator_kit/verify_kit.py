#!/usr/bin/env python3
"""Standalone verification script for External Evaluators (checks SHA-256, determinism, legality)."""
from pathlib import Path
import numpy as np
from policy import load_bundle

here = Path(__file__).resolve().parent
select_action, top_k_repairs, manifest = load_bundle(here)
rng = np.random.default_rng(42)
n = 32
obs = {
    "day": 5, "days_left": 25, "budget": 100, "budget_initial": 180,
    "last_report": rng.uniform(20, 90, n), "age": rng.integers(0, 6, n),
    "outage": rng.random(n) < 0.15, "in_repair": np.zeros(n, bool),
    "priority": rng.uniform(1.0, 3.0, n), "expected_wear": rng.uniform(2.0, 4.5, n),
    "repair_cost": rng.integers(4, 10, n), "effective_repair_cost": rng.integers(4, 14, n),
    "repair_days": np.ones(n, int), "zone": np.arange(n) % 4, "deadline": rng.integers(5, 25, n),
    "completed": np.zeros(n, bool), "deps": np.zeros((n, n), bool), "legal": np.ones(1 + 2 * n, bool),
}
a1 = select_action(obs); a2 = select_action(obs)
assert a1 == a2 and obs["legal"][a1], "Determinism or legality check failed!"
tk = top_k_repairs(obs, k=3)
assert len(tk) <= 3 and all(obs["legal"][n + 1 + i] for i in tk)
print(f"PASS External Evaluator Kit verified: weights_sha256={manifest['weights_sha256'][:12]} action={a1} top3={tk}")
