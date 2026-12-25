// Zero-dependency Node 22 ESM port of the frozen Civic Grid V2 SLA-Constrained policy.
// Strictly R0 advisory (canDispatch: false, canMutateLiveWorld: false).
// Verifies the SHA-256 digest of external_evaluator_kit/weights.json fail-closed on load.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const KIT_DIR = new URL('../../notebooks/civic-grid-commercial-validation-v2/external_evaluator_kit/', import.meta.url);

function sigmoid(x) {
  const c = Math.max(-20, Math.min(20, x));
  return 1 / (1 + Math.exp(-c));
}

function quantile(arr, q) {
  const sorted = [...arr].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Extract the 28-feature matrix (12 inspect + 16 repair) strictly from public `obs`.
 * Matches external_evaluator_kit/policy.py::extract_features_v2 verbatim.
 */
export function extractFeaturesV2(obs) {
  const n = obs.last_report.length;
  const est = new Float64Array(n);
  const risk = new Float64Array(n);
  const age = new Float64Array(n);
  const p = new Float64Array(n);
  const effRc = new Float64Array(n);
  const rcost = new Float64Array(n);
  const rdays = new Float64Array(n);
  const outage = new Float64Array(n);
  const unc = new Float64Array(n);
  const imminent = new Float64Array(n);
  const prevWin = new Float64Array(n);
  const surchargeSaved = new Float64Array(n);

  const rem = obs.days_left / 30;
  const bud = obs.budget / Math.max(1, obs.budget_initial);
  const effSrc = obs.effective_repair_cost ?? obs.repair_cost;

  for (let i = 0; i < n; i++) {
    const e = Math.max(0, Math.min(100, obs.last_report[i] - obs.expected_wear[i] * obs.age[i]));
    est[i] = e;
    risk[i] = (100 - e) / 100;
    age[i] = Math.min(obs.age[i] / 8, 1.5);
    p[i] = obs.priority[i] / 2;
    effRc[i] = effSrc[i];
    rcost[i] = effRc[i] / 12;
    rdays[i] = obs.repair_days[i] > 1 ? 1 : 0;
    outage[i] = obs.outage[i] ? 1 : 0;
    unc[i] = Math.min(obs.age[i] / 6, 1);
    imminent[i] = sigmoid((35 - e) / 4.5);
    const pw = !obs.outage[i] && e <= 44 ? sigmoid((40 - e) / 5) : 0;
    prevWin[i] = pw;
    surchargeSaved[i] = pw * ((0.5 * obs.repair_cost[i]) / 10);
  }

  // Cascading graph features (deps[child][parent])
  const downstreamPrio = new Float64Array(n);
  const parentAtRisk = new Float64Array(n);
  const hubCascadeRisk = new Float64Array(n);
  for (let child = 0; child < n; child++) {
    const row = obs.deps[child];
    let pRisk = 0;
    for (let parent = 0; parent < n; parent++) {
      if (row[parent]) {
        downstreamPrio[parent] += obs.priority[child] / 6;
        pRisk += Math.max(outage[parent], imminent[parent]);
      }
    }
    parentAtRisk[child] = Math.min(1, pRisk);
  }
  for (let i = 0; i < n; i++) {
    hubCascadeRisk[i] = downstreamPrio[i] * Math.max(outage[i], imminent[i]);
  }

  // High-priority deadline urgency
  const q75 = quantile(obs.priority, 0.75);
  const dueRamp = new Float64Array(n);
  const hiDueUrg = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dtd = obs.deadline[i] - obs.day;
    const notComp = obs.completed[i] ? 0 : 1;
    dueRamp[i] = Math.max(0, 1 - dtd / 6) * notComp;
    const isHi = downstreamPrio[i] > 0 || obs.priority[i] >= q75 ? 1 : 0;
    hiDueUrg[i] = isHi * notComp * ((dtd <= 3 ? 1 : 0) + 1.5 * (dtd <= 1 ? 1 : 0));
  }

  // 4-zone equity deficit
  const zSum = [0, 0, 0, 0];
  const zCnt = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const z = obs.zone[i];
    const ea = (!obs.outage[i] ? 1 : 0) * (!obs.in_repair[i] ? 1 : 0) * (1 - 0.4 * imminent[i]);
    zSum[z] += ea;
    zCnt[z] += 1;
  }
  const zMeans = zSum.map((s, z) => (zCnt[z] > 0 ? s / zCnt[z] : 0));
  const zMax = Math.max(...zMeans);

  const feats = new Array(1 + 2 * n);
  feats[0] = new Float64Array(28); // Wait action = zero vector
  for (let i = 0; i < n; i++) {
    const zDef = zMax - zMeans[obs.zone[i]];
    const zEqGain = Math.max(outage[i], prevWin[i]) * zDef;
    const valPerCredit = ((p[i] + downstreamPrio[i]) * (100 - est[i])) / (100 * effRc[i]);

    const fIns = new Float64Array(28);
    fIns[0] = 1;
    fIns[1] = risk[i];
    fIns[2] = p[i];
    fIns[3] = age[i];
    fIns[4] = unc[i];
    fIns[5] = downstreamPrio[i];
    fIns[6] = hubCascadeRisk[i];
    fIns[7] = rem;
    fIns[8] = bud;
    fIns[9] = zDef;
    fIns[10] = (est[i] < 48 ? 1 : 0) * unc[i] * (p[i] + downstreamPrio[i]);
    fIns[11] = parentAtRisk[i];
    feats[1 + i] = fIns;

    const fRep = new Float64Array(28);
    fRep[12] = 1;
    fRep[13] = risk[i];
    fRep[14] = p[i];
    fRep[15] = rcost[i];
    fRep[16] = rdays[i];
    fRep[17] = outage[i];
    fRep[18] = imminent[i];
    fRep[19] = hubCascadeRisk[i];
    fRep[20] = prevWin[i];
    fRep[21] = surchargeSaved[i];
    fRep[22] = hiDueUrg[i];
    fRep[23] = dueRamp[i];
    fRep[24] = valPerCredit;
    fRep[25] = zEqGain;
    fRep[26] = parentAtRisk[i];
    fRep[27] = bud;
    feats[1 + n + i] = fRep;
  }
  return feats;
}

