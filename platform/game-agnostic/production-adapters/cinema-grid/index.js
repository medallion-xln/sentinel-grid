import tables from './policy.json' with {type:'json'}
import {start,advance,observe,actions,policy,results} from './world.js'
import {isDeepStrictEqual} from 'node:util'
const gameId='cinema-grid',schemaId=gameId+'/learner',actor='celeste'
const check=id=>{if(id!==actor)throw Error('Unknown observer')}
const terminal=s=>s.tick===21
function legal(s,id){
 check(id)
 if(terminal(s))return []
 return actions[s.tick%3].map((text,i)=>({actionId:'campus/'+s.tick%3+'-'+i,actorId:id,target:null,parameters:{tick:s.tick,i},metadata:{text}}))
}
function scores(s){
 const phase=s.tick%3,k=observe(s).context
 const q=tables[phase][k]
 return q??[0,1,2].map(i=>Number(i===policy(tables,phase,k)))
}
function step(s,a,{observerId}){
 const chosen=legal(s,observerId).find(x=>isDeepStrictEqual(x,a))
 if(!chosen)throw Error('Invalid decision or stale tick')
 const i=chosen.parameters.i
 // Prime may branch from a simulator state. Never let search see the correct
 // diagnosis through the immediate reward or by querying a terminal outcome.
 const q=scores(s),value=Math.tanh(q[i]-Math.max(...q))
 const next=structuredClone(s)
 const {events}=advance(next,(role,k,id)=>id===0?i:policy(tables,role,k),true)
 return {state:next,terminal:terminal(next),reward:value,events:[{type:'campus-period',...events[0]}],info:{tick:s.tick}}
}
export function createAdapter({scenario='standard'}={}){
 return Object.freeze({
 manifest:()=>({contractVersion:1,gameId,adapterId:'campus-lab',adapterVersion:'1.0.0',deterministic:true,
 observationSchemas:[{schemaId,schemaVersion:1,variableSize:false}],
 capabilities:{imperfectInformation:true,stochasticTransitions:false,simultaneousActions:false,variableObservationSize:false},
 authority:{tier:'R0',executionInterface:false},metadata:{snapshotIngestion:true,agents:'21 students, ten rotating instructors',observer:'Celeste only'}}),
 initialState(seed=1n){return start(Number(BigInt.asUintN(31,BigInt(seed))),scenario)},
 cloneState:s=>structuredClone(s),legalActions:legal,isTerminal:terminal,step,
 observe(s,id){
  check(id)
  const v=observe(s),features=[s.tick,v.skill,v.energy,v.trust??0,+!!v.booked,v.capacity??0,+!!v.deadline,+!!v.lead,
   ...[0,1,2].map(i=>v.team?.[i].skill??0),...[v.baseline,v.measurements].flatMap(a=>[a?.length??0,a?.reduce((x,y)=>x+y,0)??0])]
  return {contractVersion:1,gameId,schemaId,schemaVersion:1,observerId:id,sequence:s.tick,features,featureShape:[features.length],metadata:structuredClone(v)}
 },
 actionPriors(s,id){
  check(id);if(terminal(s))return {}
  const q=scores(s)
  return Object.fromEntries(legal(s,id).map((a,i)=>[a.actionId,Math.exp(3*(q[i]-Math.max(...q)))]))
 },
 outcome(s,id){
  check(id)
  const {learning,coverage,help}=results(s)
  return {terminal:terminal(s),scalar:.5*coverage+.5*learning/5,vector:{learning,coverage,help},metadata:{objective:'Improve competence and obtain paired measurements'}}
 },
 importSnapshot(payload,c){
  if(c.mode!=='detached-snapshot-ingestion'||c.formatId!=='cinema-grid/history'||c.formatVersion!==1)throw Error('Snapshot contract mismatch')
  if(!payload||Object.keys(payload).sort().join(',')!=='history,seed'||!Number.isInteger(payload.seed)||payload.seed<0||payload.seed>2147483647||!Array.isArray(payload.history)||payload.history.length>21)throw Error('Bad history')
  let state=start(payload.seed,scenario)
  for(const i of payload.history){
   if(!Number.isInteger(i)||i<0||i>2)throw Error('Bad action')
   state=step(state,legal(state,actor)[i],{observerId:actor}).state
  }
  return state
 }
 })
}
