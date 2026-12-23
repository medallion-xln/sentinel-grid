import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {create,packet} from '../ascii-suite/v32/kernel.mjs';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {candidate} from './controller.mjs';
import {cards} from './cards.mjs';
import {deals,forecast} from './model.mjs';
import {rescue,routes} from './rescue.mjs';
import {summarize} from './report.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const rows=read('episodes.jsonl').trim().split('\n').map(JSON.parse);
const cardCase=rows.find(r=>r.spec.game==='cards' && r.spec.tier===2);
const rescueCase=rows.find(r=>r.spec.game==='rescue' && !r.v5.metrics.success);
function opening({spec:{game,seed,tier,family,sensor}}){
  return packet(create(game,seed,tier,{family,sensor}));
}

test('all outcomes, previous paths and planner-only controls agree with the report',()=>{
  const report=summarize(rows);
  assert.deepEqual(report,JSON.parse(read('results.json')));
  assert.equal(report.verifiedReplays,234);
  assert.equal(report.standard.episodes,72);
  assert.equal(report.stress.episodes,36);
  assert.equal(report.stress.versus.v5.changedPaths,0);
  for(const game of Object.values(report.games)){
    assert.equal(game.episodes,9);
    assert.ok(game.arms.candidate.overrides>0);
    assert.equal(game.arms.candidate.fallbacks,0);
  }
});

test('every sampled deal respects clues and conserves the available cards',()=>{
  const o=structuredClone(opening(cardCase).observation);
  const h=o.hands[o.viewer];
  h.knowledge[0].ranks=[1];
  h.knowledge[1].ranks=[2,3];
  const sampled=deals(o,32);
  assert.equal(sampled.length,32);
  assert.deepEqual(sampled,deals(o,32));
  for(const {own,deck,weight} of sampled){
    assert.ok(weight>0);
    assert.equal(deck.length,o.deckRemaining);
    const left={...o.multiplicity};
    for(const partner of o.hands) if(partner.player!==o.viewer)
      for(const c of partner.cards) left[c.category+c.rank]--;
    for(const [i,c] of own.entries()){
      assert.ok(h.knowledge[i].ranks.includes(Number(c[1])));
      assert.ok(h.knowledge[i].categories.includes(c[0]));
    }
    for(const c of [...own,...deck]) left[c]--;
    assert.ok(Object.values(left).every(n=>n===0));
  }
});

test('forecasts are independent of menu order and concealed card faces',()=>{
  const p=structuredClone(opening(cardCase));
  const o=p.observation,m={};
  for(const c of o.hands[o.viewer].cards) for(const f of ['rank','category'])
    Object.defineProperty(c,f,{get(){throw Error('private identity accessed');}});
  Object.defineProperty(o,'partnerStyle',{get(){throw Error('withheld convention accessed');}});
  const options=cards(p,m);
  const a=forecast(o,options,m,8),b=forecast(o,[...options].reverse(),m,8);
  assert.deepEqual(a,b.reverse());
  assert.ok(a.every(Number.isFinite));
  assert.ok(options.every(x=>p.actions.includes(x.action)));
});

test('Rescue forgets a vacated sighting and routes around a new obstruction',()=>{
  const p=structuredClone(opening(rescueCase)),o=p.observation,m={};
  o.civilians=[{id:'example',x:4,y:2,deadline:100}];
  rescue(p,m);
  assert.equal(m.people.size,1);
  o.tick++;
  o.civilians=[];
  o.tiles.find(t=>t.x===3 && t.y===2).glyph='#';
  rescue(p,m);
  assert.equal(m.people.size,0);
  const path=routes(o,m).find(t=>t.x===4 && t.y===2);
  assert.ok(path);
  assert.notEqual(path.first.dir,'EAST');
});

test('Rescue reserves supplies for stabilization and checks the offered cost',()=>{
  const p=structuredClone(opening(rescueCase)),o=p.observation;
  o.haveKey=true;
  o.supplies=1;
  o.civilians=[{id:'example',x:3,y:2,deadline:100,injured:true,stabilized:false}];
  const action={type:'STABILIZE_CIVILIAN',parameters:{id:'example'},cost:{supplies:2}};
  p.actions.push(action);
  assert.ok(rescue(p,{}).every(x=>x.action!==action && x.action.type!=='SCOUT'));
  action.cost.supplies=1;
  assert.equal(rescue(p,{})[0].action,action);
});

for(const row of [cardCase,rescueCase]){
  const {spec,candidate:expected}=row;
  test(spec.game+' reproduces a reviewed episode with state purity checks',()=>{
    const stats=Object.fromEntries(Object.keys(expected.stats).map(k=>[k,0]));
    const result=runEpisode({...spec,arm:'candidate'},{
      checkPurity:true,armFactory:(_,g,opts)=>candidate(g,opts,stats),
    });
    assert.ok(result.valid && result.replay);
    assert.equal(result.actionHash,expected.actionHash);
    assert.equal(result.finalStateHash,expected.finalStateHash);
    assert.deepEqual(stats,expected.stats);
    if(spec.game==='rescue') assert.equal(result.metrics.success,true);
  });
}

test('Rescue uses the full area radius while reserving supplies for civilians',()=>{
  const p=structuredClone(opening(rescueCase)),o=p.observation;
  o.enemies=[{x:o.actor.x+3,y:o.actor.y,containedUntil:-1}];
  o.supplies=o.required+1;
  assert.equal(rescue(p,{})[0].action.type,'SECURE_AREA');
  o.supplies=o.required;
  assert.ok(rescue(p,{}).every(x=>x.action.type!=='SECURE_AREA'));
  o.supplies++;
  o.enemies[0].containedUntil=o.tick+12;
  assert.ok(rescue(p,{}).every(x=>x.action.type!=='SECURE_AREA'));
});
