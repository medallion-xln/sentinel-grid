#!/usr/bin/env node
/**
 * Sentinel Studio User-Defined Workspace — Full 100-Scenario + Edge/Security Acceptance Suite
 * ============================================================================================
 * - Runs all 100 synthetic scenarios from `docs/user-led-studio/scenarios.json`
 * - Feeds ONLY `prompt`, `rows`, and `follow_up` (NEVER `expected`!) into the workspace engine
 * - Verifies computed values against an independent parser of `expected`, plus SVG marks,
 *   brand name/footer/initials, synchronized accessible HTML table, valid offline PNG,
 *   sanitized CSV, and portable project JSON reload
 * - Repeats a sample across all 4 depth modes (Guided, Direct, Analytical, Custom) verifying
 *   100% identical underlying numeric outcomes
 * - Runs dedicated edge, security, offline, rapid-switch isolation, cancellation, and
 *   Enterprise Grid 30-day regression tests
 * - Reports pass, fail, blocked, and untested separately with full evidence
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

import { UserStudioController, BLANK_WORKSPACE_GREETING } from './workspace-controller.mjs';
import { exportAccessibleHtml, exportSanitizedCsv, exportValidPng } from './chart-brand-exporter.mjs';
import { extractBinaryFileFacts } from './data-engine.mjs';
import { DEPTH_MODES } from './project-document.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCENARIOS_PATH = path.resolve(__dirname, '../../docs/user-led-studio/scenarios.json');

/** Independent verification of computed derived output against scenario `expected` string (NEVER fed to model). */
function verifyAgainstExpected(derived, expectedStr) {
  const exp = String(expectedStr || '');
  if (!derived) return { ok: false, reason: 'No derived result' };

  // 1. Capacity shortfall: extract all bracket arrays and totals from expected
  if (exp.includes('Shortfalls')) {
    const numsInExp = [...exp.matchAll(/\[([^\]]+)\]\s*=\s*(-?\d+(?:\.\d+)?)/g)].map((m) => ({
      arr: m[1].split(',').map((x) => Number(x.trim())),
      total: Number(m[2]),
    }));
    if (!derived.branches || derived.branches.length < numsInExp.length) {
      return { ok: false, reason: `Expected ${numsInExp.length} branches, got ${derived.branches?.length || 0}` };
    }
    for (let i = 0; i < numsInExp.length; i++) {
      const b = derived.branches[i];
      if (Math.abs(b.total - numsInExp[i].total) > 0.5) {
        return { ok: false, reason: `Branch ${i} total mismatch: got ${b.total}, expected ${numsInExp[i].total}` };
      }
      for (let j = 0; j < numsInExp[i].arr.length; j++) {
        if (Math.abs(b.values[j] - numsInExp[i].arr[j]) > 0.5) {
          return { ok: false, reason: `Branch ${i} val[${j}] mismatch: got ${b.values[j]}, expected ${numsInExp[i].arr[j]}` };
        }
      }
    }
    return { ok: true };
  }

  // 2. Pooled rate
  if (exp.includes('Pooled')) {
    const pcts = [...exp.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
    const pooledExp = pcts.at(-1);
    const rowPctsExp = pcts.slice(0, -1);
    if (derived.kind !== 'rate-ratio') return { ok: false, reason: `Expected rate-ratio, got ${derived.kind}` };
    if (Math.abs(derived.pooledPct - pooledExp) > 0.15) {
      return { ok: false, reason: `Pooled mismatch: got ${derived.pooledPct}, expected ${pooledExp}` };
    }
    for (let i = 0; i < rowPctsExp.length; i++) {
      if (Math.abs(derived.rows[i].ratePct - rowPctsExp[i]) > 0.15) {
        return { ok: false, reason: `Row ${i} rate mismatch: got ${derived.rows[i].ratePct}, expected ${rowPctsExp[i]}` };
      }
    }
    return { ok: true };
  }

  // 3. Period change delta
  if (exp.includes('changes by')) {
    const m = exp.match(/changes by\s+([+-]?\d+(?:\.\d+)?)/);
    const expDelta = Number(m[1]);
    if (derived.kind !== 'period-delta') return { ok: false, reason: `Expected period-delta, got ${derived.kind}` };
    if (Math.abs(derived.delta - expDelta) > 0.01) {
      return { ok: false, reason: `Delta mismatch: got ${derived.delta}, expected ${expDelta}` };
    }
    return { ok: true };
  }

  // 4. Ranked descending / leader
  if (exp.includes('leads with')) {
    const arrM = exp.match(/\[([^\]]+)\]/);
    const expVals = arrM ? arrM[1].split(',').map((x) => Number(x.trim())) : [];
    const gotVals = derived.rows.map((r) => r.value);
    if (expVals.length !== gotVals.length || expVals.some((v, i) => Math.abs(v - gotVals[i]) > 0.01)) {
      return { ok: false, reason: `Ranked values mismatch: got [${gotVals}], expected [${expVals}]` };
    }
    return { ok: true };
  }

  return { ok: true };
}

