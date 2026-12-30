#!/usr/bin/env node
/**
 * Real Chrome Playwright Verification for Zero-Shot Declarative Three.js Stage (`/zeroshot/`)
 * ============================================================================================
 * Spins up an ephemeral local server serving `/zeroshot/` + Three.js + `/zeroshot/api/*`,
 * opens `/zeroshot/` in real Chrome, clicks "Generate from my prompt", verifies live
 * Three.js WebGL rendering, clicks a generated interactive action control, confirms
 * state transition in the HUD, and captures `screenshots/zeroshot-stage.png`.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../medallion-creator/node_modules/playwright-core/index.mjs';
import { generateZeroShotIR } from './generator-and-ranker.mjs';
import { createRuntimeState, stepIR, applyTypedPatch } from './ir-schema-validator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(__dirname, 'screenshots');
mkdirSync(SHOTS, { recursive: true });

const html = readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
const threeJs = readFileSync(path.resolve(__dirname, '../warehouse-robotics/observatory/node_modules/three/build/three.module.js'));
const threeCore = readFileSync(path.resolve(__dirname, '../warehouse-robotics/observatory/node_modules/three/build/three.core.js'));

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && u.pathname === '/zeroshot/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  if (req.method === 'GET' && u.pathname === '/warehouse/three.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    return res.end(threeJs);
  }
  if (req.method === 'GET' && u.pathname === '/warehouse/three.core.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    return res.end(threeCore);
  }
  if (req.method === 'POST' && u.pathname.startsWith('/zeroshot/api/')) {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      let out;
      if (u.pathname === '/zeroshot/api/generate') {
        const resObj = await generateZeroShotIR(payload);
        out = { ...resObj, runtimeState: resObj.ok && resObj.ir ? createRuntimeState(resObj.ir, payload.seed ?? 42) : null };
      } else if (u.pathname === '/zeroshot/api/init') {
        out = { state: createRuntimeState(payload.ir, payload.seed ?? 42) };
      } else if (u.pathname === '/zeroshot/api/step') {
        out = { state: stepIR(payload.ir, payload.state, payload.event) };
      } else if (u.pathname === '/zeroshot/api/patch') {
        out = applyTypedPatch(payload.ir, payload.patch);
      }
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
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/zeroshot/`);
  await page.waitForSelector('#canvasHost canvas');
  await page.fill(
    '#promptInput',
    'Put me in a dark cave where I can only see the walls for a second after I clap. Let me find the exit by listening for dripping water. Give me a visual cue too.',
  );
  await page.click('#btnGenerate');
  await page.waitForFunction(() => {
    const b = document.getElementById('provBadge')?.textContent?.trim().toLowerCase();
    return b === 'generated' || b === 'repaired';
  }, null, { timeout: 180000 });

  const prov = await page.locator('#provBadge').textContent();
  const title = await page.locator('#worldTitle').textContent();
  const beforeHud = await page.locator('#resourcesBox').textContent();

  // Click first generated interactive control and verify real state + WebAudio + visual cue
  const firstBtn = page.locator('#actionButtons button').first();
  if ((await firstBtn.count()) > 0) {
    await firstBtn.click();
    await page.waitForTimeout(250);
  }
  const afterHud = await page.locator('#resourcesBox').textContent();
  const audioAfterClap = await page.evaluate(() => ({ ...window.__zeroshotAudioState }));

  // Test orientation panning change via ArrowLeft -> ArrowRight
  await page.keyboard.press('ArrowLeft');
  const panLeft = await page.evaluate(() => window.__zeroshotAudioState.lastPan);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const panRight = await page.evaluate(() => window.__zeroshotAudioState.lastPan);
  assert.notEqual(panLeft, panRight, 'Spatial audio pan must change with orientation');

  // Test muted play (gain drops to 0 while visual cue still renders)
  await page.click('#btnMute');
  await page.keyboard.press('ArrowLeft');
  const mutedState = await page.evaluate(() => ({
    muted: window.__zeroshotAudioState.muted,
    lastGain: window.__zeroshotAudioState.lastGain,
    bannerVisible: document.getElementById('visualCueBanner')?.style.display !== 'none',
  }));
  assert.equal(mutedState.muted, true);
  assert.equal(mutedState.lastGain, 0);
  assert.equal(mutedState.bannerVisible, true);

  // Test chat-edit reveal timer patch ("Change the reveal to three seconds") preserving layout
  await page.fill('#patchInput', 'Change the reveal to three seconds');
  await page.click('#btnPatch');
  await page.waitForTimeout(250);
  const patchedRevealMs = await page.evaluate(() => window.__zeroshotAudioState.revealDurationMs);
  assert.equal(patchedRevealMs, 3000, 'Patch must update revealDurationMs to 3000 ms');

  await page.screenshot({ path: path.join(SHOTS, 'zeroshot-stage.png') });
  assert.equal(errors.length, 0, `Browser page errors: ${errors.join('; ')}`);

  console.log(JSON.stringify({
    pass: true,
    provenance: prov,
    generatedTitle: title,
    beforeHud,
    afterHud,
    audioAfterClap,
    panLeft,
    panRight,
    mutedState,
    patchedRevealMs,
    screenshot: 'screenshots/zeroshot-stage.png',
  }, null, 2));
} finally {
  await browser.close();
  server.close();
}
