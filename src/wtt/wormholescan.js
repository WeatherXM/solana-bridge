// Fetches the guardian-signed VAA for a source transaction from Wormholescan.
// The response is untrusted: the caller validates the VAA contents with
// validateTransferVaa(), and the destination contract verifies the signatures.

import { WORMHOLESCAN_API, getChain } from './constants';
import { addressToBytes32, base64ToHex, isTxHash } from './encoding';

async function getJson(url) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch (networkErr) {
    const err = new Error('Wormholescan network error');
    err.transient = true;
    throw err;
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    const err = new Error('Wormholescan request failed (' + res.status + ')');
    if (res.status === 408 || res.status === 429 || res.status >= 500) err.transient = true;
    throw err;
  }
  return res.json();
}

/** Picks the base64 VAA for our emitter (and optional sequence) out of an /operations response, or null. */
export function pickVaaFromOperations(body, sourceKey, sequence) {
  const chain = getChain(sourceKey);
  const emitter = addressToBytes32(chain.tokenBridge).slice(2);
  const operations = body && Array.isArray(body.operations) ? body.operations : [];
  const hasSeq = sequence !== undefined && sequence !== null && /^\d+$/.test(String(sequence));
  const match = operations.find(
    (op) =>
      op &&
      Number(op.emitterChain) === chain.wormholeChainId &&
      op.emitterAddress &&
      typeof op.emitterAddress.hex === 'string' &&
      op.emitterAddress.hex.toLowerCase() === emitter &&
      (!hasSeq || String(op.sequence) === String(sequence)) &&
      op.vaa &&
      typeof op.vaa.raw === 'string' &&
      op.vaa.raw.length > 0
  );
  return match ? match.vaa.raw : null;
}

/**
 * Returns the signed VAA as 0x hex, or null while the guardians are still signing.
 * Primary: /api/v1/operations?txHash=. Fallback: /v1/signed_vaa/{chain}/{emitter}/{sequence}.
 */
export async function fetchSignedVaa({ sourceKey, txHash, sequence }) {
  const chain = getChain(sourceKey);
  if (!isTxHash(txHash)) throw new Error('Invalid transaction hash');

  let primaryError = null;
  try {
    const body = await getJson(
      WORMHOLESCAN_API + '/api/v1/operations?txHash=' + encodeURIComponent(txHash)
    );
    const raw = pickVaaFromOperations(body, sourceKey, sequence);
    if (raw) return base64ToHex(raw);
  } catch (err) {
    primaryError = err;
  }

  if (sequence !== undefined && sequence !== null && /^\d+$/.test(String(sequence))) {
    const emitter = addressToBytes32(chain.tokenBridge).slice(2);
    const body = await getJson(
      WORMHOLESCAN_API + '/v1/signed_vaa/' + chain.wormholeChainId + '/' + emitter + '/' + String(sequence)
    );
    if (body && typeof body.vaaBytes === 'string' && body.vaaBytes.length > 0) {
      return base64ToHex(body.vaaBytes);
    }
    return null;
  }

  if (primaryError) throw primaryError;
  return null;
}
