import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  checkSceneCorrespondence,
  estimateDepth3D,
  listDinoV3Models,
  verifyVisualGrounding,
} from './dinov3-vision.mjs';
import { handleCinemaApi } from './cinema-api.mjs';

const SAMPLE_PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
const SAMPLE_PNG_B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function startMockDinoWorker() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = body ? JSON.parse(body) : {};
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/vision/depth') {
        res.end(JSON.stringify({
          hfModelId: payload.modelId,
          patchGridShape: [16, 16],
          depthStats: { minDepth: 0.05, medianDepth: 0.51, maxDepth: 0.98, depthDynamicRange: 0.93 },
          layerCoverage: { foregroundPct: 31.2, midgroundPct: 42.6, backgroundPct: 26.2 },
          workerMs: 18.4,
        }));
      } else if (req.url === '/vision/correspondence') {
        res.end(JSON.stringify({
          hfModelId: payload.modelId,
          meanCosineSimilarity: 0.8912,
          consistentPatchRatio: 0.9375,
          meanPatchDriftPx: 3.2,
          verdict: 'CONSISTENT',
          workerMs: 24.1,
        }));
      } else {
        res.writeHead(404).end();
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, workerUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test('listDinoV3Models exposes ViT-S/B/L and ungated Apache-2.0 DINOv2 fallback', () => {
  const res = listDinoV3Models();
  assert.equal(res.ok, true);
  assert.equal(res.models.length, 4);
  assert.ok(res.models.some((m) => m.id === 'dinov3-vits16'));
  assert.ok(res.models.some((m) => m.id === 'dinov3-vitl16'));
  assert.ok(res.models.some((m) => m.id === 'dinov2-vits14-apache' && m.gated === false));
});

test('DINOv3 live worker dispatch computes 3D depth, correspondence, and R0 visual grounding', async () => {
  const { server, workerUrl } = await startMockDinoWorker();
  try {
    const depth = await estimateDepth3D({ imagePngBase64: SAMPLE_PNG_A, modelId: 'dinov3-vits16', workerUrl, allowOfflineFallback: false });
    assert.equal(depth.ok, true);
    assert.equal(depth.provenance, 'dinov3-worker');
    assert.equal(depth.hfModelId, 'facebook/dinov3-vits16-pretrain-lvd1689m');
    assert.equal(depth.depthStats.depthDynamicRange, 0.93);

    const corr = await checkSceneCorrespondence({ frameAPngBase64: SAMPLE_PNG_A, frameBPngBase64: SAMPLE_PNG_B, modelId: 'dinov3-vitb16', workerUrl, allowOfflineFallback: false });
    assert.equal(corr.ok, true);
    assert.equal(corr.provenance, 'dinov3-worker');
    assert.equal(corr.verdict, 'CONSISTENT');
    assert.equal(corr.meanCosineSimilarity, 0.8912);

    const grounding = await verifyVisualGrounding({
      imagePngBase64: SAMPLE_PNG_A,
      modelId: 'dinov3-vitl16',
      workerUrl,
      allowOfflineFallback: false,
      prompt: 'Isometric alpine cable car station',
      ir: {
        entities: [
          { id: 'ridge_ground', label: 'Snowy Ridge Ground', category: 'ground', shape: 'plane', position: [0, 0, 0] },
          { id: 'station_hall', label: 'Timber Station', category: 'structure', shape: 'box', position: [0, 2, 0] },
          { id: 'gondola_wheel', label: 'Gondola Wheel', category: 'prop', shape: 'torus', position: [3, 3, -1] },
          { id: 'cabin_1', label: 'Amber Cable Cabin', category: 'prop', shape: 'box', position: [-3, 4, 2] },
        ],
      },
    });
    assert.equal(grounding.ok, true);
    assert.equal(grounding.authority, 'R0_ADVISORY');
    assert.equal(grounding.verdict, 'GROUNDED');
    assert.equal(grounding.groundingScore, 100);
  } finally {
    server.close();
  }
});

test('DINOv3 respects allowOfflineFallback=false and routes cleanly through /zeroshot/api/cinema/vision/*', async () => {
  const strictFail = await estimateDepth3D({
    imagePngBase64: SAMPLE_PNG_A,
    workerUrl: 'http://127.0.0.1:19997',
    allowOfflineFallback: false,
  });
  assert.equal(strictFail.ok, false);
  assert.equal(strictFail.provenance, 'worker-unavailable');

  const apiModels = await handleCinemaApi('/zeroshot/api/cinema/vision/models');
  assert.equal(apiModels.ok, true);
  assert.equal(apiModels.models.length, 4);

  const apiVerify = await handleCinemaApi('/zeroshot/api/cinema/vision/verify', {
    imagePngBase64: SAMPLE_PNG_A,
    workerUrl: 'http://127.0.0.1:19997',
    allowOfflineFallback: true,
    prompt: 'Rooftop glasshouse cafe',
  });
  assert.equal(apiVerify.ok, true);
  assert.equal(apiVerify.provenance, 'offline-structural-fallback');
  assert.equal(apiVerify.verdict, 'GROUNDED');
});
