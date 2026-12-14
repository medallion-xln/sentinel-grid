import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createMixture } from '../src/mixture/experimental.js';
import { referenceGameAdapter as adapter } from '../src/adapters/reference-game/index.js';
import { comparePublic, recommend } from './index.mjs';
import * as bundle from './bundle/combined.mjs';
import { corpus } from './corpus.mjs';
import fixture from '../portable-experts-v1/bundle/example.json' with {type:'json'};
import model from '../artifacts/mixture-v1/model.json' with {type:'json'};
import artifact from './selector.json' with {type:'json'};
import result from './result.json' with {type:'json'};
import groups from './groups.json' with {type:'json'};

const baseline = createMixture(model);
test('order reversal, empty vs restored history and bundle preserve every proposal', () => {
  const history = [], reasons = new Set();
  for (const { request, group } of corpus('test')) {
    assert.ok(!artifact.groups.includes(group));
    const original = structuredClone(request);
    const r = comparePublic(request,history);
    reasons.add(r.advisory.reason);
    assert.deepEqual(request,original);
    assert.deepEqual(r.decision,baseline.comparePublic(request));
    assert.deepEqual(r,bundle.comparePublic(request,JSON.parse(JSON.stringify(history))));
    assert.deepEqual(comparePublic(request).advisory,r.advisory);
    const reversed = comparePublic({...request,legalActions:request.legalActions.toReversed()},history);
    assert.equal(reversed.advisory.proposedActionId,r.advisory.proposedActionId);
    assert.ok(Object.isFrozen(r.advisory));
    assert.equal(r.decision.selectedActionId,request.primeActionId);
    assert.equal(r.decision.delegated,false);
    assert.equal(r.advisory.delegated,false);
    assert.equal(r.decision.trace.expertStatus.ORACLE,'ABSTAIN_NO_TEMPORAL_HISTORY_OR_ACTION_MAPPING');
    history.push(r.portable.alexandria.record);
    if(history.length>64)history.shift();
    if(request.sequence===255) break;
  }
  for(const reason of ['AGREEMENT','EXISTING_PREFERRED','PORTABLE_PREFERRED']) assert.ok(reasons.has(reason));
});

test('real SDK Prime remains owner and checks the projection against its own legal menu', () => {
  // Contract fixture only. The reference token game has no relational objective.
  const options = { adapter, state: adapter.initialState(7n), observerId:'player-1', simulations:12,
    project(_state,prime) {
      return { world:fixture.world, legalActions:prime.ranking.map(({action},i)=>({
        ...fixture.legalActions[i],actionId:action.actionId })) };
    } };
  const { prime, decision, selectedAction } = baseline.recommend(options);
  const r = recommend(options);
  assert.deepEqual({prime:r.prime,decision:r.decision,selectedAction:r.selectedAction},{prime,decision,selectedAction});
  assert.deepEqual(bundle.recommend(options),r);
  assert.equal(r.portable.selectedActionId,prime.selected.action.actionId);
  assert.throws(()=>recommend({...options,project:()=>fixture}),/ILLEGAL_BASELINE/);
  assert.throws(()=>recommend({...options,project(state,packet) {
    const view = options.project(state,packet);
    view.legalActions.push({...fixture.legalActions[0],actionId:'extra'});
    return view;
  }}),/LEGAL_MENU_BINDING/);
});

test('portable tie keeps the existing proposal and invalid projections fail closed',()=>{
  const hold=fixture.legalActions.find(a=>a.kind==='HOLD');
  const twin={...hold,actionId:'twin'};
  const r=comparePublic({...fixture, legalActions:[hold,twin]});
  assert.equal(r.advisory.reason,'PORTABLE_TIE');
  assert.equal(r.advisory.proposedActionId,r.decision.proposedActionId);
  assert.throws(()=>comparePublic({...fixture,primeActionId:'unknown'}),/ILLEGAL_BASELINE/);
  assert.throws(()=>comparePublic({...fixture,omit:['RISK']}),/ablation/);
  assert.throws(()=>comparePublic({...fixture,world:{...fixture.world,secret:1}}),/No existing proposal/);
});

test('report is bound to the released bundle and recombines by scenario group',()=>{
  assert.equal(result.selectorHash,artifact.hash);
  assert.equal(result.bundleHash,createHash('sha256').update(readFileSync(new URL('bundle/combined.mjs',import.meta.url))).digest('hex'));
  for (const [summary,source] of [[result.primary,groups],[result.jointlyUnseen,groups.filter(g=>g.jointlyUnseen)]]) {
    assert.equal(source.length,summary.groups);
    assert.equal(source.reduce((s,g)=>s+g.n,0),summary.n);
    for(const name of Object.keys(summary.policies)) {
      assert.equal(source.reduce((s,g)=>s+g.policies[name].hits,0),summary.policies[name].hits);
    }
  }
});
