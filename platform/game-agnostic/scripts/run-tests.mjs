// Tiered, parallel test runner.
//   node scripts/run-tests.mjs fast   # everyday suite: files under ~5 s each
//   node scripts/run-tests.mjs slow   # long certification tests
//   node scripts/run-tests.mjs all
// Options: --concurrency N (default: CPU count - 1). Tiers live in tests/test-tiers.json;
// a test file that is not listed as slow is fast, so new tests join the fast tier.
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const tier = args.find((a) => !a.startsWith('--')) ?? 'fast';
const ci = args.indexOf('--concurrency');
const concurrency = ci >= 0 ? Number(args[ci + 1]) : Math.max(1, availableParallelism() - 1);
if (!['clean', 'fast', 'slow', 'all'].includes(tier) || !Number.isInteger(concurrency) || concurrency < 1) {
  console.error('usage: node scripts/run-tests.mjs [clean|fast|slow|all] [--concurrency N]');
  process.exit(2);
}
const tiers = JSON.parse(readFileSync(path.join(root, 'tests/test-tiers.json'), 'utf8'));
const slow = new Set(tiers.slow);
const requiresCorpus = new Set(tiers.requiresGeneratedCorpusOrHistory ?? []);
const files = readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.test.js')).sort()
  .filter((f) => {
    if (tier === 'all') return true;
    if (tier === 'slow') return slow.has(f);
    if (tier === 'clean') return !slow.has(f) && !requiresCorpus.has(f);
    return !slow.has(f);
  })
  .map((f) => path.join('tests', f));
console.error(`${tier}: ${files.length} test files, concurrency ${concurrency}`);
const result = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...files], { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
