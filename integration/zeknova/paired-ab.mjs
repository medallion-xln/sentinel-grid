/**
 * Unassisted paired A/B evaluation harness for ZekNova three-turn utility planning.
 *
 * Compares three policies on identical, previously unseen ZekNova utility scenarios
 * under normal resource constraints (budget caps, service dependencies, and mid-episode
 * setbacks):
 *   1. prime-only   — Sentinel Prime (24 simulations, R0)
 *   2. planner-only — UtilityPlanner lookahead with lexical tie-break (no experts)
 *   3. full-experts — UtilityPlanner lookahead + portable nine-experts-v3 bundle (R0)
 *
 * Measures mission completion rate, mean net utility, resource efficiency,
 * setback recovery rate, and decision latency (p50/p95 ms).
 */
import assert from 'node:assert/strict';
import {
  defineAdapter,
  recommend as primeRecommend,
  createSeededRandom,
  deriveSeed,
  compareCodeUnits,
} from '../../platform/game-agnostic/src/kernel.js';
import { recommend as nineRecommend } from '../../platform/game-agnostic/nine-experts-v3/bundle/nine.mjs';
import { planUtility } from './UtilityPlanner.mjs';

const SERVICES = ['power', 'water', 'data'];
const OBSERVER_ID = 'zeknova-utility-planner';

export function generateScenarios(count = 64, baseSeed = 20261220n) {
  const scenarios = [];
  for (let i = 0; i < count; i++) {
    const rng = createSeededRandom(deriveSeed(baseSeed, 'zeknova-ab', i));
    const facility = rng() < 0.5 ? 'habitat' : 'transit';
    const powerCost = 100 + Math.floor(rng() * 80);
    const waterCost = 90 + Math.floor(rng() * 70);
    const dataCost = 90 + Math.floor(rng() * 70);
    const totalCost = powerCost + waterCost + dataCost;
    // Normal resource constraint: tight enough that mis-ordering or wasting budget hurts.
    const budget = Math.floor(totalCost * (0.85 + rng() * 0.45));
    const prebuiltPower = rng() < 0.35;
    const setback = rng() < 0.4; // Turn-1 disruption: one non-power service temporarily unavailable.
    const restrictedService = setback ? (rng() < 0.5 ? 'water' : 'data') : null;
    const waterValue = facility === 'habitat' ? 280 : 210;
    const dataValue = facility === 'transit' ? 280 : 210;
    scenarios.push({
      id: `zk-unseen-${String(i).padStart(3, '0')}`,
      seed: deriveSeed(baseSeed, 'scenario', i),
      facility,
      budget,
      costs: { power: powerCost, water: waterCost, data: dataCost },
      values: { power: 160, water: waterValue, data: dataValue },
      prebuiltPower,
      setback,
      restrictedService,
    });
  }
  return scenarios;
}

