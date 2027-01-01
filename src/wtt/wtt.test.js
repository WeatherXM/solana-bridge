import fixture from './__fixtures__/wxm-arb-to-base-vaa.json';
import {
  CHAINS,
  SELECTORS,
  ARBITRUM_NATIVE_BRIDGE_URL,
  PORTAL_BRIDGE_URL,
  PORTAL_ETH_TO_SOL_URL,
  PORTAL_SOL_TO_ETH_URL,
  getChain,
  otherChainKey,
} from './constants';
import {
  addressToBytes32,
  base64ToHex,
  bytes32ToAddress,
  decodeRevertString,
  encodeApprove,
  encodeCompleteTransfer,
  encodeTransferTokens,
  encodeWrappedAsset,
  floorToWttPrecision,
  formatAmount,
  isTxHash,
  parseAmount,
  parseTransferVaa,
} from './encoding';
import {
  assertWritable,
  buildApproveTx,
  buildClaimTx,
  buildTransferTx,
  chainKeyFromChainId,
  extractSequenceFromReceipt,
  normalizeChainIdHex,
  validateTransferVaa,
} from './guards';
import { HISTORY_KEY, loadHistory, removeEntry, sanitizeEntry, upsertEntry } from './history';
import { pickVaaFromOperations } from './wormholescan';
import { resolveInitialRoute } from '../routes';

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const ONE_WXM = BigInt('1000000000000000000');
const UINT256_MAX_HEX = 'f'.repeat(64);

describe('pinned constants', () => {
  test('contract addresses and chain ids are the verified ones', () => {
    expect(CHAINS.arbitrum.wxm).toBe('0xB6093B61544572Ab42A0E43AF08aBaFD41bf25A6');
    expect(CHAINS.arbitrum.tokenBridge).toBe('0x0b2402144Bb366A632D14B83F244D2e0e21bD39c');
    expect(CHAINS.arbitrum.evmChainId).toBe(42161);
    expect(CHAINS.arbitrum.evmChainIdHex).toBe('0xa4b1');
    expect(CHAINS.arbitrum.wormholeChainId).toBe(23);
    expect(CHAINS.base.wxm).toBe('0xf4BDD7042f4Ea505838C2d432C787bEB9F603274');
    expect(CHAINS.base.tokenBridge).toBe('0x8d2de8d2f73F1F4cAB472AC9A881C9b123C79627');
    expect(CHAINS.base.evmChainId).toBe(8453);
    expect(CHAINS.base.evmChainIdHex).toBe('0x2105');
    expect(CHAINS.base.wormholeChainId).toBe(30);
  });

  test('configuration is frozen', () => {
    expect(Object.isFrozen(CHAINS)).toBe(true);
    expect(Object.isFrozen(CHAINS.base)).toBe(true);
    expect(() => {
      'use strict';
      CHAINS.base.wxm = OTHER;
    }).toThrow();
  });

  test('only arbitrum and base are valid chain keys', () => {
    expect(otherChainKey('arbitrum')).toBe('base');
    expect(otherChainKey('base')).toBe('arbitrum');
    expect(() => getChain('ethereum')).toThrow();
    expect(() => getChain('__proto__')).toThrow();
    expect(() => otherChainKey('constructor')).toThrow();
  });

  test('Arbitrum native bridge link is pre-filled with Ethereum WXM', () => {
    expect(ARBITRUM_NATIVE_BRIDGE_URL).toBe(
      'https://bridge.arbitrum.io/?destinationChain=arbitrum-one&sourceChain=ethereum&token=0xde654f497A563dd7A121c176a125dD2F11F13a83'
    );
  });

  test('Portal Bridge links use documented asset/targetAsset params with pinned WXM addresses', () => {
    expect(PORTAL_BRIDGE_URL).toBe('https://portalbridge.com/');
    expect(PORTAL_ETH_TO_SOL_URL).toBe(
      'https://portalbridge.com/?sourceChain=Ethereum&targetChain=Solana&asset=0xde654f497A563dd7A121c176a125dD2F11F13a83&targetAsset=wxmJYe17a2oGJZJ1wDe6ZyRKUKmrLj2pJsavEdTVhPP'
    );
    expect(PORTAL_SOL_TO_ETH_URL).toBe(
      'https://portalbridge.com/?sourceChain=Solana&targetChain=Ethereum&asset=wxmJYe17a2oGJZJ1wDe6ZyRKUKmrLj2pJsavEdTVhPP&targetAsset=0xde654f497A563dd7A121c176a125dD2F11F13a83'
    );
  });
});

