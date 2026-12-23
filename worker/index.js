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

const MAX_BODY_BYTES = 64 * 1024;
const MAX_BATCH_SIZE = 25;

function isAllowedOrigin(originOrUrl, requestUrl) {
  if (!originOrUrl) return false;
  try {
    const parsed = new URL(originOrUrl);
    const reqUrl = new URL(requestUrl);
    if (parsed.origin === reqUrl.origin) return true;
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:') {
      if (host === 'bridge-solana.weatherxm.network') return true;
      if (host === 'solana-bridge.weatherxm.workers.dev') return true;
      if (host === 'solana-bridge-test.weatherxm.workers.dev') return true;
      if (host.endsWith('.solana-bridge.weatherxm.workers.dev')) return true;
      if (host.endsWith('.solana-bridge-test.weatherxm.workers.dev')) return true;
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

function resolveUpstreamUrl(chain, env) {
  if (chain === 'ethereum') {
    if (env.ALCHEMY_ETH_RPC_URL) return env.ALCHEMY_ETH_RPC_URL;
    if (env.ALCHEMY_API_KEY) return 'https://eth-mainnet.g.alchemy.com/v2/' + env.ALCHEMY_API_KEY;
    return null;
  }
  if (chain === 'solana') {
    if (env.ALCHEMY_SOL_RPC_URL) return env.ALCHEMY_SOL_RPC_URL;
    if (env.ALCHEMY_API_KEY) return 'https://solana-mainnet.g.alchemy.com/v2/' + env.ALCHEMY_API_KEY;
    return null;
  }
  return null;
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

  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return jsonRpcError(413, -32600, 'Payload too large', null, origin);
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return jsonRpcError(400, -32700, 'Invalid JSON', null, origin);
  }

  const allowlist = chain === 'ethereum' ? ETH_ALLOWED_METHODS : SOL_ALLOWED_METHODS;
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
    const text = await upstreamRes.text();
    return new Response(text, {
      status: upstreamRes.status,
      headers: {
        'Content-Type': upstreamRes.headers.get('Content-Type') || 'application/json',
        'Cache-Control': 'no-store',
        ...corsHeaders(origin),
      },
    });
  } catch {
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

    if (url.pathname === '/rpc/ethereum') {
      return handleRpcProxy(request, env, 'ethereum');
    }

    if (url.pathname === '/rpc/solana') {
      return handleRpcProxy(request, env, 'solana');
    }

    const assetRes = await env.ASSETS.fetch(request);
    if (
      assetRes.status === 404 &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      !url.pathname.includes('.')
    ) {
      return env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
    }
    return assetRes;
  },
};
