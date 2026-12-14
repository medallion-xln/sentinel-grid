# Combined experts — paired development benchmark

The combined proposal matched an optimal action in 3,779 of 4,096 synthetic worlds. It gained **4.37 percentage points** over the adopted mixture proposal and **4.13 points** over the portable scorer. Prime retained all 4,096 supplied actions under R0. This experiment measures advice quality, with no live-game improvement claimed.

[Runtime guide](bundle/README.md) · [Experiment settings](protocol.json) · [Full results](result.json) · [Group breakdown](groups.json)

## Results

| Proposal | Optimal | Accuracy | Mean normalized regret ↓ | Regret ≥ 0.5 ↓ |
|---|---:|---:|---:|---:|
| HOLD | 2,476 | 60.45% | 0.3330 | 1,456 |
| Local value proxy | 1,148 | 28.03% | 0.4352 | 1,753 |
| Existing experimental mixture | 3,600 | 87.89% | 0.0769 | 312 |
| Portable scorer | 3,610 | 88.13% | 0.0555 | 215 |
| Combined selector | 3,779 | 92.26% | 0.0430 | 171 |

The primary baseline is the existing experimental mixture's proposal. The local value/cost proxy supplies the R0 action, following the original mixture experiment. This does not measure SDK Prime search strength. A separate SDK contract test verifies real Prime ownership, action and menu binding.

- Compared with the existing proposal, utility improved 259 times, decreased 70 times and tied 3,767 times. The combined proposal corrected 237 mistakes and broke 58 previously optimal choices. Accuracy increased in 41 groups, tied in 6 and decreased in 7. DIAMOND / RISK_DOMINATED fell from 79 to 77 correct out of 83.
- Compared with portable alone, utility improved 270 times, decreased 98 times and tied 3,728 times.
- Group bootstrap 95% intervals for accuracy gains were +3.16 to +5.64 points over existing and +2.45 to +6.06 over portable. The corresponding intervals for normalized regret reduction were 0.0254–0.0432 and 0.0032–0.0235. Each of 10,000 paired replicates resamples whole topology/profile groups and recomputes row-weighted differences.
- Across the three groups excluded from both component fits, tuning and calibration, combined got 204/220 (92.73%), existing 197/220 (89.55%) and portable 193/220 (87.73%). These are new variants of previously studied groups. Three groups give limited evidence about generalization.
- Median local inference took 0.56 ms combined and 0.34 ms existing. The 95th percentiles were 0.92 ms and 0.60 ms. These are single-run Node measurements on an Apple Silicon Mac with alternating order and the first 64 measurements discarded. They include the full portable review and exclude corpus generation, simulator labels and Prime search.

## Integration and boundaries

The public experimental mixture runs its unchanged joint ranker over Nexus 2L.13 and 2L.17, local value, risk, cost and relational features. The portable Archimedes scorer runs its own 24 trees. A logistic selector compares the two proposed actions using rank margins, scores and action types. It keeps the original proposal on a portable tie or failed consistency check. On the test set there were 3,398 agreements, 2 portable ties, 367 disagreements resolved toward existing and 329 toward portable. No tuning was performed on the comparison sample.

Alexandria retrieves earlier menu and score signatures. History controls which checks Forge runs. Forge checks reversed scoring and, where requested, exact replay. Picasso renders portable scores and prior agreement as SVG. These review functions do not receive outcome labels. Removing history or reversing menu order changed zero combined proposals in a separate 4,096-case check. Oracle abstains without temporal data and an action mapping. Vanguard, Horizon and the workstation generative models are outside this static domain. The browser module matched the Node source output on every case in Node. No browser, PHP server or live ZekNova latency was measured.

## Reproduction

Run from this directory with Node 22. The build-only dependencies are pinned. The source and bundled module provide the same comparePublic and recommend entry points. The artifact does not enable dispatch, mutation or automatic learning.

```sh
npm ci --ignore-scripts
node fit.mjs
node build.mjs
node evaluate.mjs
node --test combined.test.mjs
node bundle/example.mjs
```

The offline trainer uses 4,096 DISCOVERY worlds starting at variant 7,000,000 in 42 groups both components trained on. The 707 disagreements with distinct utility provide binary labels for the selector. Evaluation starts at variant 8,000,000 in the other 54 groups. Thus these groups are disjoint from the selector fit but individual components have seen some group types. No Stage 3I sealed samples are used. IDs are remapped before inference. Only the evaluator sees simulated utilities. The normalized regret is (best minus proposed utility) divided by the menu's utility range, with zero for a constant menu. Equal best values count as correct. The standalone portable diagnostic uses HOLD on ties.

The selector and module rebuilt byte for byte. result.json includes a digest of all paired decisions and scores. Elapsed times can vary. This is a development comparison under the existing checkout. Historical source-freeze discrepancies remain separate and no certification was changed.
