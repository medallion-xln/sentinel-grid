import { writeFileSync } from 'node:fs';
import { fitLogisticRegression } from '../src/stage3f/deployable-router-v1.js';
import { createMixture } from '../src/mixture/experimental.js';
import { review } from '../portable-experts-v1/bundle/sentinel.mjs';
import { sha256 } from '../src/core/determinism.js';
import model from '../artifacts/mixture-v1/model.json' with { type:'json' };
import protocol from './protocol.json' with { type:'json' };
import { signals } from './signals.mjs';
import { corpus, labels } from './corpus.mjs';

const existing = createMixture(model);
const groups = new Set(), rows = [], y = [], ids = [];
let keys, revision;
for (const { request, group } of corpus('fit')) {
  groups.add(group);
  ids.push(request.observationId);
  const base = existing.comparePublic(request);
  const portable = review(request);
  revision = portable.alexandria.record.revision;
  const row = signals(request.legalActions, base, portable);
  if (!row) continue;
  const values = labels(request);
  const delta = values[portable.archimedes.proposedActionId] - values[base.proposedActionId];
  if (delta === 0) continue;
  keys ??= Object.keys(row);
  rows.push(keys.map(key => row[key]));
  y.push(Number(delta > 0));
}
const body = { baseline: model.modelHash, revision, protocol: sha256(protocol), groups: [...groups].sort(),
  population: sha256(ids), n: rows.length, portableWins: y.reduce((a,b)=>a+b,0),
  selector: fitLogisticRegression(rows, y, keys, protocol.optimizer) };
const artifact = { ...body, hash:sha256(body) };
writeFileSync(new URL('selector.json',import.meta.url), JSON.stringify(artifact,null,2)+'\n');
console.log(artifact.hash, groups.size, 'training groups,', rows.length, 'informative disagreements');
