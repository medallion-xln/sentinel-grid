import {generationMs} from '../generation-window.mjs'
/**
 * Universal Pluggable LLM Provider Adapter (`llm-provider.mjs`)
 * =============================================================
 * Clean, zero-dependency replacement path for local Qwen/Ollama across Sentinel Studio:
 *   - `ollama`            : Local Ollama (default, zero-config, e.g. qwen3:4b, llama3.2, gemma3)
 *   - `anthropic`         : Claude (Anthropic Messages API: claude-sonnet-4-20250514, etc.)
 *   - `openai`            : ChatGPT / OpenAI (Chat Completions API: gpt-4o, gpt-4.1, o4-mini, etc.)
 *   - `gemini`            : Google Gemini (OpenAI-compatible endpoint: gemini-2.5-flash, gemini-2.5-pro)
 *   - `openai-compatible` : Any LLM endpoint (OpenRouter, Groq, Together, DeepSeek, Mistral, xAI,
 *                           LM Studio, vLLM, llama.cpp server, or custom proxy)
 *
 * Security: API keys remain strictly server-side (env vars or private runtime memory) and are
 * NEVER exposed in API responses, error messages, or client bundles.
 */
import { performance } from 'node:perf_hooks';

export const LLM_PROVIDER_ALIASES = Object.freeze({
  ollama: 'ollama',
  local: 'ollama',
  qwen: 'ollama',
  anthropic: 'anthropic',
  claude: 'anthropic',
  openai: 'openai',
  chatgpt: 'openai',
  gpt: 'openai',
  gemini: 'gemini',
  google: 'gemini',
  'google-gemini': 'gemini',
  'openai-compatible': 'openai-compatible',
  custom: 'openai-compatible',
  any: 'openai-compatible',
  openrouter: 'openai-compatible',
  groq: 'openai-compatible',
  together: 'openai-compatible',
  deepseek: 'openai-compatible',
  mistral: 'openai-compatible',
  xai: 'openai-compatible',
  grok: 'openai-compatible',
  lmstudio: 'openai-compatible',
  vllm: 'openai-compatible',
});

const PROVIDER_PRESET_BASE_URLS = Object.freeze({
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  together: 'https://api.together.xyz/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/v1/chat/completions',
  mistral: 'https://api.mistral.ai/v1/chat/completions',
  xai: 'https://api.x.ai/v1/chat/completions',
  grok: 'https://api.x.ai/v1/chat/completions',
  lmstudio: 'http://127.0.0.1:1234/v1/chat/completions',
  vllm: 'http://127.0.0.1:8000/v1/chat/completions',
});

export const LLM_PROVIDERS = Object.freeze({
  ollama: Object.freeze({
    id: 'ollama',
    label: 'Local Ollama (Qwen / Llama / Gemma)',
    requiresApiKey: false,
    defaultBaseUrl: 'http://127.0.0.1:11434/api/chat',
    defaultModel: 'qwen3:4b-instruct-2507-q4_K_M',
    recommendedModels: ['qwen3:4b-instruct-2507-q4_K_M', 'qwen2.5-coder:7b', 'llama3.2:latest', 'gemma3:4b'],
    envKeyNames: [],
  }),
  anthropic: Object.freeze({
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    requiresApiKey: true,
    defaultBaseUrl: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    recommendedModels: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-opus-4-20250514'],
    envKeyNames: ['ANTHROPIC_API_KEY', 'SENTINEL_LLM_API_KEY'],
  }),
  openai: Object.freeze({
    id: 'openai',
    label: 'ChatGPT (OpenAI)',
    requiresApiKey: true,
    defaultBaseUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o',
    recommendedModels: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'],
    envKeyNames: ['OPENAI_API_KEY', 'SENTINEL_LLM_API_KEY'],
  }),
  gemini: Object.freeze({
    id: 'gemini',
    label: 'Gemini (Google)',
    requiresApiKey: true,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.5-flash',
    recommendedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    envKeyNames: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'SENTINEL_LLM_API_KEY'],
  }),
  'openai-compatible': Object.freeze({
    id: 'openai-compatible',
    label: 'Any LLM (OpenAI-Compatible / OpenRouter / vLLM / LM Studio)',
    requiresApiKey: false,
    defaultBaseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'anthropic/claude-sonnet-4',
    recommendedModels: ['anthropic/claude-sonnet-4', 'openai/gpt-4o', 'google/gemini-2.5-flash', 'deepseek/deepseek-chat'],
    envKeyNames: ['SENTINEL_LLM_API_KEY', 'LLM_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY'],
  }),
});

