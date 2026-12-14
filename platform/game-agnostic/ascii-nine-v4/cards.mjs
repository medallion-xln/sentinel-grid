// The concealed hand has at most four slots. Count assignments of physical
// copies without replacement. A bitmask tracks which slots are already filled.
const id=c=>c.category+c.rank;
function counts(o){
  const left={...o.multiplicity};
  for(const c of o.discard) left[id(c)]--;
  for(const category of o.categories)
    for(let n=1;n<=o.progress[category];n++) left[category+n]--;
  return left;
}

export function beliefs(o){
  const left=counts(o);
  for(const hand of o.hands) if(hand.player!==o.viewer)
    for(const card of hand.cards) left[id(card)]--;
  const slots=o.hands[o.viewer].knowledge;
  const size=1<<slots.length;
  const copies=[];
  for(const category of o.categories) for(let rank=1;rank<=o.ranks;rank++){
    const mask=slots.reduce((bits,k,i)=>k.categories.includes(category)&&k.ranks.includes(rank)?bits|(1<<i):bits,0);
    if(mask) for(let i=0;i<left[category+rank];i++) copies.push({category,rank,mask});
  }
  function accumulate(ordered){
    const layers=[new Float64Array(size)];
    layers[0][0]=1;
    for(const card of ordered){
      const prev=layers.at(-1),next=prev.slice();
      for(let used=0;used<size;used++){
        for(let bits=card.mask&~used;bits;bits&=bits-1)
          next[used|(bits&-bits)]+=prev[used];
      }
      layers.push(next);
    }
    return layers;
  }
  const prefix=accumulate(copies),suffix=accumulate([...copies].reverse());
  const total=prefix.at(-1)[size-1];
  if(!total) throw Error('Inconsistent public evidence');
  return slots.map((_,slot)=>{
    const rows=[];
    for(const [i,c] of copies.entries()){
      if(!(c.mask&(1<<slot))) continue;
      const others=(size-1)^(1<<slot);
      let n=0;
      for(let s=0;s<size;s++) if((s&others)===s)
        n+=prefix[i][s]*suffix[copies.length-i-1][others^s];
      if(n) rows.push({category:c.category,rank:c.rank,p:n/total});
    }
    return rows;
  });
}

function clue(o,action,remaining,own,m){
  const q=action.parameters,h=o.hands[q.target];
  const rank=q.rank!==undefined,field=rank?'rank':'category',plural=rank?'ranks':'categories';
  // Approximate the partner's visible copy counts by marginalizing our hand.
  const seen={...remaining};
  for(const hand of o.hands) if(hand.player!==o.viewer && hand!==h)
    for(const c of hand.cards) seen[id(c)]--;
  for(const slot of own) for(const c of slot) seen[id(c)]-=c.p;
  function chance(k){
    let total=0,live=0;
    for(const cat of k.categories) for(const n of k.ranks){
      const weight=Math.max(0,seen[cat+n]);
      total+=weight;
      if(n===o.progress[cat]+1) live+=weight;
    }
    return total?live/total:0;
  }
  let unlock=0,setup=0,info=0,unsafe=0;
  for(const [i,c] of h.cards.entries()){
    const k=h.knowledge[i],match=c[field]===q[field];
    const next={...k,[plural]:k[plural].filter(x=>(x===q[field])===match)};
    const before=chance(k),after=chance(next);
    const gain=1-next[plural].length/k[plural].length;
    info+=gain;
    const gap=c.rank-o.progress[c.category];
    if(gap===1 && before<.9){
      if(after>=.9) unlock++;
      else if(gain && match) setup+=.5*gain+.55*(after-before);
    } else if(gap===2 && gain && match) setup+=.16*gain;
    else if(gap!==1 && after>=.9 && before<.9) unsafe++;
  }
  const distance=(h.player-o.viewer+o.players)%o.players;
  if(o.finalTurns!==null && distance>=o.finalTurns) return null;
  // Complement the observed clue convention to finish two-clue sequences.
  const complement=(rank?m.categories:m.ranks)>(rank?m.ranks:m.categories);
  return {action,now:.08*info-.18, future:(unlock?2.3+.4*(unlock-1):0)+setup*(complement?1.25:1)
    -.04*(distance-1),risk:unsafe*2};
}

export function cards(p,m){
  const o=p.observation,remaining=counts(o),own=beliefs(o);
  if(!m.seen) Object.assign(m,{seen:new Set(),categories:0,ranks:0});
  for(const h of o.hands) for(const k of h.knowledge) for(const e of k.evidence){
    if(e.from===o.viewer||m.seen.has(e.tick)) continue;
    m.seen.add(e.tick);
    if(e.field==='category') m.categories++;
    else m.ranks++;
  }
  // A partner spending the last clue on a single slot can be signalling a
  // play. Only use this soft signal on a stalled board with an error to spare.
  if(m.score!==o.score) m.since=o.tick;
  m.score=o.score;
  const clueStarved=o.clues===0 && o.tick-m.since>=2*o.players;
  const candidates=[];
  for(const action of p.actions){
    if(action.type.startsWith('GIVE_')){
      const option=clue(o,action,remaining,own,m);
      if(option) candidates.push(option);
      continue;
    }
    const slot=own[action.parameters.slot];
    let live=0,obsolete=0,loss=0,connector=0;
    for(const c of slot){
      const gap=c.rank-o.progress[c.category];
      if(gap<=0) obsolete+=c.p;
      if(gap===1){
        live+=c.p;
        if(o.hands.some(h=>h.player!==o.viewer && h.cards.some(x=>x.category===c.category&&x.rank===c.rank+1)))
          connector+=c.p;
      }
      if(gap>0 && remaining[id(c)]===1) loss+=c.p*(1+(o.ranks-c.rank)/o.ranks);
    }
    if(action.type==='PLAY_CARD'){
      const knowledge=o.hands[o.viewer].knowledge;
      const last=knowledge[action.parameters.slot].evidence.at(-1);
      const pointed=last?.positive && last.tick>o.tick-o.players &&
        knowledge.filter(k=>k.evidence.some(e=>e.tick===last.tick && e.positive)).length===1;
      const threshold=o.errors<=1 ? 1 : o.finalTurns!==null ? .4 :
        clueStarved && pointed ? .32 : .68;
      if(live+1e-9>=threshold)
        candidates.push({action,now:3*live,future:.45*connector,risk:(1-live)*(pointed && clueStarved ? 1.4 : 3)});
    }else if(action.type==='DISCARD_CARD'){
      candidates.push({action,now:o.clues===o.clueMax?-.3:.12,future:.38*obsolete,
        risk:1.6*loss+.85*live+.12*connector});
    }
  }
  return candidates;
}
