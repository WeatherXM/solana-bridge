import React from 'react';
import { ARBITRUM_NATIVE_BRIDGE_URL, CHAINS, ETHEREUM_WXM } from '../wtt/constants';
import { ContractBadge } from './ui';

const ARBITRUM_WITHDRAW_URL =
  'https://bridge.arbitrum.io/?destinationChain=ethereum&sourceChain=arbitrum-one&token=' + ETHEREUM_WXM;

function ExternalButton({ href, children, variant = 'primary' }) {
  return (
    <a className={'wxb-button wxb-button-' + variant} href={href} target="_blank" rel="noopener noreferrer">
      {children} <span aria-hidden="true">↗</span>
    </a>
  );
}

function SwapWarning() {
  return (
    <div className="wxb-callout wxb-callout-danger" role="note">
      <strong>Avoid these two shortcuts</strong>
      <ul>
        <li>
          <b>Wallet “cross-chain swap” / DEX aggregators.</b> WXM liquidity on these routes is thin, and
          swaps have been quoted at up to 99% slippage. Bridging is 1:1; swapping is not.
        </li>
        <li>
          <b>Wrapping Ethereum WXM straight to Base with Wormhole.</b> That mints a different, unsupported
          token. The only Base WXM is{' '}
          <code>{CHAINS.base.wxm}</code>, which is backed by Arbitrum WXM.
        </li>
      </ul>
    </div>
  );
}

export function ArbitrumNativeCard({ onNavigate }) {
  return (
    <div className="wxb-card">
      <div className="wxb-card-head">
        <h2>Ethereum ↔ Arbitrum</h2>
        <p>Arbitrum’s official native bridge. 1:1, no slippage, no third-party liquidity.</p>
      </div>

      <div className="wxb-badges">
        <ContractBadge label="Ethereum WXM" address={ETHEREUM_WXM} explorer="https://etherscan.io" />
        <ContractBadge label="Arbitrum WXM" address={CHAINS.arbitrum.wxm} explorer={CHAINS.arbitrum.explorer} />
      </div>

      <dl className="wxb-facts">
        <div>
          <dt>Rate</dt>
          <dd>1 WXM → 1 WXM (0% slippage)</dd>
        </div>
        <div>
          <dt>Ethereum → Arbitrum</dt>
          <dd>about 15 minutes</dd>
        </div>
        <div>
          <dt>Arbitrum → Ethereum</dt>
          <dd>about 7 days (rollup challenge period), then a claim on Ethereum</dd>
        </div>
      </dl>

      <p className="wxb-note">
        This route runs on bridge.arbitrum.io. The link below opens it with WXM already selected. Check that
        the token address shown there matches the Ethereum WXM address above before you approve anything.
      </p>

      <div className="wxb-actions">
        <ExternalButton href={ARBITRUM_NATIVE_BRIDGE_URL}>Bridge Ethereum → Arbitrum</ExternalButton>
        <ExternalButton href={ARBITRUM_WITHDRAW_URL} variant="secondary">
          Withdraw Arbitrum → Ethereum
        </ExternalButton>
      </div>

      <p className="wxb-note">
        Going on to Base?{' '}
        <button type="button" className="wxb-link" onClick={() => onNavigate('ethereum-base')}>
          See the 2-step Ethereum ↔ Base path
        </button>
        .
      </p>
    </div>
  );
}

export function EthereumBaseCard({ onNavigate }) {
  return (
    <div className="wxb-card">
      <div className="wxb-card-head">
        <h2>Ethereum ↔ Base</h2>
        <p>There is no direct WXM bridge between Ethereum and Base. It always goes through Arbitrum, in two steps.</p>
      </div>

      <ol className="wxb-steps">
        <li>
          <div className="wxb-step-num">1</div>
          <div className="wxb-step-body">
            <h3>Ethereum → Arbitrum</h3>
            <p>Arbitrum Native Bridge · 1:1 · about 15 minutes</p>
            <ExternalButton href={ARBITRUM_NATIVE_BRIDGE_URL}>Open Arbitrum Bridge with WXM</ExternalButton>
          </div>
        </li>
        <li>
          <div className="wxb-step-num">2</div>
          <div className="wxb-step-body">
            <h3>Arbitrum → Base</h3>
            <p>Wormhole Token Bridge, right here · 1:1 · about 15–20 minutes, then one claim on Base</p>
            <button type="button" className="wxb-button wxb-button-primary" onClick={() => onNavigate('arbitrum-base', { sourceKey: 'arbitrum' })}>
              Continue to Arbitrum → Base
            </button>
          </div>
        </li>
      </ol>

      <p className="wxb-note">
        <b>Base → Ethereum</b> is the same path in reverse: bridge Base → Arbitrum here, then withdraw
        Arbitrum → Ethereum on the Arbitrum Native Bridge (about 7 days). You need a little ETH for gas on
        every chain you touch.
      </p>

      <SwapWarning />

      <div className="wxb-badges">
        <ContractBadge label="Ethereum WXM" address={ETHEREUM_WXM} explorer="https://etherscan.io" />
        <ContractBadge label="Arbitrum WXM" address={CHAINS.arbitrum.wxm} explorer={CHAINS.arbitrum.explorer} />
        <ContractBadge label="Base WXM" address={CHAINS.base.wxm} explorer={CHAINS.base.explorer} />
      </div>
    </div>
  );
}
