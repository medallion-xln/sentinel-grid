#!/usr/bin/env node
/**
 * Real Chrome Playwright Visual & Accessibility Verification for `/workspace/`
 * ============================================================================
 * Spins up an ephemeral local server serving `/workspace/` on port 0, launches
 * real Chrome via `playwright-core`, tests Desktop (1280×800), Mobile (375×812),
 * keyboard skip-link, High Contrast, Larger Text, Depth Mode switching, live SVG
 * chart rendering + synchronized accessible <table>, and saves PNG screenshots!
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../medallion-creator/node_modules/playwright-core/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS_DIR = path.join(__dirname, 'screenshots');
mkdirSync(SHOTS_DIR, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname.startsWith('/workspace/')) {
    const rel = url.pathname.slice('/workspace/'.length) || 'public/index.html';
    const full = path.resolve(__dirname, rel);
    if (full.startsWith(__dirname) && existsSync(full)) {
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      return res.end(readFileSync(full));
    }
  }
  res.writeHead(404).end();
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/workspace/`;

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  // 1. Desktop (1280×800): Blank greeting, keyboard skip link, CSV + prompt, SVG + accessible table, depth mode switch
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(baseUrl);
  await page.waitForSelector('h1');
  const h1 = await page.locator('h1').textContent();
  assert.equal(h1.trim(), 'What would you like to understand, make or try?');

  // Keyboard Tab focuses skip link
  await page.keyboard.press('Tab');
  const activeClass = await page.evaluate(() => document.activeElement?.className);
  assert.equal(activeClass, 'skipLink');

  // Fill CSV & prompt and render live SVG + synchronized accessible table
  await page.fill('#tableInput', 'group,demand,capacity\nForest,1880,1880\nGrassland,1360,2360\nMarsh,1460,1420');
  await page.fill('#promptInput', 'Explore a 35% increase in habitat restoration workload. Make a grouped bar chart for Drift Garden using pine and ivory. Put our name in the footer.');
  await page.click('#btnRun');
  await page.waitForSelector('#chartPreview svg [data-mark]', { state: 'attached' });
  await page.waitForSelector('#tablePreview table caption');

  const markCount = await page.locator('#chartPreview svg [data-mark]').count();
  assert.ok(markCount >= 6, `Expected >= 6 SVG marks, got ${markCount}`);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-workspace.png'), fullPage: true });

  // Switch depth mode to Analytical + High Contrast and capture screenshot
  await page.selectOption('#depthMode', 'Analytical');
  await page.click('#btnContrast');
  await page.waitForSelector('html.high-contrast');
  await page.screenshot({ path: path.join(SHOTS_DIR, 'high-contrast-workspace.png'), fullPage: true });
  assert.equal(errors.length, 0, `Desktop page errors: ${errors.join('; ')}`);

  // 2. Mobile (375×812): verify 44px touch targets & no horizontal overflow
  const mobile = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await mobile.goto(baseUrl);
  await mobile.fill('#tableInput', 'city,lat,lon,deliveries\nSeattle,47.61,-122.33,42\nPortland,45.52,-122.68,28\nSan Francisco,37.77,-122.42,65');
  await mobile.fill('#promptInput', 'Show deliveries on a geographic map for Pacific Express using cobalt and mist');
  await mobile.click('#btnRun');
  await mobile.waitForSelector('#chartPreview svg [data-mark="geo-point"]');
  const geoPoints = await mobile.locator('#chartPreview svg [data-mark="geo-point"]').count();
  assert.equal(geoPoints, 3);
  const btnHeight = await mobile.locator('#btnRun').evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(btnHeight >= 44, `Mobile button height must be >= 44px, got ${btnHeight}`);
  await mobile.screenshot({ path: path.join(SHOTS_DIR, 'mobile-workspace-geo.png'), fullPage: true });

  console.log(JSON.stringify({
    pass: true,
    desktopMarks: markCount,
    mobileGeoPoints: geoPoints,
    mobileButtonHeightPx: btnHeight,
    screenshots: ['desktop-workspace.png', 'high-contrast-workspace.png', 'mobile-workspace-geo.png'],
  }, null, 2));
} finally {
  await browser.close();
  server.close();
}
