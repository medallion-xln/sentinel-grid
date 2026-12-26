import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProductionRegistry, readJson } from '../scripts/production-context.mjs';
import { snapshotRoot } from '../scripts/snapshot-context.mjs';
import { ProductionSnapshotIngestion } from '../src/sdk/snapshot-ingestion.js';
import { replayRecommendation } from '../src/sdk/replay.js';

const identity = 'aoe-evidence-review:aoe-evidence-review-adapter';
const observerId = 'aoe-reviewer';
const { registry } = await loadProductionRegistry();
const { adapter } = registry.get(identity);
const fixture = await readJson(new URL('../snapshots/aoe-evidence-review/midgame.json', import.meta.url));
const ingestion = new ProductionSnapshotIngestion({ registry, allowedRoots: [snapshotRoot] });
const ingest = (envelope) => ingestion.ingestEnvelope({ identity, envelope });

test('AOE production adapter enforces strict R0 advisory authority', () => {
  const { authority } = adapter.manifest();
  assert.deepEqual(authority, {
    tier: 'R0',
    canDispatch: false,
    canMutateLiveWorld: false,
    executionInterface: false,
  });
});

test('AOE snapshot ingestion routes cited, missing, and Nexus/Oracle escalations deterministically', () => {
  const cases = [
    [{ evidence: 'cited', nexusUnresolved: 0, oracleDeclining: false }, 'retain-aoe-verdict'],
    [{ evidence: 'missing', nexusUnresolved: 1, oracleDeclining: false }, 'request-evidence'],
    [{ evidence: 'cited', nexusUnresolved: 1, oracleDeclining: false }, 'review-evidence'],
    [{ evidence: 'cited', nexusUnresolved: 0, oracleDeclining: true }, 'review-evidence'],
  ];
  for (const [patch, expectedAction] of cases) {
    const envelope = structuredClone(fixture);
    Object.assign(envelope.payload, patch);
    const { handle } = ingest(envelope);
    const { recommendation } = ingestion.recommend({ handle, observerId, simulations: 16 });
    assert.equal(recommendation.selected.action.actionId, `aoe-evidence-review/${expectedAction}`);
    assert.equal(recommendation.authority.tier, 'R0');
    assert.equal(recommendation.authority.canDispatch, false);
    assert.equal(recommendation.authority.canMutateLiveWorld, false);
    const state = adapter.importSnapshot(envelope.payload, { ...fixture, mode: 'detached-snapshot-ingestion' });
    assert.ok(replayRecommendation({ adapter, state, recommendation }).pass);
  }
});

test('AOE rejects malformed snapshots and raw text leakage', () => {
  for (const invalidate of [
    (p) => { p.evidence = 'guessed'; },
    (p) => { p.nexusUnresolved = -1; },
    (p) => { p.nexusUnresolved = 5; p.nexusDependencies = 4; },
    (p) => { p.rawQuote = 'should not be accepted'; },
    (p) => { p.goalId = ''; },
  ]) {
    const envelope = structuredClone(fixture);
    invalidate(envelope.payload);
    assert.throws(() => ingest(envelope));
  }
  assert.throws(() => ingest({ ...fixture, observers: ['other'] }), /observer/);
});
