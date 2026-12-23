import { deepFreeze, sha256 } from '../core/determinism.js';
import { recommend } from '../prime/root-puct.js';
import { DOMAIN, FEATURE_NAMES, EXPERTS, portfolio } from './relational.js';
export const VERSION = 'SENTINEL_SELECTIVE_MIXTURE_V1';
export const PRECISION_FLOOR = 0.99;
export const lex = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export function scoreRows(model, rows) {
  return rows.map(row => row.reduce((s, v, j) => s + (v - model.mu[j]) / model.sd[j] * model.w[j], 0));
}
export function probabilities(scores) {
  const m = Math.max(...scores), exp = scores.map(s => Math.exp(s - m)), total = exp.reduce((s, x) => s + x, 0);
  return exp.map(v => v / total);
}
export function choice(scores, actions, fallback) {
  const max = Math.max(...scores), tied = actions.filter((a, i) => scores[i] === max).map(a => a.actionId);
  return tied.includes(fallback) ? fallback : tied.sort(lex)[0];
}
export function proposal(model, p, actions, primeActionId) {
  const scores = scoreRows(model, p.features), probs = probabilities(scores), proposed = choice(scores, actions, primeActionId);
  const i = actions.findIndex(a => a.actionId === proposed), b = actions.findIndex(a => a.actionId === primeActionId);
  const ordered = [...probs].sort((a, b) => b - a);
  const agree = EXPERTS.map(k => choice(p.scores[k], actions, primeActionId) === proposed ? 1 : 0);
  return { proposed, scores, probabilities: probs, gateFeatures: [probs[i], ordered[0] - (ordered[1] ?? 0), probs[i] - probs[b], ...agree] };
}
export function gateScore(model, row) {
  const dot = model.w.at(-1) + row.reduce((s, v, j) => s + (v - model.mu[j]) / model.sd[j] * model.w[j], 0);
  return 1 / (1 + Math.exp(-dot));
}
function checkModel(m, width, bias = false) {
  if (!m || !Array.isArray(m.w) || m.w.length !== width + Number(bias) || !m.w.every(Number.isFinite)
    || !Array.isArray(m.mu) || m.mu.length !== width || !m.mu.every(Number.isFinite)
    || !Array.isArray(m.sd) || m.sd.length !== width || !m.sd.every(x => Number.isFinite(x) && x > 0)) throw Error('MIXTURE_MODEL_INVALID');
}
export function createMixture(artifact) {
  const model = deepFreeze(structuredClone(artifact));
  const { modelHash, ...body } = model;
  if (sha256(body) !== modelHash || model.version !== VERSION || model.domain !== DOMAIN || model.featureSchemaHash !== sha256(FEATURE_NAMES)) throw Error('MIXTURE_MODEL_IDENTITY');
  checkModel(model.ranker, FEATURE_NAMES.length); checkModel(model.gate, 8, true);
  const c = model.calibration;
  if (!c || c.precisionFloor !== PRECISION_FLOOR || !(c.threshold >= 0 && c.threshold <= 1) || typeof c.enabled !== 'boolean') throw Error('MIXTURE_CALIBRATION_INVALID');
  // Calibration is a recorded measurement, not a qualification or authority token.
  if (c.enabled && (!(c.lowerBound >= PRECISION_FLOOR) || !Number.isInteger(c.n) || c.n < 1 || !Number.isInteger(c.correct) || c.correct !== c.n)) throw Error('MIXTURE_CALIBRATION_INSUFFICIENT');
  function comparePublic({ world, legalActions, primeActionId, observationId, sequence, omit = [] }) {
    if (typeof observationId !== 'string' || !observationId || !Number.isSafeInteger(sequence) || sequence < 0) throw Error('MIXTURE_OBSERVATION_IDENTITY');
    if (!Array.isArray(legalActions) || !legalActions.some(a => a.actionId === primeActionId)) throw Error('MIXTURE_ILLEGAL_BASELINE');
    if (!Array.isArray(omit) || omit.some(x => !EXPERTS.includes(x))) throw Error('MIXTURE_ABLATION_INVALID');
    let p, r, confidence = null, reason, chosen = primeActionId;
    try { p = portfolio(world, legalActions, { omit }); }
    catch (error) { reason = error.message; }
    if (p) {
      r = proposal(model.ranker, p, legalActions, primeActionId);
      confidence = gateScore(model.gate, r.gateFeatures);
      if (r.proposed === primeActionId) reason = 'AGREEMENT';
      else if (omit.length) reason = 'ABLATION_NOT_CALIBRATED';
      else if (!c.enabled) reason = 'CALIBRATION_BELOW_099_FLOOR';
      else if (confidence < c.threshold) reason = 'INSUFFICIENT_DECISION_CONFIDENCE';
      else { reason = 'CALIBRATED_EXPERIMENTAL_DELEGATION'; chosen = r.proposed; }
    }
    const record = { version: VERSION, domain: DOMAIN, modelHash, inputDigest: sha256({ world, legalActions }), observationId, sequence,
      owner: 'PRIME', baselineActionId: primeActionId, selectedActionId: chosen, proposedActionId: r?.proposed ?? null,
      delegated: chosen !== primeActionId, abstainedFromDelegation: chosen === primeActionId && reason !== 'AGREEMENT', reason,
      confidence, confidenceMeaning: 'estimated probability of an optimal improvement over baseline; calibration applies only to the recorded domain',
      qualification: 'EXPERIMENTAL_NOT_QUALIFIED', authority: { tier: 'R0', canDispatch: false, canMutateLiveWorld: false },
      trace: { expertStatus: p?.expertStatus ?? null, scores: r?.scores ?? null, compute: p?.compute ?? { expertEvaluations: 0, simulatorCalls: 0 },
        valueSemantics: 'dimensionless learned ranking logits, not simulator reward; correlated expert outputs enter one joint ranker',
        oracle: 'NO_ACTION_MAPPING_OR_TEMPORAL_HISTORY', omit } };
    return deepFreeze({ ...record, recommendationHash: sha256(record) });
  }
  return Object.freeze({ modelHash, comparePublic,
    recommend({ adapter, state, observerId, project, simulations = 128, seed = 1n }) {
      const before = sha256(state), prime = recommend({ adapter, state, observerId, simulations, seed });
      const view = project(structuredClone(state), prime); // caller-owned, explicitly public projection
      const decision = comparePublic({ ...view, primeActionId: prime.selected.action.actionId, observationId: prime.input.observationHash, sequence: prime.input.sequence });
      const selected = prime.ranking.find(r => r.action.actionId === decision.selectedActionId);
      if (!selected || new Set(prime.ranking.map(r => r.action.actionId)).size !== prime.ranking.length
        || sha256([...view.legalActions.map(a => a.actionId)].sort()) !== sha256(prime.ranking.map(r => r.action.actionId).sort())) throw Error('MIXTURE_LEGAL_MENU_BINDING');
      if (sha256(state) !== before) throw Error('MIXTURE_SOURCE_MUTATED');
      return deepFreeze({ prime, decision, selectedAction: selected.action });
    },
    replay(request, expected) {
      const { recommendationHash, ...record } = expected;
      if (sha256(record) !== recommendationHash) throw Error('MIXTURE_RECORD_TAMPERED');
      const actual = comparePublic(request);
      return { pass: actual.recommendationHash === recommendationHash, actual };
    } });
}
