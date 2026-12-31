import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  CELESTE_FK_JOINT_MAP,
  buildSmartLocomotionPlan,
  buildSmartObjectKeyframes,
  campusActorToMotionBricks,
  generateMotionBricksClip,
} from './nvlabs-motionbricks-bridge.mjs';

test('buildSmartLocomotionPlan & buildSmartObjectKeyframes validate bounds and primitives', () => {
  const loco = buildSmartLocomotionPlan({ waypoints: [[0, 0, 0], [3, 0, -5]], style: 'sneak', speedMps: 0.9, durationSec: 2 });
  assert.equal(loco.primitive, 'smart-locomotion');
  assert.equal(loco.frameCount, 60);

  const objs = buildSmartObjectKeyframes([{ objectId: 'campus_bench', interaction: 'sit', position: [3, 0, -5], contactFrame: 45 }]);
  assert.equal(objs[0].primitive, 'smart-object');
  assert.equal(objs[0].pelvisHeight, 0.52);

  assert.throws(() => buildSmartLocomotionPlan({ waypoints: [[0, 0, 0]], style: 'walk' }));
  assert.throws(() => buildSmartLocomotionPlan({ waypoints: [[0, 0, 0], [1, 0, 0]], style: 'teleport' }));
  assert.throws(() => buildSmartObjectKeyframes([{ interaction: 'fly', position: [0, 0, 0] }]));
});

test('generateMotionBricksClip dispatches Smart Locomotion + Smart Objects to NVlabs/motionbricks worker', async () => {
  let received = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const frames = Array.from({ length: received.locomotion.frameCount }, (_, i) => ({
        frame: i,
        rootPos: [i * 0.05, 0.92, -i * 0.05],
        joints: { Hips: [0, 0, 0], LeftUpLeg: [0.2, 0, 0], RightUpLeg: [-0.2, 0, 0] },
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ frames, latencyMs: 2.1 }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const clip = await generateMotionBricksClip({
      actorId: 'Celeste',
      waypoints: [[0, 0, 0], [2, 0, -4]],
      style: 'walk',
      durationSec: 1,
      smartObjects: [{ objectId: 'notebook_prop', interaction: 'pickup', position: [2, 0.8, -4], contactFrame: 20 }],
      endpoint: `http://127.0.0.1:${port}/api/motionbricks/generate`,
    });
    assert.equal(clip.ok, true);
    assert.equal(clip.provenance, 'nvlabs-motionbricks-neural');
    assert.equal(clip.frameCount, 30);
    assert.equal(received.rigTarget, 'Celeste_FK.glb');
    assert.equal(received.jointMap.length, CELESTE_FK_JOINT_MAP.length);
    assert.equal(received.smartObjects[0].interaction, 'pickup');
  } finally {
    server.close();
  }
});

test('generateMotionBricksClip honestly labels offline fallback and respects allowOfflineFallback=false', async () => {
  const closedEndpoint = 'http://127.0.0.1:1/unreachable';
  const fallback = await generateMotionBricksClip({
    waypoints: [[0, 0, 0], [4, 0, 0]],
    durationSec: 1,
    endpoint: closedEndpoint,
  });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.provenance, 'local-stride-fallback');
  assert.equal(fallback.frameCount, 30);

  const strict = await generateMotionBricksClip({
    waypoints: [[0, 0, 0], [4, 0, 0]],
    durationSec: 1,
    endpoint: closedEndpoint,
    allowOfflineFallback: false,
  });
  assert.equal(strict.ok, false);
  assert.equal(strict.provenance, 'rejected');

  const brief = campusActorToMotionBricks({ actorName: 'Celeste', venueCoords: [[0, 0, 0], [5, 0, -5]], style: 'hurried' });
  assert.equal(brief.rigTarget, 'Celeste_FK.glb');
  assert.equal(brief.locomotion.style, 'hurried');
});