describe('bytes32 recipient padding', () => {
  test('left-pads an address to 32 bytes, lowercased', () => {
    expect(addressToBytes32('0xB6093B61544572Ab42A0E43AF08aBaFD41bf25A6')).toBe(
      '0x000000000000000000000000b6093b61544572ab42a0e43af08abafd41bf25a6'
    );
  });

  test('round-trips', () => {
    expect(bytes32ToAddress(addressToBytes32(ACCOUNT))).toBe(ACCOUNT);
  });

  test('rejects malformed addresses', () => {
    ['', '0x', '0x1234', ACCOUNT + '00', ACCOUNT.slice(2), '0xZZ11111111111111111111111111111111111111', null, 42].forEach(
      (bad) => expect(() => addressToBytes32(bad)).toThrow()
    );
  });

  test('refuses a bytes32 that is not an EVM address', () => {
    expect(() => bytes32ToAddress('0x01' + '0'.repeat(62))).toThrow('not an EVM address');
    expect(() => bytes32ToAddress('0x00')).toThrow();
  });
});

describe('amount parsing / wei conversion', () => {
  test('converts decimals to 18-decimal base units', () => {
    expect(parseAmount('1', 18)).toBe(ONE_WXM);
    expect(parseAmount('0.5', 18)).toBe(BigInt('500000000000000000'));
    expect(parseAmount('1234.56789', 18)).toBe(BigInt('1234567890000000000000'));
    expect(parseAmount(' 2.50 ', 18)).toBe(BigInt('2500000000000000000'));
    expect(parseAmount('0.000000000000000001', 18)).toBe(BigInt(1));
    expect(parseAmount('0', 18)).toBe(BigInt(0));
  });

  test('is exact for values a float would corrupt', () => {
    expect(parseAmount('123456789012.12345678', 18, 8)).toBe(BigInt('123456789012123456780000000000'));
    expect(parseAmount('0.1', 18) + parseAmount('0.2', 18)).toBe(parseAmount('0.3', 18));
  });

  test('rejects more precision than the bridge carries instead of rounding', () => {
    expect(parseAmount('1.12345678', 18, 8)).toBe(BigInt('1123456780000000000'));
    expect(parseAmount('1.123456780000', 18, 8)).toBe(BigInt('1123456780000000000'));
    expect(() => parseAmount('1.123456789', 18, 8)).toThrow('at most 8 decimal places');
    expect(() => parseAmount('0.0000000000000000001', 18)).toThrow('at most 18 decimal places');
  });

  test('rejects anything that is not a plain positive decimal', () => {
    ['', '   ', '-1', '+1', '1e18', '0x10', '1,5', '1.', '.5', '1.2.3', 'abc', '１', 'Infinity', 'NaN'].forEach((bad) =>
      expect(() => parseAmount(bad, 18)).toThrow()
    );
    [undefined, null, 5].forEach((bad) => expect(() => parseAmount(bad, 18)).toThrow());
  });

  test('rejects amounts above uint256', () => {
    expect(() => parseAmount('1' + '0'.repeat(78), 18)).toThrow('too large');
  });

  test('formats base units, truncating', () => {
    expect(formatAmount(ONE_WXM, 18)).toBe('1');
    expect(formatAmount(BigInt('1500000000000000000'), 18)).toBe('1.5');
    expect(formatAmount(BigInt('1999999999999999999'), 18, 4)).toBe('1.9999');
    expect(formatAmount(BigInt(0), 18)).toBe('0');
    expect(formatAmount(BigInt(1), 18)).toBe('0.000000000000000001');
    expect(formatAmount(BigInt('12345678'), 8)).toBe('0.12345678');
  });

  test('parse(format(x)) round-trips', () => {
    const value = BigInt('987654321098765432100000000000');
    expect(parseAmount(formatAmount(value, 18), 18)).toBe(value);
  });

  test('floors to Token Bridge precision (8 decimals) without ever rounding up', () => {
    expect(floorToWttPrecision(BigInt('1123456789999999999'), 18, 8)).toBe(BigInt('1123456780000000000'));
    expect(floorToWttPrecision(ONE_WXM, 18, 8)).toBe(ONE_WXM);
    expect(floorToWttPrecision(BigInt('9999999999'), 18, 8)).toBe(BigInt(0));
  });
});

