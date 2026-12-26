# Production Adapter Package Specification

A Stage 2B production adapter is an ECMAScript module package with locked configuration and one or more locked snapshot formats.

```json
{
  "name": "@example/game-adapter",
  "version": "1.1.0",
  "type": "module",
  "sentinelGrid": {
    "adapter": {
      "entry": "./index.js",
      "factoryExport": "createAdapter",
      "configSchema": "./sentinel-grid.config.schema.json",
      "gameId": "example-game",
      "adapterId": "example-game-adapter",
      "adapterVersion": "1.1.0",
      "certificationProfile": "production-r0",
      "snapshotFormats": [
        {
          "formatId": "example-game/state-json",
          "formatVersion": 1,
          "schema": "./sentinel-grid.snapshot.schema.json",
          "importerMethod": "importSnapshot"
        }
      ]
    }
  }
}
```

The entrypoint exports a factory:

```js
export function createAdapter(configuration) {
  return defineAdapter({
    manifest() { /* universal manifest */ },
    initialState(seed) { /* detached state */ },
    cloneState(state) { /* isolated clone */ },
    observe(state, observerId) { /* canonical observation */ },
    legalActions(state, observerId) { /* legal descriptors */ },
    step(state, action, context) { /* detached transition */ },
    isTerminal(state) { /* terminal rule */ },
    outcome(state, observerId) { /* bounded outcome */ },

    importSnapshot(payload, context) {
      // Validate game-specific invariants not expressible in JSON schema.
      // Return a detached state. Never attach to or mutate a live runtime.
    },
  });
}
```

## Snapshot envelope

```json
{
  "snapshotContractVersion": 1,
  "gameId": "example-game",
  "adapterId": "example-game-adapter",
  "adapterVersion": "1.1.0",
  "snapshotId": "save-00042",
  "formatId": "example-game/state-json",
  "formatVersion": 1,
  "observers": ["player-1"],
  "payload": {},
  "metadata": {}
}
```

`payload` remains game-owned. Sentinel Grid validates it against the locked adapter schema, then passes a clone to the locked importer. The public ingestion result contains hashes and an opaque handle, never the native state.

## Lock version 2

The adapter lock binds:

- package, adapter, and entrypoint identity
- package and entrypoint hashes
- configuration schema and resolved configuration hashes
- certification profile
- every snapshot format ID and version
- every snapshot schema path and SHA-256
- every importer method name

## Prohibited behavior

- Absolute or parent-traversing package paths
- Symbolic links in adapter packages or snapshot inputs
- Importing snapshots outside approved roots
- Returning or attaching a live runtime object
- Live command dispatch or world mutation
- Authority-token creation
- Loading when package, schema, format, profile, or configuration differs from the lock

## Optional policy priors

An adapter can implement `actionPriors(state, observerId)` to return a positive finite
weight for every legal action, keyed by canonical `actionKey(action)`. Prime calls
this method on a detached clone and normalizes the weights. Explicit search priors
take precedence. Adapters without a policy retain uniform priors by default.

## Civic Grid V2 SLA

The locked `civic-grid:civic-grid-adapter` package uses the frozen V2 SLA policy
for one maintenance decision at a time. It runs at R0 with no crew dispatch or
live mutation. SDK conformance covers the integration. Independent commercial
validation is still pending.

Run from `platform/game-agnostic` with Node 22.

```sh
npm run --silent civic:recommend
npm run --silent civic:recommend -- civic-grid/midgame.json
node --test tests/civic-grid-production-adapter.test.js
```

Supply a file relative to the approved `snapshots/` directory. Start with
[the sample envelope](../snapshots/civic-grid/midgame.json) and populate its
[payload](../production-adapters/civic-grid/sentinel-grid.snapshot.schema.json)
with the public V2 observation for `civic-planner`. The locked facility count
configures synthetic initial states. Imported observations support 1–128 facilities.
Each facility vector has length N. Dependencies use `deps[child][parent]`.
The caller supplies the legal mask, including route and crew eligibility.

Read `selected.action.parameters.index` from the JSON result. Zero means wait,
1 through N mean inspect, and N+1 through 2N mean repair. Target IDs are
zero-based facility indices. Supply a fresh snapshot for each decision.

Prime uses the V2 winner's relative utility of 1 and discounts other legal actions
to 0.99 times the exponential of their score difference from the winner. This
preserves first-index tie breaking. Priors use those values with a floor of 1e-6.
The terminal value measures policy preference. Actual costs and service quality require separate evaluation.
The nine-expert hybrid is a separate experiment.
