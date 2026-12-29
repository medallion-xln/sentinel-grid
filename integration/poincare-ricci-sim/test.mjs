import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildPoincareSimulationBundle } from './generate-sim.mjs';

test('Sentinel Grid v0.1.3 generates and executes a converged 3D Poincaré Ricci Flow with Surgery simulation', () => {
  const { trace, htmlPath, tracePath } = buildPoincareSimulationBundle();
  assert.equal(trace.sentinelVersion, '0.1.3');
  assert.equal(trace.authority.tier, 'R0');
  assert.equal(trace.authority.canDispatch, false);
  assert.equal(trace.authority.canMutateLiveWorld, false);
  assert.ok(trace.surgeriesPerformed >= 4, `Expected >=4 neck surgeries, got ${trace.surgeriesPerformed}`);
  assert.ok(trace.finalMinRic > trace.initialMinRic, 'Min Ricci curvature should rise after neck surgery');
  assert.ok(trace.finalStdRic < trace.initialStdRic, 'Curvature variance should decrease toward spherical uniformity');
  assert.ok(trace.finalHomotopyRadius < 0.25, 'Homotopy loop should contract toward a trivial point (pi_1 = 0)');
  assert.ok(existsSync(htmlPath));
  assert.ok(existsSync(tracePath));
  const html = readFileSync(htmlPath, 'utf8');
  assert.match(html, /Poincaré Conjecture/);
  assert.match(html, /PERELMAN_SURGERY_CUT/);
});
