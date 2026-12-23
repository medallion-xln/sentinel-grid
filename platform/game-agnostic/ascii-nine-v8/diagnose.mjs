import assert from 'node:assert/strict';
import {create,step,packet,observe,terminal,metrics} from '../ascii-suite/v32/kernel.mjs';
import {hash} from '../ascii-suite/v3/common.mjs';

// Post-game only. Rebuild the public trace from the recorded legal menu IDs.
export function diagnose(spec,result){
  let w=create('cards',spec.seed,spec.tier,spec);
  assert.equal(hash(w),result.initialHash);
  assert.equal(hash(result.actions),result.actionHash);
  const rounds=[];
  let trace=[],stalled=0,longest=0;
  for(const id of result.actions){
    const p=packet(w),o=p.observation;
    const action=p.actions.find(a=>a.id===id);
    assert.ok(action);
    const critical=metrics(w).criticalCardLosses;
    w=step(w,p,action);
    const next=observe(w,'P0'),event=next.events[0];
    // The kernel replaces the board and event on a successful deal transition.
    // Score the last play against the old deal, never the newly dealt hand.
    const changed=next.round!==o.round;
    const score=changed?next.roundScores.at(-1):next.score;
    const drawsLeft=changed?Math.max(0,o.deckRemaining-1):next.deckRemaining;
    const turns=changed?0:next.finalTurns;
    const row={tick:next.tick,seat:o.viewer,action:id,event:event.message,score,
      clues:changed?null:next.clues,drawsLeft,turns,
      critical:!changed && metrics(w).criticalCardLosses>critical,
      ceiling:score+(turns??(drawsLeft+o.players))};
    trace.push(row);
    if(score>o.score) stalled=0;
    else if(++stalled>longest) longest=stalled;
    if(changed || terminal(w)){
      const round=metrics(w).roundResults.at(-1);
      assert.equal(round.score,score);
      rounds.push({...round,longest,trace,critical:trace.filter(r=>r.critical),
        closing:trace.find(r=>r.turns!==null && r.turns>0)??null,
        tooLate:trace.find(r=>r.ceiling<o.target)??null});
      trace=[]; stalled=0; longest=0;
    }
  }
  assert.ok(terminal(w));
  assert.equal(hash(w.inner),result.finalStateHash);
  return {spec,target:observe(w,'P0').target,rounds};
}
