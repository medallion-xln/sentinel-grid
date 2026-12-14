import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { fixture,project,advance } from '../end-to-end-v1/environment.mjs';
import { options } from '../end-to-end-v1/episode.mjs';
import { summary,pair } from '../end-to-end-v1/metrics.mjs';
import { recommend as previous } from '../nine-experts-v1/index.mjs';
import { repairPlans } from './plans.mjs';
import { recommend } from './index.mjs';
import { replay } from './episode.mjs';

test('all seven prior losses now reach the best return, without changing Prime',()=>{
  const losses = JSON.parse(readFileSync(new URL('losses.json',import.meta.url)));
  assert.equal(losses.length,7);
  for (const loss of losses) {
    const f = fixture(loss.variant);
    const old = replay(f,'previous'), next = replay(f,'candidate');
    assert.equal(old.total,loss.totals.previous);
    assert.ok(old.total<loss.totals.prime);
    assert.equal(next.total,loss.totals.best);
    assert.equal(replay(f,'governed').path,loss.primePath);
    assert.deepEqual(replay(f,'bundle').trace,next.trace);
  }
});

test('public projection only, 24 simulations and original review retained',()=>{
  const {initial,variant} = fixture(11000005);
  const opts = options(initial,variant), before = sha256(initial);
  let steps = 0;
  const adapter = {...opts.adapter,step(...args) { steps++; return opts.adapter.step(...args); }};
  const result = recommend({...opts,adapter});
  assert.equal(steps,24);
  const {nine,...six} = result;
  const {nine:old,...original} = previous(opts);
  assert.deepEqual(six,original);
  assert.deepEqual(nine.scores,old.scores);
  assert.equal(nine.rawProposal,old.proposedActionId);
  assert.equal(nine.status,'REPAIR_PLAN');
  assert.ok(Object.isFrozen(nine.plan.actions));
  assert.equal(sha256(initial),before);
  const short = recommend({...opts,simulations:1});
  assert.equal(short.nine.status,'INCOMPLETE_SEARCH');
  assert.equal(short.nine.proposedActionId,short.selectedAction.actionId);
});

test('positive return and final turn take precedence over scores',()=>{
  for (const variant of [9000268,9000162,9000187]) {
    const {packets} = replay(fixture(variant),'candidate',true);
    for (const {packet:{nine,decision}} of packets) {
      const best = Math.max(...nine.scores.map(x=>x.immediate));
      if (nine.scores.length && (best>0 || decision.sequence===2)) {
        assert.equal(nine.scores.find(x=>x.id===nine.proposedActionId).immediate,best);
        assert.equal(nine.plan,null);
      }
    }
  }
});

test('dependency plans respect remaining turns, one-use actions, costs and availability',()=>{
  const {initial} = fixture(9000272);
  const view = project(initial);
  const [p] = repairPlans(view,3);
  assert.equal(p.actions.length,3);
  assert.deepEqual(repairPlans(view,2),[]);
  assert.deepEqual(repairPlans({...view,legalActions:view.legalActions.toReversed()},3),[p]);
  for(const id of p.actions) {
    const remaining = view.legalActions.filter(a=>a.actionId!==id);
    assert.deepEqual(repairPlans({...view,legalActions:remaining},3),[]);
    const next = advance(initial,id);
    assert.ok(repairPlans(project(next),2).some(x=>x.actions.length===2 && !x.actions.includes(id)));
  }
  const expensive = structuredClone(view);
  for (const e of expensive.world.entities) e.restorationCost = 1000000;
  assert.deepEqual(repairPlans(expensive,3),[]);
  const inhibited = structuredClone(view);
  inhibited.world.relations.push({from:'e0',to:'e1',kind:'inhibits',weight:1});
  assert.deepEqual(repairPlans(inhibited,3),[]);
});

test('saved reports recalculate from independent episode evidence',()=>{
  const read = name=>readFileSync(new URL(name,import.meta.url),'utf8');
  const result = JSON.parse(read('result.json'));
  const seen = new Set();
  for (const [name,file] of [['original','episodes.jsonl'],['fresh','fresh.jsonl']]) {
    const rows = read(file).trim().split('\n').map(JSON.parse);
    const r = result[name];
    assert.equal(rows.length,384);
    assert.equal(sha256(rows),r.episodeHash);
    assert.equal(r.checks.primeMatches,1152);
    assert.equal(r.checks.portableMatches,1152);
    for (const row of rows) {
      assert.equal(row.paths.governed,row.paths.prime);
      assert.ok(!seen.has(row.initial));
      seen.add(row.initial);
    }
    for (const [k,stats] of Object.entries(r.policies)) assert.deepEqual(summary(rows,k),stats);
    for (const c of r.comparisons) assert.deepEqual(pair(rows,c.candidate,c.baseline),c);
  }
});
