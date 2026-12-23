import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {create,packet} from '../ascii-suite/v32/kernel.mjs';
import {segmentAt} from '../ascii-suite/worlds/racing.mjs';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {candidate,arbitrate} from './controller.mjs';
import {cards,beliefs} from './cards.mjs';
import {previewModel} from './racing.mjs';
import {explore} from './roguelike.mjs';
import {summarize} from './report.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const rows=read('episodes.jsonl').trim().split('\n').map(JSON.parse);
const sample=game=>rows.find(r=>r.spec.game===game).spec;
function first(spec){
  const {game,seed,tier,family,sensor}=spec;
  return packet(create(game,seed,tier,{family,sensor}));
}

test('all paired results and the planner control reproduce the report',()=>{
  const result=summarize(rows);
  assert.deepEqual(result,JSON.parse(read('results.json')));
  assert.equal(result.verifiedReplays,243);
  assert.equal(result.standard.episodes,72);
  assert.equal(result.stress.episodes,36);
  assert.equal(result.stress.versus.v3.changedPaths,0);
  for(const game of Object.values(result.games)){
    assert.equal(game.episodes,9);
    assert.ok(game.arms.candidate.overrides>0);
    assert.equal(game.arms.candidate.fallbacks,0);
  }
});

test('joint card beliefs respect copy exhaustion and positive clues',()=>{
  const o={multiplicity:{R1:1,B1:2},viewer:0,discard:[],categories:['R','B'],ranks:1,
    progress:{R:0,B:0},hands:[{player:0,knowledge:[
      {categories:['R'],ranks:[1]},{categories:['R','B'],ranks:[1]},
    ]}]};
  const [first,second]=beliefs(o);
  assert.deepEqual(first,[{category:'R',rank:1,p:1}]);
  assert.ok(second.every(x=>x.category==='B'));
  assert.equal(second.reduce((s,x)=>s+x.p,0),1);
});

test('card choices ignore own concealed identities and guard the last error',()=>{
  const p=structuredClone(first(sample('cards')));
  p.observation.errors=1;
  const before=cards(p,{});
  assert.ok(!before.some(x=>x.action.type==='PLAY_CARD'));
  for(const c of p.observation.hands[0].cards){
    Object.defineProperty(c,'category',{get(){throw Error('concealed suit accessed');}});
    Object.defineProperty(c,'rank',{get(){throw Error('concealed rank accessed');}});
  }
  assert.deepEqual(cards(p,{}),before);
});

test('negative grid positions roll forward on the visible final turn',()=>{
  let count=0;
  for(const {spec} of rows.filter(r=>r.spec.game==='racing')){
    const o=first(spec).observation;
    if(o.me.s>=0) continue;
    count++;
    const {me,track}=previewModel(o);
    assert.ok(me.s>=0);
    assert.equal(segmentAt(track,me.s).id,o.preview[0].id);
    assert.equal(segmentAt(track,me.s+o.preview[0].remaining+.01).id,o.preview[1].id);
  }
  assert.ok(count>0);
});

test('campaign transitions clear coordinates, old objectives and hazards',()=>{
  const p=first(sample('roguelike'));
  const m={level:0,exit:{x:-1,y:0},scanning:true,hazards:new Map([['stale',{}]])};
  const options=explore(p,m);
  assert.equal(m.exit,null);
  assert.equal(m.hazards.has('stale'),false);
  assert.equal(m.inspected.size,0);
  assert.ok(options.length && options.every(x=>p.actions.includes(x.action)));
});

test('expert support can resolve a close call but cannot erase a large risk',()=>{
  const a={action:{id:'a'},now:1,future:1,risk:0};
  const b={action:{id:'b'},now:2,future:0,risk:0};
  const vote={proposedActionId:'b',scores:['a','b'].map(id=>({id,immediate:0,score:0}))};
  assert.equal(arbitrate([a,b],vote,.1),b);
  assert.equal(arbitrate([a,{...b,risk:1}],vote,.1),a);
  assert.throws(()=>arbitrate([a,b],{...vote,scores:[]},.1),/Incomplete/);
});

for(const game of ['cards','racing','roguelike']){
  test(game+' candidate replays through the original kernel with purity checks',()=>{
    const row=rows.find(x=>x.spec.game===game);
    const stats=Object.fromEntries(Object.keys(row.candidate.stats).map(k=>[k,0]));
    stats.reviewMs=0;
    const r=runEpisode({...row.spec,arm:'candidate'},{
      checkPurity:true,armFactory:(_,g,opts)=>candidate(g,opts,stats),
    });
    assert.ok(r.valid && r.replay);
    assert.equal(r.actionHash,row.candidate.actionHash);
    assert.equal(r.finalStateHash,row.candidate.finalStateHash);
    for(const [k,n] of Object.entries(row.candidate.stats)) assert.equal(stats[k],n,k);
  });
}
