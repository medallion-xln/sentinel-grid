import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  callStructuredLlm,
  extractJsonObject,
  getLlmProviderConfig,
  listLlmProviders,
  normalizeChatCompletionsUrl,
  normalizeProviderId,
  setLlmProviderConfig,
} from './llm-provider.mjs';
import { generateShowcaseScene, SHOWCASE_SCHEMA_VERSION } from './showcase-engine.mjs';
import { handleZeroShotApi } from './api-handler.mjs';

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const parsed = body ? JSON.parse(body) : {};
      handler(req, parsed, res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

test('provider aliases and OpenAI-compatible URL normalization', () => {
  assert.equal(normalizeProviderId('claude'), 'anthropic');
  assert.equal(normalizeProviderId('ChatGPT'), 'openai');
  assert.equal(normalizeProviderId('google'), 'gemini');
  assert.equal(normalizeProviderId('openrouter'), 'openai-compatible');
  assert.equal(normalizeProviderId('lmstudio'), 'openai-compatible');
  assert.equal(normalizeProviderId('qwen'), 'ollama');
  assert.equal(normalizeChatCompletionsUrl('http://127.0.0.1:1234/v1', 'openai-compatible'), 'http://127.0.0.1:1234/v1/chat/completions');
  assert.equal(normalizeChatCompletionsUrl('https://api.anthropic.com', 'anthropic'), 'https://api.anthropic.com/v1/messages');
});

test('extractJsonObject handles raw JSON, think blocks, and markdown fences', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonObject('<think>reasoning</think>\n```json\n{"ok":true,"n":3}\n```'), { ok: true, n: 3 });
  assert.deepEqual(extractJsonObject('Here is your scene:\n{"title":"Tea Pavilion","entities":[]}'), { title: 'Tea Pavilion', entities: [] });
});

test('Claude (Anthropic) adapter sends x-api-key, anthropic-version, system prompt, and parses fenced JSON', async () => {
  let captured = null;
  const { server, url } = await startMockServer((req, body, res) => {
    captured = { url: req.url, headers: req.headers, body };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      content: [{ type: 'text', text: '```json\n{"hello":"claude","count":7}\n```' }],
      usage: { input_tokens: 120, output_tokens: 45 },
    }));
  });
  try {
    const out = await callStructuredLlm({
      provider: 'claude',
      model: 'claude-sonnet-4-20250514',
      baseUrl: `${url}/v1/messages`,
      apiKey: 'sk-ant-test-secret',
      messages: [
        { role: 'system', content: 'Return JSON only.' },
        { role: 'user', content: 'Build a scene.' },
      ],
      temperature: 0.2,
      numPredict: 1024,
    });
    assert.equal(out.ok, true);
    assert.equal(out.provider, 'anthropic');
    assert.equal(out.ir.hello, 'claude');
    assert.equal(out.tokensIn, 120);
    assert.equal(out.tokensOut, 45);
    assert.equal(captured.headers['x-api-key'], 'sk-ant-test-secret');
    assert.equal(captured.headers['anthropic-version'], '2023-06-01');
    assert.equal(captured.body.system, 'Return JSON only.');
    assert.equal(captured.body.messages.length, 1);
  } finally {
    server.close();
  }
});

test('ChatGPT (OpenAI) and any OpenAI-compatible LLM adapter sends Bearer token and response_format json_object', async () => {
  let captured = null;
  const { server, url } = await startMockServer((req, body, res) => {
    captured = { url: req.url, headers: req.headers, body };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      model: body.model,
      choices: [{ message: { content: '{"engine":"gpt-4o","ready":true}' } }],
      usage: { prompt_tokens: 80, completion_tokens: 22 },
    }));
  });
  try {
    const out = await callStructuredLlm({
      provider: 'chatgpt',
      model: 'gpt-4o',
      baseUrl: `${url}/v1`,
      apiKey: 'sk-openai-test-secret',
      messages: [
        { role: 'system', content: 'Return JSON.' },
        { role: 'user', content: 'Test ChatGPT.' },
      ],
    });
    assert.equal(out.ok, true);
    assert.equal(out.provider, 'openai');
    assert.equal(out.ir.ready, true);
    assert.equal(captured.url, '/v1/chat/completions');
    assert.equal(captured.headers.authorization, 'Bearer sk-openai-test-secret');
    assert.deepEqual(captured.body.response_format, { type: 'json_object' });
  } finally {
    server.close();
  }
});

