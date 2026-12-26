import { defaultAuthorityPolicy, assertEvaluationOnly } from '../core/authority.js';
import { ROOT_PUCT_ENGINE_ID } from '../core/constants.js';
import {
  actionKey,
  assertActionIsLegal,
  validateAdapter,
  validateLegalActions,
  validateObservationPacket,
  validateOutcomePacket,
  validateTransitionResult,
} from '../core/contracts.js';
import { buildRecommendationPacket } from '../core/recommendation.js';
import { createSeededRandom, deriveSeed, sha256, compareCodeUnits } from '../core/determinism.js';
import { resolveExpertContext } from '../experts/expert-action-context.js';

function validateSearchArguments({ observerId, simulations, seed, cPuct, verifyMutations }) {
  if (typeof observerId !== 'string' || observerId.length === 0) throw new Error('observerId is required');
  if (!Number.isInteger(simulations) || simulations <= 0) throw new Error('simulations must be a positive integer');
  if (typeof seed !== 'bigint' && !(typeof seed === 'number' && Number.isSafeInteger(seed)) && !(typeof seed === 'string' && /^-?\d+$/.test(seed))) {
    throw new Error('seed must be a bigint, safe integer, or integer string');
  }
  if (!Number.isFinite(cPuct) || cPuct <= 0) throw new Error('cPuct must be finite and greater than zero');
  if (typeof verifyMutations !== 'boolean') throw new Error('verifyMutations must be a boolean');
}

function selectCandidate(stats, totalVisits, cPuct, seed, simulationIndex) {
  let selected = null;
  let selectedScore = -Infinity;
  for (const candidate of stats.values()) {
    const mean = candidate.visits === 0 ? 0 : candidate.valueSum / candidate.visits;
    const exploration = cPuct * candidate.prior * Math.sqrt(totalVisits + 1) / (1 + candidate.visits);
    const tieRandom = createSeededRandom(deriveSeed(seed, 'root-puct-tie', simulationIndex, candidate.key));
    const score = mean + exploration + tieRandom() * 1e-12;
    if (score > selectedScore) {
      selectedScore = score;
      selected = candidate;
    }
  }
  return selected;
}

