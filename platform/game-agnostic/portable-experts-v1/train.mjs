// Offline supervision from open discovery simulations only. No pretrained weights.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildStage2L12World, deriveGroundTruth } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';
import { features, score } from './runtime.mjs';
const hash = data => createHash('sha256').update(data).digest('hex');
const file = name => new URL(name, import.meta.url);
const read = name => readFileSync(file(name), 'utf8');
const save = (name, body) => writeFileSync(file(name),body);
const first = 5000000, count = 4000;
const train = [], test = [], groups = [new Set(), new Set()];
const digest = createHash('sha256');
for (let variant = first; variant < first + count; variant++) {
  const { world: { entities, relations }, legalActions, family, profile } = buildStage2L12World('DISCOVERY', variant);
  const world = { entities, relations };
  const group = family + '|' + profile;
  const split = Number(parseInt(hash(group).slice(0,8),16) % 5 === 0);
  groups[split].add(group);
  const request = { world, legalActions, sequence: variant-first, observationId: 'fixture-' + variant,
    primeActionId: legalActions.find(a => a.kind === 'HOLD').actionId };
  const rows = features(request);
  const truth = deriveGroundTruth(world, legalActions);
  const values = legalActions.map(a => truth.scored.find(t => t.actionId === a.actionId).actionUtility);
  digest.update(JSON.stringify([group, rows, values]));
  (split ? test : train).push({ request, rows, values });
}

// Fit shallow residual trees to signed square-root utility. Leaves are integer score deltas.
const x = [], residual = [];
for (const { rows, values } of train) rows.forEach((r,i) => {
  if (r === null) return;
  x.push(r);
  residual.push(Math.sign(values[i]) * Math.sqrt(Math.abs(values[i])));
});
const indices = x.map((_,i) => i);
const columns = x[0].map((_,f) => indices.slice().sort((a,b) => x[a][f] - x[b][f]));
function tree(cols, depth) {
  const n = cols[0].length;
  const total = cols[0].reduce((v,i) => v + residual[i], 0);
  let best = total * total / n, feature = -1, cut;
  if (depth > 0) cols.forEach((col,f) => {
    let left = 0;
    for (let j = 1; j <= n-20; j++) {
      const i = col[j-1];
      left += residual[i];
      if (j < 20 || x[i][f] === x[col[j]][f]) continue;
      const gain = left*left/j + (total-left)**2/(n-j);
      if (gain > best) { best = gain; feature = f; cut = x[i][f]; }
    }
  });
  if (feature < 0) return Math.round(0.22 * total / n) || 0;
  return [feature, cut,
    tree(cols.map(col => col.filter(i => x[i][feature] <= cut)), depth-1),
    tree(cols.map(col => col.filter(i => x[i][feature] > cut)), depth-1)];
}
const trees = [];
for (let round = 0; round < 24; round++) {
  const t = tree(columns, 4);
  trees.push(t);
  x.forEach((row,i) => { residual[i] -= score(row,[t]); });
}
function metrics(cases) {
  let hits = 0, holdHits = 0, ties = 0, better = 0, worse = 0, regret = 0, holdRegret = 0;
  for (const { rows, values } of cases) {
    const scores = rows.map(r => score(r, trees));
    const max = Math.max(...scores), optimal = Math.max(...values);
    const tie = scores.filter(s => s === max).length > 1;
    const outcome = tie ? 0 : values[scores.indexOf(max)];
    ties += tie;
    hits += outcome === optimal;
    holdHits += optimal === 0;
    better += outcome > 0;
    worse += outcome < 0;
    const span = optimal - Math.min(...values) || 1;
    regret += (optimal - outcome) / span;
    holdRegret += optimal / span;
  }
  return { worlds: cases.length, hits, holdHits, ties, better, worse,
    meanNormalizedRegret: regret/cases.length, holdMeanNormalizedRegret: holdRegret/cases.length };
}
const compact = JSON.stringify(trees);
const revision = 'SG-PORTABLE-1-' + hash(compact).slice(0,16);
for (const ext of ['mjs','php']) {
  const source = read('runtime.' + ext);
  if (!source.includes('/*fit*/[]') || !source.includes("'UNTRAINED'")) throw Error('Missing build marker');
  save('bundle/sentinel.' + ext, source.replace('/*fit*/[]', compact).replace("'UNTRAINED'", "'" + revision + "'"));
}
const report = { revision, source: 'STAGE2L12 DISCOVERY', first, count, corpusSha256: digest.digest('hex'),
  trainingGroups: groups[0].size, evaluationGroups: groups[1].size, training: metrics(train), evaluation: metrics(test),
  artifactSha256: Object.fromEntries(['mjs','php'].map(ext => [ext,hash(read('bundle/sentinel.'+ext))])) };
save('report.json', JSON.stringify(report,null,2)+'\n');
save('bundle/example.json', JSON.stringify(test[0].request,null,2)+'\n');
console.log(report);