export function loadCivicV2Policy(kitDir = KIT_DIR) {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', kitDir), 'utf8'));
  const wBytes = readFileSync(new URL('weights.json', kitDir));
  const wSha = createHash('sha256').update(wBytes).digest('hex');
  if (wSha !== manifest.weights_sha256) {
    throw new Error(`Civic Grid V2 weights SHA-256 mismatch: expected ${manifest.weights_sha256}, got ${wSha}`);
  }
  const weights = Object.freeze(JSON.parse(wBytes.toString('utf8')).weights);
  if (!Array.isArray(weights) || weights.length !== 28) {
    throw new Error(`Expected 28 frozen weights, got ${weights?.length}`);
  }

  function scoreAll(obs) {
    const feats = extractFeaturesV2(obs);
    const q = new Float64Array(feats.length);
    for (let a = 0; a < feats.length; a++) {
      if (!obs.legal[a]) {
        q[a] = -Infinity;
        continue;
      }
      const f = feats[a];
      let s = 0;
      for (let j = 0; j < 28; j++) s += f[j] * weights[j];
      q[a] = s;
    }
    return q;
  }

  function selectAction(obs) {
    const q = scoreAll(obs);
    let bestA = 0;
    let bestQ = q[0];
    for (let a = 1; a < q.length; a++) {
      if (q[a] > bestQ) {
        bestQ = q[a];
        bestA = a;
      }
    }
    if (!obs.legal[bestA]) throw new Error(`Fail-closed: selected illegal action ${bestA}`);
    return bestA;
  }

  function topKRepairs(obs, k = 3) {
    const n = obs.last_report.length;
    const q = scoreAll(obs);
    const cands = [];
    for (let i = 0; i < n; i++) {
      const s = q[1 + n + i];
      if (Number.isFinite(s)) cands.push({ i, s });
    }
    cands.sort((a, b) => b.s - a.s || a.i - b.i);
    return cands.slice(0, k).map((c) => c.i);
  }

  return Object.freeze({
    version: manifest.version,
    weightsSha256: wSha,
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
    selectAction,
    topKRepairs,
    manifest: Object.freeze(manifest),
  });
}