describe('WTT calldata encoding', () => {
  test('approve is for the exact amount and the pinned Token Bridge', () => {
    const tx = buildApproveTx({ sourceKey: 'arbitrum', account: ACCOUNT, amount: ONE_WXM });
    expect(tx.to).toBe(CHAINS.arbitrum.wxm);
    expect(tx.value).toBe('0x0');
    expect(tx.data).toBe(
      '0x095ea7b3' +
        '0000000000000000000000000b2402144bb366a632d14b83f244d2e0e21bd39c' +
        '0000000000000000000000000000000000000000000000000de0b6b3a7640000'
    );
    expect(tx.data).not.toContain(UINT256_MAX_HEX);
  });

  test('approve on Base targets Base WXM and the Base Token Bridge', () => {
    const tx = buildApproveTx({ sourceKey: 'base', account: ACCOUNT, amount: ONE_WXM });
    expect(tx.to).toBe(CHAINS.base.wxm);
    expect(tx.data.slice(10, 74)).toBe('0000000000000000000000008d2de8d2f73f1f4cab472ac9a881c9b123c79627');
  });

  test('transferTokens Arbitrum -> Base', () => {
    const tx = buildTransferTx({
      sourceKey: 'arbitrum',
      account: ACCOUNT,
      recipient: ACCOUNT,
      amount: BigInt('2500000000000000000'),
      messageFee: BigInt(0),
      nonce: 0xdeadbeef,
    });
    expect(tx.to).toBe(CHAINS.arbitrum.tokenBridge);
    expect(tx.from).toBe(ACCOUNT);
    expect(tx.value).toBe('0x0');
    expect(tx.data).toBe(
      '0x0f5287b0' +
        '000000000000000000000000b6093b61544572ab42a0e43af08abafd41bf25a6' + // token: Arbitrum WXM
        '00000000000000000000000000000000000000000000000022b1c8c1227a0000' + // amount: 2.5e18
        '000000000000000000000000000000000000000000000000000000000000001e' + // recipientChain: 30 (Base)
        '0000000000000000000000001111111111111111111111111111111111111111' + // bytes32 recipient
        '0000000000000000000000000000000000000000000000000000000000000000' + // arbiterFee: 0
        '00000000000000000000000000000000000000000000000000000000deadbeef' // nonce
    );
    expect(tx.data.length).toBe(2 + 8 + 6 * 64);
  });

  test('transferTokens Base -> Arbitrum uses Base WXM, chain 23 and forwards the message fee', () => {
    const tx = buildTransferTx({
      sourceKey: 'base',
      account: ACCOUNT,
      recipient: OTHER,
      amount: ONE_WXM,
      messageFee: BigInt(1234),
      nonce: 7,
    });
    expect(tx.to).toBe(CHAINS.base.tokenBridge);
    expect(tx.value).toBe('0x4d2');
    expect(tx.data.slice(10, 74)).toBe('000000000000000000000000f4bdd7042f4ea505838c2d432c787beb9f603274');
    expect(tx.data.slice(138, 202)).toBe('0'.repeat(62) + '17');
    expect(tx.data.slice(202, 266)).toBe('000000000000000000000000' + OTHER.slice(2));
    expect(tx.data.slice(266, 330)).toBe('0'.repeat(64));
  });

  test('transfer builder rejects bad input', () => {
    const base = { sourceKey: 'arbitrum', account: ACCOUNT, recipient: ACCOUNT, amount: ONE_WXM, messageFee: BigInt(0), nonce: 1 };
    expect(() => buildTransferTx({ ...base, amount: BigInt(0) })).toThrow('greater than zero');
    expect(() => buildTransferTx({ ...base, amount: 1 })).toThrow();
    expect(() => buildTransferTx({ ...base, amount: ONE_WXM + BigInt(1) })).toThrow('8 decimal places');
    expect(() => buildTransferTx({ ...base, recipient: '0x' + '0'.repeat(40) })).toThrow('zero address');
    expect(() => buildTransferTx({ ...base, recipient: 'not-an-address' })).toThrow('Invalid recipient');
    expect(() => buildTransferTx({ ...base, messageFee: null })).toThrow('fee is unknown');
    expect(() => buildTransferTx({ ...base, nonce: 2 ** 32 })).toThrow('nonce');
    expect(() => buildTransferTx({ ...base, sourceKey: 'ethereum' })).toThrow('Unsupported chain');
  });

  test('uint ranges are enforced', () => {
    const args = { token: ACCOUNT, amount: BigInt(1), recipientChain: 30, recipient: addressToBytes32(ACCOUNT), arbiterFee: BigInt(0), nonce: 0 };
    expect(() => encodeTransferTokens('0x0f5287b0', { ...args, recipientChain: 65536 })).toThrow('uint16');
    expect(() => encodeTransferTokens('0x0f5287b0', { ...args, amount: BigInt(-1) })).toThrow('uint256');
    expect(() => encodeTransferTokens('0x0f5287b0', { ...args, recipient: '0x1234' })).toThrow();
    expect(() => encodeApprove('0x095ea7b3', ACCOUNT, BigInt(1) << BigInt(256))).toThrow('uint256');
  });

  test('completeTransfer(bytes) is ABI-encoded as offset, length, right-padded data', () => {
    expect(encodeCompleteTransfer(SELECTORS.completeTransfer, '0x010203')).toBe(
      '0xc6878519' +
        '0000000000000000000000000000000000000000000000000000000000000020' +
        '0000000000000000000000000000000000000000000000000000000000000003' +
        '0102030000000000000000000000000000000000000000000000000000000000'
    );
    const exact = '0x' + 'ab'.repeat(64);
    expect(encodeCompleteTransfer(SELECTORS.completeTransfer, exact).length).toBe(2 + 8 + 64 + 64 + 128);
    expect(() => encodeCompleteTransfer(SELECTORS.completeTransfer, '0x')).toThrow('Empty VAA');
    expect(() => encodeCompleteTransfer(SELECTORS.completeTransfer, '0xabc')).toThrow();
    expect(() => encodeCompleteTransfer(SELECTORS.completeTransfer, 'abcd')).toThrow();
  });

  test('claim tx targets the destination Token Bridge with the real VAA', () => {
    const tx = buildClaimTx({ destinationKey: 'base', account: ACCOUNT, vaaHex: fixture.hex });
    const length = (fixture.hex.length - 2) / 2;
    expect(tx.to).toBe(CHAINS.base.tokenBridge);
    expect(tx.value).toBe('0x0');
    expect(tx.data.slice(74, 138)).toBe(length.toString(16).padStart(64, '0'));
    expect(tx.data.slice(138, 138 + length * 2)).toBe(fixture.hex.slice(2));
    expect((tx.data.length - 10) % 64).toBe(0);
  });

  test('wrappedAsset(23, bytes32(Arbitrum WXM)) calldata', () => {
    expect(encodeWrappedAsset(SELECTORS.wrappedAsset, 23, addressToBytes32(CHAINS.arbitrum.wxm))).toBe(
      '0x1ff1e286' +
        '0000000000000000000000000000000000000000000000000000000000000017' +
        '000000000000000000000000b6093b61544572ab42a0e43af08abafd41bf25a6'
    );
  });
});

