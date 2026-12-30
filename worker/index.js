// Read + broadcast set used by Wormhole Connect on Ethereum mainnet (unchanged).
const ETH_ALLOWED_METHODS = new Set([
  'eth_chainId',
  'net_version',
  'eth_blockNumber',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'eth_getBlockByNumber',
  'eth_getBalance',
  'eth_call',
  'eth_estimateGas',
  'eth_getCode',
  'eth_getTransactionCount',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt',
  'eth_getLogs',
  'eth_sendRawTransaction',
]);

// Arbitrum / Base are only ever *read* through this proxy. The Arbitrum <-> Base
// UI signs and broadcasts through the user's own wallet (EIP-1193), so there is
// deliberately no eth_sendRawTransaction, eth_getLogs or other heavy method here.
const L2_READ_ONLY_METHODS = new Set([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBalance',
  'eth_getCode',
  'eth_call',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt',
]);

const SOL_ALLOWED_METHODS = new Set([
  'getAccountInfo',
  'getMultipleAccounts',
  'getBalance',
  'getTokenAccountsByOwner',
  'getTokenAccountBalance',
  'getTokenSupply',
  'getLatestBlockhash',
  'getRecentBlockhash',
  'isBlockhashValid',
  'getFeeForMessage',
  'getMinimumBalanceForRentExemption',
  'simulateTransaction',
  'sendTransaction',
  'getTransaction',
  'getParsedTransaction',
  'getSignatureStatuses',
  'getSignaturesForAddress',
  'getSlot',
  'getBlockHeight',
  'getEpochInfo',
  'getHealth',
  'getVersion',
]);

// Single source of truth for every proxied chain. The route is /rpc/<key>.
// `urlVar` is an optional full-URL override secret; otherwise the upstream is
// built from the shared ALCHEMY_API_KEY secret. Nothing here is user-controlled.
export const CHAINS = {
  ethereum: {
    urlVar: 'ALCHEMY_ETH_RPC_URL',
    alchemyHost: 'eth-mainnet.g.alchemy.com',
    methods: ETH_ALLOWED_METHODS,
  },
  arbitrum: {
    urlVar: 'ALCHEMY_ARB_RPC_URL',
    alchemyHost: 'arb-mainnet.g.alchemy.com',
    methods: L2_READ_ONLY_METHODS,
  },
  base: {
    urlVar: 'ALCHEMY_BASE_RPC_URL',
    alchemyHost: 'base-mainnet.g.alchemy.com',
    methods: L2_READ_ONLY_METHODS,
  },
  solana: {
    urlVar: 'ALCHEMY_SOL_RPC_URL',
    alchemyHost: 'solana-mainnet.g.alchemy.com',
    methods: SOL_ALLOWED_METHODS,
  },
};

const ALLOWED_HOSTS = new Set([
  'bridge.weatherxm.network',
  'bridge-solana.weatherxm.network',
  'solana-bridge.weatherxm.workers.dev',
  'solana-bridge-test.weatherxm.workers.dev',
]);

const ALLOWED_HOST_SUFFIXES = [
  '.solana-bridge.weatherxm.workers.dev',
  '.solana-bridge-test.weatherxm.workers.dev',
];

const LEGACY_SOLANA_HOST = 'bridge-solana.weatherxm.network';
const CANONICAL_SOLANA_URL = 'https://bridge.weatherxm.network/#ethereum-solana';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_BATCH_SIZE = 25;

export function isAllowedOrigin(originOrUrl, requestUrl) {
  if (!originOrUrl) return false;
  try {
    const parsed = new URL(originOrUrl);
    const reqUrl = new URL(requestUrl);
    if (parsed.origin === reqUrl.origin) return true;
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:') {
      if (ALLOWED_HOSTS.has(host)) return true;
      if (ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
    }
    if (parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function corsHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, solana-client',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonRpcError(status, code, message, id = null, origin = '') {
  return new Response(
    JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }),
    {
      status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...corsHeaders(origin),
      },
    }
  );
}

export function resolveUpstreamUrl(chain, env) {
  const cfg = Object.prototype.hasOwnProperty.call(CHAINS, chain) ? CHAINS[chain] : null;
  if (!cfg) return null;
  if (env[cfg.urlVar]) return env[cfg.urlVar];
  if (env.ALCHEMY_API_KEY) return 'https://' + cfg.alchemyHost + '/v2/' + env.ALCHEMY_API_KEY;
  return null;
}

