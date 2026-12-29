import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { architect3DGameZeroShot } from './builder.mjs';
import { writePlayable3DGameBundle } from './renderer-template.mjs';

test('Sentinel Grid v0.1.3 architects and playtest-verifies 3 distinct 3D physics games zero-shot', () => {
  const concepts = [
    'Orbital gravity rescue with Kirchhoff energy relays and asteroid hazards',
    'Cyber-grid power defense with cascading relay overloads',
    'Alpine structural bridge drone cargo delivery across mountain canyons',
  ];

  const tmpRoot = path.join(os.tmpdir(), `sg-zero-shot-3d-${Date.now()}`);
  try {
    for (let i = 0; i < concepts.length; i++) {
      const spec = architect3DGameZeroShot({ concept: concepts[i], seed: 100 + i });
      assert.equal(spec.sentinelVersion, '0.1.3');
      assert.equal(spec.authority.tier, 'R0');
      assert.equal(spec.authority.canDispatch, false);
      assert.equal(spec.authority.canMutateLiveWorld, false);
      assert.equal(spec.entities.length, 13); // 2 wells + 3 relays + 4 hazards + 4 goals
      assert.ok(spec.energyLinks.length >= 7);
      assert.equal(spec.architectMeta.verifiedPlayable, true, `Game ${i} should be verified playable`);
      assert.equal(spec.architectMeta.sentinelBeatsRandom, true, `Sentinel should beat random on game ${i}`);

      const bundleDir = path.join(tmpRoot, `game-${i}`);
      const { htmlPath, specPath } = writePlayable3DGameBundle(spec, bundleDir);
      assert.ok(existsSync(htmlPath));
      assert.ok(existsSync(specPath));
      const html = readFileSync(htmlPath, 'utf8');
      assert.match(html, /THREE\.WebGLRenderer/);
      assert.match(html, /Velocity-Verlet Gravity/);
      assert.match(html, /Sentinel Grid v0\.1\.3/);
    }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
