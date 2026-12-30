#!/usr/bin/env node
/**
 * Comprehensive 3-Suite Benchmark on the New `sentinel-worldgen-1.5b` + `/zeroshot/` Rendering Engine
 * ===================================================================================================
 * Covers all 3 prompt sets transparently:
 *   1. Transform Milo (`integration/medallion-creator/public/milo-prompts.txt`) — 24 prompts
 *   2. Explore 100 Ideas (`integration/user-led-studio/public/starters.json`) — 100 prompts
 *   3. First-Time-100 Zero-Shot (`docs/user-led-studio/first-time-100/prompts.json`) — 100 prompts
 *
 * Phase A: 100% coverage (all 224 prompts) through AOE-grounded Experience-Intent (R0 + T4 Challenger).
 * Phase B: Stratified live generation sweep (18 prompts: 4 Transform Milo + 6 Explore 100 + 8 First-Time-100)
 *          through `sentinel-worldgen-1.5b` + Frozen `Sentinel Grid v0.1.4` + `validateIR()` +
 *          deterministic replay + real-Chrome Three.js WebGL rendering verification.
 */
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { chromium } from '../medallion-creator/node_modules/playwright-core/index.mjs';
import { classifyExperienceIntent } from '../../platform/game-agnostic/src/adapters/experience-intent/index.js';
import { generateZeroShotIR, GENERATOR_MODEL } from './generator-and-ranker.mjs';
import { createRuntimeState, stepIR, hashObject } from './ir-schema-validator.mjs';
import { handleZeroShotApi } from './api-handler.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

// Load all 3 prompt suites
const miloLines = readFileSync(path.join(ROOT, 'integration/medallion-creator/public/milo-prompts.txt'), 'utf8')
  .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const starters = JSON.parse(readFileSync(path.join(ROOT, 'integration/user-led-studio/public/starters.json'), 'utf8'));
const firstTime100 = JSON.parse(readFileSync(path.join(ROOT, 'docs/user-led-studio/first-time-100/prompts.json'), 'utf8'));

function runIntentSweep(name, items) {
  const counts = {};
  let withSpans = 0;
  const latencies = [];
  for (const item of items) {
    const t0 = performance.now();
    const res = classifyExperienceIntent(item.prompt);
    latencies.push(performance.now() - t0);
    counts[res.requestedOutput] = (counts[res.requestedOutput] || 0) + 1;
    if (res.supportingSpans.length > 0) withSpans++;
  }
  latencies.sort((a, b) => a - b);
  return {
    suite: name,
    total: items.length,
    routeCounts: counts,
    groundedSpanRatePct: Number(((withSpans / items.length) * 100).toFixed(1)),
    p50Ms: Number(latencies[Math.floor(latencies.length * 0.5)].toFixed(2)),
    p95Ms: Number(latencies[Math.floor(latencies.length * 0.95)].toFixed(2)),
  };
}

console.log(`=== PHASE A: FULL 224-PROMPT INTENT & SPAN COVERAGE (R0 + T4 CHALLENGER) ===`);
const miloItems = miloLines.map((prompt, i) => ({ id: `MILO-${String(i + 1).padStart(2, '0')}`, suite: 'transform-milo', category: 'Transform Milo', prompt }));
const starterItems = starters.map((s, i) => ({ id: `IDEA-${String(i + 1).padStart(3, '0')}`, suite: 'explore-100', category: s.category, prompt: `Build an interactive ${s.category.toLowerCase()} experience for ${s.interest}: ${s.proof}` }));
const ftItems = firstTime100.map((f) => ({ id: f.id, suite: 'first-time-100', category: f.category, title: f.title, prompt: f.prompt }));

const phaseA = [
  runIntentSweep('Transform Milo (24)', miloItems),
  runIntentSweep('Explore 100 Ideas (100)', starterItems),
  runIntentSweep('First-Time-100 Zero-Shot (100)', ftItems),
];
console.log(JSON.stringify(phaseA, null, 2));

// Phase B: Stratified 18-prompt live generation + Three.js Chrome rendering sweep
const pickByCategory = (items, maxCount) => {
  const byCat = new Map();
  for (const it of items) {
    if (!byCat.has(it.category)) byCat.set(it.category, []);
    byCat.get(it.category).push(it);
  }
  const picked = [];
  let round = 0;
  while (picked.length < maxCount) {
    let added = false;
    for (const list of byCat.values()) {
      if (list[round] && picked.length < maxCount) {
        picked.push(list[round]);
        added = true;
      }
    }
    if (!added) break;
    round++;
  }
  return picked;
};

const liveBatch = [
  ...miloItems.slice(0, 4),
  ...pickByCategory(starterItems, 6),
  ...pickByCategory(ftItems, 8),
];

console.log(`\n=== PHASE B: STRATIFIED LIVE GENERATION & CHROME RENDER SWEEP (${liveBatch.length} prompts · Model: ${GENERATOR_MODEL}) ===`);

