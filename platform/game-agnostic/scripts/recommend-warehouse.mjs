import { createInterface } from 'node:readline';
import { loadProductionRegistry, readJson } from './production-context.mjs';
import { ProductionSnapshotIngestion } from '../src/sdk/snapshot-ingestion.js';
import { replayRecommendation } from '../src/sdk/replay.js';

const input = process.argv[2] ?? 'ups';
const identity = 'warehouse-robotics:warehouse-robotics-adapter';
const { registry } = await loadProductionRegistry();

function recommend(envelope) {
  const store = new ProductionSnapshotIngestion({ registry });
  const { handle } = store.ingestEnvelope({ identity, envelope });
  const { recommendation } = store.recommend({
    handle,
    observerId: 'warehouse-planner',
    seed: 707n,
    simulations: 64,
    cPuct: 1.25,
  });
  const { adapter } = registry.get(identity);
  const state = adapter.importSnapshot(envelope.payload, {
    ...envelope,
    mode: 'detached-snapshot-ingestion',
  });
  const action = recommendation.selected.action;
  if (
    !replayRecommendation({ adapter, state, recommendation }).pass ||
    (action.target && action.target.id !== state.planId)
  )
    throw Error('Plan replay mismatch');

  return {
    snapshotId: envelope.snapshotId,
    authority: 'R0',
    replayVerified: true,
    action,
    proposal: state.proposal,
  };
}
if (input === '--stream') {
  // Each observation replaces the complete uncommitted wave.
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    console.log(JSON.stringify(recommend(JSON.parse(line))));
  }
} else {
  const envelope = await readJson(
    ['ups', 'amazon', 'usps', 'fedex'].includes(input)
      ? new URL('../snapshots/warehouse-robotics/' + input + '.json', import.meta.url)
      : input,
  );

  console.log(JSON.stringify(recommend(envelope), null, 2));
}
