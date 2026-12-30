/**
 * Sentinel Grid Production Multi-Tenant R0 API Gateway (v0.1.4)
 * =============================================================
 * Zero-dependency Node 22 HTTP/JSON gateway providing:
 *   - Timing-safe API-key authentication (`X-API-Key`) & strict tenant isolation
 *   - Per-tenant token-bucket rate limiting (`429 Too Many Requests` + `Retry-After`)
 *   - Live `/healthz` & `/metrics` (p50/p95 latency, per-tenant counts, R0 custody count)
 *   - Live `Sentinel Grid v0.1.4` R0 endpoints:
 *       POST /v1/milo/intent          (8-action T4-trained NL-Exec & A11y head)
 *       POST /v1/moe/recommend        (Nexus / Prime / Router / Picasso)
 *       POST /v1/picasso/generate     (all 6 generative modalities)
 *       POST /v1/cinema-grid/episode  (21-scene grounded campus episode)
 *   - Strict R0 Custody Boundary (`X-Sentinel-Authority: R0-SHADOW`, never mutates live worlds)
 *   - Hash-chained tamper-evident request audit log
 */
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { classifyMiloIntentLive } from '../../platform/game-agnostic/src/adapters/medallion-social-personality/index.js';
import { recommendCoreAgent, picassoGenerate } from '../../platform/game-agnostic/src/adapters/moe-core-and-picasso/index.js';
import { simulateCinemaGridEpisode } from '../../platform/game-agnostic/src/adapters/cinema-grid-bridge/index.js';
import { SENTINEL_GRID_VERSION } from '../../platform/game-agnostic/src/neural/sentinel-grid-v0.1.4-kernel.mjs';

