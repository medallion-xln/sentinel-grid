import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {controller as previous} from '../ascii-nine-v3/controller.mjs';
import {fixtures} from '../ascii-nine-v3/fixtures.mjs';

const [dir,arm,shard='0',shards='1']=process.argv.slice(2);
const index=Number(shard),count=Number(shards);
assert.ok(dir && ['v3','candidate','planner'].includes(arm) && Number.isInteger(index) &&
  Number.isInteger(count) && index>=0 && index<count && count<=fixtures.length,
  'node run.mjs DIR v3|candidate|planner [INDEX COUNT]');
const saved=readFileSync(new URL('../ascii-nine-v3/episodes.jsonl',import.meta.url),'utf8').trim().split('\n').map(JSON.parse);
const candidate=arm==='v3'?null:(await import('./controller.mjs')).candidate;

for(const [i,{spec}] of fixtures.entries()){
  if(i%count!==index) continue;
  const changedGame=['cards','roguelike','racing'].includes(spec.game);
  if(!changedGame && arm==='planner') continue;
  const stats={reviews:0,missing:0,stale:0,changed:0,nonPrime:0,plans:0,v3Plans:0,screened:0,abstentions:0,oracle:0,reviewMs:0};
  const r=runEpisode({...spec,arm},{
    armFactory:(_,game,opts)=>arm==='v3'||!changedGame?
      previous('v3',game,opts,stats):candidate(game,opts,stats,arm==='planner'),
  });
  assert.equal(r.status,'COMPLETED',JSON.stringify({spec,arm,status:r.status,detail:r.invalidDetail}));
  assert.ok(r.replay && r.valid);
  assert.deepEqual(spec,saved[i].spec);
  assert.equal(r.initialHash,saved[i].initialHash);
  assert.equal(r.expertCalls,stats.reviews);
  if(arm==='v3'||!changedGame){
    const expected=saved[i].v3;
    for(const k of ['actionHash','finalStateHash','outcome','p0Decisions']) assert.equal(r[k],expected[k]);
    for(const [k,v] of Object.entries(expected.metrics)) assert.deepEqual(r.metrics[k]??null,v);
    for(const [k,v] of Object.entries(expected.stats)) assert.equal(stats[k],v);
  }
  writeFileSync(dir+'/'+arm+'-'+i+'.json',JSON.stringify({spec,arm,...r,stats})+'\n',{flag:'wx'});
  console.log(i,spec.game,r.metrics.success,r.metrics.placement??r.metrics.teamScore??r.metrics.levelsCompleted??'-',stats.reviews);
}
