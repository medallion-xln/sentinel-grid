// Regression investigation only. No controller receives episode outcomes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { fixture } from '../end-to-end-v1/environment.mjs';
import { returns } from '../end-to-end-v1/metrics.mjs';
import reference from '../nine-experts-v2/result.json' with {type:'json'};
import oldLosses from '../nine-experts-v2/losses.json' with {type:'json'};
import { replay } from './replay.mjs';

function trace(run,table) {
  let path = '';
  return run.packets.map(({state,packet},i)=>{
    const {nine,decision,portable,advisory,prime} = packet;
    const id = run.trace[i].id;
    path += (i?'/':'')+id;
    const bestAfter = Math.max(...[...table].filter(([p])=>p===path || p.startsWith(path+'/')).map(([,v])=>v));
    const menu = state.menu.map(a=>{
      const sampled = prime.ranking.find(x=>x.action.actionId===a.actionId);
      return {id:a.actionId,kind:a.kind,target:a.targetEntityId,samples:sampled.visits,
        immediate:sampled.visits ? Math.round(sampled.meanValue*1e6) : null};
    });
    const inhibited = state.world.relations.some(r=>r.kind==='inhibits');
    const reason = nine.screening?.reason ?? (nine.status==='NO_FUNDED_PLAN' && inhibited ?
      'INHIBITOR_SKIP' : nine.status);
    return {remaining:3-i,menu,prime:packet.selectedAction.actionId,chosen:id,reason,
      preferences:{mixture:decision.proposedActionId,archimedes:portable.archimedes.proposedActionId,
        combined:advisory.proposedActionId,raw:nine.rawProposal,oracleDiscount:nine.discount,scores:nine.scores},
      plan:nine.plan,rejected:nine.screening?.rejected ?? [],bestAfter};
  });
}

const cases = [], groups = {};
for(const [file,ref] of [['episodes',reference.original],['fresh',reference.fresh]]) {
  const rows = readFileSync(new URL('../nine-experts-v2/'+file+'.jsonl',import.meta.url),'utf8')
    .trim().split('\n').map(JSON.parse);
  assert.equal(sha256(rows),ref.episodeHash);
  for(const row of rows.filter(r=>r.totals.candidate<r.best)) {
    const f = fixture(row.variant);
    const old = replay(f,'v2',true), next = replay(f,'v3',true);
    assert.equal(old.path,row.paths.candidate);
    const table = returns(f.initial);
    const before = trace(old,table), after = trace(next,table);
    const index = before.findIndex(t=>t.bestAfter<row.best);
    const reason = before[index].reason;
    const group = groups[reason] ??= {count:0,shortfall:0,recovered:0};
    group.count++;
    group.shortfall+=row.best-old.total;
    group.recovered+=next.total===row.best;
    cases.push({variant:f.variant,group:f.group,firstIrreversibleTurn:index+1,reason,
      best:row.best,v2:old.total,v3:next.total,before,after});
  }
}
const earlier = oldLosses.map(({variant,totals})=>{
  const f = fixture(variant), r = replay(f,'v3');
  assert.equal(r.total,totals.best);
  return {variant,optimal:totals.best,path:r.path};
});
assert.equal(cases.length,23);
assert.equal(earlier.length,7);
assert.equal(cases.reduce((n,c)=>n+c.best-c.v2,0),12566229);
console.log(JSON.stringify({groups,earlier,cases},null,2));
