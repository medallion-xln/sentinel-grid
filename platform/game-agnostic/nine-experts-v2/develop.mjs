import { development } from './populations.mjs';
import { replay } from './episode.mjs';
import { summary,pair,returns } from '../end-to-end-v1/metrics.mjs';

const rows = [];
for (const f of development()) {
  const totals = {hold:0};
  for (const k of ['governed','previous','candidate']) totals[k] = replay(f,k).total;
  const values = [...returns(f.initial).values()];
  rows.push({variant:f.variant,group:f.group,totals,best:Math.max(...values),worst:Math.min(...values)});
}
console.log(JSON.stringify({policies:Object.fromEntries(['governed','previous','candidate'].map(k=>[k,summary(rows,k)])),
  comparison:pair(rows,'candidate','governed'),losses:rows.filter(r=>r.totals.candidate<r.totals.governed)},null,2));
