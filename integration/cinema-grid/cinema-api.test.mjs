import test from 'node:test';
import assert from 'node:assert/strict';
import { handleZeroShotApi } from '../zero-shot-studio/api-handler.mjs';

test('handleZeroShotApi exposes /zeroshot/api/cinema/{providers,render,motionbricks,physics}', async () => {
  const prov = await handleZeroShotApi('/zeroshot/api/cinema/providers', {});
  assert.equal(prov.ok, true);
  assert.equal(prov.videoProviders.length, 4);
  assert.equal(prov.proceduralMotionBricks.length, 16);
  assert.equal(prov.rigTarget, 'Celeste_FK.glb');

  const render = await handleZeroShotApi('/zeroshot/api/cinema/render', {
    provider: 'local-threejs',
    prompt: 'Turn Milo into a turquoise fish. Motion system: Schooling — 32 fish align with neighbors.',
    durationSec: 5,
  });
  assert.equal(render.ok, true);
  assert.equal(render.motionBrick.brickId, 'schooling');

  const mb = await handleZeroShotApi('/zeroshot/api/cinema/motionbricks', {
    actorId: 'Celeste',
    waypoints: [[0, 0, 0], [3, 0, -4]],
    style: 'walk',
    durationSec: 1,
    smartObjects: [{ objectId: 'bench', interaction: 'sit', position: [3, 0, -4], contactFrame: 20 }],
  });
  assert.equal(mb.ok, true);
  assert.equal(mb.frameCount, 30);

  const phys = await handleZeroShotApi('/zeroshot/api/cinema/physics', {
    bodies: [{ id: 'prop', shape: 'sphere', size: [1, 1, 1], position: [0, 5, 0] }],
    steps: 45,
  });
  assert.equal(phys.ok, true);
  assert.ok(['jolt-physics-wasm', 'analytic-fallback'].includes(phys.engine));
});
