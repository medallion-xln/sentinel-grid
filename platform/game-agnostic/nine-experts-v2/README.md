# Nine experts, second collaboration benchmark

The revised advice reached the optimum on **374 of 384** original episodes. It matched Prime on six of the seven prior losses and beat Prime on the seventh. On a separate set of 384 new worlds it reached **371 optima**. Prime still owns every governed decision under R0. All changes are confined to the offline advice layer.

[Results](result.json) · [Seven loss replays](losses.json) · [Original trajectories](episodes.jsonl) · [Fresh trajectories](fresh.jsonl) · [Latency](latency.json) · [Portable ES module](bundle/nine.mjs)

## What went wrong

The old advice combined sampled immediate return with a 20,000-unit bonus for the existing proposal and predictions from Vanguard and Horizon. In each loss the adjustment outweighed a better sampled return. The bonus favored the losing choice in six cases. The first disagreement sometimes left the optimal outcome reachable. To distinguish a poor ranking from a missed follow-up, [the diagnostic](diagnose.mjs) evaluated the best possible continuation after each recorded move. Amounts in this table are integer micro-units.

| Variant | First divergence | What caused the loss | Prime | Old advice | Revised advice |
|---|---|---|---:|---:|---:|
| 9000121 | Turn 1 | The proposal bonus and both models favored RESTORE. BYPASS immediately paid 12,690 more. | 13,845 | 1,155 | 13,845 |
| 9000161 | Turn 2 | RESTORE still allowed the full payoff. A final HOLD then skipped BYPASS. The revision takes BYPASS first and completes both actions. | 1,136,935 | 1,113,710 | 1,136,935 |
| 9000162 | Turn 3 | The proposal bonus and Horizon favored HOLD despite a terminal BYPASS gain of 25,164. | 1,174,229 | 1,149,065 | 1,174,229 |
| 9000168 | Turn 2 | Horizon favored RESTORE by 18,706 score units. The measured return favored BYPASS by 7,015. Neither option had the proposal bonus. | 1,168,467 | 1,161,452 | 1,168,467 |
| 9000187 | Turn 3 | The proposal bonus and Vanguard favored RESTORE over a more valuable BYPASS. | 1,784,756 | 1,769,442 | 1,784,756 |
| 9000268 | Turn 1 | The proposal bonus outweighed both models and the first reinforcement gain. A second HOLD left only one turn for two reinforcements. | 1,082,873 | 8,668 | 1,082,873 |
| 9000272 | Turn 1 | RESTORE incurred a cost, then two HOLDs abandoned the objective. The revision completes RESTORE, BYPASS and REINFORCE. | 0 | −5,177 | 777,465 |

The largest loss accounted for 92.4% of the old net deficit. In 9000272, the first action was useful only with follow-through. Simply following Prime on every disagreement would have missed that payoff.

## Coordination rule

[The new entry point](index.mjs) wraps the unchanged [first nine-expert version](../nine-experts-v1/index.mjs) and retains the trained weights. No benchmark IDs, future rewards or outcome tables enter inference.

1. Use Prime's existing 24 single-step samples. Incomplete coverage or a failed Forge check keeps Prime's choice. On the last turn or when a positive immediate return exists, choose the highest sampled return. Use the former expert score to order equal returns.
2. When nothing pays immediately, [resolve public prerequisites](plans.mjs). Track minimal sets of legal repairs for availability, capacity, upstream dependencies and substitutes. A shared repair counts once. Require enough turns, a previously unavailable objective and a positive margin after all repair costs and a conservative allowance for conflicts. Ignore uncertain future support. Skip planning when inhibitors can disable suppliers.
3. Prefer the highest-margin plan. The original combined advice, Vanguard and Horizon order the actions within a plan. Oracle has sufficient history only on the final turn, where its discount can affect tie-breaking. Carry the plan alongside Alexandria's observation record and recheck it against the next menu. A remembered plan only breaks ties among feasible alternatives. No extra simulator calls are made. Picasso's review output is preserved.

