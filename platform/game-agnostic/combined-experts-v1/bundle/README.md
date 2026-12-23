# Combined Sentinel Grid review

Load combined.mjs in a modern JavaScript host with structuredClone and TextEncoder. Keep LICENSE-noble.txt with redistributions. The module includes the existing relational mixture, the portable experts and the trained selector. No separate model files, backend calls, npm packages or GPU are required at inference.

Run the included example from this directory using Node 22.

```sh
node example.mjs
```

A PHP website can serve the module to the browser as JavaScript. This is an ES module, not a native PHP implementation. The original PHP portable scorer is unchanged.

## Public review

```js
import { comparePublic } from './combined.mjs';
const history = [];
function inspect(publicRequest) {
  const result = comparePublic(publicRequest, history);
  history.push(result.portable.alexandria.record);
  if (history.length > 128) history.shift();
  return result;
}
```

Use the existing public relational schema in example.json. Pass a world with entities and relations, its legalActions, a primeActionId from that menu, a unique observationId and an increasing integer sequence. Only use public projections following the 2L.12 micro-unit and action semantics. Keep history separate by session. Unsupported or invalid projections throw. Skip review on error and leave game decisions untouched.

- decision contains the original R0 mixture record. Its selectedActionId always retains the supplied baseline.
- advisory.proposedActionId is the experimental combined suggestion. The selector preference is a ranking signal on disagreement, not a calibrated probability of correctness. The suggestion never overrides Prime.
- portable includes Alexandria memory records, Archimedes scores, Forge consistency checks and Picasso's SVG of the portable scores. Neither memory contents nor image pixels vote for actions.

For SDK callers use recommend({ adapter, state, observerId, project, simulations, seed }, history). The project callback receives a cloned state and the Prime recommendation and must return the public relational world and matching legalActions. The SDK checks the menu against Prime and returns the original prime, selectedAction and decision plus the review. No live execution or automatic delegation is provided.
