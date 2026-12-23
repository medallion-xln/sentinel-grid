import { balanced } from '../nine-experts-v2/populations.mjs';
import { replay } from './replay.mjs';
import { pair,summary,returns } from '../end-to-end-v1/metrics.mjs';

const rows = [], arms = ['v2','inhibitors','margin','v3'];
for(const f of balanced(13000000,2)) {
  const totals = {hold:0};
  for(const arm of arms) totals[arm]=replay(f,arm).total;
  const scores = [...returns(f.initial).values()];
  rows.push({variant:f.variant,group:f.group,totals,best:Math.max(...scores),worst:Math.min(...scores)});
}
console.log(JSON.stringify({
  policies:Object.fromEntries(arms.map(arm=>[arm,summary(rows,arm)])),
  comparisons:arms.slice(1).map(arm=>pair(rows,arm,'v2')),
  losses:rows.filter(x=>arms.some(k=>x.totals[k]<x.totals.v2))},null,2));