export function createUtilityAdapter(scenario) {
  return defineAdapter({
    manifest() {
      return {
        contractVersion: 1,
        gameId: 'zeknova-utilities',
        adapterId: 'zeknova-utilities-ab-v1',
        adapterVersion: '1.0.0',
        deterministic: true,
        observationSchemas: [{ schemaId: 'utility-survey-v1', schemaVersion: 1, variableSize: false }],
        capabilities: {
          imperfectInformation: false,
          stochasticTransitions: false,
          simultaneousActions: false,
          variableObservationSize: false,
        },
        authority: { tier: 'R0', executionInterface: false },
      };
    },
    initialState() {
      return {
        turn: 0,
        budget: scenario.budget,
        spent: 0,
        built: { power: scenario.prebuiltPower, water: false, data: false },
        total: 0,
        value: scenario.prebuiltPower ? scenario.values.power : 0,
      };
    },
    cloneState(state) {
      return structuredClone(state);
    },
    observe(state, observerId) {
      return {
        contractVersion: 1,
        gameId: 'zeknova-utilities',
        schemaId: 'utility-survey-v1',
        schemaVersion: 1,
        observerId,
        sequence: state.turn,
        features: [
          state.turn,
          state.budget,
          state.spent,
          Number(state.built.power),
          Number(state.built.water),
          Number(state.built.data),
        ],
        metadata: { scenarioId: scenario.id },
      };
    },
    legalActions(state) {
      if (state.turn >= 3) return [];
      const actions = [{ actionId: 'hold', actorId: null, target: null, parameters: {} }];
      for (const svc of SERVICES) {
        if (state.built[svc]) continue;
        if (state.budget < scenario.costs[svc]) continue;
        if (state.turn === 0 && scenario.restrictedService === svc) continue;
        actions.push({ actionId: svc, actorId: null, target: svc, parameters: { cost: scenario.costs[svc] } });
      }
      return actions;
    },
    step(state, action) {
      const next = structuredClone(state);
      next.turn += 1;
      let delta = 0;
      if (action.actionId !== 'hold') {
        const svc = action.actionId;
        const cost = scenario.costs[svc];
        next.budget -= cost;
        next.spent += cost;
        next.built[svc] = true;
        delta -= cost;
      }
      // Power unlocks water and data delivery; unpowered services yield 0 until powered.
      let delivery = 0;
      if (next.built.power) {
        delivery += scenario.values.power;
        if (next.built.water) delivery += scenario.values.water;
        if (next.built.data) delivery += scenario.values.data;
        if (next.built.water && next.built.data) delivery += 120; // Full-grid completion bonus
      }
      const newlyDelivered = delivery - next.value;
      next.value = delivery;
      const reward = newlyDelivered + delta;
      next.total += reward;
      return { state: next, reward: reward / 1000, terminal: next.turn >= 3, events: [], info: {} };
    },
    isTerminal(state) {
      return state.turn >= 3;
    },
    outcome(state) {
      const complete = Boolean(state.built.power && state.built.water && state.built.data);
      return {
        scalar: state.total / 1000,
        terminal: state.turn >= 3,
        vector: { netUtility: state.total, complete: Number(complete), spent: state.spent },
        metadata: { scenarioId: scenario.id },
      };
    },
  });
}

function projectToPublicWorld(state, scenario, legalActions) {
  const entities = [
    {
      entityId: 'power',
      availability: state.built.power ? 1000000 : 0,
      baseCapacity: 1000000,
      demand: 500000,
      objectiveValue: scenario.values.power * 1000,
      restorationCost: scenario.costs.power * 1000,
      risk: 0,
      protectionNeed: 0,
      objectiveRelevant: true,
    },
    {
      entityId: 'water',
      availability: state.built.water ? 1000000 : 0,
      baseCapacity: 1000000,
      demand: 500000,
      objectiveValue: scenario.values.water * 1000,
      restorationCost: scenario.costs.water * 1000,
      risk: 0,
      protectionNeed: 0,
      objectiveRelevant: true,
    },
    {
      entityId: 'data',
      availability: state.built.data ? 1000000 : 0,
      baseCapacity: 1000000,
      demand: 500000,
      objectiveValue: scenario.values.data * 1000,
      restorationCost: scenario.costs.data * 1000,
      risk: 0,
      protectionNeed: 0,
      objectiveRelevant: true,
    },
  ];
  const relations = [
    { relationId: 'r0', from: 'power', to: 'water', kind: 'depends', weight: 0, replaces: null },
    { relationId: 'r1', from: 'power', to: 'data', kind: 'depends', weight: 0, replaces: null },
  ];
  return {
    world: { entities, relations },
    legalActions: legalActions.map((a) => ({
      actionId: a.actionId,
      kind: a.actionId === 'hold' ? 'HOLD' : 'RESTORE',
      targetEntityId: a.actionId === 'hold' ? null : a.actionId,
      reinforceAmount: 0,
    })),
  };
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))].toFixed(3));
}

