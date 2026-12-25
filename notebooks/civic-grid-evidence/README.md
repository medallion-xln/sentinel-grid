# CIVIC GRID — Five Civilian Training Games (Frozen V1 & Blind-Holdout V2)

> **Status Classification:**
> - **V1 (`civic-grid-v1.0`, `sha256:d7c6b6d770e7`)**: Frozen baseline executed verbatim in Google Colab — **Games 2 & 5 PASS**, **Games 1 & 3 INCONCLUSIVE**, **Game 4 FAIL** (`-8.1%` vs `calendar`). Preserved untouched.
> - **V2 (`civic-grid-v2.0`, `sha256:b17beddfb08e`)**: **5/5 internal blind-simulation PASS** on 64 fresh seeds (`51001–51064`, 1,600 matched campaigns, `0` constraint violations); **independent external certification pending**. Not production-certified.
> - **Actual Sentinel Grid Experts:** **`UNTESTED`** across all 5 games.

## Blind Holdout Summary (`51001–51064`, 64 Fresh Seeds, 50% Shifted)

| Game | `reactive` | `calendar` | `priority` | Frozen V1 | Candidate V2 | V2 vs. Best Rule (95% CI) | V2 vs. V1 | Verdict |
|---|---:|---:|---:|---:|---:|---|---:|---|
| 1. Inspection detective | 108.78 | 191.71 | 91.12 | 86.25 | **61.97** | +29.15 `[+24.67, +33.66]` (+32.0%) | +28.1% | **PASS** |
| 2. Preventive care | 165.88 | 79.36 | 83.43 | 73.69 | **72.17** | +7.20 `[+5.17, +9.65]` (+9.1%) | +2.1% | **PASS** |
| 3. Crew dispatch | 282.01 | 96.64 | 97.20 | 96.34 | **89.04** | +7.60 `[+4.68, +10.65]` (+7.9%) | +7.6% | **PASS** |
| 4. Budget stewardship | 262.86 | 231.20 | 270.83 | 240.02 | **210.70** | +20.50 `[+13.39, +28.04]` (+8.9%) | +12.2% | **PASS** |
| 5. Festival recovery | 210.18 | 126.50 | 154.73 | **105.83** | 114.64 | +11.86 `[+3.71, +20.81]` (+9.4%) | -8.3%* | **PASS** |

*\*Honest note: On Game 5, V2 beats all 3 rule baselines by `+9.4%` to `+45.5%`, but trails frozen V1 (`105.83` vs `114.64`, `-8.3%`).*

## Files
- `../CIVIC_GRID_Five_Civilian_Training_Games.ipynb` (frozen `v1.0` verbatim)
- `../CIVIC_GRID_Five_Civilian_Training_Games_v2.ipynb` (separate `v2.0` blind-holdout experiment)
- `v2/` — frozen V1 & V2 weights, blind/diagnostic paired comparisons, expert scorecard, training history