The plan margin applies to a complete set of repairs. The team reevaluates every turn and can change course. This heuristic does not guarantee global optimality. The expert predictions no longer override known positive or final returns.

## End-to-end evidence

| Simulated policy | Original optimal | Mean net | Mean regret | Fresh optimal | Mean net | Mean regret |
|---|---:|---:|---:|---:|---:|---:|
| Prime / governed | 361 (94.01%) | 0.400884 | 0.041203 | 350 (91.15%) | 0.393576 | 0.056177 |
| Previous advice | 355 (92.45%) | 0.397856 | 0.044017 | 347 (90.36%) | 0.389138 | 0.059129 |
| Revised advice with plan choices replaced by Prime | 361 (94.01%) | 0.400884 | 0.041203 | 351 (91.41%) | 0.393688 | 0.056125 |
| **Revised advice** | **374 (97.40%)** | **0.427916** | **0.015869** | **371 (96.61%)** | **0.428789** | **0.018504** |

- Compared with Prime, utility increased in 13 original episodes and tied in 371. On fresh worlds it increased in 21 and tied in 363. Mean gains were 0.02703 and 0.03521. The 95% intervals were [0.01201, 0.04526] and [0.02106, 0.05116] using the baseline's 10,000 paired group resamples.
- Compared with previous advice, utility increased in 19 original and 24 fresh episodes, with no losses. Replacing plan choices with Prime removed 13 and 20 wins respectively. The evidence supports the coordination rule. It does not isolate the value of any one model.
- On worlds where intervening could help, the revision reached 149/159 original and 149/162 fresh optima. Across both sets 23 misses remained. Eighteen contained an inhibiting relation, which disables the conservative planner. That association alone does not establish causation. Other limitations include incomplete sampling, conservative capacity assumptions and taking immediate gains that can crowd out longer plans.
- Original median recommendation latency was 4.97 ms for v1, 5.06 ms for v2 and 7.08 ms for bundled v2. These single-run Node measurements rotate arm order and omit the first eight episodes and validation work. They include Prime search.

The frozen [end-to-end protocol](../end-to-end-v1/protocol.json) uses three turns, 96 groups and four worlds per group. The original worlds were used for diagnosis. [Development](development.json) used two worlds per group starting at variant 11,000,000. The independent fresh check started at 12,000,000 after the rule was fixed. Both sets use the same synthetic generator. Initial state hashes are checked for overlap across the two evaluations, development and the v1 Scout/Strategist training population.

Each policy starts with a separate world and empty memory. After every branch finishes, the evaluator checks all 136 legal terminal paths per world. It verifies original v1 and Prime paths against saved records, compares every governed Prime packet hash and transition with Prime alone, and checks portable and source advice traces on all 2,304 decisions. The live server and the frozen artifacts are unchanged.

## Run locally

From this directory on Node 22, the following commands verify both generations and rerun the fixed comparisons.

```sh
node ../end-to-end-v1/run.mjs --verify
node --test collaboration.test.mjs ../nine-experts-v1/nine.test.mjs ../end-to-end-v1/baseline.test.mjs ../combined-experts-v1/combined.test.mjs
node diagnose.mjs
node develop.mjs
node evaluate.mjs --verify
```

The diagnostics and development commands print JSON. Verification checks deterministic evidence and excludes timings. Recording refuses to overwrite evidence. To rebuild the 124,619-byte module, install the sibling build dependencies with `npm ci --prefix ../combined-experts-v1` if needed, then run `node build.mjs`. Keep [the license](bundle/LICENSE-noble.txt) alongside the bundle.

Use the same relational SDK options and per-episode history as v1. The proposal is advisory only. Store the returned memory after each review and reset it at episode boundaries.

```js
import { recommend } from './bundle/nine.mjs';
const history = [];
function inspect(options) {
  const { selectedAction, nine } = recommend(options, history);
  history.push(nine.memory);
  return { selectedAction, advice: nine.proposedActionId, plan: nine.plan, status: nine.status };
}
```
