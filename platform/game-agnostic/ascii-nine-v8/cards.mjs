import {cards as prior} from '../ascii-nine-v7/cards.mjs';
import {beliefs} from '../ascii-nine-v4/cards.mjs';
import {intent} from '../ascii-nine-v5/cards.mjs';

// A draw or countdown turn can buy at most one point. Compare our scoring
// rate per draw to what it will take to finish, rather than counting clues
// as wasted draws.
export function tempo(o){
  const spent=o.score+o.discard.length;
  const remaining=o.finalTurns??(o.deckRemaining+o.players);
  const needed=o.target-o.score;
  return {slack:remaining-needed,behind:spent>0 && o.score*remaining<.7*spent*needed};
}

// A partner holding only distant top ranks needs another seat to advance.
// Favor clues that identify a live stack for the other partner.
function support(o,options){
  for(const x of options){
    const q=x.action.parameters;
    if(q.target===undefined) continue;
    const h=o.hands[q.target];
    const [field,key]=q.rank===undefined?['category','categories']:['rank','ranks'];
    if(h.cards.some((c,i)=>c[field]===q[field] && h.knowledge[i][key].length>1 &&
       c.rank===o.progress[c.category]+1)) x.future+=q.rank===undefined?4:1;
  }
}

function strategy(o,m){
  const {slack,behind}=tempo(o);
  const categoryFirst=m.categories>m.ranks;
  if(o.players===2) return categoryFirst && slack<=2*o.players?'pair':null;
  if(o.clueMax>=o.players)
    return !categoryFirst && behind && o.tick-m.since>=o.players?'catchup':null;
  if(slack<o.players) return 'finish';
  const blocked=o.hands.some(h=>h.player!==o.viewer &&
    h.cards.filter(c=>c.rank===o.ranks).length>=2 &&
    h.cards.every(c=>c.rank>=o.ranks-1 && c.rank>o.progress[c.category]+1));
  if(blocked) return 'support';
  const stacks=Object.values(o.progress);
  if(stacks.filter(n=>n===0).length>=2 && Math.max(...stacks)>=3) return 'open';
  return null;
}

export function cards(p,m){
  const o=p.observation,options=prior(p,m);
  if(o.errors<2) return options;
  if(o.finalTurns!==null){
    // Every remaining seat must score. A clue or discard would rule out
    // a win immediately. Keep all plays with a nonzero public chance.
    if(tempo(o).slack!==0) return options;
    const slots=beliefs(o);
    const plays=[];
    for(const action of p.actions){
      if(action.type!=='PLAY_CARD') continue;
      const slot=slots[action.parameters.slot];
      const chance=slot.reduce((s,c)=>s+c.p*(c.rank===o.progress[c.category]+1),0);
      if(chance>0) plays.push({action,now:chance,future:0,risk:1-chance});
    }
    return plays.length?plays:options;
  }
  const mode=strategy(o,m);
  if(!mode) return options;
  if(mode==='support') support(o,options);

  const slots=beliefs(o);
  const live=c=>c.rank===o.progress[c.category]+1;
  if(slots.some(s=>s.every(live))) return options;
  const inferred=intent(o,slots);
  for(const action of p.actions){
    if(action.type!=='PLAY_CARD') continue;
    const i=action.parameters.slot;
    const chance=inferred?.[i]??slots[i].reduce((s,c)=>s+c.p*live(c),0);
    // With two unopened stacks, act on a credible, explicit rank-one
    // signal before spending more clues on already advanced stacks.
    const ranks=o.hands[o.viewer].knowledge[i].ranks;
    if(mode==='open' && !(ranks.length===1 && ranks[0]===1)) continue;
    const minimum={pair:.25,support:.25,open:.5,finish:.3,catchup:.3}[mode];
    if(chance<minimum) continue;
    // Give older signals precedence when running out of draws. Retain
    // v7's evaluation for existing pair plays, including inferred intent.
    const future={pair:2,support:2,open:4,finish:4-.1*i,catchup:4-.1*i}[mode];
    const x=options.find(x=>x.action===action);
    if(!x) options.push({action,now:3*chance,future,risk:3*(1-chance)});
    else if(mode!=='pair') x.future+=future;
  }
  return options;
}

// No more turns for this seat. Don't let sampling noise make multiple
// plays with the same posterior crowd out alternatives on the review menu.
export function shortlist(o,options){
  if(o.finalTurns===null) return options;
  const slots=beliefs(o),seen=new Set();
  return options.filter(x=>{
    if(x.action.type!=='PLAY_CARD') return true;
    const i=x.action.parameters.slot;
    if(o.hands[o.viewer].knowledge[i].evidence.some(e=>e.positive)) return true;
    const key=JSON.stringify(slots[i]);
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