function runArm(scenario, arm) {
  const adapter = createUtilityAdapter(scenario);
  let state = adapter.initialState(scenario.seed);
  let history = [];
  const times = [];

  while (!adapter.isTerminal(state)) {
    const turnSeed = deriveSeed(scenario.seed, 'turn', state.turn);
    const menu = adapter.legalActions(state, OBSERVER_ID);
    const start = performance.now();
    let chosenId;

    if (arm === 'prime-only') {
      const rec = primeRecommend({
        adapter,
        state,
        observerId: OBSERVER_ID,
        simulations: 24,
        seed: turnSeed,
      });
      assert.equal(rec.authority.tier, 'R0');
      assert.equal(rec.authority.canDispatch, false);
      chosenId = rec.selected.action.actionId;
    } else if (arm === 'planner-only') {
      // Pure lookahead without expert tie-breaking: supply neutral zero scores and lexical order.
      const neutralNine = {
        status: 'POSITIVE_RETURN',
        proposedActionId: [...menu].sort((a, b) => compareCodeUnits(a.actionId, b.actionId))[0].actionId,
        scores: menu.map((a) => ({ id: a.actionId, score: 0, immediate: 0 })),
      };
      const plan = planUtility(state, adapter, neutralNine, OBSERVER_ID);
      chosenId = plan.advice;
    } else {
      const rec = nineRecommend(
        {
          adapter,
          state,
          observerId: OBSERVER_ID,
          simulations: 24,
          seed: turnSeed,
          project(s) {
            return projectToPublicWorld(s, scenario, adapter.legalActions(s, OBSERVER_ID));
          },
        },
        history
      );
      assert.equal(rec.prime.authority.tier, 'R0');
      assert.equal(rec.prime.authority.canDispatch, false);
      assert.equal(rec.nine.delegated, false);
      const plan = planUtility(state, adapter, rec.nine, OBSERVER_ID);
      chosenId = plan.advice;
      history = JSON.parse(JSON.stringify([...history, rec.nine.memory]));
    }

    times.push(performance.now() - start);
    const action = menu.find((a) => a.actionId === chosenId);
    assert.ok(action, `illegal action ${chosenId} in arm ${arm}`);
    state = adapter.step(state, action, { observerId: OBSERVER_ID }).state;
  }

  const outcome = adapter.outcome(state, OBSERVER_ID);
  return {
    netUtility: outcome.vector.netUtility,
    complete: outcome.vector.complete === 1,
    spent: outcome.vector.spent,
    budgetRemaining: state.budget,
    times,
  };
}

export function runPairedAB({ count = 64, baseSeed = 20261220n } = {}) {
  const scenarios = generateScenarios(count, baseSeed);
  const arms = ['prime-only', 'planner-only', 'full-experts'];
  const agg = Object.fromEntries(
    arms.map((arm) => [
      arm,
      {
        completed: 0,
        setbackTotal: 0,
        setbackCompleted: 0,
        totalUtility: 0,
        totalSpent: 0,
        times: [],
      },
    ])
  );

  for (const scenario of scenarios) {
    for (const arm of arms) {
      const r = runArm(scenario, arm);
      const bucket = agg[arm];
      if (r.complete) bucket.completed += 1;
      if (scenario.setback) {
        bucket.setbackTotal += 1;
        if (r.complete) bucket.setbackCompleted += 1;
      }
      bucket.totalUtility += r.netUtility;
      bucket.totalSpent += r.spent;
      bucket.times.push(...r.times);
    }
  }

  const report = {
    scenarioCount: scenarios.length,
    arms: Object.fromEntries(
      arms.map((arm) => {
        const b = agg[arm];
        return [
          arm,
          {
            completionRate: Number((b.completed / scenarios.length).toFixed(4)),
            setbackRecoveryRate: b.setbackTotal ? Number((b.setbackCompleted / b.setbackTotal).toFixed(4)) : 1,
            meanNetUtility: Number((b.totalUtility / scenarios.length).toFixed(2)),
            meanResourceSpent: Number((b.totalSpent / scenarios.length).toFixed(2)),
            latencyMs: { p50: percentile(b.times, 0.5), p95: percentile(b.times, 0.95) },
          },
        ];
      })
    ),
  };
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify(runPairedAB(), null, 2));
}
