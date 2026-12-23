import {CAR, carStep, beliefTrack} from '../ascii-suite/worlds/racing.mjs';

// Estimate grip from the public heading change on a slide entirely within one
// wet segment. The identity does not hold across a curvature discontinuity.
function updateGrip(memory,o){
  const last=memory.last;
  memory.last=o;
  if(!last || !o.me.sliding || !last.preview[0].wet ||
     o.preview[0].id!==last.preview[0].id || o.me.v<.4 || o.me.offTrack ||
     o.events.some(s=>s.includes('CONTACT') || s.includes('BARRIER'))) return;
  const ds=o.me.s-last.me.s;
  const estimate=Math.abs(o.me.psi-last.me.psi+ds*o.preview[0].kappa)*o.me.v/(.985**2);
  if(estimate>CAR.grip*.35 && estimate<CAR.grip)
    memory.wet=memory.wet===undefined?estimate:.8*memory.wet+.2*estimate;
}

function assess(c,track,wet){
  const seg=track.at(c.s);
  const next=track.segments.find(g=>g.kappa && g.start>c.s);
  const limit=g=>Math.sqrt((g.wet?wet:CAR.grip)/Math.abs(g.kappa));
  const distance=next?next.start-c.s:Infinity;
  const corner=seg.kappa?seg:distance<34?next:null;
  const line=corner?Math.sign(corner.kappa)*5:0;
  const speed=seg.kappa && seg.start+seg.length-c.s>7?limit(seg):3.2;
  const entry=next?Math.sqrt(limit(next)**2+2*CAR.brake*Math.max(0,distance-3)):3.2;
  const excess=Math.max(0,c.v-Math.min(speed,entry));
  const deviation=c.n+5*c.psi-line;
  const edge=Math.max(0,Math.abs(c.n+Math.max(5,c.v*5)*c.psi)-7);
  return {future:c.s+6*c.v-.033*deviation**2-2*c.psi**2,
    risk:edge**2*1.7+excess**2*9};
}

// Recede at each tick. Preserve distinct speed/heading choices instead of
// spending the whole beam on near-identical throttle sequences.
export function previewModel(o){
  // Grid slots behind the start have negative s. Translate the public track
  // and car together so the physics modulo does not wrap into the wrong turn.
  const me={...o.me,s:o.me.s<0?o.me.s+o.lapLength:o.me.s};
  const track=beliefTrack({...o,me});
  // carStep uses modulo lap length. The preview already has absolute positions.
  track.lapLength=1e9;
  return {me,track};
}

export function race(p,memory){
  const o=p.observation;
  updateGrip(memory,o);
  const {me,track}=previewModel(o);
  const wet=memory.wet??CAR.grip*.70;
  const nearby=o.cars.filter(c=>c.ds>-9 && c.ds<35);
  const straight=o.preview[0].kappa===0 && o.preview[0].remaining>55;
  if(straight && !nearby.length && Math.abs(me.n+12*me.psi)<6 &&
     Math.abs(me.psi)<.06 && Math.abs(me.delta)<.1)
    return [{action:p.actions.find(a=>a.type==='ACCELERATE'),now:1,future:0,risk:0}];
  let beam=[{car:{...me,barrierHits:0,offTicks:0},cost:0}];
  const horizon=straight?10:19;
  const finals=new Map();
  for(let t=1;t<=horizon;t++){
    const cells=new Map();
    for(const node of beam){
      const grip=track.at(node.car.s).wet?wet:CAR.grip;
      for(const action of p.actions){
        const car={...node.car};
        carStep(car,action.type,track,grip);
        let cost=node.cost+Number(car.offTrack)*18+Number(car.sliding)*.025+car.barrierHits*60;
        if(t<=12) for(const other of nearby){
          const ds=other.ds+other.v*t-(car.s-me.s);
          if(Math.abs(ds)<CAR.length && Math.abs(car.n-other.n)<CAR.width)
            cost+=(ds>0?1.6:.4)*(13-t)/12;
        }
        const {future,risk}=assess(car,track,wet);
        const score=future-risk-cost,first=node.first??action;
        const candidate={car,cost,score,first,now:node.now??car.s-me.s,risk:risk+cost};
        if(t===horizon){
          if(!finals.has(first)||score>finals.get(first).score) finals.set(first,candidate);
          continue;
        }
        const cell=[Math.round(car.delta*6),Math.round(car.v*12),Math.round(car.n*2),Math.round(car.psi*16)].join(',');
        if(!cells.has(cell)||score>cells.get(cell).score) cells.set(cell,candidate);
      }
    }
    beam=[...cells.values()].sort((a,b)=>b.score-a.score).slice(0,12);
  }
  return [...finals.values()].map(({first,score,now,risk})=>({
    action:first,now,future:score+risk-now-me.s,risk
  }));
}
