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
import TransferItem from './TransferItem';
import { ContractBadge, shortAddress } from './ui';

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
    !connected ? '—' : value === null || value === undefined ? '…' : formatAmount(value, decimals, digits);
  return (
    <div className="wxb-chain">
      <div className="wxb-chain-role">{role}</div>
      <div className="wxb-chain-name">{chain.fullName}</div>
      <ContractBadge label={chain.name + ' WXM'} address={chain.wxm} explorer={chain.explorer} />
      <dl className="wxb-balances">
        <div>
          <dt>WXM</dt>
          <dd>{show(b.wxm, WXM_DECIMALS, 4)}</dd>
        </div>
        <div>
          <dt>ETH (gas)</dt>
          <dd>{show(b.eth, 18, 5)}</dd>
        </div>
      </dl>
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
  const [walletCheck, setWalletCheck] = useState({ status: 'idle', reason: '' });
  const invariantsOk = useRef(false);
  const submitLock = useRef(false);
  const resumeLock = useRef(false);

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
  const onResume = async (event) => {
    event.preventDefault();
    if (resumeLock.current) return;
    const txHash = resumeInput.trim().toLowerCase();
    setResumeError('');
    if (!isTxHash(txHash)) {
      setResumeError('Paste the full source transaction hash (0x followed by 64 hex characters).');
      return;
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
    } catch (err) {
      setResumeError(errorMessage(err));
    } finally {
      resumeLock.current = false;
      setResumeBusy(false);
    }
  };

  // ---- primary button ----------------------------------------------------
  const walletChainKey = chainKeyFromChainId(chainId);
  let action;
  if (!wallet.hasProvider) {
    action = { label: 'No EVM wallet detected', disabled: true };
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

  return (
    <div className="wxb-card">
      <div className="wxb-card-head">
        <h2>Arbitrum ↔ Base</h2>
        <p>
          Wormhole Token Bridge · 1:1 · {sourceKey === 'arbitrum'
            ? 'locks WXM on Arbitrum and mints WXM on Base'
            : 'burns WXM on Base and unlocks WXM on Arbitrum'}
        </p>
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

      <label className="wxb-field" htmlFor="wxb-amount">
        <span>Amount</span>
        <div className="wxb-input">
          <input
            id="wxb-amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.0"
            value={amountInput}
            disabled={Boolean(busy)}
            onChange={(e) => setAmountInput(e.target.value.replace(',', '.'))}
            aria-invalid={Boolean(parsed.problem)}
          />
          <span className="wxb-input-unit">WXM</span>
          <button type="button" className="wxb-max" onClick={onMax} disabled={Boolean(busy) || sourceWxm === null}>
            Max
          </button>
        </div>
      </label>

      <dl className="wxb-facts">
        <div>
          <dt>You receive on {destination.name}</dt>
          <dd>{parsed.amount ? formatAmount(parsed.amount, WXM_DECIMALS, WTT_DECIMALS) + ' WXM' : '—'}</dd>
        </div>
        <div>
          <dt>Recipient</dt>
          <dd>{account ? 'Your wallet (' + shortAddress(account) + ')' : 'Your connected wallet'}</dd>
        </div>
        <div>
          <dt>Wormhole message fee</dt>
          <dd>{fee === null ? '…' : formatAmount(fee, 18, 8) + ' ETH'}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>about 15–20 minutes, then one claim on {destination.name}</dd>
        </div>
        <div>
          <dt>Token approval</dt>
          <dd>exact amount only, never unlimited</dd>
        </div>
      </dl>

      {walletCheck.status === 'blocked' && (
        <p className="wxb-callout wxb-callout-danger" role="alert">
          {walletCheck.reason}
        </p>
      )}

      {needsDestinationGas && (
        <p className="wxb-callout wxb-callout-warn" role="note">
          You have no ETH on {destination.name}. You will need a little there to claim your WXM when the
          transfer arrives.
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
        <p className="wxb-note">
          Open this page in a browser with MetaMask or Rabby installed (Ledger works through either), or in
          your wallet app’s built-in browser.
        </p>
      )}
      {error && (
        <p className="wxb-error" role="alert">
          {error}
        </p>
      )}

      <section className="wxb-section" aria-labelledby="wxb-transfers-title">
        <h3 id="wxb-transfers-title">
          Your transfers {pending > 0 && <span className="wxb-count">{pending} in progress</span>}
        </h3>
        {history.length === 0 ? (
          <p className="wxb-note">Transfers you start or resume in this browser appear here until claimed.</p>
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
              />
            ))}
          </ul>
        )}
      </section>

      <details className="wxb-section wxb-resume">
        <summary>Resume or claim by transaction hash</summary>
        <p className="wxb-note">
          Closed the page during the wait, or bridged from another device? Paste the hash of your Arbitrum or
          Base bridge transaction. We find it on-chain and let you claim on the other side.
        </p>
        <form className="wxb-resume-form" onSubmit={onResume}>
          <label className="wxb-sr" htmlFor="wxb-resume-hash">
            Source transaction hash
          </label>
          <input
            id="wxb-resume-hash"
            type="text"
            spellCheck="false"
            autoComplete="off"
            placeholder="0x… source transaction hash"
            value={resumeInput}
            onChange={(e) => setResumeInput(e.target.value)}
          />
          <button type="submit" className="wxb-button wxb-button-secondary" disabled={resumeBusy}>
            {resumeBusy ? 'Looking up…' : 'Find transfer'}
          </button>
        </form>
        {resumeError && (
          <p className="wxb-error" role="alert">
            {resumeError}
          </p>
        )}
      </details>

      <p className="wxb-callout" role="note">
        <strong>Coming from Ethereum?</strong> There is no direct Ethereum ↔ Base bridge for WXM. Bridge
        Ethereum → Arbitrum first, then Arbitrum → Base here.{' '}
        <button type="button" className="wxb-link" onClick={() => onNavigate('ethereum-base')}>
          Show the 2-step path
        </button>
      </p>
    </div>
  );
}
