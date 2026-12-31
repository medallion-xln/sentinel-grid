import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSpatialTopology, refineSpatialLayout } from './poincare-layout-refiner.mjs';

test('refineSpatialLayout grounds sunken solids and resolves overlapping 3D entities cleanly', () => {
  const entities = [
    { id: 'floor', shape: 'plane', position: [0, 0, 0], size: [20, 0.1, 20] },
    { id: 'wall_a', shape: 'box', position: [-3, -1.0, 0], size: [2, 2, 2] },
    { id: 'wall_b', shape: 'box', position: [0, 1.0, 0], size: [2, 2, 2] },
    { id: 'wall_c', shape: 'box', position: [0.3, 1.0, 0.2], size: [2, 2, 2] },
    { id: 'lantern', shape: 'cylinder', position: [4, 1.2, -2], size: [0.6, 2.4, 0.6] },
  ];
  const before = analyzeSpatialTopology(entities);
  assert.equal(before.overlaps, 1);

  const res = refineSpatialLayout(entities);
  assert.ok(res.adjustments >= 2);
  assert.equal(res.after.overlaps, 0);
  assert.ok(entities[1].position[1] >= 1.0, 'Sunken wall_a should be grounded at y >= height/2');
  assert.equal(res.after.components, 1);
});
