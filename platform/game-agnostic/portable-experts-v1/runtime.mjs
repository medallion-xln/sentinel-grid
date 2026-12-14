// Standalone ES module. The builder replaces the empty ensemble with integer trees.
const ensemble = /*fit*/[];
const revision = 'UNTRAINED';
const kinds = ['HOLD','RESTORE','REINFORCE','PROTECT','BYPASS'];
const links = ['depends','supports','inhibits','substitutes','protects','conflicts','amplifies'];
const fields = ['objectiveValue','demand','baseCapacity','availability','risk','protectionNeed','restorationCost'];
const id = v => typeof v === 'string' && v.length > 0 && new TextEncoder().encode(v).length <= 256;
const value = v => Number.isSafeInteger(v) && v >= 0 && v <= 10000000;
function requireValid(ok) { if (!ok) throw Error('Invalid portable relational review'); }

// No action IDs, outcome labels or generator identifiers are learned features.
export function features({ world, legalActions, primeActionId, sequence, observationId }) {
  const { entities, relations } = world;
  requireValid(id(observationId) && Number.isSafeInteger(sequence) && sequence >= 0 &&
    Array.isArray(entities) && entities.length > 0 && entities.length <= 64 &&
    Array.isArray(relations) && relations.length <= 256 &&
    Array.isArray(legalActions) && legalActions.length > 0 && legalActions.length <= 64);
  const byId = new Map();
  for (const e of entities) {
    requireValid(id(e.entityId) && !byId.has(e.entityId) && fields.every(f => value(e[f])));
    byId.set(e.entityId, e);
  }
  const ready = e => e.availability >= 600000 && e.baseCapacity >= e.demand;
  const risk = e => Math.floor(e.risk * e.protectionNeed / 1000000);
  for (const r of relations) requireValid(links.includes(r.kind) && byId.has(r.from) && byId.has(r.to) &&
    Number.isSafeInteger(r.weight) && Math.abs(r.weight) <= 10000000 &&
    (r.replaces == null || byId.has(r.replaces)));
  const seen = new Set();
  const rows = legalActions.map(a => {
    const k = kinds.indexOf(a.kind), e = byId.get(a.targetEntityId);
    requireValid(k >= 0 && id(a.actionId) && !seen.has(a.actionId) && value(a.reinforceAmount) &&
      (k === 0 ? a.targetEntityId === null : !!e));
    seen.add(a.actionId);
    if (!k) return null;
    let blocked = 0, protectedNow = false, downstream = 0, protection = 0, conflict = 0, support = 0, substitutes = 0;
    for (const r of relations) {
      const source = byId.get(r.from), target = byId.get(r.to);
      if (target === e && r.kind === 'depends' && !ready(source)) blocked++;
      if (target === e && r.kind === 'protects' && ready(source)) protectedNow = true;
      if (r.replaces === e.entityId) substitutes++;
      if (source !== e) continue;
      if (r.kind === 'depends' && ready(target)) downstream += target.objectiveValue;
      if (r.kind === 'protects') protection += risk(target);
      if (r.kind === 'conflicts' && ready(target)) conflict += r.weight;
      if (r.kind === 'supports') support += r.weight;
    }
    const cost = e.restorationCost, deficit = e.demand - e.baseCapacity;
    const activation = !ready(e) && !blocked && ((k === 1 && deficit <= 0) ||
      (k === 2 && e.availability >= 600000 && deficit <= a.reinforceAmount));
    const potential = activation ? e.objectiveValue + downstream + protection - conflict : 0;
    return [k, cost, e.objectiveValue, deficit, e.availability, blocked, downstream, protection,
      conflict, support, substitutes, Number(activation), potential - cost,
      (k === 3 && !protectedNow ? risk(e) : 0) - cost];
  });
  requireValid(seen.has(primeActionId));
  return rows;
}

export function score(row, trees = ensemble) {
  if (row === null) return 0;
  let sum = 0;
  for (let t of trees) {
    while (Array.isArray(t)) t = row[t[0]] <= t[1] ? t[2] : t[3];
    sum += t;
  }
  return sum;
}