// Optional per-client rate limit. Only active when a Workers Rate Limiting
// binding named RPC_RATE_LIMITER is configured (see wrangler.toml); otherwise a
// no-op so existing deployments behave exactly as before.
async function isRateLimited(request, env, chain) {
  const limiter = env.RPC_RATE_LIMITER;
  if (!limiter || typeof limiter.limit !== 'function') return false;
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  try {
    const { success } = await limiter.limit({ key: chain + ':' + ip });
    return !success;
  } catch {
    return false;
  }
}

async function handleRpcProxy(request, env, chain) {
  const origin = request.headers.get('Origin') || '';
  const referer = request.headers.get('Referer') || '';
  const allowed = origin
    ? isAllowedOrigin(origin, request.url)
    : isAllowedOrigin(referer, request.url);

  if (request.method === 'OPTIONS') {
    if (!allowed) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (request.method !== 'POST') {
    return jsonRpcError(405, -32600, 'Method not allowed', null, allowed ? origin : '');
  }

  if (!allowed) {
    return jsonRpcError(403, -32001, 'Forbidden origin');
  }

  const upstreamUrl = resolveUpstreamUrl(chain, env);
  if (!upstreamUrl) {
    return jsonRpcError(503, -32002, 'RPC upstream not configured for ' + chain, null, origin);
  }

  if (await isRateLimited(request, env, chain)) {
    return jsonRpcError(429, -32005, 'Rate limit exceeded', null, origin);
  }

  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return jsonRpcError(413, -32600, 'Payload too large', null, origin);
  }

  const rawBytes = await request.arrayBuffer();
  if (rawBytes.byteLength > MAX_BODY_BYTES) {
    return jsonRpcError(413, -32600, 'Payload too large', null, origin);
  }
  const rawBody = new TextDecoder().decode(rawBytes);

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return jsonRpcError(400, -32700, 'Invalid JSON', null, origin);
  }

  const allowlist = CHAINS[chain].methods;
  const items = Array.isArray(parsed) ? parsed : [parsed];
  if (items.length === 0 || items.length > MAX_BATCH_SIZE) {
    return jsonRpcError(400, -32600, 'Invalid JSON-RPC batch size', null, origin);
  }

  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.method !== 'string') {
      return jsonRpcError(400, -32600, 'Invalid JSON-RPC request', item?.id ?? null, origin);
    }
    if (!allowlist.has(item.method)) {
      return jsonRpcError(403, -32601, 'Method not allowed: ' + item.method, item.id ?? null, origin);
    }
  }

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawBody,
    });
    if (!upstreamRes.ok) {
      // Never echo non-2xx upstream bodies: gateways/proxies can reflect the keyed URL.
      if (upstreamRes.status === 429) {
        return jsonRpcError(429, -32005, 'Rate limit exceeded', null, origin);
      }
      return jsonRpcError(
        502,
        -32003,
        'Upstream RPC HTTP error (' + upstreamRes.status + ')',
        null,
        origin
      );
    }
    const text = await upstreamRes.text();
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...corsHeaders(origin),
      },
    });
  } catch {
    // Never echo the upstream error: it can contain the keyed upstream URL.
    return jsonRpcError(502, -32003, 'Upstream RPC request failed', null, origin);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/rpc/health') {
      return new Response(
        JSON.stringify({
          ok: true,
          ethereumConfigured: Boolean(resolveUpstreamUrl('ethereum', env)),
          solanaConfigured: Boolean(resolveUpstreamUrl('solana', env)),
          arbitrumConfigured: Boolean(resolveUpstreamUrl('arbitrum', env)),
          baseConfigured: Boolean(resolveUpstreamUrl('base', env)),
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    if (url.pathname.startsWith('/rpc/')) {
      const chain = url.pathname.slice('/rpc/'.length);
      if (Object.prototype.hasOwnProperty.call(CHAINS, chain)) {
        return handleRpcProxy(request, env, chain);
      }
      return jsonRpcError(404, -32601, 'Unknown RPC route');
    }

    if (url.hostname.toLowerCase() === LEGACY_SOLANA_HOST) {
      const target = new URL(CANONICAL_SOLANA_URL);
      if (url.search) target.search = url.search;
      return new Response(null, {
        status: 301,
        headers: {
          Location: target.toString(),
          'Cache-Control': 'public, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
        },
      });
    }

    let assetRes = await env.ASSETS.fetch(request);
    if (
      assetRes.status === 404 &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      !url.pathname.includes('.')
    ) {
      assetRes = await env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
    }
    const headers = new Headers(assetRes.headers);
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers,
    });
  },
};
