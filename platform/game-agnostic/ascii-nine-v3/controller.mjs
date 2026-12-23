import {recommend as v3} from '../nine-experts-v3/bundle/nine.mjs';
import {recommend as v2} from '../nine-experts-v2/bundle/nine.mjs';
import {createArm} from '../stage3h-ascii-competence-v1/arms.mjs';
import {project} from './project.mjs';

const gameId='ascii-public-priority', observerId='player', schemaId='public-goals';
const view=s=>({world:s.world,legalActions:s.menu});
const adapter=Object.freeze({
  manifest:()=>({gameId,adapterId:'ascii-priority',adapterVersion:'1',contractVersion:1,
    observationSchemas:[{schemaId,schemaVersion:1,variableSize:true}],deterministic:true,
    capabilities:{imperfectInformation:false,stochasticTransitions:false,simultaneousActions:false,variableObservationSize:true},
    authority:{tier:'R0',executionInterface:false}}),
  initialState:s=>structuredClone(s),
  cloneState:s=>structuredClone(s),
  observe:s=>({gameId,observerId,contractVersion:1,schemaId,schemaVersion:1,sequence:s.sequence,
    features:[s.sequence,...s.menu.map(a=>s.payoff[a.actionId])],metadata:{...view(s),binding:s.binding}}),
  legalActions:s=>s.done?[]:s.menu.map(a=>({actionId:a.actionId,actorId:observerId,target:a.targetEntityId,
    parameters:{kind:a.kind,reinforceAmount:a.reinforceAmount}})),
  step(s,a) {
    const reward=s.payoff[a.actionId]/1e6;
    if(!Number.isFinite(reward)) throw Error('Unknown offer');
    return {state:{...s,done:true,reward},reward,terminal:true,events:[],info:{}};
  },
  isTerminal:s=>s.done,
  outcome:s=>({terminal:s.done,scalar:s.reward??0,vector:{},metadata:{}}),
});

export function controller(version,game,opts,stats) {
  const native=createArm('STRONGEST_NATIVE',game,opts);
  const recommend={v2,v3,prime:v3}[version];
  if(!recommend) throw Error('Unrecognized version');
  let last,history=[];
  return {decide(p){
    const start=performance.now(),base=native.decide(p);
    const request=project(p,base.action,last);
    last=p.observation;
    if(!request){
      history=[];
      if(!last) stats.missing++;
      else if(p.sensor.age!==0) stats.stale++;
      return {...base,armLatencyMs:performance.now()-start};
    }
    if(history.length===3) history=[];
    const {offers,...fields}=request;
    const state={...fields,binding:p.binding,sequence:history.length,done:false};
    const reviewStart=performance.now();
    const {nine,prime,selectedAction,decision,portable}=recommend({adapter,state,observerId,
      simulations:24,seed:74123n+BigInt(p.binding.tick),project:view},history);
    stats.reviewMs+=performance.now()-reviewStart;
    if(prime.authority.tier!=='R0'||prime.authority.canDispatch||prime.authority.canMutateLiveWorld||
       nine.delegated||decision.delegated||!portable.forge.orderStable||portable.forge.replayExact===false||
       prime.selected.action.actionId!==selectedAction.actionId||
       prime.ranking.reduce((n,a)=>n+a.visits,0)!==24) throw Error('Review invariant failed');
    history.push(nine.memory);
    stats.reviews++;
    stats.oracle+=Number(!!nine.oracle.signals.sufficientHistory);
    stats.screened+=Number(!!nine.screening);
    stats.plans+=Number(!!nine.plan);
    stats.v3Plans+=Number(nine.screening?.reason==='CERTIFIED');
    const choice=version==='prime'?selectedAction.actionId:nine.proposedActionId;
    const index=request.menu.findIndex(a=>a.actionId===choice);
    const proposed=offers[index];
    if(!proposed||!p.actions.includes(proposed)) throw Error('Proposal outside packet');
    // A WAIT on an unfinished production line is abstention. Keep the
    // incumbent progressing when no short repair plan is available.
    const abstain=(version!=='prime' && ['INCOMPLETE_SEARCH','REVIEW_FAILED'].includes(nine.status))||
      (game==='factory'&&proposed.type==='WAIT');
    const action=abstain?base.action:proposed;
    stats.abstentions+=Number(abstain);
    stats.changed+=Number(action.id!==base.action.id);
    stats.nonPrime+=Number(!abstain&&choice!==selectedAction.actionId);
    return {...base,action,armLatencyMs:performance.now()-start,actionSource:abstain?'NATIVE_FALLBACK':'ADVISORY_SIMULATION',
      expertCalls:1,abstain};
  }};
}

export {adapter, view, observerId};
