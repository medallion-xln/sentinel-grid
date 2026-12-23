# Sentinel Grid nine-experts v3 ASCII test

This is a local development benchmark for the portable nine-expert bundles. All games run to a terminal state in the original Stage 3H harness. Each controller has an independent trajectory and the same initial world, public sensor rules, legal action checks and replay verification. No live action is authorized or dispatched.

## Findings

**V3 tied v2 on every action sequence and final state.** Native succeeded in 40/72 standard episodes. Prime, v2 and v3 each succeeded in 41/72. Each also passed all 36 additional Factory cases. All 432 controller runs completed and replayed successfully. The kernel marked six episodes per controller as catastrophic.

| Standard game | Native successes | Prime | V2 | V3 | V3 reviews | Moves changed from native |
|---|---:|---:|---:|---:|---:|---:|
| Pong | 0/9 | 1/9 | 1/9 | 1/9 | 1,292 | 572 |
| Platformer | 9/9 | 9/9 | 9/9 | 9/9 | 24 | 0 |
| Fighter | 9/9 | 9/9 | 9/9 | 9/9 | 54 | 18 |
| Racing | 2/9 | 2/9 | 2/9 | 2/9 | 1,246 | 244 |
| Rescue | 8/9 | 8/9 | 8/9 | 8/9 | 64 | 0 |
| Cards | 0/9 | 0/9 | 0/9 | 0/9 | 62 | 27 |
| Factory | 9/9 | 9/9 | 9/9 | 9/9 | 63 | 36 |
| Roguelike | 3/9 | 3/9 | 3/9 | 3/9 | 20 | 0 |

- **Pong** gained a win on Expert seed 1580859392. Mean point differential rose from −4.89 to −2.11, with six improvements and three regressions. Fighter damage taken fell from 185 to 161 per match. Prime matched both improvements.
- **Cards** averaged 6.78 points with v3, down from 7.56 native and 7.89 with Prime. Critical card losses rose from 4.56 native to 5.00. **Racing** mean finishing place worsened from 2.44 native to 2.78 with all three assisted policies.
- **Factory** averaged 48.71 ticks to quota across all 45 episodes under every policy. All nine delayed-input cases ran entirely on native. V3 changed 36 moves with partial inputs, 30 with intermittent missing inputs and 36 with mirrored layouts.

V3 reviewed 3,014 of 90,234 player decisions across 93 episodes, changed 999 moves and abstained 27 times. The other 15 episodes were three each in Platformer and Fighter and all nine delayed Factory cases. Paths differed from native in 68 episodes and from Prime in 43. The planner supplied 138 plans. The new v3 screening step ran 34 times and certified zero additional plans. These games show no measurable advantage from that change.

An initial adapter used menu positions for IDs and excluded all delayed observations, missing every Fighter review. The final four-way run used stable public action IDs to keep references consistent across reviews and handled the game's normal reaction delay. The earlier run had no extra Pong win. Results are sensitive to adapter choices, and the three reused seeds per level provide limited evidence of generalization.

## Design

The 72 standard episodes cover eight games at Advanced, Expert and Extreme difficulty with three existing development seeds per game and level. Another 36 Factory episodes exercise delayed, partial and intermittently missing inputs and a mirrored layout. They reuse seeds, so the standard set and stress cases are reported separately. No calibration or holdout seeds were used.

- **Native** runs the suite's designated `STRONGEST_NATIVE` policy. Each run must reproduce the saved initial state, action sequence, final state and metrics.
- **Prime** uses the selected Prime action in the v3 packet. This controls for the adapter and compares action selection. It still computes the advisory fields.
- **V2 and v3** use the corresponding nine-expert proposal in a detached simulation. The bundle retains R0 advisory authority. The test verifies the bundle hashes against each version's recorded result.

All three assisted policies ask the same native controller for a move on every turn. [The adapter](project.mjs) maps eligible public decisions into a graph and a subset of currently offered actions. It uses local heuristic priorities for Pong interceptions, Platformer jumps and interactions, Fighter guards, Racing corner speeds, Rescue triage, Cards clues and Roguelike recovery. Fighter permits up to three ticks of built-in reaction delay while the visible move could still be active. Factory instead models dependencies among outstanding orders and up to three missing prerequisites per order using the visible production network. No artificial inhibition links were added.

Each review uses 24 Prime simulations of the one-step proxy. Only the actual game kernel scores the resulting episode. The [controller](controller.mjs) clears history at gaps and after three consecutive reviews. The native move stands on unbound turns and Factory holds. Incomplete or failed expert reviews also fall back to native. A change counts a different action from the native recommendation **on that same public packet**. A changed path compares full episode action hashes. These measure different things once policies diverge.

## Reproduction

From this directory with Node.js 22.22.2, create a new scratch directory for the full game logs. The report writes [paired episode evidence](episodes.jsonl) and [summary statistics](results.json) here. Timings are excluded from the reproducible output.

```sh
out=$(mktemp -d)
node run.mjs "$out" && node report.mjs "$out"
node --test benchmark.test.mjs ../nine-experts-v3/*.test.mjs
node --test ../stage3h-ascii-competence-v1/tests.mjs
```

For multiple processes, use `node run.mjs "$out" INDEX COUNT` for every zero-based index with a common count and output directory. Wait for all workers before running the report.

The historical Stage 3H suite passed 17 of 18 tests. Its protected-file check reports `PROTECTED_BASELINE_CHANGED: src/core/determinism.js`. The file already differed following commit `690a899a`. The check and protected files were left intact. The results are exploratory and do not establish a formal benchmark pass.
