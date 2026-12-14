import { createSeededRandom } from '../src/core/determinism.js';
import { actionCost, applyAction, objectiveUtility } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';
import config from './protocol.json' with {type:'json'};

// Evaluator-only exhaustive return table. Compute net utility directly at leaves,
// independently of the sum of transition rewards recorded by the adapter.
export function returns(initial) {
  const before = objectiveUtility(initial.world).utility;
  const table = new Map();
  function visit(world,menu,cost,path) {
    if (path.length === config.turns) {
      table.set(path.join('/'),objectiveUtility(world).utility-before-cost);
      return;
    }
    for (const action of menu) {
      const remaining = action.kind==='HOLD' ? menu : menu.filter(a=>a!==action);
      visit(applyAction(world,action),remaining,cost+actionCost(world,action),[...path,action.actionId]);
    }
  }
  visit(initial.world,initial.menu,0,[]);
  return table;
}

const sum = xs => xs.reduce((a,b)=>a+b,0);
const mean = xs => sum(xs)/xs.length;
export const regret = (r,k) => (r.best-r.totals[k])/(r.best-r.worst || 1);
export function summary(rows,k) {
  const hits = rows.filter(r=>r.totals[k]===r.best).length;
  return { episodes:rows.length, optimal:hits, optimalRate:hits/rows.length,
    meanNet:mean(rows.map(r=>r.totals[k]))/config.rewardScale,
    meanRegret:mean(rows.map(r=>regret(r,k))),
    belowHold:rows.filter(r=>r.totals[k]<r.totals.hold).length };
}

export function pair(rows,candidate,baseline) {
  const byGroup = new Map();
  const out = {candidate,baseline,better:0,worse:0,equal:0};
  for (const r of rows) {
    const d = r.totals[candidate]-r.totals[baseline];
    out[d>0?'better':d<0?'worse':'equal']++;
    const g = byGroup.get(r.group) ?? [];
    g.push(d/config.rewardScale);
    byGroup.set(r.group,g);
  }
  const random = createSeededRandom(BigInt(config.bootstrap.seed));
  const groups = [...byGroup.values()].map(mean);
  const gains = [];
  for (let i=0;i<config.bootstrap.resamples;i++)
    gains.push(mean(groups.map(()=>groups[Math.floor(random()*groups.length)])));
  gains.sort((a,b)=>a-b);
  return {...out,meanNetGain:mean(groups),interval95:[gains[Math.ceil(.025*gains.length)-1],gains[Math.ceil(.975*gains.length)-1]]};
}

export function latency(data) {
  const sorted = data.toSorted((a,b)=>a-b);
  const q = p=>sorted[Math.ceil(p*sorted.length)-1];
  return {n:data.length,meanMs:mean(data),p50Ms:q(.5),p95Ms:q(.95),p99Ms:q(.99),maxMs:sorted.at(-1)};
}
