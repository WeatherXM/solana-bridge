// Worker RPC routing tests. Run with: node --test worker/
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { CHAINS, isAllowedOrigin, resolveUpstreamUrl } from './index.js';

const ORIGIN = 'https://bridge.weatherxm.network';
const KEY = 'test-key-not-a-secret';
const realFetch = globalThis.fetch;
let upstreamCalls;

beforeEach(() => {
  upstreamCalls = [];
  globalThis.fetch = async (url, init) => {
    upstreamCalls.push({ url: String(url), init });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function env(extra = {}) {
  return {
    ALCHEMY_API_KEY: KEY,
    ASSETS: {
      fetch: async (req) => {
        const path = new URL(req.url).pathname;
        return path === '/index.html'
          ? new Response('<html>app</html>', { status: 200 })
          : new Response('nf', { status: 404 });
      },
    },
    ...extra,
  };
}

function rpc(chain, body, { origin = ORIGIN, method = 'POST', host = 'bridge.weatherxm.network', headers = {} } = {}) {
  const init = { method, headers: { 'Content-Type': 'application/json', ...headers } };
  if (origin) init.headers.Origin = origin;
  if (method === 'POST') init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('https://' + host + '/rpc/' + chain, init);
}

const call = (method, id = 1) => ({ jsonrpc: '2.0', id, method, params: [] });

test('routes each chain to its own Alchemy upstream', async () => {
  const expected = {
    ethereum: 'https://eth-mainnet.g.alchemy.com/v2/' + KEY,
    arbitrum: 'https://arb-mainnet.g.alchemy.com/v2/' + KEY,
    base: 'https://base-mainnet.g.alchemy.com/v2/' + KEY,
    solana: 'https://solana-mainnet.g.alchemy.com/v2/' + KEY,
  };
  assert.deepEqual(Object.keys(CHAINS).sort(), Object.keys(expected).sort());
  for (const [chain, url] of Object.entries(expected)) {
    const method = chain === 'solana' ? 'getSlot' : 'eth_chainId';
    const res = await worker.fetch(rpc(chain, call(method)), env());
    assert.equal(res.status, 200, chain);
    assert.equal(upstreamCalls.at(-1).url, url, chain);
    assert.equal(upstreamCalls.at(-1).init.body, JSON.stringify(call(method)));
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  }
});

test('per-chain URL override secrets take precedence over the shared key', async () => {
  const e = env({ ALCHEMY_ARB_RPC_URL: 'https://arb.example/rpc', ALCHEMY_BASE_RPC_URL: 'https://base.example/rpc' });
  assert.equal(resolveUpstreamUrl('arbitrum', e), 'https://arb.example/rpc');
  assert.equal(resolveUpstreamUrl('base', e), 'https://base.example/rpc');
  assert.equal(resolveUpstreamUrl('ethereum', e), 'https://eth-mainnet.g.alchemy.com/v2/' + KEY);
  assert.equal(resolveUpstreamUrl('arbitrum', {}), null);
  for (const bad of ['polygon', '__proto__', 'constructor', 'toString', '']) {
    assert.equal(resolveUpstreamUrl(bad, e), null, bad);
  }
});

test('unknown /rpc/* routes are 404 and never reach an upstream', async () => {
  for (const chain of ['polygon', 'arbitrum/extra', 'Base', '__proto__', 'constructor', '']) {
    const res = await worker.fetch(rpc(chain, call('eth_chainId')), env());
    assert.equal(res.status, 404, chain);
  }
  assert.equal(upstreamCalls.length, 0);
});

test('Arbitrum and Base are read-only: no broadcast, logs, or admin methods', async () => {
  for (const chain of ['arbitrum', 'base']) {
    for (const method of ['eth_chainId', 'eth_blockNumber', 'eth_getBalance', 'eth_getCode', 'eth_call', 'eth_getTransactionReceipt', 'eth_getTransactionByHash']) {
      assert.equal((await worker.fetch(rpc(chain, call(method)), env())).status, 200, chain + ' ' + method);
    }
    const before = upstreamCalls.length;
    for (const method of ['eth_sendRawTransaction', 'eth_sendTransaction', 'eth_getLogs', 'eth_sign', 'debug_traceTransaction', 'alchemy_getAssetTransfers', 'getSlot', 'constructor', 'toString']) {
      const res = await worker.fetch(rpc(chain, call(method)), env());
      assert.equal(res.status, 403, chain + ' ' + method);
      assert.equal((await res.json()).error.code, -32601);
    }
    assert.equal(upstreamCalls.length, before);
  }
});

test('existing Ethereum and Solana allowlists are unchanged', async () => {
  assert.equal((await worker.fetch(rpc('ethereum', call('eth_sendRawTransaction')), env())).status, 200);
  assert.equal((await worker.fetch(rpc('ethereum', call('eth_getLogs')), env())).status, 200);
  assert.equal((await worker.fetch(rpc('ethereum', call('debug_traceCall')), env())).status, 403);
  assert.equal((await worker.fetch(rpc('solana', call('sendTransaction')), env())).status, 200);
  assert.equal((await worker.fetch(rpc('solana', call('eth_call')), env())).status, 403);
  assert.equal((await worker.fetch(rpc('ethereum', call('getSlot')), env())).status, 403);
});

test('a batch is rejected if any single item is disallowed, oversized or malformed', async () => {
  const ok = await worker.fetch(rpc('base', [call('eth_chainId', 1), call('eth_call', 2)]), env());
  assert.equal(ok.status, 200);
  const before = upstreamCalls.length;
  assert.equal((await worker.fetch(rpc('base', [call('eth_chainId', 1), call('eth_sendRawTransaction', 2)]), env())).status, 403);
  assert.equal((await worker.fetch(rpc('base', []), env())).status, 400);
  assert.equal((await worker.fetch(rpc('base', Array.from({ length: 26 }, (_, i) => call('eth_chainId', i))), env())).status, 400);
  assert.equal((await worker.fetch(rpc('base', [null]), env())).status, 400);
  assert.equal((await worker.fetch(rpc('base', { jsonrpc: '2.0', id: 1 }), env())).status, 400);
  assert.equal((await worker.fetch(rpc('base', { method: ['eth_call'] }), env())).status, 400);
  assert.equal((await worker.fetch(rpc('base', '{not json'), env())).status, 400);
  assert.equal((await worker.fetch(rpc('base', JSON.stringify({ ...call('eth_call'), pad: 'x'.repeat(70000) })), env())).status, 413);
  assert.equal(upstreamCalls.length, before);
});

test('origin allowlist', async () => {
  const req = 'https://bridge.weatherxm.network/rpc/base';
  for (const good of [
    'https://bridge.weatherxm.network',
    'https://bridge-solana.weatherxm.network',
    'https://solana-bridge.weatherxm.workers.dev',
    'https://abc123.solana-bridge.weatherxm.workers.dev',
    'http://localhost:8787',
    'http://127.0.0.1:3001',
  ]) {
    assert.equal(isAllowedOrigin(good, req), true, good);
  }
  for (const bad of [
    '',
    'null',
    'https://evil.example',
    'http://bridge.weatherxm.network',
    'https://bridge.weatherxm.network.evil.example',
    'https://evilbridge.weatherxm.network',
    'https://weatherxm.network',
    'https://evilsolana-bridge.weatherxm.workers.dev',
    'https://localhost',
  ]) {
    assert.equal(isAllowedOrigin(bad, 'https://solana-bridge.weatherxm.workers.dev/rpc/base'), false, bad);
  }
});

test('forbidden or missing origins get 403 without CORS headers or upstream calls', async () => {
  for (const origin of ['https://evil.example', null]) {
    const res = await worker.fetch(rpc('arbitrum', call('eth_chainId'), { origin }), env());
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  }
  const viaReferer = await worker.fetch(
    rpc('arbitrum', call('eth_chainId'), { origin: null, headers: { Referer: 'https://bridge.weatherxm.network/' } }),
    env()
  );
  assert.equal(viaReferer.status, 200);
  assert.equal(upstreamCalls.length, 1);
});

test('CORS preflight and non-POST methods', async () => {
  const preflight = await worker.fetch(rpc('base', null, { method: 'OPTIONS' }), env());
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal((await worker.fetch(rpc('base', null, { method: 'OPTIONS', origin: 'https://evil.example' }), env())).status, 403);
  assert.equal((await worker.fetch(rpc('base', null, { method: 'GET' }), env())).status, 405);
  assert.equal(upstreamCalls.length, 0);
});

test('unconfigured upstream returns 503 and never leaks secrets', async () => {
  const res = await worker.fetch(rpc('arbitrum', call('eth_chainId')), env({ ALCHEMY_API_KEY: undefined }));
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, -32002);
});

test('upstream failure is a generic 502 that does not expose the keyed URL', async () => {
  globalThis.fetch = async (url) => {
    throw new Error('connect failed for ' + url);
  };
  const res = await worker.fetch(rpc('base', call('eth_chainId')), env());
  const text = await res.text();
  assert.equal(res.status, 502);
  assert.equal(text.includes(KEY), false);
  assert.equal(text.includes('alchemy'), false);
});

test('optional rate limiter binding: 429 when exhausted, keyed by chain + client IP', async () => {
  const keys = [];
  const limiter = (success) => ({
    limit: async ({ key }) => {
      keys.push(key);
      return { success };
    },
  });
  const headers = { 'CF-Connecting-IP': '203.0.113.9' };
  const limited = await worker.fetch(rpc('base', call('eth_chainId'), { headers }), env({ RPC_RATE_LIMITER: limiter(false) }));
  assert.equal(limited.status, 429);
  assert.equal(upstreamCalls.length, 0);
  const allowed = await worker.fetch(rpc('base', call('eth_chainId'), { headers }), env({ RPC_RATE_LIMITER: limiter(true) }));
  assert.equal(allowed.status, 200);
  assert.deepEqual(keys, ['base:203.0.113.9', 'base:203.0.113.9']);
  const broken = { limit: async () => { throw new Error('boom'); } };
  assert.equal((await worker.fetch(rpc('base', call('eth_chainId')), env({ RPC_RATE_LIMITER: broken }))).status, 200);
});

test('/rpc/health reports all four chains without exposing values', async () => {
  const res = await worker.fetch(new Request('https://bridge.weatherxm.network/rpc/health'), env());
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), {
    ok: true,
    ethereumConfigured: true,
    solanaConfigured: true,
    arbitrumConfigured: true,
    baseConfigured: true,
  });
  assert.equal(text.includes(KEY), false);
  const none = await worker.fetch(new Request('https://bridge.weatherxm.network/rpc/health'), env({ ALCHEMY_API_KEY: '' }));
  assert.equal((await none.json()).arbitrumConfigured, false);
});

