import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {create,packet} from '../ascii-suite/v32/kernel.mjs';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {candidate} from './controller.mjs';
import {intent,cards} from './cards.mjs';
import {beliefs} from '../ascii-nine-v4/cards.mjs';
import {commitPaddle,threats} from './pong.mjs';
import {summarize} from './report.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const rows=read('episodes.jsonl').trim().split('\n').map(JSON.parse);
const first=game=>rows.find(x=>x.spec.game===game);

test('paired comparison, unchanged games and planner-only controls reproduce',()=>{
  const report=summarize(rows);
  assert.deepEqual(report,JSON.parse(read('results.json')));
  assert.equal(report.verifiedReplays,234);
  assert.equal(report.standard.episodes,72);
  assert.equal(report.stress.episodes,36);
  assert.equal(report.stress.versus.v4.changedPaths,0);
  for(const game of Object.values(report.games)){
    assert.equal(game.episodes,9);
    assert.ok(game.arms.candidate.overrides>0);
    assert.equal(game.arms.candidate.fallbacks,0);
  }
});

const frame=(tick,balls,events=[])=>({tick,balls,events,field:{playerX:3,top:1,bottom:30}});

test('delayed, missing and reflected samples preserve time to contact',()=>{
  const memory={};
  // Actual ball moves from y=4 to y=2 and then bounces at the top.
  for(let t=0;t<5;t++){
    const sample={tick:t,x:10-t,y:[4,2,2,4,6][t],id:'a'};
    threats(frame(t+2,[sample],t===0?['WALL_BOUNCE a']:[]),memory);
  }
  const [q]=threats(frame(6,[]),memory);
  assert.equal(q.ticks,1);
  assert.ok(Math.abs(q.y-12)<1e-8);
  assert.deepEqual(threats(frame(7,[],['PLAYER_RETURN a']),memory),[]);
});

test('interleaved ball tracks select the earliest threat and expire stale samples',()=>{
  const m={};
  let out;
  for(let tick=0;tick<5;tick++){
    out=threats(frame(tick,[{id:'far',tick,x:25-tick,y:7},{id:'near',tick,x:14-tick,y:12}]),m);
  }
  assert.deepEqual(out.map(x=>x.id),['near','far']);
  assert.deepEqual(threats(frame(11,[]),m),[]);
});

test('paddle momentum reflects only committed actions and damping',()=>{
  const m={};
  for(let i=0;i<8;i++) commitPaddle(m,{type:'UP'});
  assert.equal(m.velocity,-1.5);
  commitPaddle(m,{type:'HOLD'});
  assert.ok(Math.abs(m.velocity+.9)<1e-9);
});

test('clue intent respects remaining copies and ignores private cards',()=>{
  const {game,tier,seed,family}=first('cards').spec;
  const p=structuredClone(packet(create(game,seed,tier,{family})));
  const o=p.observation;
  o.tick=2;
  o.errors=1;
  const own=o.hands[o.viewer];
  for(const [i,k] of own.knowledge.entries()){
    k.evidence.push({from:1,tick:2,field:'rank',value:1,positive:i===0});
    k.ranks=k.ranks.filter(n=>(n===1)===(i===0));
    for(const field of ['category','rank'])
      Object.defineProperty(own.cards[i],field,{get(){throw Error('private identity accessed');}});
  }
  const signal=intent(o,beliefs(o));
  assert.deepEqual(signal,[1,0,0,0]);
  const options=cards(p,{});
  assert.ok(options.every(x=>p.actions.includes(x.action)));
  assert.deepEqual(options.filter(x=>x.action.type==='PLAY_CARD').map(x=>x.action.parameters.slot),[0]);
  o.tick+=o.players;
  assert.equal(intent(o,beliefs(o)),null);
});

for(const game of ['cards','pong']){
  test(game+' reproduces a full reviewed episode with kernel purity checks',()=>{
    const {spec,candidate:expected}=first(game);
    const stats=Object.fromEntries(Object.keys(expected.stats).map(k=>[k,0]));
    const r=runEpisode({...spec,arm:'candidate'},{
      checkPurity:true,armFactory:(_,g,opts)=>candidate(g,opts,stats),
    });
    assert.ok(r.valid && r.replay);
    assert.equal(r.actionHash,expected.actionHash);
    assert.equal(r.finalStateHash,expected.finalStateHash);
    assert.deepEqual(stats,expected.stats);
  });
}
