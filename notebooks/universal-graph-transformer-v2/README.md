# Universal Graph Transformer v2 — Preserved Experiment Record (Exp 1–3)

> **Preservation & Scope Note:**
> - **`Joint v3` (`universal_graph_transformer_v3.pt`, `sha256: 9aa9eea6e8cf`)** is preserved untouched in `../universal-graph-transformer-v1/` as the strongest multi-domain checkpoint to date.
> - **Civic Grid V2 SLA (`5754f449ea0e`)** is **not** production- or commercially certified; independent third-party evaluation via `../civic-grid-commercial-validation-v2/external_evaluator_kit/` is required first.
> - These three experiments are preserved honestly as mixed/negative research evidence; they do **not** establish that direct RL is necessary or sufficient to solve cross-domain transfer or new domains.

## Preserved Results
1. **Exp 1 — Multi-Domain RL (`run_multidomain_rl.py`, `universal_gt_rl_v4.pt`, `sha256: 0836392a038c`):**
   - Forge World (128): `1.916` vs `1.930` Greedy (`-0.014`, CI `[-0.049, +0.024]`, improved over `Joint v3`'s `1.888`).
   - Retail Inventory (`B1–B6`): `87.28` vs `87.48` 3-day (`+0.194`, CI `[-0.060, +0.446]`; `Joint v3` was `87.11`).
   - Civic Grid-32 (`64`): `6,507.7` (`90.4%` high-prio on-time, `0.219` equity; `Joint v3` was `6,306.6`, degraded by late noisy step without dev-val early stopping).
2. **Exp 2 — Few-Shot Transfer (`run_fewshot_transfer.py`, `K = 2, 5, 10`):**
   - **FAIL (`1/6`):** 300-world procedural pretraining beat from-scratch only on Forge `K = 2` (`1.467` vs `1.221`) and trailed from-scratch on Forge `K = 5, 10` and Civic `K = 2, 5, 10`.
3. **Exp 3 — 4th Domain: Microgrid Dispatch (`run_microgrid_domain.py`, `64` blind campaigns):**
   - **FAIL vs. baselines:** `tou_threshold_rule` (`$8,844.53`) beat both the forecast-blind 4-step `highs_milp_microgrid` (`$9,568.12`) and `microgrid_universal_gt` (`$10,030.57`, which imitated the suboptimal 4-step MILP). Zero SoC/legality violations (`2.3×` faster than MILP).
