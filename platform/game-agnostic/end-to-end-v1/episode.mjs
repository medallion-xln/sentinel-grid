import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { sha256, deriveSeed } from '../src/core/determinism.js';
import { recommend as primeOnly } from '../src/prime/root-puct.js';
import { recommend } from '../combined-experts-v1/index.mjs';
import { recommend as bundled } from '../combined-experts-v1/bundle/combined.mjs';
import { adapter, observerId, project } from './environment.mjs';
import config from './protocol.json' with { type:'json' };

export function options(state,variant) {
  return { adapter,state,observerId,project,simulations:config.simulations,
    seed:deriveSeed(BigInt(variant),'end-to-end',state.turn) };
}

export function checkReview(r) {
  const {prime,decision,selectedAction,portable,advisory} = r;
  const id = prime.selected.action.actionId;
  for (const auth of [prime.authority,decision.authority,portable]) {
    assert.equal(auth.canDispatch,false);
    assert.equal(auth.canMutateLiveWorld,false);
  }
  assert.equal(prime.authority.tier,'R0');
  assert.equal(decision.authority.tier,'R0');
  assert.equal(portable.authority,'R0');
  for (const x of [decision,portable,advisory]) assert.equal(x.delegated,false);
  for (const x of [selectedAction.actionId,decision.selectedActionId,portable.selectedActionId]) assert.equal(x,id);
  const legal = new Set(prime.ranking.map(item=>item.action.actionId));
  for (const x of [decision.proposedActionId,advisory.proposedActionId,portable.archimedes.proposedActionId ?? id])
    assert.ok(legal.has(x));
  assert.equal(portable.forge.orderStable,true);
  assert.notEqual(portable.forge.replayExact,false);
  assert.match(portable.picasso.svg,/^<svg .*<\/svg>$/);
  assert.equal(prime.ranking.reduce((n,row)=>n+row.visits,0),config.simulations);
  assert.equal(decision.observationId,prime.input.observationHash);
}

// This detached harness alone advances simulations. Neither API has a dispatch surface.
export function play(fixture,policy,{bundle=false}={}) {
  assert.ok(config.policies.includes(policy));
  const start = performance.now();
  let state = structuredClone(fixture.initial), history = [];
  const trace = [], timings = [];
  while (!adapter.isTerminal(state)) {
    const t0 = performance.now();
    const opts = options(state,fixture.variant);
    let prime, review;
    if (policy === 'prime') prime = primeOnly(opts);
    else if (policy !== 'hold') {
      review = (bundle ? bundled : recommend)(opts,history);
      prime = review.prime;
      checkReview(review);
      history = JSON.parse(JSON.stringify([...history,review.portable.alexandria.record]));
    }
    const chosen = prime?.selected.action.actionId;
    let id = chosen;
    if (policy === 'hold') id = state.menu.find(a=>a.kind==='HOLD').actionId;
    if (policy === 'governed') id = review.selectedAction.actionId;
    if (policy === 'existingAdvice') id = review.decision.proposedActionId;
    if (policy === 'portableAdvice') id = review.portable.archimedes.proposedActionId ?? chosen;
    if (policy === 'combinedAdvice') id = review.advisory.proposedActionId;
    const offered = adapter.legalActions(state,observerId).find(a=>a.actionId===id);
    assert.ok(offered);
    const t1 = performance.now();
    const transition = adapter.step(state,offered,{observerId});
    state = transition.state;
    assert.equal(transition.terminal,state.turn===config.turns);
    const entry = { id, reward:state.last, state:sha256(state), prime:prime?.recommendationHash ?? null };
    if (review) {
      const { decision,portable,advisory } = review;
      entry.review = {
        mixture:decision.recommendationHash, portable:sha256(portable), advisory:sha256(advisory),
        disagreement:advisory.proposedActionId!==chosen,
        memory:portable.alexandria.neighbors.length, replay:portable.forge.replayExact,
        oracle:decision.trace.expertStatus.ORACLE, reason:advisory.reason,
      };
    }
    trace.push(entry);
    timings.push({ decision:t1-t0, step:performance.now()-t0 });
  }
  assert.equal(trace.length,config.turns);
  const total = adapter.outcome(state).vector.netUtility;
  assert.equal(total,trace.reduce((s,t)=>s+t.reward,0));
  return { trace,total,timings,ms:performance.now()-start };
}
