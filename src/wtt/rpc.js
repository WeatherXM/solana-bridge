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

const PROXY_COOLDOWN_MS = 60 * 1000;
const proxyRetryAt = { arbitrum: 0, base: 0 };
let requestId = 0;

export function resetProxyCooldown() {
  proxyRetryAt.arbitrum = 0;
  proxyRetryAt.base = 0;
}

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
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }),
    });
  } catch (networkErr) {
    const err = new Error('RPC network error: ' + (networkErr && networkErr.message ? networkErr.message : 'fetch failed'));
    err.transport = true;
    throw err;
  }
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
  if (Date.now() >= proxyRetryAt[chainKey]) {
    try {
      return await post(proxyUrl(chainKey), method, params);
    } catch (err) {
      if (!err || !err.transport) throw err;
      proxyRetryAt[chainKey] = Date.now() + PROXY_COOLDOWN_MS;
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

// EIP-7702 EOA delegation designator: 0xef0100 + 20-byte target address (23 bytes).
// Delegated EOAs still share the same private key across EVM chains.
const EIP7702_DELEGATION_RE = /^0xef0100[0-9a-f]{40}$/i;

/** Returns true strictly for ordinary EOAs ('0x') or valid EIP-7702 EOA delegations. */
export function isEoaCode(code) {
  if (typeof code !== 'string') return false;
  const normalized = code.trim().toLowerCase();
  return normalized === '0x' || EIP7702_DELEGATION_RE.test(normalized);
}

export async function getCode(chainKey, account) {
  const code = await rpc(chainKey, 'eth_getCode', [account, 'latest']);
  if (typeof code !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(code)) {
    throw new Error('Malformed bytecode response on ' + getChain(chainKey).fullName);
  }
  return code;
}

/**
 * Verifies the connected address is an EOA (not a Safe/multisig/ERC-4337 contract
 * wallet) on both Arbitrum and Base so bridged WXM cannot be locked at an unowned
 * destination address. Fails closed on contract code or RPC failure.
 */
export async function checkEoaOnBothChains(account) {
  const [arbCode, baseCode] = await Promise.all([
    getCode('arbitrum', account),
    getCode('base', account),
  ]);
  const arbIsEoa = isEoaCode(arbCode);
  const baseIsEoa = isEoaCode(baseCode);
  if (arbIsEoa && baseIsEoa) return { ok: true, arbIsEoa: true, baseIsEoa: true };
  return {
    ok: false,
    arbIsEoa,
    baseIsEoa,
    reason:
      'Smart-contract wallets (Gnosis Safe, multisigs, ERC-4337 accounts) are not supported on v1 because your wallet address may not exist or share signers on the destination chain. Please bridge from a standard EOA wallet (MetaMask, Rabby, or Ledger).',
  };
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
