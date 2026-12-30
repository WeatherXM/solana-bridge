#!/usr/bin/env node
// Read-only sanity check of every pinned Arbitrum <-> Base constant against live
// mainnet state. Sends no transactions and needs no keys (public RPCs only).
//
//   npm run verify:onchain
//   ARB_RPC_URL=... BASE_RPC_URL=... npm run verify:onchain   (optional overrides)

import { createRequire } from 'node:module';
import { CHAINS, SELECTORS, LOG_MESSAGE_PUBLISHED_TOPIC } from '../src/wtt/constants.js';
import { addressToBytes32, decodeAddress, decodeUint, encodeWrappedAsset, sameAddress } from '../src/wtt/encoding.js';

const RPC = {
  arbitrum: process.env.ARB_RPC_URL || CHAINS.arbitrum.publicRpc,
  base: process.env.BASE_RPC_URL || CHAINS.base.publicRpc,
};

let failures = 0;
const rows = [];
function check(name, actual, expected) {
  const ok = String(actual).toLowerCase() === String(expected).toLowerCase();
  if (!ok) failures += 1;
  rows.push({ check: name, result: ok ? 'PASS' : 'FAIL', actual: String(actual), expected: String(expected) });
}

let id = 0;
async function rpc(chain, method, params) {
  id += 1;
  const res = await fetch(RPC[chain], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(chain + ' ' + method + ': ' + json.error.message);
  return json.result;
}
const call = (chain, to, data) => rpc(chain, 'eth_call', [{ to, data }, 'latest']);

// 1. Selectors / event topic vs keccak256 (best effort: uses a keccak already in node_modules).
try {
  const require = createRequire(import.meta.url);
  const { keccak_256 } = require('@noble/hashes/sha3');
  const hex = (sig) => Buffer.from(keccak_256(new TextEncoder().encode(sig))).toString('hex');
  const signatures = {
    balanceOf: 'balanceOf(address)',
    allowance: 'allowance(address,address)',
    approve: 'approve(address,uint256)',
    transferTokens: 'transferTokens(address,uint256,uint16,bytes32,uint256,uint32)',
    completeTransfer: 'completeTransfer(bytes)',
    wrappedAsset: 'wrappedAsset(uint16,bytes32)',
    wormhole: 'wormhole()',
    messageFee: 'messageFee()',
    bridgeChainId: 'chainId()',
  };
  for (const [name, sig] of Object.entries(signatures)) {
    check('selector ' + sig, SELECTORS[name], '0x' + hex(sig).slice(0, 8));
  }
  check(
    'topic LogMessagePublished',
    LOG_MESSAGE_PUBLISHED_TOPIC,
    '0x' + hex('LogMessagePublished(address,uint64,uint32,bytes,uint8)')
  );
} catch (err) {
  console.warn('Skipping selector check (no keccak available):', err.message);
}

// 2. Live chain state.
const messageFees = {};
for (const key of ['arbitrum', 'base']) {
  const c = CHAINS[key];
  check(key + ' eth_chainId', Number(await rpc(key, 'eth_chainId', [])), c.evmChainId);
  check(key + ' TokenBridge.chainId()', Number(decodeUint(await call(key, c.tokenBridge, SELECTORS.bridgeChainId))), c.wormholeChainId);
  const core = decodeAddress(await call(key, c.tokenBridge, SELECTORS.wormhole));
  check(key + ' TokenBridge.wormhole()', core, c.wormholeCore);
  messageFees[key] = decodeUint(await call(key, core, SELECTORS.messageFee));
  check(key + ' WXM decimals()', Number(decodeUint(await call(key, c.wxm, '0x313ce567'))), 18);
  check(key + ' WXM has code', (await rpc(key, 'eth_getCode', [c.wxm, 'latest'])).length > 2, true);
  check(key + ' TokenBridge has code', (await rpc(key, 'eth_getCode', [c.tokenBridge, 'latest'])).length > 2, true);
}

const wrapped = decodeAddress(
  await call(
    'base',
    CHAINS.base.tokenBridge,
    encodeWrappedAsset(SELECTORS.wrappedAsset, CHAINS.arbitrum.wormholeChainId, addressToBytes32(CHAINS.arbitrum.wxm))
  )
);
check('Base wrappedAsset(23, bytes32(Arbitrum WXM)) === Base WXM', wrapped, CHAINS.base.wxm);
if (!sameAddress(wrapped, CHAINS.base.wxm)) failures += 1;

// Arbitrum WXM must be native to Arbitrum from the Token Bridge's point of view (not itself a wrapped asset).
const isWrapped = decodeUint(await call('arbitrum', CHAINS.arbitrum.tokenBridge, '0x1a2be4da' + addressToBytes32(CHAINS.arbitrum.wxm).slice(2)));
check('Arbitrum isWrappedAsset(Arbitrum WXM) === false', isWrapped === 0n, true);
const baseIsWrapped = decodeUint(await call('base', CHAINS.base.tokenBridge, '0x1a2be4da' + addressToBytes32(CHAINS.base.wxm).slice(2)));
check('Base isWrappedAsset(Base WXM) === true', baseIsWrapped === 1n, true);

console.table(rows);
console.log('messageFee()  arbitrum =', messageFees.arbitrum.toString(), 'wei   base =', messageFees.base.toString(), 'wei');
console.log(failures === 0 ? '\nAll on-chain checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
