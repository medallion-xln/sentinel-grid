import { sha256 } from '../src/core/determinism.js';
import { fixture,fixtures } from '../end-to-end-v1/environment.mjs';
import protocol from '../end-to-end-v1/protocol.json' with {type:'json'};

export function* balanced(start,perGroup=protocol.episodesPerGroup) {
  const counts = new Map();
  let left = perGroup*protocol.groupCount;
  for(let variant=start;left>0;variant++) {
    if (variant>=start+100000) throw Error('Incomplete population');
    const f = fixture(variant);
    const n = counts.get(f.group) ?? 0;
    if (n>=perGroup) continue;
    counts.set(f.group,n+1);
    left--;
    yield f;
  }
  if(counts.size!==protocol.groupCount) throw Error('Unexpected groups');
}

export const development = ()=>balanced(11000000,2);
export const fresh = ()=>balanced(12000000);
export function checkDisjoint() {
  const seen = new Set();
  function add(f) {
    const id = sha256(f.initial);
    if (seen.has(id)) throw Error('Repeated world');
    seen.add(id);
  }
  for (let v=10000000;v<10001024;v++) add(fixture(v));
  for(const source of [fixtures,development,fresh]) for(const f of source()) add(f);
}
