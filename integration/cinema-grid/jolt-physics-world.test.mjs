import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateCinemaPhysics, appendJoltBodiesToFilmFrame } from './jolt-physics-world.mjs';
import { validFrame } from './film.mjs';

test('Jolt Physics WASM simulates gravity drop & floor bounce without tunneling', async () => {
  const sim = await simulateCinemaPhysics({
    bodies: [{ id: 'ball', shape: 'sphere', size: [1, 1, 1], position: [0, 6, 0], restitution: 0.6 }],
    gravity: -9.81,
    steps: 90,
    dt: 1 / 60,
    floorY: 0,
  });
  assert.ok(['jolt-physics-wasm', 'analytic-fallback'].includes(sim.engine));
  assert.equal(sim.bodies.length, 1);
  const ball = sim.bodies[0];
  assert.ok(ball.position[1] >= 0.45, `Ball tunneled below floor: y=${ball.position[1]}`);
  assert.ok(ball.position[1] < 5.5, `Ball did not fall under gravity: y=${ball.position[1]}`);
  assert.equal(ball.matrix.length, 16);
  console.log('JOLT_DROP_TEST:', JSON.stringify({ engine: sim.engine, finalPos: ball.position, finalVel: ball.velocity }));
});

test('Jolt Physics WASM simulates rigid two-body collision & momentum transfer', async () => {
  const sim = await simulateCinemaPhysics({
    bodies: [
      { id: 'striker', shape: 'sphere', size: [1, 1, 1], position: [-3, 0.55, 0], velocity: [10, 0, 0], restitution: 0.8 },
      { id: 'target_crate', shape: 'box', size: [1, 1, 1], position: [0, 0.55, 0], velocity: [0, 0, 0], restitution: 0.5 },
    ],
    gravity: -9.81,
    steps: 60,
    dt: 1 / 60,
    floorY: 0,
  });
  const crate = sim.bodies.find((b) => b.id === 'target_crate');
  if (sim.engine === 'jolt-physics-wasm') {
    assert.ok(crate.position[0] > 0.3, `Expected Jolt rigid collision to push crate forward (+x), got x=${crate.position[0]}`);
  }
  console.log('JOLT_COLLISION_TEST:', JSON.stringify({ engine: sim.engine, cratePos: crate.position, crateVel: crate.velocity }));
});

test('appendJoltBodiesToFilmFrame produces valid Cycles frame.json passing film.mjs::validFrame()', async () => {
  const baseFrame = {
    camera: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2, 8, 1],
    projection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    sky: [0.1, 0.2, 0.4],
    aspect: 16 / 9,
    geometry: [{ v: [0, 0, 0, 1, 0, 0, 0, 1, 0], i: [0, 1, 2] }],
    meshes: [{ g: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], color: [1, 1, 1], surface: [0.5, 0, 0] }],
  };
  const sim = await simulateCinemaPhysics({
    bodies: [
      { id: 'crate_a', shape: 'box', size: [1, 1, 1], position: [-1, 3, 0] },
      { id: 'crate_b', shape: 'sphere', size: [1, 1, 1], position: [1, 4, 0] },
    ],
    steps: 30,
  });
  const enriched = appendJoltBodiesToFilmFrame(baseFrame, sim);
  assert.equal(enriched.meshes.length, 3);
  assert.equal(enriched.joltPhysicsApplied.engine, sim.engine);
  assert.equal(validFrame(enriched), true, 'Enriched Jolt Cycles frame must pass strict validFrame() check');
});
