import {recommend} from '../nine-experts-v3/bundle/nine.mjs';
import {adapter,view,observerId} from '../ascii-nine-v3/controller.mjs';
import {createArm} from '../stage3h-ascii-competence-v1/arms.mjs';
import {race} from './racing.mjs';
import {explore} from './roguelike.mjs';
import {cards} from './cards.mjs';

const planners={cards,racing:race,roguelike:explore};
// In game-specific utility units, the reviewers may arbitrate only close calls.
const margin={cards:.18,racing:.08,roguelike:.25};
const value=x=>x.now+x.future-x.risk;
const micro=x=>Math.round(Math.max(0,Math.min(1,x))*1e6);

function project(options,p,sequence){
  const floor=Math.min(...options.map(x=>x.now));
  const span=Math.max(1,...options.map(x=>x.now-floor));
  const low=Math.min(...options.map(x=>x.future));
  const payoff={},entities=[],menu=[];
  for(const {action,now,future,risk} of options){
    const entityId='goal:'+action.id;
    const objectiveValue=micro(.25+.25*(future-low));
    entities.push({entityId,objectiveValue,objectiveRelevant:true,demand:1e6,baseCapacity:1e6,
      availability:0,risk:micro(risk/3),protectionNeed:micro(risk/3),restorationCost:0});
    menu.push({actionId:action.id,kind:'RESTORE',targetEntityId:entityId,reinforceAmount:0});
    payoff[action.id]=micro((now-floor)/span);
  }
  return {world:{entities,relations:[]},menu,payoff,sequence,binding:p.binding,done:false};
}

// Immediate return comes from Prime's sampled public proxy. Subtract it from
// the joint nine-expert score before blending so it isn't counted twice.
export function arbitrate(options,nine,budget){
  const scores=new Map(nine.scores.map(s=>[s.id,s.score-s.immediate]));
  const merit=x=>{
    const learned=scores.get(x.action.id);
    if(!Number.isFinite(learned)) throw Error('Incomplete expert evidence');
    const prior=Math.tanh(learned/50000);
    const support=Number(x.action.id===nine.proposedActionId);
    return value(x)+budget*(.5*support+.25*prior);
  };
  return options.reduce((best,x)=>merit(x)>merit(best)?x:best);
}

export function candidate(game,opts,stats,plannerOnly=false){
  const native=createArm('STRONGEST_NATIVE',game,opts);
  const plan=planners[game];
  if(!plan) throw Error('Missing game planner');
  const memory={};
  let history=[],lastTick=-Infinity,lastLevel;
  stats.planned??=0;
  stats.fallbacks??=0;
  stats.overrides??=0;
  stats.disagreements??=0;
  return {decide(p){
    const start=performance.now(),o=p.observation;
    if(!o || p.sensor.age!==0 || o.game!==game){
      history=[];
      stats.fallbacks++;
      return native.decide(p);
    }
    if(o.level!==lastLevel || o.tick-lastTick>10 || history.length===3) history=[];
    lastLevel=o.level;
    const options=plan(p,memory).sort((a,b)=>value(b)-value(a)).slice(0,3);
    if(!options.length){
      history=[];
      stats.fallbacks++;
      return native.decide(p);
    }
    if(options.some(x=>!Number.isFinite(value(x))||!p.actions.includes(x.action)) ||
       new Set(options.map(x=>x.action.id)).size!==options.length) throw Error('Invalid candidate menu');
    stats.planned++;
    const lead=options[0];
    let choice=lead,reviewed=false;
    if(!plannerOnly && options.length>1){
      const state=project(options,p,history.length);
      const begin=performance.now();
      const {nine,portable,decision,prime,selectedAction}=recommend({adapter,state,observerId,
        simulations:24,seed:74123n+BigInt(p.binding.tick),project:view},history);
      stats.reviewMs+=performance.now()-begin;
      if(prime.authority.tier!=='R0'||prime.authority.canDispatch||prime.authority.canMutateLiveWorld||
          nine.delegated||decision.delegated||prime.selected.action.actionId!==selectedAction.actionId||
          prime.ranking.reduce((n,a)=>n+a.visits,0)!==24) throw Error('Review invariant failed');
      lastTick=o.tick;
      reviewed=true;
      stats.reviews++;
      stats.oracle+=Number(!!nine.oracle.signals.sufficientHistory);
      if(!portable.forge.orderStable || portable.forge.replayExact===false ||
         nine.scores.length!==options.length || ['INCOMPLETE_SEARCH','REVIEW_FAILED'].includes(nine.status)){
        stats.abstentions++;
        history=[];
      }else{
        history.push(nine.memory);
        stats.disagreements+=Number(nine.proposedActionId!==lead.action.id);
        choice=arbitrate(options,nine,margin[game]);
        stats.overrides+=Number(choice!==lead);
        stats.nonPrime+=Number(choice.action.id!==selectedAction.actionId);
      }
    }
    return {action:choice.action,expertCalls:Number(reviewed),armLatencyMs:performance.now()-start,
      actionSource:choice===lead?'GAME_PLANNER':'EXPERT_TIEBREAK'};
  }};
}
