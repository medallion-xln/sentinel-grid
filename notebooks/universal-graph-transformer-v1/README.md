# Sentinel Grid — Universal Multi-Domain Graph Transformer Research Suite (v1)

Honest three-part investigation of game-agnostic intelligence using **ONE shared Edge-Biased Graph Transformer** (~235K parameters, **zero domain IDs**, **zero domain-specific heads**, single shared scalar action head).

## 1. Joint Multi-Domain Generalization (`run_universal_gt.py`, `universal_graph_transformer_v3.pt`, `sha256:9aa9eea6e8cf`)
Trained jointly on dev seeds from **Forge World + Retail Inventory + Civic Grid Scaled-32** in `35.9 s` on MPS GPU, then frozen and evaluated with zero retraining across all 3 held-out worlds:
- **Retail Inventory (`B1–B6` Blind, 768 ep):** **`87.11`** — **PASS** (beats `Receding-3d` `87.48`, CI `[+0.121, +0.633]`; beats `Greedy-1d` `97.83`; within `0.42%` of Exact DP `86.75`).
- **Civic Grid Scaled-32 (`Blind-64`, `1.5×` Surcharge):** **`6,306.6`** — **PASS** (beats `Supervisor` `7,636.3` on `98.4%` of campaigns; beats specialized `v2_sla_blackbox` `6,318.8`; ties 7-day HiGHS MILP `6,306.0` with **`91.1%` high-priority on-time**, **`98.2%` hubs**, **`89.2%` preventive**, `0.230` equity).
- **Forge World (`128` Unseen 12-Node Graphs):** **`1.888`** — beats `HOLD` (`0.000`), statistical tie with `1-Step Greedy` (`1.930`, CI `[-0.098, +0.022]`).

## 2. Leave-One-Domain-Out Zero-Shot Transfer (`run_lodo_zero_shot.py`)
Each model trained strictly on 2 worlds and evaluated zero-shot on the omitted 3rd world:
- **Verdict: `0 / 3 FAIL` (Negative Transfer)** — worse than an Untrained Random-Init Control in all 3 cases (`1.710` vs `1.901` on Forge; `110.61` vs `100.65` on Inventory; `11,941.4` vs `7,033.7` on Civic Grid) due to domain-reused feature slots across only 2 training worlds.

## 3. Procedural Multi-World Pretraining (`run_procedural_pretrain.py`, `procedural_universal_gt_v1.pt`, `sha256:ffd945330962`)
Pretrained on **300 randomized procedural worlds** (`1,199` transitions, **0%** Forge / **0%** Inventory / **0%** Civic Grid) using **8 strictly invariant semantic channels**:
- **Eliminated LODO's negative-transfer collapse:** Forge improved `1.710 → 1.884` (beating Untrained Init `1.844`); Civic Grid improved `11,941 → 7,565.5` (`82.8%` high-priority on-time, `64.7%` preventive — beating `Supervisor` `7,636.3` zero-shot).
- **Honest limit:** Still trails 1-step `Imm-Only` (`0 / 3`) without few-shot target adaptation or much larger procedural diversity.
