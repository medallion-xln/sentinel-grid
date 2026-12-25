import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, adapter, observerId } from '../end-to-end-v1/environment.mjs';
import { options, checkReview } from '../end-to-end-v1/episode.mjs';
import { returns } from '../end-to-end-v1/metrics.mjs';
import { recommend as v3 } from '../nine-experts-v3/index.mjs';
import { recommend as v4 } from './index.mjs';
import { recommend as v4Bundle } from './bundle/nine.mjs';

function runEpisode(f, fn) {
  let state = structuredClone(f.initial);
  let history = [];
  const trace = [];
  while (!adapter.isTerminal(state)) {
    const opts = options(state, f.variant);
    const packet = fn(opts, history);
    checkReview(packet);
    assert.equal(packet.nine.delegated, false);
    const menu = adapter.legalActions(state, observerId);
    const action = menu.find((a) => a.actionId === packet.nine.proposedActionId);
    assert.ok(action, 'proposed action must be legal');
    history = JSON.parse(JSON.stringify([...history, packet.nine.memory]));
    state = adapter.step(state, action, { observerId }).state;
    trace.push({
      id: action.actionId,
      prime: packet.selectedAction.actionId,
      status: packet.nine.status,
      reward: state.last,
    });
  }
  return {
    total: adapter.outcome(state).vector.netUtility,
    trace,
  };
}

test('recovers all five turn-2 POSITIVE_RETURN misses from v3/v8 without altering Prime', () => {
  const missVariants = [12000019, 12000073, 12000676, 15000286, 15000768];
  for (const variant of missVariants) {
    const f = fixture(variant);
    const table = returns(f.initial);
    const optimal = Math.max(...table.values());
    const r3 = runEpisode(f, v3);
    const r4 = runEpisode(f, v4);

    assert.ok(r3.total < optimal, `variant ${variant} should be a v3 miss`);
    assert.equal(r4.total, optimal, `variant ${variant} should reach optimal under v4`);
    assert.equal(r4.trace[1].status, 'CONTINUATION_PLAN', `variant ${variant} should trigger CONTINUATION_PLAN on turn 2`);
    assert.equal(r4.trace[0].prime, r3.trace[0].prime, 'Prime turn-1 choice unchanged');
  }
});

test('preserves final-turn return and non-POSITIVE_RETURN statuses exactly', () => {
  const f = fixture(9000595); // INCOMPLETE_SEARCH on turn 1
  const r3 = runEpisode(f, v3);
  const r4 = runEpisode(f, v4);
  assert.deepEqual(r4, r3);
});

test('portable browser bundle reproduces nine-experts-v4 source trace identically', () => {
  for (const variant of [12000019, 15000286, 15000768]) {
    const f = fixture(variant);
    assert.deepEqual(runEpisode(f, v4Bundle), runEpisode(f, v4), `bundle drift on variant ${variant}`);
  }
});
