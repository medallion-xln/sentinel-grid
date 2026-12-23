# Nine experts on the end-to-end baseline

Prime retained all 1,152 selected actions. Following the nine-expert advice in a separate simulation improved on the previous advice by 30 optimal episodes, but fell six short of Prime. **Keep Prime in control.** No live selection, training, dispatch or deployment changed.

[Runtime](index.mjs) · [Standalone module](bundle/nine.mjs) · [Paired results](result.json) · [Trajectories](episodes.jsonl) · [Regressions and timings](diagnostics.json) · [Frozen benchmark](../end-to-end-v1/README.md)

## What changed

The new entry point wraps the existing [combined review](../combined-experts-v1/index.mjs). Its original fields and frozen expert statuses are unchanged. One Nexus role includes both relational scorers. Prime runs root PUCT, Nexus and Archimedes supply proposals, Alexandria carries episode memory, Forge checks order and replay, and Picasso renders the SVG. Oracle, Vanguard and Horizon contribute to the new review under `result.nine`. The historical inner Oracle abstention describes the earlier mixture only.

- Oracle measures actual menu size, mean availability and mean risk over time. It abstained for the first two turns of each episode (768 decisions). On the last turn it had enough history in 384 episodes. Repeated observations reduced the advisory adjustment in 313 cases.
- Vanguard uses a compact AZL Scout with 579 parameters to estimate immediate gains and the probability of a positive action return.
- Horizon uses a compact AZL Strategist with 1,780 parameters. It estimates optimal continuation membership, current return and the loss relative to the best attainable continuation. Its current-return head is an auxiliary training target.
- Both learned models scored the same 6,393 candidates on 1,123 governed turns. On 29 turns Prime had not sampled every action within its budget, so the review fell back to Prime. The advisory choice differed from Prime on 11 governed turns. These counts describe the governed path only.

The original colony weights do not match this action format. [Training](train.mjs) derives smaller residual networks from the repository's AZL factories and fits them from seeded initialization on 16,919 examples per model. The 1,024 DISCOVERY variants 10,000,000 through 10,001,023 exclude initial states in the benchmark by hash. Training uses a mix of exploratory and optimal prefixes, with exhaustive continuations restricted to training worlds. Inputs use public relational features. Horizon also sees turn and one-step sampled rewards. Inference uses Prime's existing samples with no extra simulation calls. No variant IDs, optimal labels or terminal tables enter either network at inference.

The scoring rule in [index.mjs](index.mjs) is an experimental design choice. In micro-units it starts with each sampled immediate return, adds 20,000 for the previous combined proposal, adds 10,000 times Vanguard's probability plus value, and adds 30,000 times Horizon's probability plus 200,000 times its nonpositive session estimate. Oracle scales the combined adjustment by one minus the repeated-frame fraction when history suffices. Ties revert to Prime. The coefficients are fixed heuristics. The matched control keeps the sampled returns and previous proposal bonus, with all three new contributions removed.

## Paired offline results

Each arm started with independent state and empty memory on the same 384 worlds across 96 topology/profile groups. Each episode lasted three turns with 24 simulations per decision. The evaluator checked all 52,224 legal paths after the policies ran. Optimal includes ties. The module reproduced all 1,152 source advice traces. These familiar synthetic tasks measure the portable roles. They do not establish live-game performance or test workstation model services.

| Policy followed | Optimal | Rate | Mean net utility | Mean normalized regret | Below HOLD |
|---|---:|---:|---:|---:|---:|
| Frozen governed baseline | 361 | 94.01% | 0.400884 | 0.041203 | 0 |
| Nine with Prime selecting | 361 | 94.01% | 0.400884 | 0.041203 | 0 |
| Previous combined advice | 325 | 84.64% | 0.364479 | 0.074648 | 8 |
| Matched control without all three | 351 | 91.41% | 0.395426 | 0.045587 | 2 |
| Advice without Oracle | 353 | 91.93% | 0.397793 | 0.044284 | 1 |
| Advice without Vanguard | 354 | 92.19% | 0.395476 | 0.045073 | 0 |
| Advice without Horizon | 351 | 91.41% | 0.395347 | 0.046249 | 4 |
| **Nine-expert advice** | **355** | **92.45%** | **0.397856** | **0.044017** | **1** |

- Against prior advice, utility rose in 35 episodes, fell in one and tied in 348. Mean gain was 0.03338 with a 95% grouped bootstrap interval of [0.01764, 0.05113].
- Against the matched control, utility rose in eight episodes, fell in three and tied in 373. The incremental gain of 0.00243 has a 95% interval of [−0.00015, 0.00735]. This leaves the benefit of the three added experts uncertain. The intervals use the frozen protocol's 10,000 paired group resamples.
- Against Prime, advice lost utility seven times, tied 377 times and never won. It was optimal in 130 of the 159 worlds where intervention could help, versus Prime's 136. In variant 9000268, advice chose HOLD twice before reinforcing. Prime reinforced on the first two turns. Missing the second reinforcement cost 1.074205 units, 92.4% of the total deficit. [Diagnostics](diagnostics.json) lists the first divergence in each loss.
- Alternating the order of six and nine experts on identical Prime states gave median recommendation times of 4.66 and 4.84 ms, with p95 of 6.06 and 6.37 ms. This single Node 22 arm64 run excluded the first eight episodes, assertions, transitions and history serialization. The separate portable advice replay had a 6.91 ms median.

## Use and reproduction

Use Node 22 or an ES2022 host with structuredClone, atob and TextEncoder. Keep the [license](bundle/LICENSE-noble.txt) with the 121,402-byte ES module. It embeds the weights and needs the caller's compatible deterministic three-turn relational SDK adapter, public projection and seed. The application owns simulation and episode boundaries. Start a fresh history for each episode.

```js
import { recommend } from './bundle/nine.mjs';
const history = [];
function inspect(options) {
  const result = recommend(options, history);
  history.push(result.nine.memory);
  return { selected: result.selectedAction, advice: result.nine.proposedActionId };
}
```

From this directory, run the following commands to test and verify the recorded evidence. Verification never overwrites the saved baseline or candidate. The diagnostics command prints a new timing sample.

```sh
node --test nine.test.mjs ../end-to-end-v1/baseline.test.mjs
node ../end-to-end-v1/run.mjs --verify
node train.mjs --verify
node evaluate.mjs --verify
node diagnose.mjs
```

For a new version, work in a separate directory. Run `npm ci --prefix ../combined-experts-v1` if build dependencies are absent. Run `node prepare.mjs` to wrap the repository AZL sources in an isolated namespace, `node train.mjs` to fit weights, and `node build.mjs` to package them. Only a fresh directory without candidate evidence accepts `node evaluate.mjs --record`. Retain this version for comparison and use fresh worlds for any subsequent tuning.
