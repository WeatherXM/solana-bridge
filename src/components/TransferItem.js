import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WORMHOLESCAN_UI, WTT_DECIMALS, getChain, otherChainKey } from '../wtt/constants';
import { formatAmount } from '../wtt/encoding';
import { buildClaimTx, extractSequenceFromReceipt, validateTransferVaa } from '../wtt/guards';
import { errorMessage, getReceipt, simulateClaim, waitForReceipt } from '../wtt/rpc';
import { getProvider, sendGuardedTransaction, switchChain } from '../wtt/wallet';
import { fetchSignedVaa } from '../wtt/wormholescan';
import { TxLink, shortAddress } from './ui';

const POLL_MS = 20000;
const EXPECTED_MS = 18 * 60 * 1000;

const STEPS = ['Sent', 'Guardians signing', 'Ready to claim', 'Claimed'];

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
export default function TransferItem({ entry, account, onUpdate, onRemove, onClaimed }) {
  const { txHash, sourceKey } = entry;
  const source = getChain(sourceKey);
  const destinationKey = otherChainKey(sourceKey);
  const destination = getChain(destinationKey);

  const [phase, setPhase] = useState(entry.status === 'claimed' ? 'claimed' : 'confirming');
  const [claim, setClaim] = useState(null); // { vaaHex, recipient, amountWtt }
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [attempt, setAttempt] = useState(0);
  const entryRef = useRef(entry);
  entryRef.current = entry;

  useEffect(() => {
    if (entry.status === 'claimed') {
      setPhase('claimed');
      return undefined;
    }
    let cancelled = false;
    let timer = null;

    const tick = async () => {
      try {
        let { sequence } = entryRef.current;
        if (!sequence) {
          const receipt = await getReceipt(sourceKey, txHash);
          if (cancelled) return;
          if (!receipt) {
            setPhase('confirming');
            timer = setTimeout(tick, 5000);
            return;
          }
          sequence = extractSequenceFromReceipt(receipt, sourceKey).sequence;
          onUpdate({ txHash, sourceKey, sequence });
        }

        const vaaHex = await fetchSignedVaa({ sourceKey, txHash, sequence });
        if (cancelled) return;
        if (!vaaHex) {
          setPhase('signing');
          timer = setTimeout(tick, POLL_MS);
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
          setPhase('claimed');
          return;
        }
        onUpdate({ txHash, sourceKey, amount, recipient: checked.recipient });
        setClaim({ vaaHex, recipient: checked.recipient, amountWtt: checked.amountWtt });
        setError('');
        setPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setError(errorMessage(err));
        setPhase('error');
      }
    };

    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // `attempt` re-runs the tracker after a manual retry.
  }, [txHash, sourceKey, destinationKey, entry.status, attempt, onUpdate]);

  useEffect(() => {
    if (phase !== 'confirming' && phase !== 'signing') return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase]);

  const onClaim = useCallback(async () => {
    if (!claim) return;
    const provider = getProvider();
    if (!provider || !account) {
      setError('Connect a wallet to claim');
      return;
    }
    setError('');
    setPhase('claiming');
    try {
      await switchChain(provider, destinationKey);
      const tx = buildClaimTx({ destinationKey, account, vaaHex: claim.vaaHex });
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
    }
  }, [claim, account, destinationKey, sourceKey, txHash, onUpdate, onClaimed]);

  const waiting = phase === 'confirming' || phase === 'signing';
  const elapsed = entry.createdAt ? Math.max(0, now - entry.createdAt) : null;
  const percent = elapsed === null ? null : Math.min(95, Math.round((elapsed / EXPECTED_MS) * 100));
  const active = stepIndex(phase);
  const recipient = (claim && claim.recipient) || entry.recipient;

  return (
    <li className={'wxb-transfer wxb-transfer-' + phase}>
      <div className="wxb-transfer-top">
        <div>
          <strong>
            {entry.amount ? entry.amount + ' WXM' : 'WXM transfer'} · {source.name} → {destination.name}
          </strong>
          <div className="wxb-transfer-meta">
            <TxLink href={source.explorer + '/tx/' + txHash}>Source tx {shortAddress(txHash)}</TxLink>
            <TxLink href={WORMHOLESCAN_UI + '/#/tx/' + txHash}>Wormholescan</TxLink>
            {entry.claimTxHash && (
              <TxLink href={destination.explorer + '/tx/' + entry.claimTxHash}>Claim tx</TxLink>
            )}
            {recipient && <span title={recipient}>to {shortAddress(recipient)}</span>}
          </div>
        </div>
        {(phase === 'claimed' || phase === 'error') && (
          <button
            type="button"
            className="wxb-link"
            onClick={() => onRemove(txHash)}
            aria-label="Remove this transfer from the list"
          >
            Remove
          </button>
        )}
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
              ? 'Waiting for the source transaction to confirm on ' + source.name + '…'
              : 'Waiting for ' + source.name + ' finality and Wormhole guardian signatures. This usually takes 15–20 minutes.'}{' '}
            You can close this page and come back: this transfer is saved in this browser, and you can always
            resume with the source transaction hash.
          </p>
        </>
      )}

      {(phase === 'ready' || phase === 'claiming') && (
        <div className="wxb-transfer-claim">
          <p className="wxb-transfer-status">
            Signed and ready. Claim to receive your WXM on {destination.name}. This needs a little ETH on{' '}
            {destination.name} for gas.
          </p>
          <button
            type="button"
            className="wxb-button wxb-button-primary"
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
        <p className="wxb-transfer-status wxb-ok">Claimed. WXM delivered on {destination.name}.</p>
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
    </li>
  );
}
