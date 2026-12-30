import test from 'node:test';
import assert from 'node:assert/strict';
import { createProductionGateway } from './server.mjs';

test('Production Multi-Tenant R0 API Gateway enforces auth, rate limits, R0 custody, and live v0.1.4 routes', async (t) => {
  const { server, getAuditChain } = createProductionGateway({
    tenants: {
      'tenant-a': { apiKey: 'key_alpha_secret', rateLimitPerMin: 10 },
      'tenant-b': { apiKey: 'key_beta_secret', rateLimitPerMin: 2 },
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  // 1. Health check (public)
  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('x-sentinel-authority'), 'R0-SHADOW');
  const healthBody = await health.json();
  assert.equal(healthBody.sentinelVersion, '0.1.4');

  // 2. Unauthorized rejected with 401
  const unauth = await fetch(`${base}/v1/milo/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'hello' }),
  });
  assert.equal(unauth.status, 401);

  // 3. Live v0.1.4 Milo NL-Exec & A11y intent classification
  const intentRes = await fetch(`${base}/v1/milo/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': 'key_alpha_secret' },
    body: JSON.stringify({ query: 'that frozen tundra looks lonely, warm it up with cabins at dusk' }),
  });
  assert.equal(intentRes.status, 200);
  const intentBody = await intentRes.json();
  assert.equal(intentBody.tenantId, 'tenant-a');
  assert.equal(intentBody.result.selectedAction, 'execute-simulation-intent');
  assert.equal(intentBody.result.authority.tier, 'R0');

  // 4. Live Picasso 6th modality (`animated-newsletter`)
  const picRes = await fetch(`${base}/v1/picasso/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': 'key_alpha_secret' },
    body: JSON.stringify({ prompt: 'Celeste weekly animated newsletter', modality: 'animated-newsletter', seed: 42 }),
  });
  assert.equal(picRes.status, 200);
  const picBody = await picRes.json();
  assert.equal(picBody.modality, 'animated-newsletter');
  assert.equal(picBody.artifact.totalScenes, 21);

  // 5. Per-tenant rate limit enforcement (tenant-b limit = 2/min -> 3rd returns 429)
  const b1 = await fetch(`${base}/v1/moe/recommend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': 'key_beta_secret' },
    body: JSON.stringify({ agentId: 'router', prompt: 'build a 3D bridge' }),
  });
  assert.equal(b1.status, 200);
  const b2 = await fetch(`${base}/v1/cinema-grid/episode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': 'key_beta_secret' },
    body: JSON.stringify({ seed: 7 }),
  });
  assert.equal(b2.status, 200);
  const b3 = await fetch(`${base}/v1/cinema-grid/episode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': 'key_beta_secret' },
    body: JSON.stringify({ seed: 8 }),
  });
  assert.equal(b3.status, 429);
  assert.equal(b3.headers.get('retry-after'), '60');

  // 6. Metrics & hash-chained audit trail verification
  const metRes = await fetch(`${base}/metrics`, { headers: { 'X-API-Key': 'key_alpha_secret' } });
  assert.equal(metRes.status, 200);
  const met = await metRes.json();
  assert.equal(met.unauthorizedRequests, 1);
  assert.equal(met.rateLimitedRequests, 1);
  const chain = getAuditChain();
  assert.equal(chain.length, 4);
  assert.equal(chain[1].prevHash, chain[0].hash);
});
