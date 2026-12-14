import assert from 'node:assert/strict';
import { sha256 } from '../src/core/determinism.js';
import { adapter, observerId } from '../end-to-end-v1/environment.mjs';
import { options,checkReview } from '../end-to-end-v1/episode.mjs';
import protocol from '../end-to-end-v1/protocol.json' with {type:'json'};
import { recommend } from './index.mjs';
import { recommend as bundled } from './bundle/nine.mjs';
import { recommend as previous } from '../nine-experts-v1/index.mjs';

export function replay(f, arm, details=false) {
  const review = arm==='bundle' ? bundled : arm==='previous' ? previous : recommend;
  let state = structuredClone(f.initial), history = [];
  const trace = [], times = [], packets = [];
  while(!adapter.isTerminal(state)) {
    const opts = options(state,f.variant);
    const start = performance.now();
    const r = review(opts,history);
    times.push(performance.now()-start);
    checkReview(r);
    const {nine,selectedAction} = r;
    assert.equal(nine.delegated,false);
    assert.ok(r.prime.ranking.some(x=>x.action.actionId===nine.proposedActionId));
    const selected = selectedAction.actionId;
    let id = nine.proposedActionId;
    if (arm==='governed') id = selected;
    if (arm==='noPlan' && nine.plan) id = selected;
    const action = adapter.legalActions(state,observerId).find(a=>a.actionId===id);
    assert.ok(action);
    if (details) packets.push({menu:state.menu,packet:r});
    history = JSON.parse(JSON.stringify([...history,nine.memory]));
    const transition = adapter.step(state,action,{observerId});
    state = transition.state;
    assert.equal(transition.terminal,state.turn===protocol.turns);
    trace.push({id,selected,advice:nine.proposedActionId,status:nine.status,
      raw:nine.rawProposal ?? nine.proposedActionId,prime:r.prime.recommendationHash,
      state:sha256(state),reward:state.last,review:sha256([r.decision.recommendationHash,r.portable,r.advisory,nine])});
  }
  assert.equal(trace.length,protocol.turns);
  const total = adapter.outcome(state).vector.netUtility;
  assert.equal(total,trace.reduce((s,t)=>s+t.reward,0));
  return {total,path:trace.map(t=>t.id).join('/'),trace,times,packets};
}