test('API hot-switch (/zeroshot/api/llm/config & /providers) works and NEVER leaks API keys', async () => {
  try {
    const res = await handleZeroShotApi('/zeroshot/api/llm/config', {
      provider: 'claude',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-never-leak-this',
    });
    assert.equal(res.ok, true);
    assert.equal(res.active.provider, 'anthropic');
    assert.equal(res.active.model, 'claude-sonnet-4-20250514');
    assert.equal(res.active.configured, true);
    assert.equal(res.active.keySource, 'runtime');
    assert.equal(JSON.stringify(res).includes('sk-ant-never-leak-this'), false);

    const list = await handleZeroShotApi('/zeroshot/api/llm/providers');
    assert.equal(list.ok, true);
    assert.equal(list.active.provider, 'anthropic');
    assert.equal(JSON.stringify(list).includes('sk-ant-never-leak-this'), false);
  } finally {
    setLlmProviderConfig({ reset: true });
    assert.equal(getLlmProviderConfig().provider, 'ollama');
  }
});

test('generateShowcaseScene end-to-end works on Claude replacing local Qwen', async () => {
  const validShowcase = {
    schemaVersion: SHOWCASE_SCHEMA_VERSION,
    category: 'architecture',
    title: 'Glasshouse Rooftop Cafe',
    summary: 'An isometric rooftop glasshouse cafe at dusk with warm lanterns.',
    camera: { position: [14, 14, 14], target: [0, 1.5, 0], fov: 35 },
    lighting: { background: '#161b33', fogDensity: 0.012, sunIntensity: 1.3 },
    entities: [
      { id: 'patio_floor', label: 'Cobblestone Patio', category: 'ground', shape: 'box', position: [0, 0.1, 0], size: [12, 0.2, 10], material: { color: '#5c5955', roughness: 0.85, metalness: 0.05 } },
      { id: 'glass_frame', label: 'Glasshouse Pavilion', category: 'structure', shape: 'box', position: [0, 2.2, -1], size: [7, 4, 5], material: { color: '#9ec5fe', roughness: 0.15, metalness: 0.2, opacity: 0.45 } },
      { id: 'espresso_bar', label: 'Espresso Counter', category: 'prop', shape: 'box', position: [-1.8, 0.7, -1], size: [2.4, 1.2, 1.0], material: { color: '#6b4226', roughness: 0.6, metalness: 0.1 } },
      { id: 'planter_west', label: 'Cedar Planter', category: 'foliage', shape: 'box', position: [-4.2, 0.5, 2.2], size: [1.8, 0.8, 1.0], material: { color: '#3a7d44', roughness: 0.8, metalness: 0.0 } },
      { id: 'lantern_1', label: 'Warm Hanging Lantern', category: 'accent', shape: 'sphere', position: [1.5, 3.3, 1.2], size: [0.45, 0.45, 0.45], material: { color: '#ffb703', roughness: 0.2, metalness: 0.3, emissive: '#ff9f1c' } },
      { id: 'cafe_table', label: 'Bistro Table', category: 'prop', shape: 'cylinder', position: [2.2, 0.55, 2.0], size: [0.9, 0.9, 0.9], material: { color: '#8d5b4c', roughness: 0.5, metalness: 0.1 } },
    ],
    controls: [
      { id: 'toggle_awning', label: 'Retract Glass Awning', key: 'Space' },
      { id: 'orbit_cam', label: 'Rotate View', key: 'R' },
    ],
  };

  const { server, url } = await startMockServer((_req, _body, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      content: [{ type: 'text', text: JSON.stringify(validShowcase) }],
      usage: { input_tokens: 340, output_tokens: 410 },
    }));
  });
  try {
    const out = await generateShowcaseScene({
      prompt: 'Isometric rooftop glasshouse cafe at dusk',
      provider: 'anthropic',
      model: 'claude-sonnet-4-20250514',
      baseUrl: `${url}/v1/messages`,
      apiKey: 'sk-ant-mock',
    });
    assert.equal(out.ok, true);
    assert.equal(out.generatorProvider, 'anthropic');
    assert.equal(out.generatorModel, 'claude-sonnet-4-20250514');
    assert.equal(out.validation.valid, true);
    assert.equal(out.ir.entities.length, 6);
  } finally {
    server.close();
  }
});
