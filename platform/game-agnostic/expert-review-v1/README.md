# Experimental expert review

Run from `platform/game-agnostic` with Node 22.

```sh
node expert-review-v1/demo.mjs
node expert-review-v1/demo.mjs --svg
node --test expert-review-v1/review.test.mjs tests/mixture-adoption.test.js
```

[Example chart](example.svg) uses a synthetic public relational fixture with the first menu item supplied as the baseline. It illustrates disagreement, with no claim about which action is better.

```js
import { createExpertReview } from './expert-review-v1/index.mjs';
const session = createExpertReview(model);
const { decision, review, picassoSvg } = session.comparePublic(request);
```

Supply the existing experimental mixture artifact and a valid public relational request (world, legalActions, primeActionId, observationId, sequence, optional omit). The wrapper rejects invalid public projections before scoring. Use a fresh session per episode and replay requests in the same order to reproduce memory. No training, disk persistence, or dispatch occurs.

- Alexandria keeps up to 128 distinct recommendation summaries in insertion order. Retrieval requires matching world and ordered menu digests and a lower sequence number. A match records prior choices, without outcome labels.
- Archimedes checks agreement, ties and the gap between the two largest softmax weights. It repeats the comparison with each remaining portfolio feature group omitted separately. A changed proposal shows sensitivity, not correctness.
- Forge checks exact replay, reversed menu scores and proposal stability, and baseline retention. A reversed menu is a single diagnostic, not a full permutation audit.
- Picasso renders rank weights by one-based menu position in a standalone SVG. Weights are not probabilities of winning. The image stays outside the decision and review records.

This opt-in development wrapper performs up to eight comparisons per request. It is separate from the Stage 3I controller, sealed populations, Observatory and live runtime. The public mixture retains R0 and delegation stays disabled. Historical canonical protection and mixture reproduction checks already report source drift in src/core/determinism.js. No frozen hashes have been replaced. This prototype is unqualified.
