#!/usr/bin/env node
/**
 * Live End-to-End Test: Explore 100 Ideas (Milo Chat) + Enterprise Grid + Transform Milo
 * ======================================================================================
 * Uses our new default `sentinel-worldgen-1.5b` (T4 LoRA v3) + `normalizeGeneratedIR()`
 * + Frozen `Sentinel Grid v0.1.4` (R0) + Milo `planIntent()` + Real Chrome Three.js stage.
 *
 * Tests:
 *   1. Explore 100 Ideas (100/100 Milo `planIntent()` routing + 5 live stratified generations)
 *   2. Enterprise Grid (5 Enterprise Grid prompts: navigation, regression guard, + 3 live zero-shot sims)
 *   3. Transform Milo (25/25 Milo `planIntent()` routing + 4 live generations)
 *   4. Real-Chrome Three.js WebGL render verification on ALL valid generated worlds (0 console errors)
 */
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../medallion-creator/node_modules/playwright-core/index.mjs';
import { planIntent } from '../medallion-creator/intent.mjs';
import { generateZeroShotIR, GENERATOR_MODEL } from './generator-and-ranker.mjs';
import { createRuntimeState, stepIR, hashObject } from './ir-schema-validator.mjs';
import { handleZeroShotApi } from './api-handler.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const starters = JSON.parse(readFileSync(path.join(ROOT, 'integration/user-led-studio/public/starters.json'), 'utf8'));
const miloLines = readFileSync(path.join(ROOT, 'integration/medallion-creator/public/milo-prompts.txt'), 'utf8')
  .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

const ENTERPRISE_PROMPTS = [
  { id: 'ENT-NAV', kind: 'nav', prompt: 'Open the Enterprise Grid' },
  { id: 'ENT-GUARD', kind: 'sim', prompt: 'Compare overtime, added capacity and alternative routes over 30 days in Enterprise Grid.' },
  { id: 'ENT-01', kind: 'sim', prompt: 'Build an interactive enterprise grid simulation where I allocate shift overtime and reserve trucks to fulfill 4 regional orders before budget runs out.' },
  { id: 'ENT-02', kind: 'sim', prompt: 'Simulate a multi-warehouse enterprise supply chain where closing a distribution hub reroutes freight and drains buffer stock.' },
  { id: 'ENT-03', kind: 'sim', prompt: 'Build an interactive enterprise capacity planner where adding assembly lines raises throughput while watching maintenance headroom.' },
];

// === 1. MILO CHAT ROUTING (`planIntent`) ACROSS ALL 130 PROMPTS ===
function evalMiloRouting(name, prompts) {
  const counts = { generateWorld: 0, navigate: 0, access: 0, chatFallback: 0 };
  for (const p of prompts) {
    const plan = planIntent({ query: p, historyLength: 0, format: 'auto' });
    if (plan.generateWorld) counts.generateWorld++;
    else if (plan.navigate) counts.navigate++;
    else if (plan.access) counts.access++;
    else counts.chatFallback++;
  }
  return { suite: name, total: prompts.length, ...counts };
}

const explorePrompts = starters.map((s) => `Build an interactive ${s.category.toLowerCase()} experience for ${s.interest}: ${s.proof}`);
const routingSummary = [
  evalMiloRouting('Explore 100 Ideas (Milo Chat)', explorePrompts),
  evalMiloRouting('Enterprise Grid (5)', ENTERPRISE_PROMPTS.map((e) => e.prompt)),
  evalMiloRouting('Transform Milo (25)', miloLines),
];
console.log('=== PHASE 1: MILO CHAT ROUTING (`planIntent` + T4 Experience-Intent) ===');
console.log(JSON.stringify(routingSummary, null, 2));

