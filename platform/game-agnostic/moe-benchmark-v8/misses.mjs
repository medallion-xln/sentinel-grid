import assert from 'node:assert/strict';
import {fixture} from '../end-to-end-v1/environment.mjs';
import {returns} from '../end-to-end-v1/metrics.mjs';
import {replay} from '../nine-experts-v3/replay.mjs';
import results from './results.json' with {type:'json'};

// Only inspect completed runs. No search consults the exhaustive reference.
const misses=[];
for(const set of ['known','fresh']){
  for(const row of results.relational[set].misses){
    const f=fixture(row.variant),run=replay(f,'v3'),table=returns(f.initial);
    assert.equal(run.total/1e6,row.advice);
    const best=Math.max(...table.values());
    assert.equal((best-run.total)/1e6,row.shortfall);
    const optimalPaths=[...table].filter(([,v])=>v===best).map(([path])=>path.split('/'));
    let candidates=optimalPaths;
    for(const [i,t] of run.trace.entries()){
      const next=candidates.filter(path=>path[i]===t.id);
      if(!next.length){
        misses.push({...row,set,firstIrreversibleTurn:i+1,chosen:t.id,
          optimalAlternatives:[...new Set(candidates.map(path=>path[i]))],
          status:t.status,screening:t.screening});
        break;
      }
      candidates=next;
    }
  }
}
assert.equal(misses.length,results.relational.combined.misses.length);
console.log(JSON.stringify(misses,null,2));
