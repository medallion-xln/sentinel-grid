import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {controller} from './controller.mjs';
import {fixtures} from './fixtures.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const [dir,shard='0',shards='1']=process.argv.slice(2);
const index=Number(shard),count=Number(shards);
assert.ok(dir && Number.isInteger(index) && Number.isInteger(count) &&
  index>=0 && index<count && count<=fixtures.length,'usage: node run.mjs OUTPUT_DIR [INDEX COUNT]');

for(const [i,{spec,stratum,baseline}] of fixtures.entries()) {
  if(i%count!==index) continue;
  const native=runEpisode({...spec,arm:'STRONGEST_NATIVE'});
  assert.ok(native.valid && native.replay && native.status==='COMPLETED');
  for(const k of ['initialHash','actionHash','finalStateHash','metrics']) assert.deepEqual(native[k],baseline[k],k);
  const row={spec,stratum,baseline:native};
  const order=['prime','v2','v3'];
  for(const arm of [...order.slice(i%3),...order.slice(0,i%3)]){
    const stats={reviews:0,missing:0,stale:0,changed:0,nonPrime:0,plans:0,v3Plans:0,screened:0,abstentions:0,oracle:0,reviewMs:0};
    const r=runEpisode({...spec,arm},{armFactory:(...args)=>controller(...args,stats)});
    assert.equal(r.status,'COMPLETED',JSON.stringify({spec,arm,status:r.status,detail:r.invalidDetail}));
    assert.ok(r.replay&&r.valid);
    assert.equal(r.initialHash,baseline.initialHash);
    assert.equal(r.expertCalls,stats.reviews);
    if(!stats.changed) assert.equal(r.actionHash,baseline.actionHash);
    row[arm]={...r,stats};
  }
  writeFileSync(dir+'/'+i+'.json',JSON.stringify(row)+'\n',{flag:'wx'});
  console.log(i,spec.game,row.v3.metrics.success,row.v3.stats.reviews,row.v3.stats.changed);
}
