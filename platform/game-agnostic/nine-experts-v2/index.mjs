import { recommend as review } from '../nine-experts-v1/index.mjs';
import { deepFreeze, compareCodeUnits } from '../src/core/determinism.js';
import { repairPlans } from './plans.mjs';

// Keep predictions as a preference among eligible actions. A prediction is
// never added directly to a measured reward when comparing distinct returns.
export function coordinate(view, packet, priorPlan=null) {
  const {nine,decision,selectedAction,portable} = packet;
  const prime = selectedAction.actionId;
  const remaining = 3-decision.sequence;
  const fallback = {proposedActionId:prime,plan:null};
  if (!nine.scores.length) return {...fallback,status:'INCOMPLETE_SEARCH'};
  if (!portable.forge.orderStable || portable.forge.replayExact===false)
    return {...fallback,status:'REVIEW_FAILED'};
  const immediate = Math.max(...nine.scores.map(x=>x.immediate));
  const rank = (x,y)=>y.score-x.score || Number(y.id===prime)-Number(x.id===prime) ||
    compareCodeUnits(x.id,y.id);
  const leaders = nine.scores.filter(x=>x.immediate===immediate).sort(rank);
  if (remaining===1 || immediate>0) return {proposedActionId:leaders[0].id,plan:null,
    status:remaining===1?'FINAL_RETURN':'POSITIVE_RETURN'};

  // Public dependencies and the current menu constrain Horizon's planning.
  // A remembered plan gets tie preference only after rechecking current prerequisites.
  const plans = repairPlans(view,remaining);
  const continues = p=>Number(Array.isArray(priorPlan?.actions) && p.target===priorPlan.target &&
    p.actions.every(id=>priorPlan.actions.includes(id)));
  plans.sort((a,b)=>b.margin-a.margin || a.actions.length-b.actions.length ||
    continues(b)-continues(a) || compareCodeUnits(a.target,b.target) ||
    compareCodeUnits(JSON.stringify(a.actions),JSON.stringify(b.actions)));
  if (!plans.length) return {proposedActionId:leaders.find(x=>x.id===prime)?.id ?? leaders[0].id,
    status:'NO_FUNDED_PLAN',plan:null};
  const plan = plans[0];
  const choice = nine.scores.filter(x=>plan.actions.includes(x.id)).sort(rank)[0];
  return {proposedActionId:choice.id,plan,status:'REPAIR_PLAN'};
}

export function recommend(options, history=[], omit=[]) {
  let view;
  const packet = review({...options,project(state,prime) {
    view = structuredClone(options.project(state,prime));
    return view;
  }},history,omit);
  const next = coordinate(view,packet,history.at(-1)?.plan);
  const nine = {...packet.nine,rawProposal:packet.nine.proposedActionId,...next,
    memory:{...packet.nine.memory,plan:next.plan}};
  return deepFreeze({...packet,nine});
}
