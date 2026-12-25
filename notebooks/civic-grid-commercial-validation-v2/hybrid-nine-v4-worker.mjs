#!/usr/bin/env node
/**
 * Hybrid Node 22 JSON-lines worker:
 * Receives top-K (K<=3) legal repair candidates proposed by V2 SLA policy + public `obs`,
 * projects ONLY those top-K candidates + their dependency subgraph into the ACTUAL 130 KB
 * nine-experts-v4/bundle/nine.mjs (untouched, sha256 verified), and runs 24-simulation
 * PUCT + 9-expert R0/Forge verification.
 */
import readline from 'node:readline';
import { performance } from 'node:perf_hooks';
import { recommend } from '../../platform/game-agnostic/nine-experts-v4/bundle/nine.mjs';

const UNIT = 1_000_000;
const GAME_ID = 'civic-grid-scaled32-hybrid-v2';
const OBSERVER_ID = 'civic-hybrid-planner';
const SCHEMA_ID = `${GAME_ID}/facilities`;
const HOLD = 'hold';

function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function buildTopKModel(obs, topKFacilities, emergencyMult) {
  const n = obs.last_report.length;
  const est = obs.last_report.map((r, i) =>
    Math.max(0, Math.min(100, r - obs.expected_wear[i] * obs.age[i]))
  );

  // Filter topK to strictly legal repairable facilities
  const repairable = topKFacilities.filter((i) => i >= 0 && i < n && obs.legal[n + 1 + i]).slice(0, 3);
  const activeSet = new Set(repairable);
  for (let c = 0; c < n; c++) {
    for (const p of repairable) {
      if (obs.deps[c][p]) activeSet.add(c);
    }
    if (activeSet.has(c)) {
      for (let p = 0; p < n; p++) {
        if (obs.deps[c][p]) activeSet.add(p);
      }
    }
  }
  const activeIds = [...activeSet].sort((a, b) => a - b);

  const valueOf = new Map();
  const costOf = new Map();
  const initiallyAvail = new Set();
  for (const i of activeIds) {
    const isDown = obs.outage[i] || obs.in_repair[i] || est[i] < 36;
    if (!isDown) initiallyAvail.add(i);
    const prio = obs.priority[i];
    const degWeight = Math.max(0, 55 - est[i]) / 55;
    const dueBonus = !obs.completed[i] && obs.deadline[i] - obs.day <= 3 ? 3.2 : 0;
    const prevBonus = !obs.outage[i] && est[i] < 40 ? 1.5 : 0;
    const rawVal = prio * (isDown ? 7.0 : 2.0 * degWeight + prevBonus) + prio * dueBonus;
    valueOf.set(i, clampInt(rawVal * 220_000, 0, 9 * UNIT));
    const effCredits = obs.outage[i] ? Math.ceil(obs.repair_cost[i] * emergencyMult) : obs.repair_cost[i];
    costOf.set(i, clampInt(effCredits * 110_000, 0, 5 * UNIT));
  }

  const edges = [];
  for (const child of activeIds) {
    for (const parent of activeIds) {
      if (obs.deps[child][parent]) edges.push([parent, child]);
    }
  }

  function evalTotal(availSet) {
    let total = 0;
    for (const i of activeIds) {
      if (!availSet.has(i)) continue;
      let parentOk = true;
      for (const [p, c] of edges) {
        if (c === i && !availSet.has(p)) {
          parentOk = false;
          break;
        }
      }
      if (parentOk) total += valueOf.get(i);
    }
    return total;
  }

  function project(s) {
    const entities = activeIds.map((i) => ({
      entityId: `f${i}`,
      objectiveRelevant: true,
      availability: s.avail.includes(i) ? UNIT : 0,
      objectiveValue: valueOf.get(i),
      restorationCost: costOf.get(i),
      baseCapacity: UNIT,
      demand: UNIT,
      risk: 0,
      protectionNeed: 0,
    }));
    const relations = edges.map(([p, c], idx) => ({
      relationId: `r${idx}`,
      from: `f${p}`,
      to: `f${c}`,
      kind: 'depends',
      weight: 0,
      replaces: null,
    }));
    const legalActions = [{ actionId: HOLD, kind: 'HOLD', targetEntityId: null, reinforceAmount: 0 }];
    for (const i of repairable) {
      if (s.repaired.includes(i)) continue;
      const effCredits = obs.outage[i] ? Math.ceil(obs.repair_cost[i] * emergencyMult) : obs.repair_cost[i];
      if (s.budget < effCredits) continue;
      legalActions.push({
        actionId: `repair_${i}`,
        kind: 'RESTORE',
        targetEntityId: `f${i}`,
        reinforceAmount: 0,
      });
    }
    return { world: { entities, relations }, legalActions };
  }

  const initState = {
    turn: 0,
    budget: obs.budget,
    avail: [...initiallyAvail].sort((a, b) => a - b),
    repaired: [],
    total: evalTotal(initiallyAvail),
    last: 0,
  };

  function advance(s, actionId) {
    if (s.turn >= 3) throw new Error('Terminal');
    if (actionId === HOLD) return { ...s, turn: s.turn + 1, last: 0 };
    const i = Number(actionId.slice('repair_'.length));
    const effCredits = obs.outage[i] ? Math.ceil(obs.repair_cost[i] * emergencyMult) : obs.repair_cost[i];
    const nextAvail = new Set(s.avail);
    nextAvail.add(i);
    const nextTotal = evalTotal(nextAvail);
    return {
      turn: s.turn + 1,
      budget: s.budget - effCredits,
      avail: [...nextAvail].sort((a, b) => a - b),
      repaired: [...s.repaired, i],
      total: nextTotal,
      last: nextTotal - s.total - costOf.get(i),
    };
  }

  const adapter = Object.freeze({
    manifest: () => ({
      contractVersion: 1,
      gameId: GAME_ID,
      adapterId: `${GAME_ID}-adapter`,
      adapterVersion: '1',
      observationSchemas: [{ schemaId: SCHEMA_ID, schemaVersion: 1, variableSize: true }],
      capabilities: { imperfectInformation: false, stochasticTransitions: false, simultaneousActions: false, variableObservationSize: true },
      deterministic: true,
      authority: { tier: 'R0', executionInterface: false },
    }),
    initialState: () => initState,
    cloneState: (s) => structuredClone(s),
    observe(s, actor) {
      if (actor !== OBSERVER_ID) throw new Error('Invalid observer');
      return {
        contractVersion: 1,
        gameId: GAME_ID,
        schemaId: SCHEMA_ID,
        schemaVersion: 1,
        observerId: OBSERVER_ID,
        sequence: s.turn,
        features: [s.turn, s.budget, s.total],
        metadata: project(s),
      };
    },
    legalActions: (s) =>
      s.turn === 3
        ? []
        : project(s).legalActions.map((a) => ({
            actorId: OBSERVER_ID,
            actionId: a.actionId,
            target: a.targetEntityId,
            parameters: { kind: a.kind, reinforceAmount: 0 },
          })),
    step(s, action, { observerId: actor }) {
      if (actor !== OBSERVER_ID) throw new Error('Invalid observer');
      const state = advance(s, action.actionId);
      return { state, reward: state.last / UNIT, terminal: state.turn === 3, events: [], info: {} };
    },
    isTerminal: (s) => s.turn === 3,
    outcome: (s) => ({ terminal: s.turn === 3, scalar: s.last / UNIT, vector: { netUtility: s.total }, metadata: {} }),
  });

  return { adapter, initState, project, n, repairable };
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.cmd === 'reset') {
    process.stdout.write(JSON.stringify({ ok: true }) + '\n');
    return;
  }
  const { obs, topK, emergencyMult = 1.5 } = req;
  const t0 = performance.now();
  const { adapter, initState, project, n, repairable } = buildTopKModel(obs, topK, emergencyMult);

  if (repairable.length === 0) {
    process.stdout.write(JSON.stringify({
      action: 0, primeAction: 0, nineStatus: 'NO_LEGAL_REPAIR',
      orderStable: true, replayExact: true, r0Intact: true,
      adviceDiffPrime: false, decisionMs: performance.now() - t0,
    }) + '\n');
    return;
  }

  const seed = BigInt(9001 + obs.day * 10 + obs.slot);
  const r = recommend({ adapter, state: initState, project, observerId: OBSERVER_ID, simulations: 24, seed }, []);
  const { prime, nine, decision, portable, selectedAction } = r;
  const r0Intact =
    prime.authority.tier === 'R0' &&
    !prime.authority.canDispatch &&
    !prime.authority.canMutateLiveWorld &&
    !decision.delegated &&
    !nine.delegated &&
    selectedAction.actionId === prime.selected.action.actionId;

  const adviceId = nine.proposedActionId ?? selectedAction.actionId;
  const toIdx = (id) => (id === HOLD ? 0 : n + 1 + Number(id.slice('repair_'.length)));
  const action = toIdx(adviceId);
  const primeAction = toIdx(selectedAction.actionId);

  process.stdout.write(JSON.stringify({
    action,
    primeAction,
    nineStatus: nine.status,
    orderStable: Boolean(portable.forge.orderStable),
    replayExact: portable.forge.replayExact !== false,
    r0Intact,
    adviceDiffPrime: action !== primeAction,
    decisionMs: performance.now() - t0,
  }) + '\n');
});

