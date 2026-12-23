import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {fixtures} from '../ascii-nine-v3/fixtures.mjs';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {createArm} from '../stage3h-ascii-competence-v1/arms.mjs';
import {controller} from '../ascii-nine-v3/controller.mjs';
import {candidate as fourth} from '../ascii-nine-v4/controller.mjs';
import {candidate as fifth} from '../ascii-nine-v5/controller.mjs';
import {candidate as sixth} from '../ascii-nine-v6/controller.mjs';
import {candidate as eighth} from '../ascii-nine-v8/controller.mjs';

const [folder,index='0',count='1']=process.argv.slice(2);
const saved=readFileSync(new URL('../ascii-nine-v8/episodes.jsonl',import.meta.url),'utf8').trim().split('\n').map(JSON.parse);
const planners={racing:fourth,roguelike:fourth,pong:fifth,rescue:sixth,cards:eighth};
function run(i,arm){
  const {spec}=fixtures[i],off=arm==='control';
  const stats={reviews:0,missing:0,stale:0,changed:0,nonPrime:0,plans:0,v3Plans:0,screened:0,abstentions:0,oracle:0,reviewMs:0};
  const r=runEpisode({...spec,arm},{armFactory:(_,game,opts)=>{
    if(planners[game]) return planners[game](game,opts,stats,off);
    // The other three controllers start from this same native policy.
    return off?createArm('STRONGEST_NATIVE',game,opts):controller('v3',game,opts,stats);
  }});
  assert.deepEqual(saved[i].spec,spec);
  assert.ok(r.valid && r.replay && r.status==='COMPLETED',JSON.stringify(r.invalidDetail));
  assert.equal(r.initialHash,saved[i].initialHash);
  assert.equal(r.expertCalls,stats.reviews);
  if(off) assert.equal(r.expertCalls,0);
  const expected=off?saved[i].planner:saved[i].candidate;
  if(expected){
    for(const key of ['actionHash','finalStateHash','outcome','p0Decisions']) assert.equal(r[key],expected[key]);
    for(const [k,v] of Object.entries(expected.metrics)) assert.deepEqual(r.metrics[k]??null,v);
    for(const [k,v] of Object.entries(expected.stats)) assert.equal(stats[k],v);
  }
  const {actionHash,finalStateHash,p0Decisions,expertCalls,metrics,replay}=r;
  return {actionHash,finalStateHash,p0Decisions,expertCalls,metrics,replay};
}
for(const [i,{spec,stratum}] of fixtures.entries()){
  if(i%Number(count)!==Number(index))continue;
  const row={spec,stratum,initialHash:saved[i].initialHash};
  for(const arm of i%2?['control','reviewed']:['reviewed','control']) row[arm]=run(i,arm);
  writeFileSync(folder+'/ascii-'+i+'.json',JSON.stringify(row)+'\n',{flag:'wx'});
  console.log(i,spec.game,row.control.metrics.success,row.reviewed.metrics.success);
}
