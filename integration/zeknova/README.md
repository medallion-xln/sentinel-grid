# Sentinel Grid for ZekNova

The local campaign uses the [portable nine-expert v3 module](../../platform/game-agnostic/nine-experts-v3/bundle/nine.mjs) from the [MoE benchmark](../../platform/game-agnostic/moe-benchmark-v8/README.md). [UtilityPlanner.mjs](UtilityPlanner.mjs) adapts the ASCII v8 approach to three-turn service planning. The tie-break function is the one v8 imports from the v4 controller. Neither the ASCII fixtures nor local model files are runtime dependencies.

## Integration boundary

- ZekNova hosts the module as `src/game/sentinel-v3/nine.js` alongside its license and this planner as `UtilityPlanner.js`. The worker explores legal continuations on a detached utility survey. The campaign's existing module name and status API stay compatible.
- The adviser compares final net utility, then cumulative coverage. Experts resolve ties. If one of two competing services is currently unavailable, the campaign may restrict the first turn to the service it can quote. Subsequent steps remain hypothetical.
- The worker retains R0. The campaign's existing R1 grant, player approval, new quote and native placement checks are still required for each build. The historical Stage 2F bridge is independent.

## Verification

From the Sentinel Grid root, with the configured local checkout available, run the verifier with Node 22.

```sh
node integration/verify-zeknova-v3.mjs
```

An optional first argument selects a different ZekNova checkout. The verifier checks the benchmarked bundle and license, planner bytes, shared vote implementation, PHP release hashes, isolated memory, 24 Prime simulations per turn, restricted offers and 96 coverage cases. Those cases combine eight source subsets, six distances and two facility types. They check planning behavior on hypothetical sites. The ZekNova browser and campaign tests cover actual in-game placement and persistence.

From ZekNova, see `docs/SENTINEL_GRID_V3.md` for the local browser tests and campaign run. Keep the utility modules and the matching PHP release pins together in any future release.

## GitHub snapshot

The portable expert bundles, ZekNova verifier and saved benchmark reports work without the protected Stage 3H overlay. Running the ASCII simulation suite requires the separately managed overlay. Keep the overlay and the local model caches outside Git.

Verify both archived MoE reports from the repository root with Node 22.

```sh
(cd platform/game-agnostic/moe-benchmark-v8 && node report.mjs)
```
