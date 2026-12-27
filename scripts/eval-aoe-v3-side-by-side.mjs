#!/usr/bin/env node
/**
 * Non-Destructive Side-by-Side Importer & Benchmark for Multi-Vertical AOE-Sentinel v3
 *
 * Imports a downloaded v3 q4_k_m GGUF into local Ollama under the isolated tag
 * `medallion-aoe-sentinel-v3:4b-q4_K_M` WITHOUT modifying any file in
 * `/Users/dwaynecampbell/Desktop/medallionxln.apache` (preserving the other agent's
 * `config/aoe-local-model.json`, `selective-v1`, and `nexus-base-v1` stack).
 *
 * Usage:
 *   node scripts/eval-aoe-v3-side-by-side.mjs --gguf ~/Downloads/Qwen3-4B-Instruct-2507.Q4_K_M.gguf
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OLLAMA = existsSync('/opt/homebrew/bin/ollama') ? '/opt/homebrew/bin/ollama' : 'ollama';
const MEDALLION_ROOT = '/Users/dwaynecampbell/Desktop/medallionxln.apache';
const V3_TAG = 'medallion-aoe-sentinel-v3:4b-q4_K_M';

const args = process.argv.slice(2);
const ggufIdx = args.indexOf('--gguf');
if (ggufIdx >= 0 && args[ggufIdx + 1]) {
  const ggufPath = path.resolve(args[ggufIdx + 1].replace(/^~(?=\/)/, os.homedir()));
  if (!existsSync(ggufPath)) {
    console.error(`GGUF not found: ${ggufPath}`);
    process.exit(1);
  }
  const tmpDir = path.join(os.tmpdir(), 'medallion-aoe-v3-import');
  mkdirSync(tmpDir, { recursive: true });
  const mf = path.join(tmpDir, 'Modelfile');
  writeFileSync(mf, `FROM ${ggufPath}\nPARAMETER temperature 0\nPARAMETER seed 42\nPARAMETER num_ctx 8192\n`);
  console.log(`Importing ${ggufPath} -> ${V3_TAG} (side-by-side, zero config changes)...`);
  execFileSync(OLLAMA, ['create', V3_TAG, '-f', mf], { stdio: 'inherit' });
}

function runSuite(label, scriptArgs, modelOverride) {
  const env = { ...process.env };
  if (modelOverride) env.AOE_LLM_MODEL = modelOverride;
  else delete env.AOE_LLM_MODEL;
  const res = spawnSync('node', scriptArgs, { cwd: MEDALLION_ROOT, env, encoding: 'utf8' });
  if (res.status !== 0) {
    return { label, model: modelOverride || 'active-stack', ok: false, error: (res.stderr || res.stdout).slice(-300) };
  }
  const jsonText = res.stdout.trim();
  try {
    const parsed = JSON.parse(jsonText);
    if (parsed.results?.hybrid) {
      const h = parsed.results.hybrid;
      return { label, model: modelOverride || 'active-stack', ok: true, goals: parsed.goals, correct: h.correct, grounded: h.grounded, falseQual: h.falseQualifications, score: h.score, ms: Math.round(h.totalMs) };
    }
    return { label, model: modelOverride || 'active-stack', ok: true, summary: parsed.summary ?? parsed.score ?? parsed };
  } catch {
    return { label, model: modelOverride || 'active-stack', ok: true, rawTail: jsonText.slice(-300) };
  }
}

console.log('\nRunning non-destructive side-by-side benchmarks (zero edits to medallionxln.apache)...');
const rows = [
  runSuite('AOE --blind', ['scripts/aoe-swarm-hybrid.cjs', '--cached', '--blind', '--sentinel-shadow'], V3_TAG),
  runSuite('LuxKey --cached', ['scripts/luxkey-aoe-swarm.cjs', '--benchmark', '--cached'], V3_TAG),
  runSuite('Moolah --cached', ['scripts/moolah-aoe-swarm.cjs', '--benchmark', '--cached'], V3_TAG),
];
console.log(JSON.stringify(rows, null, 2));
