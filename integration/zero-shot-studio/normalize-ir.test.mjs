import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGeneratedIR } from './generator-and-ranker.mjs';
import { validateIR, IR_VERSION } from './ir-schema-validator.mjs';

function baseIR() {
  return {
    irVersion: IR_VERSION,
    domain: 'game',
    title: 'Test World',
    objective: 'Reach 3 points without losing energy.',
    entities: [
      { id: 'p1', label: 'Player', role: 'player', shape: 'box', position: [0, 1, 6], size: [2, 2, 2], color: '#38bdf8' },
      { id: 'h1', label: 'Hazard', role: 'hazard', shape: 'cone', position: [0, 1, 0], size: [2, 2, 2], color: '#f97316' },
      { id: 't1', label: 'Target', role: 'source', shape: 'cylinder', position: [3, 1, -6], size: [2, 2, 2], color: '#34d399' },
    ],
    dependencies: [{ from: 'p1', to: 't1', kind: 'requires' }, { from: 'h1', to: 'p1', kind: 'blocks' }],
    resources: [
      { id: 'score', label: 'Score', unit: 'pts', min: 0, max: 5, initial: 0, ratePerTick: 0 },
      { id: 'energy', label: 'Energy', unit: 'u', min: 0, max: 10, initial: 6, ratePerTick: 0 },
    ],
    controls: [{ key: 'Space', actionId: 'act', label: 'Act' }],
    rules: [
      { when: 'act', effects: [{ op: 'add', target: 'score', value: 1 }, { op: 'add', target: 'energy', value: -1 }], description: 'Advance' },
    ],
    winConditions: [{ target: 'score', op: '>=', value: 3 }],
    lossConditions: [{ target: 'energy', op: '<=', value: 0 }],
    state: {},
    accessibility: { ariaSummary: 'Test', reducedMotionSafe: true },
  };
}

test('normalizeGeneratedIR repairs missing rule.id, inferred trigger, and safe role alias ("source" -> "node")', () => {
  const ir = baseIR();
  assert.equal(validateIR(ir).valid, false, 'Raw IR should fail before normalization');
  normalizeGeneratedIR(ir);
  assert.equal(ir.rules[0].id, 'r1');
  assert.equal(ir.rules[0].trigger, 'action');
  assert.equal(ir.entities[2].role, 'node');
  assert.equal(validateIR(ir).valid, true, 'Normalized IR must pass validateIR() + non-triviality playtest');
});

test('normalizeGeneratedIR NEVER weakens 1-click trivial win or conservation-bounds rejections', () => {
  const trivial = baseIR();
  trivial.winConditions = [{ target: 'score', op: '>=', value: 1 }];
  normalizeGeneratedIR(trivial);
  const vTriv = validateIR(trivial);
  assert.equal(vTriv.valid, false);
  assert.ok(vTriv.errors.some((e) => e.includes('non-triviality')));

  const badBounds = baseIR();
  badBounds.resources[0].initial = 900;
  normalizeGeneratedIR(badBounds);
  const vBounds = validateIR(badBounds);
  assert.equal(vBounds.valid, false);
  assert.ok(vBounds.errors.some((e) => e.includes('conservation bounds')));
});
