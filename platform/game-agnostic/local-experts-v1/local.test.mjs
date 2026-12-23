import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMemory } from './memory.mjs';
import { registry, verifyMaximum, render, critique } from './models.mjs';

function sandbox(t) {
  const directory = mkdtempSync(join(tmpdir(), 'alexandria-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}
const encoder = async inputs => inputs.map(text => text.includes('graph') ? [1, 0] : [0, 1]);

test('reopen, deduplicate, isolate embeddings, upgrade and roll back without losing evidence', async t => {
  const directory = sandbox(t);
  const old = { directory, encoder, digest: 'old' };
  let memory = openMemory(old);
  const evidence = { selected: 'a', decision: 'hash' };
  const id = await memory.remember('graph', evidence);
  assert.equal(await memory.remember('graph', evidence), id);
  await memory.remember('timing', { selected: 'b' });
  memory.close();
  memory = openMemory({ directory, digest: 'new', encoder: async inputs =>
    (await encoder(inputs)).map(v => [0, ...v]) });
  assert.deepEqual(await memory.find('graph'), []);
  assert.equal(await memory.reindex(), 2);
  assert.equal(await memory.reindex(), 0);
  const results = await memory.find('graph');
  assert.equal(results.length, 2);
  assert.equal(results[0].id, id);
  assert.deepEqual(results[0].evidence, evidence);
  memory.close();
  memory = openMemory(old);
  assert.equal((await memory.find('graph'))[0].id, id);
  memory.close();
});

test('interrupted indexing can be retried without losing original record', async t => {
  const directory = sandbox(t);
  const broken = openMemory({ directory, digest: 'test', encoder: async () => [[NaN]] });
  await assert.rejects(broken.remember('graph', { id: 2 }), /Invalid embedding/);
  broken.close();
  const restored = openMemory({ directory, digest: 'test', encoder });
  assert.equal(await restored.reindex(), 1);
  assert.deepEqual((await restored.find('graph'))[0].evidence, { id: 2 });
  restored.close();
});

test('solver verifies maxima including ties and rejects impossible claims', async () => {
  assert.deepEqual(await verifyMaximum([1, 2, 2], 2), { maximum: true });
  assert.deepEqual(await verifyMaximum([1, 2, 2], 0), { maximum: false });
  await assert.rejects(verifyMaximum([NaN], 0));
  await assert.rejects(verifyMaximum([1], -1));
});

test('model registry is immutable and invalid inputs fail before inference', () => {
  assert.throws(() => { registry.forge.model = 'other'; });
  assert.throws(() => critique(' '));
  assert.throws(() => render('scene', -1));
});
