# Sentinel Grid ASCII v7 vs v6

V7 recovered two Expert Cards wins. The Advanced loss improved by two points. All 105 other episodes followed the same action sequences as v6, including the two earlier Cards wins. This is a local controller experiment. The nine-expert v3 weights, simulated partners, environment, scoring rules and victory conditions stayed fixed.

| Population | v6 | v7 | Wins gained | Wins lost |
|---|---:|---:|---:|---:|
| Cards | 2/9 | 4/9 | 2 | 0 |
| Standard, eight games | 65/72 (90.3%) | 67/72 (93.1%) | 2 | 0 |
| Extra Factory stress | 36/36 | 36/36 | 0 | 0 |
| Combined | 101/108 (93.5%) | 103/108 (95.4%) | 2 | 0 |

Cards is part of the standard set. The combined set includes 45 Factory episodes. The standard set weights each game equally.

## Seven v6 losses

[Public replay traces](diagnostics.json) cover all seven deals with three policies. P0 is the evaluated seat. P1 and P2 are the benchmark partners. Ticks count individual actions starting at 1. A critical loss removes the last available copy of an unplayed card. Each stack must advance in rank order.

| Difficulty and seed | v6 → v7 | Longest v6 scoreless run | v6 score at deck exhaustion | What happened |
|---|---:|---:|---:|---|
| Advanced 1580867311 | 7 → 9 of 10 | 10 | 6 | After B1, repeated category clues and discards stalled scoring. P0 threw away the last R2 at tick 19. V7 identified the partner's all-blue hand together, played R2 at tick 13 and reached R4. Losing G4 at tick 25 still hurt. |
| Expert 1580859392 | 14 → 14 of 16 | 9 | 12 | P2 discarded both Y3s by tick 24, blocking the yellow stack at 2. P0's final Y5 misplay came after victory was already impossible. |
| Expert 1580867311 | 14 → **16 of 16** | 8 | 13 | P2 lost B5 and Y3 at ticks 30 and 39. V7 acted on a category clue, playing R1 at tick 22 and R2 at 25. The team finished with B5 and Y2 despite losing three other critical cards. |
| Expert 1580875230 | 14 → **16 of 16** | 6 | 12 | P0 lost the last G2 at tick 37. V7 played Y3 on the rank clue at tick 19, then completed G2, G3 and G4 at ticks 40, 46 and 48. B4 scored the winning point. |
| Extreme 1580859392 | 14 → 14 of 16 | 6 | 13 | P0 discarded Y5 at tick 13 and P1 discarded G4 at tick 32. The team needed three final plays. A clue and a discard left only R3 scored. |
| Extreme 1580867311 | 14 → 14 of 16 | 8 | 13 | No critical losses. Two of the final three turns went to clues. Only B2 scored. The last clue came too late for P0 to act. |
| Extreme 1580875230 | 15 → 15 of 16 | 7 | 13 | No critical losses. P1 spent the first countdown turn signaling rank 3. R3 and G2 both scored, one play short. |

[The audit](diagnose.mjs) computes an optimistic ceiling after each action. Before deck exhaustion, add the remaining draws and one final rotation to the score. After exhaustion, add only the remaining turns. Each successful play consumes a draw or a countdown turn. The first tick below target was 22, 45, 46, 45, 45, 46 and 47 respectively. The ceiling ignores clue needs and blocked stacks, so the actual opportunity may have closed earlier. Extreme requires three consecutive successful deals. All three Extreme episodes ended in the first deal.

## Strategy and expert collaboration

- [Cards planning](cards.mjs) infers the partner's preference for category or rank from public clue history. In pairs, an all-one-category hand gets a group clue. A repeated clue can give a partner holding duplicates a chance to discard and draw. The planner now simulates partner responses after observing a category preference in a pair.
- With three seats and enough clue capacity for one clue per seat, the planner considers more plays when an error is available and no play is certain. It weighs inferred category signals more heavily, rewards clues that expose playable cards at risk and lowers the play threshold when the team needs almost every remaining draw. Sampled partner responses still score the options. The planner only sees the acting seat's public packet.
- With fewer clue tokens than seats, the broader play menu cost points in trials. V7 keeps the v6 strategy in that setting. All three Extreme paths were identical to v6. Improving the last rotation remains open.
- [Expert review](controller.mjs) uses the existing top-three menu, 24 Prime simulations and bounded tie-breaking. The new planner changes which plays, clues and risks the reviewers compare. The benchmark controls only P0. The simulated partners exchange ordinary legal clues with P0.

| Cards measure | v6 with review | v7 planner alone | v7 with review |
|---|---:|---:|---:|
| Wins | 2/9 | 1/9 | 4/9 |
| Mean score | 12.44 | 12.22 | 13.11 |
| Critical losses, total | 10 | 12 | 10 |
| Errors used, total | 3 | 2 | 1 |
| Reviewed decisions | 140 | 0 | 140 |
| Planner choices changed by review | 5 | 0 | 10 |

V7 review improved five scores over the standalone planner and tied four. Three of those improvements changed losses to wins. On Expert 1580867311, the first divergence from the standalone planner was a rank-4 clue at tick 28. P1 played G4 next. On Expert 1580875230, review picked B1 as the discard at tick 13 while the planner picked Y1. Subsequent decisions also differed, so these comparisons measure the entire policy. Critical losses stayed flat overall despite fewer errors.

## Evidence and reproduction

The [summary](results.json) and [episode records](episodes.jsonl) cover 108 fresh v6 runs, 108 v7 runs and nine independent v7 planner controls. All 225 replays verified. The reference runs matched the saved v6 actions, final states, recorded metrics and review counters. No episode was catastrophic.

Development included repeated trials of play thresholds, clue priorities, forecast weights and discard preferences on these same seeds. No holdout or calibration worlds were used. The gains describe these development deals only. No model was trained or deployed.

From this directory with Node.js 22.22.2, use a fresh scratch directory. The report regenerates the three evidence files here.

```sh
set -e
out=$(mktemp -d)
node run.mjs "$out" v6
node run.mjs "$out" candidate
node run.mjs "$out" planner
node report.mjs "$out"
node --test benchmark.test.mjs ../ascii-nine-v{3,4,5,6}/benchmark.test.mjs ../nine-experts-v3/*.test.mjs
node --test ../stage3h-ascii-competence-v1/tests.mjs
```

For parallel runs, append a zero-based index and a common shard count to each run command. Finish all shards before generating the report.

All 43 focused tests passed. The historical Stage 3H suite passed 17/18 tests. Its existing inheritance check reported `PROTECTED_BASELINE_CHANGED: src/core/determinism.js`. The protected file and its guard were left intact.
