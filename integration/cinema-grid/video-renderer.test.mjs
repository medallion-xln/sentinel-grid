import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { listVideoProviders, renderCinemaVideo } from './video-renderer.mjs';

test('listVideoProviders exposes local-threejs, wan-2.2-5b (Apache-2.0), ltx-2.5 (native audio), and kling-4.5', () => {
  const providers = listVideoProviders({});
  assert.equal(providers.length, 4);
  const wan = providers.find((p) => p.id === 'wan-2.2-5b');
  const ltx = providers.find((p) => p.id === 'ltx-2.5');
  const kling = providers.find((p) => p.id === 'kling-4.5');
  assert.equal(wan.license, 'Apache-2.0');
  assert.equal(ltx.nativeAudio, true);
  assert.equal(kling.requiresCloudAuthorization, true);
  assert.equal(kling.configured, false);
});

test('local-threejs renders offline with zero cloud uploads by default', async () => {
  const res = await renderCinemaVideo({
    prompt: 'Turn Milo into a turquoise fish swimming in a sunset reef.',
    startKeyframePngBase64: 'iVBORw0KGgo=',
  });
  assert.equal(res.ok, true);
  assert.equal(res.provider, 'local-threejs');
  assert.equal(res.uploadedToCloud, false);
  assert.equal(res.renderPlan.hasStartKeyframe, true);
});

test('kling-4.5 strictly blocks without explicit cloud authorization and credentials', async () => {
  const blocked = await renderCinemaVideo({
    provider: 'kling-4.5',
    prompt: 'Cinematic cave echo shot',
    env: { KLING_ACCESS_KEY: 'ak', KLING_SECRET_KEY: 'sk' },
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blockedByPolicy, 'EXPLICIT_CLOUD_AUTHORIZATION_REQUIRED');
  assert.equal(blocked.uploadedToCloud, false);

  const missingCreds = await renderCinemaVideo({
    provider: 'kling-4.5',
    prompt: 'Cinematic cave echo shot',
    authorizedCloudUpload: true,
    env: {},
  });
  assert.equal(missingCreds.ok, false);
  assert.equal(missingCreds.blockedByPolicy, 'MISSING_API_CREDENTIALS');
});

test('wan-2.2-5b and ltx-2.5 dispatch keyframes and audio flags cleanly to local/Colab GPU worker', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      seen.push(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ videoPath: `/tmp/${body.model}.mp4`, elapsedSec: 12.4 }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const wanRes = await renderCinemaVideo({
      provider: 'wan-2.2-5b',
      prompt: 'Turquoise fish with coral fins gliding over sunset reef.',
      startKeyframePngBase64: 'AAA=',
      nativeAudio: true, // Wan 2.2 is video-only -> adapter forces nativeAudio: false
      endpoint: `http://127.0.0.1:${port}/wan`,
    });
    assert.equal(wanRes.ok, true);
    assert.equal(wanRes.license, 'Apache-2.0');
    assert.equal(wanRes.nativeAudio, false);
    assert.equal(wanRes.videoPath, '/tmp/wan-2.2-5b.mp4');

    const ltxRes = await renderCinemaVideo({
      provider: 'ltx-2.5',
      prompt: 'Dark wet slate cave with echoing water drips and glowing lantern.',
      startKeyframePngBase64: 'BBB=',
      mode: 'precision-1080p',
      nativeAudio: true,
      endpoint: `http://127.0.0.1:${port}/ltx`,
    });
    assert.equal(ltxRes.ok, true);
    assert.equal(ltxRes.nativeAudio, true);
    assert.equal(ltxRes.resolution, '1080p');
    assert.equal(seen.length, 2);
    assert.equal(seen[1].startKeyframePngBase64, 'BBB=');
  } finally {
    server.close();
  }
});
