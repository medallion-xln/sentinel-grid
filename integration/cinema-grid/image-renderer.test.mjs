import test from 'node:test';
import assert from 'node:assert/strict';
import { listImageProviders, renderCinemaImage } from './image-renderer.mjs';
import { handleCinemaApi } from './cinema-api.mjs';

test('listImageProviders exposes Alibaba Qwen-Image (Apache-2.0), Qwen-Image-Edit, Wanx Cloud, and local fallback', () => {
  const providers = listImageProviders({});
  const ids = providers.map((p) => p.id);
  assert.deepEqual(ids, ['qwen-image', 'qwen-image-edit', 'alibaba-wanx-cloud', 'local-procedural-still']);
  const qwen = providers.find((p) => p.id === 'qwen-image');
  assert.equal(qwen.modelId, 'Qwen/Qwen-Image');
  assert.equal(qwen.license, 'Apache-2.0');
  assert.equal(qwen.requiresCloudConsent, false);
});

test('qwen-image dispatches cleanly to local/Colab Diffusers worker and handles offline fallback honestly', async () => {
  // Without worker URL and allowOfflineFallback=false -> explicit actionable error
  const noWorker = await renderCinemaImage({ provider: 'qwen-image', prompt: 'A glowing temple at dusk', env: {} });
  assert.equal(noWorker.ok, false);
  assert.match(noWorker.error, /QWEN_IMAGE_WORKER_URL/);

  // With allowOfflineFallback=true -> honest local storyboard fallback
  const offline = await renderCinemaImage({
    provider: 'qwen-image',
    prompt: 'A glowing temple at dusk',
    allowOfflineFallback: true,
    env: {},
  });
  assert.equal(offline.ok, true);
  assert.equal(offline.provenance, 'offline-fallback-storyboard');
  assert.equal(offline.cloudUploadOccurred, false);
  assert.ok(offline.imageBase64.length > 50);

  // With configured QWEN_IMAGE_WORKER_URL -> dispatches to /generate
  let calledUrl = null;
  let calledBody = null;
  const mockFetch = async (url, init) => {
    calledUrl = url;
    calledBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ width: 1024, height: 576, mime_type: 'image/png', image_base64: 'iVBORw0KGgoAAAANSUhEUg==' }),
    };
  };
  const live = await renderCinemaImage({
    provider: 'qwen-image',
    prompt: 'Brutalist concrete museum atrium with warm skylight',
    env: { QWEN_IMAGE_WORKER_URL: 'http://127.0.0.1:8188' },
    fetchImpl: mockFetch,
  });
  assert.equal(live.ok, true);
  assert.equal(calledUrl, 'http://127.0.0.1:8188/generate');
  assert.equal(calledBody.model_id, 'Qwen/Qwen-Image');
  assert.equal(live.provenance, 'alibaba-qwen-image-worker');
  assert.equal(live.imageBase64, 'iVBORw0KGgoAAAANSUhEUg==');
});

test('alibaba-wanx-cloud strictly blocks without explicit cloud consent and API key', async () => {
  const blocked = await renderCinemaImage({
    provider: 'alibaba-wanx-cloud',
    prompt: 'Product shot of espresso machine',
    authorizedCloudUpload: false,
    env: { DASHSCOPE_API_KEY: 'sk-test' },
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /authorizedCloudUpload=true/);

  const noKey = await renderCinemaImage({
    provider: 'alibaba-wanx-cloud',
    prompt: 'Product shot of espresso machine',
    authorizedCloudUpload: true,
    env: {},
  });
  assert.equal(noKey.ok, false);
  assert.match(noKey.error, /DASHSCOPE_API_KEY/);

  const okCloud = await renderCinemaImage({
    provider: 'alibaba-wanx-cloud',
    prompt: 'Product shot of espresso machine',
    authorizedCloudUpload: true,
    env: { DASHSCOPE_API_KEY: 'sk-test' },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ output: { task_id: 'dash_123', task_status: 'PENDING' } }),
    }),
  });
  assert.equal(okCloud.ok, true);
  assert.equal(okCloud.taskId, 'dash_123');
  assert.equal(okCloud.cloudUploadOccurred, true);
});

test('handleCinemaApi exposes /zeroshot/api/cinema/image and lists imageProviders', async () => {
  const prov = await handleCinemaApi('/zeroshot/api/cinema/providers', {}, {});
  assert.equal(prov.ok, true);
  assert.ok(Array.isArray(prov.imageProviders));
  assert.ok(prov.imageProviders.some((p) => p.id === 'qwen-image'));

  const still = await handleCinemaApi('/zeroshot/api/cinema/image', {
    provider: 'qwen-image',
    prompt: 'Minimalist Japanese tea pavilion at sunset',
    allowOfflineFallback: true,
  }, {});
  assert.equal(still.ok, true);
  assert.equal(still.modelId, 'Qwen/Qwen-Image');
});

test('/zeroshot/api/cinema/render autoKeyframe runs Alibaba Qwen-Image first and feeds keyframe into Cinema Grid render', async () => {
  const out = await handleCinemaApi('/zeroshot/api/cinema/render', {
    provider: 'local-threejs',
    prompt: 'Floating obsidian citadel above a cloud sea at twilight',
    aspectRatio: '16:9',
  }, {});
  assert.equal(out.ok, true);
  assert.equal(out.autoKeyframeUsed, true);
  assert.equal(out.keyframeStage.provider, 'qwen-image');
  assert.equal(out.keyframeStage.modelId, 'Qwen/Qwen-Image');
  assert.equal(out.keyframeStage.width, 1024);
  assert.equal(out.keyframeStage.height, 576);

  // Explicit autoKeyframe: false skips stage 1
  const noKf = await handleCinemaApi('/zeroshot/api/cinema/render', {
    provider: 'local-threejs',
    prompt: 'Floating obsidian citadel above a cloud sea at twilight',
    autoKeyframe: false,
  }, {});
  assert.equal(noKf.ok, true);
  assert.equal(noKf.autoKeyframeUsed, false);
  assert.equal(noKf.keyframeStage, null);
});
