import { recommend as v3 } from '../nine-experts-v3/index.mjs';
import { screenPlans } from '../nine-experts-v3/inhibitors.mjs';
import { compareCodeUnits, deepFreeze } from '../src/core/determinism.js';

/**
 * Nine-expert v4 review layer.
 *
 * Preserves v3's exact behavior for every status except turn-2 POSITIVE_RETURN
 * (remaining === 2). When two turns remain and an immediate positive return
 * would foreclose a certified 2-turn repair plan whose guaranteed lower-bound
 * margin strictly exceeds the sum of the top two positive immediate returns,
 * v4 proposes starting the certified continuation plan instead.
 *
 * Prime remains the sole R0 decision owner; no trained weights are changed.
 */
export function review(options, history = [], omit = []) {
  let view;
  const packet = v3(
    {
      ...options,
      project(state, prime) {
        view = options.project(state, prime);
        return view;
      },
    },
    history,
    omit
  );

  const { nine, decision, selectedAction } = packet;
  const remaining = 3 - decision.sequence;
  if (nine.status !== 'POSITIVE_RETURN' || remaining !== 2) return packet;

  const positiveImmediates = nine.scores
    .filter((entry) => entry.immediate > 0)
    .map((entry) => entry.immediate)
    .sort((a, b) => b - a);
  const immediateBound = (positiveImmediates[0] ?? 0) + (positiveImmediates[1] ?? 0);

  const { plans, rejected, reason } = screenPlans(view, remaining, true);
  const betterPlans = plans.filter((plan) => plan.margin > immediateBound);
  if (!betterPlans.length) return packet;

  const prior = history.at(-1)?.plan;
  const continues = (plan) =>
    Number(
      Array.isArray(prior?.actions) &&
        plan.target === prior.target &&
        plan.actions.every((id) => prior.actions.includes(id))
    );

  betterPlans.sort(
    (a, b) =>
      b.margin - a.margin ||
      a.actions.length - b.actions.length ||
      continues(b) - continues(a) ||
      compareCodeUnits(a.target, b.target) ||
      compareCodeUnits(JSON.stringify(a.actions), JSON.stringify(b.actions))
  );

  const plan = betterPlans[0];
  const prime = selectedAction.actionId;
  const eligible = nine.scores.filter((entry) => plan.actions.includes(entry.id));
  if (eligible.length !== plan.actions.length) return packet;

  eligible.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.id === prime) - Number(a.id === prime) ||
      compareCodeUnits(a.id, b.id)
  );

  const proposedActionId = eligible[0].id;
  const remainingPlan = {
    target: plan.target,
    actions: plan.actions.filter((id) => id !== proposedActionId),
  };

  return deepFreeze({
    ...packet,
    nine: {
      ...nine,
      proposedActionId,
      status: 'CONTINUATION_PLAN',
      plan,
      screening: { reason, rejected, immediateBound },
      memory: { ...nine.memory, plan: remainingPlan },
    },
  });
}
