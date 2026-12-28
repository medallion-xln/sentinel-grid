import { CONTRACT_VERSION } from '../../src/core/constants.js';
import { actionKey, assertActionIsLegal } from '../../src/core/contracts.js';
import { createSeededRandom } from '../../src/core/determinism.js';
import { defineAdapter } from '../../src/sdk/define-adapter.js';
import { loadCivicV2Policy } from './v2-sla-policy.mjs';

const gameId = 'civic-grid';
const schemaId = 'civic-grid/public-observation';
const actorId = 'civic-planner';

function checkObserver(id) {
  if (id !== actorId) throw new Error('Unknown Civic Grid observer');
}

function validateObservation(obs) {
  const n = obs.last_report.length;
  for (const [key, values] of Object.entries(obs)) {
    if (Array.isArray(values) && values.length !== (key === 'legal' ? 2 * n + 1 : n)) {
      throw new Error('Invalid Civic Grid vector length: ' + key);
    }
  }
  if (!obs.legal.some(Boolean)) throw new Error('Empty legal mask');
  for (let i = 0; i < n; i++) {
    if (obs.deps[i].length !== n || obs.deps[i][i]) throw new Error('Invalid dependency matrix');
    if (obs.priority[i] <= 0 || obs.expected_wear[i] <= 0) throw new Error('Expected positive priority and wear');
    const inspect = obs.legal[i + 1];
    const repair = obs.legal[n + i + 1];
    const cost = (obs.effective_repair_cost ?? obs.repair_cost)[i];
    if ((inspect && obs.budget < 1) || (repair && obs.budget < cost)) throw new Error('Action exceeds budget');
    if ((inspect || repair) && (obs.in_repair[i] ||
        (obs.skill && obs.crew_skill !== undefined && obs.skill[i] !== obs.crew_skill))) {
      throw new Error('Facility unavailable to crew');
    }
  }
}

function example(n, seed) {
  const random = createSeededRandom(seed);
  const vector = fn => Array.from({ length: n }, (_, i) => fn(i));
  const last_report = vector(() => Math.floor(random() * 90) + 10);
  return {
    day: 6, days_left: 24, budget: 120, budget_initial: 180,
    last_report, age: vector(() => 0), outage: last_report.map(x => x < 25),
    in_repair: vector(() => false), priority: vector(i => i === 0 ? 2.4 : 1),
    expected_wear: vector(() => 2), repair_cost: vector(() => 6),
    effective_repair_cost: last_report.map(x => x < 25 ? 9 : 6),
    repair_days: vector(() => 1), zone: vector(i => i % 4),
    deadline: vector(i => 7 + i % 12), completed: vector(() => false),
    deps: vector(i => vector(j => i > 0 && j === 0)),
    legal: Array(2 * n + 1).fill(true),
  };
}

function legalActions(state, observerId) {
  checkObserver(observerId);
  if (state.decision) return [];
  const n = state.obs.last_report.length;
  return state.obs.legal.flatMap((allowed, index) => {
    if (!allowed) return [];
    const kind = index === 0 ? 'wait' : index <= n ? 'inspect' : 'repair';
    return [{
      actionId: 'civic-grid/' + kind, actorId,
      target: index === 0 ? null : { kind: 'facility', id: String((index - 1) % n) },
      parameters: { index },
    }];
  });
}

export function createAdapter({ facilityCount }) {
  const policy = loadCivicV2Policy();

  // Cache only derived policy values on the detached copy, never in the input envelope.
  function prepare(obs) {
    validateObservation(obs);
    const scores = policy.scoreAll(obs);
    const best = policy.selectAction(obs);
    const values = Array.from(scores, (score, i) => {
      if (!obs.legal[i]) return null;
      if (!Number.isFinite(score)) throw new Error('Non-finite Civic Grid score');
      // Relative policy utility, with the frozen policy's first-index tie break.
      return i === best ? 1 : 0.99 * Math.exp(Math.min(0, score - scores[best]));
    });
    return { obs, values, decision: null };
  }

  return defineAdapter({
    manifest() {
      return {
        contractVersion: CONTRACT_VERSION, gameId, adapterId: 'civic-grid-adapter',
        adapterVersion: '0.1.0', deterministic: true,
        observationSchemas: [{ schemaId, schemaVersion: 1, variableSize: true }],
        capabilities: { imperfectInformation: true, stochasticTransitions: false,
          simultaneousActions: false, variableObservationSize: true },
        authority: { ...policy.authority, executionInterface: false },
        metadata: { policy: policy.version, weightsSha256: policy.weightsSha256,
          snapshotIngestion: true, horizon: 'single-decision' },
      };
    },
    initialState(seed = 1n) { return prepare(example(facilityCount, seed)); },
    cloneState: state => structuredClone(state),
    importSnapshot(payload, context) {
      if (context.mode !== 'detached-snapshot-ingestion' ||
          context.formatId !== schemaId || context.formatVersion !== 1) {
        throw new Error('Invalid Civic Grid snapshot context');
      }
      return prepare(structuredClone(payload));
    },
    observe({ obs, values, decision }, observerId) {
      checkObserver(observerId);
      const features = [obs.day, obs.days_left, obs.budget, obs.budget_initial,
        ...values.map(value => value ?? -1), decision?.index ?? -1];
      return { contractVersion: CONTRACT_VERSION, gameId, schemaId, schemaVersion: 1,
        observerId, sequence: obs.day, features, featureShape: [features.length],
        metadata: { facilityCount: obs.last_report.length, policy: policy.version } };
    },
    legalActions,
    actionPriors(state, observerId) {
      return Object.fromEntries(legalActions(state, observerId).map(action =>
        [actionKey(action), Math.max(1e-6, state.values[action.parameters.index])]));
    },
    step(state, action, { observerId }) {
      assertActionIsLegal(action, legalActions(state, observerId));
      const { index } = action.parameters;
      const reward = state.values[index];
      return { state: { ...state, decision: { index } }, reward, terminal: true,
        events: [], info: { appliedActionKey: actionKey(action) } };
    },
    isTerminal: state => state.decision !== null,
    outcome({ values, decision }, observerId) {
      checkObserver(observerId);
      return { scalar: decision ? values[decision.index] : 0, terminal: decision !== null, vector: { actionIndex: decision?.index ?? -1 },
        metadata: { objective: 'relative V2 SLA policy utility' } };
    },
  });
}
