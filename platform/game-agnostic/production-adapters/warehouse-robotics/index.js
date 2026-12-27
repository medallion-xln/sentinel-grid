import { CONTRACT_VERSION } from '../../src/core/constants.js';
import { actionKey, assertActionIsLegal } from '../../src/core/contracts.js';
import { sha256 } from '../../src/core/determinism.js';
import { defineAdapter } from '../../src/sdk/define-adapter.js';
import { plan } from './planner.js';

const gameId = 'warehouse-robotics',
  schemaId = gameId + '/observation',
  actorId = 'warehouse-planner';
function check(id) {
  if (id !== actorId) throw Error('Unknown warehouse observer');
}
export function createAdapter({ nodeLimit = 20000 } = {}) {
  function prepare(obs) {
    const proposal = plan(obs, nodeLimit);
    return { obs: structuredClone(obs), proposal, planId: sha256([obs, proposal]), score: null };
  }
  function legalActions(state, id) {
    check(id);
    if (state.score !== null) return [];
    const actions = [{ actionId: gameId + '/hold', actorId, target: null, parameters: {} }];
    if (state.proposal.score > 0)
      actions.push({
        actionId: gameId + '/recommend-plan',
        actorId,
        target: { kind: 'plan', id: state.planId },
        parameters: { score: state.proposal.score },
      });
    return actions;
  }
  return defineAdapter({
    manifest: () => ({
      contractVersion: CONTRACT_VERSION,
      gameId,
      adapterId: gameId + '-adapter',
      adapterVersion: '1.0.0',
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
      metadata: { snapshotIngestion: true, nodeLimit, horizon: 'single-decision' },
    }),
    initialState(seed = 1n) {
      return prepare({
        nodes: ['rack', 'dock'],
        lanes: [{ origin: 'rack', destination: 'dock', minutes: 1 + Number(seed % 3n) }],
        robots: [
          { id: 'R', node: 'rack', capacity: 4, range: 10, ready: 0, shiftEnd: 15, skills: ['cart'] },
        ],
        stations: [{ id: 'S', node: 'dock', ready: 0 }],
        jobs: [
          {
            id: 'J',
            pickup: 'rack',
            station: 'S',
            skill: 'cart',
            value: 20,
            load: 1,
            release: 0,
            deadline: 10,
            service: 2,
          },
        ],
      });
    },
    cloneState: (s) => structuredClone(s),
    importSnapshot(obs, context) {
      if (
        context.mode !== 'detached-snapshot-ingestion' ||
        context.formatId !== schemaId ||
        context.formatVersion !== 1
      )
        throw Error('Invalid warehouse context');
      return prepare(obs);
    },
    observe({ obs, proposal: p, planId, score }, observerId) {
      check(observerId);
      const features = [
        obs.robots.length,
        obs.stations.length,
        obs.jobs.length,
        p.deferred.length,
        p.travel,
        p.baseline,
        p.score,
        p.gap,
      ];
      return {
        contractVersion: CONTRACT_VERSION,
        gameId,
        schemaId,
        schemaVersion: 1,
        observerId,
        sequence: Number(score !== null),
        features,
        featureShape: [features.length],
        metadata: { planId },
      };
    },
    legalActions,
    actionPriors(state, id) {
      const actions = legalActions(state, id);
      return Object.fromEntries(
        actions.map((a) => [actionKey(a), actions.length === 1 ? 1 : a.target ? 0.9 : 0.1]),
      );
    },
    step(state, action, { observerId, mode }) {
      if (mode && mode !== 'detached-simulation') throw Error('Detached simulation required');
      assertActionIsLegal(action, legalActions(state, observerId));
      const score = action.target ? state.proposal.score / state.proposal.upperBound : 0;
      return {
        state: { ...state, score },
        reward: score,
        terminal: true,
        events: [],
        info: { appliedActionKey: actionKey(action) },
      };
    },
    isTerminal: (s) => s.score !== null,
    outcome(state, id) {
      check(id);
      return {
        scalar: state.score ?? 0,
        terminal: state.score !== null,
        vector: { plannedUtility: state.proposal.score },
        metadata: { objective: 'completed job value less travel minutes' },
      };
    },
  });
}
