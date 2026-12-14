// Experimental public-state portfolio. No evaluator, generator, outcome or training imports.
import { evaluateStage2L17Nexus } from '../lab/stage2l17-live-substitute-hold-nexus.js';
import { evaluateValueAwareNexus } from '../lab/stage2l13-value-aware-nexus.js';
import { deepFreeze, sha256 } from '../core/determinism.js';
export const DOMAIN = 'RELATIONAL_PUBLIC_UTILITY_V1';
export const KINDS = ['HOLD', 'RESTORE', 'REINFORCE', 'PROTECT', 'BYPASS'];
const fields = ['objectiveValue', 'demand', 'baseCapacity', 'availability', 'risk', 'protectionNeed', 'restorationCost'];
const terms = ['structuralImportance', 'objectiveRelevance', 'relationalBenefit', 'actionCostPenalty', 'riskAdjustment', 'redundancyAdjustment', 'remainingBlockerCount', 'objectiveSupportCount', 'contradictionCount', 'finalRelationalUtility', 'substituteCount', 'liveSubstituteCount', 'substituteCoverage', 'alreadyDeliveringValue', 'newlyDeliveredValue'];
export const EXPERTS = ['LOCAL_VALUE', 'NEXUS_13', 'NEXUS_17', 'RISK', 'COST'];
export const FEATURE_NAMES = deepFreeze([...EXPERTS.map(x => `rank.${x}`), ...fields, 'riskValue', 'capacityDeficit', 'unavailable', ...terms, ...KINDS.flatMap(k => ['bias', ...fields, 'riskValue', 'capacityDeficit', 'unavailable'].map(f => `${k}.${f}`))]);
const assert = (v, m) => { if (!v) throw Error(`MIXTURE_INPUT:${m}`); };
const only = (v, keys) => { assert(v && typeof v === 'object' && !Array.isArray(v), 'object required'); for (const k of Object.keys(v)) assert(keys.includes(k), `undeclared field ${k}`); };
export function validatePublic(world, actions) {
  only(world, ['entities', 'relations']);
  assert(Array.isArray(world.entities) && world.entities.length > 0 && world.entities.length <= 64, 'entity budget');
  assert(Array.isArray(world.relations) && world.relations.length <= 256, 'relation budget');
  const ids = new Set();
  for (const e of world.entities) {
    only(e, ['entityId', ...fields, 'objectiveRelevant']);
    assert(typeof e.entityId === 'string' && e.entityId && !ids.has(e.entityId), 'entity identity'); ids.add(e.entityId);
    for (const f of fields) assert(Number.isSafeInteger(e[f]) && e[f] >= 0 && e[f] <= 10000000, `missing/out-of-range ${f}`);
    assert(typeof e.objectiveRelevant === 'boolean', 'objectiveRelevant');
  }
  for (const r of world.relations) {
    only(r, ['relationId', 'kind', 'from', 'to', 'replaces', 'weight']);
    assert(['depends', 'supports', 'protects', 'inhibits', 'amplifies', 'substitutes', 'conflicts'].includes(r.kind), 'relation kind');
    assert(ids.has(r.from) && ids.has(r.to), 'relation endpoint');
    assert(Number.isSafeInteger(r.weight) && Math.abs(r.weight) <= 10000000, 'relation weight');
    if (r.replaces != null) assert(ids.has(r.replaces), 'substitute target');
  }
  assert(Array.isArray(actions) && actions.length > 0 && actions.length <= 64, 'action budget');
  const keys = new Set();
  for (const a of actions) {
    only(a, ['actionId', 'kind', 'targetEntityId', 'reinforceAmount']);
    assert(typeof a.actionId === 'string' && a.actionId && !keys.has(a.actionId), 'action identity'); keys.add(a.actionId);
    assert(KINDS.includes(a.kind), 'unknown action kind');
    assert(a.kind === 'HOLD' ? a.targetEntityId === null : ids.has(a.targetEntityId), 'action target');
    assert(Number.isSafeInteger(a.reinforceAmount) && a.reinforceAmount >= 0 && a.reinforceAmount <= 10000000, 'reinforceAmount');
  }
}
export function portfolio(world, legalActions, { omit = [] } = {}) {
  validatePublic(world, legalActions);
  const old = evaluateValueAwareNexus(world, legalActions), next = evaluateStage2L17Nexus(world, legalActions);
  const byId = new Map(world.entities.map(e => [e.entityId, e]));
  const oldScores = new Map(old.scored.map(s => [s.actionId, s]));
  const nextScores = new Map(next.scored.map(s => [s.actionId, s]));
  const scores = Object.fromEntries(EXPERTS.map(e => [e, []]));
  for (const a of legalActions) {
    const e = byId.get(a.targetEntityId);
    scores.LOCAL_VALUE.push(e ? e.objectiveValue - e.restorationCost * 1e-6 : 0);
    scores.NEXUS_13.push(oldScores.get(a.actionId).finalRelationalUtility);
    scores.NEXUS_17.push(nextScores.get(a.actionId).finalRelationalUtility);
    scores.RISK.push(a.kind === 'PROTECT' ? e.objectiveValue * (e.risk / 1e6) * (e.protectionNeed / 1e6) - e.restorationCost : 0);
    scores.COST.push(e ? -e.restorationCost : 0);
  }
  const ranks = Object.fromEntries(EXPERTS.map(k => [k, scores[k].map(s => scores[k].filter(t => t < s).length / legalActions.length)]));
  const features = legalActions.map((a, i) => {
    const e = byId.get(a.targetEntityId), s = nextScores.get(a.actionId);
    const base = [...fields.map(f => (e?.[f] ?? 0) / 1e6), e ? e.objectiveValue / 1e6 * e.risk / 1e6 * e.protectionNeed / 1e6 : 0,
      e ? Math.max(0, e.demand - e.baseCapacity) / 1e6 : 0, e && e.availability < 600000 ? 1 : 0];
    return [...EXPERTS.map(k => omit.includes(k) ? 0 : ranks[k][i]), ...base,
      ...terms.map(k => omit.includes('NEXUS_17') ? 0 : s[k] / (k.endsWith('Count') ? 64 : 1e6)),
      ...KINDS.flatMap(k => [1, ...base].map(v => a.kind === k ? v : 0))];
  });
  return { features, scores, expertStatus: { LOCAL_VALUE: 'DETERMINISTIC_HEURISTIC', NEXUS_13: 'FROZEN_DETERMINISTIC_EXPERT', NEXUS_17: 'FROZEN_DETERMINISTIC_EXPERT', RISK: 'DETERMINISTIC_HEURISTIC', COST: 'DETERMINISTIC_HEURISTIC', ORACLE: 'ABSTAIN_NO_TEMPORAL_HISTORY_OR_ACTION_MAPPING' }, inputDigest: sha256({ world, legalActions }), compute: { expertEvaluations: 5, actionEvaluations: 5 * legalActions.length, simulatorCalls: 0 } };
}
