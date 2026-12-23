# Sentinel Grid ASCII candidate v4 vs v3

This candidate changes three game controllers and their use of the existing portable nine-expert v3 bundle. The name v4 refers to the ASCII experiment. The weights, game rules, opponents, partner policies, success thresholds and advisory authority are unchanged. Nothing is deployed.

## Paired results

| Population | V3 | Candidate | Gained | Lost |
|---|---:|---:|---:|---:|
| Standard, eight games | 41/72 (56.9%) | 54/72 (75.0%) | 13 | 0 |
| Extra Factory stress cases | 36/36 | 36/36 | 0 | 0 |
| Combined | 77/108 (71.3%) | 90/108 (83.3%) | 13 | 0 |

All 108 fresh v3 trajectories reproduced the saved action and final state hashes. All 81 cases outside the three target games used the previous controller and retained identical trajectories. The six native catastrophe flags in the v3 runs fell to zero. Factory accounts for 45 of the 108 cases, so the standard set is the clearest comparison across games.

### What expert review added

Each target game used nine paired cases across three difficulties. A separate run of each new planner with review disabled isolates the effect of expert collaboration. These are means except for the success counts.

| Measure | V3 | New planner alone | Planner with review |
|---|---:|---:|---:|
| Racing successes | 2/9 | 9/9 | 9/9 |
| Racing ticks per episode | 2,615.33 | 1,992.89 | 1,994.67 |
| Racing car contacts reported by kernel | 2.56 | 2.56 | 3.00 |
| Roguelike successes | 3/9 | 9/9 | 9/9 |
| Roguelike damage | 149.89 | 98.00 | 89.33 |
| Roguelike traps hit | 2.89 | 0.33 | 0.11 |
| Roguelike ticks per episode | 236.67 | 352.22 | 286.56 |
| Cards successes | 0/9 | 0/9 | 0/9 |
| Cards team score | 6.78 | 9.22 | 9.33 |
| Cards critical losses | 5.00 | 3.00 | 2.78 |
| Cards errors used | 0.00 | 0.33 | 0.33 |

The planners accounted for all 13 additional wins. Expert review changed 490 decisions across 2,645 reviews on the three target games. It shortened successful Roguelike campaigns and reduced damage relative to the planner alone. V3's shorter average included six early failures. In Racing, review cost 1.78 ticks per episode on average and contacts increased. All 15 individual races, including the three-race Extreme events, finished first with zero barrier hits and zero off-track ticks in the candidate.

Cards improved in eight games relative to v3. Expert difficulty seed 1580859392 declined from 11 to 10. Review gained one point in total over the planner alone across nine games, with two improvements and two regressions. The team still missed every target. The largest loss from review was on Advanced seed 1580859392, where the score fell from seven to four. A useful next test is whether a partner can actually act on a clue before the team runs out of clues.

## How it works

- [Cards](cards.mjs) counts joint assignments of the remaining physical cards to concealed slots using a bitmask. It compares playing, discarding and giving a clue using public evidence. Partner beliefs use an approximation based on expected visible copies. The planner remembers clue conventions, values follow-up plays, protects last copies and restricts speculative plays when only one error remains.
- [Racing](racing.mjs) evaluates steering and speed together with the published vehicle dynamics over a rolling 10 or 19 ticks. It keeps up to 12 distinct states per step, estimates wet grip from observed motion, projects nearby traffic, and penalizes edge drift and insufficient braking room. A negative starting position is translated with the visible preview so the physics model samples the correct segment.
- [Roguelike](roguelike.mjs) remembers explored tiles, observed items, traps and periodic hazards within a level. It compares routes to reachable frontiers and objectives, evaluates projected arrival risk, inspects uncertain tiles and budgets potion detours. Coordinates and review history reset at level transitions.
- [Expert coordination](controller.mjs) sends up to three legal alternatives to the v3 bundle when the planner has a genuine choice. Prime samples immediate utility with 24 simulations. The public graph encodes future value and risk. The controller combines the proposal and the nine-expert score after subtracting the sampled immediate return. A bounded tie-break keeps the learned preference from outweighing large differences in planned utility. Forge checks and complete sampling gate the vote. Alexandria history and Oracle signals are scoped to short sequences of related reviews. The model retains R0 authority. The harness applies simulated choices only.

## Verification and scope

The [paired episodes](episodes.jsonl) and [summary](results.json) cover 108 v3 runs, 108 candidate runs and 27 planner-only controls. All 243 verified by replay. The original harness checked each offered action and the test suite reran a full episode per target game with state purity checks. The only change to the earlier ASCII controller was exporting its existing proxy adapter, view and observer ID for reuse.

These are development results. We used the same three spent seeds for diagnosis, development and comparison. No holdout was evaluated. The historical Stage 3H suite passed 17/18 tests. The existing protected-file check still reports `PROTECTED_BASELINE_CHANGED: src/core/determinism.js`. No protective check was relaxed.

### Reproduce

From this directory with Node.js 22.22.2, use an empty scratch directory for the full logs. The report regenerates the two evidence files in the current directory.

```sh
set -e
out=$(mktemp -d)
node run.mjs "$out" v3
node run.mjs "$out" candidate
node run.mjs "$out" planner
node report.mjs "$out"
node --test benchmark.test.mjs ../ascii-nine-v3/benchmark.test.mjs ../nine-experts-v3/*.test.mjs
node --test ../stage3h-ascii-competence-v1/tests.mjs
```

For parallel runs, append a zero-based shard index and shard count to each run command. Use all indices for every arm before running the report.
