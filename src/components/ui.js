import React from 'react';

export function shortAddress(address) {
  if (typeof address !== 'string' || address.length < 12) return String(address || '');
  return address.slice(0, 6) + '…' + address.slice(-4);
}

/** Verified-contract pill: label + shortened address, linking to the block explorer. */
export function ContractBadge({ label, address, explorer }) {
  return (
    <a
      className="wxb-badge"
      href={explorer + '/token/' + address}
      target="_blank"
      rel="noopener noreferrer"
      title={label + ' contract: ' + address}
    >
      <span className="wxb-badge-label">{label}</span>
      <code>{shortAddress(address)}</code>
    </a>
  );
}

export function TxLink({ href, children }) {
  return (
    <a className="wxb-txlink" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
