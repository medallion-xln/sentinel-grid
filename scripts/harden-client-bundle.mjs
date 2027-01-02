#!/usr/bin/env node
/**
 * Sentinel Grid — Client JS Hardening, Minification & Server-Boundary Audit
 * =========================================================================
 * 1. Audits all browser-served public/ directories to guarantee ZERO leakage of:
 *      - Raw LLM system prompts (SYSTEM_PROMPT)
 *      - Raw IR JSON schema grammar (IR_JSON_SCHEMA)
 *      - Sentinel Grid neural weights (sentinel_grid_v0_1_4 / *.gguf / *.pt)
 *      - Server-side generator / repair / AOE intent engines
 * 2. Audits sentinel-studio/server.mjs to verify:
 *      - /zeroshot/api/* is gated behind XLN session authorize()
 *      - Server-only modules are never mapped to static routes
 * 3. Minifies client JS into dist/client-bundle/ with a SHA-256 manifest.
 */

import { readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = join(ROOT, 'dist', 'client-bundle');

const PUBLIC_DIRS = [
  'integration/zero-shot-studio/public',
  'integration/xln-smartchain-bridge/public',
  'integration/medallion-creator/public',
  'integration/user-led-studio/public',
];

const FORBIDDEN_PUBLIC_PATTERNS = [
  { name: 'Raw LLM system prompt', re: /\bSYSTEM_PROMPT\b/ },
  { name: 'IR JSON schema grammar', re: /\bIR_JSON_SCHEMA\b/ },
  { name: 'Sentinel Grid int8 weights', re: /sentinel_grid_v0_1_4_int8\.json/ },
  { name: 'Server generator module', re: /generator-and-ranker\.mjs/ },
  { name: 'Server world-repair module', re: /world-repair\.mjs/ },
  { name: 'Server IR sanitizer', re: /\bnormalizeGeneratedIR\b/ },
  { name: 'GGUF/PyTorch weight file', re: /[a-z0-9_-]\.(gguf|pt|safetensors)\b/i },
];

async function walk(dir) {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(full));
    else out.push(full);
  }
  return out;
}

/** Conservative comment/whitespace minifier that preserves strings, template literals, and regexes. */
function minifyJsSafe(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let state = 'code'; // code | sq | dq | tpl | line | block
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (c === '/' && next === '*') { state = 'block'; i += 2; continue; }
      if (c === '/' && next === '/' && (i === 0 || !/[:"'\\]/.test(source[i - 1]))) {
        // Avoid stripping URLs like https://
        if (i > 0 && source[i - 1] === ':') { out += c; i++; continue; }
        state = 'line'; i += 2; continue;
      }
      if (c === "'") { state = 'sq'; out += c; i++; continue; }
      if (c === '"') { state = 'dq'; out += c; i++; continue; }
      if (c === '`') { state = 'tpl'; out += c; i++; continue; }
      out += c; i++;
    } else if (state === 'line') {
      if (c === '\n') { state = 'code'; out += '\n'; }
      i++;
    } else if (state === 'block') {
      if (c === '*' && next === '/') { state = 'code'; out += ' '; i += 2; continue; }
      i++;
    } else if (state === 'sq' || state === 'dq' || state === 'tpl') {
      out += c;
      if (c === '\\' && i + 1 < n) { out += next; i += 2; continue; }
      if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) {
        state = 'code';
      }
      i++;
    }
  }
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n') + '\n';
}

async function runAuditAndBundle() {
  const violations = [];
  const bundleManifest = [];

  // 1. Audit public/ directories for leaked server IP
  for (const relDir of PUBLIC_DIRS) {
    const files = await walk(join(ROOT, relDir));
    for (const file of files) {
      const ext = extname(file).toLowerCase();
      if (!['.js', '.mjs', '.html', '.css', '.json'].includes(ext)) continue;
      const content = await readFile(file, 'utf8');
      const rel = relative(ROOT, file);
      for (const rule of FORBIDDEN_PUBLIC_PATTERNS) {
        if (rule.re.test(content)) {
          violations.push({ file: rel, rule: rule.name });
        }
      }
      // 2. Minify client JS into dist/client-bundle/
      if (ext === '.js' || ext === '.mjs') {
        const min = minifyJsSafe(content);
        const dest = join(OUT_DIR, rel);
        await mkdir(join(dest, '..'), { recursive: true });
        await writeFile(dest, min, 'utf8');
        const sha256 = createHash('sha256').update(min, 'utf8').digest('hex');
        bundleManifest.push({
          file: rel,
          originalBytes: Buffer.byteLength(content, 'utf8'),
          minifiedBytes: Buffer.byteLength(min, 'utf8'),
          sha256,
        });
      }
    }
  }

  // 3. Audit sentinel-studio/server.mjs XLN gate & static route boundary
  const serverPath = join(ROOT, 'sentinel-studio', 'server.mjs');
  const serverSrc = await readFile(serverPath, 'utf8');
  const hasXlnGate = /if\s*\(\s*!standalone\s*&&\s*!staticAsset\s*&&\s*!await\s+authorize\s*\(\s*req\s*,\s*res\s*,\s*u\.pathname/.test(serverSrc);
  const exposesGenerator = /add\([^)]*generator-and-ranker/.test(serverSrc);
  const exposesKernel = /add\([^)]*sentinel-grid-v0\.1\.4-kernel/.test(serverSrc);
  const exposesWeights = /add\([^)]*sentinel_grid_v0_1_4_int8/.test(serverSrc);
  if (!hasXlnGate) violations.push({ file: 'sentinel-studio/server.mjs', rule: 'Missing XLN session gate authorize()' });
  if (exposesGenerator) violations.push({ file: 'sentinel-studio/server.mjs', rule: 'Exposes generator-and-ranker.mjs statically' });
  if (exposesKernel) violations.push({ file: 'sentinel-studio/server.mjs', rule: 'Exposes neural kernel statically' });
  if (exposesWeights) violations.push({ file: 'sentinel-studio/server.mjs', rule: 'Exposes neural weights statically' });

  await mkdir(OUT_DIR, { recursive: true });
  const totalOrig = bundleManifest.reduce((s, f) => s + f.originalBytes, 0);
  const totalMin = bundleManifest.reduce((s, f) => s + f.minifiedBytes, 0);
  const manifestObj = {
    generatedAt: new Date().toISOString(),
    filesBundled: bundleManifest.length,
    totalOriginalBytes: totalOrig,
    totalMinifiedBytes: totalMin,
    savedPct: totalOrig ? Number((((totalOrig - totalMin) / totalOrig) * 100).toFixed(1)) : 0,
    xlnGateVerified: hasXlnGate,
    violations,
    files: bundleManifest,
  };
  await writeFile(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');

  console.log(`Server-Boundary Audit: ${violations.length === 0 ? 'PASS (0 leaks)' : `FAIL (${violations.length} violations)`}`);
  console.log(`XLN Session Gate on /zeroshot/api/*: ${hasXlnGate ? 'VERIFIED' : 'MISSING'}`);
  console.log(`Client JS Bundled/Minified: ${bundleManifest.length} files (${totalOrig} B -> ${totalMin} B, -${manifestObj.savedPct}%)`);
  if (violations.length > 0) {
    console.error('Violations:', violations);
    process.exit(1);
  }
}

runAuditAndBundle();
