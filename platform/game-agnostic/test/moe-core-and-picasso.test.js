import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAdapterConformance } from '../src/lab/conformance.js';
import {
  CORE_AGENT_IDS,
  CORE_METADATA,
  MOE_ADAPTER_VERSION,
  MOE_AND_PICASSO_ADAPTERS,
  recommendCoreAgent,
  picassoGenerate,
} from '../src/adapters/moe-core-and-picasso/index.js';

test('Nexus, Prime, Router, and Picasso adapters all pass strict R0 SDK conformance at v0.1.0', () => {
  assert.deepEqual(CORE_AGENT_IDS, ['nexus', 'prime', 'router', 'picasso']);
  for (const id of CORE_AGENT_IDS) {
    const adapter = MOE_AND_PICASSO_ADAPTERS[id];
    const report = runAdapterConformance(adapter, { observerId: CORE_METADATA[id].observerId });
    assert.deepEqual(report.checks.filter((c) => !c.pass), [], `${id} conformance failed`);
    assert.equal(report.pass, true);
    assert.equal(adapter.manifest().adapterVersion, MOE_ADAPTER_VERSION);
    assert.equal(adapter.manifest().authority.tier, 'R0');
    assert.equal(adapter.manifest().authority.executionInterface, false);
  }
});

test('Nexus, Prime, and Router execute live R0 decisions on Sentinel Grid v0.1.3', () => {
  const nx = recommendCoreAgent('nexus', { prompt: 'Resolve the critical dependency chain and verify the causal cone.' });
  assert.equal(nx.authority.tier, 'R0');
  assert.equal(nx.sentinel.version, '0.1.3');

  const pr = recommendCoreAgent('prime', { prompt: 'Replan around the horizon bottleneck before SLA deadline.' });
  assert.equal(pr.authority.tier, 'R0');

  const rt = recommendCoreAgent('router', { prompt: 'Create a 3D video game simulation with Picasso.' });
  assert.equal(rt.selectedAction, 'dispatch-picasso-generative');
});

test('Picasso generates all 5 modalities (video-game, world-model, advanced-architecture, simulation, simulated-environment)', () => {
  // 1. Video Game
  const game = picassoGenerate({ prompt: 'Orbital gravity rescue arcade game', modality: 'video-game', seed: 7 });
  assert.equal(game.modality, 'video-game');
  assert.equal(game.authority.tier, 'R0');
  assert.equal(game.artifact.architectMeta.verifiedPlayable, true);

  // 2. World Model
  const wm = picassoGenerate({ prompt: 'Coupled orbital energy world model', modality: 'world-model' });
  assert.equal(wm.modality, 'world-model');
  const next = wm.artifact.predictNext(wm.artifact.initialLatent, 0.4);
  assert.equal(next.tick, 1);

  // 3. Advanced Architecture
  const arch = picassoGenerate({ prompt: 'Long-span structural truss bridge architecture', modality: 'advanced-architecture' });
  assert.equal(arch.modality, 'advanced-architecture');
  assert.ok(arch.artifact.nodes3D.length >= 12);
  assert.ok(arch.artifact.structuralAnalysis.minSafetyFactor >= 2.0);

  // 4. Simulation
  const sim = picassoGenerate({ prompt: 'Poincare Ricci flow curvature simulation', modality: 'simulation' });
  assert.equal(sim.modality, 'simulation');
  assert.ok(sim.artifact.surgeriesPerformed >= 4);

  // 5. Simulated Environment (verify Picasso's GENERATED environment itself passes R0 conformance!)
  const env = picassoGenerate({ prompt: 'Resource conservation RL benchmark environment', modality: 'simulated-environment', seed: 12 });
  assert.equal(env.modality, 'simulated-environment');
  const envReport = runAdapterConformance(env.artifact.adapter, { observerId: env.artifact.observerId });
  assert.deepEqual(envReport.checks.filter((c) => !c.pass), []);
  assert.equal(envReport.pass, true);
});
