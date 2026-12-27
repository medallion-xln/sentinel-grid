import test from 'node:test';
import assert from 'node:assert/strict';
import { adviseCivicObservatoryWithUgtV8 } from './ugt-v8-bridge.mjs';

test('civic-grid observatory opt-in UGT v8 bridge prioritizes critical hubs under strict R0', () => {
  const res = adviseCivicObservatoryWithUgtV8({
    day: 5,
    totalDays: 30,
    budget: 18,
    crewsPerDay: 2,
    conditions: [12, 78, 19, 82, 65, 55, 70, 88],
    hubs: [true, false, true, false, false, false, false, false],
    deadlines: [6, 99, 7, 99, 99, 99, 99, 99],
  });
  assert.deepEqual(res.authority, {
    tier: 'R0',
    canDispatch: false,
    canMutateLiveWorld: false,
    humanApprovalRequired: true,
  });
  assert.ok(res.chosenFacilityIndices.includes(0));
  assert.ok(res.chosenFacilityIndices.includes(2));
  assert.ok(res.remainingBudget >= 0);
});
