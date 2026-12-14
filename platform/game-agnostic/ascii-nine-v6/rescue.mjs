import {DIRECTIONS,key,manhattan} from '../ascii-suite/v3/common.mjs';

const cell=p=>key(p.x,p.y);
const walk=Object.entries(DIRECTIONS);
const option=(action,now=1,future=0,risk=0)=>({action,now,future,risk});

function remember(o,m){
  m.tiles??=new Map();
  m.people??=new Map();
  m.visits??=new Map();
  m.hazards??=new Map();
  for(const t of o.tiles) m.tiles.set(cell(t),{...t,tick:o.tick});
  for(const h of o.hazards) m.hazards.set(cell(h),h);
  for(const c of o.civilians) m.people.set(c.id,c);
  for(const [id,c] of m.people){
    if(o.actor.carrying===id || o.tick>c.deadline ||
      (m.tiles.get(cell(c))?.tick===o.tick && !o.civilians.some(x=>x.id===id))) m.people.delete(id);
  }
  if(o.credential) m.credential=o.credential;
  const k=cell(o.actor);
  m.visits.set(k,(m.visits.get(k)??0)+1);
}

// Search the observed map. A door takes one extra turn. Routes to the edge
// of unexplored space end on a reachable cell, never on an assumed corridor.
export function routes(o,m){
  const start={...o.actor,cost:0},queue=[start],best=new Map([[cell(start),start]]);
  for(let i=0;i<queue.length;i++){
    const q=queue[i];
    if(best.get(cell(q))!==q) continue;
    for(const [dir,[dx,dy]] of walk){
      const x=q.x+dx,y=q.y+dy,k=key(x,y),tile=m.tiles.get(k);
      if(x<=0||x>=o.width-1||y<=0||y>=o.height-1) continue;
      // A distant extraction site may be reachable through unexplored tiles.
      // Charge uncertainty and replan after each step as the path is revealed.
      if(!tile && !(o.actor.carrying && q.first)) continue;
      if(tile?.glyph==='#' || (tile?.glyph==='D' && !o.haveKey)) continue;
      const hazard=m.hazards.get(k);
      const cost=q.cost+(tile?1:1.4)+Number(tile?.glyph==='D')+(hazard&&!hazard.disabled?2:0);
      if((best.get(k)?.cost??Infinity)<=cost) continue;
      const next={x,y,cost,first:q.first??{x,y,dir}};
      best.set(k,next);
      queue.push(next);
    }
  }
  return [...best.values()].filter(q=>q.first);
}

function coverage(o,m,q,radius){
  let count=0;
  for(let dx=-radius;dx<=radius;dx++){
    for(let dy=Math.abs(dx)-radius;dy<=radius-Math.abs(dx);dy++){
      const x=q.x+dx,y=q.y+dy;
      if(x>0 && y>0 && x<o.width-1 && y<o.height-1 && !m.tiles.has(key(x,y))) count++;
    }
  }
  return count;
}

export function rescue(p,m){
  const o=p.observation,u=o.actor;
  remember(o,m);
  const find=(type,accept=()=>true)=>p.actions.find(a=>a.type===type && accept(a.parameters));
  const extract=find('EXTRACT');
  if(extract) return [option(extract)];
  if(!u.carrying){
    const urgent=[...o.civilians].filter(c=>manhattan(u,c)<=1).sort((a,b)=>a.deadline-b.deadline);
    const ready=[];
    for(const c of urgent){
      const stabilize=c.injured&&!c.stabilized;
      const a=find(stabilize?'STABILIZE_CIVILIAN':'RESCUE_CIVILIAN',q=>q.id===c.id);
      if(a && (a.cost.supplies??0)<=o.supplies) ready.push(option(a,2,-.02*(c.deadline-o.tick)));
    }
    if(ready.length) return ready;
  }
  const reserve=o.required-o.extracted-Number(!!u.carrying);
  const exposed=o.enemies.some(e=>e.containedUntil<o.tick && manhattan(e,u)<=3);
  if(exposed && o.supplies>reserve && find('SECURE_AREA')) return [option(find('SECURE_AREA'))];
  const paths=routes(o,m);
  const goals=u.carrying?o.extractions:!o.haveKey && m.credential?[m.credential]:[...m.people.values()];
  const matches=[];
  for(const g of goals){
    const radius=g===m.credential?0:1;
    for(const q of paths){
      if(manhattan(q,g)>radius) continue;
      const slack=(g.deadline??Infinity)-o.tick-q.cost;
      const urgency=g.deadline===undefined?0:Math.max(0,50-slack);
      matches.push({q,score:urgency-q.cost});
    }
  }
  if(!matches.length){
    if(!u.carrying && o.haveKey && o.supplies>reserve && o.tick-(m.lastScan??-20)>7 &&
        coverage(o,m,u,7)>=46 && find('SCOUT')){
      m.lastScan=o.tick;
      return [option(find('SCOUT'))];
    }
    for(const q of paths){
      if(!coverage(o,m,q,1)) continue;
      const gain=coverage(o,m,q,3);
      const distance=goals.length?Math.min(...goals.map(g=>manhattan(q,g))):0;
      const score=.42*gain-q.cost-distance-3*(m.visits.get(cell(q))??0);
      matches.push({q,score});
    }
  }
  const candidates=[];
  for(const {q,score} of matches.sort((a,b)=>b.score-a.score)){
    const step=q.first;
    const a=m.tiles.get(cell(step)).glyph==='D'?find('USE_KEY',d=>cell(d)===cell(step)):find('MOVE_'+step.dir);
    if(!a || candidates.some(x=>x.action===a)) continue;
    const risk=Number(o.enemies.some(e=>e.containedUntil<o.tick && manhattan(e,step)<=1));
    candidates.push(option(a,1,score-matches[0].score,risk));
    if(candidates.length===3) break;
  }
  return candidates;
}
