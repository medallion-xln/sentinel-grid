import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProductionRegistry, readJson } from '../scripts/production-context.mjs';
import { snapshotRoot } from '../scripts/snapshot-context.mjs';
import { ProductionSnapshotIngestion } from '../src/sdk/snapshot-ingestion.js';
import { replayRecommendation } from '../src/sdk/replay.js';
import { loadCivicV2Policy } from '../../../integration/civic-grid/v2-sla-policy.mjs';
import { createAdapter } from '../production-adapters/civic-grid/index.js';

const identity = 'civic-grid:civic-grid-adapter';
const observerId = 'civic-planner';
const { registry } = await loadProductionRegistry();
const { adapter } = registry.get(identity);
const fixture = await readJson(new URL('../snapshots/civic-grid/midgame.json', import.meta.url));
const ingestion = new ProductionSnapshotIngestion({ registry, allowedRoots: [snapshotRoot] });
const ingest = envelope => ingestion.ingestEnvelope({ identity, envelope });

test('Civic Grid locked V2 weights and advisory authority', () => {
  const { authority, metadata } = adapter.manifest();
  assert.equal(metadata.weightsSha256, loadCivicV2Policy().weightsSha256);
  assert.deepEqual(authority, { tier: 'R0', canDispatch: false, canMutateLiveWorld: false, executionInterface: false });
});

for (const n of [32, 64, 128]) {
  test('Civic V2 production snapshot matches policy at N=' + n, () => {
    const payload = createAdapter({ facilityCount: n }).initialState(BigInt(n)).obs;
    const policy = loadCivicV2Policy();
    payload.legal[policy.selectAction(payload)] = false;
    const expected = policy.selectAction(payload);
    const { handle } = ingest({ ...fixture, snapshotId: 'test-' + n, payload });
    const state = adapter.importSnapshot(payload, { ...fixture, mode: 'detached-snapshot-ingestion' });
    payload.legal.fill(false);
    for (const simulations of [1, 8]) {
      const { recommendation } = ingestion.recommend({ handle, observerId, simulations });
      assert.equal(recommendation.selected.action.parameters.index, expected);
      assert.equal(recommendation.search.priors, 'adapter');
      assert.equal(recommendation.ranking.length, 2 * n);
      assert.ok(replayRecommendation({ adapter, state, recommendation }).pass);
    }
  });
}

test('Civic wait, inspection and repair map to legal one-step decisions', () => {
  for (const [index, name] of [[0, 'wait'], [1, 'inspect'], [5, 'repair']]) {
    const envelope = structuredClone(fixture);
    envelope.payload.legal.fill(false);
    envelope.payload.legal[index] = true;
    const { handle } = ingest(envelope);
    const { recommendation } = ingestion.recommend({ handle, observerId, simulations: 2 });
    const action = recommendation.selected.action;
    assert.equal(action.actionId, 'civic-grid/' + name);
    assert.equal(action.target?.id, index ? '0' : undefined);
    const state = adapter.importSnapshot(envelope.payload, { ...fixture, mode: 'detached-snapshot-ingestion' });
    const result = adapter.step(state, action, { observerId });
    assert.equal(state.decision, null);
    assert.equal(adapter.isTerminal(result.state), true);
    assert.throws(() => adapter.step(result.state, action, { observerId }));
  }
});

test('Civic rejects malformed public observations and infeasible actions', () => {
  for (const invalidate of [
    p => p.age.pop(), p => p.deps[0].pop(), p => p.legal.pop(), p => p.legal.fill(false),
    p => { p.in_repair[0] = true; }, p => { p.budget = 0; }, p => { p.priority[1] = 0; },
    p => { p.hidden_condition = []; }, p => { p.zone[0] = 4; },
  ]) {
    const envelope = structuredClone(fixture);
    invalidate(envelope.payload);
    assert.throws(() => ingest(envelope));
  }
  assert.throws(() => ingest({ ...fixture, observers: ['other'] }), /observer/);
});
