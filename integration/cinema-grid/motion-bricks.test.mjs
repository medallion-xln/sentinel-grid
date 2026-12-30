import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MOTION_BRICKS,
  parseMotionBrickFromPrompt,
  evaluateMotionBrick,
  appendMotionBricksToFilmFrame,
} from './motion-bricks.mjs';
import { validFrame } from './film.mjs';
import { renderCinemaVideo } from './video-renderer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MILO_PROMPTS = path.resolve(__dirname, '../medallion-creator/public/milo-prompts.txt');

test('All 25 Transform Milo prompts parse cleanly into one of the 16 Cinema Grid motion bricks', () => {
  const lines = readFileSync(MILO_PROMPTS, 'utf8')
    .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.equal(lines.length, 25);
  for (const line of lines) {
    const parsed = parseMotionBrickFromPrompt(line);
    assert.ok(parsed, `Failed to parse motion brick from: ${line}`);
    assert.ok(MOTION_BRICKS[parsed.brickId], `Unknown brickId: ${parsed.brickId}`);
    assert.ok(parsed.count >= 1 && parsed.count <= 128);
  }
});

test('All 16 motion bricks are deterministic, bounded, and produce live 3D motion over time', () => {
  for (const brickId of Object.keys(MOTION_BRICKS)) {
    const spec = { brickId, count: 16, seed: 42 };
    const t0A = evaluateMotionBrick(spec, 0);
    const t0B = evaluateMotionBrick(spec, 0);
    const t1 = evaluateMotionBrick(spec, 1.5);
    assert.deepEqual(t0A, t0B, `${brickId} must be strictly deterministic`);
    assert.equal(t1.length, 16);
    let moved = false;
    for (let i = 0; i < 16; i++) {
      assert.ok(t1[i].position.every((n) => Number.isFinite(n) && Math.abs(n) <= 40));
      assert.equal(t1[i].matrix.length, 16);
      if (t0A[i].position.some((v, idx) => Math.abs(v - t1[i].position[idx]) > 1e-4) || Math.abs(t0A[i].emissive - t1[i].emissive) > 1e-4) {
        moved = true;
      }
    }
    assert.equal(moved, true, `${brickId} must animate between t=0 and t=1.5s`);
  }
});

test('appendMotionBricksToFilmFrame injects valid Cycles geometry & meshes passing film.mjs::validFrame()', () => {
  const baseFrame = {
    camera: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2, 8, 1],
    projection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    sky: [0.1, 0.2, 0.4],
    aspect: 16 / 9,
    geometry: [{ v: [0, 0, 0, 1, 0, 0, 0, 1, 0], i: [0, 1, 2] }],
    meshes: [{ g: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], color: [1, 1, 1], surface: [0.5, 0, 0] }],
  };
  assert.equal(validFrame(baseFrame), true);
  const enriched = appendMotionBricksToFilmFrame(baseFrame, { brickId: 'schooling', count: 32, seed: 42 }, 1.2);
  assert.equal(enriched.meshes.length, 33);
  assert.equal(enriched.motionBrickApplied.brickId, 'schooling');
  assert.equal(validFrame(enriched), true, 'Enriched Cycles frame must pass strict validFrame() check');
});

test('renderCinemaVideo automatically parses and attaches motion-brick choreography', async () => {
  const res = await renderCinemaVideo({
    provider: 'local-threejs',
    prompt: 'Turn Milo into a turquoise fish. Motion system: Schooling — 32 fish align with neighbors.',
    durationSec: 6,
  });
  assert.equal(res.ok, true);
  assert.equal(res.motionBrick.brickId, 'schooling');
  assert.equal(res.motionBrick.count, 32);
  assert.equal(res.motionBrick.sampleStart.length, 3);
  assert.notDeepEqual(res.motionBrick.sampleStart, res.motionBrick.sampleMid);
});