// Private server-side runtime state (never serialized with secrets)
let runtimeConfig = {
  provider: null,
  model: null,
  baseUrl: null,
};
const runtimeApiKeys = new Map();

export function normalizeProviderId(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  return LLM_PROVIDER_ALIASES[key] || null;
}

export function normalizeChatCompletionsUrl(rawUrl, providerId) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return LLM_PROVIDERS[providerId]?.defaultBaseUrl || '';
  if (providerId === 'anthropic') {
    return /\/messages\/?$/.test(trimmed) ? trimmed.replace(/\/$/, '') : `${trimmed.replace(/\/$/, '')}/v1/messages`;
  }
  if (providerId === 'ollama') {
    return /\/api\/chat\/?$/.test(trimmed) ? trimmed.replace(/\/$/, '') : `${trimmed.replace(/\/$/, '')}/api/chat`;
  }
  if (/\/chat\/completions\/?$/.test(trimmed)) return trimmed.replace(/\/$/, '');
  if (/\/v1\/?$/.test(trimmed) || /\/openai\/?$/.test(trimmed)) return `${trimmed.replace(/\/$/, '')}/chat/completions`;
  return trimmed;
}

function resolveApiKeyForProvider(providerId, explicitKey) {
  if (explicitKey && typeof explicitKey === 'string' && explicitKey.trim()) {
    return { key: explicitKey.trim(), source: 'override' };
  }
  const rtKey = runtimeApiKeys.get(providerId);
  if (rtKey) return { key: rtKey, source: 'runtime' };
  const spec = LLM_PROVIDERS[providerId];
  for (const envName of spec?.envKeyNames || []) {
    const val = process.env[envName];
    if (val && val.trim()) return { key: val.trim(), source: 'env' };
  }
  return { key: '', source: 'none' };
}

export function setLlmProviderConfig({ provider, model, baseUrl, apiKey, reset = false } = {}) {
  if (reset) {
    runtimeConfig = { provider: null, model: null, baseUrl: null };
    runtimeApiKeys.clear();
    return getLlmProviderConfig();
  }
  if (provider !== undefined) {
    if (provider === null || provider === '') {
      runtimeConfig.provider = null;
    } else {
      const normalized = normalizeProviderId(provider);
      if (!normalized) {
        throw new Error(`Unsupported LLM provider "${provider}". Use: ollama, anthropic (claude), openai (chatgpt), gemini, or openai-compatible.`);
      }
      runtimeConfig.provider = normalized;
      const rawKey = String(provider).trim().toLowerCase();
      if (!baseUrl && PROVIDER_PRESET_BASE_URLS[rawKey]) {
        runtimeConfig.baseUrl = PROVIDER_PRESET_BASE_URLS[rawKey];
      }
    }
  }
  if (model !== undefined) {
    runtimeConfig.model = model ? String(model).trim() : null;
  }
  if (baseUrl !== undefined) {
    runtimeConfig.baseUrl = baseUrl ? String(baseUrl).trim() : null;
  }
  if (apiKey !== undefined) {
    const targetProvider = runtimeConfig.provider || normalizeProviderId(process.env.SENTINEL_LLM_PROVIDER || process.env.LLM_PROVIDER) || 'ollama';
    if (apiKey && String(apiKey).trim()) {
      runtimeApiKeys.set(targetProvider, String(apiKey).trim());
    } else {
      runtimeApiKeys.delete(targetProvider);
    }
  }
  return getLlmProviderConfig();
}

