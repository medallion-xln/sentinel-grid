# Sentinel Grid MoE benchmark · December 13, 2026

The portable nine-expert system added seven ASCII wins. On 384 new relational worlds, following its advice produced 20 better outcomes, 364 ties and no lower returns than Prime. The governed route retained Prime's selections throughout. All work ran in offline simulators with unchanged weights.

[Paired results](results.json) · [Fresh worlds](fresh.jsonl) · [ASCII runs](ascii.jsonl) · [Missed optima](misses.json)

## End-to-end decision quality

| Three-turn worlds | Prime optimal | Governed optimal | Following advice optimal | Better / tied / worse than Prime |
|---|---:|---:|---:|---:|
| Previously recorded | 1,058/1,152 | 1,058/1,152 | 1,146/1,152 | 89 / 1,063 / 0 |
| New | 360/384 (93.75%) | 360/384 | 380/384 (98.96%) | 20 / 364 / 0 |
| Combined | 1,418/1,536 (92.32%) | 1,418/1,536 | 1,526/1,536 (99.35%) | 109 / 1,427 / 0 |

An optimal episode reaches the highest net utility among 136 legal sequences. A higher return can still fall short of the optimum. On the 161 new worlds where intervening could improve on holding, advice reached 157 optima and Prime reached 137. Mean net utility on all new worlds rose from 0.38819 to 0.41969, a paired gain of 0.03151 with a 95% group bootstrap interval of 0.01534 to 0.05078.

The [existing evaluator](../nine-experts-v3/evaluate.mjs) reproduced the three archived populations. The [fresh run](fresh.mjs) used the same 96 topology/profile groups, four examples each starting at variant 15,000,000. Public initial-state hashes were checked against the three archived sets, development populations and the training range. These are new instances from familiar synthetic problem families. The nine-expert v3 bundle is shared with ASCII v8. The ASCII game planners are specific to the game benchmark.

Each policy started with independent state and memory. The [protocol](../end-to-end-v1/protocol.json) assigns 24 Prime simulations per turn. Only the detached harness followed the proposed moves in the advice comparison. The governed route selected Prime's action on all 4,608 turns. The standalone module reproduced the advisory source trace. The evaluators checked 208,896 legal terminal sequences across all worlds.

### Four new misses

The [post-run analysis](misses.mjs) identifies the first choice that made the optimum unattainable. Prime and advice earned identical utility in all four new misses.

| Variant | Turn | Review status | Utility shortfall |
|---|---:|---|---:|
| 15000205 | 1 | Incomplete search | 0.052580 |
| 15000222 | 1 | No funded plan | 0.035103 |
| 15000286 | 2 | Positive immediate return | 0.439902 |
| 15000768 | 2 | Positive immediate return | 0.003460 |

The largest shortfall came from a nested bottleneck on turn two. Evaluating what the last move can still deliver before accepting an immediate gain is the clearest follow-up to test.

## ASCII v8 paired runs

| Development population | Review off | Review on | Wins gained / lost |
|---|---:|---:|---:|
| Cards | 1/9 | 5/9 | 4 / 0 |
| Pong | 6/9 | 9/9 | 3 / 0 |
| Six other standard games | 54/54 | 54/54 | 0 / 0 |
| Standard subtotal | 61/72 | 68/72 | 7 / 0 |
| Extra Factory stress | 36/36 | 36/36 | 0 / 0 |
| Combined | 97/108 (89.81%) | 104/108 (96.30%) | 7 / 0 |

The [paired runner](ascii.mjs) turns off expert review for the Cards, Pong, Racing, Roguelike and Rescue planners. Factory, Platformer and Fighter use their underlying native policy as the control. The reviewed run matched all saved v8 paths and final states. All 216 runs replayed, with 3,575 reviews and zero catastrophic outcomes. Four Cards losses remain, including an Extreme run that scored 16, 16 and 15 over three deals. The ASCII seeds were used in development. Their results measure regression performance.

## Verification

All 27 focused MoE and baseline tests passed under Node 22.22.2. From this directory, verify the saved comparisons and rerun the original populations.

```sh
set -e
node report.mjs
node misses.mjs | diff - misses.json
node ../nine-experts-v3/evaluate.mjs --verify
node --test ../nine-experts-v3/*.test.mjs ../nine-experts-v2/collaboration.test.mjs ../nine-experts-v1/nine.test.mjs ../end-to-end-v1/baseline.test.mjs ../combined-experts-v1/combined.test.mjs
```

To repeat the paired ASCII runs and fresh population without overwriting saved evidence, use a temporary sibling directory for the scripts and new results.

```sh
set -e
run=$(mktemp -d ../moe-repeat.XXXXXX)
cp ./*.mjs "$run/"
cd "$run"
out=$(mktemp -d)
node ascii.mjs "$out"
node fresh.mjs "$out"
node report.mjs "$out"
node misses.mjs > misses.json
diff ../moe-benchmark-v8/results.json results.json
```
