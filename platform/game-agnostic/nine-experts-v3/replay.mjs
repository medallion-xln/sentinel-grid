import assert from 'node:assert/strict';
import { sha256 } from '../src/core/determinism.js';
import { adapter,observerId } from '../end-to-end-v1/environment.mjs';
import { options,checkReview } from '../end-to-end-v1/episode.mjs';
import config from '../end-to-end-v1/protocol.json' with {type:'json'};
import { recommend as v2 } from '../nine-experts-v2/index.mjs';
import { recommend as v3 } from './index.mjs';
import { recommend as bundle } from './bundle/nine.mjs';

import { review as ablate } from './review.mjs';

const arms = {v2,v3,bundle,governed:v3,
  inhibitors:(opts,h)=>ablate(opts,h,[],'inhibitors'),
  margin:(opts,h)=>ablate(opts,h,[],'margin')};
export function replay(f,arm,details=false) {
  const review = arms[arm], trace = [], times = [], packets = [];
  let state = structuredClone(f.initial), history = [];
  while(!adapter.isTerminal(state)) {
    const opts = options(state,f.variant);
    let samples = 0;
    opts.adapter = {...adapter,step(...args) { samples++; return adapter.step(...args); }};
    const start = performance.now();
    const r = review(opts,history);
    times.push(performance.now()-start);
    assert.equal(samples,config.simulations);
    checkReview(r);
    const {nine,selectedAction} = r;
    assert.equal(nine.delegated,false);
    const id = arm==='governed' ? selectedAction.actionId : nine.proposedActionId;
    const menu = adapter.legalActions(state,observerId);
    assert.ok(menu.some(a=>a.actionId===nine.proposedActionId));
    if(nine.plan) {
      const ids = nine.plan.actions;
      assert.ok(ids.includes(nine.proposedActionId) && ids.length<=config.turns-state.turn);
      assert.equal(new Set(ids).size,ids.length);
      assert.ok(ids.every(x=>menu.some(a=>a.actionId===x)));
    }
    if(details) packets.push({state,packet:r});
    history = JSON.parse(JSON.stringify([...history,nine.memory]));
    const action = menu.find(a=>a.actionId===id);
    const transition = adapter.step(state,action,{observerId});
    state = transition.state;
    assert.equal(transition.terminal,state.turn===config.turns);
    trace.push({id,prime:r.prime.recommendationHash,state:sha256(state),reward:state.last,
      status:nine.status,screening:nine.screening?.reason ?? null,
      review:sha256([r.decision.recommendationHash,r.portable,r.advisory,nine])});
  }
  assert.equal(trace.length,config.turns);
  const total = adapter.outcome(state).vector.netUtility;
  assert.equal(total,trace.reduce((n,t)=>n+t.reward,0));
  return {trace,path:trace.map(t=>t.id).join('/'),total,times,packets};
}
