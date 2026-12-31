import test from 'node:test';
import assert from 'node:assert/strict';
import { runAdapterConformance } from '../src/lab/conformance.js';
import {
  gridSlotsAdapter,
  SPECIALIST_GRID_IDS,
  framePromptWithSlots,
  recommendWithGridSlots,
} from '../src/adapters/grid-slots/index.js';
import { planIntent } from '../../../integration/medallion-creator/intent.mjs';

test('gridSlotsAdapter exposes 9 specialist grids and passes strict R0 conformance', () => {
  assert.equal(SPECIALIST_GRID_IDS.length, 9);
  assert.ok(SPECIALIST_GRID_IDS.includes('cyber-grid'));
  const report = runAdapterConformance(gridSlotsAdapter, { observerId: 'milo-slot-composer', seed: 42, maxSteps: 4 });
  assert.equal(report.pass, true, JSON.stringify(report.checks?.filter((c) => !c.pass)));
  assert.equal(gridSlotsAdapter.manifest().authority.tier, 'R0');
  assert.equal(gridSlotsAdapter.manifest().authority.executionInterface, false);
});

test('Cyber Grid frames the user prompt directly in the chosen environment (Enterprise / Warehouse / Civic)', () => {
  const entFramed = framePromptWithSlots('Compare overtime and backup trucks over 30 days', {
    activeSlots: ['sentinel-grid', 'cyber-grid', 'enterprise-grid'],
    environment: 'enterprise-grid',
  });
  assert.equal(entFramed.cyberFramed, true);
  assert.equal(entFramed.environment, 'Enterprise Grid');
  assert.match(entFramed.framedPrompt, /\[Cyber Grid · Environment: Enterprise Grid/);
  assert.match(entFramed.framedPrompt, /Synergies: Fortress Supply Chain/);
  assert.match(entFramed.framedPrompt, /Compare overtime and backup trucks over 30 days/);

  const rec = recommendWithGridSlots({
    prompt: 'Protect automated forklifts from lateral credential hijack',
    activeSlots: ['sentinel-grid', 'cyber-grid', 'warehouse-grid'],
    environment: 'warehouse-grid',
    seed: 42,
  });
  const cyberVote = rec.slotVotes.find((v) => v.slotId === 'cyber-grid');
  assert.ok(cyberVote, 'Cyber Grid slot must contribute live R0 Purple-Team vote');
  assert.ok(cyberVote.blueRecommendation);
  assert.ok(cyberVote.redThreatVector);
  assert.equal(rec.authority.canDispatch, false);
});

test('Milo chat planIntent() integrates Cyber Grid prompt framing in the chosen environment', () => {
  const res = planIntent({
    query: 'Test our supply chain against a credential pivot in Enterprise Grid',
    historyLength: 0,
    format: 'auto',
    activeSlots: ['sentinel-grid', 'cyber-grid', 'enterprise-grid'],
    environment: 'enterprise-grid',
  });
  assert.ok(res.gridFrame);
  assert.equal(res.gridFrame.cyberFramed, true);
  assert.equal(res.gridFrame.environment, 'Enterprise Grid');
  assert.match(res.gridFrame.framedPrompt, /\[Cyber Grid · Environment: Enterprise Grid/);

  // Explicit mention of Cyber Grid auto-slots Cyber Grid even when activeSlots is omitted
  const autoCyber = planIntent({
    query: 'Use Cyber Grid to stress test my warehouse robot routes',
    historyLength: 0,
    format: 'auto',
    environment: 'warehouse-grid',
  });
  assert.equal(autoCyber.gridFrame.cyberFramed, true);
  assert.equal(autoCyber.gridFrame.environment, 'Warehouse Grid');
});