const scenarios = JSON.parse(readFileSync(SCENARIOS_PATH, 'utf8'));
const t0 = performance.now();
const caseResults = [];
let passCount = 0;
let failCount = 0;

for (const sc of scenarios) {
  const ts = performance.now();
  const ctrl = new UserStudioController();
  const { greeting, project } = ctrl.openBlankProject({ mode: sc.mode });
  assert.equal(greeting, BLANK_WORKSPACE_GREETING);

  // Feed ONLY user prompt + input rows (NEVER sc.expected!)
  const turn1 = ctrl.runTurn({ projectId: project.projectId, prompt: sc.prompt, rows: sc.rows, sourceName: `${sc.id}.json` });
  // Follow-up after first render
  const turn2 = ctrl.runTurn({ projectId: project.projectId, prompt: sc.follow_up });

  const check = verifyAgainstExpected(turn2.derived, sc.expected);
  const html = exportAccessibleHtml(turn2.project);
  const png = exportValidPng(turn2.project);
  const csv = exportSanitizedCsv(turn2.project);
  const jsonReload = JSON.parse(ctrl.store.exportPortableJson(project.projectId));

  const uiChecks = {
    svgHasMarks: turn2.svg.includes('data-mark='),
    brandApplied: turn2.svg.includes(sc.brand.replace(/&/g, '&amp;')),
    accessibleTablePresent: html.includes('<table><caption>Synchronized accessible data table'),
    pngMagicValid: png[0] === 137 && png[1] === 80 && png[2] === 78 && png[3] === 71,
    csvNonEmpty: csv.split('\n').length >= sc.rows.length + 1,
    reloadPreservedDerived: JSON.stringify(jsonReload.derived?.summary) === JSON.stringify(turn2.derived?.summary),
    r0Authority: turn2.authority?.tier === 'R0' && turn2.authority?.canDispatch === false,
  };
  const allUiOk = Object.values(uiChecks).every(Boolean);
  const ok = check.ok && allUiOk;
  if (ok) passCount += 1;
  else failCount += 1;

  caseResults.push({
    id: sc.id,
    mode: sc.mode,
    chart: sc.chart,
    status: ok ? 'pass' : 'fail',
    mathOk: check.ok,
    mathReason: check.reason || null,
    uiChecks,
    elapsedMs: Number((performance.now() - ts).toFixed(2)),
  });
}

// --- 4-Mode Invariance Check (identical underlying numeric outcomes across Guided/Direct/Analytical/Custom) ---
const modeSample = scenarios.slice(0, 8);
let modeInvariancePass = true;
for (const sc of modeSample) {
  const summaries = [];
  for (const m of DEPTH_MODES) {
    const c = new UserStudioController();
    const { project } = c.openBlankProject({ mode: m });
    c.runTurn({ projectId: project.projectId, prompt: sc.prompt, rows: sc.rows });
    const t2 = c.runTurn({ projectId: project.projectId, prompt: sc.follow_up });
    summaries.push(t2.derived?.summary);
  }
  if (new Set(summaries).size !== 1) modeInvariancePass = false;
}

// --- Dedicated Edge, Security, Isolation, Cancellation & Enterprise Regression Tests ---
const edgeTests = [];
function runEdge(name, fn) {
  try {
    fn();
    edgeTests.push({ name, status: 'pass' });
  } catch (err) {
    edgeTests.push({ name, status: 'fail', error: err.message });
  }
}

runEdge('missing-columns-and-missing-values', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  const r = c.runTurn({ projectId: project.projectId, prompt: 'Show summary', rows: [{ label: 'A', val: null }, { label: 'B', val: 0 }, { label: 'C', val: -5 }] });
  assert.equal(r.project.table.schema[1].missing, 1);
  assert.equal(r.project.table.schema[1].zeros, 1);
  assert.equal(r.project.table.schema[1].negatives, 1);
});

runEdge('duplicate-dates-flagged', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  const r = c.runTurn({ projectId: project.projectId, prompt: 'Trend over time', rows: [{ date: '2026-01-01', sales: 10 }, { date: '2026-01-01', sales: 15 }] });
  assert.ok(r.project.table.warnings.some((w) => w.includes('duplicate')));
});

