import {cards as prior,intent} from '../ascii-nine-v5/cards.mjs';
import {cards as conservative} from '../ascii-nine-v6/cards.mjs';
import {beliefs} from '../ascii-nine-v4/cards.mjs';
import {forecast} from '../ascii-nine-v6/model.mjs';

// In a two-seat game a hand full of one category can leave both players
// waiting on the same stack. Reveal the group together. With duplicates,
// spending a clue can also give the partner a turn to cycle one of them.
function groupedClue(o,options){
  const h=o.hands.find(h=>h.player!==o.viewer);
  for(const x of options){
    const {category}=x.action.parameters;
    if(!category || !h.cards.every(c=>c.category===category)) continue;
    const duplicate=new Set(h.cards.map(c=>c.rank)).size<h.cards.length;
    if(h.knowledge.some(k=>k.categories.length>1) || (duplicate && o.clues===1 && o.finalTurns===null))
      x.future+=3;
  }
}

// Rank-first partners can leave an older playable card waiting while
// protecting another rank. Prefer exposing a useful missing attribute,
// especially for the first discard candidate or the last surviving copy.
function exposed(o,q){
  const h=o.hands[q.target];
  const [field,keys]=q.rank===undefined?['category','categories']:['rank','ranks'];
  let bonus=0;
  for(const [i,c] of h.cards.entries()){
    if(c[field]!==q[field] || h.knowledge[i][keys].length===1 || o.progress[c.category]+1!==c.rank) continue;
    const discarded=o.discard.filter(d=>d.rank===c.rank && d.category===c.category).length;
    const last=o.multiplicity[c.category+c.rank]-discarded===1;
    bonus+=last || (i===0 && o.clues===1) ? .3 : .12;
  }
  return bonus;
}

function considerPlays(p,options,threshold,bonus){
  const o=p.observation;
  if(o.errors<=1) return;
  const slots=beliefs(o);
  const playable=c=>o.progress[c.category]+1===c.rank;
  if(slots.some(slot=>slot.every(playable))) return;
  const inferred=intent(o,slots);
  for(const action of p.actions){
    if(action.type!=='PLAY_CARD') continue;
    const i=action.parameters.slot;
    const chance=inferred?.[i]??slots[i].reduce((s,c)=>s+(playable(c)?c.p:0),0);
    if(chance<threshold) continue;
    const x=options.find(x=>x.action===action);
    if(!x) options.push({action,now:3*chance,future:bonus,risk:3*(1-chance)});
    else if(chance<.99999) x.future+=bonus;
  }
}

export function cards(p,m){
  const o=p.observation;
  // When the team cannot bank one clue per player, keep v6's stricter
  // error budget and its full partner forecast.
  if(o.clueMax<o.players) return conservative(p,m);
  const options=prior(p,m);
  if(o.finalTurns===1 || options.length<2) return options;
  const pair=o.players===2,categoryFirst=m.categories>m.ranks;
  if(pair){
    groupedClue(o,options);
    if(!categoryFirst) return options;
    considerPlays(p,options,.35,2);
  }else{
    for(const x of options){
      const q=x.action.parameters;
      if(q.target===undefined) continue;
      const distance=(q.target-o.viewer+o.players)%o.players;
      x.future-=.3*(distance-1);
      if(!categoryFirst) x.future+=exposed(o,q);
    }
    // If even scoring on every remaining draw would only just suffice,
    // allow a lower-confidence play to compete with another discard.
    const urgent=o.score+o.deckRemaining<=o.target;
    considerPlays(p,options,urgent ? .25 : categoryFirst ? .4 : .6,3);
  }
  // The forecast simulates literal clue use. When partners favor category
  // clues, lean more on the inferred intent than that literal model.
  const endgame=!pair && o.deckRemaining<=2*o.players;
  const weight=endgame ? 4 : !pair && categoryFirst ? .5 : 1.8;
  const values=forecast(o,options,m,endgame?96:32);
  const best=Math.max(...values);
  for(const [i,x] of options.entries()) x.future+=weight*(values[i]-best);
  return options;
}
