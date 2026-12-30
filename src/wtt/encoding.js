// Dependency-free hex / ABI / amount / VAA helpers for the Wormhole Token Bridge
// route. Everything here is pure and strict: malformed input throws instead of
// being coerced, because the output goes straight into wallet transactions.

const HEX_RE = /^0x[0-9a-fA-F]*$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const UINT256_MAX = (BigInt(1) << BigInt(256)) - BigInt(1);

export function isAddress(value) {
  return typeof value === 'string' && ADDRESS_RE.test(value);
}

export function isTxHash(value) {
  return typeof value === 'string' && TX_HASH_RE.test(value);
}

export function sameAddress(a, b) {
  return isAddress(a) && isAddress(b) && a.toLowerCase() === b.toLowerCase();
}

function strip0x(hex) {
  if (typeof hex !== 'string' || !HEX_RE.test(hex) || hex.length % 2 !== 0) {
    throw new Error('Invalid hex string');
  }
  return hex.slice(2).toLowerCase();
}

function pow10(n) {
  return BigInt('1' + '0'.repeat(n));
}

// ---------------------------------------------------------------- ABI words

export function encodeUint(value, bits = 256) {
  const v = typeof value === 'bigint' ? value : BigInt(value);
  const max = bits === 256 ? UINT256_MAX : (BigInt(1) << BigInt(bits)) - BigInt(1);
  if (v < BigInt(0) || v > max) throw new Error('uint' + bits + ' out of range');
  return v.toString(16).padStart(64, '0');
}

/** Left-pads a 20-byte EVM address to a 32-byte word (Wormhole "universal address"). */
export function addressToBytes32(address) {
  if (!isAddress(address)) throw new Error('Invalid EVM address');
  return '0x' + address.slice(2).toLowerCase().padStart(64, '0');
}

/** Inverse of addressToBytes32. Throws when the upper 12 bytes are not zero. */
export function bytes32ToAddress(word) {
  const hex = strip0x(word);
  if (hex.length !== 64) throw new Error('Invalid bytes32');
  if (!/^0{24}/.test(hex)) throw new Error('bytes32 is not an EVM address');
  return '0x' + hex.slice(24);
}

function word(hexWith0x) {
  const hex = strip0x(hexWith0x);
  if (hex.length !== 64) throw new Error('Invalid 32-byte word');
  return hex;
}

export function encodeBalanceOf(selector, owner) {
  return selector + word(addressToBytes32(owner));
}

export function encodeAllowance(selector, owner, spender) {
  return selector + word(addressToBytes32(owner)) + word(addressToBytes32(spender));
}

export function encodeApprove(selector, spender, amount) {
  return selector + word(addressToBytes32(spender)) + encodeUint(amount);
}

/** transferTokens(address token, uint256 amount, uint16 recipientChain, bytes32 recipient, uint256 arbiterFee, uint32 nonce) */
export function encodeTransferTokens(selector, { token, amount, recipientChain, recipient, arbiterFee, nonce }) {
  return (
    selector +
    word(addressToBytes32(token)) +
    encodeUint(amount) +
    encodeUint(recipientChain, 16) +
    word(recipient) +
    encodeUint(arbiterFee) +
    encodeUint(nonce, 32)
  );
}

/** completeTransfer(bytes encodedVm) — single dynamic `bytes` argument. */
export function encodeCompleteTransfer(selector, vaaHex) {
  const data = strip0x(vaaHex);
  if (data.length === 0) throw new Error('Empty VAA');
  const byteLength = data.length / 2;
  const padded = data.padEnd(Math.ceil(byteLength / 32) * 64, '0');
  return selector + encodeUint(32) + encodeUint(byteLength) + padded;
}

/** wrappedAsset(uint16 tokenChainId, bytes32 tokenAddress) */
export function encodeWrappedAsset(selector, tokenChainId, tokenAddressBytes32) {
  return selector + encodeUint(tokenChainId, 16) + word(tokenAddressBytes32);
}

export function decodeUint(resultHex) {
  const hex = strip0x(resultHex);
  if (hex.length !== 64) throw new Error('Unexpected uint256 result');
  return BigInt('0x' + hex);
}

export function decodeAddress(resultHex) {
  return bytes32ToAddress(resultHex);
}

// ---------------------------------------------------------------- amounts

/**
 * Parses a user-entered decimal string into base units (wei) as a BigInt.
 * `maxFractionDigits` lets callers reject precision the bridge cannot carry
 * (the Token Bridge truncates to 8 decimals), instead of silently rounding.
 */
