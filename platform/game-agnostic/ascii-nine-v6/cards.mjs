import {cards as prior} from '../ascii-nine-v5/cards.mjs';
import {forecast} from './model.mjs';

export function cards(p,m){
  const o=p.observation,options=prior(p,m);
  if(o.finalTurns===1 || options.length<2) return options;
  // The v5 clue-intent planner already evaluates a single partner.
  if(o.players===2) return options;
  const endgame=o.deckRemaining<=o.players*2;
  const values=forecast(o,options,m,endgame?96:32);
  const best=Math.max(...values);
  for(const [i,x] of options.entries()){
    // A clue to a later seat may become obsolete before it can be used.
    const q=x.action.parameters;
    if(q.target!==undefined) x.future-=.3*((q.target-o.viewer+o.players)%o.players-1);
    x.future+=(endgame?4:1.8)*(values[i]-best);
  }
  return options;
}
