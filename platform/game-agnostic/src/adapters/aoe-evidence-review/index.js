/**
 * Sentinel Grid Built-In R0 Adapter: AOE Evidence Review (v2.3.0 / Kernel v0.9.0)
 *
 * Fast, deterministic single-goal evidence triage adapter backed by Sentinel Prime
 * Universal Root PUCT (`v0.9.0`, 16 simulations, ~1.2 ms p50) + Nexus/Oracle experts.
 *
 * Strictly R0 Shadow — never mutates caller input or dispatches live actions.
 */
import { CONTRACT_VERSION, KERNEL_VERSION } from '../../core/constants.js';
import { actionKey } from '../../core/contracts.js';
import { defineAdapter } from '../../sdk/define-adapter.js';
import { recommend } from '../../prime/root-puct.js';
import { verifyEvidence, evidenceExperts, assessExperts, conditionCovered, compareLimit } from './evidence.js';

export const AOE_GAME_ID = 'aoe-evidence-review';
export const AOE_SCHEMA_ID = 'aoe-evidence-review/observation';
export const AOE_OBSERVER_ID = 'aoe-reviewer';
export const AOE_ADAPTER_VERSION = '0.1.0';
export const AOE_KERNEL_VERSION = KERNEL_VERSION;

const EVIDENCE_STATES = ['missing', 'unresolved', 'cited', 'abstained'];
const REVIEW_ACTIONS = {
  missing: 'request-evidence',
  unresolved: 'review-evidence',
  cited: 'retain-aoe-verdict',
  abstained: 'retain-aoe-verdict',
};

function assertObserver(observer) {
  if (observer !== AOE_OBSERVER_ID) {
    throw new Error(`Unknown AOE shadow observer: ${observer}`);
  }
}

function legalActions(state, observer) {
  assertObserver(observer);
  if (state.score !== null) return [];
  return ['defer', REVIEW_ACTIONS[state.evidence]].map((name) => ({
    actionId: `${AOE_GAME_ID}/${name}`,
    actorId: observer,
    target: { kind: 'goal', id: state.goalId },
    parameters: {},
  }));
}

export const aoeEvidenceReviewAdapter = defineAdapter({
  manifest: () => ({
    contractVersion: CONTRACT_VERSION,
    gameId: AOE_GAME_ID,
    adapterId: 'aoe-evidence-review-adapter',
    adapterVersion: AOE_ADAPTER_VERSION,
    deterministic: true,
    observationSchemas: [{ schemaId: AOE_SCHEMA_ID, schemaVersion: 2, variableSize: false }],
    capabilities: {
      imperfectInformation: false,
      stochasticTransitions: false,
      simultaneousActions: false,
      variableObservationSize: false,
    },
    authority: { tier: 'R0', executionInterface: false },
    metadata: {
      kernelVersion: AOE_KERNEL_VERSION,
      purpose: 'aoe-single-goal-evidence-shadow-triage',
    },
  }),
  initialState: () => ({ goalId: 'fixture', evidence: 'missing', score: null }),
  cloneState: (state) => structuredClone(state),
  observe(state, observer) {
    assertObserver(observer);
    const experts = state.experts ?? null;
    return {
      contractVersion: CONTRACT_VERSION,
      gameId: AOE_GAME_ID,
      schemaId: AOE_SCHEMA_ID,
      schemaVersion: 2,
      observerId: observer,
      sequence: Number(state.score !== null),
      features: EVIDENCE_STATES.map((evidence) => Number(state.evidence === evidence)),
      featureShape: [EVIDENCE_STATES.length],
      metadata: experts
        ? {
            nexusUnresolved: Number(experts.nexus?.unresolved ?? 0),
            nexusDependencies: Number(experts.nexus?.dependencies ?? 0),
            oracleFrames: Number(experts.oracle?.frames ?? 0),
            oracleSufficient: Boolean(experts.oracle?.sufficient),
            oracleDeclining: Boolean(experts.oracle?.declining),
          }
        : {},
    };
  },
  legalActions,
  step(state, action, { observerId: observer, mode }) {
    if (mode !== 'detached-simulation') {
      throw new Error('AOE shadow transitions require detached simulation');
    }
    const legal = legalActions(state, observer).find(
      (candidate) => actionKey(candidate) === actionKey(action),
    );
    if (!legal) throw new Error('Illegal AOE shadow action');
    const score = Number(legal.actionId !== `${AOE_GAME_ID}/defer`);
    return { state: { ...state, score }, reward: score, terminal: true, events: [], info: {} };
  },
  isTerminal: (state) => state.score !== null,
  outcome(state, observer) {
    assertObserver(observer);
    return { scalar: state.score ?? 0, terminal: state.score !== null, vector: {}, metadata: {} };
  },
});

/**
 * Runs Sentinel Prime v0.9.0 Root PUCT (16 simulations) in strict R0 shadow mode
 * for a single AOE evidence finding.
 */
export function shadowRecommendation(id, finding, { simulations = 16, seed = 1n } = {}) {
  return recommend({
    adapter: aoeEvidenceReviewAdapter,
    state: { goalId: id, ...finding, score: null },
    observerId: AOE_OBSERVER_ID,
    simulations,
    seed,
  });
}

/**
 * Attaches strict R0 `sentinelGrid` shadow triage (`findings` + `recommendations`)
 * to an AOE result payload without mutating any caller input or AOE decision.
 */
export function withAoeEvidenceReview(result, inputs = result.goals, expertOptions = {}) {
  const decisions = new Map((result.decisions ?? []).map((decision) => [decision.id, decision]));
  const sources = new Map((inputs ?? []).map((input) => [input.id, input.sources]));
  const findings = (result.goals ?? []).map((goal) => {
    const input = { ...goal, sources: sources.get(goal.id) };
    const decision = decisions.get(goal.id);
    const experts = evidenceExperts(input, decision, expertOptions);
    const finding = verifyEvidence(input, decision);
    const lostAvailability = decision?.verdict === 'supported' && experts.oracle.availabilityDrop;
    if (
      finding.evidence === 'cited' &&
      (experts.nexus.unresolved || experts.oracle.declining || lostAvailability)
    ) {
      finding.evidence = 'unresolved';
      finding.reason = experts.nexus.unresolved
        ? 'missing-dependency'
        : lostAvailability
          ? 'declining-availability'
          : 'declining-goal-coverage';
    }
    return { id: goal.id, ...finding, experts };
  });
  const recommendations = findings.map(({ id, ...finding }) => shadowRecommendation(id, finding));
  return { ...result, sentinelGrid: { mode: 'shadow', recommendations, findings } };
}

export { verifyEvidence, evidenceExperts, assessExperts, conditionCovered, compareLimit };