export function review(request, history = []) {
  requireValid(ensemble.length && Array.isArray(history) && history.length <= 128);
  const rows = features(request);
  const { legalActions, observationId, sequence, primeActionId } = request;
  const scores = rows.map(row => score(row));
  const best = Math.max(...scores), leaders = scores.flatMap((s,i) => s === best ? [i] : []);
  const unique = leaders.length === 1;
  const proposed = unique ? legalActions[leaders[0]] : null;
  const comparison = !unique ? 'tie' : proposed.actionId === primeActionId ? 'agree' : 'disagree';
  const shape = kinds.map(k => legalActions.filter(a => a.kind === k).length);
  // Histogram of learned scores (negative, zero, positive) by action kind.
  for (const k of kinds) {
    for (const sign of [-1,0,1]) {
      shape.push(scores.filter((s,i) => legalActions[i].kind === k && Math.sign(s) === sign).length);
    }
  }
  const record = { revision, observationId, sequence, shape, comparison };
  const prior = [];
  const seen = new Set([observationId]);
  for (const r of history) {
    if (r?.revision !== revision || !id(r.observationId) || seen.has(r.observationId) ||
      !Number.isSafeInteger(r.sequence) || r.sequence < 0 || r.sequence >= sequence ||
      !Array.isArray(r.shape) || r.shape.length !== shape.length || !r.shape.every(n => Number.isInteger(n) && n >= 0 && n <= 64) ||
      !['agree','disagree','tie'].includes(r.comparison)) continue;
    seen.add(r.observationId);
    const distance = shape.reduce((s,n,i) => s + Math.abs(n - r.shape[i]), 0);
    prior.push({ sequence: r.sequence, distance, comparison: r.comparison });
  }
  prior.sort((a,b) => a.distance - b.distance || b.sequence - a.sequence);
  const neighbors = prior.slice(0,3);
  const recurring = neighbors.filter(p => p.distance === 0 && p.comparison === 'disagree').length;
  const focus = comparison === 'disagree' ? (recurring ? 'comparison-and-replay' : 'comparison') : 'replay';
  const reversed = features({ ...request, legalActions: legalActions.slice().reverse() });
  const orderStable = reversed.every((row,i) => score(row) === scores[scores.length-1-i]);
  const baselineGap = best - scores[legalActions.findIndex(a => a.actionId === primeActionId)];
  const replayExact = focus === 'comparison' ? null :
    features(request).every((row,i) => score(row) === scores[i]);
  const svg = chart(scores, comparison, neighbors);
  return { authority: 'R0', canDispatch: false, canMutateLiveWorld: false, delegated: false,
    selectedActionId: primeActionId, alexandria: { record, neighbors },
    archimedes: { scores, proposedActionId: proposed?.actionId ?? null, comparison, focus },
    forge: { orderStable, baselineGap, replayExact, checks: focus === 'comparison-and-replay' ? ['comparison','replay'] : [focus] },
    picasso: { svg } };
}

function chart(scores, comparison, neighbors) {
  const scale = Math.max(1, ...scores.map(Math.abs));
  const color = c => c === 'agree' ? '#53dfbc' : c === 'tie' ? '#a3b2c8' : '#ffc465';
  const bars = scores.map((s,i) => {
    const w = Math.floor(128 * Math.abs(s) / scale);
    return '<text x="6" y="' + (55+18*i) + '" fill="#edf6ff" font-family="monospace">' + (i+1) +
      '</text><rect x="' + (s < 0 ? 160-w : 160) + '" y="' + (44+18*i) + '" width="' + w +
      '" height="12" fill="' + (s < 0 ? '#fa947d' : '#53dfbc') + '"/>';
  }).join('');
  const dots = neighbors.map((p,i) => '<circle cx="' + (250+20*i) + '" cy="20" r="6" fill="' + color(p.comparison) + '"/>').join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="' + (54+18*scores.length) +
    '"><rect width="100%" height="100%" fill="#101d30"/><text x="14" y="25" fill="' + color(comparison) +
    '" font-family="monospace">R0 / ' + comparison + '</text>' + dots +
    '<path stroke="#a3b2c8" d="M160 36v' + (18*scores.length+8) + '"/>' + bars + '</svg>';
}