export function recommend({
  adapter,
  state,
  observerId,
  simulations = 128,
  seed = 1n,
  cPuct = 1.4,
  expertContext = null,
  verifyMutations = true,
  actionPriors = null,
}) {
  validateSearchArguments({ observerId, simulations, seed, cPuct, verifyMutations });
  const { manifest } = validateAdapter(adapter);
  const authority = defaultAuthorityPolicy();
  assertEvaluationOnly(authority);

  /* Stage 2H — bounded advisory context.
   *
   * When no envelope is supplied this resolves to null and every downstream code
   * path is byte-identical to pre-Stage-2H Prime. The envelope is validated here,
   * before it can reach any arithmetic; it can only ever contribute one bounded
   * scalar to leaf evaluation. It never touches legalActions, never touches
   * priors, and cannot name an action. */
  const expertContextResolved = expertContext === null || expertContext === undefined
    ? null
    : resolveExpertContext(expertContext);

  const sourceStateHash = sha256(state);
  if (adapter.isTerminal(state)) throw new Error('Cannot recommend from a terminal state');

  const observation = validateObservationPacket(adapter.observe(state, observerId), manifest);
  if (verifyMutations && sha256(state) !== sourceStateHash) throw new Error('Adapter.observe mutated the source state');

  const legalActions = validateLegalActions(adapter.legalActions(state, observerId), { terminal: false });
  if (verifyMutations && sha256(state) !== sourceStateHash) throw new Error('Adapter.legalActions mutated the source state');

  const orderedActions = [...legalActions].sort((a, b) => compareCodeUnits(actionKey(a), actionKey(b)));

  /* Stage 2H.1: an action context is re-resolved against the LIVE legal set, so it
   * can only ever score actions Prime already declared legal. It cannot add, remove
   * or legalize an action — orderedActions is built before this line and is never
   * touched by it. */
  const expertContextBound = expertContextResolved === null
    ? null
    : resolveExpertContext(expertContext, { legalActions: orderedActions });
  const uniformPrior = 1 / orderedActions.length;
  const useAdapterPriors = actionPriors === null && typeof adapter.actionPriors === 'function';
  if (useAdapterPriors) actionPriors = adapter.actionPriors(adapter.cloneState(state), observerId);
  let resolvedPriors = null;
  if (actionPriors !== null && actionPriors !== undefined) {
    const raw = orderedActions.map((action) => {
      const value = actionPriors[action.actionId] ?? actionPriors[actionKey(action)];
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`Invalid actionPrior for ${action.actionId}: must be finite and > 0`);
      }
      return value;
    });
    const sum = raw.reduce((a, b) => a + b, 0);
    resolvedPriors = new Map(orderedActions.map((action, i) => [actionKey(action), raw[i] / sum]));
  }
  const stats = new Map(orderedActions.map((action) => {
    const key = actionKey(action);
    return [key, {
      key,
      action: structuredClone(action),
      visits: 0,
      valueSum: 0,
      prior: resolvedPriors ? resolvedPriors.get(key) : uniformPrior,
      terminalSamples: 0,
    }];
  }));

  for (let simulationIndex = 0; simulationIndex < simulations; simulationIndex += 1) {
    const selected = selectCandidate(stats, simulationIndex, cPuct, seed, simulationIndex);
    assertActionIsLegal(selected.action, legalActions);

    const actionBefore = verifyMutations ? sha256(selected.action) : null;
    const clone = adapter.cloneState(state);
    if (verifyMutations && sha256(clone) !== sourceStateHash) throw new Error('Adapter.cloneState changed state content');

    const transitionSeed = deriveSeed(seed, 'root-transition', simulationIndex, selected.key);
    const result = validateTransitionResult(adapter.step(clone, structuredClone(selected.action), {
      observerId,
      seed: transitionSeed,
      simulationIndex,
      random: createSeededRandom(transitionSeed),
      mode: 'detached-simulation',
    }));

    if (verifyMutations && sha256(state) !== sourceStateHash) throw new Error('Adapter.step mutated the source state');
    if (verifyMutations && sha256(selected.action) !== actionBefore) throw new Error('Adapter.step mutated the selected action descriptor');
    if (result.terminal !== adapter.isTerminal(result.state)) throw new Error('TransitionResult.terminal disagrees with adapter.isTerminal');

    let value = result.reward;
    if (result.terminal) {
      const terminalOutcome = validateOutcomePacket(adapter.outcome(result.state, observerId));
      if (!terminalOutcome.terminal) throw new Error('Terminal state produced a non-terminal OutcomePacket');
      value = terminalOutcome.scalar;
      selected.terminalSamples += 1;
    }
    if (!Number.isFinite(value)) throw new Error('Search evaluation must be finite');

    // Baseline mode takes the untouched value: no arithmetic is applied at all.
    const evaluatedValue = expertContextBound === null
      ? value
      : value + expertContextBound.adjustmentFor(selected.key);
    if (!Number.isFinite(evaluatedValue)) throw new Error('Context-adjusted evaluation must be finite');

    selected.visits += 1;
    selected.valueSum += evaluatedValue;
  }

  const ranking = [...stats.values()]
    .map((entry) => ({
      action: entry.action,
      visits: entry.visits,
      valueSum: entry.valueSum,
      meanValue: entry.visits === 0 ? 0 : entry.valueSum / entry.visits,
      prior: entry.prior,
      terminalSamples: entry.terminalSamples,
    }))
    .sort((a, b) =>
      b.visits - a.visits ||
      b.meanValue - a.meanValue ||
      compareCodeUnits(actionKey(a.action), actionKey(b.action))
    );

  if (verifyMutations && sha256(state) !== sourceStateHash) throw new Error('Recommendation mutated the source state');

  return buildRecommendationPacket({
    adapterManifest: manifest,
    priorSource: useAdapterPriors ? 'adapter' : actionPriors === null ? 'uniform' : 'provided',
    sourceStateHash,
    observation,
    legalActions: orderedActions,
    ranking,
    selected: ranking[0].action,
    seed,
    simulations,
    cPuct,
    engineId: ROOT_PUCT_ENGINE_ID,
    authority,
    expertContext: expertContextBound === null ? null : expertContextBound.packetBlock,
  });
}