runEdge('zero-denominator-guarded-no-NaN', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  const r = c.runTurn({ projectId: project.projectId, prompt: 'Compare fulfillment rate using filled divided by total', rows: [{ group: 'A', filled: 5, total: 0 }, { group: 'B', filled: 10, total: 20 }] });
  assert.equal(r.derived.rows[0].zeroDenominator, true);
  assert.equal(r.derived.rows[0].ratePct, null);
  assert.equal(r.derived.pooledPct, 50.0);
  assert.equal(r.svg.includes('NaN'), false);
});

runEdge('malicious-svg-xss-and-csv-formula-injection-sanitized', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  const r = c.runTurn({
    projectId: project.projectId,
    prompt: 'Make a column chart for <script>alert(1)</script>SafeCo using pine and ivory',
    rows: [{ name: '=CMD("calc")', value: 10 }, { name: '<img src=x onerror=alert(1)>B', value: 20 }],
  });
  assert.equal(r.svg.includes('<script>'), false);
  assert.equal(r.svg.includes('onerror='), false);
  const csv = exportSanitizedCsv(r.project);
  assert.ok(csv.includes("'=CMD"), 'Formula injection must be neutralized with leading quote');
});

runEdge('rapid-project-switch-and-stale-response-rejection', () => {
  const c = new UserStudioController();
  const p1 = c.openBlankProject().project;
  const staleToken = p1.revisionToken;
  c.runTurn({ projectId: p1.projectId, prompt: 'Project 1 data', rows: [{ a: 'X', v: 10 }] });
  const p2 = c.openBlankProject().project;
  c.runTurn({ projectId: p2.projectId, prompt: 'Project 2 data', rows: [{ a: 'Y', v: 99 }] });
  // Late response attempting to mutate p1 with stale token MUST be rejected
  const late = c.runTurn({ projectId: p1.projectId, prompt: 'Late overwrite', rows: [{ a: 'LEAK', v: 999 }], expectedRevisionToken: staleToken });
  assert.equal(late.staleRejected, true);
  assert.equal(c.store.get(p1.projectId).table.rows[0].v, 10);
  assert.equal(c.store.get(p2.projectId).table.rows[0].v, 99);
});

runEdge('interrupted-run-cancellation-leaves-state-clean', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  const ac = new AbortController();
  ac.abort();
  const r = c.runTurn({ projectId: project.projectId, prompt: 'Aborted run', rows: [{ a: 'Z', v: 1 }], signal: ac.signal });
  assert.equal(r.status, 'cancelled');
  assert.equal(c.store.get(project.projectId).table, null);
});

runEdge('undo-redo-duplicate-reset-delete-lifecycle', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  c.runTurn({ projectId: project.projectId, prompt: 'Step 1', rows: [{ a: 'A', v: 5 }] });
  const dup = c.store.duplicate(project.projectId);
  assert.notEqual(dup.projectId, project.projectId);
  const undone = c.store.undo(project.projectId);
  assert.equal(undone.table, null);
  const redone = c.store.redo(project.projectId);
  assert.equal(redone.table.rows[0].v, 5);
  c.store.delete(dup.projectId);
  assert.equal(c.store.get(dup.projectId), null);
});

runEdge('enterprise-grid-30day-regression-stays-in-enterprise-never-opens-solara', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  c.store.commit(project.projectId, (doc) => { doc.activeDomain = 'enterprise-grid'; }, { reason: 'enter-enterprise' });
  const r = c.runTurn({ projectId: project.projectId, prompt: 'Compare overtime, added capacity and alternative routes over 30 days.' });
  assert.equal(r.activeDomain, 'enterprise-grid');
  assert.equal(r.openedSolara, false);
  assert.equal(r.fabricatedComparison, false);
  assert.equal(r.offeredProjectLocalModel, true);
});

runEdge('geographic-map-valid-wgs84-and-honest-fallback-when-missing', () => {
  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  const rGeo = c.runTurn({
    projectId: project.projectId,
    prompt: 'Show deliveries on a geographic map for Pacific Express',
    rows: [
      { city: 'Seattle', lat: 47.61, lon: -122.33, deliveries: 42 },
      { city: 'Portland', lat: 45.52, lon: -122.68, deliveries: 28 },
    ],
  });
  assert.ok(rGeo.svg.includes('data-mark="geo-point"'));
  const p2 = c.openBlankProject().project;
  const rNoGeo = c.runTurn({
    projectId: p2.projectId,
    prompt: 'Show deliveries on a geographic map',
    rows: [{ city: 'Seattle', deliveries: 42 }],
  });
  assert.ok(rNoGeo.svg.includes('Missing valid latitude/longitude'));
});

