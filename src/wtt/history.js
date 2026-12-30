// Recent Arbitrum <-> Base transfers, kept in localStorage so a transfer can be
// claimed after the tab was closed. Stored data is treated as untrusted on load:
// only well-formed entries survive, and it is never used to build a transaction
// target (the claim is rebuilt from the on-chain receipt + signed VAA).

import { isAddress, isTxHash } from './encoding';

export const HISTORY_KEY = 'wxm-bridge:wtt-transfers:v1';
export const HISTORY_LIMIT = 20;

function isChainKey(value) {
  return value === 'arbitrum' || value === 'base';
}

export function sanitizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (!isTxHash(entry.txHash) || !isChainKey(entry.sourceKey)) return null;
  const clean = {
    txHash: entry.txHash.toLowerCase(),
    sourceKey: entry.sourceKey,
    status: entry.status === 'claimed' ? 'claimed' : 'pending',
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
  };
  if (typeof entry.amount === 'string' && /^\d+(\.\d+)?$/.test(entry.amount)) clean.amount = entry.amount;
  if (isAddress(entry.recipient)) clean.recipient = entry.recipient;
  if (typeof entry.sequence === 'string' && /^\d+$/.test(entry.sequence)) clean.sequence = entry.sequence;
  if (isTxHash(entry.claimTxHash)) clean.claimTxHash = entry.claimTxHash.toLowerCase();
  if (Number.isFinite(entry.resumedAt) && entry.resumedAt > 0) clean.resumedAt = entry.resumedAt;
  return clean;
}

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadHistory() {
  const store = storage();
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(HISTORY_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeEntry).filter(Boolean).slice(0, HISTORY_LIMIT);
  } catch {
    return [];
  }
}

function save(entries) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT)));
  } catch {
    // Storage full / disabled: history is a convenience, the tx hash still works.
  }
}

function trimHistory(list) {
  if (list.length <= HISTORY_LIMIT) return list;
  // Keep unclaimed transfers ahead of claimed entries so active recoveries are not evicted.
  const pending = list.filter((e) => e.status !== 'claimed');
  const claimed = list.filter((e) => e.status === 'claimed');
  return [...pending, ...claimed].slice(0, HISTORY_LIMIT);
}

/**
 * Inserts or merges an entry (keyed by tx hash), newest first.
 * Pass { reset: true } on manual Resume so stale cached status/metadata cannot skip chain checks.
 */
export function upsertEntry(entries, entry, { reset = false } = {}) {
  const clean = sanitizeEntry(entry);
  if (!clean) return entries;
  const existing = entries.find((e) => e.txHash === clean.txHash);
  let merged;
  if (reset) {
    merged = {
      ...clean,
      createdAt: (existing && existing.createdAt) || clean.createdAt,
    };
  } else {
    merged = existing ? { ...existing, ...clean, createdAt: existing.createdAt || clean.createdAt } : clean;
    if (existing && existing.status === 'claimed') merged.status = 'claimed';
  }
  const next = trimHistory([merged, ...entries.filter((e) => e.txHash !== clean.txHash)]);
  save(next);
  return next;
}

export function removeEntry(entries, txHash) {
  const next = entries.filter((e) => e.txHash !== String(txHash).toLowerCase());
  save(next);
  return next;
}
