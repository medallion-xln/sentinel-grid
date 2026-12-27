# Sentinel Grid — Independent-Style Evidence & Generalization Audit

**Date:** 2026-12-27  
**Frozen Checkpoint:** `notebooks/universal-graph-transformer-v6/universal_gt_v6_int8.json`  
**INT8 SHA-256:** `33ddb19896041b2d7588197d19b3842a83404656c99b3dfb7f84a53602906df8` (`900 KB`, `236,230` params, zero domain IDs, zero per-domain heads)

> [!IMPORTANT]
> **Explicit Scope & Labeling:**
> 1. The 10 external decision/planning benchmarks below are **Canonical Graph-Formulation Proxies** inspired by OR-Gym, Taillard JSSP, Solomon VRPTW, IPC, SNAP MWIS, Max-Cut, TSPLIB, CLRS-30, MiniGrid, and Crafter — **NOT** official published leaderboard evaluations (raw pixels, C++ gyms, or full `.txt` benchmark archives).
> 2. The LLM text benchmarks (`MMLU n=20`, `GSM8K n=15`, `HumanEval n=15`) are **Stratified Local Subsets**, **NOT** official full-leaderboard scores.

---

## 1. Frozen UGT v6 — Strong-Comparator & Adapter-Feature Ablation Audit (`50` Episodes Each, Zero Retraining)

Evaluates the exact frozen `universal_gt_v6.pt` against:
- **Weak Greedy:** myopic 1-step baseline
- **Strong Comparator:** established OR / domain-strong heuristic (or **globally optimal Exact DP** for CLRS-30)
- **`NoImm` Ablation:** exact same frozen model with the adapter's `col 12` (`imm`) feature zeroed out, isolating pure graph-structure reasoning from adapter-engineered signal

| Benchmark Proxy | Frozen UGT v6 | `NoImm` Ablation | Strong Comparator | Weak Greedy | `≥ Strong`? |
| :--- | :---: | :---: | :---: | :---: | :---: |
| OR-Gym Multi-Dim Knapsack | `25.039` | `17.283` | `26.004` *(Value-Density)* | `24.278` | No (`96.3%`) |
| Taillard JSSP *(−makespan)* | **`-28.500`** | `-32.160` | `-29.380` *(MWKR)* | `-41.200` | **Yes (beats MWKR)** |
| Solomon VRPTW *(Routing)* | `55.910` | `22.370` | `92.533` *(Nearest-Feasible)* | `86.892` | No (`60.4%`) |
| IPC Classical Planning | `6.325` | `-0.546` | `6.571` *(Shortest-Feasible)* | `4.025` | No (`96.3%`) |
| SNAP / ER MWIS | **`16.825`** | `15.988` | `16.825` *(Min-Deg-Wt)* | `15.862` | **Yes (ties strong)** |
| GNN Combinatorial Max-Cut | `42.474` | `24.283` | `43.133` *(1-Step Cut-Gain)* | `25.808` | No (`98.5%`) |
| TSPLIB Prize Orienteering | `36.027` | `27.487` | `40.426` *(Prize/Dist)* | `28.682` | No (`89.1%`) |
| CLRS-30 Weighted Activity | `17.668` | `16.644` | `17.994` *(**Exact DP**)* | `14.248` | No (**`98.2%` of Opt**) |
| MiniGrid Symbolic Key-Door | **`17.541`** | `8.788` | `17.541` *(Goal-Potential)* | `10.413` | **Yes (ties strong)** |
| Crafter Tech-Tree Planning | **`20.552`** | `15.598` | `20.552` *(Tech-Chain)* | `9.267` | **Yes (ties strong)** |

- **Summary:** `9/10` beat Weak Greedy; **`4/10` beat or tie Strong Comparators** (and `8/10` are within `≥96%` of strong/exact); ablating `col 12` (`NoImm`) drops Weak-Greedy wins from `9/10 → 4/10` (still beating Weak Greedy on JSSP, MWIS, CLRS-30, and Crafter via pure graph structure alone).