describe('chain / contract guards', () => {
  const tx = () => buildApproveTx({ sourceKey: 'arbitrum', account: ACCOUNT, amount: ONE_WXM });

  test('chain id normalisation', () => {
    expect(normalizeChainIdHex('0xa4b1')).toBe('0xa4b1');
    expect(normalizeChainIdHex('0xA4B1')).toBe('0xa4b1');
    expect(normalizeChainIdHex('0x0a4b1')).toBe('0xa4b1');
    expect(normalizeChainIdHex(42161)).toBe('0xa4b1');
    expect(normalizeChainIdHex('8453')).toBe('0x2105');
    [null, undefined, '', 'base', -1, 1.5, {}].forEach((bad) => expect(normalizeChainIdHex(bad)).toBeNull());
  });

  test('maps only Arbitrum One and Base', () => {
    expect(chainKeyFromChainId('0xa4b1')).toBe('arbitrum');
    expect(chainKeyFromChainId(8453)).toBe('base');
    ['0x1', '0xa', '0x66eee' /* Arbitrum Sepolia */, '0x14a34' /* Base Sepolia */, null].forEach((other) =>
      expect(chainKeyFromChainId(other)).toBeNull()
    );
  });

  test('allows a pinned target on the right chain from the connected account', () => {
    expect(assertWritable({ chainKey: 'arbitrum', walletChainId: '0xa4b1', tx: tx(), account: ACCOUNT })).toBe(true);
    expect(assertWritable({ chainKey: 'arbitrum', walletChainId: 42161, tx: tx(), account: ACCOUNT.toUpperCase().replace('0X', '0x') })).toBe(true);
  });

  test('blocks writes when the wallet is on any other chain', () => {
    ['0x1', '0x2105', '0xa', null, undefined, ''].forEach((walletChainId) =>
      expect(() => assertWritable({ chainKey: 'arbitrum', walletChainId, tx: tx(), account: ACCOUNT })).toThrow(
        'not on Arbitrum One'
      )
    );
  });

  test('blocks a tx built for one chain from being sent on the other', () => {
    expect(() => assertWritable({ chainKey: 'base', walletChainId: '0x2105', tx: tx(), account: ACCOUNT })).toThrow(
      'not a pinned WXM contract on Base'
    );
  });

  test('blocks unknown targets, foreign senders and malformed calldata', () => {
    const ok = { chainKey: 'arbitrum', walletChainId: '0xa4b1', account: ACCOUNT };
    expect(() => assertWritable({ ...ok, tx: { ...tx(), to: OTHER } })).toThrow('not a pinned WXM contract');
    expect(() => assertWritable({ ...ok, tx: { ...tx(), to: undefined } })).toThrow('invalid target');
    expect(() => assertWritable({ ...ok, tx: null })).toThrow('invalid target');
    expect(() => assertWritable({ ...ok, tx: { ...tx(), from: OTHER } })).toThrow('does not match the connected wallet');
    expect(() => assertWritable({ ...ok, account: null, tx: tx() })).toThrow('does not match the connected wallet');
    expect(() => assertWritable({ ...ok, tx: { ...tx(), data: '0x' } })).toThrow('malformed calldata');
    expect(() => assertWritable({ ...ok, chainKey: 'ethereum', tx: tx() })).toThrow('Unsupported chain');
  });
});

describe('VAA base64 -> hex decoding', () => {
  test('decodes all padding lengths', () => {
    expect(base64ToHex('AQID')).toBe('0x010203');
    expect(base64ToHex('AQI=')).toBe('0x0102');
    expect(base64ToHex('AQ==')).toBe('0x01');
    expect(base64ToHex('/+8A')).toBe('0xffef00');
    expect(base64ToHex('AAAA')).toBe('0x000000');
  });

  test('matches a reference decoder on a real guardian-signed VAA', () => {
    expect(base64ToHex(fixture.base64)).toBe(fixture.hex);
    expect(base64ToHex(fixture.base64)).toBe('0x' + Buffer.from(fixture.base64, 'base64').toString('hex'));
  });

  test('rejects malformed base64', () => {
    ['', 'AQI', 'AQ=D', 'A===', 'AQ-_', 'AQID\n', ' AQID', null, 12].forEach((bad) =>
      expect(() => base64ToHex(bad)).toThrow('Invalid base64')
    );
  });
});

