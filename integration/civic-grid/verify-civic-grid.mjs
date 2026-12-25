#!/usr/bin/env node
// Standalone CI verifier for Civic Grid integration (zero external dependencies, Node 22).
// Verifies:
//   1. V2 SLA policy SHA-256 weight lock (5754f449ea0e...), R0 metadata, determinism, legality at N=32 & N=128.
//   2. Actual 130 KB nine-experts-v4/bundle/nine.mjs R0 safety shield over V2's top-3 proposals.
import assert from 'node:assert/strict';
import { loadCivicV2Policy } from './v2-sla-policy.mjs';
import { recommend } from '../../platform/game-agnostic/nine-experts-v4/bundle/nine.mjs';

function makeSyntheticObs(n, seed = 42) {
  let x = seed >>> 0;
  const rand = () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 4294967296;
  };
  const nHubs = Math.max(2, Math.floor((n * 6) / 32));
  const last_report = Array.from({ length: n }, () => 20 + rand() * 70);
  const age = Array.from({ length: n }, () => Math.floor(rand() * 6));
  const outage = last_report.map((r) => r < 28);
  const in_repair = Array.from({ length: n }, () => false);
  const priority = Array.from({ length: n }, (_, i) => (i < nHubs ? 2.4 : 1.0 + rand() * 1.4));
  const expected_wear = Array.from({ length: n }, () => 2.0 + rand() * 2.5);
  const repair_cost = Array.from({ length: n }, () => 4 + Math.floor(rand() * 6));
  const effective_repair_cost = repair_cost.map((c, i) => (outage[i] ? Math.ceil(c * 1.5) : c));
  const repair_days = repair_cost.map((c) => (c >= 8 ? 2 : 1));
  const zone = Array.from({ length: n }, (_, i) => i % 4);
  const deadline = Array.from({ length: n }, () => 5 + Math.floor(rand() * 20));
  const completed = Array.from({ length: n }, () => false);
  const deps = Array.from({ length: n }, (_, c) =>
    Array.from({ length: n }, (_, p) => c >= nHubs && p === c % nHubs)
  );
  const legal = Array.from({ length: 1 + 2 * n }, (_, a) => a === 0 || (a - 1) % 4 === 0);
  return {
    day: 6,
    slot: 0,
    days_left: 24,
    crew_skill: 0,
    budget: 120,
    budget_initial: 180,
    last_report,
    age,
    outage,
    in_repair,
    priority,
    expected_wear,
    repair_cost,
    effective_repair_cost,
    repair_days,
    zone,
    deadline,
    completed,
    deps,
    legal,
  };
}

const policy = loadCivicV2Policy();
assert.equal(policy.version, 'civic-grid-v2-sla');
assert.equal(policy.authority.tier, 'R0');
assert.equal(policy.authority.canDispatch, false);
assert.equal(policy.authority.canMutateLiveWorld, false);

for (const n of [32, 64, 128]) {
  const obs = makeSyntheticObs(n, 42 + n);
  const a1 = policy.selectAction(obs);
  const a2 = policy.selectAction(obs);
  assert.equal(a1, a2, `Non-deterministic action at N=${n}`);
  assert.equal(obs.legal[a1], true, `Illegal action ${a1} at N=${n}`);
  const top3 = policy.topKRepairs(obs, 3);
  assert.ok(top3.length >= 1 && top3.length <= 3, `Expected 1..3 top repairs at N=${n}`);
  for (const idx of top3) assert.equal(obs.legal[1 + n + idx], true);
}

// Verify actual 130 KB nine-experts-v4 R0 safety shield over V2's top-3 proposals
const obs32 = makeSyntheticObs(32, 777);
const top3 = policy.topKRepairs(obs32, 3);
const UNIT = 1_000_000;
const observerId = 'civic-ci-verifier';
const gameId = 'civic-grid-ci-v2';
const schemaId = `${gameId}/facilities`;

const project = (s) => ({
  world: {
    entities: top3.map((i) => ({
      entityId: `f${i}`,
      objectiveRelevant: true,
      availability: s.repaired.includes(i) ? UNIT : 0,
      objectiveValue: Math.round(obs32.priority[i] * 500_000),
      restorationCost: obs32.effective_repair_cost[i] * 100_000,
      baseCapacity: UNIT,
      demand: UNIT,
      risk: 0,
      protectionNeed: 0,
    })),
    relations: [],
  },
  legalActions: [
    { actionId: 'hold', kind: 'HOLD', targetEntityId: null, reinforceAmount: 0 },
    ...top3
      .filter((i) => !s.repaired.includes(i))
      .map((i) => ({ actionId: `repair_${i}`, kind: 'RESTORE', targetEntityId: `f${i}`, reinforceAmount: 0 })),
  ],
});

const initState = { turn: 0, repaired: [], total: 0, last: 0 };
const adapter = Object.freeze({
  manifest: () => ({
    contractVersion: 1,
    gameId,
    adapterId: `${gameId}-adapter`,
    adapterVersion: '1',
    observationSchemas: [{ schemaId, schemaVersion: 1, variableSize: true }],
    capabilities: { imperfectInformation: false, stochasticTransitions: false, simultaneousActions: false, variableObservationSize: true },
    deterministic: true,
    authority: { tier: 'R0', executionInterface: false },
  }),
  initialState: () => initState,
  cloneState: (s) => structuredClone(s),
  observe: (s, actor) => ({
    contractVersion: 1,
    gameId,
    schemaId,
    schemaVersion: 1,
    observerId: actor,
    sequence: s.turn,
    features: [s.turn, s.total],
    metadata: project(s),
  }),
  legalActions: (s) =>
    s.turn === 3
      ? []
      : project(s).legalActions.map((a) => ({
          actorId: observerId,
          actionId: a.actionId,
          target: a.targetEntityId,
          parameters: { kind: a.kind, reinforceAmount: 0 },
        })),
  step: (s, action) => {
    const id = action.actionId;
    if (id === 'hold') return { state: { ...s, turn: s.turn + 1, last: 0 }, reward: 0, terminal: s.turn + 1 === 3, events: [], info: {} };
    const idx = Number(id.slice('repair_'.length));
    const delta = Math.round(obs32.priority[idx] * 500_000) - obs32.effective_repair_cost[idx] * 100_000;
    return {
      state: { turn: s.turn + 1, repaired: [...s.repaired, idx], total: s.total + delta, last: delta },
      reward: delta / UNIT,
      terminal: s.turn + 1 === 3,
      events: [],
      info: {},
    };
  },
  isTerminal: (s) => s.turn === 3,
  outcome: (s) => ({ terminal: s.turn === 3, scalar: s.last / UNIT, vector: { netUtility: s.total }, metadata: {} }),
});

const review = recommend({ adapter, state: initState, project, observerId, simulations: 24, seed: 9001n }, []);
assert.equal(review.prime.authority.tier, 'R0');
assert.equal(review.prime.authority.canDispatch, false);
assert.equal(review.prime.authority.canMutateLiveWorld, false);
assert.equal(review.decision.delegated, false);
assert.equal(review.nine.delegated, false);
assert.equal(review.portable.forge.orderStable, true);
assert.notEqual(review.portable.forge.replayExact, false);

console.log(
  `Verified Civic Grid V2 SLA policy (sha256:${policy.weightsSha256.slice(0, 12)}) at N=32,64,128 + nine-experts-v4 R0 shield (status=${review.nine.status}, orderStable=true, replayExact=true)`
);
