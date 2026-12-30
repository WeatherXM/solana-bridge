// Tab / route selection for the All-Chains WXM Bridge.

export const ROUTES = Object.freeze([
  { id: 'arbitrum-base', label: 'Arbitrum ↔ Base', tech: 'About 15–20 min', chains: ['arbitrum', 'base'] },
  { id: 'ethereum-solana', label: 'Ethereum ↔ Solana', tech: 'With Wormhole', chains: ['ethereum', 'solana'] },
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
  const fromHash = String(hash).replace(/^#\/?/, '').toLowerCase();
  if (isRouteId(fromHash)) return fromHash;
  if (Object.prototype.hasOwnProperty.call(ALIASES, fromHash)) return ALIASES[fromHash];
  if (String(hostname).toLowerCase().startsWith('bridge-solana.')) return SOLANA_ROUTE;
  return DEFAULT_ROUTE;
}
