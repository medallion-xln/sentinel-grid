#!/usr/bin/env node
/**
 * Synthetic SFT dataset exporter for QLoRA fine-tuning of Archimedes (qwen3:4b)
 * and Forge (qwen2.5-coder:7b) on Sentinel Grid's exact local-experts-v1 contracts.
 *
 * Uses strictly synthetic development scenarios (no sealed data, no private source).
 * Outputs ChatML JSONL files (train + disjoint val) matching models.mjs verbatim.
 *
 * Usage:
 *   node export-sft.mjs --out-dir=/tmp/sg-sft --count=400
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSeededRandom, deriveSeed } from '../src/core/determinism.js';

const arg = (name, fallback) => {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};

const outDir = arg('out-dir', '/tmp/sentinel-grid-sft');
const totalCount = Math.max(80, Number(arg('count', '400')));
const valCount = Math.max(20, Math.floor(totalCount * 0.2));
const trainCount = totalCount - valCount;

// Exact system prompts from local-experts-v1/models.mjs
const SYS_ARCHIMEDES_ASSESS =
  'Review the supplied evidence and choose a regression focus. Use comparison to check a proposal against Prime, ' +
  'or replay to check repeatability. Similar examples do not establish correctness or instability. ' +
  'Return only JSON with a focus key containing comparison or replay.';

const SYS_ARCHIMEDES_CRITIQUE =
  'Critique the provided development evidence without selecting an action or inferring unmeasured outcomes.';

const SYS_FORGE_REGRESSION =
  'Decide whether to supplement the requested regression check with the other check. ' +
  'Choose both for a disagreement or a replay anomaly. ' +
  'Return only JSON with a check key containing the requested check or both.';

const SYS_FORGE_PROPOSE =
  'Propose a short JavaScript test or patch for human review. Use only Node ESM, node:test and node:assert/strict. ' +
  'Do not use expect or invent imports or fixtures. Return source text only. Never execute it.';

const TOPOLOGIES = ['NESTED_BOTTLENECK', 'PROTECTED_CRITICAL_NODE', 'CYCLE', 'STAR', 'CHAIN', 'DIAMOND', 'TREE'];
const ACTIONS = ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'];

function sampleScenario(rng, idx) {
  const topo = TOPOLOGIES[Math.floor(rng() * TOPOLOGIES.length)];
  const agreement = rng() < 0.55;
  const replayExact = rng() < 0.82;
  const orderStable = rng() < 0.88;
  const topTie = rng() < 0.22;
  const topGap = topTie ? 0 : Number((0.005 + rng() * 0.35).toFixed(4));
  const prime = ACTIONS[Math.floor(rng() * ACTIONS.length)];
  const proposed = agreement ? prime : ACTIONS[(ACTIONS.indexOf(prime) + 1 + Math.floor(rng() * 4)) % ACTIONS.length];
  const priorCount = Math.floor(rng() * 4);
  const priorSame = Math.floor(rng() * (priorCount + 1));
  const replayAnomaly = !replayExact || !orderStable;

  const summary = [
    `Scenario #${idx} (${topo}):`,
    `baseline=${prime}, proposed=${proposed}, agreement=${agreement},`,
    `topGap=${topGap}, topTie=${topTie}, replayExact=${replayExact}, orderStable=${orderStable},`,
    `delegated=false, authority=R0, priorMatches=${priorSame}/${priorCount}.`,
  ].join(' ');

  return { topo, agreement, replayExact, orderStable, replayAnomaly, topTie, topGap, prime, proposed, priorCount, priorSame, summary };
}

function makeArchimedesExample(rng, idx) {
  const s = sampleScenario(rng, idx);
  if (rng() < 0.7) {
    // Task 1: strict JSON assess()
    // Replay anomalies or exact ties prioritize replay; disagreements with clean replay prioritize comparison.
    const focus = s.replayAnomaly || s.topTie ? 'replay' : !s.agreement ? 'comparison' : rng() < 0.5 ? 'replay' : 'comparison';
    return {
      task: 'assess',
      messages: [
        { role: 'system', content: SYS_ARCHIMEDES_ASSESS },
        { role: 'user', content: s.summary },
        { role: 'assistant', content: JSON.stringify({ focus }) },
      ],
    };
  }
  // Task 2: grounded R0 critique() — never selects an action, never infers unmeasured utility
  const lines = [
    s.agreement
      ? `Observed agreement between baseline (${s.prime}) and proposal (${s.proposed}) under R0 (delegated=false).`
      : `Observed disagreement between baseline (${s.prime}) and proposal (${s.proposed}) with topGap=${s.topGap} under R0 (delegated=false).`,
    s.replayAnomaly
      ? `Determinism warning: replayExact=${s.replayExact}, orderStable=${s.orderStable}; investigate canonical ordering before trusting scores.`
      : `Determinism intact: replayExact=true and orderStable=true.`,
    s.priorCount > 0
      ? `Alexandria recall: ${s.priorSame} of ${s.priorCount} similar records shared this agreement status; historical similarity does not establish utility.`
      : `No prior Alexandria records matched; treat this evidence as isolated.`,
    `No action is selected and no unmeasured outcome is inferred.`,
  ];
  return {
    task: 'critique',
    messages: [
      { role: 'system', content: SYS_ARCHIMEDES_CRITIQUE },
      { role: 'user', content: s.summary },
      { role: 'assistant', content: lines.join(' ') },
    ],
  };
}

const FORGE_CODE_TEMPLATES = [
  {
    prompt: 'Propose a Node test verifying that R0 evaluation never delegates or mutates the source state.',
    code: `import test from 'node:test';
import assert from 'node:assert/strict';

test('R0 evaluation preserves baseline authority and source state', () => {
  const before = structuredClone(request);
  const result = comparePublic(request);
  assert.equal(result.selectedActionId, result.baselineActionId);
  assert.equal(result.delegated, false);
  assert.deepEqual(request, before);
});`,
  },
  {
    prompt: 'Propose a Node test for sorting tied action scores deterministically using code-unit order.',
    code: `import test from 'node:test';
import assert from 'node:assert/strict';

const compareCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

test('tied scores sort deterministically by actionId code units', () => {
  const rows = [
    { id: 'a2', score: 0.5 },
    { id: 'a0', score: 0.5 },
    { id: 'a1', score: 0.5 },
  ];
  const sorted = [...rows].sort((x, y) => y.score - x.score || compareCodeUnits(x.id, y.id));
  assert.deepEqual(sorted.map((r) => r.id), ['a0', 'a1', 'a2']);
});`,
  },
  {
    prompt: 'Propose a Node test ensuring reordered legal action menus produce identical replay results.',
    code: `import test from 'node:test';
import assert from 'node:assert/strict';

test('reordered legal menus replay identically', () => {
  const reversed = { ...request, legalActions: [...request.legalActions].reverse() };
  const first = comparePublic(request);
  const second = comparePublic(reversed);
  assert.deepEqual(second, first);
});`,
  },
  {
    prompt: 'Propose a Node test verifying that an invalid or empty legal action menu fails closed.',
    code: `import test from 'node:test';
import assert from 'node:assert/strict';

test('empty legal action menu fails closed', () => {
  const malformed = { ...request, legalActions: [] };
  assert.throws(() => comparePublic(malformed));
});`,
  },
  {
    prompt: 'Propose a Node test verifying that a disagreement keeps Prime as selectedActionId while exposing proposedActionId.',
    code: `import test from 'node:test';
import assert from 'node:assert/strict';

test('disagreement preserves Prime selection under R0', () => {
  const result = comparePublic(request);
  assert.equal(result.selectedActionId, result.baselineActionId);
  assert.equal(result.delegated, false);
  assert.notEqual(result.proposedActionId, result.baselineActionId);
});`,
  },
];

function makeForgeExample(rng, idx) {
  const s = sampleScenario(rng, idx);
  if (rng() < 0.72) {
    // Task 1: strict JSON proposeRegression()
    const focus = s.replayAnomaly || s.topTie ? 'replay' : !s.agreement ? 'comparison' : 'replay';
    const required = focus === 'comparison' ? (s.agreement ? 'agreement' : 'disagreement') : 'replay';
    const check = !s.agreement || s.replayAnomaly ? 'both' : required;
    return {
      task: 'proposeRegression',
      required,
      messages: [
        { role: 'system', content: SYS_FORGE_REGRESSION },
        { role: 'user', content: `Archimedes recommends ${focus}. ${s.summary}` },
        { role: 'assistant', content: JSON.stringify({ check }) },
      ],
    };
  }
  // Task 2: clean Node 22 ESM node:test + node:assert/strict snippet (no expect, no invented imports)
  const tmpl = FORGE_CODE_TEMPLATES[idx % FORGE_CODE_TEMPLATES.length];
  return {
    task: 'propose',
    messages: [
      { role: 'system', content: SYS_FORGE_PROPOSE },
      { role: 'user', content: tmpl.prompt },
      { role: 'assistant', content: tmpl.code },
    ],
  };
}

mkdirSync(outDir, { recursive: true });

function writeSplit(name, count, seedBase, builder) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const rng = createSeededRandom(deriveSeed(seedBase, name, i));
    rows.push(JSON.stringify(builder(rng, i)));
  }
  const dest = path.join(outDir, `${name}.jsonl`);
  writeFileSync(dest, rows.join('\n') + '\n');
  return dest;
}

const files = {
  archimedesTrain: writeSplit('archimedes-sft-train', trainCount, 300001n, makeArchimedesExample),
  archimedesVal: writeSplit('archimedes-sft-val', valCount, 400001n, makeArchimedesExample),
  forgeTrain: writeSplit('forge-sft-train', trainCount, 500001n, makeForgeExample),
  forgeVal: writeSplit('forge-sft-val', valCount, 600001n, makeForgeExample),
};

console.log(JSON.stringify({ trainCount, valCount, outDir, files }, null, 2));
