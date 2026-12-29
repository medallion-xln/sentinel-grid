/**
 * Sentinel Grid — Node 22 Zero-Dependency INT8 Runtime for UGT v9 (Geometric & Physics-Informed)
 *
 * Supports 20-dim node / 8-dim edge invariant geometric & physics-informed graphs:
 *   - Node 0..13:  universal graph features (100% backward-compatible; 14-dim inputs auto-pad to 20)
 *   - Node 14..19: physical/telemetry state [Phi, dPhi/dt, d2Phi/dt2, residual, conf, margin]
 *   - Edge 0..3:   discrete relations [depends, acts_on, inhibits, amplifies] (4-dim inputs auto-pad to 8)
 *   - Edge 4..7:   invariant geometric/flux [dist r, 1/(1+r^2), dPhi, conductance/stiffness k_ij]
 *
 * Strict R0 ESM (zero external npm dependencies, pure Float32Array math).
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);

function gelu(x) {
  return 0.5 * x * (1 + Math.tanh(SQRT_2_OVER_PI * (x + 0.044715 * x * x * x)));
}

function decodeMatrix(entry) {
  if (entry && typeof entry === 'object' && Array.isArray(entry.q) && Array.isArray(entry.s)) {
    const rows = entry.q.length;
    const cols = entry.q[0].length;
    const flat = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      const qRow = entry.q[r];
      const sc = entry.s[r];
      const off = r * cols;
      for (let c = 0; c < cols; c++) flat[off + c] = qRow[c] * sc;
    }
    return { rows, cols, data: flat };
  }
  const rows = entry.length;
  const cols = entry[0].length;
  const flat = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const off = r * cols;
    for (let c = 0; c < cols; c++) flat[off + c] = entry[r][c];
  }
  return { rows, cols, data: flat };
}

function decodeVector(entry) {
  return Float32Array.from(entry);
}

function linearRow(x, w, b, out) {
  const { rows, cols, data } = w;
  for (let r = 0; r < rows; r++) {
    let acc = b[r];
    const off = r * cols;
    for (let c = 0; c < cols; c++) acc += data[off + c] * x[c];
    out[r] = acc;
  }
}

function layerNormInPlace(vec, w, b, eps = 1e-5) {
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
  for (let i = 0; i < n; i++) {
    vec[i] = (vec[i] - mean) * invStd * w[i] + b[i];
  }
}

export function loadUgtV9PhysicsKernel(weightsPath) {
  const raw = readFileSync(weightsPath, 'utf8');
  const weightsSha256 = createHash('sha256').update(raw).digest('hex');
  const doc = JSON.parse(raw);
  const cfg = doc.config;
  const sd = doc.state_dict;

  const nodeDim = cfg.node_dim;
  const edgeDim = cfg.edge_dim;
  const dModel = cfg.d_model;
  const nHeads = cfg.n_heads;
  const dHead = dModel / nHeads;
  const scale = 1 / Math.sqrt(dHead);
  const nLayers = cfg.n_layers;
  const nEnsemble = cfg.n_ensemble;
  const nThink = cfg.n_think || 1;
  const thinkEmb = Array.isArray(sd.think_emb) ? sd.think_emb.map((r) => decodeVector(r)) : null;
  const thinkGate = sd.think_gate !== undefined ? 1 / (1 + Math.exp(-Number(sd.think_gate))) : 0;

  const in0W = decodeMatrix(sd['node_in.0.weight']);
  const in0B = decodeVector(sd['node_in.0.bias']);
  const in2W = decodeMatrix(sd['node_in.2.weight']);
  const in2B = decodeVector(sd['node_in.2.bias']);

  const blocks = Array.from({ length: nLayers }, (_, l) => {
    const p = `blocks.${l}`;
    return {
      qW: decodeMatrix(sd[`${p}.q_proj.weight`]),
      qB: decodeVector(sd[`${p}.q_proj.bias`]),
      kW: decodeMatrix(sd[`${p}.k_proj.weight`]),
      kB: decodeVector(sd[`${p}.k_proj.bias`]),
      vW: decodeMatrix(sd[`${p}.v_proj.weight`]),
      vB: decodeVector(sd[`${p}.v_proj.bias`]),
      oW: decodeMatrix(sd[`${p}.o_proj.weight`]),
      oB: decodeVector(sd[`${p}.o_proj.bias`]),
      ebW: decodeMatrix(sd[`${p}.edge_bias.weight`]),
      ebB: decodeVector(sd[`${p}.edge_bias.bias`]),
      n1W: decodeVector(sd[`${p}.norm1.weight`]),
      n1B: decodeVector(sd[`${p}.norm1.bias`]),
      f0W: decodeMatrix(sd[`${p}.ffn.0.weight`]),
      f0B: decodeVector(sd[`${p}.ffn.0.bias`]),
      f2W: decodeMatrix(sd[`${p}.ffn.2.weight`]),
      f2B: decodeVector(sd[`${p}.ffn.2.bias`]),
      n2W: decodeVector(sd[`${p}.norm2.weight`]),
      n2B: decodeVector(sd[`${p}.norm2.bias`]),
    };
  });

  const actW = decodeMatrix(sd['action_head.weight']);
  const actB = decodeVector(sd['action_head.bias']);
  const valHeads = Array.from({ length: nEnsemble }, (_, h) => ({
    w: decodeMatrix(sd[`value_heads.${h}.weight`]),
    b: decodeVector(sd[`value_heads.${h}.bias`]),
  }));

  function infer({ nodeFeats, edgeFeats, padMask, actionMask }) {
    const t0 = performance.now();
    const M = nodeFeats.length;
    const tmpIn = new Float32Array(nodeDim);
    const tmpH = new Float32Array(dModel);
    const tmpFfn = new Float32Array(dModel * 2);
    const tmpOut = new Float32Array(dModel);
    const tmpEb = new Float32Array(nHeads);

    // 1. Node input projection (auto-pads 14-dim legacy inputs to 20-dim)
    let x = Array.from({ length: M }, () => new Float32Array(dModel));
    for (let i = 0; i < M; i++) {
      tmpIn.fill(0);
      const src = nodeFeats[i];
      const len = Math.min(nodeDim, src.length);
      for (let c = 0; c < len; c++) tmpIn[c] = src[c];
      linearRow(tmpIn, in0W, in0B, tmpH);
      for (let d = 0; d < dModel; d++) tmpH[d] = gelu(tmpH[d]);
      linearRow(tmpH, in2W, in2B, x[i]);
    }

    // Pre-pad edge features once to Float32Array[M*M*edgeDim]
    const eFlat = new Float32Array(M * M * edgeDim);
    for (let i = 0; i < M; i++) {
      const row = edgeFeats[i];
      for (let j = 0; j < M; j++) {
        const src = row[j];
        const len = Math.min(edgeDim, src.length);
        const off = (i * M + j) * edgeDim;
        for (let c = 0; c < len; c++) eFlat[off + c] = src[c];
      }
    }

    // 2. 4 Edge-Biased Graph Transformer Blocks (with optional UGT v10 recurrent thinking passes)
    const Q = Array.from({ length: M }, () => new Float32Array(dModel));
    const K = Array.from({ length: M }, () => new Float32Array(dModel));
    const V = Array.from({ length: M }, () => new Float32Array(dModel));
    const attnBuf = new Float32Array(M);
    const eRow = new Float32Array(edgeDim);

    // Precompute edge biases per layer once (reused across recurrent thinking passes)
    const ebByLayer = Array.from({ length: nLayers }, (_, l) => {
      const blk = blocks[l];
      const ebAll = new Float32Array(M * M * nHeads);
      for (let i = 0; i < M; i++) {
        for (let j = 0; j < M; j++) {
          const eOff = (i * M + j) * edgeDim;
          for (let c = 0; c < edgeDim; c++) eRow[c] = eFlat[eOff + c];
          linearRow(eRow, blk.ebW, blk.ebB, tmpEb);
          const bOff = (i * M + j) * nHeads;
          for (let h = 0; h < nHeads; h++) ebAll[bOff + h] = tmpEb[h];
        }
      }
      return ebAll;
    });

    function runBlocksInPlace(arr) {
      for (let l = 0; l < nLayers; l++) {
        const blk = blocks[l];
        const ebAll = ebByLayer[l];
        for (let i = 0; i < M; i++) {
          linearRow(arr[i], blk.qW, blk.qB, Q[i]);
          linearRow(arr[i], blk.kW, blk.kB, K[i]);
          linearRow(arr[i], blk.vW, blk.vB, V[i]);
        }
        for (let i = 0; i < M; i++) {
          tmpH.fill(0);
          const qi = Q[i];
          for (let h = 0; h < nHeads; h++) {
            const hOff = h * dHead;
            let maxA = -1e30;
            for (let j = 0; j < M; j++) {
              if (!padMask[j]) {
                attnBuf[j] = -1e9;
                continue;
              }
              const kj = K[j];
              let dot = 0;
              for (let d = 0; d < dHead; d++) dot += qi[hOff + d] * kj[hOff + d];
              const a = dot * scale + ebAll[(i * M + j) * nHeads + h];
              attnBuf[j] = a;
              if (a > maxA) maxA = a;
            }
            let sumExp = 0;
            for (let j = 0; j < M; j++) {
              const w = Math.exp(attnBuf[j] - maxA);
              attnBuf[j] = w;
              sumExp += w;
            }
            const invSum = 1 / Math.max(sumExp, 1e-12);
            for (let j = 0; j < M; j++) {
              const w = attnBuf[j] * invSum;
              const vj = V[j];
              for (let d = 0; d < dHead; d++) tmpH[hOff + d] += w * vj[hOff + d];
            }
          }
          linearRow(tmpH, blk.oW, blk.oB, tmpOut);
          for (let d = 0; d < dModel; d++) arr[i][d] += tmpOut[d];
          layerNormInPlace(arr[i], blk.n1W, blk.n1B);

          linearRow(arr[i], blk.f0W, blk.f0B, tmpFfn);
          for (let d = 0; d < tmpFfn.length; d++) tmpFfn[d] = gelu(tmpFfn[d]);
          linearRow(tmpFfn, blk.f2W, blk.f2B, tmpOut);
          for (let d = 0; d < dModel; d++) arr[i][d] += tmpOut[d];
          layerNormInPlace(arr[i], blk.n2W, blk.n2B);
        }
      }
    }

    if (thinkEmb) {
      for (let i = 0; i < M; i++) {
        for (let d = 0; d < dModel; d++) x[i][d] += thinkEmb[0][d];
      }
    }
    runBlocksInPlace(x);

    if (thinkEmb && nThink > 1) {
      for (let t = 1; t < nThink; t++) {
        const h2 = Array.from({ length: M }, (_, i) => {
          const row = Float32Array.from(x[i]);
          for (let d = 0; d < dModel; d++) row[d] += thinkEmb[t][d];
          return row;
        });
        runBlocksInPlace(h2);
        for (let i = 0; i < M; i++) {
          for (let d = 0; d < dModel; d++) x[i][d] += thinkGate * (h2[i][d] - x[i][d]);
        }
      }
    }

    // 3. Action scores + masked argmax
    const scores = new Array(M);
    const scOut = new Float32Array(1);
    let selectedAction = -1;
    let bestScore = -1e30;
    for (let i = 0; i < M; i++) {
      if (!actionMask[i]) {
        scores[i] = -1e9;
      } else {
        linearRow(x[i], actW, actB, scOut);
        scores[i] = scOut[0];
        if (scOut[0] > bestScore) {
          bestScore = scOut[0];
          selectedAction = i;
        }
      }
    }

    // 4. Mean-pooled epistemic value ensemble
    const pooled = new Float32Array(dModel);
    let validCnt = 0;
    for (let i = 0; i < M; i++) {
      if (padMask[i]) {
        validCnt += 1;
        for (let d = 0; d < dModel; d++) pooled[d] += x[i][d];
      }
    }
    const invCnt = 1 / Math.max(1, validCnt);
    for (let d = 0; d < dModel; d++) pooled[d] *= invCnt;

    const values = new Array(nEnsemble);
    const vOut = new Float32Array(1);
    let vSum = 0;
    for (let h = 0; h < nEnsemble; h++) {
      linearRow(pooled, valHeads[h].w, valHeads[h].b, vOut);
      values[h] = vOut[0];
      vSum += vOut[0];
    }
    const epistemicMean = vSum / nEnsemble;
    let vVar = 0;
    for (let h = 0; h < nEnsemble; h++) vVar += (values[h] - epistemicMean) ** 2;
    const epistemicStd = Math.sqrt(vVar / nEnsemble);

    return {
      selectedAction,
      scores,
      values,
      epistemicMean,
      epistemicStd,
      hidden: x,
      latencyMs: performance.now() - t0,
    };
  }

  return {
    architecture: doc.architecture,
    config: cfg,
    weightsSha256,
    infer,
  };
}
