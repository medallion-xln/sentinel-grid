#!/usr/bin/env node
/**
 * Real-Chrome Verification of the Gamified 3x3 Grid Loadout Board + Cyber Grid Framing
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../medallion-creator/node_modules/playwright-core/index.mjs';
import { handleZeroShotApi } from './api-handler.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(__dirname, 'screenshots');
mkdirSync(SHOTS, { recursive: true });

const html = readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
const shellMjs = readFileSync(path.join(__dirname, 'public', 'sentinel-shell.mjs'), 'utf8');
const threeJs = readFileSync(path.resolve(__dirname, '../warehouse-robotics/observatory/node_modules/three/build/three.module.js'));
const threeCore = readFileSync(path.resolve(__dirname, '../warehouse-robotics/observatory/node_modules/three/build/three.core.js'));

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && u.pathname === '/zeroshot/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(html); }
  if (req.method === 'GET' && u.pathname === '/zeroshot/sentinel-shell.mjs') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); return res.end(shellMjs); }
  if (req.method === 'GET' && u.pathname === '/warehouse/three.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); return res.end(threeJs); }
  if (req.method === 'GET' && u.pathname === '/warehouse/three.core.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); return res.end(threeCore); }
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/zeroshot/`);
  await page.waitForSelector('#loadoutBoard .gridSocket');
  assert.equal(await page.locator('#loadoutBoard .gridSocket').count(), 9);

  // Select Enterprise Grid environment and socket Cyber Grid + Enterprise Grid + AOE cores!
  await page.selectOption('#envSelect', 'enterprise-grid');
  await page.click('[data-core="cyber-grid"]');
  await page.click('[data-core="enterprise-grid"]');
  await page.click('[data-core="aoe-grid"]');
  await page.waitForTimeout(200);

  const state = await page.evaluate(() => window.__zeroshotLoadout);
  const preview = await page.locator('#cyberFramePreview').textContent();
  assert.ok(state.synergies.includes('Fortress Supply Chain'), `Expected Fortress Supply Chain synergy, got ${JSON.stringify(state)}`);
  assert.ok(state.synergies.includes('Verified Threat Intel'));
  assert.match(preview, /Cyber Grid armed inside Enterprise Grid/);
  await page.screenshot({ path: path.join(SHOTS, 'grid-placement-game.png') });
  assert.equal(errors.length, 0, `Errors: ${errors.join('; ')}`);
  console.log(JSON.stringify({ pass: true, loadout: state, preview, screenshot: 'screenshots/grid-placement-game.png' }, null, 2));
} finally {
  await browser.close();
  server.close();
}
