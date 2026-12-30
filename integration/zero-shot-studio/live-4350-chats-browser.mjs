#!/usr/bin/env node
/**
 * Live Chrome Verification on Running Sentinel Studio (`http://127.0.0.1:4350/medallion/`)
 * =========================================================================================
 * Exercises ALL THREE requested live chat flows through the actual Milo `#query` composer:
 *   1. Explore 100 Ideas in Milo Chat (opens Menu -> Prompts -> Games -> "echo cave", submits live!)
 *   2. Enterprise Grid in Milo Chat (opens Enterprise Grid + submits 30-day overtime/capacity/routes!)
 *   3. Transform Milo Chat (opens `#miloIdeas` -> submits live turquoise fish transformation -> `/form`!)
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../medallion-creator/node_modules/playwright-core/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(__dirname, 'screenshots');
const BASE = process.env.BASE || 'http://127.0.0.1:4350/medallion/';

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const report = { baseUrl: BASE, flows: {}, errors: [] };

try {
  // === FLOW 1: Explore 100 Ideas -> Echo Cave zero-shot in live Milo Chat ===
  {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    p.on('pageerror', (e) => report.errors.push(`explore100: ${e.message}`));
    await p.goto(BASE);
    await p.click('#openMenu');
    await p.getByRole('button', { name: 'Prompts', exact: true }).click();
    await p.waitForSelector('.suggestion');
    const promptCount = await p.locator('.suggestion').count();
    await p.selectOption('#suggestionFilter', 'Games');
    await p.fill('#menuSearch', 'echo cave');
    await p.press('#menuSearch', 'Enter');
    const reqs = [];
    p.on('request', (req) => { if (req.method() === 'POST') reqs.push(req.url()); });
    const filledPrompt = await p.inputValue('#query');
    const genPromise = p.waitForResponse((r) => r.request().method() === 'POST' && /\/(generate|world|respond)/.test(r.url()), { timeout: 150000 }).catch(() => null);
    const t0 = Date.now();
    await p.press('#query', 'Enter');
    const genRes = await genPromise;
    const genBody = genRes ? await genRes.json().catch(() => ({})) : {};
    const latencyMs = Date.now() - t0;
    await p.waitForTimeout(1000);
    const hasWorldCanvas = (await p.locator('.worldStage canvas').count()) > 0;
    await p.screenshot({ path: path.join(SHOTS, 'live-4350-explore100-milo.png') });
    report.flows.explore100MiloChat = {
      pass: Boolean(genRes && genRes.status() === 200 && (genBody.ok || hasWorldCanvas)),
      menuPromptCount: promptCount,
      filledPrompt: filledPrompt.slice(0, 90),
      postUrlsSeen: reqs,
      responseUrl: genRes?.url() || null,
      httpStatus: genRes?.status() || null,
      ok: Boolean(genBody.ok),
      provenance: genBody.provenance || null,
      generatorModel: genBody.generatorModel || null,
      title: genBody.ir?.title || null,
      hasWorldCanvas,
      latencyMs,
      screenshot: 'screenshots/live-4350-explore100-milo.png',
    };
    await p.close();
  }

  // === FLOW 2: Enterprise Grid in live Milo Chat ===
  {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    p.on('pageerror', (e) => report.errors.push(`enterprise: ${e.message}`));
    await p.goto(BASE);
    await p.fill('#query', 'Open the Enterprise Grid');
    await p.press('#query', 'Enter');
    await p.waitForTimeout(1500);
    const viewName = await p.locator('#viewName').textContent().catch(() => '');
    const iframeCount = await p.locator('iframe').count();
    await p.fill('#query', 'Compare overtime, added capacity and alternative routes over 30 days');
    const respondPromise = p.waitForResponse((r) => /\/(respond|intent|generate)/.test(r.url()), { timeout: 60000 }).catch(() => null);
    await p.press('#query', 'Enter');
    const resp = await respondPromise;
    await p.waitForTimeout(1500);
    const lastReply = await p.locator('.msg.assistant, .message.assistant, #log').last().textContent().catch(() => '');
    const viewAfter = await p.locator('#viewName').textContent().catch(() => '');
    await p.screenshot({ path: path.join(SHOTS, 'live-4350-enterprise-grid.png') });
    report.flows.enterpriseGridChat = {
      pass: !/solara/i.test(viewAfter || ''),
      viewEntered: (viewName || '').trim(),
      viewAfter30DayPrompt: (viewAfter || '').trim(),
      iframeCount,
      responseStatus: resp?.status() ?? null,
      stayedOutOfSolara: !/solara/i.test(viewAfter || ''),
      replySnippet: (lastReply || '').trim().slice(0, 140),
      screenshot: 'screenshots/live-4350-enterprise-grid.png',
    };
    await p.close();
  }

  // === FLOW 3: Transform Milo in live Milo Chat (`/form`) ===
  {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    p.on('pageerror', (e) => report.errors.push(`transformMilo: ${e.message}`));
    await p.goto(BASE);
    await p.click('#miloIdeas');
    await p.waitForSelector('#lookList article p');
    const firstTransform = await p.locator('#lookList article p').first().textContent();
    await p.click('#miloLooks header button');
    const formPromise = p.waitForResponse((r) => r.url().endsWith('/form'), { timeout: 130000 });
    const t0 = Date.now();
    await p.fill('#query', firstTransform);
    await p.press('#query', 'Enter');
    const formRes = await formPromise;
    const spec = await formRes.json();
    const latencyMs = Date.now() - t0;
    await p.waitForTimeout(1200);
    await p.screenshot({ path: path.join(SHOTS, 'live-4350-transform-milo.png') });
    report.flows.transformMiloChat = {
      pass: formRes.status() === 200 && Array.isArray(spec.actors) && spec.actors.length >= 1,
      prompt: firstTransform.slice(0, 90),
      httpStatus: formRes.status(),
      actor: spec.actors?.[0]?.name || null,
      body: spec.actors?.[0]?.body || null,
      surface: spec.actors?.[0]?.design?.surface || null,
      settingPlace: spec.setting?.place || null,
      latencyMs,
      screenshot: 'screenshots/live-4350-transform-milo.png',
    };
    await p.close();
  }

  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
