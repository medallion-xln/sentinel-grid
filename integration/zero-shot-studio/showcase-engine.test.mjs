import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHOWCASE_SCHEMA_VERSION,
  validateShowcaseLaunch,
  normalizeShowcaseIR,
  applyShowcasePatch,
} from './showcase-engine.mjs';

function makeValidShowcase() {
  return normalizeShowcaseIR({
    schemaVersion: SHOWCASE_SCHEMA_VERSION,
    title: 'Japanese Timber Tea Pavilion',
    category: 'architecture',
    summary: 'Minimalist cedar pavilion overlooking a tranquil koi pond.',
    lighting: { background: '#0f172a', fogColor: '#0f172a', fogDensity: 0.01, ambientIntensity: 0.75, sunColor: '#ffedd5', sunIntensity: 1.5, sunPosition: [10, 18, 8] },
    camera: { position: [10, 6, 12], target: [0, 1.5, 0], fov: 50 },
    entities: [
      { id: 'koi_pond', label: 'Still Koi Pond', category: 'environment', shape: 'plane', position: [0, 0, 0], size: [18, 0.1, 18], material: { color: '#0ea5e9', roughness: 0.12, metalness: 0.35 } },
      { id: 'timber_deck', label: 'Cedar Deck', category: 'architecture', shape: 'box', position: [0, 0.4, 0], size: [7, 0.4, 6], material: { color: '#92400e', roughness: 0.7, metalness: 0.05 } },
      { id: 'post_nw', label: 'NW Cedar Pillar', category: 'architecture', shape: 'cylinder', position: [-3, 2.2, -2.5], size: [0.3, 3.6, 0.3], material: { color: '#78350f', roughness: 0.65, metalness: 0.05 } },
      { id: 'post_ne', label: 'NE Cedar Pillar', category: 'architecture', shape: 'cylinder', position: [3, 2.2, -2.5], size: [0.3, 3.6, 0.3], material: { color: '#78350f', roughness: 0.65, metalness: 0.05 } },
      { id: 'shoji_screen', label: 'Sliding Shoji Screen', category: 'focal', shape: 'box', position: [0, 2, -2.4], size: [4.2, 2.8, 0.15], material: { color: '#fef3c7', roughness: 0.9, metalness: 0.0 } },
      { id: 'gable_roof', label: 'Overhanging Timber Roof', category: 'architecture', shape: 'cone', position: [0, 4.6, 0], size: [9, 1.8, 8], material: { color: '#334155', roughness: 0.8, metalness: 0.1 } },
      { id: 'stone_lantern', label: 'Warm Stone Lantern', category: 'lighting', shape: 'cylinder', position: [-4.5, 1.1, 2.5], size: [0.6, 2.2, 0.6], material: { color: '#f9c94c', roughness: 0.4, metalness: 0.1, emissive: '#f59e0b' } },
    ],
    controls: [
      { id: 'open_shoji', key: 'Space', label: 'Slide Shoji Screen', effect: { type: 'toggle_visibility', targetId: 'shoji_screen' } },
      { id: 'warm_dusk', key: 'L', label: 'Toggle Warm Sunlight', effect: { type: 'toggle_lighting', value: 1.8 } },
    ],
    accessibility: { ariaSummary: 'Timber Japanese tea pavilion over a koi pond.', reducedMotionSafe: true },
  });
}

test('validateShowcaseLaunch accepts rich non-game visual showcases without forced game win/loss', () => {
  const ir = makeValidShowcase();
  const v = validateShowcaseLaunch(ir);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  assert.equal(v.entityCount, 7);
  assert.equal(v.templateCollapse, false);
  assert.equal(v.leakedTitle, false);
});

test('validateShowcaseLaunch strictly rejects template collapse, leaked suffixes, sparse stubs, and scripts', () => {
  const collapsed = makeValidShowcase();
  collapsed.title = 'Timber Tea Pavilion (counterfactual)';
  collapsed.entities[0].id = 'player_1';
  collapsed.entities[1].id = 'hazard_1';
  const v1 = validateShowcaseLaunch(collapsed);
  assert.equal(v1.valid, false);
  assert.equal(v1.templateCollapse, true);
  assert.equal(v1.leakedTitle, true);

  const sparse = makeValidShowcase();
  sparse.entities = sparse.entities.slice(0, 3);
  assert.equal(validateShowcaseLaunch(sparse).valid, false);

  const unsafe = makeValidShowcase();
  unsafe.summary = '<script>alert(1)</script>';
  assert.equal(validateShowcaseLaunch(unsafe).valid, false);
});

test('applyShowcasePatch supports all 7 scene-graph creative revisions while preserving unrelated entities', () => {
  const ir = makeValidShowcase();

  // 1. add_entity
  const p1 = applyShowcasePatch(ir, {
    op: 'add_entity',
    entity: { id: 'golden_lantern_2', label: 'Golden Lantern Pillar', category: 'lighting', shape: 'cylinder', position: [4, 2, -2], size: [0.6, 2.4, 0.6], material: { color: '#f9c94c', roughness: 0.3, metalness: 0.2 } },
  });
  assert.equal(p1.ok, true, p1.error);
  assert.equal(p1.ir.entities.length, 8);
  assert.equal(p1.ir.entities[0].id, 'koi_pond'); // unrelated preserved

  // 2. move_entity
  const p2 = applyShowcasePatch(p1.ir, { op: 'move_entity', entityId: 'golden_lantern_2', position: [5, 2, -1] });
  assert.equal(p2.ok, true);
  assert.deepEqual(p2.ir.entities.find((e) => e.id === 'golden_lantern_2').position, [5, 2, -1]);

  // 3. scale_entity
  const p3 = applyShowcasePatch(p2.ir, { op: 'scale_entity', entityId: 'golden_lantern_2', size: [0.8, 3.0, 0.8] });
  assert.equal(p3.ok, true);

  // 4. update_material
  const p4 = applyShowcasePatch(p3.ir, { op: 'update_material', entityId: 'shoji_screen', material: { color: '#fde68a', roughness: 0.5 } });
  assert.equal(p4.ok, true);
  assert.equal(p4.ir.entities.find((e) => e.id === 'shoji_screen').material.color, '#fde68a');

  // 5. update_lighting & 6. update_camera
  const p5 = applyShowcasePatch(p4.ir, { op: 'update_lighting', lighting: { sunIntensity: 2.1, fogDensity: 0.02 } });
  assert.equal(p5.ok, true);
  const p6 = applyShowcasePatch(p5.ir, { op: 'update_camera', camera: { position: [14, 9, 16], target: [0, 2, 0], fov: 45 } });
  assert.equal(p6.ok, true);

  // 7. remove_entity
  const p7 = applyShowcasePatch(p6.ir, { op: 'remove_entity', entityId: 'golden_lantern_2' });
  assert.equal(p7.ok, true);
  assert.equal(p7.ir.entities.length, 7);
});