test('static assets and SPA fallback set anti-framing security headers on canonical hostname', async () => {
  const host = 'bridge.weatherxm.network';
  const res = await worker.fetch(new Request('https://' + host + '/some/deep/link'), env());
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '<html>app</html>');
  assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
  assert.match(res.headers.get('Content-Security-Policy') || '', /frame-ancestors 'none'/);
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal((await worker.fetch(new Request('https://' + host + '/missing.js'), env())).status, 404);
});

test('legacy bridge-solana.weatherxm.network 301-redirects page requests to canonical #ethereum-solana while keeping /rpc/* working', async () => {
  const rootRes = await worker.fetch(new Request('https://bridge-solana.weatherxm.network/'), env());
  assert.equal(rootRes.status, 301);
  assert.equal(rootRes.headers.get('Location'), 'https://bridge.weatherxm.network/#ethereum-solana');
  assert.equal(rootRes.headers.get('X-Content-Type-Options'), 'nosniff');

  const headRes = await worker.fetch(new Request('https://bridge-solana.weatherxm.network/', { method: 'HEAD' }), env());
  assert.equal(headRes.status, 301);
  assert.equal(headRes.headers.get('Location'), 'https://bridge.weatherxm.network/#ethereum-solana');

  const queryRes = await worker.fetch(new Request('https://bridge-solana.weatherxm.network/old/path?tx=0xabc'), env());
  assert.equal(queryRes.status, 301);
  assert.equal(queryRes.headers.get('Location'), 'https://bridge.weatherxm.network/?tx=0xabc#ethereum-solana');

  // /rpc/health and /rpc/* stay alive for any already-open browser tabs
  const healthRes = await worker.fetch(new Request('https://bridge-solana.weatherxm.network/rpc/health'), env());
  assert.equal(healthRes.status, 200);
  assert.equal((await healthRes.json()).solanaConfigured, true);

  const rpcRes = await worker.fetch(
    new Request('https://bridge-solana.weatherxm.network/rpc/solana', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://bridge-solana.weatherxm.network' },
      body: JSON.stringify(call('getHealth')),
    }),
    env()
  );
  assert.equal(rpcRes.status, 200);
});

