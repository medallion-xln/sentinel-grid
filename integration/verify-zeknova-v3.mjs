// Run with Node 22. Honors ZEKNOVA_ROOT or an explicit CLI path (fail-closed, Stage 2M).
// Pass --standalone to verify only the in-repo v3 bundle and UtilityPlanner parity (CI-safe).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import result from '../platform/game-agnostic/nine-experts-v3/result.json' with { type: 'json' };
import benchmark from '../platform/game-agnostic/moe-benchmark-v8/results.json' with { type: 'json' };
import { arbitrate as localArbitrate, plannerId } from './zeknova/UtilityPlanner.mjs';

const args = process.argv.slice(2);
const standalone = args.includes('--standalone');
const cliPath = args.find((arg) => !arg.startsWith('--'));

// 1. Always verify in-repo v3 bundle, license, benchmark pin, and UtilityPlanner.
const bundle = new URL('../platform/game-agnostic/nine-experts-v3/bundle/', import.meta.url);
const bytes = readFileSync(new URL('nine.mjs', bundle));
const bundleHash = createHash('sha256').update(bytes).digest('hex');
assert.equal(bundleHash, result.inputs['bundle/nine.mjs'], 'bundle/nine.mjs hash mismatch');
assert.equal(bytes.length, result.bytes, 'bundle/nine.mjs byte length mismatch');
assert.equal(benchmark.bundle, result.inputs['bundle/nine.mjs'], 'MoE v8 benchmark bundle pin mismatch');
assert.equal(plannerId, 'zeknova-utilities-v8');
assert.equal(typeof localArbitrate, 'function');

// Optional ASCII v4 parity check when the local ascii-suite/v32 overlay is present.
let asciiArbitrate = null;
try {
  ({ arbitrate: asciiArbitrate } = await import('../platform/game-agnostic/ascii-nine-v4/controller.mjs'));
  assert.equal(localArbitrate.toString(), asciiArbitrate.toString(), 'UtilityPlanner arbitrate drift');
} catch (err) {
  if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
}

if (standalone) {
  console.log(
    `Verified standalone v3 bundle (${bytes.length} bytes, sha256:${bundleHash.slice(0, 12)}) and ${plannerId}${asciiArbitrate ? ' (with ASCII v4 parity)' : ''}`
  );
  process.exit(0);
}

// 2. Fail-closed ZekNova checkout resolution (no hardcoded machine fallback).
const declaredRoot = cliPath ?? process.env.ZEKNOVA_ROOT;
if (!declaredRoot || String(declaredRoot).trim() === '') {
  console.error(
    'UNBOUND: ZEKNOVA_ROOT is not set and no checkout path was supplied. ' +
      'Pass a path argument, set ZEKNOVA_ROOT, or use --standalone for in-repo checks.'
  );
  process.exit(2);
}

const root = resolve(declaredRoot);
const installed = join(root, 'src/game/sentinel-v3');
const planner = join(installed, 'UtilityPlanner.js');
assert.deepEqual(readFileSync(planner), readFileSync(new URL('./zeknova/UtilityPlanner.mjs', import.meta.url)));
const port = await import(pathToFileURL(planner));
assert.equal(port.arbitrate.toString(), (asciiArbitrate ?? localArbitrate).toString());

const policy = readFileSync(join(root, 'api/sentinel-policy.php'), 'utf8');
for (const name of ['Campaign', 'Utilities', 'UtilityOrders', 'UtilityPlanner', 'worker', 'nine']) {
  const pin = createHash('sha256').update(readFileSync(join(installed, `${name}.js`))).digest('hex');
  assert.ok(policy.includes(`'src/game/sentinel-v3/${name}.js'=>'${pin}'`), `${name} release hash mismatch`);
}
assert.deepEqual(readFileSync(join(installed, 'nine.js')), bytes);
assert.deepEqual(
  readFileSync(join(installed, 'LICENSE-noble.txt')),
  readFileSync(new URL('LICENSE-noble.txt', bundle))
);

const { surveyUtilities } = await import(pathToFileURL(join(installed, 'Campaign.js')));
const { reviewUtilities } = await import(pathToFileURL(join(installed, 'Utilities.js')));
const preview = reviewUtilities(surveyUtilities({ x: 0, z: 0 }, []));
assert.equal(preview.tier, 'R0');
assert.equal(preview.canDispatch, false);
assert.equal(preview.canMutateLiveWorld, false);
assert.deepEqual(preview.steps.map((t) => t.simulations), [24, 24, 24]);
assert.deepEqual(preview.steps.map((t) => t.memory), [0, 1, 2]);
assert.deepEqual(preview.remaining, []);
assert.equal(preview.planner, 'zeknova-utilities-v8');

const powered = surveyUtilities({ x: 0, z: 0 }, [{ type: 'power', x: 0, z: 0 }]);
for (const first of ['water', 'data']) {
  const r = reviewUtilities({ ...powered, firstServices: [first] });
  assert.equal(r.steps[0].advice, first);
  assert.equal(r.steps[0].prime, 'hold');
  assert.deepEqual(r.remaining, []);
  assert.ok(r.steps.every((t) => t.choices.some((c) => c.id === t.advice) && t.simulations === 24));
}

// Exercise every available-source subset, both sides of the utility radii,
// and two distinct facility requirements without touching a campaign.
let checked = 0;
for (let mask = 0; mask < 8; mask++) {
  for (const x of [0, 30, 31, 36, 37, 60]) {
    for (const type of ['habitat', 'transit']) {
      const rows = ['power', 'water', 'communications'].flatMap((svc, i) =>
        mask & (1 << i) ? [{ type: svc, x, z: 0 }] : []
      );
      rows.push({ type, x: 2, z: 0 });
      const r = reviewUtilities(surveyUtilities({ x: 0, z: 0 }, rows));
      assert.deepEqual(r.remaining, []);
      for (const t of r.steps) {
        const chosen = t.choices.find((c) => c.id === t.advice);
        assert.equal(chosen.net, Math.max(...t.choices.map((c) => c.net)));
        assert.equal(t.simulations, 24);
      }
      checked++;
    }
  }
}
console.log('Verified v3 experts, license, v8 planner, release pins and', checked, 'coverage cases at', installed);
