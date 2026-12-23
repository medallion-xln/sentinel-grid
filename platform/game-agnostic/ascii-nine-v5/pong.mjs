import {foldY} from '../ascii-suite/worlds/pong.mjs';

const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const velocity=(v,a)=>a==='HOLD'?v*.6:clamp(v+(a==='UP'?-.35:.35),-1.5,1.5);

// Fit in sample time rather than treating the latest delayed position as current.
function line(samples,field){
  const end=samples.at(-1).tick;
  let sx=0,sy=0,sxx=0,sxy=0;
  for(const b of samples){
    const x=b.tick-end;
    sx+=x; sy+=b[field]; sxx+=x*x; sxy+=x*b[field];
  }
  const n=samples.length;
  const rate=(n*sxy-sx*sy)/(n*sxx-sx*sx);
  return {rate,atEnd:(sy-rate*sx)/n};
}

export function threats(o,m){
  m.tracks??=new Map();
  m.bounces??=new Map();
  for(const event of o.events){
    const [kind,id]=event.split(' ');
    if(kind==='WALL_BOUNCE') m.bounces.set(id,o.tick);
    if(kind==='PLAYER_RETURN'||kind==='OPPONENT_RETURN'){
      m.tracks.set(id,{start:o.tick,samples:[],returning:kind==='OPPONENT_RETURN'});
      m.bounces.delete(id);
    }
  }
  for(const b of o.balls){
    let track=m.tracks.get(b.id);
    if(!track) m.tracks.set(b.id,track={start:0,samples:[]});
    const prev=track.samples.at(-1);
    if(b.tick<track.start || (prev && b.tick<=prev.tick)) continue;
    if(prev && Math.abs(prev.x-b.x)>3*(b.tick-prev.tick)){
      track.samples=[];
      track.returning=false;
      m.bounces.delete(b.id);
    }
    // Reflect the saved trajectory across each publicly reported wall so
    // the fitted vertical velocity does not average both sides of a bounce.
    const bounce=m.bounces.get(b.id);
    if(bounce<=b.tick){
      const wall=b.y<16?o.field.top:o.field.bottom;
      for(const point of track.samples) point.y=2*wall-point.y;
      m.bounces.delete(b.id);
    }
    track.samples.push({...b});
    if(track.samples.length>22) track.samples.shift();
  }
  const out=[];
  for(const [id,{samples,start,returning}] of m.tracks){
    if(samples.length<4 || o.tick-samples.at(-1).tick>5) continue;
    const x=line(samples,'x');
    if(returning && samples.length>8){
      const elapsed=samples.at(-1).tick-start;
      // Public contact resets the horizontal position. Estimate speed on
      // the hundredth-unit grid of the game's collision model.
      x.rate=Math.round(100*(x.atEnd-91.99)/elapsed)/100;
      x.atEnd=91.99+x.rate*elapsed;
    }
    if(x.rate>-.55) continue;
    const age=o.tick-samples.at(-1).tick;
    const t=(o.field.playerX-x.atEnd)/x.rate;
    const ticks=Math.ceil(t)-age;
    if(ticks<=0) continue;
    const near=line(samples.slice(-9),'y');
    const far=line(samples,'y');
    const accel=clamp((near.rate-far.rate)*2/Math.max(1,samples.length-9),-.025,.025);
    const dt=ticks+age;
    let y=foldY(near.atEnd+near.rate*dt+accel*dt*(dt+8)*.42);
    if(returning && samples.length>8){
      // Opponent returns have proportional initial speed and decaying spin.
      // Fit both unknown contact height and slope on the unfolded path.
      const flight=t=>3*t-.97*(1-.97**t)/.03;
      const fit=line(samples.map(b=>({tick:flight(b.tick-start),y:b.y})),'y');
      y=foldY(fit.atEnd+fit.rate*(flight(o.tick+ticks-start)-flight(samples.at(-1).tick-start)));
    }
    out.push({id,ticks,y,vx:-x.rate,returning});
  }
  return out.sort((a,b)=>a.ticks-b.ticks);
}

function drive(actions,y,v,target){
  const error=target-y-2*v;
  const type=Math.abs(error)<.5?'HOLD':error<0?'UP':'DOWN';
  return [{action:actions.find(a=>a.type===type),now:0,future:0,risk:0}];
}

export function pong(p,m){
  const o=p.observation,y=o.playerY,v=m.velocity??0;
  m.rally??=0;
  if(o.events.some(e=>e.startsWith('POINT_'))) m.rally=0;
  if(o.events.some(e=>e.startsWith('PLAYER_RETURN'))) m.rally++;
  const [ball,second]=threats(o,m);
  if(!ball) return drive(p.actions,y,v,16);
  const gap=second?second.ticks-ball.ticks:Infinity;
  const sign=gap<12?Math.sign(ball.y-second.y):ball.y<16?-1:1;
  const offset=gap<12?1.2:2.85;
  const target=clamp(ball.y-sign*offset,4,27);
  // Leave space for a running return when the next threat is distant.
  const windup=gap>=12?clamp(target-sign*2,4,27):target;
  if(ball.ticks>6) return drive(p.actions,y,v,windup);
  const travel=Math.ceil((o.field.enemyX-o.field.playerX)/Math.min(2.2,ball.vx+.03));
  function placement(pos,speed){
    // Model the outgoing spin over several plausible heights of contact.
    // Prefer a fast arrival well after the last bounce.
    let score=0;
    for(const error of ball.returning?[-.10,0,.10]:[-.32,0,.32]){
      const height=ball.y+error;
      const ratio=(height-pos)/(o.paddleHalf+.5);
      let vertical=ratio*2+speed*.25,spin=clamp(speed*.03+ratio*.02,-.06,.06),z=height;
      for(let t=0;t<travel;t++){
        vertical=clamp(vertical+spin,-2.8,2.8);
        spin*=.97;
        z+=vertical;
      }
      const depth=vertical>0?((z-1)%29+29)%29:((30-z)%29+29)%29;
      // Vary placement on long exchanges when the first target keeps
      // coming back. Keep the same interception and multi-ball margins.
      const aim=o.bandName==='ADAPTIVE_OPPONENT' && m.rally>=8?16:21;
      score+=Math.abs(vertical)-.085*Math.abs(aim-depth);
    }
    return score/3;
  }
  // Enumerate short acceleration sequences. Prefer a fast angled return
  // while keeping a margin for sensor error and the next incoming ball.
  function evaluate(pos,speed,left){
    if(left){
      let best=-Infinity;
      for(const a of p.actions){
        const next=velocity(speed,a.type);
        best=Math.max(best,evaluate(clamp(pos+next,4,27),next,left-1));
      }
      return best;
    }
    const delta=ball.y-pos;
    const miss=Math.max(0,Math.abs(delta)-(ball.returning?3.17:2.7));
    const stranded=second?Math.max(0,Math.abs(second.y-pos-speed*2)-gap*1.25):0;
    return placement(pos,speed)-.01*Math.abs(pos-target)-15*miss-2*stranded;
  }
  const choices=p.actions.map(action=>{
    const next=velocity(v,action.type),pos=clamp(y+next,4,27);
    const now=-.01*Math.abs(target-pos);
    const future=evaluate(pos,next,ball.ticks-1);
    return {action,now,future,risk:0};
  });
  const best=Math.max(...choices.map(c=>c.now+c.future));
  return choices.filter(c=>c.now+c.future>=best-.18);
}

export function commitPaddle(memory,action){
  memory.velocity=velocity(memory.velocity??0,action.type);
}
