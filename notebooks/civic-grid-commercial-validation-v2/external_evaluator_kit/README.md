# Civilian Maintenance Policy — Independent External Evaluator Package (`civic-grid-v2-sla`)

This folder is a **self-contained, civilian-only** evaluation kit. It contains **zero** simulator code, **zero** scenario seeds, **zero** Sentinel Grid core engine weights, and requires only Python 3.10+ with `numpy`.

## Contents
- `policy.py` (`sha256: e3fda2f56674...`) — frozen feature extractor & action selector (`load_bundle()`).
- `weights.json` (`sha256: 5754f449ea0e...`) — frozen 28-weight linear policy.
- `manifest.json` (`sha256: 413a0cad8c42...`) — SHA-256 lock file for `policy.py`, `weights.json`, and `obs_schema.json`.
- `obs_schema.json` — exact public observation dictionary schema (`obs`) and legal-action output contract.
- `verify_kit.py` — standalone SHA-256, determinism, and legality smoke check.
- `ACCEPTANCE_CRITERIA.json` — pre-registered commercial acceptance gates (A–E), fixed before external testing.
- `INDEPENDENT_RESULTS_TEMPLATE.json` — blank signed-results template to be completed **only** by the independent evaluator.

## Step 1 — Verify Bundle Integrity Before Testing
```bash
python3 verify_kit.py
# Expected: PASS External Evaluator Kit verified: weights_sha256=5754f449ea0e ...
```

## Step 2 — Invoke the Frozen Policy in Your Own Unseen Scenarios
```python
from pathlib import Path
from policy import load_bundle

select_action, top_k_repairs, manifest = load_bundle(Path("."))

# On each crew shift of your undisclosed civilian maintenance scenario:
action = select_action(obs)  # returns int in 0..2*N guaranteed obs["legal"][action] == True
```

## Reference Internal Methodology (For Apples-to-Apples Context)
- **Domain:** Fictional municipal amenities maintenance (parks, libraries, community centers) with `N` facilities (`32`, `64`, or `128`), `4` neighborhood zones, `4` crew skills, `30`-day horizon, multi-day major repairs (`repair_days in {1, 2}`), and directed hub-dependency cascades (`deps[child, parent]`).
- **Realistic Cost Structure:** Base repair credits (`4–10`), **`1.5×` emergency-repair surcharge** when `condition < 25`, outage penalty (`7.0 × priority`), degradation penalty (`1.8 × priority`), late deadline penalty (`2.5 × priority`), and daily zone-equity spread penalty (`6.0 × (max_zone_avail − min_zone_avail)`).
- **Matched Comparisons:** All comparators (reactive, calendar, deadline/skill supervisor, rolling MPC, rolling 3-day & 7-day HiGHS MILP, and `v2_sla_blackbox`) must receive identical `obs`, identical resource constraints, identical exogenous demand/wear/staffing draws, and identical objective scoring.
- **Required Reporting:** Fill in `INDEPENDENT_RESULTS_TEMPLATE.json` with paired 95% bootstrap confidence intervals, separate service-quality metrics (high-priority on-time, preventive ratio, availability, overdue backlog, max overdue duration, zone equity spread), end-to-end latency (`p50`/`p95`/`p99`), and explicit PASS / FAIL / INCONCLUSIVE verdicts against `ACCEPTANCE_CRITERIA.json`.
