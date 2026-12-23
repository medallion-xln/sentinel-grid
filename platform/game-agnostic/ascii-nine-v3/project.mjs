// Public-only experimental binding. An offer repairs a measured shortfall.
// These local priorities are adapter assumptions, not native rewards or training.
import { foldY } from '../ascii-suite/worlds/pong.mjs';
import { CAR } from '../ascii-suite/worlds/racing.mjs';
import { MOVES } from '../ascii-suite/worlds/fighter.mjs';

function entity(entityId,objectiveValue,available=false,restorationCost=0) {
  return {entityId,objectiveValue,objectiveRelevant:objectiveValue>0,demand:1000000,
    baseCapacity:1000000,availability:available?1000000:0,risk:0,protectionNeed:0,restorationCost};
}
const action=(id,kind,targetEntityId)=>({actionId:id,kind,targetEntityId,reinforceAmount:0});

// A one-step review compares only real offered alternatives. Normalize against
// the least valuable option. All IDs map back to the exact offers.
function compare(entries,base) {
  if(entries.length<2 || !entries.some(([a])=>a.id===base.id)) return null;
  const floor=Math.min(...entries.map(([,v])=>v));
  if(!Number.isFinite(floor)) throw Error('Nonfinite public priority');
  const entities=[],menu=[],payoff={};
  const offers=entries.map(([a,v])=>{
    const key='e'+a.id, gain=Math.round((v-floor)*100000);
    entities.push(entity(key,gain));
    menu.push(action(a.id,'RESTORE',key));
    payoff[a.id]=gain;
    return a;
  });
  return {world:{entities,relations:[]},menu,payoff,offers};
}

function factory(p,base) {
  const o=p.observation, need={SOURCE:1,FURNACE:2,CUTTER:2,ASSEMBLER:3};
  if(!['REPAIR','SET_PRODUCTION','ALLOCATE_POWER'].includes(base.type)) return null;
  const tasks=[], goals=[];
  // The public order DAG identifies required stations. A line earns projected
  // readiness only after every missing production prerequisite is supplied.
  for(const order of o.orders.filter(q=>q.delivered<q.required).sort((a,b)=>a.deadline-b.deadline)) {
    const ids=new Set([order.delivery]);
    for(const id of ids) for(const link of o.relations) if(link.to===id) ids.add(link.from);
    const required=[];
    for(const n of o.nodes.filter(n=>ids.has(n.id))) {
      const add=(type,valid)=>required.push(p.actions.find(a=>a.type===type&&a.parameters.id===n.id&&valid(a.parameters)));
      if(n.broken&&!o.pending.some(q=>q.type==='REPAIR'&&q.id===n.id)) add('REPAIR',()=>true);
      if(!need[n.type]) continue;
      if(!n.enabled) add('SET_PRODUCTION',q=>q.enabled);
      if(n.power<need[n.type]) add('ALLOCATE_POWER',q=>q.amount===need[n.type]);
    }
    if(!required.length || required.length>3 || required.some(a=>!a)) continue;
    if(required.reduce((n,a)=>n+(a.cost.credits??0),0)>o.credits) continue;
    goals.push({id:order.id,required,value:Math.min(1000000,(order.required-order.delivered)*50000)});
    for(const a of required) if(!tasks.includes(a)) tasks.push(a);
  }
  if(!tasks.some(a=>a.id===base.id)) return null;
  // Keep whole orders only. A dropped prerequisite cannot look like a free repair.
  const selected=goals.filter(g=>g.required.some(a=>a.id===base.id));
  const offers=[...new Set(selected.flatMap(g=>g.required))];
  for(const a of tasks) if(offers.length<5&&!offers.includes(a)) offers.push(a);
  const complete=goals.filter(g=>g.required.every(a=>offers.includes(a)));
  const retained=offers.filter(a=>complete.some(g=>g.required.includes(a)));
  const wait=p.actions.find(a=>a.type==='WAIT');
  if(!wait || !retained.length || retained.length>5) return null;
  const entities=[],relations=[],menu=[],payoff={};
  for(const a of retained) {
    const cost=1000+(a.cost.credits??0)*1000;
    entities.push(entity('t'+a.id,0,false,cost));
    menu.push(action(a.id,'RESTORE','t'+a.id));
    payoff[a.id]=-cost;
  }
  for(const g of complete) {
    entities.push(entity('line'+g.id,g.value,true));
    for(const a of g.required) {
      relations.push({relationId:'r'+relations.length,kind:'depends',from:'t'+a.id,to:'line'+g.id,weight:0,replaces:null});
      if(g.required.length===1) payoff[a.id]+=g.value;
    }
  }
  menu.push(action('hold','HOLD',null)); payoff.hold=0;
  return {world:{entities,relations},menu,payoff,offers:[...retained,wait]};
}

function clue(o,a) {
  const q=a.parameters,h=o.hands[q.target],rank=q.rank!=null;
  let playable=0,information=0;
  h.cards.forEach((card,i)=>{
    const k=h.knowledge[i];
    const matches=rank?card.rank===q.rank:card.category===q.category;
    const options=rank?k.ranks:k.categories;
    const value=rank?q.rank:q.category;
    const left=options.filter(x=>(x===value)===matches);
    information+=options.length-left.length;
    const safe=(rs,cs)=>rs.length>0&&cs.length>0&&rs.every(r=>cs.every(c=>r===o.progress[c]+1));
    if(!safe(k.ranks,k.categories)&&safe(rank?left:k.ranks,rank?k.categories:left)) playable++;
  });
  return playable*4+information/10;
}

