// Read-only JSON-RPC for Arbitrum / Base. Reads go through the Worker proxy
// (/rpc/<chain>, Alchemy key stays server-side) and fall back to the chain's
// public RPC if the proxy is unavailable. Writes never go through here: they
// are signed and broadcast by the user's wallet.

import { CHAINS, SELECTORS, ORIGIN_CHAIN_KEY, getChain } from './constants';
import {
  addressToBytes32,
  decodeAddress,
  decodeRevertString,
  decodeUint,
  encodeAllowance,
  encodeBalanceOf,
  encodeWrappedAsset,
  sameAddress,
} from './encoding';

const proxyDown = { arbitrum: false, base: false };
let requestId = 0;

function proxyUrl(chainKey) {
  const origin =
    typeof window !== 'undefined' && window.location && window.location.origin
      ? window.location.origin
      : '';
  return origin + '/rpc/' + chainKey;
}

export class RpcError extends Error {
  constructor(message, data) {
    super(message);
    this.name = 'RpcError';
    this.data = data;
  }
}

async function post(url, method, params) {
  requestId += 1;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok || !json || typeof json !== 'object') {
    const err = new Error('RPC transport error (' + res.status + ')');
    err.transport = true;
    throw err;
  }
  if (json.error) {
    // Proxy-level failures (not configured / upstream down / rate limited) are
    // transport errors; anything else is a genuine node answer (e.g. a revert).
    const code = json.error.code;
    if (code === -32001 || code === -32002 || code === -32003 || code === -32005) {
      const err = new Error('RPC proxy error');
      err.transport = true;
      throw err;
    }
    throw new RpcError(String(json.error.message || 'RPC error'), json.error.data);
  }
  return json.result;
}

export async function rpc(chainKey, method, params = []) {
  const chain = getChain(chainKey);
  if (!proxyDown[chainKey]) {
    try {
      return await post(proxyUrl(chainKey), method, params);
    } catch (err) {
      if (!err || !err.transport) throw err;
      proxyDown[chainKey] = true;
    }
  }
  return post(chain.publicRpc, method, params);
}

export function ethCall(chainKey, to, data, from) {
  const call = from ? { from, to, data } : { to, data };
  return rpc(chainKey, 'eth_call', [call, 'latest']);
}

export async function getEthBalance(chainKey, account) {
  return BigInt(await rpc(chainKey, 'eth_getBalance', [account, 'latest']));
}

export async function getWxmBalance(chainKey, account) {
  const chain = getChain(chainKey);
  return decodeUint(await ethCall(chainKey, chain.wxm, encodeBalanceOf(SELECTORS.balanceOf, account)));
}

export async function getAllowance(chainKey, account) {
  const chain = getChain(chainKey);
  return decodeUint(
    await ethCall(chainKey, chain.wxm, encodeAllowance(SELECTORS.allowance, account, chain.tokenBridge))
  );
}

/** Reads `wormhole().messageFee()` live; also asserts the core address is the pinned one. */
export async function getMessageFee(chainKey) {
  const chain = getChain(chainKey);
  const core = decodeAddress(await ethCall(chainKey, chain.tokenBridge, SELECTORS.wormhole));
  if (!sameAddress(core, chain.wormholeCore)) {
    throw new Error('Wormhole core contract mismatch on ' + chain.fullName);
  }
  return decodeUint(await ethCall(chainKey, core, SELECTORS.messageFee));
}

/**
 * On-chain invariants for the route, checked before the first write of a session:
 *  - each Token Bridge reports its expected Wormhole chain id
 *  - Base's Token Bridge maps (Arbitrum, Arbitrum WXM) to the pinned Base WXM
 */
export async function verifyRouteInvariants() {
  const origin = getChain(ORIGIN_CHAIN_KEY);
  const [arbId, baseId, wrapped] = await Promise.all([
    ethCall('arbitrum', CHAINS.arbitrum.tokenBridge, SELECTORS.bridgeChainId),
    ethCall('base', CHAINS.base.tokenBridge, SELECTORS.bridgeChainId),
    ethCall(
      'base',
      CHAINS.base.tokenBridge,
      encodeWrappedAsset(SELECTORS.wrappedAsset, origin.wormholeChainId, addressToBytes32(origin.wxm))
    ),
  ]);
  if (Number(decodeUint(arbId)) !== CHAINS.arbitrum.wormholeChainId) {
    throw new Error('Arbitrum Token Bridge chain id mismatch');
  }
  if (Number(decodeUint(baseId)) !== CHAINS.base.wormholeChainId) {
    throw new Error('Base Token Bridge chain id mismatch');
  }
  if (!sameAddress(decodeAddress(wrapped), CHAINS.base.wxm)) {
    throw new Error('Base WXM does not match the Token Bridge wrapped asset');
  }
  return true;
}

export function getReceipt(chainKey, txHash) {
  return rpc(chainKey, 'eth_getTransactionReceipt', [txHash]);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls for a receipt and throws if the transaction reverted. */
export async function waitForReceipt(chainKey, txHash, { intervalMs = 3000, timeoutMs = 10 * 60 * 1000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let receipt = null;
    try {
      receipt = await getReceipt(chainKey, txHash);
    } catch {
      receipt = null;
    }
    if (receipt) {
      if (receipt.status !== '0x1') throw new Error('Transaction reverted on-chain');
      return receipt;
    }
    await sleep(intervalMs);
  }
  throw new Error('Timed out waiting for confirmation. Check the transaction in your wallet.');
}

/** Human-readable message from wallet / RPC errors, including Solidity revert strings. */
export function errorMessage(err) {
  if (!err) return 'Unknown error';
  if (err.code === 4001 || err.code === 'ACTION_REJECTED') return 'Request rejected in wallet';
  const data = err.data && typeof err.data === 'object' ? err.data.data || err.data.originalError?.data : err.data;
  const reason = typeof data === 'string' ? decodeRevertString(data) : '';
  if (reason) return reason;
  return String(err.shortMessage || err.message || err).slice(0, 300);
}

/**
 * Simulates completeTransfer to learn whether a VAA is still claimable.
 * Returns 'claimable' | 'claimed'; throws on any other revert.
 */
export async function simulateClaim(destinationKey, claimTx) {
  try {
    await ethCall(destinationKey, claimTx.to, claimTx.data, claimTx.from);
    return 'claimable';
  } catch (err) {
    const message = errorMessage(err).toLowerCase();
    if (message.includes('transfer already completed')) return 'claimed';
    throw err;
  }
}
