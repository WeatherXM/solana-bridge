// Transaction builders + guards. The UI never assembles a transaction itself:
// it asks for one here by *chain key* and gets back a tx whose `to` is a pinned
// contract. `assertWritable` is then re-checked immediately before the wallet
// is asked to sign.

import {
  CHAINS,
  ORIGIN_CHAIN_KEY,
  SELECTORS,
  WTT_DECIMALS,
  WXM_DECIMALS,
  LOG_MESSAGE_PUBLISHED_TOPIC,
  getChain,
  otherChainKey,
} from './constants';
import {
  addressToBytes32,
  bytes32ToAddress,
  encodeApprove,
  encodeCompleteTransfer,
  encodeTransferTokens,
  floorToWttPrecision,
  isAddress,
  parseTransferVaa,
  sameAddress,
  toQuantityHex,
} from './encoding';

export function normalizeChainIdHex(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return '0x' + value.toString(16);
  }
  if (typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value)) {
    return '0x' + BigInt(value).toString(16);
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return '0x' + BigInt(value).toString(16);
  }
  return null;
}

/** Maps a wallet chain id to one of our chain keys, or null when unsupported. */
export function chainKeyFromChainId(value) {
  const hex = normalizeChainIdHex(value);
  if (hex === CHAINS.arbitrum.evmChainIdHex) return 'arbitrum';
  if (hex === CHAINS.base.evmChainIdHex) return 'base';
  return null;
}

/**
 * Throws unless the wallet is on `chainKey`, `tx.to` is one of that chain's two
 * pinned contracts and `tx.from` is the connected account.
 */
export function assertWritable({ chainKey, walletChainId, tx, account }) {
  const chain = getChain(chainKey);
  if (normalizeChainIdHex(walletChainId) !== chain.evmChainIdHex) {
    throw new Error('Wallet is not on ' + chain.fullName + '. Switch network and try again.');
  }
  if (!tx || !isAddress(tx.to)) throw new Error('Refusing to send: invalid target contract');
  if (!sameAddress(tx.to, chain.wxm) && !sameAddress(tx.to, chain.tokenBridge)) {
    throw new Error('Refusing to send: target is not a pinned WXM contract on ' + chain.fullName);
  }
  if (!isAddress(account) || !sameAddress(tx.from, account)) {
    throw new Error('Refusing to send: sender does not match the connected wallet');
  }
  if (typeof tx.data !== 'string' || !/^0x[0-9a-f]{8,}$/.test(tx.data)) {
    throw new Error('Refusing to send: malformed calldata');
  }
  return true;
}

function assertBridgeableAmount(amount) {
  if (typeof amount !== 'bigint' || amount <= BigInt(0)) {
    throw new Error('Amount must be greater than zero');
  }
  if (floorToWttPrecision(amount, WXM_DECIMALS, WTT_DECIMALS) !== amount) {
    throw new Error('Amount has more than ' + WTT_DECIMALS + ' decimal places');
  }
}

/** Exact-amount approval of the source chain's Token Bridge. Never unlimited. */
export function buildApproveTx({ sourceKey, account, amount }) {
  const chain = getChain(sourceKey);
  assertBridgeableAmount(amount);
  return {
    from: account,
    to: chain.wxm,
    data: encodeApprove(SELECTORS.approve, chain.tokenBridge, amount),
    value: '0x0',
  };
}

export function buildTransferTx({ sourceKey, account, recipient, amount, messageFee, nonce }) {
  const chain = getChain(sourceKey);
  const destination = getChain(otherChainKey(sourceKey));
  assertBridgeableAmount(amount);
  if (!isAddress(recipient)) throw new Error('Invalid recipient address');
  if (/^0x0{40}$/.test(recipient)) throw new Error('Recipient cannot be the zero address');
  if (typeof messageFee !== 'bigint' || messageFee < BigInt(0)) {
    throw new Error('Wormhole message fee is unknown');
  }
  if (!Number.isInteger(nonce) || nonce < 0 || nonce > 0xffffffff) {
    throw new Error('Invalid nonce');
  }
  return {
    from: account,
    to: chain.tokenBridge,
    data: encodeTransferTokens(SELECTORS.transferTokens, {
      token: chain.wxm,
      amount,
      recipientChain: destination.wormholeChainId,
      recipient: addressToBytes32(recipient),
      arbiterFee: BigInt(0),
      nonce,
    }),
    value: toQuantityHex(messageFee),
  };
}

