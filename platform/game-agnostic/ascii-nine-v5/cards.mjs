import {cards as prior,beliefs} from '../ascii-nine-v4/cards.mjs';

const id=c=>c.category+c.rank;
const live=(c,o)=>o.progress[c.category]+1===c.rank;

// Reconstruct which slots still needed a hint immediately before the clue.
function unknown(k,e,o){
  const possible=new Set(e.field==='rank'?Array.from({length:o.ranks},(_,i)=>i+1):o.categories);
  for(const x of k.evidence){
    if(x.tick>=e.tick) break;
    if(x.field!==e.field) continue;
    if(x.positive) return false;
    possible.delete(x.value);
  }
  return possible.size>1;
}

// Model how a helpful partner chooses among clues of the observed kind.
// The actual partner convention and the concealed hand are never supplied.
export function intent(o,slots){
  const knowledge=o.hands[o.viewer].knowledge;
  const e=knowledge[0]?.evidence.at(-1);
  if(!e || e.tick<=o.tick-o.players) return null;
  const remaining={...o.multiplicity};
  for(const card of o.discard) remaining[id(card)]--;
  for(const cat of o.categories) for(let r=1;r<=o.progress[cat];r++) remaining[cat+r]--;
  let competing=0;
  for(const h of o.hands){
    if(h.player===o.viewer) continue;
    const alternatives=new Map();
    for(const [i,c] of h.cards.entries()){
      remaining[id(c)]--;
      if(h.player===e.from || !unknown(h.knowledge[i],e,o)) continue;
      const key=c[e.field],points=(alternatives.get(key)??0)+(live(c,o)?4:1);
      alternatives.set(key,points);
      competing=Math.max(competing,points);
    }
  }
  const pool=slots.map(slot=>[...new Map(slot.map(c=>[id(c),c])).values()]);
  const fresh=knowledge.map(k=>unknown(k,e,o));
  const hand=[],play=slots.map(()=>0);
  let total=0;
  function assign(i,weight){
    if(i<pool.length){
      for(const c of pool[i]){
        const key=id(c),copies=remaining[key];
        if(copies<=0) continue;
        remaining[key]--;
        hand[i]=c;
        assign(i+1,weight*copies);
        remaining[key]++;
      }
      return;
    }
    const points=new Map();
    for(const [j,c] of hand.entries()){
      const key=c[e.field];
      points.set(key,(points.get(key)??0)+(fresh[j]?(live(c,o)?4:1):0));
    }
    const best=Math.max(competing,...points.values());
    const winner=[...points.keys()].find(key=>points.get(key)===best);
    // Keep some weight on other conventions and changes between partner turns.
    const evidence=weight*(winner===e.value && best>0?1:.035);
    total+=evidence;
    for(const [j,c] of hand.entries()) if(live(c,o)) play[j]+=evidence;
  }
  assign(0,1);
  if(!total) return null;
  // With multiple partners, another hand or stack may have changed before
  // we see the clue. Blend with the literal posterior in proportion to age.
  const confidence=1/(1+o.tick-e.tick);
  return play.map((n,i)=>{
    const literal=slots[i].reduce((s,c)=>s+(live(c,o)?c.p:0),0);
    return confidence*n/total+(1-confidence)*literal;
  });
}

export function cards(p,m){
  const o=p.observation,options=prior(p,m);
  const slots=beliefs(o);
  const inferred=intent(o,slots);
  if(o.finalTurns===1 && o.errors>1){
    const plays=p.actions.filter(a=>a.type==='PLAY_CARD').map(action=>{
      const i=action.parameters.slot;
      const chance=inferred?.[i]??slots[i].reduce((s,c)=>s+(live(c,o)?c.p:0),0);
      return {action,now:chance,future:0,risk:0};
    }).filter(x=>x.now>0);
    if(plays.length) return plays;
  }
  if(inferred){
    for(const action of p.actions.filter(a=>a.type==='PLAY_CARD')){
      const i=action.parameters.slot;
      const literal=slots[i].reduce((s,c)=>s+(live(c,o)?c.p:0),0);
      const probability=inferred[i];
      const existing=options.find(x=>x.action===action);
      const discard=options.find(x=>x.action.type==='DISCARD_CARD' && x.action.parameters.slot===i);
      if(discard) discard.risk+=.95*(probability-literal);
      if(existing && literal<.999999) existing.future+=3*(probability-literal);
      // With no clues left and a stalled board, playing a card with a
      // credible signal can be better than throwing it away for a clue.
      const pressure=o.clues===0 && o.tick-m.since>=2*o.players && o.deckRemaining<=o.players*4;
      if(!existing && o.errors>1 && probability>=(pressure ? .5 : .64)){
        // A repeated clue may point to a new card matching an older one.
        // Break equally probable plays in favour of newly informed slots.
        const k=o.hands[o.viewer].knowledge[i],hint=k.evidence.at(-1);
        const singled=hint?.positive && unknown(k,hint,o);
        options.push({action,now:3*probability,future:singled ? .14 : 0,risk:3*(1-probability)});
      }
    }
  }
  return options;
}
