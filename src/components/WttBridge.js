import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CHAINS, CHAIN_KEYS, WTT_DECIMALS, WXM_DECIMALS, getChain, otherChainKey } from '../wtt/constants';
import { floorToWttPrecision, formatAmount, isTxHash, parseAmount } from '../wtt/encoding';
import {
  buildApproveTx,
  buildTransferTx,
  chainKeyFromChainId,
  extractSequenceFromReceipt,
} from '../wtt/guards';
import { loadHistory, removeEntry, upsertEntry } from '../wtt/history';
import {
  checkEoaOnBothChains,
  errorMessage,
  getAllowance,
  getEthBalance,
  getMessageFee,
  getReceipt,
  getWxmBalance,
  verifyRouteInvariants,
  waitForReceipt,
} from '../wtt/rpc';
import { getProvider, readWalletChainId, sendGuardedTransaction, switchChain, useWallet } from '../wtt/wallet';
import { extractResumeTxFromUrl } from '../routes';
import TransferItem from './TransferItem';
import { ChainIcon, ContractBadge, shortAddress } from './ui';

const BUSY_LABELS = {
  preparing: 'Checking contracts…',
  switching: 'Switch network in your wallet…',
  approving: 'Approve the exact amount in your wallet…',
  'approve-confirming': 'Waiting for approval to confirm…',
  sending: 'Confirm the bridge transfer in your wallet…',
  'send-confirming': 'Waiting for the transfer to confirm…',
};

function randomNonce() {
  const buf = new Uint32Array(1);
  window.crypto.getRandomValues(buf);
  return buf[0];
}

function ChainPanel({ role, chainKey, balances, connected }) {
  const chain = getChain(chainKey);
  const b = balances[chainKey];
  const show = (value, decimals, digits) =>
    value === null || value === undefined ? '…' : formatAmount(value, decimals, digits);
  return (
    <div className={'wxb-chain wxb-chain-' + chainKey}>
      <div className="wxb-chain-title">
        <ChainIcon chain={chainKey} size={36} />
        <div>
          <div className="wxb-chain-role">{role}</div>
          <div className="wxb-chain-name">{chain.name}</div>
        </div>
      </div>
      {connected && (
        <dl className="wxb-balances">
          <div>
            <dt>Balance</dt>
            <dd>{show(b.wxm, WXM_DECIMALS, 4)} WXM</dd>
          </div>
          <div>
            <dt>For gas</dt>
            <dd>{show(b.eth, 18, 5)} ETH</dd>
          </div>
        </dl>
      )}
      <ContractBadge label={chain.name + ' WXM'} address={chain.wxm} explorer={chain.explorer} />
    </div>
  );
}

const EMPTY_BALANCES = { arbitrum: { wxm: null, eth: null }, base: { wxm: null, eth: null } };

