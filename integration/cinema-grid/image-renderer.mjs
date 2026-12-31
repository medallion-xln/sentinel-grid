/**
 * Sentinel Grid Cinema Grid — Pluggable Alibaba Image Generator Adapter (`image-renderer.mjs`)
 * ============================================================================================
 * Integrates Alibaba's open-weights & DashScope image generation family into Cinema Grid:
 *   - `qwen-image`           : Alibaba `Qwen/Qwen-Image` (Apache-2.0 open weights, local/Colab Diffusers worker)
 *   - `qwen-image-edit`      : Alibaba `Qwen/Qwen-Image-Edit` (Apache-2.0 instruction-based keyframe editor)
 *   - `alibaba-wanx-cloud`   : Alibaba Cloud DashScope `wanx2.1-t2i-turbo` / `wanx2.1-t2i-plus` (strictly opt-in cloud)
 *   - `local-procedural-still`: Deterministic offline SVG/storyboard fallback (zero cloud uploads)
 *
 * PRIVACY & SAFETY BOUNDARY:
 *   - Zero cloud uploads by default. `alibaba-wanx-cloud` is strictly blocked unless BOTH
 *     `authorizedCloudUpload === true` AND `env.DASHSCOPE_API_KEY` are explicitly supplied.
 *   - Generated stills can be fed straight into `renderCinemaVideo({ startKeyframePngBase64 })`
 *     for seamless Alibaba `Qwen-Image` -> `Wan 2.2 5B` / `LTX-2.5` keyframe-to-video pipelines.
 */

import { createHash } from 'node:crypto';

export const ALIBABA_IMAGE_PROVIDERS = Object.freeze({
  'qwen-image': {
    id: 'qwen-image',
    vendor: 'Alibaba Qwen',
    modelId: 'Qwen/Qwen-Image',
    license: 'Apache-2.0',
    mode: 'open-weights-worker',
    maxResolution: 2048,
    supportsTextRendering: true,
    supportsEditing: false,
    requiresCloudConsent: false,
    workerEnvVar: 'QWEN_IMAGE_WORKER_URL',
  },
  'qwen-image-edit': {
    id: 'qwen-image-edit',
    vendor: 'Alibaba Qwen',
    modelId: 'Qwen/Qwen-Image-Edit',
    license: 'Apache-2.0',
    mode: 'open-weights-worker',
    maxResolution: 2048,
    supportsTextRendering: true,
    supportsEditing: true,
    requiresCloudConsent: false,
    workerEnvVar: 'QWEN_IMAGE_WORKER_URL',
  },
  'alibaba-wanx-cloud': {
    id: 'alibaba-wanx-cloud',
    vendor: 'Alibaba Cloud DashScope',
    modelId: 'wanx2.1-t2i-turbo',
    license: 'Proprietary Cloud API (opt-in)',
    mode: 'cloud-api',
    maxResolution: 1440,
    supportsTextRendering: true,
    supportsEditing: false,
    requiresCloudConsent: true,
    workerEnvVar: 'DASHSCOPE_API_KEY',
  },
  'local-procedural-still': {
    id: 'local-procedural-still',
    vendor: 'Sentinel Grid Local',
    modelId: 'cinema-procedural-storyboard-v1',
    license: 'Local Built-in',
    mode: 'local-offline',
    maxResolution: 1280,
    supportsTextRendering: true,
    supportsEditing: false,
    requiresCloudConsent: false,
    workerEnvVar: null,
  },
});

const DASHSCOPE_T2I_URL = 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/text2image/image-synthesis';

export function listImageProviders(env = process.env) {
  return Object.values(ALIBABA_IMAGE_PROVIDERS).map((p) => ({
    ...p,
    configured: p.mode === 'local-offline' ? true : Boolean(p.workerEnvVar && env[p.workerEnvVar]),
  }));
}

function clampDim(n, max = 2048) {
  const v = Math.round((Number(n) || 1024) / 64) * 64;
  return Math.max(512, Math.min(max, v));
}

function buildCinemaImagePrompt(rawPrompt) {
  const base = String(rawPrompt || '').trim();
  const guide = 'cinematic composition, physically based materials, natural atmospheric lighting, sharp focus';
  return base.toLowerCase().includes('cinematic') ? base : `${base}. ${guide}`;
}

