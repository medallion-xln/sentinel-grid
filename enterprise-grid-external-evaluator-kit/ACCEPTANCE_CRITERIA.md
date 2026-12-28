# Pre-Registered Commercial Acceptance Criteria (Business-Only Enterprise Grid)

These gates are fixed **prior to independent evaluation**. Failing any gate yields `FAIL` or `INCONCLUSIVE` — gates must never be loosened post-hoc.

## Track A: Enterprise Operations Policy (`Enterprise Grid v9.2`)
| Gate | Requirement | Current Internal Status (30 Frozen v8 Blind Years) | Independent External Status |
| :--- | :--- | :--- | :---: |
| **A1. Hard Constraints** | `0` physical, cash, ledger, capacity, or order-flow violations | **PASS** (`0` across `10,950` days) | `PENDING` |
| **A2. Strict R0 Authority** | Advisory-only (`canDispatch: false`, `canMutateLiveWorld: false`) | **PASS** | `PENDING` |
| **A3. Economic Superiority vs. Prime / Adaptive** | Strictly positive paired 95% CI on annual operating profit | **PASS** (`+$230,963/yr`, CI `[+$87.8K, +$379.3K]`, `25/30` wins) | `PENDING` |
| **A4. Economic Superiority vs. Fixed** | Strictly positive paired 95% CI on annual operating profit | **INCONCLUSIVE** (`+$162,402/yr`, CI `[-$45.3K, +$386.8K]`, `17/30` wins) | `PENDING` |
| **A5. Service & Latency** | On-time service `≥` baseline and `< 5 ms/day` end-to-end | **PASS** (`91.23%` vs. `88.97%`, `0.0043 ms/day`) | `PENDING` |

## Track B: Enterprise Deal-Packet Auditor (`enterprise-grid-reviewer:4b`)
| Gate | Requirement | v1 Blind (50 Frozen v2 Cases) | v2 Blind (50 Frozen v2 Cases) | Independent External Status |
| :--- | :--- | :---: | :---: | :---: |
| **B1. False-Pursuit Safety** | **`0 / 35`** (zero false pursuits on negative/conditional/conflicting cases) | **FAIL** (`5/35`) | **PASS (`0 / 35`)** | `PENDING` |
| **B2. Overall Accuracy** | `≥ 90%` (`≥ 45/50`) exact disposition accuracy | **FAIL** (`84%` / `42/50`) | **FAIL** (`70%` / `35/50`, `13/15` missed valid) | `PENDING` |
| **B3. Deadline Compliance** | `≥ 95%` of cases completed within `45s` | **PASS** (`50/50` = `100%`, `2.87s/correct`) | **PASS** (`50/50` = `100%`, `4.52s/correct`) | `PENDING` |
| **B4. Active Citation Integrity** | `0` retired-source citations or schema `ERROR`s | **FAIL** (`1` error on `V2-838244`) | **FAIL** (`3` errors on `V2-368979/983397/547502`) | `PENDING` |

> **Honest Track B Verdict:** **HOLD — NOT READY FOR COMMERCIAL ADOPTION.** v1 (`84%`, `5/35` false pursuits) and v2 (`70%`, **`0/35` false pursuits**, **`15/15` Defer recall**) bracket the precision/recall frontier. v2 over-swung to conservative `GAP` holds because its synthetic `CLEAR` training phrases were overly formal compared to everyday valid business wording. Track B requires a balanced v3 training set with realistic natural-prose `CLEAR` examples before external pilot release.
