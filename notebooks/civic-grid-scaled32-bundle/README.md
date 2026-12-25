# CIVIC GRID Scaled-32 — Standalone Black-Box Policy Bundle (External Evaluator Handoff)

> **Status:** Internal 64-campaign blind simulation **PASS** (`+17.02%` cost savings vs. 2-day rolling-horizon MPC, `95.3%` win rate, `2.2×` faster); **independent external certification pending**. Not production-certified.

## Contents (Zero Simulator / Zero Seed Code)
- `policy.py` — Pure NumPy `load_bundle(bundle_dir) -> (select_action, manifest)`
- `weights.json` — Frozen 28-weight graph-aware policy (`sha256: e14bf11f2598...`)
- `manifest.json` — SHA-256 checksums for both `policy.py` and `weights.json`

## External Evaluator Usage
```python
from policy import load_bundle

select_action, manifest = load_bundle("notebooks/civic-grid-scaled32-bundle")
# On each shift of your own unseen scenario:
action = select_action(obs)  # returns a strictly legal int in 0..2*N
```

## Internal Blind Holdout Results (`71001–71064`, 64 Fresh 30-Day Campaigns, 50% Shifted)

| Comparator | Mean Savings | 95% Bootstrap CI | % Savings | Win Rate |
|---|---:|---|---:|---:|
| `reactive` | +790.50 | `[+583.54, +1,004.88]` | +11.67% | 82.8% |
| `calendar` | +1,673.67 | `[+1,500.26, +1,858.77]` | +21.87% | **100.0%** |
| `rolling_mpc_lookahead` (2-day cascade MPC) | **+1,226.75** | **`[+1,025.79, +1,433.09]`** | **+17.02%** | **95.3%** |

- **Decision latency:** `187.6 µs` vs. `412.2 µs` for 2-day rolling MPC (**`2.2×` faster**).
- **Constraint violations:** `0` across all 256 blind episodes (`min budget_left >= 0`).
- **Observed tradeoff:** Higher weighted availability (`66.6%` vs `58.2%` MPC) and lower total cost (`5,981` vs `7,208` MPC), trading off lower individual deadline completion (`48.4%` vs `64.6%` MPC) under tight 30-day credits to protect the 6 upstream hubs from cascading outages.