function buildOfflineStoryboardSvg({ prompt, width, height, seed }) {
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hash = createHash('sha256').update(`${prompt}:${seed}`).digest('hex').slice(0, 12);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0b1020"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#bg)"/>` +
    `<rect x="36" y="36" width="${width - 72}" height="${height - 72}" rx="18" fill="none" stroke="#f9c94c" stroke-opacity="0.45" stroke-width="2"/>` +
    `<text x="64" y="92" fill="#f9c94c" font-family="system-ui,sans-serif" font-size="22" font-weight="700">CINEMA GRID · LOCAL PROCEDURAL STORYBOARD (${hash})</text>` +
    `<text x="64" y="136" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="18">${esc(String(prompt || '').slice(0, 92))}</text>` +
    `<text x="64" y="${height - 64}" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="14">Configure QWEN_IMAGE_WORKER_URL for Alibaba Qwen/Qwen-Image (Apache-2.0) GPU stills.</text>` +
    `</svg>`;
  return Buffer.from(svg, 'utf8').toString('base64');
}

/**
 * Generates or edits a Cinema Grid keyframe still using Alibaba Qwen-Image / Wanx
 * (or deterministic local storyboard fallback when offline).
 */
export async function renderCinemaImage({
  provider = 'qwen-image',
  prompt = '',
  negativePrompt = '',
  referenceImageBase64 = null,
  width = 1024,
  height = 576,
  steps = 28,
  guidanceScale = 4.0,
  seed = 42,
  authorizedCloudUpload = false,
  allowOfflineFallback = false,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const spec = ALIBABA_IMAGE_PROVIDERS[provider];
  if (!spec) {
    return { ok: false, error: `Unknown Cinema image provider: ${provider}` };
  }
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    return { ok: false, error: 'Image prompt is required.' };
  }
  const w = clampDim(width, spec.maxResolution);
  const h = clampDim(height, spec.maxResolution);
  const styledPrompt = buildCinemaImagePrompt(cleanPrompt);
  const requestHash = createHash('sha256').update(JSON.stringify({ provider, styledPrompt, w, h, seed })).digest('hex').slice(0, 16);

  // 1. Local offline procedural storyboard
  if (provider === 'local-procedural-still') {
    return {
      ok: true,
      provider: spec.id,
      modelId: spec.modelId,
      license: spec.license,
      provenance: 'local-procedural-still',
      cloudUploadOccurred: false,
      width: w,
      height: h,
      seed,
      requestHash,
      mimeType: 'image/svg+xml',
      imageBase64: buildOfflineStoryboardSvg({ prompt: cleanPrompt, width: w, height: h, seed }),
      promptUsed: styledPrompt,
    };
  }

  // 2. Alibaba Open-Weights Qwen-Image / Qwen-Image-Edit (local or Colab GPU worker)
  if (provider === 'qwen-image' || provider === 'qwen-image-edit') {
    if (provider === 'qwen-image-edit' && !referenceImageBase64) {
      return { ok: false, error: 'qwen-image-edit requires referenceImageBase64.' };
    }
    const workerUrl = env.QWEN_IMAGE_WORKER_URL;
    if (!workerUrl) {
      if (allowOfflineFallback) {
        return {
          ok: true,
          provider: spec.id,
          modelId: spec.modelId,
          license: spec.license,
          provenance: 'offline-fallback-storyboard',
          warning: 'QWEN_IMAGE_WORKER_URL not configured; returned deterministic local storyboard.',
          cloudUploadOccurred: false,
          width: w,
          height: h,
          seed,
          requestHash,
          mimeType: 'image/svg+xml',
          imageBase64: buildOfflineStoryboardSvg({ prompt: cleanPrompt, width: w, height: h, seed }),
          promptUsed: styledPrompt,
        };
      }
      return {
        ok: false,
        provider: spec.id,
        modelId: spec.modelId,
        error: 'Alibaba Qwen-Image GPU worker not configured. Set QWEN_IMAGE_WORKER_URL (see notebooks/cinema-image-alibaba-qwen/Sentinel_Cinema_Qwen_Image_Colab.ipynb).',
      };
    }

    const endpoint = `${workerUrl.replace(/\/+$/, '')}/${provider === 'qwen-image-edit' ? 'edit' : 'generate'}`;
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model_id: spec.modelId,
        prompt: styledPrompt,
        negative_prompt: negativePrompt,
        reference_image_base64: referenceImageBase64,
        width: w,
        height: h,
        num_inference_steps: Math.max(4, Math.min(60, Number(steps) || 28)),
        true_cfg_scale: Math.max(1.0, Math.min(12.0, Number(guidanceScale) || 4.0)),
        seed,
      }),
    });
    if (!res.ok) {
      return { ok: false, provider: spec.id, error: `Qwen-Image worker HTTP ${res.status}` };
    }
    const data = await res.json();
    return {
      ok: true,
      provider: spec.id,
      modelId: spec.modelId,
      license: spec.license,
      provenance: 'alibaba-qwen-image-worker',
      cloudUploadOccurred: false,
      width: data.width || w,
      height: data.height || h,
      seed,
      requestHash,
      mimeType: data.mime_type || 'image/png',
      imageBase64: data.image_base64 || data.png_base64 || null,
      promptUsed: styledPrompt,
    };
  }

  // 3. Alibaba Cloud DashScope Wanx (strictly opt-in cloud consent + API key)
  if (provider === 'alibaba-wanx-cloud') {
    if (authorizedCloudUpload !== true) {
      return {
        ok: false,
        provider: spec.id,
        error: 'Cloud upload blocked: alibaba-wanx-cloud requires explicit authorizedCloudUpload=true.',
      };
    }
    const apiKey = env.DASHSCOPE_API_KEY;
    if (!apiKey) {
      return {
        ok: false,
        provider: spec.id,
        error: 'Alibaba DashScope API key missing. Set DASHSCOPE_API_KEY to use alibaba-wanx-cloud.',
      };
    }
    const dashModel = env.DASHSCOPE_IMAGE_MODEL || spec.modelId;
    const res = await fetchImpl(env.DASHSCOPE_API_URL || DASHSCOPE_T2I_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'X-DashScope-Async': 'enable',
      },
      body: JSON.stringify({
        model: dashModel,
        input: { prompt: styledPrompt, negative_prompt: negativePrompt },
        parameters: { size: `${w}*${h}`, n: 1, seed },
      }),
    });
    if (!res.ok) {
      return { ok: false, provider: spec.id, error: `Alibaba DashScope HTTP ${res.status}` };
    }
    const data = await res.json();
    return {
      ok: true,
      provider: spec.id,
      modelId: dashModel,
      license: spec.license,
      provenance: 'alibaba-dashscope-cloud',
      cloudUploadOccurred: true,
      taskId: data.output?.task_id || null,
      taskStatus: data.output?.task_status || 'PENDING',
      width: w,
      height: h,
      seed,
      requestHash,
      promptUsed: styledPrompt,
    };
  }

  return { ok: false, error: `Unsupported provider: ${provider}` };
}
