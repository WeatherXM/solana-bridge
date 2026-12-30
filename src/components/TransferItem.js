import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WORMHOLESCAN_UI, WTT_DECIMALS, getChain, otherChainKey } from '../wtt/constants';
import { formatAmount, isAddress, sameAddress } from '../wtt/encoding';
import { buildClaimTx, extractSequenceFromReceipt, validateTransferVaa } from '../wtt/guards';
import { errorMessage, getReceipt, simulateClaim, waitForReceipt } from '../wtt/rpc';
import { getProvider, sendGuardedTransaction, switchChain } from '../wtt/wallet';
import { fetchSignedVaa } from '../wtt/wormholescan';
import { ChainIcon, TxLink, shortAddress } from './ui';

const POLL_MS = 20000;
const EXPECTED_MS = 18 * 60 * 1000;

function isTransientError(err) {
  if (!err) return false;
  if (err.transient || err.transport) return true;
  if (err.name === 'TypeError') return true;
  return /failed to fetch|load failed|networkerror|network error/i.test(String(err.message || ''));
}

const STEPS = ['Sent', 'On its way', 'Ready to claim', 'Claimed'];

const PHASE_BADGES = {
  confirming: 'Sending',
  signing: 'On its way',
  ready: 'Ready to claim',
  claiming: 'Claiming',
  claimed: 'Claimed',
  error: 'Needs attention',
};

function stepIndex(phase) {
  if (phase === 'claimed') return 4;
  if (phase === 'ready' || phase === 'claiming') return 2;
  if (phase === 'signing') return 1;
  return 0;
}

/**
 * One Arbitrum <-> Base transfer: follows it from source confirmation to a
 * signed VAA, then offers the 1-click claim on the destination chain.
 * Everything needed for the claim is re-derived from chain + Wormholescan, so
 * this works identically for a fresh transfer and one resumed by tx hash.
 */
