/**
 * Sentinel Grid Cinema Grid — Pluggable Video Renderer Adapter (`video-renderer.mjs`)
 * ====================================================================================
 * Unified, local-first, opt-in video rendering interface taking Cinema Grid / Transform
 * Milo shot plans + optional Three.js start/end keyframe PNGs and routing to:
 *   1. `local-threejs` (DEFAULT — offline, instant, zero uploads)
 *   2. `wan-2.2-5b`    (Open-weights Apache-2.0 via local/Colab Diffusers or ComfyUI worker)
 *   3. `ltx-2.5`       (Open-weights native synchronized audio+video via local/Colab worker)
 *   4. `kling-4.5`     (Opt-in cloud API — requires explicit `authorizedCloudUpload: true` + API keys)
 *
 * Strictly preserves R0 advisory & privacy boundaries: NEVER silently uploads keyframes
 * or private prompts to any external cloud service.
 */
import {renderPrompt} from '../medallion-creator/public/cinema-profile.js';
import { createHash, createHmac } from 'node:crypto';
import { parseMotionBrickFromPrompt, evaluateMotionBrick } from './motion-bricks.mjs';
import { simulateCinemaPhysics } from './jolt-physics-world.mjs';

export const VIDEO_RENDERER_VERSION = '0.1.0';

export const VIDEO_PROVIDERS = Object.freeze({
  'local-threejs': Object.freeze({
    id: 'local-threejs',
    name: 'Local Three.js Real-Time Stage',
    kind: 'local-offline',
    license: 'MIT',
    nativeAudio: false,
    supportsKeyframes: true,
    maxDurationSec: 60,
    resolutions: ['480p', '720p', '1080p'],
    requiresCloudAuthorization: false,
  }),
  'wan-2.2-5b': Object.freeze({
    id: 'wan-2.2-5b',
    name: 'Wan 2.2 5B (Open-Weights)',
    kind: 'open-weights-worker',
    license: 'Apache-2.0',
    nativeAudio: false,
    supportsKeyframes: true,
    maxDurationSec: 10,
    resolutions: ['480p', '720p'],
    requiresCloudAuthorization: false,
    defaultEndpointEnv: 'WAN22_WORKER_URL',
    defaultEndpoint: 'http://127.0.0.1:8188/api/wan22/generate',
  }),
  'ltx-2.5': Object.freeze({
    id: 'ltx-2.5',
    name: 'LTX-2.5 (Open-Weights Native Audio+Video)',
    kind: 'open-weights-worker',
    license: 'LTX-Community (<$10M ARR free)',
    nativeAudio: true,
    supportsKeyframes: true,
    maxDurationSec: 20,
    resolutions: ['480p', '720p', '1080p'],
    requiresCloudAuthorization: false,
    defaultEndpointEnv: 'LTX25_WORKER_URL',
    defaultEndpoint: 'http://127.0.0.1:8189/api/ltx25/generate',
  }),
  'kling-4.5': Object.freeze({
    id: 'kling-4.5',
    name: 'Kling 4.5 Preview API (Cloud Opt-In)',
    kind: 'cloud-api',
    license: 'Proprietary Commercial API',
    nativeAudio: true,
    supportsKeyframes: true,
    maxDurationSec: 45,
    resolutions: ['480p', '1080p'],
    requiresCloudAuthorization: true,
    defaultEndpointEnv: 'KLING_API_URL',
    defaultEndpoint: 'https://api.klingai.com/v1/videos/image2video',
  }),
});

export function listVideoProviders(env = process.env) {
  return Object.values(VIDEO_PROVIDERS).map((p) => {
    let configured = true;
    if (p.id === 'kling-4.5') {
      configured = Boolean(env.KLING_ACCESS_KEY && env.KLING_SECRET_KEY);
    } else if (p.defaultEndpointEnv) {
      configured = Boolean(env[p.defaultEndpointEnv]);
    }
    return { ...p, configured };
  });
}