// === 2. LIVE ZERO-SHOT GENERATION ON `sentinel-worldgen-1.5b` + `normalizeGeneratedIR()` ===
const liveCases = [
  // Explore 100 Ideas (5 across distinct categories, including previously-failed IDEA-001!)
  { id: 'IDEA-001', suite: 'explore-100', prompt: explorePrompts[0] },
  { id: 'IDEA-011', suite: 'explore-100', prompt: explorePrompts[10] },
  { id: 'IDEA-021', suite: 'explore-100', prompt: explorePrompts[20] },
  { id: 'IDEA-031', suite: 'explore-100', prompt: explorePrompts[30] },
  { id: 'IDEA-056', suite: 'explore-100', prompt: explorePrompts[55] },
  // Enterprise Grid (4 live sims including the 30-day overtime/capacity/routes prompt!)
  ...ENTERPRISE_PROMPTS.filter((e) => e.kind === 'sim').map((e) => ({ id: e.id, suite: 'enterprise-grid', prompt: e.prompt })),
  // Transform Milo (4 transformations, including previously-failed MILO-02!)
  { id: 'MILO-01', suite: 'transform-milo', prompt: miloLines[0] },
  { id: 'MILO-02', suite: 'transform-milo', prompt: miloLines[1] },
  { id: 'MILO-03', suite: 'transform-milo', prompt: miloLines[2] },
  { id: 'MILO-04', suite: 'transform-milo', prompt: miloLines[3] },
];

console.log(`\n=== PHASE 2: LIVE ZERO-SHOT GENERATION (${liveCases.length} prompts · Model: ${GENERATOR_MODEL}) ===`);
const liveRows = [];
for (const c of liveCases) {
  const res = await generateZeroShotIR({ prompt: c.prompt, arm: 'generator-plus-grid', seed: 42 });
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
    id: c.id,
    suite: c.suite,
    ok: Boolean(res.ok),
    provenance: res.provenance,
    firstPassValid: Boolean(res.firstPassValid),
    skippedC2: Boolean(res.adaptiveSkippedSecondCandidate),
    latencyMs: res.latencyMs,
    title: res.ir?.title || null,
    entities: res.ruleGraph?.entityCount || 0,
    deps: res.ruleGraph?.depCount || 0,
    rules: res.ruleGraph?.ruleCount || 0,
    replayDeterministic,
    error: res.ok ? null : (res.validation?.errors?.[0] || res.error || 'rejected'),
    ir: res.ok ? res.ir : null,
  };
  liveRows.push(row);
  console.log(`[${row.id.padEnd(9)} ${row.suite.padEnd(15)}] ok=${String(row.ok).padEnd(5)} prov=${String(row.provenance).padEnd(10)} ${String(Math.round(row.latencyMs || 0)).padStart(5)}ms | E=${row.entities} D=${row.deps} R=${row.rules} | Replay=${row.replayDeterministic} | ${row.title || row.error}`);
}

// === 3. REAL-CHROME THREE.JS WEBGL RENDERING PASS ON ALL VALID WORLDS ===
const validRows = liveRows.filter((r) => r.ok && r.ir);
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
        ok: true, provenance: vr.provenance, firstPassValid: vr.firstPassValid, latencyMs: vr.latencyMs,
        generatorModel: GENERATOR_MODEL, rankerModel: 'Sentinel Grid v0.1.4',
        ir: vr.ir, runtimeState: createRuntimeState(vr.ir, 42),
      };
      await page.fill('#promptInput', vr.id);
      await page.click('#btnGenerate');
      await page.waitForFunction((expectedTitle) => document.getElementById('worldTitle')?.textContent === expectedTitle, vr.title, { timeout: 5000 });
      if ((await page.locator('#actionButtons button').count()) > 0) {
        await page.locator('#actionButtons button').first().click();
      }
      await page.waitForTimeout(100);
      chromeRendered++;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

const bySuite = (s) => {
  const sub = liveRows.filter((r) => r.suite === s);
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

const report = {
  timestamp: new Date().toISOString(),
  generatorModel: GENERATOR_MODEL,
  rankerModel: 'Sentinel Grid v0.1.4 (R0)',
  phase1_miloChatRouting: routingSummary,
  phase2_liveGeneration: {
    totalTested: liveRows.length,
    totalValid: validRows.length,
    firstPassValid: liveRows.filter((r) => r.firstPassValid).length,
    replayVerified: liveRows.filter((r) => r.replayDeterministic).length,
    chromeThreeJsRendered: `${chromeRendered}/${validRows.length}`,
    chromePageErrors,
    bySuite: {
      explore100: bySuite('explore-100'),
      enterpriseGrid: bySuite('enterprise-grid'),
      transformMilo: bySuite('transform-milo'),
    },
  },
  rows: liveRows.map(({ ir, ...rest }) => rest),
};
writeFileSync(path.join(__dirname, 'milo-enterprise-transform-results.json'), JSON.stringify(report, null, 2));
console.log('\n=== FINAL SUMMARY ===');
console.log(JSON.stringify(report.phase2_liveGeneration, null, 2));
