// Tab / route selection for the All-Chains WXM Bridge.

export const ROUTES = Object.freeze([
  { id: 'arbitrum-base', label: 'Arbitrum ↔ Base', tech: 'About 15–20 min', chains: ['arbitrum', 'base'] },
  { id: 'ethereum-solana', label: 'Ethereum ↔ Solana', tech: 'Official Portal bridge', chains: ['ethereum', 'solana'] },
  { id: 'ethereum-arbitrum', label: 'Ethereum ↔ Arbitrum', tech: 'Official Arbitrum bridge', chains: ['ethereum', 'arbitrum'] },
  { id: 'ethereum-base', label: 'Ethereum ↔ Base', tech: '2 steps, via Arbitrum', chains: ['ethereum', 'base'] },
]);

export const DEFAULT_ROUTE = 'arbitrum-base';
export const SOLANA_ROUTE = 'ethereum-solana';

const ROUTE_IDS = new Set(ROUTES.map((r) => r.id));

// Short aliases accepted in the URL hash (e.g. bridge.weatherxm.network/#solana).
const ALIASES = Object.freeze({
  solana: 'ethereum-solana',
  ntt: 'ethereum-solana',
  base: 'arbitrum-base',
  arbitrum: 'ethereum-arbitrum',
});

export function isRouteId(value) {
  return typeof value === 'string' && ROUTE_IDS.has(value);
}

/**
 * Picks the initial tab. An explicit, valid URL hash always wins. Otherwise the
 * legacy hostname bridge-solana.weatherxm.network opens on the Solana tab so
 * existing links keep landing on the same bridge they always did.
 */
export function resolveInitialRoute({ hostname = '', hash = '' } = {}) {
  const rawHash = String(hash).replace(/^#\/?/, '');
  const fromHash = rawHash.split('?')[0].toLowerCase();
  if (isRouteId(fromHash)) return fromHash;
  if (Object.prototype.hasOwnProperty.call(ALIASES, fromHash)) return ALIASES[fromHash];
  if (String(hostname).toLowerCase().startsWith('bridge-solana.')) return SOLANA_ROUTE;
  return DEFAULT_ROUTE;
}

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;

/**
 * Extracts a valid 0x source transaction hash from a shareable resume URL
 * (e.g. /#arbitrum-base?tx=0x... or /?tx=0x...), or null if absent/invalid.
 */
export function extractResumeTxFromUrl({ search = '', hash = '' } = {}) {
  const candidates = [];
  const hashQueryIndex = String(hash).indexOf('?');
  if (hashQueryIndex !== -1) candidates.push(String(hash).slice(hashQueryIndex + 1));
  if (search) candidates.push(String(search).replace(/^\?/, ''));
  for (const query of candidates) {
    try {
      const tx = new URLSearchParams(query).get('tx');
      if (tx && TX_HASH_RE.test(tx.trim())) return tx.trim().toLowerCase();
    } catch {
      // ignore malformed query strings
    }
  }
  return null;
}
