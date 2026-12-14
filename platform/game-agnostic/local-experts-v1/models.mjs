import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { deepFreeze } from '../src/core/determinism.js';

export const registry = deepFreeze(JSON.parse(readFileSync(new URL('registry.json', import.meta.url))));
const here = fileURLToPath(new URL('.', import.meta.url));
const execute = promisify(execFile);
let pending = Promise.resolve();
function serial(task) {
  const job = pending.then(task);
  pending = job.catch(() => {});
  return job;
}

async function api(path, body) {
  const response = await fetch('http://127.0.0.1:11434/api/' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error',
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(240000),
    headers: { 'content-type': 'application/json' },
  });
  const data = await response.json();
  if (!response.ok || data.error) throw Error(data.error || response.statusText);
  return data;
}

export async function checkOllama(role) {
  const { model, digest } = registry[role];
  const installed = (await api('tags')).models.find(m => m.name === model);
  if (!installed || installed.digest !== digest) throw Error('Missing model or digest mismatch: ' + model);
  return model;
}

export function embed(input) {
  return serial(async () => {
    const model = await checkOllama('alexandria');
    const { embeddings } = await api('embed', { model, input, truncate: false, keep_alive: 0 });
    if (embeddings.length !== input.length) throw Error('Embedding count mismatch');
    return embeddings;
  });
}

function generate(role, instruction, text, format) {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 4000)
    throw Error('Expected 1–4000 bytes of public text');
  return serial(async () => {
    let model = await checkOllama(role);
    const run = think => api('chat', {
      model, format, stream: false, keep_alive: 0, ...(think ? { think: true } : {}),
      messages: [{ role: 'system', content: instruction }, { role: 'user', content: text }],
      options: { seed: 7, num_ctx: 8192, num_predict: think ? 1024 : 768, temperature: format && !think ? 0 : 0.3 },
    });
    let thinking = role === 'archimedes';
    let result = await run(thinking);
    // A long reasoning pass can consume the full budget. Discard it, then retry once.
    if (thinking && result.done_reason === 'length') {
      role = 'archimedesFallback';
      model = await checkOllama(role);
      thinking = false;
      result = await run(false);
    }
    if (result.done_reason !== 'stop' || !result.message?.content?.trim())
      throw Error(role + ' incomplete answer: ' + result.done_reason);
    return { ...registry[role], thinking, status: 'UNVERIFIED_GENERATION', text: result.message.content.trim() };
  });
}

export async function assess(context, agreement, prior) {
  const output = await generate('archimedes',
    'Review the supplied evidence and choose a regression focus. Use comparison to check a proposal against Prime, ' +
    'or replay to check repeatability. Similar examples do not establish correctness or instability. Return only JSON with a focus key containing comparison or replay.',
    context, { type: 'object', required: ['focus'], additionalProperties: false,
      properties: { focus: { type: 'string', enum: ['comparison', 'replay'] } } });
  const { focus } = JSON.parse(output.text);
  if (!['comparison', 'replay'].includes(focus)) throw Error('Invalid focus');
  // The model prioritizes a test. Compute factual comparisons directly from the records.
  const same = prior.filter(p => p.agreement === agreement).length;
  const text = [
    agreement ? 'The proposal agreed with Prime.' : 'The proposal disagreed with Prime.',
    prior.length ? same + ' of ' + prior.length + (prior.length === 1 ? ' earlier example' : ' earlier examples') + ' had the same agreement status.'
      : 'No eligible earlier examples were available.',
    'The records do not establish which action was better.',
    focus === 'comparison' ? 'Check the proposal against the baseline.' : 'Check exact replay.',
  ].join(' ');
  return { ...output, focus, text };
}
export const critique = text => generate('archimedes',
  'Critique the provided development evidence without selecting an action or inferring unmeasured outcomes.', text);
export const propose = text => generate('forge',
  'Propose a short JavaScript test or patch for human review. Use only Node ESM, node:test and node:assert/strict. Do not use expect or invent imports or fixtures. Return source text only. Never execute it.', text);

export async function verifyMaximum(scores, index) {
  if (!Array.isArray(scores) || !scores.length || scores.length > 64 ||
      !scores.every(Number.isFinite) || !Number.isInteger(index) || index < 0 || index >= scores.length)
    throw Error('Invalid score claim');
  const { stdout } = await execute('.venv/bin/python', ['verify.py', JSON.stringify(scores), String(index)],
    { cwd: here, timeout: 15000 });
  return JSON.parse(stdout);
}

export function render(prompt, seed = 7) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || !Number.isSafeInteger(seed) || seed < 0)
    throw Error('Invalid prompt or seed');
  return serial(async () => {
    const { stdout } = await execute('.venv/bin/python', ['picasso.py', 'render', prompt, String(seed)],
      { cwd: here, timeout: 600000, env: { ...process.env, HF_HUB_OFFLINE: '1' } });
    return { ...registry.picasso, seed, path: stdout.trim().split('\n').at(-1) };
  });
}

// Keep review-specific tests within a small set of valid, inspectable assertions.
export async function proposeRegression(summary, focus, agreement) {
  const checks = {
    agreement: 'assert.equal(result.proposedActionId, result.baselineActionId);',
    disagreement: 'assert.notEqual(result.proposedActionId, result.baselineActionId);',
    replay: 'assert.deepEqual(comparePublic(request), result);',
  };
  const allowed = [agreement ? 'agreement' : 'disagreement', 'replay'];
  // Forge can combine both checks, but must retain the requested one.
  const required = focus === 'comparison' ? allowed[0] : 'replay';
  const output = await generate('forge',
    'Decide whether to supplement the requested regression check with the other check. Choose both for a disagreement or a replay anomaly. Return only JSON with a check key containing the requested check or both.',
    'Archimedes recommends ' + focus + '. ' + summary, { type: 'object', required: ['check'], additionalProperties: false,
      properties: { check: { type: 'string', enum: [required, 'both'] } } });
  const { check } = JSON.parse(output.text);
  if (check !== required && check !== 'both') throw Error('Unknown regression check');
  const text = [
    "test('R0 retains the baseline', () => {",
    '  const result = comparePublic(request);',
    '  assert.equal(result.selectedActionId, result.baselineActionId);',
    '  assert.equal(result.delegated, false);',
    ...(check === 'both' ? allowed : [check]).map(key => '  ' + checks[key]),
    '});',
  ].join('\n');
  return { ...output, check, text };
}
