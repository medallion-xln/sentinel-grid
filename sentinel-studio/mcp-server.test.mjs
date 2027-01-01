import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const MCP_BIN = resolve(HERE, 'mcp-server.mjs');
const SERVER_BIN = resolve(HERE, 'server.mjs');

function createStdioMcpClient() {
  const child = spawn(process.execPath, [MCP_BIN], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let nextId = 1;

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed);
    const waiter = pending.get(msg.id);
    if (waiter) {
      pending.delete(msg.id);
      waiter.resolve(msg);
    }
  });

  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectReq(new Error(`MCP stdio timeout for ${method}`));
      }, 15000);
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolveReq(msg);
        },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  function notify(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  function close() {
    rl.close();
    child.kill('SIGTERM');
  }

  return { request, notify, close };
}

test('End-to-End MCP over stdio: initialize -> tools/list -> tools/call -> resources/read', async () => {
  const client = createStdioMcpClient();
  try {
    // 1. Handshake
    const init = await client.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'e2e-mcp-test-client', version: '1.0.0' },
    });
    assert.equal(init.jsonrpc, '2.0');
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.equal(init.result.serverInfo.name, 'sentinel-grid');
    assert.ok(init.result.capabilities.tools);

    client.notify('notifications/initialized', {});

    // 2. Ping
    const ping = await client.request('ping');
    assert.deepEqual(ping.result, {});

    // 3. List tools
    const toolsRes = await client.request('tools/list');
    const toolNames = toolsRes.result.tools.map((t) => t.name);
    assert.equal(toolNames.length, 10);
    assert.ok(toolNames.includes('sentinel_brief'));
    assert.ok(toolNames.includes('sentinel_frame_grid'));
    assert.ok(toolNames.includes('sentinel_generate_showcase'));
    assert.ok(toolNames.includes('sentinel_jolt_physics'));
    assert.ok(toolNames.includes('sentinel_llm_config'));

    // 4. Call sentinel_brief
    const brief = await client.request('tools/call', {
      name: 'sentinel_brief',
      arguments: { prompt: 'Build an isometric rooftop glasshouse cafe at dusk' },
    });
    assert.equal(brief.result.isError, false);
    assert.equal(brief.result.structuredContent.ok, true);
    assert.ok(brief.result.structuredContent.brief);

    // 5. Call sentinel_frame_grid (Cyber Grid)
    const frame = await client.request('tools/call', {
      name: 'sentinel_frame_grid',
      arguments: {
        prompt: 'Simulate a coastal logistics hub under storm surge',
        activeSlots: ['sentinel-grid', 'civic-grid', 'warehouse-grid'],
      },
    });
    assert.equal(frame.result.isError, false);
    assert.equal(frame.result.structuredContent.ok, true);

    // 6. Call sentinel_jolt_physics (Real Jolt Physics WASM)
    const phys = await client.request('tools/call', {
      name: 'sentinel_jolt_physics',
      arguments: { steps: 15, recordFrames: true },
    });
    assert.equal(phys.result.isError, false);
    assert.equal(phys.result.structuredContent.ok, true);
    assert.equal(phys.result.structuredContent.frames.length, 15);

    // 7. Call sentinel_llm_config + sentinel_llm_providers
    const cfg = await client.request('tools/call', {
      name: 'sentinel_llm_config',
      arguments: { provider: 'claude', model: 'claude-sonnet-4-20250514' },
    });
    assert.equal(cfg.result.structuredContent.ok, true);
    assert.equal(cfg.result.structuredContent.active.provider, 'anthropic');

    const providers = await client.request('tools/call', {
      name: 'sentinel_llm_providers',
      arguments: {},
    });
    assert.equal(providers.result.structuredContent.active.provider, 'anthropic');

    // Reset back to local Ollama
    await client.request('tools/call', { name: 'sentinel_llm_config', arguments: { reset: true } });

    // 8. Resources
    const resList = await client.request('resources/list');
    assert.equal(resList.result.resources.length, 2);
    const resRead = await client.request('resources/read', { uri: 'sentinel://docs/bring-your-own-llm' });
    assert.ok(resRead.result.contents[0].text.includes('Bring Your Own LLM'));
  } finally {
    client.close();
  }
});

test('End-to-End MCP over Streamable HTTP (/mcp) on live Sentinel Studio server', async () => {
  const child = spawn(process.execPath, [SERVER_BIN], {
    env: { ...process.env, STUDIO_MODE: 'standalone', STUDIO_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = await new Promise((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => rejectUrl(new Error('Sentinel Studio startup timeout')), 15000);
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      const match = buf.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolveUrl(`http://127.0.0.1:${match[1]}`);
      }
    });
    child.stderr.on('data', (chunk) => {
      buf += chunk.toString();
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Sentinel Studio exited early (${code}): ${buf}`));
    });
  });

  try {
    // 1. GET /mcp discovery
    const infoRes = await fetch(`${baseUrl}/mcp`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.ok, true);
    assert.equal(info.serverInfo.name, 'sentinel-grid');

    // 2. POST /mcp initialize
    const initRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
    });
    assert.equal(initRes.status, 200);
    const init = await initRes.json();
    assert.equal(init.result.serverInfo.name, 'sentinel-grid');

    // 3. POST /mcp notification -> 202 Accepted
    const notifRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notifRes.status, 202);

    // 4. POST /mcp tools/list
    const listRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    const list = await listRes.json();
    assert.equal(list.result.tools.length, 10);

    // 5. POST /mcp tools/call -> sentinel_llm_providers
    const callRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'sentinel_llm_providers', arguments: {} },
      }),
    });
    const call = await callRes.json();
    assert.equal(call.result.isError, false);
    assert.equal(call.result.structuredContent.ok, true);
    assert.equal(call.result.structuredContent.providers.length, 5);
  } finally {
    child.kill('SIGTERM');
  }
});
