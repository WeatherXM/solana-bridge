import React, { useState } from 'react';
import {
  ETHEREUM_NTT_MANAGER,
  ETHEREUM_WXM,
  PORTAL_BRIDGE_URL,
  PORTAL_ETH_TO_SOL_URL,
  PORTAL_SOL_TO_ETH_URL,
  SOLANA_NTT_MANAGER,
  SOLANA_WXM,
  WORMHOLESCAN_UI,
} from '../wtt/constants';
import { isTxHash } from '../wtt/encoding';
import { ExternalButton, SwapWarning } from './HandoffCards';
import { ChainIcon, ContractBadge } from './ui';

const SOLANA_SIGNATURE_RE = /^[1-9A-HJ-NP-Za-km-z]{64,100}$/;

export function isSolanaOrEvmTxHash(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return isTxHash(trimmed) || SOLANA_SIGNATURE_RE.test(trimmed);
}

export function wormholescanTxUrl(txHash) {
  const trimmed = typeof txHash === 'string' ? txHash.trim() : '';
  if (!isSolanaOrEvmTxHash(trimmed)) return null;
  return WORMHOLESCAN_UI + '/#/tx/' + encodeURIComponent(trimmed);
}

// Ethereum <-> Solana (Wormhole NTT) handoff to Wormhole's official Portal Bridge.
// WXM NTT is natively registered on portalbridge.com; deep links pre-select WXM on both chains.
function SolanaBridge() {
  const [txInput, setTxInput] = useState('');
  const [txError, setTxError] = useState('');

  function handleCheckTx(e) {
    e.preventDefault();
    const url = wormholescanTxUrl(txInput);
    if (!url) {
      setTxError('Paste a full Ethereum (0x…) or Solana transaction hash.');
      return;
    }
    setTxError('');
    window.open(url, '_blank', 'noopener,noreferrer');
  }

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

        <details className="wxb-details">
          <summary>Need to resume an unfinished transfer?</summary>
          <p className="wxb-note">
            Started a manual Ethereum ↔ Solana WXM transfer before this update or closed your tab
            before redeeming? Portal Bridge uses the exact same WeatherXM NTT contracts and can
            complete your redemption from the source transaction hash.
          </p>
          <ol className="wxb-steps">
            <li>
              <span className="wxb-step-num">1</span>
              <div className="wxb-step-body">
                <h3>Open Portal Bridge &amp; connect your wallet</h3>
                <p>Connect the wallet you used to start the transfer so the History button unlocks.</p>
              </div>
              <ExternalButton href={PORTAL_BRIDGE_URL} variant="secondary">
                Open Portal Bridge
              </ExternalButton>
            </li>
            <li>
              <span className="wxb-step-num">2</span>
              <div className="wxb-step-body">
                <h3>Open History → Resume Transaction</h3>
                <p>
                  Click the <b>History</b> icon at the top-right of the Swap card, then click{' '}
                  <b>Resume Transaction</b>.
                </p>
              </div>
            </li>
            <li>
              <span className="wxb-step-num">3</span>
              <div className="wxb-step-body">
                <h3>Paste your source transaction hash &amp; redeem</h3>
                <p>
                  Select <b>Ethereum</b> or <b>Solana</b> as the source network, paste your source
                  tx hash, and sign the claim on the destination chain.
                </p>
              </div>
            </li>
          </ol>

          <form className="wxb-resume-form" onSubmit={handleCheckTx} noValidate>
            <label htmlFor="wxb-solana-tx" className="wxb-sr">
              Source transaction hash (Ethereum or Solana)
            </label>
            <input
              id="wxb-solana-tx"
              type="text"
              value={txInput}
              onChange={(e) => {
                setTxInput(e.target.value);
                if (txError) setTxError('');
              }}
              placeholder="Paste Ethereum (0x…) or Solana tx hash to check status"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="wxb-button wxb-button-secondary">
              Check on Wormholescan ↗
            </button>
          </form>
          {txError && (
            <p className="wxb-error" role="alert">
              {txError}
            </p>
          )}
        </details>
      </div>
    </div>
  );
}

export default SolanaBridge;
