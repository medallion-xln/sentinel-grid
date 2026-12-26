import { CONTRACT_VERSION } from '../../src/core/constants.js';
import { actionKey, assertActionIsLegal } from '../../src/core/contracts.js';
import { createSeededRandom } from '../../src/core/determinism.js';
import { defineAdapter } from '../../src/sdk/define-adapter.js';

const gameId = 'aoe-evidence-review';
const adapterId = 'aoe-evidence-review-adapter';
const adapterVersion = '2.1.0';
const schemaId = 'aoe-evidence-review/observation';
const observerId = 'aoe-reviewer';
const evidenceStates = ['missing', 'unresolved', 'cited'];
const reviewActions = {
  missing: 'request-evidence',
  unresolved: 'review-evidence',
  cited: 'retain-aoe-verdict',
};

function assertObserver(observer) {
  if (observer !== observerId) throw new Error('Unknown AOE shadow observer');
}

function validateSnapshot(obs) {
  if (!obs || typeof obs !== 'object') throw new Error('Invalid AOE snapshot');
  if (typeof obs.goalId !== 'string' || !obs.goalId.trim()) throw new Error('Missing AOE goalId');
  if (!evidenceStates.includes(obs.evidence)) throw new Error('Invalid AOE evidence state');
  if (!Number.isInteger(obs.nexusUnresolved) || obs.nexusUnresolved < 0) throw new Error('Invalid nexusUnresolved');
  if (!Number.isInteger(obs.nexusDependencies) || obs.nexusDependencies < 0) throw new Error('Invalid nexusDependencies');
  if (obs.nexusUnresolved > obs.nexusDependencies && obs.nexusDependencies > 0) {
    throw new Error('nexusUnresolved cannot exceed nexusDependencies');
  }
  if (!Number.isInteger(obs.oracleFrames) || obs.oracleFrames < 0) throw new Error('Invalid oracleFrames');
  if (typeof obs.oracleSufficient !== 'boolean' || typeof obs.oracleDeclining !== 'boolean') {
    throw new Error('Invalid Oracle boolean flags');
  }
}

function effectiveEvidence(obs, requireOfficialSource) {
  if (obs.evidence === 'cited' && ((requireOfficialSource && obs.nexusUnresolved > 0) || obs.oracleDeclining)) {
    return 'unresolved';
  }
  return obs.evidence;
}

export function createAdapter({ maxGoals = 32, requireOfficialSource = true } = {}) {
  function prepare(obs) {
    validateSnapshot(obs);
    return {
      obs: structuredClone(obs),
      effective: effectiveEvidence(obs, requireOfficialSource),
      score: null,
    };
  }

  function legalActions(state, observer) {
    assertObserver(observer);
    if (state.score !== null) return [];
    return ['defer', reviewActions[state.effective]].map((name) => ({
      actionId: `${gameId}/${name}`,
      actorId: observer,
      target: { kind: 'goal', id: state.obs.goalId },
      parameters: {},
    }));
  }

  return defineAdapter({
    manifest() {
      return {
        contractVersion: CONTRACT_VERSION,
        gameId,
        adapterId,
        adapterVersion,
        deterministic: true,
        observationSchemas: [{ schemaId, schemaVersion: 1, variableSize: false }],
        capabilities: {
          imperfectInformation: false,
          stochasticTransitions: false,
          simultaneousActions: false,
          variableObservationSize: false,
        },
        authority: {
          tier: 'R0',
          canDispatch: false,
          canMutateLiveWorld: false,
          executionInterface: false,
        },
        metadata: {
          maxGoals,
          requireOfficialSource,
          snapshotIngestion: true,
          horizon: 'single-decision',
        },
      };
    },
    initialState(seed = 1n) {
      const rng = createSeededRandom(seed);
      const evidence = evidenceStates[Math.floor(rng() * evidenceStates.length)];
      const nexusDependencies = 4;
      const nexusUnresolved = evidence === 'cited' ? 0 : Math.floor(rng() * 2) + 1;
      const oracleFrames = Math.floor(rng() * 4);
      const oracleSufficient = oracleFrames >= 3;
      const oracleDeclining = oracleSufficient && rng() < 0.5;
      return prepare({
        goalId: `aoe-goal-${Number(seed % 10000n)}`,
        evidence,
        nexusUnresolved,
        nexusDependencies,
        oracleFrames,
        oracleSufficient,
        oracleDeclining,
      });
    },
    cloneState: (state) => structuredClone(state),
    importSnapshot(payload, context) {
      if (
        context.mode !== 'detached-snapshot-ingestion' ||
        context.formatId !== schemaId ||
        context.formatVersion !== 1
      ) {
        throw new Error('Invalid AOE snapshot context');
      }
      return prepare(payload);
    },
    observe(state, observer) {
      assertObserver(observer);
      const { obs, effective, score } = state;
      const features = [
        ...evidenceStates.map((ev) => Number(effective === ev)),
        obs.nexusUnresolved,
        obs.nexusDependencies,
        obs.oracleFrames,
        Number(obs.oracleSufficient),
        Number(obs.oracleDeclining),
      ];
      return {
        contractVersion: CONTRACT_VERSION,
        gameId,
        schemaId,
        schemaVersion: 1,
        observerId: observer,
        sequence: Number(score !== null),
        features,
        featureShape: [features.length],
        metadata: {
          nexusUnresolved: obs.nexusUnresolved,
          nexusDependencies: obs.nexusDependencies,
          oracleFrames: obs.oracleFrames,
          oracleSufficient: obs.oracleSufficient,
          oracleDeclining: obs.oracleDeclining,
        },
      };
    },
    legalActions,
    actionPriors(state, observer) {
      const actions = legalActions(state, observer);
      return Object.fromEntries(
        actions.map((action) => [
          actionKey(action),
          action.actionId === `${gameId}/defer` ? 0.1 : 0.9,
        ])
      );
    },
    step(state, action, { observerId: observer, mode }) {
      if (mode && mode !== 'detached-simulation') {
        throw new Error('AOE shadow transitions require detached simulation');
      }
      assertActionIsLegal(action, legalActions(state, observer));
      const score = Number(action.actionId !== `${gameId}/defer`);
      return {
        state: { ...state, score },
        reward: score,
        terminal: true,
        events: [],
        info: { appliedActionKey: actionKey(action) },
      };
    },
    isTerminal: (state) => state.score !== null,
    outcome(state, observer) {
      assertObserver(observer);
      return {
        scalar: state.score ?? 0,
        terminal: state.score !== null,
        vector: { effectiveIndex: evidenceStates.indexOf(state.effective) },
        metadata: { objective: 'R0 shadow evidence triage' },
      };
    },
  });
}
