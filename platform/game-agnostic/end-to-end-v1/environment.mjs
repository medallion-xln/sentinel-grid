import { CONTRACT_VERSION } from '../src/core/constants.js';
import { defineAdapter } from '../src/sdk/define-adapter.js';
import { sha256 } from '../src/core/determinism.js';
import { actionCost, applyAction, buildStage2L12World, objectiveUtility } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';
import config from './protocol.json' with { type:'json' };

export const observerId = 'controller';
const gameId = 'offline-relational-episode';
const schemaId = gameId + '/observation';

// Only public state enters the adapter. Population labels and generator seed stay outside.
export function fixture(variant) {
  const c = buildStage2L12World('DISCOVERY',variant);
  const names = new Map(c.world.entities.map((e,i)=>[e.entityId,'e'+i]));
  const world = {
    entities: c.world.entities.map(e=>({...e,entityId:names.get(e.entityId)})),
    relations: c.world.relations.map((r,i)=>({...r,relationId:'r'+i,from:names.get(r.from),
      to:names.get(r.to),replaces:r.replaces == null ? null : names.get(r.replaces)})),
  };
  const menu = c.legalActions.map((a,i)=>({...a,actionId:'a'+i,
    targetEntityId:a.targetEntityId === null ? null : names.get(a.targetEntityId)}));
  return { variant, group:c.family+'|'+c.profile, initial:{world,menu,turn:0,total:0,last:0} };
}

export function* fixtures() {
  const counts = new Map(), seen = new Set();
  const size = config.groupCount * config.episodesPerGroup;
  for (let v=config.startVariant;seen.size<size;v++) {
    if (v-config.startVariant >= 100000) throw Error('Incomplete population');
    const f = fixture(v);
    const count = counts.get(f.group) ?? 0;
    if (count >= config.episodesPerGroup) continue;
    const id = sha256(f.initial);
    if (seen.has(id) || f.initial.menu.length !== 6 ||
        f.initial.menu.filter(a=>a.kind==='HOLD').length !== 1) throw Error('Unexpected fixture');
    seen.add(id);
    counts.set(f.group,count+1);
    yield f;
  }
  if (counts.size !== config.groupCount) throw Error('Unexpected group count');
}

export function project(state) { return {world:state.world,legalActions:state.menu}; }
const terminal = s => s.turn >= config.turns;
const descriptor = a => ({ actionId:a.actionId,actorId:observerId,target:a.targetEntityId,
  parameters:{kind:a.kind,reinforceAmount:a.reinforceAmount} });

export function advance(state, actionId) {
  if (terminal(state)) throw Error('Episode ended');
  const a = state.menu.find(x=>x.actionId===actionId);
  if (!a) throw Error('Illegal episode action');
  const world = applyAction(state.world,a);
  const last = objectiveUtility(world).utility - objectiveUtility(state.world).utility - actionCost(state.world,a);
  const menu = a.kind === 'HOLD' ? state.menu : state.menu.filter(x=>x.actionId !== actionId);
  return { world, menu, turn:state.turn+1, total:state.total+last, last };
}

export const adapter = defineAdapter({
  manifest:()=>({
    contractVersion:CONTRACT_VERSION,gameId,adapterId:gameId+'-adapter',adapterVersion:'1',
    observationSchemas:[{schemaId,schemaVersion:1,variableSize:true}],
    capabilities:{imperfectInformation:false,stochasticTransitions:false,simultaneousActions:false,variableObservationSize:true},
    deterministic:true,authority:{tier:'R0',executionInterface:false},
  }),
  initialState:(seed=config.startVariant)=>fixture(Number(seed)).initial,
  cloneState:s=>structuredClone(s),
  observe(s,actor) {
    if (actor!==observerId) throw Error('Unknown observer');
    return { contractVersion:CONTRACT_VERSION,gameId,schemaId,schemaVersion:1,observerId,sequence:s.turn,
      features:[s.turn,config.turns-s.turn,s.total],metadata:project(s) };
  },
  legalActions(s,actor) {
    if (actor!==observerId) throw Error('Unknown observer');
    return terminal(s) ? [] : s.menu.map(descriptor);
  },
  step(s,a,{observerId:actor}) {
    const offered = s.menu.find(x=>x.actionId===a.actionId);
    if (actor!==observerId || !offered || sha256(descriptor(offered))!==sha256(a)) throw Error('Illegal action');
    const state = advance(s,a.actionId);
    return {state,reward:state.last/config.rewardScale,terminal:terminal(state),events:[],info:{}};
  },
  isTerminal:terminal,
  // Root PUCT substitutes outcome.scalar for the final step reward.
  outcome:s=>({terminal:terminal(s),scalar:s.last/config.rewardScale,
    vector:{netUtility:s.total},metadata:{}}),
});
