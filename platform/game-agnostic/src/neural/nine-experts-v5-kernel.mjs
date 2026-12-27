/**
 * Sentinel Grid — nine-experts-v5 Zero-Dependency Node 22 Neural-Hybrid Runtime
 *
 * Supports both per-channel symmetric INT8 quantized weights (~4x smaller) and float32
 * weights for UniversalGraphTransformerV5 + 8-Head Epistemic Uncertainty Selective Arbiter.
 *
 * Strictly advisory (R0): never dispatches live actions or mutates world state.
 * When epistemic uncertainty exceeds threshold, deterministically delegates to fallback (nine-experts-v4 / Prime).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);

function geluTanh(x) {
  return 0.5 * x * (1 + Math.tanh(SQRT_2_OVER_PI * (x + 0.044715 * x * x * x)));
}

function decodeMatrix(entry) {
  if (entry && typeof entry === 'object' && !Array.isArray(entry) && Array.isArray(entry.q)) {
    const { q, s } = entry;
    const rows = q.length;
    const cols = q[0].length;
    const out = new Array(rows);
    for (let r = 0; r < rows; r++) {
      const row = new Float32Array(cols);
      const qr = q[r];
      const sr = s[r];
      for (let c = 0; c < cols; c++) row[c] = qr[c] * sr;
      out[r] = row;
    }
    return out;
  }
  return entry.map((r) => Float32Array.from(r));
}

function decodeVector(entry) {
  return Float32Array.from(entry);
}

function linearRow(vec, weight, bias) {
  const outDim = bias.length;
  const inDim = vec.length;
  const out = new Float64Array(outDim);
  for (let o = 0; o < outDim; o++) {
    const wRow = weight[o];
    let sum = bias[o];
    for (let i = 0; i < inDim; i++) sum += vec[i] * wRow[i];
    out[o] = sum;
  }
  return out;
}

function layerNormRow(vec, weight, bias, eps = 1e-5) {
  const n = vec.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += vec[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    const d = vec[i] - mean;
    variance += d * d;
  }
  const invStd = 1 / Math.sqrt(variance / n + eps);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = (vec[i] - mean) * invStd * weight[i] + bias[i];
  return out;
}

export function loadNineExpertsV5(weightsPath) {
  const raw = readFileSync(weightsPath, 'utf8');
  const weightsSha256 = createHash('sha256').update(raw).digest('hex');
  const doc = JSON.parse(raw);
  const cfg = doc.config;
  const rawSd = doc.state_dict;

  const dModel = cfg.d_model;
  const nHeads = cfg.n_heads;
  const dHead = dModel / nHeads;
  const scale = 1 / Math.sqrt(dHead);
  const nLayers = cfg.n_layers;
  const immSkip = Number(rawSd.imm_skip);

  // Pre-decode all matrices once on load (dequantizes int8 -> Float32Array in <5ms)
  const in1W = decodeMatrix(rawSd['in1.weight']);
  const in1B = decodeVector(rawSd['in1.bias']);
  const in2W = decodeMatrix(rawSd['in2.weight']);
  const in2B = decodeVector(rawSd['in2.bias']);
  const lnOutW = decodeVector(rawSd['ln_out.weight']);
  const lnOutB = decodeVector(rawSd['ln_out.bias']);
  const actW = decodeMatrix(rawSd['action_head.weight']);
  const actB = decodeVector(rawSd['action_head.bias']);
  const valW = decodeMatrix(rawSd['value_ensemble.weight']);
  const valB = decodeVector(rawSd['value_ensemble.bias']);

  const layers = Array.from({ length: nLayers }, (_, l) => {
    const p = `blocks.${l}`;
    return {
      ln1W: decodeVector(rawSd[`${p}.ln1.weight`]),
      ln1B: decodeVector(rawSd[`${p}.ln1.bias`]),
      qkvW: decodeMatrix(rawSd[`${p}.qkv.weight`]),
      qkvB: decodeVector(rawSd[`${p}.qkv.bias`]),
      edgeW: decodeMatrix(rawSd[`${p}.edge_proj.weight`]),
      edgeB: decodeVector(rawSd[`${p}.edge_proj.bias`]),
      outW: decodeMatrix(rawSd[`${p}.out_proj.weight`]),
      outB: decodeVector(rawSd[`${p}.out_proj.bias`]),
      ln2W: decodeVector(rawSd[`${p}.ln2.weight`]),
      ln2B: decodeVector(rawSd[`${p}.ln2.bias`]),
      ff1W: decodeMatrix(rawSd[`${p}.ff1.weight`]),
      ff1B: decodeVector(rawSd[`${p}.ff1.bias`]),
      ff2W: decodeMatrix(rawSd[`${p}.ff2.weight`]),
      ff2B: decodeVector(rawSd[`${p}.ff2.bias`]),
    };
  });

  function forwardBlock(x, edgeFeats, padMask, L) {
    const M = x.length;
    const qkv = new Array(M);
    for (let m = 0; m < M; m++) {
      const h = layerNormRow(x[m], L.ln1W, L.ln1B);
      qkv[m] = linearRow(h, L.qkvW, L.qkvB);
    }

    const attnOut = Array.from({ length: M }, () => new Float64Array(dModel));
    for (let head = 0; head < nHeads; head++) {
      const qOff = head * dHead;
      const kOff = dModel + head * dHead;
      const vOff = 2 * dModel + head * dHead;
      const eWRow = L.edgeW[head];
      const eBiasHead = L.edgeB[head];

      for (let i = 0; i < M; i++) {
        const qi = qkv[i];
        const logits = new Float64Array(M);
        let maxLogit = -Infinity;
        for (let j = 0; j < M; j++) {
          if (!padMask[j]) {
            logits[j] = -1e9;
          } else {
            const kj = qkv[j];
            let dot = 0;
            for (let d = 0; d < dHead; d++) dot += qi[qOff + d] * kj[kOff + d];
            const ef = edgeFeats[i][j];
            let eb = eBiasHead;
            for (let e = 0; e < ef.length; e++) eb += ef[e] * eWRow[e];
            logits[j] = dot * scale + eb;
          }
          if (logits[j] > maxLogit) maxLogit = logits[j];
        }

        let denom = 0;
        const probs = new Float64Array(M);
        for (let j = 0; j < M; j++) {
          const ex = Math.exp(logits[j] - maxLogit);
          probs[j] = ex;
          denom += ex;
        }
        const invDenom = 1 / denom;

        const outRow = attnOut[i];
        for (let j = 0; j < M; j++) {
          const w = probs[j] * invDenom;
          const vj = qkv[j];
          for (let d = 0; d < dHead; d++) outRow[qOff + d] += w * vj[vOff + d];
        }
      }
    }

    const next = new Array(M);
    for (let m = 0; m < M; m++) {
      const proj = linearRow(attnOut[m], L.outW, L.outB);
      const x1 = new Float64Array(dModel);
      for (let d = 0; d < dModel; d++) x1[d] = x[m][d] + proj[d];
      const h2 = layerNormRow(x1, L.ln2W, L.ln2B);
      const ff1 = linearRow(h2, L.ff1W, L.ff1B);
      for (let d = 0; d < ff1.length; d++) ff1[d] = geluTanh(ff1[d]);
      const ff2 = linearRow(ff1, L.ff2W, L.ff2B);
      const x2 = new Float64Array(dModel);
      for (let d = 0; d < dModel; d++) x2[d] = x1[d] + ff2[d];
      next[m] = x2;
    }
    return next;
  }

  function infer({ nodeFeats, edgeFeats, padMask, actionMask, kStd = 0.5, uncertaintyThreshold = 0.25, fallbackAction = null }) {
    const M = nodeFeats.length;
    let x = new Array(M);
    for (let m = 0; m < M; m++) {
      const h1 = linearRow(nodeFeats[m], in1W, in1B);
      for (let d = 0; d < h1.length; d++) h1[d] = geluTanh(h1[d]);
      x[m] = linearRow(h1, in2W, in2B);
    }
    for (let l = 0; l < nLayers; l++) x = forwardBlock(x, edgeFeats, padMask, layers[l]);

    const scores = new Array(M);
    const pooled = new Float64Array(dModel);
    let validCount = 0;
    let bestAction = -1;
    let bestScore = -Infinity;

    for (let m = 0; m < M; m++) {
      const h = layerNormRow(x[m], lnOutW, lnOutB);
      if (padMask[m]) {
        validCount += 1;
        for (let d = 0; d < dModel; d++) pooled[d] += h[d];
      }
      if (!actionMask[m]) {
        scores[m] = -1e9;
      } else {
        const sc = linearRow(h, actW, actB)[0] + immSkip * nodeFeats[m][12];
        scores[m] = sc;
        if (sc > bestScore) {
          bestScore = sc;
          bestAction = m;
        }
      }
    }

    const denom = Math.max(1, validCount);
    for (let d = 0; d < dModel; d++) pooled[d] /= denom;
    const valueHeads = Array.from(linearRow(pooled, valW, valB));
    const meanValue = valueHeads.reduce((a, b) => a + b, 0) / valueHeads.length;
    const variance = valueHeads.reduce((a, v) => a + (v - meanValue) ** 2, 0) / valueHeads.length;
    const epistemicStd = Math.sqrt(variance);
    const lcbValue = meanValue - kStd * epistemicStd;
    const delegatedToFallback = fallbackAction !== null && epistemicStd > uncertaintyThreshold;

    return {
      engine: 'nine-experts-v5-neural-hybrid',
      quantization: doc.quantization ?? 'float32',
      neuralAction: bestAction,
      selectedAction: delegatedToFallback ? fallbackAction : bestAction,
      delegatedToFallback,
      scores,
      valueHeads,
      meanValue,
      epistemicStd,
      lcbValue,
      authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
    };
  }

  return Object.freeze({
    version: 'nine-experts-v5',
    quantization: doc.quantization ?? 'float32',
    weightsSha256,
    weightsBytes: raw.length,
    config: Object.freeze({ ...cfg }),
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
    infer,
  });
}