describe('VAA parsing and route validation', () => {
  test('parses a real Arbitrum -> Base WXM transfer', () => {
    const vaa = parseTransferVaa(fixture.hex);
    expect(vaa.version).toBe(1);
    expect(vaa.guardianSetIndex).toBe(fixture.expected.guardianSetIndex);
    expect(vaa.signatureCount).toBe(fixture.expected.signatureCount);
    expect(vaa.emitterChain).toBe(23);
    expect(vaa.emitterAddress).toBe(addressToBytes32(CHAINS.arbitrum.tokenBridge));
    expect(vaa.sequence.toString()).toBe(fixture.expected.sequence);
    expect(vaa.payloadId).toBe(1);
    expect(vaa.amount.toString()).toBe(fixture.expected.amountWtt);
    expect(vaa.tokenChain).toBe(23);
    expect(vaa.tokenAddress).toBe(addressToBytes32(CHAINS.arbitrum.wxm));
    expect(vaa.toChain).toBe(30);
    expect(bytes32ToAddress(vaa.to)).toBe(fixture.expected.recipient);
    expect(vaa.fee).toBe(BigInt(0));
  });

  test('accepts it as an Arbitrum-source transfer and derives the claim side', () => {
    const checked = validateTransferVaa(fixture.hex, 'arbitrum', {
      sequence: fixture.expected.sequence,
      recipient: fixture.expected.recipient,
    });
    expect(checked.destinationKey).toBe('base');
    expect(checked.recipient).toBe(fixture.expected.recipient);
    expect(formatAmount(checked.amountWtt, 8)).toBe(formatAmount(BigInt(fixture.expected.amountWtt), 8));
  });

  test('rejects it for the opposite direction or mismatching source-tx facts', () => {
    expect(() => validateTransferVaa(fixture.hex, 'base')).toThrow('not emitted on Base');
    expect(() => validateTransferVaa(fixture.hex, 'arbitrum', { sequence: '1' })).toThrow('sequence does not match');
    expect(() => validateTransferVaa(fixture.hex, 'arbitrum', { recipient: OTHER })).toThrow('recipient does not match');
  });

  // Rebuild the body with one field changed; signatures are irrelevant to parsing.
  const sigBytes = 6 + 66 * fixture.expected.signatureCount;
  const mutate = (bodyOffset, replacementHex) => {
    const start = 2 + (sigBytes + bodyOffset) * 2;
    return fixture.hex.slice(0, start) + replacementHex + fixture.hex.slice(start + replacementHex.length);
  };

  test('rejects a VAA from a different emitter contract', () => {
    expect(() => validateTransferVaa(mutate(10, addressToBytes32(OTHER).slice(2)), 'arbitrum')).toThrow(
      'not emitted by the Arbitrum One Token Bridge'
    );
  });

  test('rejects a different token, token chain, destination chain or a relayer fee', () => {
    expect(() => validateTransferVaa(mutate(51 + 33, addressToBytes32(OTHER).slice(2)), 'arbitrum')).toThrow('does not carry WXM');
    expect(() => validateTransferVaa(mutate(51 + 65, '0002'), 'arbitrum')).toThrow('does not carry WXM');
    expect(() => validateTransferVaa(mutate(51 + 99, '0002'), 'arbitrum')).toThrow('not addressed to Base');
    expect(() => validateTransferVaa(mutate(51 + 101, '0'.repeat(63) + '1'), 'arbitrum')).toThrow('relayer fee');
  });

  test('rejects non-transfer payloads, wrong versions, truncation and trailing bytes', () => {
    expect(() => parseTransferVaa(mutate(51, '03'))).toThrow('not a plain token transfer');
    expect(() => parseTransferVaa('0x02' + fixture.hex.slice(4))).toThrow('Unsupported VAA version');
    expect(() => parseTransferVaa(fixture.hex.slice(0, -2))).toThrow('truncated');
    expect(() => parseTransferVaa(fixture.hex + '00')).toThrow('trailing data');
    expect(() => parseTransferVaa('0x')).toThrow();
    expect(() => parseTransferVaa('nope')).toThrow('Invalid hex');
  });
});