const liveResults = [];
for (const item of liveBatch) {
  const res = await generateZeroShotIR({ prompt: item.prompt, arm: 'generator-plus-grid', seed: 42 });
  let replayDeterministic = false;
  if (res.ok && res.ir && !res.validation?.isClarification) {
    const sA1 = createRuntimeState(res.ir, 42);
    const sB1 = createRuntimeState(res.ir, 42);
    const act = res.ir.controls?.[0]?.actionId;
    const sA2 = act ? stepIR(res.ir, sA1, { type: 'action', actionId: act }) : stepIR(res.ir, sA1, { type: 'tick' });
    const sB2 = act ? stepIR(res.ir, sB1, { type: 'action', actionId: act }) : stepIR(res.ir, sB1, { type: 'tick' });
    replayDeterministic = hashObject(sA2) === hashObject(sB2);
  }
  const row = {
    id: item.id,
    suite: item.suite,
    category: item.category,
    ok: Boolean(res.ok),
    provenance: res.provenance,
    firstPassValid: Boolean(res.firstPassValid),
    skippedC2: Boolean(res.adaptiveSkippedSecondCandidate),
    latencyMs: res.latencyMs,
    tokensOut: res.tokensOut || 0,
    title: res.ir?.title || null,
    entities: res.ruleGraph?.entityCount || 0,
    deps: res.ruleGraph?.depCount || 0,
    rules: res.ruleGraph?.ruleCount || 0,
    replayDeterministic,
    errors: res.ok ? [] : (res.validation?.errors?.slice(0, 2) || [res.error || 'rejected']),
    ir: res.ok ? res.ir : null,
  };
  liveResults.push(row);
  console.log(`[${row.id.padEnd(8)} ${row.suite.padEnd(14)}] ok=${String(row.ok).padEnd(5)} prov=${String(row.provenance).padEnd(10)} ${String(Math.round(row.latencyMs || 0)).padStart(5)}ms | E=${row.entities} D=${row.deps} R=${row.rules} | Replay=${row.replayDeterministic} | ${row.title || row.errors[0]}`);
}

// Verify real-Chrome Three.js WebGL rendering on ALL valid generated IRs in one fast ephemeral browser pass!
const validRows = liveResults.filter((r) => r.ok && r.ir);
let chromeRendered = 0;
let chromePageErrors = 0;

if (validRows.length > 0) {
  const html = readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  const shellMjs = readFileSync(path.join(__dirname, 'public', 'sentinel-shell.mjs'), 'utf8');
  const threeJs = readFileSync(path.resolve(__dirname, '../warehouse-robotics/observatory/node_modules/three/build/three.module.js'));
  const threeCore = readFileSync(path.resolve(__dirname, '../warehouse-robotics/observatory/node_modules/three/build/three.core.js'));
  let activePayload = null;

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && u.pathname === '/zeroshot/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(html); }
    if (req.method === 'GET' && u.pathname === '/zeroshot/sentinel-shell.mjs') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); return res.end(shellMjs); }
    if (req.method === 'GET' && u.pathname === '/warehouse/three.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); return res.end(threeJs); }
    if (req.method === 'GET' && u.pathname === '/warehouse/three.core.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); return res.end(threeCore); }
    if (req.method === 'POST' && u.pathname === '/zeroshot/api/generate' && activePayload) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(activePayload));
    }
    if (req.method === 'POST' && u.pathname.startsWith('/zeroshot/api/')) {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const out = await handleZeroShotApi(u.pathname, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', () => { chromePageErrors++; });
    await page.goto(`http://127.0.0.1:${port}/zeroshot/`);
    await page.waitForSelector('#canvasHost canvas');

    for (const vr of validRows) {
      activePayload = {
        ok: true,
        provenance: vr.provenance,
        firstPassValid: vr.firstPassValid,
        latencyMs: vr.latencyMs,
        generatorModel: GENERATOR_MODEL,
        rankerModel: 'Sentinel Grid v0.1.4',
        ir: vr.ir,
        runtimeState: createRuntimeState(vr.ir, 42),
      };
      await page.fill('#promptInput', vr.id);
      await page.click('#btnGenerate');
      await page.waitForFunction((expectedTitle) => document.getElementById('worldTitle')?.textContent === expectedTitle, vr.title, { timeout: 5000 });
      const btnCount = await page.locator('#actionButtons button').count();
      if (btnCount > 0) await page.locator('#actionButtons button').first().click();
      await page.waitForTimeout(120);
      chromeRendered++;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

const bySuite = (s) => {
  const sub = liveResults.filter((r) => r.suite === s);
  const ok = sub.filter((r) => r.ok);
  const lats = ok.map((r) => r.latencyMs).sort((a, b) => a - b);
  return {
    tested: sub.length,
    valid: ok.length,
    firstPassValid: sub.filter((r) => r.firstPassValid).length,
    replayVerified: sub.filter((r) => r.replayDeterministic).length,
    medianLatencySec: lats.length ? Number((lats[Math.floor(lats.length / 2)] / 1000).toFixed(1)) : null,
  };
};

const summary = {
  timestamp: new Date().toISOString(),
  generatorModel: GENERATOR_MODEL,
  rankerModel: 'Sentinel Grid v0.1.4 (R0)',
  phaseA_full224Coverage: phaseA,
  phaseB_liveGenerationSweep: {
    totalLiveTested: liveResults.length,
    totalValid: validRows.length,
    firstPassValid: liveResults.filter((r) => r.firstPassValid).length,
    replayVerified: liveResults.filter((r) => r.replayDeterministic).length,
    chromeThreeJsRendered: `${chromeRendered}/${validRows.length}`,
    chromePageErrors,
    bySuite: {
      transformMilo: bySuite('transform-milo'),
      explore100: bySuite('explore-100'),
      firstTime100: bySuite('first-time-100'),
    },
  },
  liveRows: liveResults.map(({ ir, ...rest }) => rest),
};

writeFileSync(path.join(__dirname, 'suite-224-results.json'), JSON.stringify(summary, null, 2));
console.log('\n=== SUMMARY ===');
console.log(JSON.stringify(summary.phaseB_liveGenerationSweep, null, 2));