---

## 2. Paired Base-Model vs. Fine-Tuned Forgetting Audit (Local Ollama, `temp=0`, `seed=42`)

| Role | Model (BEFORE → AFTER) | MMLU (`n=20`) | GSM8K (`n=15`) | HumanEval `pass@1` (`n=15`) |
| :--- | :--- | :---: | :---: | :---: |
| **Forge (7B)** | `qwen2.5-coder:7b` → `sentinel-forge:7b-q4_K_M` | `90.0% → 95.0%` (**`+5.0%`**) | `93.3% → 100.0%` (**`+6.7%`**) | `100.0% → 86.7%` (**`-13.3%`**) |
| **Archimedes (4B)** | `qwen3:4b-instruct-2507-q4_K_M` → `sentinel-archimedes:4b-q4_K_M` | `100.0% → 95.0%` (`-5.0%`) | `93.3% → 93.3%` (`0.0%`) | `100.0% → 100.0%` (`0.0%`) |

- **Honest Finding:** `sentinel-archimedes:4b` showed near-zero forgetting (`0.0%` on GSM8K & HumanEval, `-5.0%` on MMLU). `sentinel-forge:7b` improved on MMLU (`+5.0%`) and GSM8K (`+6.7%`) but showed a real **`-13.3%` (`2/15`) Python HumanEval regression** (expected because its QLoRA mix was 100% Node 22 ESM + strict JSON with no Python replay).

---

## 3. End-to-End Enterprise Warehouse Robotics Universal INT8 R0 Advisor (`Node 22`)

- **Module:** `platform/game-agnostic/src/neural/universal-warehouse-advisor.mjs`
- **Test:** `platform/game-agnostic/tests/universal-warehouse-advisor.test.js` (`2/2` PASS with `universal-gt-v6-7domain.test.js`)
- **Contract Integrity:** `sentinel-grid.adapters.lock.json` and `production-adapters/warehouse-robotics/` remain **100% untouched**.
- **Authority Invariant:** Strict `R0` (`canDispatch: false`, `canMutateLiveWorld: false`, `humanApprovalRequired: true`).
- **Measured End-to-End Performance (`20` 12-job multi-robot waves):**
  - Hard-constraint violations: **`0`**
  - Single-step INT8 forward pass: **`6.97 ms` p50** / **`9.51 ms` p95** (`100/100` Python↔Node parity)
  - Full multi-step wave neural-only time: **`48.16 ms` p50**
  - **Full End-to-End workflow time** *(JSON parse + Floyd-Warshall + graph build + z-score + multi-step INT8 + hard R0 verification)*: **`48.91 ms` p50** / **`80.13 ms` p95** (`~0.75 ms` non-neural overhead per full wave).

---

## 4. What Is Substantiated vs. Not Yet Substantiated

- **Substantiated:**
  - Single `900 KB` frozen INT8 model (`universal_gt_v6_int8.json`) runs deterministically in Node 22 (`100/100` parity), beats Greedy on `7/7` Joint and `6/7` Strict LODO internal domains (including `95%` win rate on unseen Warehouse Robotics), beats/ties strong OR comparators on `4/10` canonical graph-proxy benchmarks (including beating MWKR on JSSP and reaching `98.2%` of Exact DP on CLRS-30), and now drives an end-to-end human-supervised `R0` Warehouse Robotics workflow in `~49 ms` with `0` constraint violations.
- **Not Yet Substantiated:**
  - Superiority over established MILP/OR solvers on official published benchmark suites (e.g., raw Solomon VRPTW, where UGT v6 clearly lost `55.9` vs. `92.5`).
  - Full-leaderboard MMLU/GSM8K/HumanEval scores or zero forgetting on `sentinel-forge:7b` Python synthesis (`-13.3%` regression observed).
  - Live customer pilot economics or multi-adapter rollout beyond Warehouse Robotics.