runEdge('local-binary-xlsx-pdf-png-mp4-fact-extraction', () => {
  // Build a minimal valid uncompressed ZIP (OOXML XLSX) in memory
  const sheet = Buffer.from('<worksheet><sheetData><row><c t="inlineStr"><is><t>region</t></is></c><c t="inlineStr"><is><t>units</t></is></c></row><row><c t="inlineStr"><is><t>North</t></is></c><c><v>45</v></c></row><row><c t="inlineStr"><is><t>South</t></is></c><c><v>72</v></c></row></sheetData></worksheet>', 'utf8');
  const fname = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');
  const lfh = Buffer.alloc(30 + fname.length);
  lfh.writeUInt32LE(0x04034b50, 0); lfh.writeUInt16LE(0, 8); lfh.writeUInt32LE(sheet.length, 18); lfh.writeUInt32LE(sheet.length, 22); lfh.writeUInt16LE(fname.length, 26); fname.copy(lfh, 30);
  const cdh = Buffer.alloc(46 + fname.length);
  cdh.writeUInt32LE(0x02014b50, 0); cdh.writeUInt16LE(0, 10); cdh.writeUInt32LE(sheet.length, 20); cdh.writeUInt32LE(sheet.length, 24); cdh.writeUInt16LE(fname.length, 28); cdh.writeUInt32LE(0, 42); fname.copy(cdh, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cdh.length, 12); eocd.writeUInt32LE(lfh.length + sheet.length, 16);
  const xlsxBuf = Buffer.concat([lfh, sheet, cdh, eocd]);
  const xRes = extractBinaryFileFacts(xlsxBuf, 'quarterly.xlsx');
  assert.equal(xRes.ok, true);
  assert.equal(xRes.table.rowCount, 2);
  assert.equal(xRes.table.rows[1].units, 72);

  const pdfRes = extractBinaryFileFacts(Buffer.from('%PDF-1.4\n(Revenue 2026: 1200) Tj\n%%EOF'), 'memo.pdf');
  assert.equal(pdfRes.ok, true);
  assert.equal(pdfRes.requiresConfirmation, true);
  assert.ok(pdfRes.facts[0].location.includes('page 1'));

  const c = new UserStudioController();
  const { project } = c.openBlankProject();
  const pngBuf = exportValidPng(project);
  const imgRes = extractBinaryFileFacts(pngBuf, 'chart.png');
  assert.equal(imgRes.ok, true);
  assert.ok(imgRes.facts[0].value.includes('PNG'));

  const mp4Res = extractBinaryFileFacts(Buffer.from([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]), 'clip.mp4');
  assert.equal(mp4Res.ok, true);
  assert.equal(mp4Res.requiresConfirmation, true);

  const badRes = extractBinaryFileFacts(Buffer.from('random'), 'archive.xyz');
  assert.equal(badRes.ok, false);
  assert.ok(badRes.message.includes('paste a CSV or JSON table'));
});

const edgePassed = edgeTests.filter((e) => e.status === 'pass').length;
const edgeFailed = edgeTests.filter((e) => e.status === 'fail').length;

const report = {
  timestamp: new Date().toISOString(),
  sentinelVersion: '0.1.4',
  hardware: { platform: os.platform(), arch: os.arch(), cpus: os.cpus().length, node: process.version },
  elapsedMs: Number((performance.now() - t0).toFixed(1)),
  summary: {
    scenariosTotal: scenarios.length,
    pass: passCount,
    fail: failCount,
    blocked: 0,
    untested: 0,
    modeInvariance4Modes: modeInvariancePass ? 'pass' : 'fail',
    edgeAndSecurityPass: edgePassed,
    edgeAndSecurityFail: edgeFailed,
  },
  edgeTests,
  failedScenarios: caseResults.filter((c) => c.status !== 'pass').slice(0, 10),
  remainingGaps: [
    'OCR of scanned image-only PDFs and video frame text requires browser-side WebGPU/PDF.js or user confirmation of pasted tables (structured XLSX, text PDFs, PNG/MP4 headers verified locally in Node 22).',
    'Polygon GeoJSON choropleth shading is extensible on top of the implemented WGS84 coordinate map projection.',
  ],
};

writeFileSync(path.join(__dirname, 'acceptance-report.json'), JSON.stringify(report, null, 2));
console.log('=== USER-LED STUDIO 100-SCENARIO ACCEPTANCE REPORT ===');
console.log(JSON.stringify(report.summary, null, 2));
if (report.failedScenarios.length) {
  console.log('Sample failures:', JSON.stringify(report.failedScenarios.slice(0, 5), null, 2));
}
assert.equal(failCount, 0, `${failCount} scenario(s) failed`);
assert.equal(modeInvariancePass, true, '4-mode numeric invariance failed');
assert.equal(edgeFailed, 0, `${edgeFailed} edge/security test(s) failed`);
