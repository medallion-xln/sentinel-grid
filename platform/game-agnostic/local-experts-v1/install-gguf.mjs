#!/usr/bin/env node
/**
 * Install a locally downloaded QLoRA GGUF into Ollama and update registry.json
 * with its exact SHA-256 digest while preserving the previous base model for rollback.
 *
 * Usage:
 *   node install-gguf.mjs --role forge --gguf /path/to/Qwen2.5-Coder-7B-Instruct.Q4_K_M.gguf
 *   node install-gguf.mjs --role archimedes --gguf /path/to/Qwen3-4B.Q4_K_M.gguf
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULTS = {
  forge: 'sentinel-forge:7b-q4_K_M',
  archimedes: 'sentinel-archimedes:4b-q4_K_M',
  aoe: 'medallion-aoe-sentinel:4b-q4_K_M',
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--role' || k === '--gguf' || k === '--name') out[k.slice(2)] = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const role = args.role;
if (!role || !DEFAULTS[role]) {
  console.error('Usage: node install-gguf.mjs --role <forge|archimedes|aoe> --gguf <path-to.gguf> [--name <ollama-model-name>]');
  process.exit(1);
}
if (!args.gguf) {
  console.error('Missing --gguf <path-to.gguf>');
  process.exit(1);
}

const ggufPath = resolve(args.gguf);
if (!existsSync(ggufPath)) {
  console.error(`GGUF file not found: ${ggufPath}`);
  process.exit(1);
}

const modelName = args.name || DEFAULTS[role];
const here = fileURLToPath(new URL('.', import.meta.url));
const registryPath = join(here, 'registry.json');

const tmpDir = mkdtempSync(join(tmpdir(), 'sentinel-gguf-'));
try {
  const modelfilePath = join(tmpDir, 'Modelfile');
  const modelfile = [
    `FROM ${ggufPath}`,
    'PARAMETER temperature 0.2',
    'PARAMETER num_ctx 8192',
    '',
  ].join('\n');
  writeFileSync(modelfilePath, modelfile, 'utf8');

  console.log(`Creating Ollama model ${modelName} from ${ggufPath}...`);
  execFileSync('ollama', ['create', modelName, '-f', modelfilePath], { stdio: 'inherit' });
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

const res = await fetch('http://127.0.0.1:11434/api/tags');
if (!res.ok) throw new Error(`Failed to query Ollama /api/tags: ${res.status} ${res.statusText}`);
const { models } = await res.json();
const entry = models.find(m => m.name === modelName);
if (!entry || !entry.digest) {
  throw new Error(`Model ${modelName} not found in Ollama /api/tags after creation`);
}

const reg = JSON.parse(readFileSync(registryPath, 'utf8'));
const backupKey = `${role}Base`;
if (!reg[backupKey] && reg[role]) {
  reg[backupKey] = reg[role];
}
reg[role] = {
  model: modelName,
  digest: entry.digest,
};
writeFileSync(registryPath, JSON.stringify(reg, null, 2) + '\n', 'utf8');

console.log(`Updated ${registryPath}:`);
console.log(`  ${role}: ${modelName} (${entry.digest})`);
if (reg[backupKey]) {
  console.log(`  ${backupKey} (rollback): ${reg[backupKey].model} (${reg[backupKey].digest})`);
}