describe('source receipt -> Wormhole sequence', () => {
  const TOPIC = '0x6eb224fb001ed210e379b335e35efe88672a8ce935d981a6896b27ffdf52a3b2';
  const log = (overrides = {}) => ({
    address: CHAINS.arbitrum.wormholeCore.toLowerCase(),
    topics: [TOPIC, addressToBytes32(CHAINS.arbitrum.tokenBridge)],
    data: '0x' + (350345).toString(16).padStart(64, '0') + '0'.repeat(64),
    ...overrides,
  });
  const receipt = (logs, status = '0x1') => ({ status, logs });

  test('reads the sequence published by the pinned Token Bridge', () => {
    expect(extractSequenceFromReceipt(receipt([{ address: OTHER, topics: [TOPIC], data: '0x' }, log()]), 'arbitrum')).toEqual({
      sequence: '350345',
    });
  });

  test('rejects reverted txs and txs that are not our bridge', () => {
    expect(() => extractSequenceFromReceipt(receipt([log()], '0x0'), 'arbitrum')).toThrow('failed on-chain');
    expect(() => extractSequenceFromReceipt(receipt([]), 'arbitrum')).toThrow('not a WXM bridge transfer');
    expect(() => extractSequenceFromReceipt(receipt([log({ address: OTHER })]), 'arbitrum')).toThrow('not a WXM bridge transfer');
    expect(() =>
      extractSequenceFromReceipt(receipt([log({ topics: [TOPIC, addressToBytes32(OTHER)] })]), 'arbitrum')
    ).toThrow('not a WXM bridge transfer');
    // An Arbitrum bridge log is not valid when the tx is claimed to be from Base.
    expect(() => extractSequenceFromReceipt(receipt([log()]), 'base')).toThrow('not a WXM bridge transfer');
    expect(() => extractSequenceFromReceipt(null, 'arbitrum')).toThrow('unavailable');
  });
});

describe('Wormholescan response handling', () => {
  const op = (overrides = {}) => ({
    emitterChain: 23,
    emitterAddress: { hex: addressToBytes32(CHAINS.arbitrum.tokenBridge).slice(2) },
    vaa: { raw: fixture.base64 },
    ...overrides,
  });

  test('picks the VAA emitted by our Token Bridge', () => {
    expect(pickVaaFromOperations({ operations: [op({ emitterChain: 2 }), op()] }, 'arbitrum')).toBe(fixture.base64);
  });

  test('returns null while unsigned or for foreign / malformed responses', () => {
    expect(pickVaaFromOperations({ operations: [] }, 'arbitrum')).toBeNull();
    expect(pickVaaFromOperations({ operations: [op({ vaa: undefined })] }, 'arbitrum')).toBeNull();
    expect(pickVaaFromOperations({ operations: [op({ vaa: { raw: '' } })] }, 'arbitrum')).toBeNull();
    expect(pickVaaFromOperations({ operations: [op()] }, 'base')).toBeNull();
    expect(pickVaaFromOperations({ operations: [op({ emitterAddress: { hex: 'ab'.repeat(32) } })] }, 'arbitrum')).toBeNull();
    [null, undefined, {}, { operations: 'x' }, { operations: [null, 1, 'a'] }].forEach((body) =>
      expect(pickVaaFromOperations(body, 'arbitrum')).toBeNull()
    );
  });
});

describe('local transfer history', () => {
  const HASH = '0x' + 'ab'.repeat(32);
  beforeEach(() => window.localStorage.clear());

  test('persists, merges by tx hash and never un-claims', () => {
    let list = upsertEntry([], { txHash: HASH.toUpperCase().replace('0X', '0x'), sourceKey: 'arbitrum', createdAt: 5, amount: '1.5', recipient: ACCOUNT });
    list = upsertEntry(list, { txHash: HASH, sourceKey: 'arbitrum', sequence: '42' });
    expect(list).toEqual([
      { txHash: HASH, sourceKey: 'arbitrum', status: 'pending', createdAt: 5, amount: '1.5', recipient: ACCOUNT, sequence: '42' },
    ]);
    expect(loadHistory()).toEqual(list);
    list = upsertEntry(list, { txHash: HASH, sourceKey: 'arbitrum', status: 'claimed' });
    list = upsertEntry(list, { txHash: HASH, sourceKey: 'arbitrum', status: 'pending' });
    expect(list[0].status).toBe('claimed');
    expect(removeEntry(list, HASH)).toEqual([]);
    expect(loadHistory()).toEqual([]);
  });

  test('drops tampered or malformed stored entries', () => {
    window.localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        { txHash: 'javascript:alert(1)', sourceKey: 'arbitrum' },
        { txHash: HASH, sourceKey: 'ethereum' },
        { txHash: HASH, sourceKey: 'base', amount: '<img>', recipient: 'x', sequence: '1;2', claimTxHash: 'nope', to: OTHER },
        null,
        'x',
      ])
    );
    expect(loadHistory()).toEqual([{ txHash: HASH, sourceKey: 'base', status: 'pending', createdAt: 0 }]);
    window.localStorage.setItem(HISTORY_KEY, '{not json');
    expect(loadHistory()).toEqual([]);
    window.localStorage.setItem(HISTORY_KEY, '{"a":1}');
    expect(loadHistory()).toEqual([]);
    expect(sanitizeEntry(undefined)).toBeNull();
  });
});

