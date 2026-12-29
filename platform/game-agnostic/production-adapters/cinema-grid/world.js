import campus from './campus.js'
export const roles=['plan','lab','infer','teach']
export const actions=[
 ['Attend seminar','Reserve bench','Recover'],
 ['Measure baseline','Test prototype','Mentor peer'],
 ['Report loss','Defer judgement','Report gain'],
 ['Worked example','Advanced exercise','Peer workshop']
]
export const metrics=['correct','supported','coverage','learning','help','teaching','exhausted','conflicts','trust']
const cap=x=>Math.min(5,Math.max(0,x))
const due=d=>d===1||d===3||d===6
// Counter-based draws keep exogenous shocks paired even when actions differ.
function draw(seed,a,b,c){
 let x=seed^Math.imul(a+11,0x9e3779b1)^Math.imul(b+7,0x85ebca6b)^Math.imul(c+13,0xc2b2ae35)
 x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b)
 return ((x^(x>>>16))>>>0)/4294967296
}
export function start(seed,scenario='standard'){
 return {seed,scenario,tick:0,teams:Array.from({length:7},(_,g)=>({
  group:g,people:Array.from({length:3},(_,j)=>({id:g*3+j,skill:Math.floor(draw(seed,g,j,41)*4),energy:2+Math.floor(draw(seed,g,j,42)*4),booked:false,trust:1})),
  zero:[],test:[],score:Object.fromEntries(metrics.map(k=>[k,0])),contacts:Array(10).fill(0)
 }))}
}
const average=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0
export function situation(s,g){
 const day=Math.floor(s.tick/3),block=day<2?0:day<4?1:2,hard=s.scenario==='disruption'
 const lead=(day+g.group)%3,teacher=(campus.sessions[day*3].teacher+g.group)%10
 const capacity=draw(s.seed,g.group,day,21)<(hard?.62:.25)?1:2
 const ready=!!(g.zero.length&&g.test.length),delta=ready?average(g.test)-average(g.zero):0
 return {day,block,lead,teacher,capacity,ready,delta,deadline:due(day)}
}
function target(g,i){
 const a=(i+1)%3,b=(i+2)%3
 return g.people[a].skill<=g.people[b].skill?a:b
}
// Keys contain only contemporaneous observations, never the seed or hidden effect.
export function key(g,c,phase,i){
 const p=g.people[i],peer=g.people[target(g,i)]
 if(phase===3)return [g.people.filter(x=>x.skill<2).length,g.people.filter(x=>x.skill>=4).length,g.people.some(x=>x.energy===0)?1:0].join('')
 if(phase===0)return [Math.min(2,p.energy),Math.min(2,p.skill),c.capacity,+(c.lead===i),+c.deadline].join('')
 if(phase===1)return [+(p.energy>0),+p.booked,(i-c.lead+3)%3,+(p.skill>peer.skill&&peer.skill<4),Math.sign(g.test.length-g.zero.length)+1,c.capacity].join('')
 return [Number(c.ready),c.delta<-.45?0:c.delta>.45?2:1,+c.deadline].join('')
}
export function observe(s,i=0){
 const g=s.teams[Math.floor(i/3)],p=g.people[i%3],phase=s.tick%3
 if(s.tick===21)return {complete:true,student:campus.students[i],skill:p.skill,energy:p.energy}
 const c=situation(s,g)
 return {student:campus.students[i],session:campus.sessions[s.tick],instructor:campus.faculty[c.teacher],role:roles[phase],skill:p.skill,energy:p.energy,trust:p.trust,booked:p.booked,capacity:c.capacity,deadline:c.deadline,lead:g.people[c.lead].id===i,team:g.people.map(v=>({name:campus.students[v.id],skill:v.skill})),baseline:[...g.zero],measurements:[...g.test],context:key(g,c,phase,i%3)}
}
export function simple(phase,k){
 const [a,b,c,d,e,f]=k.split('').map(Number)
 if(phase===0)return a<2?2:b<2?0:d?1:0
 if(phase===1)return !a||(!b&&c>=f&&d)?2:e===1?c%2:e===0?1:0
 if(phase===2)return a?b:1
 return a>=2?0:b>=2?1:2
}
export const best=q=>q.indexOf(Math.max(...q))
export function policy(tables,phase,k){
 const q=tables[phase][k]
 return q?best(q):simple(phase,k)
}
export function advance(s,decide,log=false){
 const phase=s.tick%3,records=[],events=[]
 if(s.tick>=21)throw Error('Week complete')
 for(const g of s.teams){
  const c=situation(s,g),{day,block,lead,teacher,capacity,deadline}=c
  const rand=(j,tag)=>draw(s.seed,10*g.group+j,day,tag)
  const P=g.people,M=g.score
  const pick=(role,i,id)=>{
   const k=key(g,c,role,i),a=decide(role,k,id)
   if(!Number.isInteger(a)||a<0||a>2)throw Error('Illegal action')
   const r={role,k,id,a,reward:0}
   records.push(r);return r
  }
  const acts=P.map((p,i)=>pick(phase,i,p.id))
  const details=[]
  if(phase===0){
   const t=pick(3,0,21+teacher)
   g.contacts[teacher]++
   const levels=P.map(p=>p.skill)
   let total=0
   P.forEach((p,i)=>{
    const r=acts[i]
    p.booked=r.a===1
    if(r.a===2){r.reward=p.energy<2?.42:-.12;p.energy=cap(p.energy+3);return}
    if(!p.energy){r.reward=-.5;return}
    if(r.a===1){r.reward=-.08;return}
    const fit=t.a===0?p.skill<2:t.a===1?p.skill>=3:levels.some(v=>v>p.skill)
    const gain=Math.min(5-p.skill,Number(rand(i,9)<(fit?.94:.22)))
    p.skill+=gain;p.energy--;total+=gain
    r.reward=.51*gain-.05
   })
   t.reward=total/3;M.teaching+=total
   if(log)details.push(campus.faculty[teacher]+' · '+actions[3][t.a]+' · '+total+' skill gained')
  }else if(phase===1){
   // Reservations have priority. Ties rotate daily. Each physical slot is consumed once.
   const order=[lead,(lead+1)%3,(lead+2)%3].sort((a,b)=>Number(P[b].booked)-Number(P[a].booked))
   let slots=capacity,helps=0
   const before=P.map(p=>p.skill),targets=P.map((_,i)=>target(g,i))
   const effect=draw(s.seed,g.group,block,51)<.5?-1:1
   const offset=draw(s.seed,g.group,block,52)<.5?-2:2
   const wasReady=c.ready
   for(const i of order){
    const p=P[i],r=acts[i]
    if(!p.energy){M.exhausted++;r.reward=-.48;continue}
    if(r.a===2)continue
    if(!slots){M.conflicts++;r.reward=-.25;continue}
    slots--;p.energy--
    const error=rand(i,17)<(.34-.052*p.skill+(s.scenario==='disruption'?.13:0))?(rand(i,18)<.5?-2:2):0
    const x=offset+(r.a?effect:0)+error
    const series=r.a?g.test:g.zero
    r.reward=series.length?.12:.45
    series.push(x)
    if(log)details.push(campus.students[p.id]+' · '+(r.a?'trial ':'zero ')+x)
   }
   for(const i of order){
    const p=P[i],r=acts[i]
    if(r.a!==2||!p.energy)continue
    const j=targets[i],peer=P[j]
    if(before[i]>before[j]&&peer.skill===before[j]&&before[j]<4&&rand(i,27)<.64+.07*p.trust){
     peer.skill++;p.trust=cap(p.trust+1);peer.trust=cap(peer.trust+1);helps++;p.energy--
     r.reward=.56
     if(log)details.push(campus.students[p.id]+' coached '+campus.students[peer.id])
    }else r.reward=-.04
   }
   M.help+=helps
   if(!wasReady&&g.test.length&&g.zero.length)for(const r of acts)r.reward+=.29
  }else{
   const effect=draw(s.seed,g.group,block,51)<.5?-1:1
   let correct=0
   P.forEach((p,i)=>{
    const r=acts[i]
    const right=r.a-1===effect
    if(deadline){
     correct+=Number(right)
     M.correct+=Number(right);M.supported+=Number(right&&c.ready)
     r.reward=r.a===1?-.12:right?(c.ready?1:.12):-1
    }else r.reward=r.a===1&&!c.ready?.15:0
    p.energy=cap(p.energy+1);p.booked=false
   })
   if(deadline){
    M.coverage+=Number(c.ready)
    if(log)details.push('Result '+(effect>0?'+1':'−1')+' · '+correct+'/3 correct')
    for(const r of acts)r.reward+=.18*(correct/3)
    g.zero=[];g.test=[]
   }
  }
  if(log)events.push({team:g.group,decisions:acts.map(r=>actions[phase][r.a]),details,capacity,deadline,counts:[g.zero.length,g.test.length]})
 }
 s.tick++
 return {records,events}
}
export function results(s){
 const out=Object.fromEntries(metrics.map(k=>[k,0]))
 for(const g of s.teams){
  for(const k of metrics)out[k]+=g.score[k]
  out.learning+=g.people.reduce((a,p)=>a+p.skill-Math.floor(draw(s.seed,g.group,p.id%3,41)*4),0)
  out.trust+=g.people.reduce((a,p)=>a+p.trust,0)
 }
 const divisors=[63,63,21,21,7,49,147,147,21]
 metrics.forEach((m,i)=>out[m]/=divisors[i])
 return out
}
