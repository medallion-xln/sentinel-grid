import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {candidate as fifth} from '../ascii-nine-v5/controller.mjs';
import {candidate as fourth} from '../ascii-nine-v4/controller.mjs';
import {controller as previous} from '../ascii-nine-v3/controller.mjs';
import {fixtures} from '../ascii-nine-v3/fixtures.mjs';

const [dir,arm,shard='0',shards='1']=process.argv.slice(2);
const index=Number(shard),count=Number(shards);
assert.ok(dir && ['v5','candidate','planner'].includes(arm) && Number.isInteger(index) &&
  Number.isInteger(count) && index>=0 && index<count && count<=fixtures.length,
  'node run.mjs DIR v5|candidate|planner [INDEX COUNT]');
const saved=readFileSync(new URL('../ascii-nine-v5/episodes.jsonl',import.meta.url),'utf8').trim().split('\n').map(JSON.parse);
const candidate=arm==='v5'?null:(await import('./controller.mjs')).candidate;

for(const [i,{spec}] of fixtures.entries()){
  if(i%count!==index) continue;
  const changedGame=['cards','rescue'].includes(spec.game);
  if(!changedGame && arm==='planner') continue;
  const stats={reviews:0,missing:0,stale:0,changed:0,nonPrime:0,plans:0,v3Plans:0,screened:0,abstentions:0,oracle:0,reviewMs:0};
  const r=runEpisode({...spec,arm},{
    armFactory:(_,game,opts)=>arm==='v5'||!changedGame?
      (['cards','pong'].includes(game)?fifth(game,opts,stats):
       ['racing','roguelike'].includes(game)?fourth(game,opts,stats):previous('v3',game,opts,stats)):
      candidate(game,opts,stats,arm==='planner'),
  });
  assert.equal(r.status,'COMPLETED',JSON.stringify({spec,arm,status:r.status,detail:r.invalidDetail}));
  assert.ok(r.replay && r.valid);
  assert.deepEqual(spec,saved[i].spec);
  assert.equal(r.initialHash,saved[i].initialHash);
  assert.equal(r.expertCalls,stats.reviews);
  if(arm==='v5'||!changedGame){
    const expected=saved[i].candidate;
    for(const k of ['actionHash','finalStateHash','outcome','p0Decisions']) assert.equal(r[k],expected[k]);
    for(const [k,v] of Object.entries(expected.metrics)) assert.deepEqual(r.metrics[k]??null,v);
    for(const [k,v] of Object.entries(expected.stats)) assert.equal(stats[k],v);
  }
  writeFileSync(dir+'/'+arm+'-'+i+'.json',JSON.stringify({spec,arm,...r,stats})+'\n',{flag:'wx'});
  console.log(i,spec.game,r.metrics.success,r.metrics.civiliansExtracted??r.metrics.teamScore??'-',stats.reviews);
}
