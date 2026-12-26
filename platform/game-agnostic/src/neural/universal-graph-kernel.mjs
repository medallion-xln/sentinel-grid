/**
 * Sentinel Grid — Zero-Dependency Node 22 ESM Universal Graph Transformer Kernel (v3)
 *
 * Pure JavaScript forward pass for `UniversalGraphTransformerV3` + 8-Head Epistemic
 * Uncertainty Value Ensemble Selective Arbiter.
 *
 * Strictly advisory (R0): never dispatches live actions or mutates world state.
 * Exact numerical parity with PyTorch (tanh-approx GELU, LayerNorm eps=1e-5, edge-biased MHA).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);

function geluTanh(x) {
  return 0.5 * x * (1 + Math.tanh(SQRT_2_OVER_PI * (x + 0.044715 * x * x * x)));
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
  for (let i = 0; i < n; i++) {
    out[i] = (vec[i] - mean) * invStd * weight[i] + bias[i];
  }
  return out;
}

export function loadUniversalNeuralKernel(weightsPath) {
  const raw = readFileSync(weightsPath, 'utf8');
  const weightsSha256 = createHash('sha256').update(raw).digest('hex');
  const doc = JSON.parse(raw);
  const cfg = doc.config;
  const sd = doc.state_dict;

  const dModel = cfg.d_model;
  const nHeads = cfg.n_heads;
  const dHead = dModel / nHeads;
  const scale = 1 / Math.sqrt(dHead);
  const nLayers = cfg.n_layers;
  const immSkip = Number(sd.imm_skip);

  function forwardBlock(x, edgeFeats, padMask, layerIdx) {
    const M = x.length;
    const p = `blocks.${layerIdx}`;
    const h = new Array(M);
    const qkv = new Array(M);
    for (let m = 0; m < M; m++) {
      h[m] = layerNormRow(x[m], sd[`${p}.ln1.weight`], sd[`${p}.ln1.bias`]);
      qkv[m] = linearRow(h[m], sd[`${p}.qkv.weight`], sd[`${p}.qkv.bias`]);
    }

    const eW = sd[`${p}.edge_proj.weight`];
    const eB = sd[`${p}.edge_proj.bias`];
    const attnOut = Array.from({ length: M }, () => new Float64Array(dModel));

    for (let head = 0; head < nHeads; head++) {
      const qOff = head * dHead;
      const kOff = dModel + head * dHead;
      const vOff = 2 * dModel + head * dHead;
      const eWRow = eW[head];
      const eBiasHead = eB[head];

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
          for (let d = 0; d < dHead; d++) {
            outRow[qOff + d] += w * vj[vOff + d];
          }
        }
      }
    }

    const next = new Array(M);
    for (let m = 0; m < M; m++) {
      const proj = linearRow(attnOut[m], sd[`${p}.out_proj.weight`], sd[`${p}.out_proj.bias`]);
      const x1 = new Float64Array(dModel);
      for (let d = 0; d < dModel; d++) x1[d] = x[m][d] + proj[d];
      const h2 = layerNormRow(x1, sd[`${p}.ln2.weight`], sd[`${p}.ln2.bias`]);
      const ff1 = linearRow(h2, sd[`${p}.ff1.weight`], sd[`${p}.ff1.bias`]);
      for (let d = 0; d < ff1.length; d++) ff1[d] = geluTanh(ff1[d]);
      const ff2 = linearRow(ff1, sd[`${p}.ff2.weight`], sd[`${p}.ff2.bias`]);
      const x2 = new Float64Array(dModel);
      for (let d = 0; d < dModel; d++) x2[d] = x1[d] + ff2[d];
      next[m] = x2;
    }
    return next;
  }

  function infer({ nodeFeats, edgeFeats, padMask, actionMask, kStd = 0.5, margin = 0.0 }) {
    const M = nodeFeats.length;
    let x = new Array(M);
    for (let m = 0; m < M; m++) {
      const h1 = linearRow(nodeFeats[m], sd['in1.weight'], sd['in1.bias']);
      for (let d = 0; d < h1.length; d++) h1[d] = geluTanh(h1[d]);
      x[m] = linearRow(h1, sd['in2.weight'], sd['in2.bias']);
    }
    for (let l = 0; l < nLayers; l++) {
      x = forwardBlock(x, edgeFeats, padMask, l);
    }

    const scores = new Array(M);
    const pooled = new Float64Array(dModel);
    let validCount = 0;
    let bestAction = -1;
    let bestScore = -Infinity;

    for (let m = 0; m < M; m++) {
      const h = layerNormRow(x[m], sd['ln_out.weight'], sd['ln_out.bias']);
      if (padMask[m]) {
        validCount += 1;
        for (let d = 0; d < dModel; d++) pooled[d] += h[d];
      }
      if (!actionMask[m]) {
        scores[m] = -1e9;
      } else {
        const raw = linearRow(h, sd['action_head.weight'], sd['action_head.bias'])[0];
        const sc = raw + immSkip * nodeFeats[m][12];
        scores[m] = sc;
        if (sc > bestScore) {
          bestScore = sc;
          bestAction = m;
        }
      }
    }

    const denom = Math.max(1, validCount);
    for (let d = 0; d < dModel; d++) pooled[d] /= denom;
    const valueHeads = Array.from(linearRow(pooled, sd['value_ensemble.weight'], sd['value_ensemble.bias']));
    const meanValue = valueHeads.reduce((a, b) => a + b, 0) / valueHeads.length;
    const variance = valueHeads.reduce((a, v) => a + (v - meanValue) ** 2, 0) / valueHeads.length;
    const epistemicStd = Math.sqrt(variance);
    const lcbValue = meanValue - kStd * epistemicStd;
    const delegateToSearch = epistemicStd > 0.15 || lcbValue < margin;

    return {
      selectedAction: bestAction,
      scores,
      valueHeads,
      meanValue,
      epistemicStd,
      lcbValue,
      delegateToSearch,
      authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
    };
  }

  return Object.freeze({
    version: 'universal-graph-transformer-v3-js',
    weightsSha256,
    config: Object.freeze({ ...cfg }),
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
    infer,
  });
}