export function project(p,base,last) {
  const o=p.observation;
  if(!o || !base) return null;
  // Fighter's normal public view has a built-in reaction delay. The legal
  // menu is current. Never reconstruct a hidden frame to compensate.
  const normalFighter=o.game==='fighter' && p.sensor.kind==='NORMAL' &&
    Number.isInteger(p.sensor.age) && p.sensor.age>=0 && p.sensor.age<=3;
  if(p.sensor.age!==0 && !normalFighter) return null;
  const subset=(types,score)=>compare(p.actions.filter(a=>types.includes(a.type)).map(a=>[a,score(a)]),base);
  switch(o.game) {
    case 'factory': return factory(p,base);
    case 'cards': {
      if(!base.type.startsWith('GIVE_')) return null;
      return compare(p.actions.filter(a=>a.type.startsWith('GIVE_')).map(a=>[a,clue(o,a)]),base);
    }
    case 'rescue': {
      const entries=[];
      for(const a of p.actions) {
        if(a.type==='EXTRACT') entries.push([a,4]);
        if(a.type==='WAIT') entries.push([a,0]);
        const c=o.civilians.find(c=>c.id===a.parameters.id);
        if(!c) continue;
        const urgency=1/(1+Math.max(0,c.deadline-o.tick));
        if(a.type==='STABILIZE_CIVILIAN'&&o.supplies>=a.cost.supplies) entries.push([a,2+urgency]);
        if(a.type==='RESCUE_CIVILIAN'&&(!c.injured||c.stabilized)) entries.push([a,2+urgency]);
      }
      return compare(entries,base);
    }
    case 'roguelike': {
      if(!['REST','USE_ITEM'].includes(base.type)) return null;
      const missing=100-o.actor.health;
      return subset(['REST','USE_ITEM','WAIT'],a=>a.type==='REST'?
        Math.min(12,missing)+Math.min(3,6-o.actor.stamina)*2:a.type==='USE_ITEM'?Math.min(40,missing):0);
    }
    case 'platformer': {
      if(p.actions.some(a=>['TAKE_KEY','ACTIVATE_SWITCH'].includes(a.type)))
        return subset(['TAKE_KEY','ACTIVATE_SWITCH','WAIT'],a=>a.type==='WAIT'?0:1);
      if(!o.body.grounded || !o.terrain.gaps.some(([x])=>x>o.body.x&&x-o.body.x<=2)) return null;
      return subset(['MOVE_RIGHT','JUMP_RIGHT'],a=>a.type==='JUMP_RIGHT'?1:0);
    }
    case 'fighter': {
      const move=o.opponent.move, rule=MOVES[move?.name];
      if(!rule || !['STARTUP','ACTIVE'].includes(move.phase) || o.distance>rule.reach+2) return null;
      const expires=move.remaining+(move.phase==='STARTUP'?rule.active:0);
      if(expires<=p.sensor.age || !p.actions.some(a=>a.type.startsWith('BLOCK_'))) return null;
      return subset(['BLOCK_LOW','BLOCK_HIGH','WAIT','WALK_FORWARD'],a=>Number(rule.guard.includes(a.type.slice(6))));
    }
    case 'racing': {
      const turn=o.preview.find(x=>Math.abs(x.kappa)>=.04 && x.ahead<=Math.max(1,5*o.me.v));
      if(!turn || o.tick%4) return null;
      const target=Math.sqrt(o.road.dryGrip*(turn.wet ? .8 : 1)/Math.abs(turn.kappa));
      return subset(['ACCELERATE','BRAKE','HOLD'],a=>{
        const speed=Math.max(0,o.me.v+(a.type==='BRAKE'?-CAR.brake:a.type==='ACCELERATE'?CAR.accel:0));
        return -Math.abs(speed-target);
      });
    }
    case 'pong': {
      if(!last || o.tick!==last.tick+1) return null;
      let soon=Infinity,y;
      for(const b of o.balls) {
        const prev=last.balls.find(x=>x.id===b.id);
        if(!prev || prev.tick>=b.tick || b.x>=prev.x) continue;
        const dt=b.tick-prev.tick,t=(b.x-o.field.playerX)*dt/(prev.x-b.x)-(o.tick-b.tick);
        if(t>0&&t<=3&&t<soon) { soon=t; y=foldY(b.y+(b.y-prev.y)*(t+o.tick-b.tick)/dt); }
      }
      if(y===undefined) return null;
      const velocity=o.playerY-last.playerY;
      return subset(['UP','DOWN','HOLD'],a=>{
        const v=a.type==='HOLD'?velocity*.6:velocity+(a.type==='UP'?-.35:.35);
        return -Math.abs(y-Math.max(4,Math.min(27,o.playerY+Math.max(-1.5,Math.min(1.5,v))*soon)));
      });
    }
    default: return null;
  }
}
