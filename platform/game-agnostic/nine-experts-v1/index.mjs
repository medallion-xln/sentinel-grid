import { recommend as combined } from '../combined-experts-v1/index.mjs';
import { evaluateOracle } from '../src/experts/oracle.js';
import { deepFreeze, sha256 } from '../src/core/determinism.js';
import { AZL } from './azl.generated.mjs';
import { encode } from './inputs.mjs';
import weights from './weights.json' with {type:'json'};

const {hash,...body} = weights;
if (sha256(body)!==hash) throw Error('Nine-expert weights mismatch');
function load({spec,f32le}) {
  const net = new AZL.NN.Net(spec);
  const bytes = Uint8Array.from(atob(f32le),x=>x.charCodeAt(0));
  const data = new DataView(bytes.buffer);
  if (data.byteLength!==net.params.byteLength) throw Error('Bad weight count');
  for (let i=0;i<net.params.length;i++) net.params[i] = data.getFloat32(4*i,true);
  if (!net.params.every(Number.isFinite)) throw Error('Nonfinite weights');
  return input=>{
    if (input.length!==spec.input) throw Error('Wrong input width');
    // AZL reuses its output buffers across calls.
    const out = net.forward(input);
    return {probability:out.policy[1],...out.values};
  };
}
const scout = load(body.vanguard);
const strategist = load(body.horizon);
const roles = ['oracle','vanguard','horizon'];

// For the three-turn relational adapter. History is caller-owned and scoped to one episode.
// The original six-expert review and the selected action remain intact.
export function recommend(options, history=[], omit=[]) {
  if (!Array.isArray(omit) || !omit.every(k=>roles.includes(k))) throw Error('Unknown ablation');
  if (!Array.isArray(history) || history.length>2 ||
      history.some((h,i)=>h?.frame?.tick!==i || h?.record?.sequence!==i))
    throw Error('Invalid episode history');
  let view;
  const base = combined({...options,project(state,prime) {
    view = structuredClone(options.project(state,prime));
    return view;
  }},history.map(h=>h.record));
  const {sequence,observationId,baselineActionId:primeActionId} = base.decision;
  if (sequence!==history.length) throw Error('Missing or stale episode history');
  const {legalActions} = view;
  const gains = new Map(base.prime.ranking.filter(x=>x.visits>0)
    .map(x=>[x.action.actionId,Math.round(1e6*x.meanValue)/1e6]));
  const complete = legalActions.every(a=>gains.has(a.actionId));
  const frame = {tick:sequence,channels:{
    options:legalActions.length/6,
    availability:view.world.entities.reduce((s,e)=>s+e.availability,0)/view.world.entities.length/1e6,
    risk:view.world.entities.reduce((s,e)=>s+e.risk,0)/view.world.entities.length/1e6,
  }};
  const oracle = omit.includes('oracle') ? null :
    evaluateOracle({observationHistory:[...history.map(h=>h.frame),frame]});
  // Repeated public observations discount stale advice. Short histories have no effect.
  const discount = oracle?.signals.sufficientHistory ? oracle.signals.repeatedStateRatio/1e6 : 0;
  const rows = complete ? encode({...view,sequence,observationId,primeActionId},gains) : [];
  const scores = rows.map((input,i)=>{
    const id = legalActions[i].actionId;
    const vanguard = omit.includes('vanguard') ? null : scout(input.scout);
    const horizon = omit.includes('horizon') ? null : strategist(input.strategy);
    const immediate = Math.round(1e6*gains.get(id));
    const prior = id===base.advisory.proposedActionId ? 20000 : 0;
    const fast = vanguard ? 10000*(vanguard.probability+vanguard.now) : 0;
    // Session predicts nonpositive opportunity loss relative to the best continuation.
    const future = horizon ? 30000*horizon.probability + 200000*Math.min(0,horizon.session) : 0;
    const score = immediate + Math.round((1-discount)*(prior+fast+future));
    if (!Number.isSafeInteger(score)) throw Error('Invalid advisory score');
    return {id,immediate,vanguard,horizon,score};
  });
  const best = Math.max(...scores.map(x=>x.score));
  const leaders = scores.filter(x=>x.score===best);
  const proposedActionId = leaders.length===1 ? leaders[0].id : primeActionId;
  const nine = {weights:hash, oracle, discount, scores, proposedActionId,
    status:!complete?'INCOMPLETE_SEARCH':leaders.length===1?'EXPERIMENTAL':'TIE_USE_PRIME',
    delegated:false, memory:{frame,record:base.portable.alexandria.record}};
  return deepFreeze({...base,nine});
}
