// Small public-belief simulator. Card identity is the printed category and rank.
// No environment state, shuffle seed or withheld convention enters a rollout.
const name=c=>c.category+c.rank;
const rank=c=>Number(c[1]);
const ready=(s,c)=>s.progress[c[0]]+1===rank(c);

function candidates(k){
  return k.categories.flatMap(c=>k.ranks.map(r=>c+r));
}

// Sample constrained slots first. Weight by the available mass at each draw
// to correct for unequal numbers of completions across partial hands.
export function deals(o,count){
  const unseen={...o.multiplicity};
  const removed=o.discard.map(name);
  for(const cat of o.categories) for(let i=1;i<=o.progress[cat];i++) removed.push(cat+i);
  for(const c of removed) unseen[c]--;
  const available={...unseen};
  for(const h of o.hands) if(h.player!==o.viewer) for(const c of h.cards) unseen[name(c)]--;
  const slots=o.hands[o.viewer].knowledge.map((k,i)=>({i,possible:candidates(k)}))
    .sort((a,b)=>a.possible.length-b.possible.length);
  let stream=1234567+o.tick;
  const random=()=>((stream=(Math.imul(stream,1664525)+1013904223)>>>0)/4294967296);
  const samples=[];
  for(let attempt=0;samples.length<count && attempt<count*4;attempt++){
    const left={...unseen},own=[];
    let weight=1;
    for(const {possible,i} of slots){
      const n=possible.reduce((s,c)=>s+left[c],0);
      weight*=n;
      if(!n) break;
      let pick=random()*n;
      const card=possible.find(c=>(pick-=left[c])<0);
      own[i]=card;
      left[card]--;
    }
    if(!weight) continue;
    const deck=[];
    for(const [c,n] of Object.entries(left)) for(let i=0;i<n;i++) deck.push(c);
    if(deck.length!==o.deckRemaining) throw Error('Public card count mismatch');
    for(let i=deck.length-1;i>0;i--){
      const j=Math.floor(random()*(i+1));
      [deck[i],deck[j]]=[deck[j],deck[i]];
    }
    samples.push({own,deck,weight,available,style:random()});
  }
  return samples;
}

function apply(s,p,a){
  const h=s.hands[p],q=a.parameters;
  if(a.type.startsWith('GIVE_')){
    const other=s.hands[q.target],field=q.rank===undefined?0:1;
    const value=String(q.rank??q.category);
    other.knowledge=other.knowledge.map((choices,i)=>{
      const match=other.cards[i][field]===value;
      return choices.filter(c=>(c[field]===value)===match);
    });
    s.clues--;
  }else{
    const [c]=h.cards.splice(q.slot,1);
    h.knowledge.splice(q.slot,1);
    const play=a.type==='PLAY_CARD';
    if(play && ready(s,c)){
      s.progress[c[0]]++;
      s.score++;
      if(rank(c)===s.ranks) s.clues++;
    }else{
      if(play) s.errors--;
      else s.clues++;
      if(s.available[c]===1 && rank(c)>s.progress[c[0]]) s.loss+=1+(s.ranks-rank(c))/s.ranks;
    }
    s.available[c]--;
    s.clues=Math.min(s.clues,s.max);
    if(s.draw<s.deck.length){
      h.cards.push(s.deck[s.draw++]);
      h.knowledge.push(s.full);
      if(s.draw===s.deck.length) s.turns=s.hands.length+1;
    }
  }
  s.turns--;
}

