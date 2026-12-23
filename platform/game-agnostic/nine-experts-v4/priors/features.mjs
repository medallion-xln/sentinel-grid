/**
 * Public, relabel-invariant 16-feature encoder for Prime action priors.
 * Uses only public relational projection fields (never entity IDs or hidden state).
 *
 * Includes downstream reachable value, unclaimed downstream value, live-substitute
 * availability (Stage 2L.17 insight), and normalized remaining turns.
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
  'downstream_value',
  'downstream_unclaimed_value',
  'bypass_live_substitute',
  'remaining_turns_norm',
]);

function downstreamStats(world, startId) {
  const byId = new Map(world.entities.map((e) => [e.entityId, e]));
  const adj = new Map();
  for (const r of world.relations) {
    if (r.kind !== 'depends' && r.kind !== 'supports' && r.kind !== 'amplifies') continue;
    if (!adj.has(r.from)) adj.set(r.from, []);
    adj.get(r.from).push(r.to);
  }
  const visited = new Set([startId]);
  const queue = [startId];
  let totalValue = 0;
  let unclaimedValue = 0;
  while (queue.length) {
    const cur = queue.shift();
    for (const next of adj.get(cur) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
      const ent = byId.get(next);
      if (!ent) continue;
      totalValue += ent.objectiveValue;
      const blocked = ent.availability < 600000 || ent.demand > ent.baseCapacity;
      if (blocked || cur === startId) unclaimedValue += ent.objectiveValue;
    }
  }
  return { totalValue: totalValue / 1e6, unclaimedValue: unclaimedValue / 1e6 };
}

export function encodeActionFeatures(view, action, turn = 0) {
  const { world } = view;
  const remainingNorm = Math.max(0, 3 - turn) / 3;
  const isHold = Number(action.kind === 'HOLD');
  const isRestore = Number(action.kind === 'RESTORE');
  const isBypass = Number(action.kind === 'BYPASS');
  const isReinforce = Number(action.kind === 'REINFORCE');

  if (isHold || !action.targetEntityId) {
    return [isHold, isRestore, isBypass, isReinforce, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, remainingNorm];
  }

  const byId = new Map(world.entities.map((e) => [e.entityId, e]));
  const entity = byId.get(action.targetEntityId);
  if (!entity) {
    return [isHold, isRestore, isBypass, isReinforce, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, remainingNorm];
  }

  const inDepends = world.relations.filter((r) => r.to === entity.entityId && r.kind === 'depends').length;
  const outDepends = world.relations.filter((r) => r.from === entity.entityId && r.kind === 'depends').length;
  const inInhibits = world.relations.filter((r) => r.to === entity.entityId && r.kind === 'inhibits').length;
  const { totalValue, unclaimedValue } = downstreamStats(world, entity.entityId);

  let bypassLiveSub = 0;
  if (isBypass) {
    const subs = world.relations.filter((r) => r.kind === 'substitutes' && r.replaces === entity.entityId);
    bypassLiveSub = Number(
      subs.some((r) => {
        const sub = byId.get(r.from);
        return sub && sub.availability >= 600000 && sub.baseCapacity >= sub.demand;
      })
    );
  }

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
    totalValue,
    unclaimedValue,
    bypassLiveSub,
    remainingNorm,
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

/**
 * Computes temperature-smoothed, uniform-blended action priors so PUCT steers
 * exploration toward high-value bottlenecks without starving any legal action.
 */
export function computeActionPriors(view, weights, { turn = 0, alpha = 0.3, temperature = 2.0 } = {}) {
  const n = view.legalActions.length;
  const uniform = 1 / n;
  const logits = view.legalActions.map((a) => scorePriorMLP(encodeActionFeatures(view, a, turn), weights) / temperature);
  const maxLogit = Math.max(...logits);
  const exps = logits.map((x) => Math.exp(x - maxLogit));
  const sum = exps.reduce((a, b) => a + b, 0);
  const priors = {};
  view.legalActions.forEach((a, i) => {
    priors[a.actionId] = (1 - alpha) * uniform + alpha * (exps[i] / sum);
  });
  return priors;
}