export function resolveLlmConfig(overrides = {}) {
  const rawOverrideProvider = overrides.provider;
  const rawEnvProvider = process.env.SENTINEL_LLM_PROVIDER || process.env.LLM_PROVIDER || '';
  const provider =
    normalizeProviderId(rawOverrideProvider) ||
    runtimeConfig.provider ||
    normalizeProviderId(rawEnvProvider) ||
    'ollama';

  const spec = LLM_PROVIDERS[provider];
  const presetUrl =
    PROVIDER_PRESET_BASE_URLS[String(rawOverrideProvider || '').trim().toLowerCase()] ||
    PROVIDER_PRESET_BASE_URLS[String(rawEnvProvider || '').trim().toLowerCase()] ||
    null;

  const rawBaseUrl =
    overrides.baseUrl ||
    runtimeConfig.baseUrl ||
    process.env.SENTINEL_LLM_BASE_URL ||
    process.env.LLM_BASE_URL ||
    presetUrl ||
    spec.defaultBaseUrl;

  const baseUrl = normalizeChatCompletionsUrl(rawBaseUrl, provider);

  // If switching away from Ollama, don't accidentally send an Ollama tag (e.g. `qwen3:4b...` or `sentinel-worldgen-1.5b`) to Claude/OpenAI!
  const candidateModel =
    overrides.model ||
    runtimeConfig.model ||
    process.env.SENTINEL_LLM_MODEL ||
    process.env.LLM_MODEL ||
    spec.defaultModel;

  const looksLikeLocalOllamaModel = /^(qwen|sentinel-worldgen|llama|gemma|mistral|phi|deepseek-r1).*:/i.test(String(candidateModel || '')) || candidateModel === 'sentinel-worldgen-1.5b';
  const model = provider !== 'ollama' && !overrides.model && !runtimeConfig.model && !process.env.SENTINEL_LLM_MODEL && !process.env.LLM_MODEL && looksLikeLocalOllamaModel
    ? spec.defaultModel
    : candidateModel || spec.defaultModel;

  const { key: apiKey, source: keySource } = resolveApiKeyForProvider(provider, overrides.apiKey);

  return {
    provider,
    label: spec.label,
    model,
    baseUrl,
    apiKey,
    configured: !spec.requiresApiKey || Boolean(apiKey),
    keySource,
  };
}

export function getLlmProviderConfig() {
  const active = resolveLlmConfig();
  return {
    provider: active.provider,
    label: active.label,
    model: active.model,
    baseUrl: active.baseUrl,
    configured: active.configured,
    keySource: active.keySource,
  };
}

export function listLlmProviders() {
  const active = getLlmProviderConfig();
  const providers = Object.values(LLM_PROVIDERS).map((spec) => {
    const { key, source } = resolveApiKeyForProvider(spec.id);
    return {
      id: spec.id,
      label: spec.label,
      requiresApiKey: spec.requiresApiKey,
      defaultBaseUrl: spec.defaultBaseUrl,
      defaultModel: spec.defaultModel,
      recommendedModels: spec.recommendedModels,
      configured: !spec.requiresApiKey || Boolean(key),
      keySource: source,
    };
  });
  return { ok: true, active, providers };
}

/**
 * Extracts a JSON object cleanly from LLM output, handling raw JSON, `<think>` blocks,
 * ```json markdown fences, or brief surrounding prose.
 */
export function extractJsonObject(rawText) {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!cleaned) throw new Error('Empty LLM response');

  try {
    return JSON.parse(cleaned);
  } catch { /* continue */ }

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch { /* continue */ }
  }

  const start = cleaned.indexOf('{');
  if (start !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            return JSON.parse(cleaned.slice(start, i + 1));
          }
        }
      }
    }
  }
  throw new Error('Could not parse JSON object from LLM output');
}

function buildAbortSignal(timeoutMs, externalSignal) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const signal = externalSignal ? AbortSignal.any([ac.signal, externalSignal]) : ac.signal;
  return { signal, cleanup: () => clearTimeout(timer) };
}