// A simulated partner can see the other hands. It must decide its own play
// from its clues and public copy counts, without consulting its card faces.
function respond(s,p){
  const left={...s.available};
  for(const [j,h] of s.hands.entries()) if(p!==j) for(const c of h.cards) left[c]--;
  let best=0,slot=0,waste=0,discard=0;
  for(const [i,choices] of s.hands[p].knowledge.entries()){
    let n=0,live=0,spent=0;
    for(const c of choices){
      n+=left[c];
      if(ready(s,c)) live+=left[c];
      if(rank(c)<=s.progress[c[0]]) spent+=left[c];
    }
    if(n && live/n>best){best=live/n;slot=i;}
    if(n && spent/n>waste){waste=spent/n;discard=i;}
  }
  if(best>=.9) return {type:'PLAY_CARD',parameters:{slot}};
  if(s.clues){
    let fallback=null,preferred=null,base=0,top=0;
    for(const [target,h] of s.hands.entries()) if(target!==p){
      for(const field of [0,1]){
        const scores=new Map();
        for(const [i,c] of h.cards.entries()){
          const value=c[field];
          if(!scores.has(value)) scores.set(value,[0,0]);
          const row=scores.get(value);
          const unknown=h.knowledge[i].some(x=>x[field]!==value);
          const weight=ready(s,c)?4:0;
          row[0]+=weight+Number(rank(c)===s.ranks)-(unknown?0:4);
          row[1]+=unknown?(weight||1):0;
        }
        for(const [v,[raw,signal]] of scores){
          const a=field?{type:'GIVE_RANK_CLUE',parameters:{target,rank:Number(v)}}:
            {type:'GIVE_CATEGORY_CLUE',parameters:{target,category:v}};
          if(raw>base){base=raw;fallback=a;}
          if(field===s.style && signal>top){top=signal;preferred=a;}
        }
      }
    }
    if(fallback) return p===s.viewer ? fallback : preferred??fallback;
  }
  if(s.turns<=s.hands.length && best>=.5) return {type:'PLAY_CARD',parameters:{slot}};
  return {type:'DISCARD_CARD',parameters:{slot:discard}};
}

export function forecast(o,options,m,count=32){
  const samples=deals(o,count);
  if(!samples.length) return options.map(()=>0);
  const templates=o.hands.map(h=>({cards:h.player===o.viewer?null:h.cards.map(name),
    knowledge:h.knowledge.map(candidates)}));
  const full=Object.keys(o.multiplicity);
  const endgame=o.deckRemaining<=o.players*2;
  // Discards and completed stacks can fund clues. Near the end of the deck,
  // budget up to one new clue per draw plus the final rotation.
  const horizon=endgame?2*o.deckRemaining+o.clues+o.players:2*o.players;
  const values=options.map(()=>0);
  let mass=0;
  for(const sample of samples){
    mass+=sample.weight;
    for(const [i,{action}] of options.entries()){
      const s={viewer:o.viewer,hands:templates.map(h=>({cards:[...(h.cards??sample.own)],knowledge:[...h.knowledge]})),
        deck:sample.deck,draw:0,available:{...sample.available},full,progress:{...o.progress},
        max:o.clueMax,clues:o.clues,score:o.score,ranks:o.ranks,errors:o.errors,loss:0,
        turns:o.finalTurns??Infinity,style:sample.style<(m.ranks+1)/(m.ranks+m.categories+2)?1:0};
      let points=0;
      for(let t=0;t<horizon && s.turns>0 && s.errors>0 && s.score<o.target;t++){
        const who=(o.viewer+t)%o.players;
        const before=s.score;
        apply(s,who,t===0?action:respond(s,who));
        points+=(s.score-before)*(endgame?1:0.9**t);
      }
      // Early on, protect the last copies needed to continue each stack.
      // In the countdown, prioritize completing plays before time runs out.
      const clueValue=endgame ? 0 : .2;
      const drawCost=endgame ? 0 : .35;
      const lossCost=endgame ? .25 : 2.5;
      values[i]+=sample.weight*(points+clueValue*(s.clues-o.clues)-drawCost*s.draw-
        lossCost*s.loss-1.5*(o.errors-s.errors)+3*Number(s.score>=o.target)-4*Number(!s.errors));
    }
  }
  return values.map(x=>x/mass);
}
