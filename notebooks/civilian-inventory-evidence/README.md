# Civilian Inventory Policy Research — Frozen V2 & Candidate V3

> **Status Classification:**
> - **V2 (`sg_civilian_v2_8head`, `sha256:a4c93c49a0ce`)**: Frozen baseline — `FAIL / NOT ESTABLISHED` on both `T1–T5` (`-0.031` vs `receding_3d`) and blind `B1–B6` (`-0.784` vs `receding_3d`, `-5.62%` worst case). Preserved untouched.
> - **V3 (`sg_civilian_v3_8head`, `sha256:7c31cd3ad4af`)**: **Internal simulation passed; independent certification pending.** Not production-certified.

## Summary of Blind Holdout Results (`B1–B6`, fresh seed `20261226`, 256 paired episodes/scenario)

| Policy | Comparator | Mean Savings | 95% Bootstrap CI | % Savings | Win / Loss % |
|---|---|---:|---|---:|---|
| Frozen V2 | `greedy_1d` | +9.385 | `[+9.012, +9.755]` | +9.55% | 86.6% / 12.9% |
| Frozen V2 | `receding_3d` | -0.784 | `[-1.024, -0.537]` | -0.89% | 44.5% / 51.5% |
| Frozen V2 | `exact_dp` | -1.775 | `[-1.999, -1.520]` | -2.04% | 32.4% / 58.1% |
| Candidate V3 | `greedy_1d` | +10.511 | `[+10.079, +10.895]` | +10.69% | 86.7% / 12.8% |
| Candidate V3 | `receding_3d` | **+0.342** | **`[+0.161, +0.522]`** | **+0.39%** | 51.7% / 42.1% |
| Candidate V3 | `exact_dp` | -0.649 | `[-0.819, -0.475]` | -0.75% | 36.8% / 53.5% |
| Candidate V3 | Frozen V2 | **+1.126** | **`[+0.910, +1.319]`** | **+1.27%** | 56.2% / 38.4% |

- **Gap to exact DP reduced by 63%** vs. frozen V2 (`-1.775` → `-0.649`).
- **Worst blind scenario vs. `receding_3d`:** `-0.78%` (vs. V2's `-5.62%`).
- **Commercial caveat:** `+0.39%` over 3-day planning is statistically significant in this 2-SKU, 12-day simulation, not yet commercially significant.

## Scope & Next Research Question
- This experiment uses supervised imitation of exact civilian DP on newly initialized weights — it does **not** import Sentinel Grid Foundation cyber-simulation weights or claim production transfer.
- **Next commercial question:** Does V3 maintain this optimality gap as SKU count and planning complexity scale beyond where exact DP and receding-horizon lookup tables are tractable, while delivering a measurable computational cost advantage?

## Files
- Notebooks: `../Sentinel_Grid_Civilian_Candidate_v2.ipynb` (frozen verbatim), `../Sentinel_Grid_Civilian_Candidate_v3.ipynb`
- Frozen V2 artifacts: `v2/`
- V2 vs. V3 blind holdout artifacts: `v3/`
