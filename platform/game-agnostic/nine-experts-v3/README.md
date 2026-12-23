# Nine experts v3 — inhibitor-aware repairs

This is a separate offline candidate for the three-turn relational SDK. Prime retains all R0 selections. No weights, frozen baselines, live services or search budgets changed. [Source](index.mjs) · [Standalone module](bundle/nine.mjs) · [Results](result.json) · [Timing](latency.json) · [23-case replay](diagnostics.json)

## Decision rule

[The coordinator](review.mjs) runs v2 once and reopens only its `NO_FUNDED_PLAN` fallback. Existing funded plans, positive immediate choices, final turns, incomplete searches and failed Forge checks retain the original handling.

1. [Screening](inhibitors.mjs) asks the v2 dependency planner for candidate sets without applying the global inhibition veto or deducting costs yet. Zero-value amplifiers can be proposed because they may increase delivery elsewhere. Only the original, unmodified public graph is used for certification.
2. For every subset of a candidate's two or three one-use repairs, propagate possible delivery without inhibition, then guaranteed delivery with all possibly active inhibitors charged at once. Include dependencies, substitutes and capacity support in both passes. A subset represents all orders reaching the same repairs. Reject uncertainty, loss of an active supplier at any intermediate step, or a target whose activation cannot be established.
3. Count newly delivered objectives and newly active amplification. Deduct all intervention costs and newly activated conflicts. Avoid relying on potential risk reductions. Require a positive margin for the completed plan. This conservative check can reject feasible opportunities, including cases with unresolved feedback.
4. Preserve the original score order among eligible actions. Keep the remaining action IDs with the Alexandria record. A previous plan only breaks ties after the current menu and graph have been checked again. The plan describes advice and does not bind the caller to follow it.

Each recommendation still uses 24 Prime simulations. The planner uses public attributes and relations, with no simulator calls or terminal return table. The [evaluator](evaluate.mjs) separately checks all 136 legal terminal sequences after each world's independent branches finish. The v3 bundle runs without local model files or an inference backend.

## Prior failures

The [diagnostic script](diagnose.mjs) records menus, samples, expert preferences, rejected candidates, chosen actions and the best continuation still attainable after each choice. It locates the first turn that ruled out every optimal finish. The original shortfall across 23 episodes was 12.566229 utility units.

| v2 decision | Cases | Recovered optima |
|---|---:|---:|
| Skipped because an inhibitor was present | 17 | 17 |
| No funded plan without inhibitors | 2 | 2 |
| Chose a positive immediate return | 3 | 0 |
| Incomplete sampling | 1 | 0 |

The inhibitor-only rule recovered 16 of the 17 skipped cases. In 12000322, a zero-value repair enabled amplification worth 186,328 micro-units against 119,348 in costs. The joint fix recognized the 66,980 margin. In 9000076 and 12000328, v2 charged conflicts that the repairs never activated.

The four remaining known misses are 9000595 (incomplete sampling) and 12000019, 12000073 and 12000676 (positive immediate return). They require separate decisions about sample coverage and longer-term tradeoffs. The current change intentionally keeps those rules stable.

## End-to-end results

The [development run](development.json) used 192 separate worlds beginning at variant 13,000,000. The two known regression sets reproduce the [v2 reference](../nine-experts-v2/result.json). The unseen population begins at 14,000,000, with four worlds per topology/profile group. The evaluator checks initial-state hashes across all three sets, development and the Scout/Strategist training range. Each arm starts with independent state and empty memory.

| Policy | [Original](original.jsonl) | [Second known set](second.jsonl) | [Unseen](unseen.jsonl) |
|---|---:|---:|---:|
| Prime / governed | 361/384 | 350/384 | 347/384 |
| v2 advice | 374/384 | 371/384 | 374/384 |
| Inhibitor handling only | 382/384 | 379/384 | 382/384 |
| Local margin only | 375/384 | 372/384 | 374/384 |
| **v3 advice** | **383/384** | **381/384** | **382/384** |

The two controls isolate the revised inhibition checks with the old cost rule and the revised margin with v2's inhibitor veto. On unseen worlds, v3 improved utility eight times, tied v2 in 376 and lost none. Mean gain was 0.01465 with a 95% interval of [0.00568, 0.02531] under 10,000 paired group resamples. The inhibitor-only arm achieved the same returns there. The additional margin rule helped on the known worlds only. Mean normalized regret on unseen worlds fell from 0.013885 to 0.000615.

All 34 prior wins over Prime and all seven earlier recoveries were retained. No episode lost utility against Prime or v2 in any of the three sets. Two unseen episodes still missed the optimum. Variant 14000057 fell back to Prime because search coverage was incomplete. Variant 14000349 selected a profitable v2 plan that ruled out a more valuable sequence. These synthetic results do not establish live performance.

The recorded run verified 3,456 governed Prime transitions and 3,456 source/bundle advisory traces. Median recommendation time on unseen worlds was 4.674 ms for v2 and 4.675 ms for v3. The 95th percentiles were 6.292 and 6.313 ms. The largest p95 increase on any set was 1.15%. These are single-run Node measurements with alternating arm order, excluding the first eight episodes per set, checks and detached transitions. See [latency.json](latency.json) for separate standalone bundle timings.

## Reproduction and use

Run from this directory on Node 22. The test suite covers supplier loss during intermediate steps, feedback, support, conflict costs, action reuse, revalidation, all prior losses, and paired statistics.

```sh
node --test *.test.mjs ../nine-experts-v2/collaboration.test.mjs ../nine-experts-v1/nine.test.mjs ../end-to-end-v1/baseline.test.mjs ../combined-experts-v1/combined.test.mjs
node develop.mjs
node diagnose.mjs
node evaluate.mjs --verify
```

Development and diagnosis print JSON. Verification reruns the fixed comparisons and checks deterministic artifacts. Timing is excluded. Recording refuses to overwrite evidence. To rebuild, install the sibling build dependencies with `npm ci --prefix ../combined-experts-v1` if necessary, then run `node build.mjs`. Keep [the license](bundle/LICENSE-noble.txt) beside the 128,835-byte [module](bundle/nine.mjs).

The module uses the same relational adapter and public projection as v2. Keep a separate history for each episode and retain Prime's selection. The screening field appears only when reviewing a no-plan fallback.

```js
import { recommend } from './bundle/nine.mjs';
const history = [];
function inspect(options) {
  const { selectedAction, nine } = recommend(options, history);
  history.push(nine.memory);
  return { selectedAction, advice: nine.proposedActionId, plan: nine.plan, screening: nine.screening };
}
```

For offline rollback, restore the v2 import and start with fresh history. No deployment or action delegation is included.
