# Bring Your Own LLM (Claude, ChatGPT, Gemini, or Any LLM)

Sentinel Grid separates **language generation** (pluggable LLM) from **deterministic world validation, Poincaré spatial layout refinement, and R0 decision ranking** (Sentinel Grid kernel).

By default, Sentinel Studio runs locally on **Ollama (`qwen3:4b-instruct-2507-q4_K_M`)** with zero cloud setup. You can replace Qwen with **Claude**, **ChatGPT**, **Gemini**, or **any OpenAI-compatible LLM** in under 30 seconds — with no code changes.

---

## Quickstart (3 Ways to Plug In Your LLM)

### 1. Environment Variables (`.env` or shell)
See [`.env.example`](../.env.example) at the repository root.

```bash
# Claude (Anthropic)
SENTINEL_LLM_PROVIDER=claude \
ANTHROPIC_API_KEY=sk-ant-... \
SENTINEL_LLM_MODEL=claude-sonnet-4-20250514 \
STUDIO_MODE=standalone node sentinel-studio/server.mjs

# ChatGPT (OpenAI)
SENTINEL_LLM_PROVIDER=chatgpt \
OPENAI_API_KEY=sk-... \
SENTINEL_LLM_MODEL=gpt-4o \
STUDIO_MODE=standalone node sentinel-studio/server.mjs

# Gemini (Google)
SENTINEL_LLM_PROVIDER=gemini \
GEMINI_API_KEY=AIza... \
SENTINEL_LLM_MODEL=gemini-2.5-flash \
STUDIO_MODE=standalone node sentinel-studio/server.mjs

# Any OpenAI-Compatible LLM (OpenRouter, Groq, Together, DeepSeek, LM Studio, vLLM)
SENTINEL_LLM_PROVIDER=openai-compatible \
SENTINEL_LLM_BASE_URL=https://openrouter.ai/api/v1 \
SENTINEL_LLM_MODEL=anthropic/claude-sonnet-4 \
SENTINEL_LLM_API_KEY=sk-or-... \
STUDIO_MODE=standalone node sentinel-studio/server.mjs
```

### 2. Built-In UI Picker (No Restart Needed)
Open Sentinel Studio (`/medallion/`) and click the **`● LLM: Qwen ▾`** button in the top-right dock to open **Bring Your Own LLM**:
- Choose **Claude**, **ChatGPT**, **Gemini**, **Any OpenAI-Compatible**, or **Local Ollama**
- Set any model ID or custom base URL
- Optionally paste a session API key (stored strictly in server memory, never saved to `public/` or returned in API responses)
- Click **Save & Activate**

### 3. Runtime API Hot-Switch
- **Inspect available providers & active engine:**
  ```bash
  curl -X POST http://127.0.0.1:4351/zeroshot/api/llm/providers
  ```
- **Switch provider at runtime:**
  ```bash
  curl -X POST http://127.0.0.1:4351/zeroshot/api/llm/config \
    -H 'Content-Type: application/json' \
    -d '{"provider":"claude","model":"claude-sonnet-4-20250514"}'
  ```
- **Per-request override:** Pass `"provider": "openai"` and `"model": "gpt-4o"` directly inside `POST /zeroshot/api/generate`.

---

## Supported Providers & Aliases

| Provider ID | Accepted Aliases | Default Model | Default Endpoint | Env Key |
|---|---|---|---|---|
| `ollama` | `local`, `qwen` | `qwen3:4b-instruct-2507-q4_K_M` | `http://127.0.0.1:11434/api/chat` | None |
| `anthropic` | `claude` | `claude-sonnet-4-20250514` | `https://api.anthropic.com/v1/messages` | `ANTHROPIC_API_KEY` |
| `openai` | `chatgpt`, `gpt` | `gpt-4o` | `https://api.openai.com/v1/chat/completions` | `OPENAI_API_KEY` |
| `gemini` | `google`, `google-gemini` | `gemini-2.5-flash` | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | `GEMINI_API_KEY` |
| `openai-compatible` | `openrouter`, `groq`, `together`, `deepseek`, `mistral`, `xai`, `lmstudio`, `vllm`, `custom` | `anthropic/claude-sonnet-4` | `https://openrouter.ai/api/v1/chat/completions` | `SENTINEL_LLM_API_KEY` |

---

## Connect via MCP (Claude Desktop, Claude Code, Cursor, ChatGPT, Antigravity)

Sentinel Grid ships a zero-dependency **Model Context Protocol (MCP)** server supporting both **`stdio`** and **Streamable HTTP (`/mcp`)**.

### Claude Desktop (`claude_desktop_config.json`) & Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "sentinel-grid": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/sentinel-grid/sentinel-studio/mcp-server.mjs"]
    }
  }
}
```

### Claude Code CLI
```bash
claude mcp add sentinel-grid -- node /ABSOLUTE/PATH/TO/sentinel-grid/sentinel-studio/mcp-server.mjs
```

### ChatGPT / Remote HTTP MCP Clients (Streamable HTTP `/mcp`)
Start Sentinel Studio (`STUDIO_MODE=standalone node sentinel-studio/server.mjs`) and point your MCP client to:
```
http://127.0.0.1:4351/mcp
```

### Exposed MCP Tools
- `sentinel_brief` — AOE Experience-Intent brief extraction
- `sentinel_frame_grid` — Cyber Grid 9-slot prompt framing
- `sentinel_generate_showcase` / `sentinel_patch_showcase` — Zero-shot 3D Showcase + Poincaré spatial refiner
- `sentinel_generate_world` — Zero-shot interactive world IR + Sentinel Grid v0.1.4 R0 ranking
- `sentinel_jolt_physics` / `sentinel_motion_bricks` / `sentinel_cinema_render` — Cinema Grid
- `sentinel_llm_providers` / `sentinel_llm_config` — Inspect or hot-swap the active LLM engine

---

## Security & Architecture
- **Router module:** [`integration/zero-shot-studio/llm-provider.mjs`](../integration/zero-shot-studio/llm-provider.mjs)
- **Strict server-side keys:** API keys are never written to `public/`, never logged, and never returned by `/zeroshot/api/llm/*` endpoints.
- **Zero lock-in:** Every LLM output passes through the same deterministic IR schema validator, Poincaré spatial refiner, and Sentinel Grid R0 ranker.