describe('helpers', () => {
  test('tx hash validation', () => {
    expect(isTxHash(fixture.sourceTxHash)).toBe(true);
    ['0x123', fixture.sourceTxHash.slice(2), fixture.sourceTxHash + '0', '0x' + 'g'.repeat(64), null].forEach((bad) =>
      expect(isTxHash(bad)).toBe(false)
    );
  });

  test('decodes Solidity Error(string) reverts', () => {
    const text = 'transfer already completed';
    const data =
      '0x08c379a0' +
      '20'.padStart(64, '0') +
      text.length.toString(16).padStart(64, '0') +
      Buffer.from(text).toString('hex').padEnd(64, '0');
    expect(decodeRevertString(data)).toBe(text);
    expect(decodeRevertString('0x')).toBe('');
    expect(decodeRevertString('0xdeadbeef')).toBe('');
    expect(decodeRevertString(undefined)).toBe('');
  });
});

describe('route / tab selection', () => {
  test('bridge.weatherxm.network opens on Arbitrum <-> Base', () => {
    expect(resolveInitialRoute({ hostname: 'bridge.weatherxm.network', hash: '' })).toBe('arbitrum-base');
    expect(resolveInitialRoute({ hostname: 'localhost' })).toBe('arbitrum-base');
    expect(resolveInitialRoute()).toBe('arbitrum-base');
  });

  test('legacy bridge-solana.weatherxm.network opens on the Solana tab', () => {
    expect(resolveInitialRoute({ hostname: 'bridge-solana.weatherxm.network', hash: '' })).toBe('ethereum-solana');
    expect(resolveInitialRoute({ hostname: 'BRIDGE-SOLANA.weatherxm.network' })).toBe('ethereum-solana');
  });

  test('a valid hash wins on either host; an invalid one is ignored', () => {
    expect(resolveInitialRoute({ hostname: 'bridge-solana.weatherxm.network', hash: '#arbitrum-base' })).toBe('arbitrum-base');
    expect(resolveInitialRoute({ hostname: 'bridge.weatherxm.network', hash: '#solana' })).toBe('ethereum-solana');
    expect(resolveInitialRoute({ hostname: 'bridge.weatherxm.network', hash: '#ethereum-arbitrum' })).toBe('ethereum-arbitrum');
    expect(resolveInitialRoute({ hostname: 'bridge.weatherxm.network', hash: '#/ethereum-base' })).toBe('ethereum-base');
    expect(resolveInitialRoute({ hostname: 'bridge.weatherxm.network', hash: '#__proto__' })).toBe('arbitrum-base');
    expect(resolveInitialRoute({ hostname: 'bridge-solana.weatherxm.network', hash: '#nope' })).toBe('ethereum-solana');
    expect(resolveInitialRoute({ hostname: 'bridge.weatherxm.network', hash: '#arbitrum-base?tx=0x' + 'aa'.repeat(32) })).toBe('arbitrum-base');
  });

  test('extractResumeTxFromUrl extracts valid 0x tx hashes and rejects malformed values', () => {
    const { extractResumeTxFromUrl } = require('../routes');
    const valid = '0x' + 'Ab'.repeat(32);
    expect(extractResumeTxFromUrl({ hash: '#arbitrum-base?tx=' + valid })).toBe(valid.toLowerCase());
    expect(extractResumeTxFromUrl({ search: '?tx=' + valid })).toBe(valid.toLowerCase());
    expect(extractResumeTxFromUrl({ hash: '#arbitrum-base?tx=0x1234' })).toBeNull();
    expect(extractResumeTxFromUrl({ hash: '#arbitrum-base?tx=<script>' })).toBeNull();
    expect(extractResumeTxFromUrl({})).toBeNull();
  });
});

describe('sendGuardedTransaction (the only path to the wallet)', () => {
  // Imported lazily so the pure-logic suites above stay independent of React.
  const { sendGuardedTransaction } = require('./wallet');
  const HASH = '0x' + 'cd'.repeat(32);
  const provider = ({ chainId = '0xa4b1', accounts = [ACCOUNT], hash = HASH } = {}) => {
    const calls = [];
    return {
      calls,
      request: async ({ method, params }) => {
        calls.push({ method, params });
        if (method === 'eth_chainId') return chainId;
        if (method === 'eth_accounts') return accounts;
        if (method === 'eth_sendTransaction') return hash;
        throw new Error('unexpected ' + method);
      },
    };
  };
  const tx = () => buildApproveTx({ sourceKey: 'arbitrum', account: ACCOUNT, amount: ONE_WXM });
  const sent = (p) => p.calls.filter((c) => c.method === 'eth_sendTransaction');

  test('sends on the right chain and pins chainId into the request', async () => {
    const p = provider();
    await expect(sendGuardedTransaction(p, 'arbitrum', tx())).resolves.toBe(HASH);
    expect(sent(p)).toHaveLength(1);
    expect(sent(p)[0].params[0]).toEqual({ ...tx(), chainId: '0xa4b1' });
  });

  test('never reaches eth_sendTransaction on the wrong chain, account or target', async () => {
    const wrongChain = provider({ chainId: '0x1' });
    await expect(sendGuardedTransaction(wrongChain, 'arbitrum', tx())).rejects.toThrow('not on Arbitrum One');
    const wrongAccount = provider({ accounts: [OTHER] });
    await expect(sendGuardedTransaction(wrongAccount, 'arbitrum', tx())).rejects.toThrow('connected wallet');
    const locked = provider({ accounts: [] });
    await expect(sendGuardedTransaction(locked, 'arbitrum', tx())).rejects.toThrow('connected wallet');
    const wrongTarget = provider();
    await expect(sendGuardedTransaction(wrongTarget, 'arbitrum', { ...tx(), to: OTHER })).rejects.toThrow('pinned WXM contract');
    const crossChain = provider({ chainId: '0x2105' });
    await expect(sendGuardedTransaction(crossChain, 'base', tx())).rejects.toThrow('pinned WXM contract on Base');
    [wrongChain, wrongAccount, locked, wrongTarget, crossChain].forEach((p) => expect(sent(p)).toHaveLength(0));
  });

  test('rejects a malformed hash returned by the wallet', async () => {
    await expect(sendGuardedTransaction(provider({ hash: 'ok' }), 'arbitrum', tx())).rejects.toThrow('invalid transaction hash');
  });
});

