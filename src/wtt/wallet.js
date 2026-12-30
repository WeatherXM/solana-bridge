// Minimal EIP-1193 wallet layer (MetaMask, Rabby, and Ledger through either).
// No wallet SDK: the injected `window.ethereum` provider is all this route needs.

import { useCallback, useEffect, useState } from 'react';
import { getChain } from './constants';
import { isAddress } from './encoding';
import { assertWritable, normalizeChainIdHex } from './guards';

export function getProvider() {
  if (typeof window === 'undefined') return null;
  const provider = window.ethereum;
  return provider && typeof provider.request === 'function' ? provider : null;
}

function firstAccount(accounts) {
  return Array.isArray(accounts) && isAddress(accounts[0]) ? accounts[0] : null;
}

export async function readWalletChainId(provider) {
  return normalizeChainIdHex(await provider.request({ method: 'eth_chainId' }));
}

/** Asks the wallet to switch to `chainKey`, adding the network if it is unknown. */
export async function switchChain(provider, chainKey) {
  const chain = getChain(chainKey);
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: chain.evmChainIdHex }],
    });
  } catch (err) {
    const code = err && (err.code ?? err.data?.originalError?.code);
    if (code !== 4902) throw err;
    await provider.request({ method: 'wallet_addEthereumChain', params: [chain.walletParams] });
  }
  const now = await readWalletChainId(provider);
  if (now !== chain.evmChainIdHex) {
    throw new Error('Wallet did not switch to ' + chain.fullName);
  }
}

/**
 * The only place a transaction is handed to the wallet. Re-reads the wallet's
 * chain id and account right before signing and re-validates the target.
 */
export async function sendGuardedTransaction(provider, chainKey, tx) {
  const [walletChainId, accounts] = await Promise.all([
    provider.request({ method: 'eth_chainId' }),
    provider.request({ method: 'eth_accounts' }),
  ]);
  assertWritable({ chainKey, walletChainId, tx, account: firstAccount(accounts) });
  // Pinning chainId in the request makes wallets that honour it (MetaMask does)
  // reject the tx if the user switches network between the check and signing.
  const pinned = { ...tx, chainId: getChain(chainKey).evmChainIdHex };
  const hash = await provider.request({ method: 'eth_sendTransaction', params: [pinned] });
  if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
    throw new Error('Wallet returned an invalid transaction hash');
  }
  return hash.toLowerCase();
}

export function useWallet() {
  const [account, setAccount] = useState(null);
  const [chainId, setChainId] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const hasProvider = Boolean(getProvider());

  useEffect(() => {
    const provider = getProvider();
    if (!provider) return undefined;
    let cancelled = false;

    const onAccounts = (accounts) => {
      if (!cancelled) setAccount(firstAccount(accounts));
    };
    const onChain = (id) => {
      if (!cancelled) setChainId(normalizeChainIdHex(id));
    };

    // Silent restore: eth_accounts never opens a wallet prompt.
    provider.request({ method: 'eth_accounts' }).then(onAccounts).catch(() => {});
    provider.request({ method: 'eth_chainId' }).then(onChain).catch(() => {});

    if (typeof provider.on === 'function') {
      provider.on('accountsChanged', onAccounts);
      provider.on('chainChanged', onChain);
    }
    return () => {
      cancelled = true;
      if (typeof provider.removeListener === 'function') {
        provider.removeListener('accountsChanged', onAccounts);
        provider.removeListener('chainChanged', onChain);
      }
    };
  }, []);

  const connect = useCallback(async () => {
    const provider = getProvider();
    if (!provider) throw new Error('No EVM wallet found');
    setConnecting(true);
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      setAccount(firstAccount(accounts));
      setChainId(await readWalletChainId(provider));
    } finally {
      setConnecting(false);
    }
  }, []);

  return { hasProvider, account, chainId, connecting, connect };
}
