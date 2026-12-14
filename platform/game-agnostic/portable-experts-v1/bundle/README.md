# Sentinel Grid portable review v1

Run either file by itself. Both contain the same fitted integer thresholds. No weight downloads, model service, Python, npm install, database, network, or API key are needed. The example is a public synthetic fixture. Keep PHP includes outside your web root. The library does not create a web endpoint.

## PHP 8+, 64-bit

Save the following as a script next to the extracted files. The example uses a PHP session for history. In an existing application, reuse its own session or transaction store.

```php
<?php
require_once __DIR__ . '/sentinel.php';
session_start();
$request = json_decode(file_get_contents(__DIR__.'/example.json'), true, 512, JSON_THROW_ON_ERROR);
$history = $_SESSION['sentinel_review'] ?? [];
$result = \SentinelGrid\Portable\Experts::review($request, $history);
$history[] = $result['alexandria']['record'];
$_SESSION['sentinel_review'] = array_slice($history, -128);
echo $result['picasso']['svg'];
```

## JavaScript ES module

```js
import { review } from './sentinel.mjs';
const request = await (await fetch('./example.json')).json();
const history = JSON.parse(sessionStorage.getItem('sentinel_review') || '[]');
const result = review(request, history);
history.push(result.alexandria.record);
sessionStorage.setItem('sentinel_review', JSON.stringify(history.slice(-128)));
console.log(result.archimedes, result.forge);
```

The browser example loads the fixture from the same origin. In Node or a worker, pass an ordinary object and keep history in your own storage. Only the library file is required for inference. Use per-session history and never trust client-supplied records for server decisions.

## Input

Pass an already projected public relational request. See example.json for a complete record. The adapter must provide the legal menu and authoritative baseline. Use a unique observationId per observation and a monotonically increasing sequence. Use nonempty UTF-8 identifiers up to 256 bytes and JSON integer fields. Inputs use the Stage 2L.12 simulator's micro units and 600000 availability threshold. Only use the scorer where these meanings apply.

- world.entities contains 1 to 64 unique entities with entityId, objectiveValue, demand, baseCapacity, availability, risk, protectionNeed and restorationCost. Numeric inputs range from 0 through 10000000.
- world.relations contains up to 256 edges with from, to, kind, weight and optional replaces. Kinds are depends, supports, inhibits, substitutes, protects, conflicts and amplifies. Absolute weight is at most 10000000.
- legalActions contains 1 to 64 entries with unique actionId, kind, targetEntityId and reinforceAmount. HOLD takes a null target. RESTORE, REINFORCE, PROTECT and BYPASS reference an entity.
- primeActionId identifies a legal action. On invalid inputs, catch the error and skip review. Never change what the game executes because a review failed.

## Output and boundaries

The supplied baseline is always selected. No execution, delegation, online learning or live mutation. The engine is an experimental diagnostic for synthetic public relational situations. A raw ZekNova frame or AZL replay is not a supported input. No live qualification is implied.

- Alexandria returns a JSON record for host storage. Of up to 128 supplied records it considers the first valid occurrence per distinct earlier observation ID with a matching revision. It returns the nearest three by absolute count differences across action types and signed score histograms, newest first on distance ties. Caller order resolves remaining ties. Use the same history across PHP and JavaScript. Clear it when switching tasks or sessions.
- Archimedes returns menu-order scores and the unique highest scoring action, or null on ties. Scores are surrogate ranking values, never probabilities. History influences review focus only.
- Forge checks reversed menu scoring and reports the score gap over the baseline. It also repeats inference for replay-focused cases. A null replayExact means replay was skipped. Recurring disagreement on identical signatures triggers both checks.
- Picasso returns a deterministic inline SVG. The vertical line marks zero, rows follow menu order, and dots indicate prior agreement (green), disagreement (amber) or ties (gray). This diagram has no generated text or assets from external services.

These are bounded substitutes for local review functions. Free-form reasoning, embedding retrieval, formal proofs, code generation and diffusion rendering remain in the workstation environment.
