import {recommend} from '../nine-experts-v3/bundle/nine.mjs';
import {adapter,view,observerId} from '../ascii-nine-v3/controller.mjs';
import {arbitrate} from '../ascii-nine-v4/controller.mjs';
import {createArm} from '../stage3h-ascii-competence-v1/arms.mjs';
import {pong,commitPaddle} from './pong.mjs';
import {cards} from './cards.mjs';

const value=x=>x.now+x.future-x.risk;
const micro=x=>Math.round(1e6*Math.max(0,Math.min(1,x)));

// Use the full Cards shortlist and close Pong alternatives. Reviewers see
// immediate reward, opportunity and risk, with no private game fields.
function review(options,p,history){
  const floor=Math.min(...options.map(x=>x.now));
  const low=Math.min(...options.map(x=>x.future));
  const payoff={},menu=[],entities=[];
  for(const {action,now,future,risk} of options){
    const entityId='goal:'+action.id;
    entities.push({entityId,objectiveRelevant:true,objectiveValue:micro(.25+.25*(future-low)),
      demand:1e6,baseCapacity:1e6,availability:0,risk:micro(risk/3),
      protectionNeed:micro(risk/3),restorationCost:0});
    menu.push({actionId:action.id,kind:'RESTORE',targetEntityId:entityId,reinforceAmount:0});
    payoff[action.id]=micro(now-floor);
  }
  const state={world:{entities,relations:[]},menu,payoff,sequence:history.length,binding:p.binding,done:false};
  const {nine,prime,decision,portable,selectedAction}=recommend({adapter,state,observerId,
    simulations:24,seed:74123n+BigInt(p.binding.tick),project:view},history);
  if(prime.authority.tier!=='R0'||prime.authority.canDispatch||prime.authority.canMutateLiveWorld||
     nine.delegated||decision.delegated||prime.selected.action.actionId!==selectedAction.actionId||
     prime.ranking.reduce((n,x)=>n+x.visits,0)!==24) throw Error('Review invariant failed');
  if(!portable.forge.orderStable || portable.forge.replayExact===false ||
    nine.scores.length!==options.length || ['INCOMPLETE_SEARCH','REVIEW_FAILED'].includes(nine.status)) return null;
  return {nine,primeId:selectedAction.actionId};
}

export function candidate(game,opts,stats,plannerOnly=false){
  const native=createArm('STRONGEST_NATIVE',game,opts);
  const plan={cards,pong}[game];
  if(!plan) throw Error('Unsupported game');
  const budget=game==='cards' ? .18 : .04;
  let memory={},history=[],lastTick=-Infinity,round;
  for(const k of ['planned','fallbacks','overrides','disagreements']) stats[k]??=0;
  return {decide(p){
    const start=performance.now(),o=p.observation;
    if(o && o.round!==round){
      memory={}; history=[]; round=o.round;
    }
    const options=o && o.game===game && p.sensor.age===0?
      plan(p,memory).sort((a,b)=>value(b)-value(a)).slice(0,3):[];
    if(!options.length){
      history=[];
      stats.fallbacks++;
      const base=native.decide(p);
      if(game==='pong') commitPaddle(memory,base.action);
      return base;
    }
    if(options.some(x=>!Number.isFinite(value(x))||!p.actions.includes(x.action)) ||
       new Set(options.map(x=>x.action.id)).size!==options.length) throw Error('Invalid menu');
    stats.planned++;
    let choice=options[0];
    const close=game==='cards'?options:options.filter(x=>value(choice)-value(x)<=budget);
    const reviewed=!plannerOnly && close.length>1;
    if(reviewed){
      if(o.tick-lastTick>10 || history.length===3) history=[];
      lastTick=o.tick;
      const packet=review(close,p,history);
      stats.reviews++;
      if(packet){
        const {nine,primeId}=packet;
        history.push(nine.memory);
        stats.oracle+=Number(!!nine.oracle.signals.sufficientHistory);
        stats.disagreements+=Number(nine.proposedActionId!==choice.action.id);
        choice=arbitrate(close,nine,budget);
        stats.overrides+=Number(choice!==options[0]);
        stats.nonPrime+=Number(choice.action.id!==primeId);
      }else{
        stats.abstentions++;
        history=[];
      }
    }
    if(game==='pong') commitPaddle(memory,choice.action);
    return {action:choice.action,expertCalls:Number(reviewed),armLatencyMs:performance.now()-start,
      actionSource:choice===options[0]?'GAME_PLANNER':'EXPERT_TIEBREAK'};
  }};
}
