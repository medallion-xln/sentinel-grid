# Sentinel Grid ASCII v8 compared with v7

V8 won the last Advanced Cards episode. It improved two other final scores and reached the third deal of an Extreme episode for the first time in this comparison. Four Cards episodes remain unsolved. No prior win was lost. All 99 non-Cards paths and five Cards paths were identical to v7.

| Population | v7 | v8 |
|---|---:|---:|
| Cards | 4/9 | 5/9 |
| Standard, eight games | 67/72 (93.1%) | 68/72 (94.4%) |
| Extra Factory stress | 36/36 | 36/36 |
| Combined | 103/108 (95.4%) | 104/108 (96.3%) |

Cards is part of the standard set. The combined set weights Factory more heavily with 45 episodes. Both versions used the same development fixtures, partner policies, rules, scoring and portable nine-expert v3 weights. This is a local controller change. No weights were trained or deployed.

## Five losses revisited

The [replay audit](diagnostics.json) includes the public actions of all three policies on each loss. P0 is the controlled seat. The benchmark controls P1 and P2. Ticks start at one and count all seats. Advanced requires 10 points, Expert requires 16, and Extreme requires three consecutive 16-point deals.

| Difficulty and seed | v7 | v8 by deal | What changed |
|---|---:|---:|---|
| Advanced 1580867311 | 9 | **10** | V7 lost the last G4 at tick 25. It needed two plays in the last two turns but used one for a clue. V8 played R4 at tick 19 where v7 discarded R2. The team finished with B2, G3 and B3, losing no critical cards. |
| Expert 1580859392 | 14 | 15 | V7 went nine turns without scoring and lost the last Y3 at tick 24. V8 played R2 at tick 16 where v7 discarded it. P1 then discarded the last B2. V8 played successfully on all three countdown turns, but started them at 12 and needed four points. |
| Extreme 1580859392 | 14 | 14 | The path stayed unchanged. Discards removed the last Y5 at tick 13 and G4 at 32. At 13 the team needed three final plays. A clue, R3 and a discard yielded one point. |
| Extreme 1580867311 | 14 | 15 | V7 used two countdown turns for clues. V8 misplayed B4 at tick 40, losing a critical card, but scored with B2 and Y3 after one final clue. The higher score came with more risk. |
| Extreme 1580875230 | 15 | **16, 16**, 15 | V7 needed three final plays but spent one turn on a clue. V8 played G2 at tick 40 and finished the first deal despite a later R5 error. It also cleared the second deal. In the third it entered the countdown at 14, scored G3, then saw a discard and a clue with no turn left for the recipient. |

The [audit code](diagnose.mjs) adds remaining draws and the final rotation to the score, or just the turns left once the deck is empty. This optimistic ceiling ignores clue needs and blocked stacks. In table order, v7 first fell below target at ticks 27, 45, 45, 46 and 47. Each successive deal starts a fresh calculation. The kernel replaces a winning event with a new-deal notification, so the audit takes that deal's score from the completed round.

## Planning and review

- [The planner](cards.mjs) compares the scoring rate so far with the rate needed to finish. It expands the play menu when a pair relies on category clues and is running low on draws, or when a larger team has stalled and fallen far behind pace. These extra plays require a spare error and no known certain play.
- With fewer clue tokens than seats, the planner looks for a partner blocked by high ranks, favors clues that let another partner advance, and gives extra weight to starting unopened stacks. It considers earlier signals when fewer than one rotation of missed scoring opportunities remains.
- If every remaining turn must score and there is an error to spare, the planner offers only plays with a positive public probability when any exist. During the countdown, equivalent hand distributions without positive clues share one review slot. The first such slot represents the group. This prevents sampling differences from filling the three-choice menu with equivalent plays.
- [The controller](controller.mjs) keeps the v7 review budget of 24 Prime simulations and bounded expert tie-breaking. Only P0's legal actions and public observation are used. Partners receive ordinary game clues. Review history and planning memory reset between deals.

## Expert contribution and trade-offs

| Cards measure | v7 reviewed | v8 planner alone | v8 reviewed |
|---|---:|---:|---:|
| Episode wins | 4/9 | 1/9 | 5/9 |
| Deals cleared | 4/9 | 3/11 | 7/11 |
| Mean first-deal score | 13.11 | 12.33 | 13.56 |
| Mean official score | 13.11 | 12.22 | 13.44 |
| Critical losses in final deals | 10 | 15 | 11 |
| Reviewed decisions | 140 | 0 | 171 |
| Planner choices changed by review | 10 | 0 | 12 |

The official score and critical-loss count use the last deal in each episode. V8's 16, 16, 15 run therefore ties v7's 15 on the official score. It counts as one failed episode. The nine first deals are the shared comparison population. Extra deals are conditional on earlier successes.

With review, five scores improved over the standalone planner and four tied. Four of those improvements converted losses into wins. On the recovered Advanced deal, the first divergence was the category clue at tick 11. Review selected green and the standalone planner selected red. The runs then followed different paths. Both v8 variants reached the third Extreme deal with the same actions. That advance came from the planner changes.

## Evidence and reproduction

The [summary](results.json) and [episode records](episodes.jsonl) cover 108 fresh v7 runs, 108 v8 runs and nine independent planner controls. All 225 replays verified. V7 matched the archived action hashes, final states, recorded metrics and review counters. No episode was catastrophic.

Development included repeated trials of play thresholds, clue priorities, scoring pace and tie-breaking on the same development seeds. This comparison measures those cases only. No holdout or calibration worlds were used.

From this directory with Node.js 22.22.2, use a new scratch directory. The report rewrites the three local evidence files.

```sh
set -e
out=$(mktemp -d)
node run.mjs "$out" v7
node run.mjs "$out" candidate
node run.mjs "$out" planner
node report.mjs "$out"
node --test benchmark.test.mjs ../ascii-nine-v{3,4,5,6,7}/benchmark.test.mjs ../nine-experts-v3/*.test.mjs
node --test ../stage3h-ascii-competence-v1/tests.mjs
```

For parallel runs, append a zero-based shard index and common shard count to each run command. Complete all shards before generating the report.

All 53 focused tests passed, including public observation isolation, replay reconstruction across deals and world purity. The historical Stage 3H suite passed 17/18 tests. Its existing inheritance check still reports `PROTECTED_BASELINE_CHANGED: src/core/determinism.js`. This experiment leaves the guard and protected file unchanged.
