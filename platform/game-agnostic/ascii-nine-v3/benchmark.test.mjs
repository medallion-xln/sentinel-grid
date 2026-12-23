import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {project} from './project.mjs';
import {controller} from './controller.mjs';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {summarize} from './report.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const rows=read('episodes.jsonl').trim().split('\n').map(JSON.parse);

test('development cases, native evidence, portable bundles and aggregate agree',()=>{
  const report=summarize(rows);
  assert.deepEqual(report,JSON.parse(read('results.json')));
  assert.equal(report.normal.episodes,72);
  assert.equal(Object.keys(report.games).length,8);
  for(const game of Object.values(report.games)){
    assert.equal(game.episodes,9);
    assert.ok(game.arms.v3.reviews>0);
  }
  assert.equal(report.factoryAll.episodes,45);
});

test('only current offers and a valid observation can reach the review',()=>{
  const actions=['ACTIVATE_SWITCH','WAIT'].map(type=>({id:type,type}));
  const packet={observation:{game:'platformer',body:{grounded:false}},sensor:{kind:'NORMAL',age:0},actions};
  const bind=p=>project(p,actions[0]);
  const request=bind(packet);
  assert.equal(request.offers.length,2);
  assert.ok(request.offers.every(a=>actions.includes(a)));
  assert.equal(bind({...packet,observation:null}),null);
  assert.equal(bind({...packet,sensor:{kind:'DELAYED',age:1}}),null);
  assert.equal(bind({...packet,actions:actions.slice(1)}),null);
});

test('Fighter accepts normal reaction delay only while the visible move could still be active',()=>{
  const actions=['WAIT','BLOCK_LOW','BLOCK_HIGH'].map(type=>({id:type,type}));
  const check=(age,kind='NORMAL')=>project({actions,sensor:{age,kind},observation:{
    game:'fighter',distance:2,opponent:{move:{name:'LOW_ATTACK',phase:'STARTUP',remaining:1}},
  }},actions[0]);
  assert.ok(check(3));
  assert.equal(check(3,'DELAYED'),null);
  assert.equal(check(4),null);
});

test('portable v3 reproduces a full Factory episode including an actual intervention',()=>{
  const {spec,v3}=rows.find(r=>r.spec.game==='factory' && r.v3.stats.changed>0);
  const stats=Object.fromEntries(Object.keys(v3.stats).map(k=>[k,0]));
  stats.reviewMs=0;
  const result=runEpisode({...spec,arm:'v3'},{armFactory:(...args)=>controller(...args,stats),checkPurity:true});
  assert.ok(result.valid && result.replay);
  assert.equal(result.actionHash,v3.actionHash);
  assert.equal(result.finalStateHash,v3.finalStateHash);
  for(const key of Object.keys(v3.stats)) assert.equal(stats[key],v3.stats[key]);
});
