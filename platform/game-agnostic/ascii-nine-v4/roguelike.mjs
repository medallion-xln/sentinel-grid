import {DIRECTIONS, key, manhattan} from '../ascii-suite/v3/common.mjs';

const cell=p=>key(p.x,p.y);
const neighbors=p=>Object.entries(DIRECTIONS).map(([dir,[dx,dy]])=>({x:p.x+dx,y:p.y+dy,dir}));

function remember(o,m){
  if(m.level!==o.level){
    m.scanning=false;
    Object.assign(m,{level:o.level,tiles:new Map(),hazards:new Map(),traps:new Map(),
      visits:new Map(),inspected:new Set(),objects:new Map(),exit:null,origin:o.actor});
  }
  for(const tile of o.tiles) m.tiles.set(cell(tile),tile);
  for(const h of o.cyclicHazards) m.hazards.set(cell(h),h);
  for(const t of o.traps) m.traps.set(cell(t),t);
  for(const [id,item] of m.objects)
    if(o.tiles.some(t=>cell(t)===cell(item))&&!o.objects.some(obj=>obj.id===id)) m.objects.delete(id);
  for(const item of o.objects) m.objects.set(item.id,item);
  if(o.exit) m.exit=o.exit;
  // An inspection covers the current radius even when tiles beyond a wall
  // remain unseen. Only mark actually observed cells as inspected.
  if(m.scanning) for(const tile of o.tiles) m.inspected.add(cell(tile));
  m.scanning=false;
  const k=cell(o.actor);
  m.visits.set(k,(m.visits.get(k)??0)+1);
}

function danger(o,m,q,steps){
  let risk=0;
  const h=m.hazards.get(cell(q));
  if(h && (o.tick+steps)%h.period<h.activeFor) risk+=12;
  for(const e of o.enemies){
    const d=manhattan(e,q);
    if(d<=1) risk+=e.damage;
    else if(e.type==='SENTRY'&&d<=5) risk+=e.damage/3;
    else if((e.type==='HUNTER'||e.type==='PATROLLER')&&d===2) risk+=e.damage*.35;
  }
  return risk;
}

// Expand known passable cells, scoring reachable observation frontiers until
// a visible objective can replace the exploration heuristic.
function routes(o,m,target){
  const start={...o.actor,cost:0,steps:0};
  const queue=[start],best=new Map([[cell(start),start]]),goals=[];
  for(let i=0;i<queue.length;i++){
    const current=queue[i];
    if(best.get(cell(current))!==current) continue;
    const edges=neighbors(current);
    if(current.first && (target?cell(current)===cell(target):
        edges.some(q=>!m.tiles.has(cell(q)) && q.x>0 && q.y>0 && q.x<o.width-1 && q.y<o.height-1)))
      goals.push(current);
    for(const q of edges){
      const k=cell(q),tile=m.tiles.get(k);
      if(!tile || tile.glyph==='#' || (tile.glyph==='D'&&!o.inventory.key)) continue;
      const trap=m.traps.get(k);
      const extra=Number(tile.glyph==='D')+Number(!!trap && !trap.disabled);
      const steps=current.steps+1+extra;
      const cost=current.cost+1+extra+.6*(m.visits.get(k)??0)+danger(o,m,q,steps)*.85;
      if((best.get(k)?.cost??Infinity)<=cost) continue;
      const next={...q,first:current.first??q,steps,cost};
      best.set(k,next);
      queue.push(next);
    }
  }
  if(target && !goals.length) return routes(o,m,null);
  const rank=q=>q.cost-(target?0:1.35*manhattan(m.origin,q));
  return goals.filter(q=>best.get(cell(q))===q).sort((a,b)=>rank(a)-rank(b))
    .map(q=>({first:q.first,score:rank(q),destination:cell(q)}));
}

export function explore(p,m){
  const o=p.observation,u=o.actor,inv=o.inventory;
  remember(o,m);
  const find=(type,pred=()=>true)=>p.actions.find(a=>a.type===type && pred(a.parameters));
  const one=action=>[{action,now:1,future:0,risk:0}];
  if(find('DESCEND')) return one(find('DESCEND'));
  const pickup=find('PICKUP',q=>{
    const item=m.objects.get(q.id);
    return item && (item.type==='ARTIFACT'||item.type==='KEY'||(item.type==='POTION' && inv.potions<4));
  });
  if(pickup) return one(pickup);
  if(u.health<=60 && inv.potions) return one(find('USE_ITEM'));
  if(u.health<=45 && !inv.potions && inv.rations) return one(find('REST'));
  const items=[...m.objects.values()];
  const artifact=o.finalObjective==='COLLECT_ARTIFACT_THEN_EXIT' && !o.finalArtifact;
  const goal=(!inv.key && items.find(x=>x.type==='KEY')) ||
    (artifact?items.find(x=>x.type==='ARTIFACT'):m.exit);
  let paths=routes(o,m,goal);
  // Budget the round trip to a visible potion against the healing it buys.
  // Re-evaluate each turn as threats and door states change.
  const potion=items.find(x=>x.type==='POTION');
  if(potion && inv.potions===0 && manhattan(u,potion)<=8 && (u.health<85 || o.level<o.levelsTotal)){
    const detour=routes(o,m,potion);
    if(detour[0]?.destination===cell(potion) && detour[0].score<19) paths=detour;
  }
  if(!paths.length) return [];
  const {first}=paths[0],k=cell(first);
  const uncertainty=!m.inspected.has(k) && danger(o,m,u,1)===0;
  if(uncertainty){
    m.scanning=true;
    return one(find('INSPECT'));
  }
  const candidates=[];
  for(const path of paths){
    const q=path.first,trap=m.traps.get(cell(q));
    let action=find('MOVE_'+q.dir);
    if(m.tiles.get(cell(q)).glyph==='D') action=find('OPEN_DOOR',d=>cell(d)===cell(q));
    else if(trap && !trap.disabled) action=find('DISARM',d=>d.id===trap.id)??find('DEFEND');
    if(!action || candidates.some(x=>x.action===action)) continue;
    const risk=danger(o,m,action.type.startsWith('MOVE_')?q:u,1);
    candidates.push({action,now:1,future:paths[0].score-path.score,risk:.15*risk});
    if(candidates.length===3) break;
  }
  return candidates;
}