test('non-2xx upstream HTTP responses are sanitized and never echo keyed URLs', async () => {
  globalThis.fetch = async (url) =>
    new Response('<html>Forbidden for ' + url + '</html>', {
      status: 403,
      headers: { 'Content-Type': 'text/html' },
    });
  const res = await worker.fetch(rpc('base', call('eth_chainId')), env());
  const text = await res.text();
  assert.equal(res.status, 502);
  assert.equal(res.headers.get('Content-Type'), 'application/json');
  assert.equal(text.includes(KEY), false);
  assert.equal(text.includes('alchemy'), false);
  assert.equal(JSON.parse(text).error.code, -32003);

  globalThis.fetch = async () => new Response('rate limited', { status: 429 });
  const limited = await worker.fetch(rpc('arbitrum', call('eth_getCode')), env());
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error.code, -32005);
});

test('MAX_BODY_BYTES enforces UTF-8 byte length on multibyte payloads', async () => {
  // 25,000 3-byte UTF-8 chars = 75,000 bytes (> 65,536) even though JS .length < 65,536
  const payload = JSON.stringify({ ...call('eth_call'), pad: '€'.repeat(25000) });
  assert.equal(payload.length < 65536, true);
  assert.equal(new TextEncoder().encode(payload).byteLength > 65536, true);
  const res = await worker.fetch(rpc('base', payload), env());
  assert.equal(res.status, 413);
  assert.equal(upstreamCalls.length, 0);
});
