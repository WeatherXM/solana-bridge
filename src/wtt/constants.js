// Pinned, verified mainnet configuration for the Arbitrum <-> Base WXM route
// (Wormhole Token Bridge, "WTT"). Every write the app makes targets one of the
// addresses in this file. Nothing here is ever taken from user input, URLs,
// localStorage or API responses.
//
// Re-verify against live chains with: `npm run verify:onchain`

function freezeDeep(obj) {
  Object.values(obj).forEach((v) => {
    if (v && typeof v === 'object') freezeDeep(v);
  });
  return Object.freeze(obj);
}

export const CHAINS = freezeDeep({
  arbitrum: {
    key: 'arbitrum',
    name: 'Arbitrum',
    fullName: 'Arbitrum One',
    evmChainId: 42161,
    evmChainIdHex: '0xa4b1',
    wormholeChainId: 23,
    wxm: '0xB6093B61544572Ab42A0E43AF08aBaFD41bf25A6',
    tokenBridge: '0x0b2402144Bb366A632D14B83F244D2e0e21bD39c',
    wormholeCore: '0xa5f208e072434bC67592E4C49C1B991BA79BCA46',
    explorer: 'https://arbiscan.io',
    publicRpc: 'https://arb1.arbitrum.io/rpc',
    walletParams: {
      chainId: '0xa4b1',
      chainName: 'Arbitrum One',
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: ['https://arb1.arbitrum.io/rpc'],
      blockExplorerUrls: ['https://arbiscan.io'],
    },
  },
  base: {
    key: 'base',
    name: 'Base',
    fullName: 'Base',
    evmChainId: 8453,
    evmChainIdHex: '0x2105',
    wormholeChainId: 30,
    wxm: '0xf4BDD7042f4Ea505838C2d432C787bEB9F603274',
    tokenBridge: '0x8d2de8d2f73F1F4cAB472AC9A881C9b123C79627',
    wormholeCore: '0xbebdb6C8ddC678FfA9f8748f85C815C556Dd8ac6',
    explorer: 'https://basescan.org',
    publicRpc: 'https://mainnet.base.org',
    walletParams: {
      chainId: '0x2105',
      chainName: 'Base',
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: ['https://mainnet.base.org'],
      blockExplorerUrls: ['https://basescan.org'],
    },
  },
});

export const CHAIN_KEYS = Object.freeze(['arbitrum', 'base']);

// Base WXM is the Wormhole-wrapped representation of *Arbitrum* WXM, so the
// origin asset carried inside every VAA on this route is always Arbitrum WXM.
export const ORIGIN_CHAIN_KEY = 'arbitrum';

export const WXM_DECIMALS = 18;
// The Token Bridge normalises every amount to at most 8 decimals on the wire.
export const WTT_DECIMALS = 8;

// Reference addresses shown on the guided handoff cards (not written to by this app).
export const ETHEREUM_WXM = '0xde654f497A563dd7A121c176a125dD2F11F13a83';
export const SOLANA_WXM = 'wxmJYe17a2oGJZJ1wDe6ZyRKUKmrLj2pJsavEdTVhPP';
export const ETHEREUM_NTT_MANAGER = '0xD24AFd8ECa7b51BCf3C0e6B3ca94c301b121CccE';
export const SOLANA_NTT_MANAGER = 'NttWixqwUHAnpXym3UYUySQZtb4C57EZxpH721JfLyF';
export const ARBITRUM_NATIVE_BRIDGE_URL =
  'https://bridge.arbitrum.io/?destinationChain=arbitrum-one&sourceChain=ethereum&token=' +
  ETHEREUM_WXM;
export const PORTAL_BRIDGE_URL = 'https://portalbridge.com/';
// Portal Bridge documented primary deep-link parameters (`asset` / `targetAsset`),
// pinned to WeatherXM's mainnet token addresses (verified live on portalbridge.com).
export const PORTAL_ETH_TO_SOL_URL =
  'https://portalbridge.com/?sourceChain=Ethereum&targetChain=Solana&asset=' +
  ETHEREUM_WXM +
  '&targetAsset=' +
  SOLANA_WXM;
export const PORTAL_SOL_TO_ETH_URL =
  'https://portalbridge.com/?sourceChain=Solana&targetChain=Ethereum&asset=' +
  SOLANA_WXM +
  '&targetAsset=' +
  ETHEREUM_WXM;

// 4-byte selectors. Checked against keccak256 in scripts/verify-onchain.mjs.
export const SELECTORS = Object.freeze({
  balanceOf: '0x70a08231', // balanceOf(address)
  allowance: '0xdd62ed3e', // allowance(address,address)
  approve: '0x095ea7b3', // approve(address,uint256)
  transferTokens: '0x0f5287b0', // transferTokens(address,uint256,uint16,bytes32,uint256,uint32)
  completeTransfer: '0xc6878519', // completeTransfer(bytes)
  wrappedAsset: '0x1ff1e286', // wrappedAsset(uint16,bytes32)
  wormhole: '0x84acd1bb', // wormhole()
  messageFee: '0x1a90a219', // messageFee()
  bridgeChainId: '0x9a8a0592', // chainId()
});

// keccak256("LogMessagePublished(address,uint64,uint32,bytes,uint8)")
export const LOG_MESSAGE_PUBLISHED_TOPIC =
  '0x6eb224fb001ed210e379b335e35efe88672a8ce935d981a6896b27ffdf52a3b2';

export const WORMHOLESCAN_API = 'https://api.wormholescan.io';
export const WORMHOLESCAN_UI = 'https://wormholescan.io';

export function otherChainKey(key) {
  if (key === 'arbitrum') return 'base';
  if (key === 'base') return 'arbitrum';
  throw new Error('Unsupported chain: ' + String(key));
}

export function getChain(key) {
  if (key !== 'arbitrum' && key !== 'base') {
    throw new Error('Unsupported chain: ' + String(key));
  }
  return CHAINS[key];
}