function sha256Hex(str) {
  return createHash('sha256').update(String(str)).digest('hex');
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function createProductionGateway({
  tenants = {
    'pilot-warehouse': { apiKey: 'sg_live_warehouse_demo_key', rateLimitPerMin: 60 },
    'pilot-medallion': { apiKey: 'sg_live_medallion_demo_key', rateLimitPerMin: 60 },
  },
} = {}) {
  const tenantHashes = Object.entries(tenants).map(([tenantId, cfg]) => ({
    tenantId,
    keyHash: sha256Hex(cfg.apiKey),
    rateLimitPerMin: cfg.rateLimitPerMin ?? 60,
  }));

  const buckets = new Map();
  const auditChain = [];
  let prevAuditHash = '0'.repeat(64);
  const metrics = {
    startedAt: new Date().toISOString(),
    sentinelVersion: SENTINEL_GRID_VERSION,
    totalRequests: 0,
    unauthorizedRequests: 0,
    rateLimitedRequests: 0,
    byTenant: {},
    byRoute: {},
    latenciesMs: [],
  };

  function authenticate(req) {
    const key = req.headers['x-api-key'];
    if (typeof key !== 'string' || !key) return null;
    const h = sha256Hex(key);
    for (const t of tenantHashes) {
      if (safeEqualHex(h, t.keyHash)) return t;
    }
    return null;
  }

  function consumeToken(tenant) {
    const now = Date.now();
    let b = buckets.get(tenant.tenantId);
    if (!b) {
      b = { tokens: tenant.rateLimitPerMin, lastRefill: now };
      buckets.set(tenant.tenantId, b);
    }
    const elapsedMin = (now - b.lastRefill) / 60000;
    if (elapsedMin > 0) {
      b.tokens = Math.min(tenant.rateLimitPerMin, b.tokens + elapsedMin * tenant.rateLimitPerMin);
      b.lastRefill = now;
    }
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  function appendAudit(entry) {
    const record = { ...entry, prevHash: prevAuditHash, timestamp: new Date().toISOString() };
    const hash = sha256Hex(JSON.stringify(record));
    const sealed = Object.freeze({ ...record, hash });
    prevAuditHash = hash;
    auditChain.push(sealed);
    return sealed;
  }

  function sendJson(res, status, payload, extraHeaders = {}) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Sentinel-Version': SENTINEL_GRID_VERSION,
      'X-Sentinel-Authority': 'R0-SHADOW',
      ...extraHeaders,
    });
    res.end(JSON.stringify(payload));
  }

  const server = http.createServer(async (req, res) => {
    const t0 = performance.now();
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const route = `${req.method} ${url.pathname}`;
    metrics.totalRequests += 1;
    metrics.byRoute[route] = (metrics.byRoute[route] || 0) + 1;

    if (req.method === 'GET' && url.pathname === '/healthz') {
      return sendJson(res, 200, {
        status: 'ok',
        sentinelVersion: SENTINEL_GRID_VERSION,
        authority: { tier: 'R0', canDispatch: false, canMutateLiveWorld: false },
        auditChainLength: auditChain.length,
      });
    }

    const tenant = authenticate(req);
    if (!tenant) {
      metrics.unauthorizedRequests += 1;
      return sendJson(res, 401, { error: 'Unauthorized: missing or invalid X-API-Key' });
    }

    if (!consumeToken(tenant)) {
      metrics.rateLimitedRequests += 1;
      return sendJson(res, 429, { error: 'Rate limit exceeded', tenantId: tenant.tenantId }, { 'Retry-After': '60' });
    }

    metrics.byTenant[tenant.tenantId] = (metrics.byTenant[tenant.tenantId] || 0) + 1;

    try {
      if (req.method === 'GET' && url.pathname === '/metrics') {
        const sorted = [...metrics.latenciesMs].sort((a, b) => a - b);
        const p50 = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : 0;
        const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
        return sendJson(res, 200, {
          sentinelVersion: SENTINEL_GRID_VERSION,
          tenantId: tenant.tenantId,
          totalRequests: metrics.totalRequests,
          unauthorizedRequests: metrics.unauthorizedRequests,
          rateLimitedRequests: metrics.rateLimitedRequests,
          byTenant: metrics.byTenant,
          byRoute: metrics.byRoute,
          latencyMs: { p50: Number(p50.toFixed(2)), p95: Number(p95.toFixed(2)) },
          auditHeadHash: prevAuditHash,
          auditEntries: auditChain.length,
        });
      }

      if (req.method === 'POST' && url.pathname === '/v1/milo/intent') {
        const body = await readJsonBody(req);
        const result = classifyMiloIntentLive({ query: body.query || '', history: body.history || [], simLoad: body.simLoad ?? 0.3 });
        const audit = appendAudit({ tenantId: tenant.tenantId, route, selectedAction: result.selectedAction });
        metrics.latenciesMs.push(performance.now() - t0);
        return sendJson(res, 200, { tenantId: tenant.tenantId, auditHash: audit.hash, result });
      }

      if (req.method === 'POST' && url.pathname === '/v1/moe/recommend') {
        const body = await readJsonBody(req);
        const result = recommendCoreAgent(body.agentId || 'router', { prompt: body.prompt || '' });
        const audit = appendAudit({ tenantId: tenant.tenantId, route, agentId: body.agentId || 'router', selectedAction: result.selectedAction });
        metrics.latenciesMs.push(performance.now() - t0);
        return sendJson(res, 200, { tenantId: tenant.tenantId, auditHash: audit.hash, result });
      }

      if (req.method === 'POST' && url.pathname === '/v1/picasso/generate') {
        const body = await readJsonBody(req);
        const result = picassoGenerate({ prompt: body.prompt || '', modality: body.modality, seed: body.seed ?? 42 });
        const audit = appendAudit({ tenantId: tenant.tenantId, route, modality: result.modality });
        metrics.latenciesMs.push(performance.now() - t0);
        // Strip non-serializable adapter functions if simulated-environment
        const safeArtifact =
          result.modality === 'simulated-environment'
            ? { schema: result.artifact.schema, concept: result.artifact.concept, observerId: result.artifact.observerId, manifest: result.artifact.adapter.manifest() }
            : result.artifact;
        return sendJson(res, 200, { tenantId: tenant.tenantId, auditHash: audit.hash, generator: result.generator, modality: result.modality, sentinelVersion: result.sentinelVersion, authority: result.authority, artifact: safeArtifact });
      }

      if (req.method === 'POST' && url.pathname === '/v1/cinema-grid/episode') {
        const body = await readJsonBody(req);
        const episode = simulateCinemaGridEpisode({ seed: body.seed ?? 42, scenario: body.scenario ?? 'standard', usePolicy: true });
        const audit = appendAudit({ tenantId: tenant.tenantId, route, seed: episode.seed });
        metrics.latenciesMs.push(performance.now() - t0);
        return sendJson(res, 200, { tenantId: tenant.tenantId, auditHash: audit.hash, episode });
      }

      return sendJson(res, 404, { error: `Unknown route: ${route}` });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message || 'Internal error' });
    }
  });

  return { server, getAuditChain: () => [...auditChain] };
}
