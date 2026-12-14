# Sentinel Grid ASCII v5 candidate

This local experiment changes the Cards and Pong planners and how their choices reach the existing nine-expert reviewer. It keeps the v4 benchmark, the portable v3 model weights, partners, opponents, time limits and scoring rules fixed. There is no deployment or model training.

## Full comparison with v4

| Population | V4 | V5 | Wins gained | Wins lost |
|---|---:|---:|---:|---:|
| Eight games, standard conditions | 54/72 (75.0%) | 64/72 (88.9%) | 10 | 0 |
| Extra Factory stress cases | 36/36 | 36/36 | 0 | 0 |
| All episodes | 90/108 (83.3%) | 100/108 (92.6%) | 10 | 0 |

All 108 fresh v4 runs reproduced their saved action sequences, final states, recorded metrics and review counts. The 90 cases outside Cards and Pong preserved their v4 paths. Platformer, Fighter, Racing, Factory and Roguelike each remained at 9/9 standard wins. Rescue remained at 8/9. Neither version triggered the kernel's catastrophic failure flag.

The standard comparison gives each game equal weight. The combined comparison includes 45 Factory cases. The extra cases reuse the three development seeds under delayed, partial, missing and mirrored conditions.

## Planner and expert contributions

The two target games each have nine episodes across Advanced, Expert and Extreme difficulty. The control disables expert review while running the new planners. Each policy plays its own trajectory.

| Metric | V4 | V5 planners alone | V5 with review |
|---|---:|---:|---:|
| Pong wins | 1/9 | 6/9 | 9/9 |
| Mean Pong score difference | −2.11 | +6.33 | +6.78 |
| Pong misses per game | 5.11 | 0.11 | 0.22 |
| Cards wins | 0/9 | 1/9 | 2/9 |
| Mean Cards team score | 9.33 | 9.67 | 10.44 |
| Critical cards lost per game | 2.78 | 3.11 | 2.56 |
| Errors used per Cards game | 0.33 | 0.44 | 0.33 |

Expert review changed 101 of 465 reviewed Pong moves and 12 of 145 reviewed Cards moves. Compared with the new planners alone, review gained three Pong wins and one Cards win. It also reduced the primary score in one episode of each game. The planner-only Pong timeouts counted as failures even when the player was ahead.

Against v4, Pong improved its score difference in all nine cases. Cards improved three scores and tied six. Both Cards wins were on Advanced. The remaining Advanced deal scored 7/10, and all six Expert and Extreme deals fell short of the 16-point goal. On Extreme a win also requires completing all three deals.

## Implementation

- [Pong](pong.mjs) tracks balls separately, aligns delayed samples with visible bounce and contact events, and fits the incoming trajectory with decaying spin. It considers up to six ticks of paddle acceleration and accounts for a second ball. Shot placement is evaluated at several plausible contact heights. During long rallies against the adaptive opponent it varies the target. This adjustment was selected during development after applying it to all opponents cost two wins.
- [Cards](cards.mjs) builds on the v4 joint hand beliefs. It enumerates assignments compatible with visible copies and clue history, then estimates which assignments would explain a partner's choice among legal hints. That inference is discounted for older hints. The planner distinguishes newly informed slots, waits for two stalled turns per player before relaxing the play threshold under low clues, and gives the last scoring opportunity priority when the team can afford an error. It never reads the concealed card identities or withheld partner style.
- [Controller](controller.mjs) uses the v4 arbitration rule, with 24 Prime simulations per reviewed shortlist. Forge checks and complete sampling gate expert advice. Pong only submits close alternatives and updates velocity from the committed move. Cards resets memory between deals. The reviewer retains R0 authority. All moves are applied only by the detached simulation.

## Verification and limits

[Paired evidence](episodes.jsonl) and [summary statistics](results.json) cover 108 v4 episodes, 108 v5 episodes and 18 planner-only controls. All 234 runs completed and replayed. The focused tests passed 28/28, including full Cards and Pong episodes with native state purity checks. The separate historical Stage 3H suite passed 17/18. Its existing protected-file check reports `PROTECTED_BASELINE_CHANGED: src/core/determinism.js`. The guard and protected files were left unchanged.

The same three development seeds were used for diagnosis, policy refinement and comparison. These results are exploratory. No holdout or calibration seeds were used.

## Reproduce

Run from this directory with Node.js 22.22.2. Use an empty directory for scratch logs. The report regenerates the evidence files here.

```sh
set -e
out=$(mktemp -d)
node run.mjs "$out" v4
node run.mjs "$out" candidate
node run.mjs "$out" planner
node report.mjs "$out"
node --test benchmark.test.mjs ../ascii-nine-v4/benchmark.test.mjs ../ascii-nine-v3/benchmark.test.mjs ../nine-experts-v3/*.test.mjs
node --test ../stage3h-ascii-competence-v1/tests.mjs
```

For parallel execution, append an index and count to each run command. Use all zero-based indices with the same count and log directory for each policy. Wait for every worker before generating the report.