export default function TransferItem({ entry, account, onUpdate, onRemove, onClaimed, onOpenHowItWorks }) {
  const { txHash, sourceKey } = entry;
  const source = getChain(sourceKey);
  const destinationKey = otherChainKey(sourceKey);
  const destination = getChain(destinationKey);

  const [phase, setPhase] = useState(entry.status === 'claimed' ? 'claimed' : 'confirming');
  const [claim, setClaim] = useState(null); // { vaaHex, recipient, amountWtt }
  const [error, setError] = useState('');
  const [transientNote, setTransientNote] = useState('');
  const [now, setNow] = useState(Date.now());
  const [attempt, setAttempt] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const claimLock = useRef(false);
  const entryRef = useRef(entry);
  entryRef.current = entry;

  useEffect(() => {
    if (entry.status === 'claimed') {
      setTransientNote('');
      setError('');
      setPhase('claimed');
      return undefined;
    }
    let cancelled = false;
    let timer = null;
    let running = false;
    setError('');
    setTransientNote('');

    const schedule = (ms) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(tick, ms);
    };

    const tick = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        let { sequence } = entryRef.current;
        if (!sequence) {
          const receipt = await getReceipt(sourceKey, txHash);
          if (cancelled) return;
          setTransientNote('');
          if (!receipt) {
            setPhase('confirming');
            schedule(5000);
            return;
          }
          sequence = extractSequenceFromReceipt(receipt, sourceKey).sequence;
          onUpdate({ txHash, sourceKey, sequence });
        }

        const vaaHex = await fetchSignedVaa({ sourceKey, txHash, sequence });
        if (cancelled) return;
        setTransientNote('');
        if (!vaaHex) {
          setPhase('signing');
          schedule(POLL_MS);
          return;
        }

        const checked = validateTransferVaa(vaaHex, sourceKey, {
          sequence,
          recipient: entryRef.current.recipient,
        });
        const state = await simulateClaim(
          destinationKey,
          buildClaimTx({ destinationKey, account: checked.recipient, vaaHex })
        );
        if (cancelled) return;
        const amount = formatAmount(checked.amountWtt, WTT_DECIMALS);
        if (state === 'claimed') {
          onUpdate({ txHash, sourceKey, status: 'claimed', amount, recipient: checked.recipient });
          setTransientNote('');
          setPhase('claimed');
          return;
        }
        onUpdate({ txHash, sourceKey, amount, recipient: checked.recipient });
        setClaim({ vaaHex, recipient: checked.recipient, amountWtt: checked.amountWtt });
        setError('');
        setTransientNote('');
        setPhase('ready');
      } catch (err) {
        if (cancelled) return;
        if (isTransientError(err)) {
          setTransientNote('Connection hiccup — retrying automatically…');
          setPhase((prev) => (prev === 'confirming' || prev === 'signing' ? prev : 'signing'));
          schedule(POLL_MS);
          return;
        }
        setTransientNote('');
        setError(errorMessage(err));
        setPhase('error');
      } finally {
        running = false;
      }
    };

    const onWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      tick();
    };

    tick();
    if (typeof window !== 'undefined') window.addEventListener('online', onWake);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onWake);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (typeof window !== 'undefined') window.removeEventListener('online', onWake);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onWake);
    };
    // `attempt` and `entry.resumedAt` re-run the tracker after a manual retry or resume.
  }, [txHash, sourceKey, destinationKey, entry.status, entry.resumedAt, attempt, onUpdate]);

  useEffect(() => {
    if (phase !== 'confirming' && phase !== 'signing') return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase]);

  const onClaim = useCallback(async () => {
    if (claimLock.current || !claim) return;
    const provider = getProvider();
    if (!provider || !account) {
      setError('Connect a wallet to claim');
      return;
    }
    claimLock.current = true;
    setError('');
    setPhase('claiming');
    try {
      await switchChain(provider, destinationKey);
      const liveAccounts = await provider.request({ method: 'eth_accounts' });
      const signer = Array.isArray(liveAccounts) && isAddress(liveAccounts[0]) ? liveAccounts[0] : account;
      const tx = buildClaimTx({ destinationKey, account: signer, vaaHex: claim.vaaHex });
      // Someone else (or another tab) may have claimed since we last looked.
      if ((await simulateClaim(destinationKey, tx)) === 'claimed') {
        onUpdate({ txHash, sourceKey, status: 'claimed' });
        setPhase('claimed');
        return;
      }
      const claimTxHash = await sendGuardedTransaction(provider, destinationKey, tx);
      await waitForReceipt(destinationKey, claimTxHash);
      onUpdate({ txHash, sourceKey, status: 'claimed', claimTxHash });
      setPhase('claimed');
      if (onClaimed) onClaimed();
    } catch (err) {
      setError(errorMessage(err));
      setPhase('ready');
    } finally {
      claimLock.current = false;
    }
  }, [claim, account, destinationKey, sourceKey, txHash, onUpdate, onClaimed]);

  const onCopyResumeLink = useCallback(() => {
    if (typeof window === 'undefined') return;
    const url = window.location.origin + '/#arbitrum-base?tx=' + txHash;
    const mark = () => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).then(mark).catch(() => window.prompt('Copy this resume link:', url));
    } else {
      window.prompt('Copy this resume link:', url);
    }
  }, [txHash]);

  const waiting = phase === 'confirming' || phase === 'signing';
  const elapsed = entry.createdAt ? Math.max(0, now - entry.createdAt) : null;
  const percent = elapsed === null ? null : Math.min(95, Math.round((elapsed / EXPECTED_MS) * 100));
  const active = stepIndex(phase);
  const recipient = (claim && claim.recipient) || entry.recipient;

  return (
    <li className={'wxb-transfer wxb-transfer-' + phase}>
      <div className="wxb-transfer-top">
        <div className="wxb-transfer-title">
          <span className="wxb-tab-icons">
            <ChainIcon chain={sourceKey} size={26} />
            <ChainIcon chain={destinationKey} size={26} />
          </span>
          <div>
            <strong>{entry.amount ? entry.amount + ' WXM' : 'WXM transfer'}</strong>
            <span>
              {source.name} to {destination.name}
            </span>
          </div>
        </div>
        <span className={'wxb-status wxb-status-' + phase}>{PHASE_BADGES[phase]}</span>
      </div>

      <ol className="wxb-progress" aria-label="Transfer progress">
        {STEPS.map((label, i) => (
          <li key={label} className={i < active ? 'is-done' : i === active ? 'is-current' : ''}>
            {label}
          </li>
        ))}
      </ol>

      {waiting && (
        <>
          <div
            className={'wxb-bar' + (percent === null ? ' is-indeterminate' : '')}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent === null ? undefined : percent}
            aria-label="Waiting for Wormhole guardians"
          >
            <span style={percent === null ? undefined : { width: percent + '%' }} />
          </div>
          <p className="wxb-transfer-status">
            {phase === 'confirming'
              ? 'Confirming on ' + source.name + '…'
              : 'Usually 15–20 minutes from when you sent it.'}{' '}
            You can close this page — your WXM stays safe on-chain until you claim on {destination.name}.{' '}
            {onOpenHowItWorks && (
              <button type="button" className="wxb-link" onClick={onOpenHowItWorks}>
                How claiming &amp; recovery work
              </button>
            )}
          </p>
          {transientNote && <p className="wxb-note">{transientNote}</p>}
        </>
      )}

      {(phase === 'ready' || phase === 'claiming') && (
        <div className="wxb-transfer-claim">
          {account && claim && !sameAddress(account, claim.recipient) && (
            <p className="wxb-callout wxb-callout-warn" role="alert">
              Heads up: this transfer delivers WXM to <code>{claim.recipient}</code>, not your connected wallet (
              <code>{shortAddress(account)}</code>). Claiming will pay gas to deliver WXM to that recipient.
            </p>
          )}
          <p className="wxb-transfer-status">
            This WXM is ready. You need a little ETH on {destination.name} to claim it.
          </p>
          <button
            type="button"
            className="wxb-button wxb-button-primary wxb-button-block"
            onClick={onClaim}
            disabled={phase === 'claiming' || !account}
          >
            {phase === 'claiming'
              ? 'Claiming… confirm in your wallet'
              : account
                ? 'Claim on ' + destination.name
                : 'Connect wallet to claim'}
          </button>
        </div>
      )}

      {phase === 'claimed' && (
        <p className="wxb-transfer-status wxb-ok">Done. The WXM is on {destination.name}.</p>
      )}

      {error && (
        <p className="wxb-error" role="alert">
          {error}{' '}
          {phase === 'error' && (
            <button type="button" className="wxb-link" onClick={() => { setError(''); setPhase('confirming'); setAttempt((n) => n + 1); }}>
              Try again
            </button>
          )}
        </p>
      )}

      <div className="wxb-transfer-meta">
        <TxLink href={source.explorer + '/tx/' + txHash}>Sent tx {shortAddress(txHash)}</TxLink>
        {entry.claimTxHash && <TxLink href={destination.explorer + '/tx/' + entry.claimTxHash}>Claim tx</TxLink>}
        <TxLink href={WORMHOLESCAN_UI + '/#/tx/' + txHash}>Wormholescan</TxLink>
        {phase !== 'claimed' && (
          <button type="button" className="wxb-link" onClick={onCopyResumeLink}>
            {copiedLink ? 'Resume link copied ✓' : 'Copy resume link'}
          </button>
        )}
        {recipient && <span title={recipient}>To {shortAddress(recipient)}</span>}
        {(phase === 'claimed' || phase === 'error') && (
          <button
            type="button"
            className="wxb-link"
            onClick={() => {
              if (
                phase === 'error' &&
                typeof window !== 'undefined' &&
                !window.confirm(
                  'Remove this transfer from your browser list? This does not cancel an on-chain transfer — save the source transaction hash first if it is unclaimed.'
                )
              ) {
                return;
              }
              onRemove(txHash);
            }}
            aria-label="Remove this transfer from the list"
          >
            Remove
          </button>
        )}
      </div>
    </li>
  );
}