async function callAnthropic({ config, messages, temperature, numPredict, timeoutMs, signal }) {
  if (!config.apiKey) {
    return {
      ok: false,
      provider: 'anthropic',
      model: config.model,
      error: 'Anthropic API key not configured. Set ANTHROPIC_API_KEY (or POST /zeroshot/api/llm/config).',
      latencyMs: 0,
    };
  }
  const t0 = performance.now();
  const systemParts = [];
  const chatMessages = [];
  for (const m of messages || []) {
    if (m.role === 'system') systemParts.push(String(m.content || ''));
    else chatMessages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') });
  }
  if (!chatMessages.length) {
    chatMessages.push({ role: 'user', content: 'Return the requested JSON object.' });
  }

  const { signal: reqSignal, cleanup } = buildAbortSignal(timeoutMs, signal);
  try {
    const res = await fetch(config.baseUrl, {
      method: 'POST',
      signal: reqSignal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: Math.min(Math.max(Number(numPredict) || 2048, 256), 8192),
        temperature: Number.isFinite(temperature) ? temperature : 0.2,
        ...(systemParts.length ? { system: systemParts.join('\n\n') } : {}),
        messages: chatMessages,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        ok: false,
        provider: 'anthropic',
        model: config.model,
        error: `Anthropic HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
        latencyMs: Number((performance.now() - t0).toFixed(1)),
      };
    }
    const data = await res.json();
    const rawText = Array.isArray(data.content)
      ? data.content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
      : '';
    const parsed = extractJsonObject(rawText);
    return {
      ok: true,
      ir: parsed,
      rawText,
      provider: 'anthropic',
      model: data.model || config.model,
      tokensIn: data.usage?.input_tokens ?? 0,
      tokensOut: data.usage?.output_tokens ?? 0,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'anthropic',
      model: config.model,
      error: err.name === 'AbortError' ? 'Anthropic inference timeout' : `Anthropic inference error: ${err.message}`,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } finally {
    cleanup();
  }
}

async function callOpenAiCompatible({ config, messages, seed, temperature, numPredict, timeoutMs, signal }) {
  const spec = LLM_PROVIDERS[config.provider];
  if (spec?.requiresApiKey && !config.apiKey) {
    const envHint = spec.envKeyNames[0] || 'SENTINEL_LLM_API_KEY';
    return {
      ok: false,
      provider: config.provider,
      model: config.model,
      error: `${spec.label} API key not configured. Set ${envHint} (or POST /zeroshot/api/llm/config).`,
      latencyMs: 0,
    };
  }
  const t0 = performance.now();
  const headers = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const body = {
    model: config.model,
    messages: (messages || []).map((m) => ({ role: m.role, content: String(m.content || '') })),
    temperature: Number.isFinite(temperature) ? temperature : 0.2,
    max_tokens: Math.min(Math.max(Number(numPredict) || 2048, 256), 8192),
    response_format: { type: 'json_object' },
  };
  if (Number.isInteger(seed) && config.provider !== 'gemini') {
    body.seed = seed;
  }

  const { signal: reqSignal, cleanup } = buildAbortSignal(timeoutMs, signal);
  try {
    const res = await fetch(config.baseUrl, {
      method: 'POST',
      signal: reqSignal,
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        ok: false,
        provider: config.provider,
        model: config.model,
        error: `${spec?.label || config.provider} HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
        latencyMs: Number((performance.now() - t0).toFixed(1)),
      };
    }
    const data = await res.json();
    const rawText = data.choices?.[0]?.message?.content || '';
    const parsed = extractJsonObject(rawText);
    return {
      ok: true,
      ir: parsed,
      rawText,
      provider: config.provider,
      model: data.model || config.model,
      tokensIn: data.usage?.prompt_tokens ?? 0,
      tokensOut: data.usage?.completion_tokens ?? 0,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } catch (err) {
    return {
      ok: false,
      provider: config.provider,
      model: config.model,
      error: err.name === 'AbortError' ? `${spec?.label || config.provider} inference timeout` : `${spec?.label || config.provider} inference error: ${err.message}`,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } finally {
    cleanup();
  }
}

/**
 * Unified structured-JSON LLM caller for Claude, ChatGPT, Gemini, OpenAI-compatible, or Ollama.
 */
export async function callStructuredLlm({
  provider,
  model,
  baseUrl,
  apiKey,
  messages,
  seed = 42,
  temperature = 0.2,
  numPredict = 2400,
  timeoutMs = generationMs,
  signal,
} = {}) {
  const config = resolveLlmConfig({ provider, model, baseUrl, apiKey });
  if (config.provider === 'anthropic') {
    return callAnthropic({ config, messages, temperature, numPredict, timeoutMs, signal });
  }
  if (config.provider === 'openai' || config.provider === 'gemini' || config.provider === 'openai-compatible') {
    return callOpenAiCompatible({ config, messages, seed, temperature, numPredict, timeoutMs, signal });
  }
  // Local Ollama fallback if called directly with provider === 'ollama'
  const t0 = performance.now();
  const { signal: reqSignal, cleanup } = buildAbortSignal(timeoutMs, signal);
  try {
    const res = await fetch(config.baseUrl, {
      method: 'POST',
      signal: reqSignal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        stream: false,
        think: false,
        format: 'json',
        keep_alive: '10m',
        messages,
        options: { temperature, seed, num_predict: numPredict, num_ctx: 4096 },
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        provider: 'ollama',
        model: config.model,
        error: `Ollama HTTP ${res.status}`,
        latencyMs: Number((performance.now() - t0).toFixed(1)),
      };
    }
    const data = await res.json();
    const rawText = data.message?.content || '';
    const parsed = extractJsonObject(rawText);
    return {
      ok: true,
      ir: parsed,
      rawText,
      provider: 'ollama',
      model: config.model,
      tokensIn: data.prompt_eval_count ?? 0,
      tokensOut: data.eval_count ?? 0,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'ollama',
      model: config.model,
      error: err.name === 'AbortError' ? 'Local inference timeout' : `Local inference unavailable: ${err.message}`,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } finally {
    cleanup();
  }
}