export default function WttBridge({ onNavigate, directionRequest }) {
  const wallet = useWallet();
  const { account, chainId } = wallet;
  const [sourceKey, setSourceKey] = useState('arbitrum');
  const destinationKey = otherChainKey(sourceKey);
  const source = getChain(sourceKey);
  const destination = getChain(destinationKey);

  const [amountInput, setAmountInput] = useState('');
  const [balances, setBalances] = useState(EMPTY_BALANCES);
  const [fee, setFee] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(loadHistory);
  const [resumeInput, setResumeInput] = useState('');
  const [resumeError, setResumeError] = useState('');
  const [resumeBusy, setResumeBusy] = useState(false);
  const [showHowModal, setShowHowModal] = useState(false);
  const [walletCheck, setWalletCheck] = useState({ status: 'idle', reason: '' });
  const invariantsOk = useRef(false);
  const submitLock = useRef(false);
  const resumeLock = useRef(false);
  const urlResumedRef = useRef(false);
  const resumeDetailsRef = useRef(null);
  const resumeInputRef = useRef(null);

  // ---- live balances on both chains -------------------------------------
  const refreshBalances = useCallback(async () => {
    if (!account) {
      setBalances(EMPTY_BALANCES);
      return;
    }
    const results = await Promise.allSettled(
      CHAIN_KEYS.flatMap((key) => [getWxmBalance(key, account), getEthBalance(key, account)])
    );
    const value = (i) => (results[i].status === 'fulfilled' ? results[i].value : null);
    setBalances({
      arbitrum: { wxm: value(0), eth: value(1) },
      base: { wxm: value(2), eth: value(3) },
    });
  }, [account]);

  useEffect(() => {
    refreshBalances();
    if (!account) return undefined;
    const id = setInterval(refreshBalances, 30000);
    return () => clearInterval(id);
  }, [account, refreshBalances]);

  // ---- reset direction when navigated from Ethereum -> Base Step 2 ------
  useEffect(() => {
    if (!directionRequest || !directionRequest.sourceKey || submitLock.current) return;
    setSourceKey(directionRequest.sourceKey);
    setAmountInput('');
    setError('');
  }, [directionRequest]);

  // ---- verify connected wallet is an EOA on both chains (v1 Safe guard) --
  useEffect(() => {
    if (!account) {
      setWalletCheck({ status: 'idle', reason: '' });
      return undefined;
    }
    let cancelled = false;
    setWalletCheck({ status: 'checking', reason: '' });
    checkEoaOnBothChains(account)
      .then((res) => {
        if (cancelled) return;
        setWalletCheck(res.ok ? { status: 'eoa', reason: '' } : { status: 'blocked', reason: res.reason });
      })
      .catch(() => {
        if (cancelled) return;
        setWalletCheck({
          status: 'error',
          reason: 'Could not verify wallet type on Arbitrum and Base. Try again in a moment.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [account]);

  // ---- live Wormhole message fee for the source chain --------------------
  useEffect(() => {
    let cancelled = false;
    setFee(null);
    getMessageFee(sourceKey)
      .then((value) => {
        if (!cancelled) setFee(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sourceKey]);

  // ---- amount validation -------------------------------------------------
  const sourceWxm = balances[sourceKey].wxm;
  const parsed = useMemo(() => {
    if (amountInput.trim() === '') return { amount: null, problem: '' };
    try {
      const amount = parseAmount(amountInput, WXM_DECIMALS, WTT_DECIMALS);
      if (amount <= BigInt(0)) return { amount: null, problem: 'Amount must be greater than zero' };
      if (sourceWxm !== null && amount > sourceWxm) {
        return { amount: null, problem: 'Amount exceeds your ' + source.name + ' WXM balance' };
      }
      return { amount, problem: '' };
    } catch (err) {
      return { amount: null, problem: err.message };
    }
  }, [amountInput, sourceWxm, source.name]);

  const onMax = () => {
    if (sourceWxm === null) return;
    setAmountInput(formatAmount(floorToWttPrecision(sourceWxm, WXM_DECIMALS, WTT_DECIMALS), WXM_DECIMALS, WTT_DECIMALS));
  };

  const onFlip = () => {
    if (busy) return;
    setSourceKey(destinationKey);
    setAmountInput('');
    setError('');
  };

  const updateEntry = useCallback((entry) => setHistory((h) => upsertEntry(h, entry)), []);
  const dropEntry = useCallback((txHash) => setHistory((h) => removeEntry(h, txHash)), []);

  // ---- approve (exact) + transferTokens ----------------------------------
  const onBridge = async () => {
    if (submitLock.current) return;
    const provider = getProvider();
    if (!provider || !account || !parsed.amount) return;
    submitLock.current = true;
    const amount = parsed.amount;
    setError('');
    try {
      setBusy('preparing');
      const eoaCheck = await checkEoaOnBothChains(account);
      if (!eoaCheck.ok) {
        setWalletCheck({ status: 'blocked', reason: eoaCheck.reason });
        throw new Error(eoaCheck.reason);
      }
      setWalletCheck({ status: 'eoa', reason: '' });
      if (!invariantsOk.current) {
        await verifyRouteInvariants();
        invariantsOk.current = true;
      }
      const [messageFee, allowance, wxmBalance, ethBalance, liveChainId] = await Promise.all([
        getMessageFee(sourceKey),
        getAllowance(sourceKey, account),
        getWxmBalance(sourceKey, account),
        getEthBalance(sourceKey, account),
        readWalletChainId(provider),
      ]);
      setFee(messageFee);
      if (amount > wxmBalance) throw new Error('Amount exceeds your ' + source.name + ' WXM balance');
      if (ethBalance <= messageFee) throw new Error('Not enough ETH on ' + source.name + ' for gas');

      if (chainKeyFromChainId(liveChainId) !== sourceKey) {
        setBusy('switching');
        await switchChain(provider, sourceKey);
      }

      if (allowance < amount) {
        setBusy('approving');
        const approveHash = await sendGuardedTransaction(
          provider,
          sourceKey,
          buildApproveTx({ sourceKey, account, amount })
        );
        setBusy('approve-confirming');
        await waitForReceipt(sourceKey, approveHash);
      }

      setBusy('sending');
      const txHash = await sendGuardedTransaction(
        provider,
        sourceKey,
        buildTransferTx({ sourceKey, account, recipient: account, amount, messageFee, nonce: randomNonce() })
      );
      // Persist immediately: from here on the transfer must be recoverable.
      updateEntry({
        txHash,
        sourceKey,
        status: 'pending',
        createdAt: Date.now(),
        amount: formatAmount(amount, WXM_DECIMALS, WTT_DECIMALS),
        recipient: account,
      });
      setAmountInput('');

      setBusy('send-confirming');
      const receipt = await waitForReceipt(sourceKey, txHash);
      updateEntry({ txHash, sourceKey, sequence: extractSequenceFromReceipt(receipt, sourceKey).sequence });
      refreshBalances();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      submitLock.current = false;
      setBusy(null);
    }
  };

  // ---- resume / claim by source tx hash ----------------------------------
  const lookupAndResume = useCallback(async (rawHash) => {
    if (resumeLock.current) return false;
    const txHash = String(rawHash || '').trim().toLowerCase();
    setResumeError('');
    if (!isTxHash(txHash)) {
      setResumeError('Paste the full source transaction hash (0x followed by 64 hex characters).');
      return false;
    }
    resumeLock.current = true;
    setResumeBusy(true);
    try {
      const receipts = await Promise.all(CHAIN_KEYS.map((key) => getReceipt(key, txHash).catch(() => null)));
      const index = receipts.findIndex(Boolean);
      if (index === -1) {
        throw new Error('Transaction not found on Arbitrum or Base. Check the hash, or try again in a minute.');
      }
      const foundKey = CHAIN_KEYS[index];
      const { sequence } = extractSequenceFromReceipt(receipts[index], foundKey);
      setHistory((h) =>
        upsertEntry(
          h,
          { txHash, sourceKey: foundKey, sequence, status: 'pending', resumedAt: Date.now() },
          { reset: true }
        )
      );
      setResumeInput('');
      return true;
    } catch (err) {
      setResumeError(errorMessage(err));
      return false;
    } finally {
      resumeLock.current = false;
      setResumeBusy(false);
    }
  }, []);

  const onResume = async (event) => {
    event.preventDefault();
    await lookupAndResume(resumeInput);
  };

  // Auto-resume read-only lookup when opened via a shareable #arbitrum-base?tx=0x... link.
  useEffect(() => {
    if (urlResumedRef.current || typeof window === 'undefined' || !window.location) return;
    const urlTx = extractResumeTxFromUrl(window.location);
    if (!urlTx) return;
    urlResumedRef.current = true;
    lookupAndResume(urlTx).then((ok) => {
      if (ok && transfersRef.current) transfersRef.current.scrollIntoView({ block: 'start' });
      if (!ok && resumeDetailsRef.current) resumeDetailsRef.current.open = true;
    });
  }, [lookupAndResume]);

  // Close 'Why 2 steps?' modal on Escape.
  useEffect(() => {
    if (!showHowModal || typeof window === 'undefined') return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setShowHowModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showHowModal]);

  // ---- primary button ----------------------------------------------------
  const walletChainKey = chainKeyFromChainId(chainId);
  let action;
  if (!wallet.hasProvider) {
    action = { label: 'No wallet found in this browser', disabled: true };
  } else if (!account) {
    action = {
      label: wallet.connecting ? 'Connecting…' : 'Connect wallet',
      disabled: wallet.connecting,
      onClick: () => wallet.connect().catch((err) => setError(errorMessage(err))),
    };
  } else if (walletCheck.status === 'blocked') {
    action = { label: 'Smart-contract wallets not supported in v1', disabled: true };
  } else if (busy) {
    action = { label: BUSY_LABELS[busy], disabled: true };
  } else if (!parsed.amount) {
    action = { label: parsed.problem || 'Enter an amount', disabled: true };
  } else {
    action = {
      label:
        (walletChainKey === sourceKey ? '' : 'Switch to ' + source.name + ' & ') +
        'Bridge ' + formatAmount(parsed.amount, WXM_DECIMALS, WTT_DECIMALS) + ' WXM to ' + destination.name,
      disabled: false,
      onClick: onBridge,
    };
  }

  const destinationEth = balances[destinationKey].eth;
  const needsDestinationGas = account && destinationEth !== null && destinationEth === BigInt(0);
  const pending = history.filter((e) => e.status !== 'claimed').length;
  const transfersRef = useRef(null);
  const showTransfers = () => {
    if (transfersRef.current) transfersRef.current.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="wxb-stack">
      {pending > 0 && (
        <button type="button" className="wxb-pending" onClick={showTransfers}>
          <span className="wxb-dot wxb-dot-live" />
          <span>
            {pending === 1 ? '1 transfer' : pending + ' transfers'} in progress
          </span>
          <span className="wxb-pending-go">View ↓</span>
        </button>
      )}

      <div className="wxb-card">
        <div className="wxb-card-head wxb-card-head-row">
          <div>
            <h2>
              {source.name} to {destination.name}
            </h2>
            <p>Send WXM on {source.name}, get the same amount on {destination.name}.</p>
          </div>
          {account && (
            <div className="wxb-wallet" title={account}>
              <span className="wxb-dot" /> {shortAddress(account)}
              {walletChainKey ? ' · ' + CHAINS[walletChainKey].name : chainId ? ' · other network' : ''}
            </div>
          )}
        </div>

        <div className="wxb-direction">
          <ChainPanel role="From" chainKey={sourceKey} balances={balances} connected={Boolean(account)} />
          <button
            type="button"
            className="wxb-flip"
            onClick={onFlip}
            disabled={Boolean(busy)}
            aria-label={'Switch direction to ' + destination.name + ' to ' + source.name}
            title="Switch direction"
          >
            ⇄
          </button>
          <ChainPanel role="To" chainKey={destinationKey} balances={balances} connected={Boolean(account)} />
        </div>

        <div className="wxb-amount">
          <label htmlFor="wxb-amount">You send</label>
          <div className="wxb-input">
            <input
              id="wxb-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={amountInput}
              disabled={Boolean(busy)}
              onChange={(e) => setAmountInput(e.target.value.replace(',', '.'))}
              aria-invalid={Boolean(parsed.problem)}
            />
            {sourceWxm !== null && (
              <button type="button" className="wxb-max" onClick={onMax} disabled={Boolean(busy)}>
                Max
              </button>
            )}
            <span className="wxb-input-unit">WXM</span>
          </div>
          <div className="wxb-receive">
            <span>You get on {destination.name}</span>
            <strong>
              {parsed.amount ? formatAmount(parsed.amount, WXM_DECIMALS, WTT_DECIMALS) : '0'} WXM
              <span className="wxb-rate">1:1</span>
            </strong>
          </div>
        </div>

        <ol className="wxb-howto" aria-label="How it works">
          <li>
            <span className="wxb-step-num">1</span>
            <div>
              <strong>Send on {source.name}</strong>
              <span>Confirm in your wallet. We only ask for the exact amount.</span>
            </div>
          </li>
          <li>
            <span className="wxb-step-num">2</span>
            <div>
              <strong>Claim on {destination.name}</strong>
              <span>
                Come back in about 15–20 minutes and claim your WXM.{' '}
                <button type="button" className="wxb-link" onClick={() => setShowHowModal(true)}>
                  Why 2 steps? What if I lose this page?
                </button>
              </span>
            </div>
          </li>
        </ol>

        {walletCheck.status === 'blocked' && (
          <p className="wxb-callout wxb-callout-danger" role="alert">
            {walletCheck.reason}
          </p>
        )}

        {needsDestinationGas && (
          <p className="wxb-callout wxb-callout-warn" role="note">
            You have no ETH on {destination.name}. You need a little there to claim your WXM.
          </p>
        )}

        <button
          type="button"
          className="wxb-button wxb-button-primary wxb-button-block"
          onClick={action.onClick}
          disabled={action.disabled}
        >
          {action.label}
        </button>

        {!wallet.hasProvider && (
          <p className="wxb-note wxb-note-center">
            Use a browser with MetaMask or Rabby (both work with Ledger), or open this page inside your wallet app.
          </p>
        )}
        {error && (
          <p className="wxb-error" role="alert">
            {error}
          </p>
        )}

        <details className="wxb-details">
          <summary>Transfer details</summary>
          <dl className="wxb-facts">
            <div>
              <dt>Delivered to</dt>
              <dd>{account ? 'Your wallet (' + shortAddress(account) + ')' : 'Your connected wallet'}</dd>
            </div>
            <div>
              <dt>Wormhole fee</dt>
              <dd>{fee === null ? '…' : formatAmount(fee, 18, 8) + ' ETH'}</dd>
            </div>
            <div>
              <dt>Network gas</dt>
              <dd>Paid in ETH on both chains</dd>
            </div>
            <div>
              <dt>Token approval</dt>
              <dd>Exact amount only, never unlimited</dd>
            </div>
            <div>
              <dt>How it moves</dt>
              <dd>
                {sourceKey === 'arbitrum'
                  ? 'Locked on Arbitrum, minted on Base'
                  : 'Burned on Base, unlocked on Arbitrum'}
              </dd>
            </div>
          </dl>
        </details>
      </div>

      <div className="wxb-card" ref={transfersRef}>
        <section aria-labelledby="wxb-transfers-title">
          <h3 id="wxb-transfers-title" className="wxb-section-title">
            Your transfers {pending > 0 && <span className="wxb-count">{pending} in progress</span>}
          </h3>
          {history.length === 0 ? (
            <p className="wxb-note">Nothing here yet. Transfers are saved in this browser, so you can close the page and come back.</p>
          ) : (
            <ul className="wxb-transfers">
              {history.map((entry) => (
                <TransferItem
                  key={entry.txHash}
                  entry={entry}
                  account={account}
                  onUpdate={updateEntry}
                  onRemove={dropEntry}
                  onClaimed={refreshBalances}
                  onOpenHowItWorks={() => setShowHowModal(true)}
                />
              ))}
            </ul>
          )}
        </section>

        <details className="wxb-details wxb-resume" ref={resumeDetailsRef}>
          <summary>Can’t see your transfer? Find it</summary>
          <p className="wxb-note">
            Paste the transaction hash from the chain you sent from. It is in your wallet’s activity. This works
            from any device.
          </p>
          <form className="wxb-resume-form" onSubmit={onResume}>
            <label className="wxb-sr" htmlFor="wxb-resume-hash">
              Transaction hash
            </label>
            <input
              ref={resumeInputRef}
              id="wxb-resume-hash"
              type="text"
              spellCheck="false"
              autoComplete="off"
              placeholder="0x… transaction hash"
              value={resumeInput}
              onChange={(e) => setResumeInput(e.target.value)}
            />
            <button type="submit" className="wxb-button wxb-button-secondary" disabled={resumeBusy}>
              {resumeBusy ? 'Looking…' : 'Find transfer'}
            </button>
          </form>
          {resumeError && (
            <p className="wxb-error" role="alert">
              {resumeError}
            </p>
          )}
        </details>
      </div>

      <p className="wxb-note wxb-note-center">
        Is your WXM on Ethereum?{' '}
        <button type="button" className="wxb-link" onClick={() => onNavigate('ethereum-base')}>
          See how to reach Base in 2 steps
        </button>
      </p>

      {showHowModal && (
        <div
          className="wxb-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowHowModal(false);
          }}
        >
          <div
            className="wxb-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wxb-how-modal-title"
          >
            <div className="wxb-modal-head">
              <h3 id="wxb-how-modal-title">Why bridging takes 2 steps (and how to resume anytime)</h3>
              <button
                type="button"
                className="wxb-modal-close"
                onClick={() => setShowHowModal(false)}
                aria-label="Close dialog"
              >
                ✕
              </button>
            </div>

            <div className="wxb-modal-body">
              <p>
                <strong>Why isn’t Step 2 automatic?</strong>
                <br />
                The Wormhole Token Bridge is pull-based. When you send WXM on {source.name}, the Wormhole Guardian
                network waits about 15–20 minutes for finality and signs a cryptographic proof (VAA). Guardians only
                sign — they don’t submit transactions or pay gas on {destination.name}. Clicking{' '}
                <strong>Claim on {destination.name}</strong> submits that signed proof so the bridge contract delivers
                your WXM 1:1 (needs a tiny amount of ETH on {destination.name} for gas, typically under $0.02).
              </p>

              <p>
                <strong>What if I close this tab or lose the link?</strong>
                <br />
                Your WXM is completely safe on-chain and <strong>never expires</strong>. You can finish Step 2
                minutes, days, or months later in any of these 3 ways:
              </p>

              <ol className="wxb-modal-list">
                <li>
                  <strong>Re-open this page in the same browser:</strong> your in-progress transfer is saved
                  automatically under <em>Your transfers</em>.
                </li>
                <li>
                  <strong>Save a direct resume link:</strong> after sending, click <em>Copy resume link</em> on your
                  transfer card to bookmark or send yourself a link that re-opens Step 2 on any device.
                </li>
                <li>
                  <strong>Lost everything or switched devices?</strong> Open your wallet activity (MetaMask / Rabby)
                  or {source.name}’s block explorer, copy the <code>0x…</code> transaction hash from Step 1, and paste
                  it into <em>Can’t see your transfer? Find it</em> below.
                </li>
              </ol>
            </div>

            <div className="wxb-modal-actions">
              <button
                type="button"
                className="wxb-button wxb-button-secondary"
                onClick={() => {
                  setShowHowModal(false);
                  if (resumeDetailsRef.current) {
                    resumeDetailsRef.current.open = true;
                    resumeDetailsRef.current.scrollIntoView({ block: 'center' });
                  }
                  setTimeout(() => {
                    if (resumeInputRef.current) resumeInputRef.current.focus();
                  }, 60);
                }}
              >
                Find a transfer by hash
              </button>
              <button
                type="button"
                className="wxb-button wxb-button-primary"
                onClick={() => setShowHowModal(false)}
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