export function buildClaimTx({ destinationKey, account, vaaHex }) {
  const chain = getChain(destinationKey);
  return {
    from: account,
    to: chain.tokenBridge,
    data: encodeCompleteTransfer(SELECTORS.completeTransfer, vaaHex),
    value: '0x0',
  };
}

/**
 * Validates that a signed VAA is exactly a WXM transfer on this route:
 * emitted by the pinned source Token Bridge, carrying Arbitrum-origin WXM, and
 * addressed to the other chain. Returns the parsed VAA plus derived fields.
 * `expected` (sequence / recipient) is optional extra pinning from the source tx.
 */
export function validateTransferVaa(vaaHex, sourceKey, expected = {}) {
  const source = getChain(sourceKey);
  const destination = getChain(otherChainKey(sourceKey));
  const origin = getChain(ORIGIN_CHAIN_KEY);
  const vaa = parseTransferVaa(vaaHex);

  if (vaa.emitterChain !== source.wormholeChainId) {
    throw new Error('VAA was not emitted on ' + source.fullName);
  }
  if (vaa.emitterAddress !== addressToBytes32(source.tokenBridge)) {
    throw new Error('VAA was not emitted by the ' + source.fullName + ' Token Bridge');
  }
  if (vaa.toChain !== destination.wormholeChainId) {
    throw new Error('VAA is not addressed to ' + destination.fullName);
  }
  if (vaa.tokenChain !== origin.wormholeChainId || vaa.tokenAddress !== addressToBytes32(origin.wxm)) {
    throw new Error('VAA does not carry WXM');
  }
  if (vaa.fee !== BigInt(0)) throw new Error('VAA carries an unexpected relayer fee');
  if (expected.sequence !== undefined && BigInt(expected.sequence) !== vaa.sequence) {
    throw new Error('VAA sequence does not match the source transaction');
  }
  const recipient = bytes32ToAddress(vaa.to);
  if (expected.recipient !== undefined && !sameAddress(expected.recipient, recipient)) {
    throw new Error('VAA recipient does not match the source transaction');
  }
  return {
    vaa,
    sourceKey,
    destinationKey: destination.key,
    recipient,
    // VAA amounts are normalised to 8 decimals.
    amountWtt: vaa.amount,
  };
}

/**
 * Finds the Wormhole message published by the pinned Token Bridge in a source
 * chain receipt. Returns { sequence } or throws when the tx is not a bridge
 * transfer on that chain.
 */
export function extractSequenceFromReceipt(receipt, sourceKey) {
  const chain = getChain(sourceKey);
  if (!receipt || !Array.isArray(receipt.logs)) throw new Error('Transaction receipt is unavailable');
  if (receipt.status !== '0x1') throw new Error('Source transaction failed on-chain');
  const senderTopic = addressToBytes32(chain.tokenBridge);
  const log = receipt.logs.find(
    (l) =>
      l &&
      sameAddress(l.address, chain.wormholeCore) &&
      Array.isArray(l.topics) &&
      l.topics[0] === LOG_MESSAGE_PUBLISHED_TOPIC &&
      typeof l.topics[1] === 'string' &&
      l.topics[1].toLowerCase() === senderTopic
  );
  if (!log || typeof log.data !== 'string' || log.data.length < 66) {
    throw new Error('This transaction is not a WXM bridge transfer from ' + chain.fullName);
  }
  // data = abi.encode(uint64 sequence, uint32 nonce, bytes payload, uint8 consistencyLevel)
  return { sequence: BigInt('0x' + log.data.slice(2, 66)).toString() };
}
