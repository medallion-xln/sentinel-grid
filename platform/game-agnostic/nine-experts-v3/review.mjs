import { recommend as v2 } from '../nine-experts-v2/index.mjs';
import { compareCodeUnits,deepFreeze } from '../src/core/determinism.js';
import { screenPlans } from './inhibitors.mjs';

// The v2 path already checks sampled coverage, Forge, positive gains and the
// final turn. Reconsider only the v2 no-plan fallback.
export function review(options,history=[],omit=[],mode='full') {
  let view;
  const packet = v2({...options,project(state,prime) {
    view = options.project(state,prime);
    return view;
  }},history,omit);
  const {nine,decision,selectedAction} = packet;
  if(nine.status!=='NO_FUNDED_PLAN') return packet;
  const inhibited = view.world.relations.some(r=>r.kind==='inhibits');
  if((mode==='inhibitors' && !inhibited) || (mode==='margin' && inhibited)) return packet;
  const {plans,rejected,reason} = screenPlans(view,3-decision.sequence,mode!=='inhibitors');
  const screening = {reason,rejected};
  if(!plans.length) return deepFreeze({...packet,nine:{...nine,screening}});

  // Keep the v2 ranking and tie rules. History never authorizes an action.
  const prior = history.at(-1)?.plan;
  const continues = p=>Number(Array.isArray(prior?.actions) && p.target===prior.target &&
    p.actions.every(id=>prior.actions.includes(id)));
  plans.sort((a,b)=>b.margin-a.margin || a.actions.length-b.actions.length ||
    continues(b)-continues(a) || compareCodeUnits(a.target,b.target) ||
    compareCodeUnits(JSON.stringify(a.actions),JSON.stringify(b.actions)));
  const plan = plans[0];
  const prime = selectedAction.actionId;
  const eligible = nine.scores.filter(x=>plan.actions.includes(x.id));
  if(eligible.length!==plan.actions.length) return packet;
  eligible.sort((a,b)=>b.score-a.score || Number(b.id===prime)-Number(a.id===prime) ||
    compareCodeUnits(a.id,b.id));
  const proposedActionId = eligible[0].id;
  const remaining = {target:plan.target,actions:plan.actions.filter(id=>id!==proposedActionId)};
  return deepFreeze({...packet,nine:{...nine,proposedActionId,status:'REPAIR_PLAN',
    plan,screening,memory:{...nine.memory,plan:remaining}}});
}