function makeKlingJwt(accessKey, secretKey) {
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const header = b64u({ alg: 'HS256', typ: 'JWT' });
  const payload = b64u({ iss: accessKey, exp: now + 1800, nbf: now - 5 });
  const sig = createHmac('sha256', secretKey).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

/**
 * Validates and dispatches a Cinema Grid / Transform Milo video render request.
 */
export async function renderCinemaVideo({
  provider = 'local-threejs',
  prompt,
  motionBrick = null,
  joltPhysics = null,
  startKeyframePngBase64 = null,
  endKeyframePngBase64 = null,
  durationSec = 5,
  aspectRatio = '16:9',
  mode = 'draft-480p', // 'draft-480p' | 'precision-1080p'
  nativeAudio = false,
  seed = 42,
  authorizedCloudUpload = false,
  endpoint = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = 120000,
} = {}) {
  const spec = VIDEO_PROVIDERS[provider];
  if (!spec) {
    return { ok: false, error: `Unknown video provider "${provider}". Allowed: ${Object.keys(VIDEO_PROVIDERS).join(', ')}` };
  }
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt || cleanPrompt.length > 4000) {
    return { ok: false, provider, error: 'Prompt must be 1..4000 characters.' };
  }
  const directedPrompt = renderPrompt(cleanPrompt);
  const clampedDuration = Math.max(3, Math.min(spec.maxDurationSec, Math.round(Number(durationSec) || 5)));
  const resolution = mode === 'precision-1080p' && spec.resolutions.includes('1080p') ? '1080p' : '480p';
  const promptSha256 = createHash('sha256').update(directedPrompt).digest('hex');
  const resolvedBrick = motionBrick || parseMotionBrickFromPrompt(cleanPrompt, { seed });
  const brickTelemetry = resolvedBrick
    ? {
        ...resolvedBrick,
        sampleStart: evaluateMotionBrick(resolvedBrick, 0).slice(0, 3).map((x) => x.position),
        sampleMid: evaluateMotionBrick(resolvedBrick, clampedDuration / 2).slice(0, 3).map((x) => x.position),
      }
    : null;
  const joltSim = joltPhysics ? await simulateCinemaPhysics(joltPhysics) : null;

  // 1. Default Offline Local Three.js Stage (zero network traffic)
  if (provider === 'local-threejs') {
    return {
      ok: true,
      provider,
      kind: spec.kind,
      license: spec.license,
      resolution,
      durationSec: clampedDuration,
      aspectRatio,
      nativeAudio: false,
      uploadedToCloud: false,
      promptSha256,
      motionBrick: brickTelemetry,
      joltPhysics: joltSim,
      renderPlan: {
        engine: 'threejs-webgl-local',
        prompt: directedPrompt,
        motionBrick: resolvedBrick,
        joltPhysics: joltSim,
        hasStartKeyframe: Boolean(startKeyframePngBase64),
        hasEndKeyframe: Boolean(endKeyframePngBase64),
        seed,
      },
    };
  }

  // 2. Strict Opt-In Privacy Gate for Cloud Providers (Kling 4.5)
  if (spec.requiresCloudAuthorization) {
    if (authorizedCloudUpload !== true) {
      return {
        ok: false,
        provider,
        blockedByPolicy: 'EXPLICIT_CLOUD_AUTHORIZATION_REQUIRED',
        uploadedToCloud: false,
        error: `Cloud provider "${provider}" requires explicit user confirmation (authorizedCloudUpload: true). Your prompt and keyframes stayed on this device.`,
      };
    }
    const ak = env.KLING_ACCESS_KEY;
    const sk = env.KLING_SECRET_KEY;
    if (!ak || !sk) {
      return {
        ok: false,
        provider,
        blockedByPolicy: 'MISSING_API_CREDENTIALS',
        uploadedToCloud: false,
        error: 'Set KLING_ACCESS_KEY and KLING_SECRET_KEY in your local environment to use Kling 4.5, or switch to local-threejs / wan-2.2-5b / ltx-2.5.',
      };
    }
    const url = endpoint || env[spec.defaultEndpointEnv] || spec.defaultEndpoint;
    const body = {
      model_name: 'kling-v4-5',
      prompt: directedPrompt,
      duration: String(clampedDuration),
      aspect_ratio: aspectRatio,
      mode: mode === 'precision-1080p' ? 'pro' : 'std',
      audio: Boolean(nativeAudio),
      ...(startKeyframePngBase64 ? { image: startKeyframePngBase64 } : {}),
      ...(endKeyframePngBase64 ? { image_tail: endKeyframePngBase64 } : {}),
    };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        signal: ac.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${makeKlingJwt(ak, sk)}`,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, provider, httpStatus: res.status, error: data.message || `Kling API HTTP ${res.status}`, uploadedToCloud: true };
      }
      return {
        ok: true,
        provider,
        kind: spec.kind,
        resolution,
        durationSec: clampedDuration,
        aspectRatio,
        nativeAudio: Boolean(nativeAudio),
        uploadedToCloud: true,
        promptSha256,
        taskId: data.data?.task_id || data.task_id || null,
        videoUrl: data.data?.video_url || data.video_url || null,
        raw: data,
      };
    } catch (err) {
      return { ok: false, provider, error: err.name === 'AbortError' ? 'Kling API timeout' : err.message, uploadedToCloud: true };
    } finally {
      clearTimeout(timer);
    }
  }

  // 3. Open-Weights Self-Hosted / Colab GPU Worker (`wan-2.2-5b` or `ltx-2.5`)
  const workerUrl = endpoint || env[spec.defaultEndpointEnv] || spec.defaultEndpoint;
  const payload = {
    model: provider,
    prompt: directedPrompt,
    durationSec: clampedDuration,
    aspectRatio,
    resolution,
    motionBrick: brickTelemetry,
    nativeAudio: spec.nativeAudio ? Boolean(nativeAudio) : false,
    seed,
    startKeyframePngBase64,
    endKeyframePngBase64,
  };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(workerUrl, {
      method: 'POST',
      signal: ac.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, provider, httpStatus: res.status, error: data.error || `Worker HTTP ${res.status}` };
    }
    return {
      ok: true,
      provider,
      kind: spec.kind,
      license: spec.license,
      resolution,
      durationSec: clampedDuration,
      aspectRatio,
      nativeAudio: payload.nativeAudio,
      uploadedToCloud: false,
      promptSha256,
      videoPath: data.videoPath || null,
      videoUrl: data.videoUrl || null,
      elapsedSec: data.elapsedSec ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      error: `Open-weights worker unavailable at ${workerUrl}: ${err.message}. Start the Colab GPU notebook or local worker, or use provider="local-threejs".`,
    };
  } finally {
    clearTimeout(timer);
  }
}
