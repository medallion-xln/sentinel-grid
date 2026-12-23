# Sentinel Grid ASCII v6 candidate vs v5

The v6 candidate updates Cards and Rescue in the local ASCII evaluation. The portable nine-expert v3 weights, partners, opponents, game mechanics and victory conditions are unchanged. This is a controller experiment with no model training or deployment.

## Results

| Population | V5 | V6 | Wins gained | Wins lost |
|---|---:|---:|---:|---:|
| Standard, eight games | 64/72 (88.9%) | 65/72 (90.3%) | 1 | 0 |
| Extra Factory stress cases | 36/36 | 36/36 | 0 | 0 |
| Combined | 100/108 (92.6%) | 101/108 (93.5%) | 1 | 0 |

All 108 fresh v5 runs matched their saved action sequences, final states, recorded metrics and review counts. All 90 cases outside the two target games retained their v5 paths. The standard set gives each game equal weight. The combined set includes 45 Factory cases.

Each target game used nine paired episodes across Advanced, Expert and Extreme. The planner control disables expert review and plays an independent trajectory. Values below are per-episode means except for wins and totals.

| Measure | V5 | V6 planner alone | V6 with review |
|---|---:|---:|---:|
| Cards wins | 2/9 | 1/9 | 2/9 |
| Team score | 10.44 | 11.78 | 12.44 |
| Critical cards lost | 2.56 | 1.33 | 1.11 |
| Errors used | 0.33 | 0.33 | 0.33 |
| Rescue wins | 8/9 | 9/9 | 9/9 |
| Total civilians extracted | 25/27 | 27/27 | 27/27 |
| Mission duration in ticks | 226.33 | 158.67 | 159.56 |
| Total exposure events | 11 | 0 | 1 |

**Cards** improved on all six three-player deals. Both wins came from the unchanged two-player strategy. Expert scores went from 10, 13 and 11 to 14, 14 and 14. Extreme scores went from 12, 11 and 10 to 14, 14 and 15. The three-player target is 16, and Extreme requires three successful deals. The remaining Advanced loss scored 7/10. The game counts score as its primary metric. All seven remaining benchmark losses are in Cards.

**Rescue** recovered Extreme seed 1580875230. V5 alternated between two cells for over 200 turns and lost a civilian at tick 461 with only two extracted. V6 extracted all four by tick 244. Among the eight cases both versions won, mean duration fell from 197 to 149 ticks. All nine v6 missions finished with zero civilian deaths and zero team casualties.

**Expert contribution** was mixed. Review added one Cards win over the new planner alone. Both Rescue variants won all nine games. Review took eight extra ticks across those missions and incurred one extra exposure event.

## Implementation

- [Cards](cards.mjs) keeps v5's clue and play candidates. For three-player games the [forecast model](model.mjs) samples up to 32 compatible hidden hands and draws per decision, increasing to 96 near the end. It compares alternatives on the same samples. It projects two rotations or a bounded endgame countdown, accounts for seat order and likely partner responses, and penalizes losing the last copy needed for a stack. Draws use public copy counts, clue constraints, visible hands, discards and completed stacks. The forecast does not receive the actual deck, private card faces, partner convention or game seed.
- [Rescue](rescue.mjs) remembers visible tiles, sightings and visited positions. It discards outdated sightings, compares reachable search locations by travel cost and expected coverage, and saves supplies for stabilization. When carrying a civilian, it evaluates both extraction sites with a cost for unexplored cells. The first move must enter a known tile or open a visible door. The planner checks nearby patrols across the full in-game area radius before moving.
- [Coordination](controller.mjs) retains v5's advisory safeguards. Prime uses 24 proxy simulations on each reviewed menu. The nine-expert packet can break close calls after sample coverage and Forge checks. The detached harness executes the simulated actions.

## Scope and reproduction

The [episode records](episodes.jsonl) and [summary](results.json) cover 108 v5 episodes, 108 v6 episodes and 18 planner-only controls. All 234 replayed successfully. Development included comparing forecast horizons, payoff weights and scouting strategies on the same three spent seeds per difficulty. These results do not establish performance on unseen games. No holdout or calibration worlds were used.

All 36 focused tests passed, including card conservation, concealed-hand isolation, routing, and state purity checks. The historical Stage 3H suite passed 17/18 tests. Its existing protected-file check reports `PROTECTED_BASELINE_CHANGED: src/core/determinism.js`. The guard and protected files were left intact.

From this directory with Node.js 22.22.2, use an empty directory for scratch logs. The report regenerates the two evidence files in the current directory.

```sh
set -e
out=$(mktemp -d)
node run.mjs "$out" v5
node run.mjs "$out" candidate
node run.mjs "$out" planner
node report.mjs "$out"
node --test benchmark.test.mjs ../ascii-nine-v{3,4,5}/benchmark.test.mjs ../nine-experts-v3/*.test.mjs
node --test ../stage3h-ascii-competence-v1/tests.mjs
```

To run shards in parallel, append a zero-based index and a shared shard count to each run command. Finish every index for each policy before generating the report.
