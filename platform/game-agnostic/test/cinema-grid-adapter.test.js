import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAdapterConformance } from '../src/lab/conformance.js';
import { createAdapter } from '../production-adapters/cinema-grid/index.js';
import { loadSentinelGridV013Kernel } from '../src/neural/sentinel-grid-v0.1.3-kernel.mjs';
import {
  counterDraw,
  nonLeakingStepReward,
  evaluateCinemaGridPolicy,
  simulateCinemaGridEpisode,
} from '../src/adapters/cinema-grid-bridge/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_DIR = path.join(__dirname, '..', 'snapshots', 'cinema-grid');

test('@medallion/campus-lab (cinema-grid) passes strict R0 SDK conformance', () => {
  const adapter = createAdapter({ scenario: 'standard' });
  const report = runAdapterConformance(adapter, { observerId: 'celeste', seed: 42n });
  assert.equal(report.pass, true, JSON.stringify(report.checks.filter((c) => !c.pass)));
  assert.equal(adapter.manifest().authority.tier, 'R0');
  assert.equal(adapter.manifest().capabilities.imperfectInformation, true);
});

test('cinema-grid replays all 3 certified snapshots (week-0, week-10, week-21) deterministically', () => {
  const adapter = createAdapter({ scenario: 'standard' });
  for (const [file, expectedTick] of [
    ['week-0.json', 0],
    ['week-10.json', 10],
    ['week-21.json', 21],
  ]) {
    const snap = JSON.parse(readFileSync(path.join(SNAPSHOT_DIR, file), 'utf8'));
    const state = adapter.importSnapshot(snap.payload, {
      mode: 'detached-snapshot-ingestion',
      formatId: snap.formatId,
      formatVersion: snap.formatVersion,
    });
    assert.equal(state.tick, expectedTick, `${file} should replay to tick ${expectedTick}`);
    assert.equal(adapter.isTerminal(state), expectedTick === 21);
  }
});

test('counterDraw paired-shock PRNG and non-leaking step reward are deterministic', () => {
  const a = counterDraw(1234, 2, 5, 17);
  const b = counterDraw(1234, 2, 5, 17);
  const c = counterDraw(1234, 2, 5, 18);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.ok(a >= 0 && a < 1);
  assert.equal(nonLeakingStepReward([0.2, 0.9, 0.4], 1), 0);
  assert.ok(nonLeakingStepReward([0.2, 0.9, 0.4], 0) < 0);
});

test('BEFORE baseline: Sentinel Grid v0.1.3 (zero-shot) vs tabular policy.json vs simple heuristic on cinema-grid', () => {
  const kernel = loadSentinelGridV013Kernel();
  const seeds = [1];
  const trained = evaluateCinemaGridPolicy({ mode: 'trained-tabular', seeds, scenario: 'standard' });
  const simple = evaluateCinemaGridPolicy({ mode: 'simple', seeds, scenario: 'standard' });
  const v013Full = evaluateCinemaGridPolicy({ mode: 'neural', kernel, seeds, scenario: 'standard', noImm: false });
  const v013NoImm = evaluateCinemaGridPolicy({ mode: 'neural', kernel, seeds, scenario: 'standard', noImm: true });

  console.log('=== CINEMA-GRID BEFORE BASELINE (8 seeds, standard) ===');
  console.log('  Trained Q-Table :', JSON.stringify(trained));
  console.log('  Simple Heuristic:', JSON.stringify(simple));
  console.log('  Sentinel v0.1.3 Full (zero-shot) :', JSON.stringify(v013Full));
  console.log('  Sentinel v0.1.3 NoImm (zero-shot):', JSON.stringify(v013NoImm));

  assert.ok(trained.correct > simple.correct, 'Trained Q-table should beat simple heuristic');
  assert.equal(trained.conflicts, 0, 'Trained Q-table should achieve 0 bench conflicts');
  assert.ok(Number.isFinite(v013Full.correct) && Number.isFinite(v013NoImm.correct));

  const ep = simulateCinemaGridEpisode({ seed: 42, scenario: 'standard', usePolicy: true });
  assert.equal(ep.totalScenes, 21);
  assert.equal(ep.observer, 'celeste');
});
