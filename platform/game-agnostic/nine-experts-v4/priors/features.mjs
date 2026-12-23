/**
 * Public, relabel-invariant 12-feature encoder for Prime action priors.
 * Uses only public relational projection fields (never entity IDs or hidden state).
 */
export const FEATURE_NAMES = Object.freeze([
  'is_hold',
  'is_restore',
  'is_bypass',
  'is_reinforce',
  'target_value',
  'target_cost',
  'target_availability',
  'target_deficit',
  'target_risk',
  'in_depends',
  'out_depends',
  'in_inhibits',
]);

export function encodeActionFeatures(view, action) {
  const { world } = view;
  const isHold = Number(action.kind === 'HOLD');
  const isRestore = Number(action.kind === 'RESTORE');
  const isBypass = Number(action.kind === 'BYPASS');
  const isReinforce = Number(action.kind === 'REINFORCE');

  if (isHold || !action.targetEntityId) {
    return [isHold, isRestore, isBypass, isReinforce, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  const entity = world.entities.find((e) => e.entityId === action.targetEntityId);
  if (!entity) {
    return [isHold, isRestore, isBypass, isReinforce, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  const inDepends = world.relations.filter((r) => r.to === entity.entityId && r.kind === 'depends').length;
  const outDepends = world.relations.filter((r) => r.from === entity.entityId && r.kind === 'depends').length;
  const inInhibits = world.relations.filter((r) => r.to === entity.entityId && r.kind === 'inhibits').length;

  return [
    isHold,
    isRestore,
    isBypass,
    isReinforce,
    entity.objectiveValue / 1e6,
    entity.restorationCost / 1e6,
    entity.availability / 1e6,
    Math.max(0, entity.demand - entity.baseCapacity) / 1e6,
    entity.risk / 1e6,
    inDepends / 4,
    outDepends / 4,
    inInhibits / 4,
  ];
}

export function scorePriorMLP(features, weights) {
  const { w1, b1, w2, b2 } = weights;
  const hidden = b1.map((bias, j) => {
    let sum = bias;
    for (let i = 0; i < features.length; i++) sum += features[i] * w1[j][i];
    return sum > 0 ? sum : 0; // ReLU
  });
  let logit = b2[0];
  for (let j = 0; j < hidden.length; j++) logit += hidden[j] * w2[0][j];
  return logit;
}

export function computeActionPriors(view, weights, floor = 0.05) {
  const logits = view.legalActions.map((a) => scorePriorMLP(encodeActionFeatures(view, a), weights));
  const maxLogit = Math.max(...logits);
  const exps = logits.map((x) => Math.exp(x - maxLogit));
  const sum = exps.reduce((a, b) => a + b, 0);
  const priors = {};
  view.legalActions.forEach((a, i) => {
    priors[a.actionId] = floor + (1 - floor * view.legalActions.length) * (exps[i] / sum);
  });
  return priors;
}
