import React from 'react';
import {
  ETHEREUM_NTT_MANAGER,
  ETHEREUM_WXM,
  PORTAL_ETH_TO_SOL_URL,
  PORTAL_SOL_TO_ETH_URL,
  SOLANA_NTT_MANAGER,
  SOLANA_WXM,
} from '../wtt/constants';
import { ExternalButton, SwapWarning } from './HandoffCards';
import { ChainIcon, ContractBadge } from './ui';

// Ethereum <-> Solana (Wormhole NTT) handoff to Wormhole's official Portal Bridge.
// WXM NTT is natively registered on portalbridge.com; deep links pre-select WXM on both chains.
function SolanaBridge() {
  return (
    <div className="wxb-stack">
      <div className="wxb-card">
        <div className="wxb-card-head">
          <h2>Ethereum ↔ Solana</h2>
          <p>
            Use Wormhole’s official Portal Bridge. Transfers run through WeatherXM’s native NTT
            contracts (Portal applies a 0.1% bridge fee).
          </p>
        </div>

        <div className="wxb-choices">
          <div className="wxb-choice">
            <div className="wxb-choice-route">
              <ChainIcon chain="ethereum" size={32} />
              <span aria-hidden="true">→</span>
              <ChainIcon chain="solana" size={32} />
            </div>
            <h3>Ethereum to Solana</h3>
            <p>
              <b>About 19 minutes</b>
              <br />
              Opens Portal Bridge with Ethereum WXM → Solana WXM pre-selected.
            </p>
            <ExternalButton href={PORTAL_ETH_TO_SOL_URL}>Bridge to Solana</ExternalButton>
          </div>
          <div className="wxb-choice">
            <div className="wxb-choice-route">
              <ChainIcon chain="solana" size={32} />
              <span aria-hidden="true">→</span>
              <ChainIcon chain="ethereum" size={32} />
            </div>
            <h3>Solana to Ethereum</h3>
            <p>
              <b>About 18 seconds</b>
              <br />
              Opens Portal Bridge with Solana WXM → Ethereum WXM pre-selected.
            </p>
            <ExternalButton href={PORTAL_SOL_TO_ETH_URL} variant="secondary">
              Bridge to Ethereum
            </ExternalButton>
          </div>
        </div>

        <div className="wxb-verify">
          <h3>Check the tokens before you approve</h3>
          <p>
            Portal Bridge opens on portalbridge.com with WXM pre-selected on both chains. Verify the
            token and NTT manager addresses match WeatherXM’s official contracts.
          </p>
          <div className="wxb-badges">
            <ContractBadge label="Ethereum WXM" address={ETHEREUM_WXM} explorer="https://etherscan.io" />
            <ContractBadge label="Solana WXM" address={SOLANA_WXM} explorer="https://solscan.io" />
            <ContractBadge
              label="ETH NTT Manager"
              address={ETHEREUM_NTT_MANAGER}
              explorer="https://etherscan.io"
              pathPrefix="/address/"
            />
            <ContractBadge
              label="SOL NTT Manager"
              address={SOLANA_NTT_MANAGER}
              explorer="https://solscan.io"
              pathPrefix="/account/"
            />
          </div>
        </div>

        <SwapWarning />
      </div>
    </div>
  );
}

export default SolanaBridge;
