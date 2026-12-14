import { repairPlans } from '../nine-experts-v2/plans.mjs';

// The input is the public relational projection. For a set of repairs, estimate
// possible delivery without inhibition, then guaranteed delivery by charging
// every possibly active inhibitor at once. Both bounds are monotone fixed points.
function compile(world) {
  return world.entities.map(e=>{
    const incoming = world.relations.filter(r=>r.to===e.entityId);
    const dependencies = incoming.filter(r=>r.kind==='depends').map(r=>[r.from,
      ...incoming.filter(s=>s.kind==='substitutes' && s.replaces===r.from).map(s=>s.from)]);
    const bypass = world.relations.filter(r=>r.kind==='substitutes' && r.from===e.entityId)
      .map(r=>r.replaces);
    return {e,dependencies,bypass,support:incoming.filter(r=>r.kind==='supports'),
      inhibition:incoming.filter(r=>r.kind==='inhibits')};
  });
}

function delivery(nodes,actions,possible) {
  const active = new Set();
  const pending = [];
  for(const {e,dependencies,bypass,support,inhibition} of nodes) {
    let available = e.availability>=600000;
    let capacity = e.baseCapacity;
    for(const a of actions) {
      if(a.kind==='BYPASS' && bypass.includes(a.targetEntityId)) available=true;
      if(a.targetEntityId!==e.entityId) continue;
      if(a.kind==='RESTORE') available=true;
      if(a.kind==='REINFORCE') capacity+=a.reinforceAmount;
    }
    if(!available) continue;
    for(const r of inhibition) if(possible?.has(r.from)) capacity-=r.weight;
    pending.push({id:e.entityId,deficit:e.demand-capacity,dependencies,support});
  }
  let size;
  do {
    size = active.size;
    for (const {id,deficit,dependencies,support} of pending) {
      if(active.has(id) || !dependencies.every(ids=>ids.some(x=>active.has(x)))) continue;
      let needed = deficit;
      for(const r of support) if(active.has(r.from)) needed-=r.weight;
      if(needed<=0) active.add(id);
    }
  } while(active.size!==size);
  return active;
}

// All orders of at most three one-use repairs have at most eight distinct
// prefixes as sets. No adapter calls, world mutations or objective lookups.
function certify(nodes,actions,plan,world,localMargin) {
  const full = (1<<actions.length)-1;
  const bounds = [];
  for(let mask=0;mask<=full;mask++) {
    const prefix = actions.filter((_,i)=>mask&(1<<i));
    const possible = delivery(nodes,prefix);
    const guaranteed = delivery(nodes,prefix,possible);
    if(mask===0 && possible.has(plan.target)) return {reason:'ALREADY_POSSIBLE'};
    if(mask===full && !guaranteed.has(plan.target)) return {reason:'TARGET_UNPROVEN'};
    for(let i=0;i<actions.length;i++) {
      if(!(mask&(1<<i))) continue;
      for(const id of bounds[mask^(1<<i)]) if(!guaranteed.has(id)) return {reason:'SUPPLIER_AT_RISK'};
    }
    // Do not assume a favorable outcome for uncertain inhibition or feedback.
    if(guaranteed.size!==possible.size) return {reason:'INHIBITION_UNRESOLVED'};
    bounds.push(possible);
  }
  // Keeping all active suppliers preserves protection and amplification.
  if(!localMargin) return {margin:plan.margin};
  const before = bounds[0], after = bounds[full];
  const byId = new Map(world.entities.map(e=>[e.entityId,e]));
  const cost = actions.reduce((n,a)=>n+byId.get(a.targetEntityId).restorationCost,0);
  let benefit = 0, conflicts = 0;
  for(const id of after) if(!before.has(id)) benefit+=byId.get(id).objectiveValue;
  for(const r of world.relations) {
    if(!after.has(r.from) || !after.has(r.to) || (before.has(r.from) && before.has(r.to))) continue;
    if(r.kind==='conflicts') conflicts+=r.weight;
    if(r.kind==='amplifies') benefit+=Math.round(byId.get(r.to).objectiveValue*r.weight/1e6);
  }
  // Omit possible risk reductions. This is a lower bound for the complete set.
  const margin = benefit-cost-conflicts;
  const evidence = {benefit,cost,conflicts,margin};
  return margin>0 ? evidence : {...evidence,reason:'NONPOSITIVE_MARGIN'};
}

export function screenPlans(view,budget,localMargin=true) {
  const {world,legalActions} = view;
  const rejected = [], plans = [];
  if(!Number.isInteger(budget) || budget<2 || budget>3 || legalActions.length>6 ||
      world.relations.some(r=>r.weight<0))
    return {plans,rejected,reason:'UNSUPPORTED'};
  const byId = new Map(legalActions.map(a=>[a.actionId,a]));
  if(byId.size!==legalActions.length) return {plans,rejected,reason:'AMBIGUOUS_MENU'};
  // Relax only during candidate generation. Always certify on the original graph.
  // Defer costs and conflicts until the affected suppliers are known. A
  // unit marker makes an amplifier eligible for discovery even if its own
  // objective is zero. No marker or relaxed cost enters the margin calculation.
  const amplifiers = new Set(world.relations.filter(r=>r.kind==='amplifies').map(r=>r.from));
  const relaxed = {
    entities:localMargin ? world.entities.map(e=>({...e,restorationCost:0,
      objectiveValue:e.objectiveValue || Number(amplifiers.has(e.entityId))})) : world.entities,
    relations:world.relations.filter(r=>r.kind!=='inhibits' && (!localMargin || r.kind!=='conflicts')),
  };
  const candidates = repairPlans({world:relaxed,legalActions},budget);
  if(!candidates.length) return {plans,rejected,reason:'NO_FUNDED_PLAN'};
  const nodes = compile(world);
  for(const plan of candidates) {
    const actions = plan.actions.map(id=>byId.get(id));
    const valid = actions.length>=2 && actions.length<=budget && plan.margin>0 &&
      new Set(actions).size===actions.length && actions.every(a=>a && a.kind!=='HOLD');
    const evidence = valid ? certify(nodes,actions,plan,world,localMargin) : {reason:'INVALID_PLAN'};
    const restored = {target:plan.target,actions:plan.actions,...evidence};
    if(evidence.reason) rejected.push(restored);
    else plans.push(restored);
  }
  return {plans,rejected,reason:plans.length?'CERTIFIED':rejected.every(p=>p.reason==='NONPOSITIVE_MARGIN')?'NO_FUNDED_PLAN':'INHIBITION_BLOCKED'};
}
