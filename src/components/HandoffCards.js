import React from 'react';
import { ARBITRUM_NATIVE_BRIDGE_URL, CHAINS, ETHEREUM_WXM } from '../wtt/constants';
import { ChainIcon, ContractBadge } from './ui';

const ARBITRUM_WITHDRAW_URL =
  'https://bridge.arbitrum.io/?destinationChain=ethereum&sourceChain=arbitrum-one&token=' + ETHEREUM_WXM;

export function ExternalButton({ href, children, variant = 'primary' }) {
  return (
    <a className={'wxb-button wxb-button-' + variant} href={href} target="_blank" rel="noopener noreferrer">
      {children} <span aria-hidden="true">↗</span>
    </a>
  );
}

/** Ethereum -1-> Arbitrum -2-> Base, as a picture. The steps below say the same in words. */
function RouteMap() {
  return (
    <div className="wxb-map" aria-hidden="true">
      <div className="wxb-map-stop">
        <ChainIcon chain="ethereum" size={44} />
        <span>Ethereum</span>
      </div>
      <div className="wxb-map-leg">
        <span>Step 1</span>
      </div>
      <div className="wxb-map-stop">
        <ChainIcon chain="arbitrum" size={44} />
        <span>Arbitrum</span>
      </div>
      <div className="wxb-map-leg">
        <span>Step 2</span>
      </div>
      <div className="wxb-map-stop">
        <ChainIcon chain="base" size={44} />
        <span>Base</span>
      </div>
    </div>
  );
}

export function SwapWarning() {
  return (
    <div className="wxb-callout wxb-callout-danger" role="note">
      <strong>Bridge your WXM. Don’t swap it.</strong>
      <p>
        Avoid “cross-chain swaps” in wallets and DEX apps — cross-chain swap quotes can suffer severe slippage.
        Bridging moves your WXM 1:1.
      </p>
    </div>
  );
}

function BaseWarning() {
  return (
    <div className="wxb-callout wxb-callout-danger" role="note">
      <strong>Two ways to lose WXM</strong>
      <ul>
        <li>
          <b>Swapping instead of bridging.</b> Cross-chain swaps in wallets and DEX apps can suffer severe slippage — always bridge 1:1.
        </li>
        <li>
          <b>Sending Ethereum WXM straight to Base with Wormhole.</b> You would get a different, unsupported
          token. The only Base WXM is <code>{CHAINS.base.wxm}</code>
        </li>
      </ul>
    </div>
  );
}

export function ArbitrumNativeCard({ onNavigate }) {
  return (
    <div className="wxb-stack">
      <div className="wxb-card">
        <div className="wxb-card-head">
          <h2>Ethereum ↔ Arbitrum</h2>
          <p>Use Arbitrum’s official bridge. You get the same amount of WXM, 1:1.</p>
        </div>

        <div className="wxb-choices">
          <div className="wxb-choice">
            <div className="wxb-choice-route">
              <ChainIcon chain="ethereum" size={32} />
              <span aria-hidden="true">→</span>
              <ChainIcon chain="arbitrum" size={32} />
            </div>
            <h3>Ethereum to Arbitrum</h3>
            <p>
              <b>About 15 minutes</b>
              <br />
              Send once. Your WXM arrives on Arbitrum.
            </p>
            <ExternalButton href={ARBITRUM_NATIVE_BRIDGE_URL}>Bridge to Arbitrum</ExternalButton>
          </div>
          <div className="wxb-choice">
            <div className="wxb-choice-route">
              <ChainIcon chain="arbitrum" size={32} />
              <span aria-hidden="true">→</span>
              <ChainIcon chain="ethereum" size={32} />
            </div>
            <h3>Arbitrum to Ethereum</h3>
            <p>
              <b>About 7 days</b>
              <br />
              Send, wait out Arbitrum’s security period, then claim.
            </p>
            <ExternalButton href={ARBITRUM_WITHDRAW_URL} variant="secondary">
              Withdraw to Ethereum
            </ExternalButton>
          </div>
        </div>

        <div className="wxb-verify">
          <h3>Check the token before you approve</h3>
          <p>The bridge opens on bridge.arbitrum.io with WXM selected. The address there should match Ethereum WXM.</p>
          <div className="wxb-badges">
            <ContractBadge label="Ethereum WXM" address={ETHEREUM_WXM} explorer="https://etherscan.io" />
            <ContractBadge label="Arbitrum WXM" address={CHAINS.arbitrum.wxm} explorer={CHAINS.arbitrum.explorer} />
          </div>
        </div>

        <SwapWarning />
      </div>

      <p className="wxb-note wxb-note-center">
        Going on to Base?{' '}
        <button type="button" className="wxb-link" onClick={() => onNavigate('ethereum-base')}>
          See the 2 steps
        </button>
      </p>
    </div>
  );
}

export function EthereumBaseCard({ onNavigate }) {
  return (
    <div className="wxb-card">
      <div className="wxb-card-head">
        <h2>Ethereum to Base, in 2 steps</h2>
        <p>There is no direct WXM bridge. Go through Arbitrum and keep the same amount, 1:1.</p>
      </div>

      <RouteMap />

      <ol className="wxb-steps">
        <li>
          <span className="wxb-step-num">1</span>
          <div className="wxb-step-body">
            <h3>Ethereum to Arbitrum</h3>
            <p>On Arbitrum’s official bridge. About 15 minutes.</p>
          </div>
          <ExternalButton href={ARBITRUM_NATIVE_BRIDGE_URL}>Start step 1</ExternalButton>
        </li>
        <li>
          <span className="wxb-step-num">2</span>
          <div className="wxb-step-body">
            <h3>Arbitrum to Base</h3>
            <p>Right here. About 15–20 minutes, then claim on Base.</p>
          </div>
          <button
            type="button"
            className="wxb-button wxb-button-secondary"
            onClick={() => onNavigate('arbitrum-base', { sourceKey: 'arbitrum' })}
          >
            Go to step 2
          </button>
        </li>
      </ol>
      <p className="wxb-note">You need a little ETH for gas on Ethereum, Arbitrum and Base.</p>

      <BaseWarning />

      <div className="wxb-badges">
        <ContractBadge label="Ethereum WXM" address={ETHEREUM_WXM} explorer="https://etherscan.io" />
        <ContractBadge label="Arbitrum WXM" address={CHAINS.arbitrum.wxm} explorer={CHAINS.arbitrum.explorer} />
        <ContractBadge label="Base WXM" address={CHAINS.base.wxm} explorer={CHAINS.base.explorer} />
      </div>

      <details className="wxb-details">
        <summary>Going from Base to Ethereum?</summary>
        <ol className="wxb-steps">
          <li>
            <span className="wxb-step-num">1</span>
            <div className="wxb-step-body">
              <h3>Base to Arbitrum</h3>
              <p>Right here. About 15–20 minutes, then claim on Arbitrum.</p>
            </div>
            <button
              type="button"
              className="wxb-button wxb-button-secondary"
              onClick={() => onNavigate('arbitrum-base', { sourceKey: 'base' })}
            >
              Go to step 1
            </button>
          </li>
          <li>
            <span className="wxb-step-num">2</span>
            <div className="wxb-step-body">
              <h3>Arbitrum to Ethereum</h3>
              <p>On Arbitrum’s official bridge. About 7 days, then claim on Ethereum.</p>
            </div>
            <ExternalButton href={ARBITRUM_WITHDRAW_URL} variant="secondary">
              Open step 2
            </ExternalButton>
          </li>
        </ol>
      </details>
    </div>
  );
}
