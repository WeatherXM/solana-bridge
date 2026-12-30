import React from 'react';
import WormholeConnect from '@wormhole-foundation/wormhole-connect';

const appOrigin =
  typeof window !== 'undefined' && window.location && window.location.origin
    ? window.location.origin
    : 'https://bridge.weatherxm.network';

const wxmIconUrl = appOrigin + '/logo192.png';

const config = {
  networks: ['ethereum', 'solana'],
  walletConnectProjectId: '7f190010b21bea4204fc338d8946d9d9',
  routes: ['nttManual'],
  rpcs: {
    solana: appOrigin + '/rpc/solana',
    ethereum: appOrigin + '/rpc/ethereum',
  },
  tokens: ['WXMeth', 'WXMsolana'],
  tokensConfig: {
    WXMeth: {
      key: 'WXMeth',
      symbol: 'WXM',
      nativeChain: 'ethereum',
      tokenId: {
        chain: 'ethereum',
        address: '0xde654f497A563dd7A121c176a125dD2F11F13a83',
      },
      icon: wxmIconUrl,
      coinGeckoId: 'weatherxm-network',
      color: '#FFFFFF',
      decimals: {
        default: 18,
      },
      foreignAssets: {
        solana: {
          address: 'wxmJYe17a2oGJZJ1wDe6ZyRKUKmrLj2pJsavEdTVhPP',
          decimals: 9,
        },
      },
    },
    WXMsolana: {
      key: 'WXMsolana',
      symbol: 'WXM',
      nativeChain: 'solana',
      tokenId: {
        chain: 'solana',
        address: 'wxmJYe17a2oGJZJ1wDe6ZyRKUKmrLj2pJsavEdTVhPP',
      },
      icon: wxmIconUrl,
      coinGeckoId: 'weatherxm-network',
      color: '#FFFFFF',
      decimals: {
        default: 9,
      },
    },
  },
  nttGroups: {
    SOLANA_WXM: {
      nttManagers: [
        {
          chainName: 'ethereum',
          address: '0xD24AFd8ECa7b51BCf3C0e6B3ca94c301b121CccE',
          tokenKey: 'WXMeth',
          transceivers: [
            {
              address: '0x8b209672c2120F84Ceb70b22416645F8912AD0f0',
              type: 'wormhole',
            },
          ],
        },
        {
          chainName: 'solana',
          address: 'NttWixqwUHAnpXym3UYUySQZtb4C57EZxpH721JfLyF',
          tokenKey: 'WXMsolana',
          transceivers: [
            {
              address: 'NttWixqwUHAnpXym3UYUySQZtb4C57EZxpH721JfLyF',
              type: 'wormhole',
            },
          ],
        },
      ],
    },
  },
};

const theme = {
  background: {
    default: '#000000',
  },
};

// Ethereum <-> Solana (Wormhole NTT). This is the original solana-bridge app,
// moved here unchanged so it can live behind a tab of the All-Chains bridge.
function SolanaBridge() {
  return <WormholeConnect config={config} theme={theme} />;
}

export default SolanaBridge;
