#!/usr/bin/env node
/**
 * Sentinel Grid MCP Server (`stdio` + Streamable HTTP `/mcp`)
 * ===========================================================
 * Zero-dependency Model Context Protocol (JSON-RPC 2.0) server so Claude Desktop,
 * Claude Code, ChatGPT, Cursor, Windsurf, or any MCP client can connect directly
 * to Sentinel Grid Studio's Zero-Shot, Showcase, Cyber Grid, Cinema Grid, and
 * Bring-Your-Own-LLM capabilities.
 *
 * Usage (stdio):
 *   node sentinel-studio/mcp-server.mjs
 *
 * Usage (HTTP):
 *   Mounted automatically at POST /mcp inside sentinel-studio/server.mjs
 */
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { handleZeroShotApi } from '../integration/zero-shot-studio/api-handler.mjs';
import { listLlmProviders } from '../integration/zero-shot-studio/llm-provider.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');

export const MCP_SERVER_INFO = Object.freeze({
  name: 'sentinel-grid',
  version: '1.0.0',
});

export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze([
  '2025-03-26',
  '2024-11-05',
]);

export const MCP_TOOLS = Object.freeze([
  {
    name: 'sentinel_brief',
    description: 'Extract an instant AOE-grounded Experience-Intent brief from a natural-language prompt.',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', description: 'User creative or world-building prompt.' },
        format: { type: 'string', description: 'Optional format hint (auto, 3d, game, showcase).' },
      },
    },
  },
  {
    name: 'sentinel_frame_grid',
    description: 'Frame a prompt using Cyber Grid specialist slots (e.g. sentinel-grid, cinema-grid, civic-grid, enterprise-grid, aoe-grid, warehouse-grid, zeknova).',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', description: 'Prompt to frame across active specialist grids.' },
        activeSlots: { type: 'array', items: { type: 'string' }, description: 'List of active grid slot IDs.' },
        environment: { type: 'string', description: 'Target environment (default: sentinel-studio).' },
        seed: { type: 'integer', description: 'Deterministic seed.' },
      },
    },
  },
  {
    name: 'sentinel_generate_showcase',
    description: 'Generate a validated 3D visual showcase (runtime: showcase) with Poincaré spatial layout refinement using the active LLM (Ollama, Claude, ChatGPT, Gemini, or any OpenAI-compatible model).',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', description: 'Visual 3D scene brief.' },
        provider: { type: 'string', description: 'Optional LLM provider override (ollama, claude, chatgpt, gemini, openai-compatible).' },
        model: { type: 'string', description: 'Optional model ID override.' },
        seed: { type: 'integer', description: 'Deterministic seed.' },
      },
    },
  },
  {
    name: 'sentinel_patch_showcase',
    description: 'Apply a bounded scene-graph revision (add_entity, remove_entity, move_entity, scale_entity, update_material, update_lighting, update_camera) to an existing showcase IR.',
    inputSchema: {
      type: 'object',
      required: ['ir', 'patch'],
      properties: {
        ir: { type: 'object', description: 'Existing sentinel-showcase/v1 IR object.' },
        patch: { type: 'object', description: 'Typed patch object with op and fields.' },
      },
    },
  },
  {
    name: 'sentinel_generate_world',
    description: 'Generate an interactive zero-shot world IR scored by frozen Sentinel Grid v0.1.4 (R0 advisory).',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', description: 'Interactive world or game prompt.' },
        provider: { type: 'string', description: 'Optional LLM provider override.' },
        model: { type: 'string', description: 'Optional model ID override.' },
        seed: { type: 'integer', description: 'Deterministic seed.' },
      },
    },
  },
  {
    name: 'sentinel_jolt_physics',
    description: 'Run a real Jolt Physics WASM rigid-body simulation and return recorded 3D trajectory keyframes.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: { type: 'integer', description: 'Number of physics steps (default 60).' },
        recordFrames: { type: 'boolean', description: 'Record per-frame transforms (default true).' },
        bodies: { type: 'array', items: { type: 'object' }, description: 'Rigid body definitions.' },
      },
    },
  },
  {
    name: 'sentinel_motion_bricks',
    description: 'Generate procedural skeletal Motion Bricks keyframes for Cinema Grid actors (e.g. Celeste_FK).',
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string', description: 'Actor ID (default Celeste).' },
        style: { type: 'string', description: 'Motion style (walk, run, idle, jump, turn, wave).' },
        durationSec: { type: 'number', description: 'Clip duration in seconds (default 3).' },
      },
    },
  },
  {
    name: 'sentinel_cinema_render',
    description: 'Run Cinema Grid 2-stage render (Alibaba Qwen-Image auto-keyframe -> Wan 2.2 / LTX-2.5 / Local Three.js video clip).',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', description: 'Cinematic shot description.' },
        provider: { type: 'string', description: 'Video provider (local-threejs, wan-2.2-5b, ltx-2.5, kling-4.5).' },
        autoKeyframe: { type: 'boolean', description: 'Run Qwen-Image first for start keyframe (default true).' },
      },
    },
  },
  {
    name: 'sentinel_llm_providers',
    description: 'List all supported LLM providers (Ollama, Claude, ChatGPT, Gemini, OpenAI-compatible) and active engine status without exposing any API keys.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'sentinel_llm_config',
    description: 'Hot-swap the active Sentinel Grid LLM provider, model, or custom OpenAI-compatible base URL at runtime.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', description: 'Provider ID or alias (ollama, claude, chatgpt, gemini, openai-compatible, openrouter, groq, lmstudio, vllm).' },
        model: { type: 'string', description: 'Model identifier.' },
        baseUrl: { type: 'string', description: 'Optional custom endpoint base URL.' },
        reset: { type: 'boolean', description: 'Set true to reset back to default local Ollama.' },
      },
    },
  },
]);

