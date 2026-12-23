import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,advance,project } from '../end-to-end-v1/environment.mjs';
import { options } from '../end-to-end-v1/episode.mjs';
import { sha256 } from '../src/core/determinism.js';
import { screenPlans } from './inhibitors.mjs';
import { recommend } from './index.mjs';
import { replay } from './replay.mjs';

function graph() {
  const e = (entityId,available,value=0)=>({entityId,availability:available?1e6:0,
    baseCapacity:100,demand:80,objectiveValue:value,restorationCost:10});
  const world = {entities:[e('source',false),e('goal',false,200),e('supplier',true,500),e('idle',false)],
    relations:[{kind:'depends',from:'source',to:'goal',weight:0}]};
  const legalActions = ['source','goal'].map(id=>({actionId:id,kind:'RESTORE',targetEntityId:id}));
  return {world,legalActions};
}
function link(view,kind,from,to,weight) {
  view.world.relations.push({kind,from,to,weight});
  return view;
}
test('unrelated, inactive and affordable inhibition allow the same repair',()=>{
  for(const [from,to,weight] of [['idle','supplier',300],['source','goal',20],['supplier','goal',15]]) {
    const view = link(graph(),'inhibits',from,to,weight);
    const before = sha256(view);
    const check = screenPlans(view,2);
    assert.equal(check.reason,'CERTIFIED');
    assert.equal(check.plans[0].margin,180);
    assert.deepEqual(check,screenPlans({world:view.world,legalActions:view.legalActions.toReversed()},2));
    assert.equal(sha256(view),before);
  }
});

test('reject loss of a supplier, unresolved feedback and an unreachable target',()=>{
  for(const [from,to] of [['source','supplier'],['goal','supplier'],['source','goal'],['goal','source']]) {
    const check = screenPlans(link(graph(),'inhibits',from,to,21),2);
    assert.equal(check.reason,'INHIBITION_BLOCKED');
    assert.equal(check.plans.length,0);
  }
  const view = link(graph(),'inhibits','source','supplier',30);
  link(view,'supports','goal','supplier',40);
  // Delivery returns after the second repair, but one ordering disables the supplier mid-plan.
  assert.equal(screenPlans(view,2).rejected[0].reason,'SUPPLIER_AT_RISK');
});

test('support, multiple inhibitors and real conflict endpoints affect the proof',()=>{
  const view = link(graph(),'inhibits','source','goal',15);
  link(view,'inhibits','supplier','goal',15);
  assert.equal(screenPlans(view,2).reason,'INHIBITION_BLOCKED');
  link(view,'supports','supplier','goal',10);
  link(view,'conflicts','idle','supplier',500);
  assert.equal(screenPlans(view,2).plans[0].margin,180);
  link(view,'conflicts','goal','supplier',180);
  assert.equal(screenPlans(view,2).rejected[0].reason,'NONPOSITIVE_MARGIN');
});

test('never reuse an action, exceed remaining turns or trust an old plan',()=>{
  const view = graph();
  assert.equal(screenPlans(view,1).reason,'UNSUPPORTED');
  assert.equal(screenPlans(view,2).plans.length,1);
  view.legalActions[1].actionId='source';
  assert.equal(screenPlans(view,2).reason,'AMBIGUOUS_MENU');
  const f = fixture(9000213);
  const r = recommend(options(f.initial,f.variant));
  const {memory,proposedActionId} = r.nine;
  assert.equal(memory.plan.actions.length,2);
  assert.ok(!memory.plan.actions.includes(proposedActionId));
  assert.ok(Object.isFrozen(memory.plan.actions));
  const state = advance(f.initial,proposedActionId);
  const next = recommend(options(state,f.variant),[JSON.parse(JSON.stringify(memory))]);
  assert.ok(next.nine.plan.actions.every(id=>memory.plan.actions.includes(id)));
  const removed = memory.plan.actions[0];
  const changed = {...state,menu:state.menu.filter(a=>a.actionId!==removed)};
  const reviewed = recommend(options(changed,f.variant),[memory]);
  assert.notEqual(reviewed.nine.proposedActionId,removed);
  assert.ok(!reviewed.nine.plan?.actions.includes(removed));
});

test('plan margins are covered by actual terminal gains for every repair ordering',()=>{
  function* orders(ids) {
    if(!ids.length) yield [];
    for(const id of ids) for(const tail of orders(ids.filter(x=>x!==id))) yield [id,...tail];
  }
  let checked = 0;
  for(const variant of [9000062,9000213,12000322,9000076,12000328,12000246]) {
    const f = fixture(variant);
    const r = replay(f,'v3',true);
    assert.deepEqual(r.trace,replay(f,'bundle').trace);
    for (const {state,packet} of r.packets) {
      if(!packet.nine.screening) continue;
      for (const plan of screenPlans(project(state),3-state.turn).plans) {
        for (const path of orders(plan.actions)) {
          const result = path.reduce((s,id)=>advance(s,id),state);
          assert.ok(result.total-state.total>=plan.margin);
          checked++;
        }
      }
    }
  }
  assert.ok(checked>=12);
});

test('positive gains, incomplete sampling and the final turn retain v2 behavior',()=>{
  for(const variant of [9000595,12000019,12000073,12000676]) {
    const f = fixture(variant);
    assert.equal(replay(f,'v3').path,replay(f,'v2').path);
  }
  const f = fixture(9000062);
  const r = recommend({...options(f.initial,f.variant),simulations:1});
  assert.equal(r.nine.status,'INCOMPLETE_SEARCH');
  assert.equal(r.nine.proposedActionId,r.selectedAction.actionId);
});
