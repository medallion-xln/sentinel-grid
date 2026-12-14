# Sentinel Grid end-to-end baseline • v1

**Keep Prime in control.** The governed system reached the best attainable three-turn return in 361 of 384 synthetic episodes. Its selected actions and outcomes matched Prime alone on every turn, as required at R0. The portable review added 0.70 ms to median step time in the source runtime. Replacing Prime's choices with the combined advice in detached simulation improved one episode, reduced utility in 40 and tied in 343.

[Benchmark design and commands](README.md) · [Machine-readable baseline](baseline.json) · [Trajectories](episodes.jsonl) · [Workstation probe](workstation.json)

## Episode quality

Each policy started from the same 384 initial worlds and followed its own trajectory. The evaluator checked all 52,224 legal terminal paths after decisions were recorded. An optimal episode ties or achieves the highest terminal utility net of all intervention costs. Regret is the fraction of attainable utility lost within the episode, where smaller is better.

| Simulated policy | Optimal / 384 | Rate | Mean net utility | Mean regret | Below HOLD |
|---|---:|---:|---:|---:|---:|
| Always HOLD | 225 | 58.59% | 0.0000 | 0.3342 | 0 |
| SDK Prime alone | 361 | 94.01% | 0.4009 | 0.0412 | 0 |
| **Full governed system** | **361** | **94.01%** | **0.4009** | **0.0412** | **0** |
| Existing advice followed | 307 | 79.95% | 0.3376 | 0.0976 | 4 |
| Portable advice followed | 317 | 82.55% | 0.3860 | 0.0639 | 31 |
| Combined advice followed | 325 | 84.64% | 0.3645 | 0.0746 | 8 |

Doing nothing was already optimal in 225 episodes. Where intervention could help, the full system reached the optimum in **136/159 (85.53%)**, compared with 105/159 (66.04%) for combined advice, 117/159 for portable advice and 85/159 for existing advice. The full system matched HOLD in all 225 neutral episodes.

## What the differences mean

The combined proposal differed from Prime on 64 of 1,152 governed turns. On separate trajectories, following the combined advice reduced mean net utility by 0.0364 relative to Prime (paired group bootstrap 95% interval −0.0552 to −0.0198). The combined advice beat existing advice by 0.0269 on average but trailed portable advice by 0.0215, despite reaching the optimum more often overall. A higher optimal-episode count can coexist with larger losses on the misses.

The VALUE_DIFFUSE profile accounts for 18 of the 40 losses against Prime. The largest loss occurred on variant 9000246. Prime intervened once for a net 1.121896 while combined advice held throughout for zero. Variant 9000595 was the only improvement over Prime, gaining 0.047446. To inspect either case, pass the variant to fixture() in environment.mjs and compare play(f, 'prime') with play(f, 'combinedAdvice') in episode.mjs.

The earlier 92.26% measured one-step proposals in different worlds against an existing ranker. This baseline measures net episode return against SDK search with access to correct single-step simulation. It does not establish relative performance when game rules are unknown or observations are partial.

## Cost and reliability

| Runtime | Median full step | p95 full step | Median three-turn episode |
|---|---:|---:|---:|
| Prime alone | 3.93 ms | 5.03 ms | 11.69 ms |
| Full source integration | 4.64 ms | 5.95 ms | 13.94 ms |
| Full standalone JS bundle | 6.51 ms | 8.28 ms | 19.49 ms |

Measured under Node 22 on Apple Silicon. The standalone module produced 1,152 matching turn traces, including telemetry and SVG hashes. Alexandria retrieved history on all 768 turns after the opening. Forge checked order on every turn and replayed 1,089 turns. All 2,688 simulated rollouts across six policies and the bundle replay were legal. A second independent run reproduced every deterministic baseline check. All six harness tests passed.

The workstation sample ran all three turns with model inference, Z3, SQLite reopen, coding and image generation in about 180 seconds total. The reasoning model fell back to Qwen3 Instruct on turn one. Memory recovery passed. This was a single functional check, separate from portable timing. Generated content had no authority over actions.

No changes were made to the live server, model weights, action authority or sealed evaluation populations. This baseline covers the relational integration and a separate native Forge World instrumentation check. Oracle abstained on every governed turn and Vanguard and Horizon lack a binding in this environment.