export const MCP_RESOURCES = Object.freeze([
  {
    uri: 'sentinel://llm/providers',
    name: 'Active LLM Providers',
    description: 'Live status of configured LLM providers (Claude, ChatGPT, Gemini, Ollama, OpenAI-compatible).',
    mimeType: 'application/json',
  },
  {
    uri: 'sentinel://docs/bring-your-own-llm',
    name: 'Bring Your Own LLM Guide',
    description: 'Setup documentation for connecting Claude, ChatGPT, Gemini, or any LLM via API or MCP.',
    mimeType: 'text/markdown',
  },
]);

async function executeMcpTool(name, args = {}, context = {}) {
  const accountId = String(context.accountId || 'mcp-client');
  switch (name) {
    case 'sentinel_brief':
      return handleZeroShotApi('/zeroshot/api/brief', { ...args, accountId });
    case 'sentinel_frame_grid':
      return handleZeroShotApi('/zeroshot/api/frame', { ...args, accountId });
    case 'sentinel_generate_showcase':
      return handleZeroShotApi('/zeroshot/api/generate', { ...args, runtime: 'showcase', accountId });
    case 'sentinel_patch_showcase':
      return handleZeroShotApi('/zeroshot/api/patch', { ...args, accountId });
    case 'sentinel_generate_world':
      return handleZeroShotApi('/zeroshot/api/generate', { ...args, runtime: 'world', interactive: true, accountId });
    case 'sentinel_jolt_physics':
      return handleZeroShotApi('/zeroshot/api/cinema/physics', {
        steps: args.steps ?? 60,
        recordFrames: args.recordFrames ?? true,
        bodies: args.bodies ?? [{ id: 'hero', shape: 'sphere', size: [1, 1, 1], position: [0, 5, 0], restitution: 0.7 }],
        accountId,
      });
    case 'sentinel_motion_bricks':
      return handleZeroShotApi('/zeroshot/api/cinema/motionbricks', {
        actorId: args.actorId || 'Celeste',
        style: args.style || 'walk',
        durationSec: args.durationSec ?? 3,
        accountId,
      });
    case 'sentinel_cinema_render':
      return handleZeroShotApi('/zeroshot/api/cinema/render', {
        provider: args.provider || 'local-threejs',
        prompt: args.prompt,
        autoKeyframe: args.autoKeyframe ?? true,
        imageProvider: 'qwen-image',
        accountId,
      });
    case 'sentinel_llm_providers':
      return handleZeroShotApi('/zeroshot/api/llm/providers', {});
    case 'sentinel_llm_config':
      return handleZeroShotApi('/zeroshot/api/llm/config', {
        provider: args.provider,
        model: args.model,
        baseUrl: args.baseUrl,
        reset: args.reset === true,
      });
    default:
      return null;
  }
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

/**
 * Core MCP JSON-RPC 2.0 handler shared by both `stdio` and Streamable HTTP `/mcp`.
 * Returns `null` for notifications (no `id`) so callers know not to send a response frame.
 */
export async function handleMcpJsonRpc(message, context = {}) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return jsonRpcError(message?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 request');
  }

  const { id, method, params = {} } = message;
  const isNotification = id === undefined || id === null;

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : SUPPORTED_PROTOCOL_VERSIONS[0];
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
      ? requestedVersion
      : SUPPORTED_PROTOCOL_VERSIONS[0];
    return jsonRpcResult(id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: MCP_SERVER_INFO,
      instructions: 'Sentinel Grid MCP Server: use sentinel_brief, sentinel_frame_grid, sentinel_generate_showcase, sentinel_generate_world, Cinema Grid tools, or sentinel_llm_config to switch LLMs.',
    });
  }

  if (method === 'ping') {
    return isNotification ? null : jsonRpcResult(id, {});
  }

  if (method === 'tools/list') {
    return jsonRpcResult(id, { tools: MCP_TOOLS });
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    if (typeof toolName !== 'string' || !MCP_TOOLS.some((t) => t.name === toolName)) {
      return jsonRpcError(id, -32602, `Unknown MCP tool: ${String(toolName)}`);
    }
    try {
      const output = await executeMcpTool(toolName, toolArgs, context);
      return jsonRpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
        isError: output?.ok === false,
      });
    } catch (err) {
      return jsonRpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err.message }) }],
        isError: true,
      });
    }
  }

  if (method === 'resources/list') {
    return jsonRpcResult(id, { resources: MCP_RESOURCES });
  }

  if (method === 'resources/read') {
    const uri = params?.uri;
    if (uri === 'sentinel://llm/providers') {
      return jsonRpcResult(id, {
        contents: [{
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(listLlmProviders(), null, 2),
        }],
      });
    }
    if (uri === 'sentinel://docs/bring-your-own-llm') {
      const docPath = resolve(REPO_ROOT, 'docs', 'BRING_YOUR_OWN_LLM.md');
      const text = await readFile(docPath, 'utf8').catch(() => '# Bring Your Own LLM\nSee docs/BRING_YOUR_OWN_LLM.md');
      return jsonRpcResult(id, {
        contents: [{ uri, mimeType: 'text/markdown', text }],
      });
    }
    return jsonRpcError(id, -32602, `Unknown MCP resource URI: ${String(uri)}`);
  }

  return isNotification ? null : jsonRpcError(id, -32601, `Method not found: ${method}`);
}

export function startStdioMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(JSON.stringify(jsonRpcError(null, -32700, 'Parse error')) + '\n');
      return;
    }
    const reply = await handleMcpJsonRpc(parsed, { accountId: 'mcp-stdio-user' });
    if (reply !== null) {
      process.stdout.write(JSON.stringify(reply) + '\n');
    }
  });
  process.stderr.write('[sentinel-grid-mcp] stdio MCP server ready (JSON-RPC 2.0)\n');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioMcpServer();
}
