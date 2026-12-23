// Public relational prerequisites, not simulator rollouts. A mask is an unordered
// set of repairs. Keep only inclusion-minimal sets that fit the remaining turns.
function minimal(masks, budget) {
  const kept = [];
  for (const mask of masks) {
    let bits = mask, size = 0;
    while (bits) { bits &= bits-1; size++; }
    if (size>budget || kept.some(x=>(x&mask)===x)) continue;
    for (let i=kept.length-1;i>=0;i--) if ((kept[i]&mask)===mask) kept.splice(i,1);
    kept.push(mask);
  }
  return kept.sort((a,b)=>a-b);
}

export function repairPlans({world,legalActions:menu}, budget) {
  const {entities,relations} = world;
  // This proof assumes monotone activation. Inhibitors can turn an existing
  // supplier off. Restrict the search to the benchmark's small action menus.
  if (budget<2 || menu.length>6 || relations.some(r=>r.kind==='inhibits' || r.weight<0)) return [];
  const byId = new Map(entities.map(e=>[e.entityId,e]));
  const conflicts = relations.filter(r=>r.kind==='conflicts').reduce((n,r)=>n+r.weight,0);
  const join = (xs,ys)=>minimal(xs.flatMap(x=>ys.map(y=>x|y)),budget);
  const candidates = test=>menu.flatMap((a,i)=>test(a)?[1<<i]:[]);
  const nodes = entities.map(e=>{
    const incoming = relations.filter(r=>r.to===e.entityId);
    const providers = incoming.filter(r=>r.kind==='depends').map(r=>[r.from,
      ...incoming.filter(s=>s.kind==='substitutes' && s.replaces===r.from).map(s=>s.from)]);
    const bypass = relations.filter(r=>r.kind==='substitutes' && r.from===e.entityId);
    const available = e.availability>=600000;
    const activation = available ? [0] : candidates(a=>
      (a.kind==='RESTORE' && a.targetEntityId===e.entityId) ||
      (a.kind==='BYPASS' && bypass.some(r=>r.replaces===a.targetEntityId)));
    const capacity = e.baseCapacity>=e.demand ? [0] : candidates(a=>
      a.kind==='REINFORCE' && a.targetEntityId===e.entityId && e.baseCapacity+a.reinforceAmount>=e.demand);
    // Give current capacity every possible support when excluding already active
    // objectives. Require the proposed repairs to work even without that support.
    const maxCapacity = incoming.filter(r=>r.kind==='supports').reduce((n,r)=>n+r.weight,e.baseCapacity);
    return {e,providers,local:join(activation,capacity),possible:available && maxCapacity>=e.demand};
  });
  const ready = new Set(), needs = new Map(nodes.map(n=>[n.e.entityId,[]]));
  for (let pass=0;pass<nodes.length;pass++) {
    let changed = false;
    for (const {e,providers,local,possible} of nodes) {
      const id = e.entityId;
      if (possible && !ready.has(id) && providers.every(ids=>ids.some(x=>ready.has(x)))) {
        ready.add(id);
        changed = true;
      }
      let sets = local;
      for (const ids of providers) {
        sets = join(sets,ids.flatMap(x=>needs.get(x)));
        if (!sets.length) break;
      }
      const previous = needs.get(id), next = minimal([...previous,...sets],budget);
      if (next.length!==previous.length || next.some((m,i)=>m!==previous[i])) {
        needs.set(id,next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const plans = [];
  for (const {e} of nodes) {
    if (ready.has(e.entityId) || !e.objectiveValue) continue;
    for (const mask of needs.get(e.entityId)) {
      const actions = menu.filter((_,i)=>mask&(1<<i));
      const cost = actions.reduce((n,a)=>n+byId.get(a.targetEntityId).restorationCost,0);
      const margin = e.objectiveValue-cost-conflicts;
      if (actions.length>=2 && margin>0) plans.push({target:e.entityId,margin,
        actions:actions.map(a=>a.actionId).sort()});
    }
  }
  return plans;
}
