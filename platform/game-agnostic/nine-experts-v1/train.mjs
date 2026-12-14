import { writeFileSync, readFileSync } from 'node:fs';
import { AZL } from './azl.generated.mjs';
import { encode, clamp } from './inputs.mjs';
import { sha256 } from '../src/core/determinism.js';
import { fixture, fixtures, advance, project } from '../end-to-end-v1/environment.mjs';
import { returns } from '../end-to-end-v1/metrics.mjs';

const training = { first:10000000, count:1024, seed:72019, epochs:10, batch:64, lr:0.002 };
const rng = new AZL.Util.RNG(training.seed);
const excluded = new Set(Array.from(fixtures(),f=>sha256(f.initial)));
const scout = [], strategy = [];
for (let variant=training.first; variant<training.first+training.count; variant++) {
  let {initial:state} = fixture(variant);
  const id = sha256(state);
  if (excluded.has(id)) throw Error('Duplicate or evaluation world');
  excluded.add(id);
  // Exhaustive targets exist only in this offline fit, on development variants.
  let paths = [...returns(state)];
  for (let sequence=0;sequence<3;sequence++) {
    const children = state.menu.map(a=>advance(state,a.actionId));
    const gains = new Map(state.menu.map((a,i)=>[a.actionId,children[i].last/1e6]));
    const inputs = encode({...project(state), sequence, observationId:id,
      primeActionId:state.menu[0].actionId},gains);
    const attainable = state.menu.map(a=>Math.max(...paths
      .filter(([path])=>path.split('/')[sequence]===a.actionId).map(([,total])=>total)));
    const best = Math.max(...attainable);
    for (const [i,input] of inputs.entries()) {
      const now = clamp(children[i].last/1e6);
      const session = clamp((attainable[i]-best)/1e6);
      scout.push({input:input.scout,targets:{actionIdx:Number(now>0),values:{now}}});
      strategy.push({input:input.strategy,targets:{actionIdx:Number(session===0),values:{now,session}}});
    }
    // Mix exploratory prefixes with trajectories that retain an optimal continuation.
    const index = rng.next()<0.5 ? rng.int(children.length) : attainable.indexOf(best);
    const chosen = state.menu[index].actionId;
    paths = paths.filter(([path])=>path.split('/')[sequence]===chosen);
    state = children[index];
  }
}

function fit(spec, examples) {
  const net = new AZL.NN.Net(spec);
  net.initHe(training.seed);
  for(let epoch=0;epoch<training.epochs;epoch++) {
    for(let i=examples.length-1;i>0;i--) {
      const j = rng.int(i+1);
      [examples[i],examples[j]] = [examples[j],examples[i]];
    }
    for(let i=0;i<examples.length;i+=training.batch)
      net.trainBatch(examples.slice(i,i+training.batch),{lr:training.lr,clipNorm:1});
  }
  const bytes = Buffer.alloc(net.params.length*4);
  net.params.forEach((x,i)=>bytes.writeFloatLE(x,4*i));
  console.log(spec.name,examples.length,'examples',net.params.length,'parameters');
  return {spec,f32le:bytes.toString('base64')};
}

// Retain the AZL residual models with smaller trunks and episode-specific targets.
const codec = rows=>({enrichedLen:rows[0].input.length,A:2});
const vanguard = fit({...AZL.makeScout(codec(scout)).spec,width:12,blocks:1},scout);
const horizon = fit({...AZL.makeStrategist(codec(strategy)).spec,width:16,blocks:2,
  headStem:8,values:['now','session'],confidence:false},strategy);
const body = {training,examples:scout.length,vanguard,horizon};
const artifact = JSON.stringify({...body,hash:sha256(body)},null,2)+'\n';
const url = new URL('weights.json',import.meta.url);
if (process.argv.includes('--verify')) {
  if (artifact!==readFileSync(url,'utf8')) throw Error('Training reproduction failed');
} else writeFileSync(url,artifact);
