import assert from 'node:assert/strict';
import {create,step,packet,observe,terminal,metrics} from '../ascii-suite/v32/kernel.mjs';
import {hash} from '../ascii-suite/v3/common.mjs';

// Post-game audit only. Only public events, scores, exposed cards and
// counters are retained. Nothing from this module is used at decision time.
export function diagnose(spec,result){
  let w=create('cards',spec.seed,spec.tier,spec);
  assert.equal(hash(w),result.initialHash);
  assert.equal(hash(result.actions),result.actionHash);
  const trace=[];
  let stalled=0,longest=0,closing=null,tooLate=null;
  for(const id of result.actions){
    const p=packet(w),o=p.observation;
    const action=p.actions.find(a=>a.id===id);
    assert.ok(action);
    const critical=metrics(w).criticalCardLosses;
    w=step(w,p,action);
    const next=observe(w,'P0'),event=next.events[0];
    const row={tick:next.tick,seat:o.viewer,action:id,event:event.message,score:next.score,
      clues:next.clues,drawsLeft:next.deckRemaining,turns:next.finalTurns,
      critical:metrics(w).criticalCardLosses>critical};
    trace.push(row);
    if(event.type==='VALID_PLAY') stalled=0;
    else if(++stalled>longest) longest=stalled;
    if(!closing && next.finalTurns!==null) closing=row;
    // Each additional score consumes one draw before the countdown, then
    // one remaining turn. This upper bound ignores further constraints.
    const cap=next.score+(next.finalTurns??(next.deckRemaining+next.players));
    if(!tooLate && cap<next.target) tooLate=row;
  }
  assert.ok(terminal(w));
  assert.equal(hash(w.inner),result.finalStateHash);
  const last=observe(w,'P0');
  return {spec,target:last.target,score:last.score,progress:last.progress,
    longest,closing,tooLate,critical:trace.filter(r=>r.critical),trace};
}