export function parseAmount(input, decimals, maxFractionDigits = decimals) {
  if (typeof input !== 'string') throw new Error('Enter an amount');
  const value = input.trim();
  if (value === '') throw new Error('Enter an amount');
  if (!/^\d+(\.\d+)?$/.test(value)) throw new Error('Enter a valid number');
  const [whole, fraction = ''] = value.split('.');
  const trimmedFraction = fraction.replace(/0+$/, '');
  if (trimmedFraction.length > maxFractionDigits) {
    throw new Error('Use at most ' + maxFractionDigits + ' decimal places');
  }
  const units = BigInt(whole) * pow10(decimals) + BigInt(trimmedFraction.padEnd(decimals, '0') || '0');
  if (units > UINT256_MAX) throw new Error('Amount is too large');
  return units;
}

/** Formats base units as a decimal string, truncating (never rounding up) to `maxFractionDigits`. */
export function formatAmount(units, decimals, maxFractionDigits = decimals) {
  const v = typeof units === 'bigint' ? units : BigInt(units);
  if (v < BigInt(0)) throw new Error('Negative amount');
  const base = pow10(decimals);
  const whole = (v / base).toString();
  const fraction = (v % base)
    .toString()
    .padStart(decimals, '0')
    .slice(0, maxFractionDigits)
    .replace(/0+$/, '');
  return fraction ? whole + '.' + fraction : whole;
}

/** Largest amount <= `units` that the Token Bridge can carry without leaving dust. */
export function floorToWttPrecision(units, decimals, wttDecimals) {
  if (decimals <= wttDecimals) return units;
  const step = pow10(decimals - wttDecimals);
  return (units / step) * step;
}

export function toQuantityHex(value) {
  const v = typeof value === 'bigint' ? value : BigInt(value);
  if (v < BigInt(0)) throw new Error('Negative quantity');
  return '0x' + v.toString(16);
}

// ---------------------------------------------------------------- VAA

/** Strict base64 (standard alphabet, as returned by Wormholescan) -> 0x hex. */
export function base64ToHex(b64) {
  if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0) {
    throw new Error('Invalid base64 VAA');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('Invalid base64 VAA');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let bits = 0;
  let bitCount = 0;
  let hex = '';
  for (let i = 0; i < b64.length; i += 1) {
    const ch = b64[i];
    if (ch === '=') break;
    bits = (bits << 6) | alphabet.indexOf(ch);
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      hex += ((bits >> bitCount) & 0xff).toString(16).padStart(2, '0');
      bits &= (1 << bitCount) - 1;
    }
  }
  return '0x' + hex;
}

/**
 * Parses a v1 Wormhole VAA carrying a Token Bridge `Transfer` (payload id 1).
 * Signatures are NOT verified here (the destination contract does that); this
 * exists so the UI can refuse to submit a VAA that is not the expected transfer.
 */
export function parseTransferVaa(vaaHex) {
  const hex = strip0x(vaaHex);
  let offset = 0;
  const take = (bytes) => {
    const end = offset + bytes * 2;
    if (end > hex.length) throw new Error('VAA is truncated');
    const out = hex.slice(offset, end);
    offset = end;
    return out;
  };
  const takeInt = (bytes) => parseInt(take(bytes), 16);

  const version = takeInt(1);
  if (version !== 1) throw new Error('Unsupported VAA version');
  const guardianSetIndex = takeInt(4);
  const signatureCount = takeInt(1);
  take(signatureCount * 66);

  const timestamp = takeInt(4);
  const nonce = takeInt(4);
  const emitterChain = takeInt(2);
  const emitterAddress = '0x' + take(32);
  const sequence = BigInt('0x' + take(8));
  const consistencyLevel = takeInt(1);

  const payloadId = takeInt(1);
  if (payloadId !== 1) {
    throw new Error('VAA is not a plain token transfer (payload id ' + payloadId + ')');
  }
  const amount = BigInt('0x' + take(32));
  const tokenAddress = '0x' + take(32);
  const tokenChain = takeInt(2);
  const to = '0x' + take(32);
  const toChain = takeInt(2);
  const fee = BigInt('0x' + take(32));
  if (offset !== hex.length) throw new Error('VAA has unexpected trailing data');

  return {
    version,
    guardianSetIndex,
    signatureCount,
    timestamp,
    nonce,
    emitterChain,
    emitterAddress,
    sequence,
    consistencyLevel,
    payloadId,
    amount,
    tokenAddress,
    tokenChain,
    to,
    toChain,
    fee,
  };
}

/** Decodes a standard Solidity `Error(string)` revert payload, or returns ''. */
export function decodeRevertString(dataHex) {
  try {
    const hex = strip0x(dataHex);
    if (!hex.startsWith('08c379a0')) return '';
    const length = parseInt(hex.slice(8 + 64, 8 + 128), 16);
    const body = hex.slice(8 + 128, 8 + 128 + length * 2);
    let out = '';
    for (let i = 0; i < body.length; i += 2) {
      out += String.fromCharCode(parseInt(body.slice(i, i + 2), 16));
    }
    return out;
  } catch {
    return '';
  }
}