describe('EOA smart-wallet guard, RPC transport fallback, and resume history reset', () => {
  const { checkEoaOnBothChains, isEoaCode, resetProxyCooldown, rpc } = require('./rpc');
  const { upsertEntry, HISTORY_LIMIT } = require('./history');
  const { pickVaaFromOperations } = require('./wormholescan');

  test('isEoaCode allows empty 0x and 23-byte EIP-7702 delegations, rejects contract bytecode', () => {
    expect(isEoaCode('0x')).toBe(true);
    expect(isEoaCode('0xef01001111111111111111111111111111111111111111')).toBe(true);
    expect(isEoaCode('0x6080604052')).toBe(false);
    expect(isEoaCode('0xef01001111')).toBe(false);
    expect(isEoaCode('not-hex')).toBe(false);
    expect(isEoaCode(null)).toBe(false);
  });

  test('checkEoaOnBothChains blocks when either chain has smart-contract bytecode', async () => {
    const origFetch = global.fetch;
    resetProxyCooldown();
    try {
      global.fetch = async (url) => ({
        ok: true,
        status: 200,
        json: async () => ({
          jsonrpc: '2.0',
          id: 1,
          result: String(url).includes('arbitrum') ? '0x6080604052' : '0x',
        }),
      });
      const res = await checkEoaOnBothChains(ACCOUNT);
      expect(res.ok).toBe(false);
      expect(res.arbIsEoa).toBe(false);
      expect(res.baseIsEoa).toBe(true);
    } finally {
      global.fetch = origFetch;
    }
  });

  test('rpc falls back to publicRpc when proxy fetch rejects with network error', async () => {
    const origFetch = global.fetch;
    resetProxyCooldown();
    const urls = [];
    try {
      global.fetch = async (url) => {
        urls.push(String(url));
        if (String(url).includes('/rpc/base')) throw new TypeError('Failed to fetch');
        return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x2105' }) };
      };
      const chainId = await rpc('base', 'eth_chainId');
      expect(chainId).toBe('0x2105');
      expect(urls.length).toBe(2);
      expect(urls[1]).toBe('https://mainnet.base.org');
    } finally {
      global.fetch = origFetch;
      resetProxyCooldown();
    }
  });

  test('upsertEntry reset clears stale claimed status and preserves pending entries over claimed', () => {
    const h0 = '0x' + '11'.repeat(32);
    let list = upsertEntry([], { txHash: h0, sourceKey: 'arbitrum', status: 'claimed', sequence: '9', amount: '10' });
    expect(list[0].status).toBe('claimed');
    list = upsertEntry(list, { txHash: h0, sourceKey: 'arbitrum', status: 'pending', sequence: '10', resumedAt: 12345 }, { reset: true });
    expect(list[0].status).toBe('pending');
    expect(list[0].sequence).toBe('10');
    expect(list[0].amount).toBeUndefined();
    expect(list[0].resumedAt).toBe(12345);

    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) {
      const hx = '0x' + i.toString(16).padStart(64, '0');
      list = upsertEntry(list, { txHash: hx, sourceKey: 'arbitrum', status: 'claimed' });
    }
    expect(list.some((e) => e.txHash === h0 && e.status === 'pending')).toBe(true);
  });

  test('pickVaaFromOperations matches explicit sequence when multiple operations exist', () => {
    const emitterHex = '0000000000000000000000000b2402144bb366a632d14b83f244d2e0e21bd39c';
    const body = {
      operations: [
        { emitterChain: 23, emitterAddress: { hex: emitterHex }, sequence: '100', vaa: { raw: 'QUFB' } },
        { emitterChain: 23, emitterAddress: { hex: emitterHex }, sequence: '101', vaa: { raw: 'QkJC' } },
      ],
    };
    expect(pickVaaFromOperations(body, 'arbitrum', '101')).toBe('QkJC');
    expect(pickVaaFromOperations(body, 'arbitrum', '999')).toBeNull();
  });
});
