// Matched recommendation timings exclude transitions, checks, serialization and scoring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { fixture, advance } from '../end-to-end-v1/environment.mjs';
import { options } from '../end-to-end-v1/episode.mjs';
import { latency } from '../end-to-end-v1/metrics.mjs';
import { recommend as six } from '../combined-experts-v1/index.mjs';
import { recommend as nine } from './index.mjs';
import result from './result.json' with {type:'json'};

const rows = readFileSync(new URL('episodes.jsonl',import.meta.url),'utf8').trim().split('\n').map(JSON.parse);
assert.equal(sha256(rows),result.episodeHash);
const times = {six:[],nine:[]}, losses = [];
for (const [index,row] of rows.entries()) {
  let {initial:state} = fixture(row.variant);
  const history = [];
  let diverged = false;
  for (const id of row.paths.governed.split('/')) {
    const opts = options(state,row.variant), records = history.map(h=>h.record);
    const calls = {six:()=>six(opts,records),nine:()=>nine(opts,history)};
    const packets = {};
    for (const k of (index+state.turn)%2 ? ['six','nine'] : ['nine','six']) {
      const start = performance.now();
      packets[k] = calls[k]();
      const ms = performance.now()-start;
      if (index>=8) times[k].push(ms);
    }
    const {nine:advice,...base} = packets.nine;
    assert.deepEqual(packets.six,base);
    assert.equal(base.selectedAction.actionId,id);
    if (!diverged && advice.proposedActionId!==id) {
      diverged = true;
      if (row.totals.nineAdvice<row.totals.governed) {
        const describe = key=>{
          const {immediate,score} = advice.scores.find(x=>x.id===key);
          return {id:key,kind:state.menu.find(x=>x.actionId===key).kind,immediate,score};
        };
        losses.push({variant:row.variant,group:row.group,turn:state.turn+1,
          prime:describe(id),advice:describe(advice.proposedActionId),prior:base.advisory.proposedActionId,
          netLost:row.totals.governed-row.totals.nineAdvice});
      }
    }
    history.push(advice.memory);
    state = advance(state,id);
  }
}
assert.equal(losses.length,rows.filter(r=>r.totals.nineAdvice<r.totals.governed).length);
console.log(JSON.stringify({episodeHash:result.episodeHash,node:process.version,arch:process.arch,
  timingMs:{six:latency(times.six),nine:latency(times.nine)},losses},null,2));
