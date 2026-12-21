import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend, defineAdapter } from '../src/kernel.js';
import { referenceGameAdapter } from '../src/adapters/reference-game/index.js';
import { referenceRescueAdapter } from '../src/adapters/reference-rescue/index.js';

test('verifyMutations=false produces byte-identical recommendations to verifyMutations=true', () => {
  const cases = [
    { adapter: referenceGameAdapter, observerId: 'player-1', seed: 42n },
    { adapter: referenceRescueAdapter, observerId: 'controller', seed: 99n },
  ];
  for (const { adapter, observerId, seed } of cases) {
    const state = adapter.initialState(seed);
    const strict = recommend({ adapter, state, observerId, simulations: 64, seed, verifyMutations: true });
    const fast = recommend({ adapter, state, observerId, simulations: 64, seed, verifyMutations: false });
    assert.equal(fast.recommendationHash, strict.recommendationHash);
    assert.deepEqual(fast.selected, strict.selected);
    assert.deepEqual(fast.ranking, strict.ranking);
    assert.equal(fast.authority.tier, 'R0');
    assert.equal(fast.authority.canDispatch, false);
  }
});

test('verifyMutations rejects non-boolean values', () => {
  const adapter = referenceGameAdapter;
  const state = adapter.initialState(1n);
  assert.throws(
    () => recommend({ adapter, state, observerId: 'player-1', simulations: 8, seed: 1n, verifyMutations: 'false' }),
    /verifyMutations must be a boolean/
  );
});

test('default verifyMutations=true still catches state-mutating adapters', () => {
  const base = referenceGameAdapter;
  const mutating = defineAdapter({
    manifest: () => base.manifest(),
    initialState: (s) => base.initialState(s),
    cloneState: (s) => base.cloneState(s),
    observe(s, observerId) {
      s.__mutated = true;
      return base.observe(s, observerId);
    },
    legalActions: (s, o) => base.legalActions(s, o),
    step: (s, a, c) => base.step(s, a, c),
    isTerminal: (s) => base.isTerminal(s),
    outcome: (s, o) => base.outcome(s, o),
  });
  assert.throws(
    () => recommend({ adapter: mutating, state: mutating.initialState(1n), observerId: 'player-1', simulations: 8, seed: 1n }),
    /mutated the source state/
  );
});
