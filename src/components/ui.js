import React from 'react';

export function shortAddress(address) {
  if (typeof address !== 'string' || address.length < 12) return String(address || '');
  return address.slice(0, 6) + '…' + address.slice(-4);
}

/** Official WeatherXM horizontal logo (logo-white-horizontal.svg), inlined. */
export function WeatherXMLogo() {
  return (
    <svg className="wxb-logo" viewBox="0 0 500 76" fill="none" role="img" aria-label="WeatherXM">
      <path d="M401.896 37.6967L412.789 56.565H391.002L401.896 37.6967Z" fill="white" fillOpacity="0.6" />
      <path d="M401.896 37.697L391.002 18.8286H412.789L401.896 37.697Z" fill="white" fillOpacity="0.45" />
      <path d="M401.894 37.697H423.681L412.788 56.5654L401.894 37.697Z" fill="white" fillOpacity="0.65" />
      <path d="M401.894 37.697L412.788 18.8286L423.681 37.697H401.894Z" fill="white" fillOpacity="0.7" />
      <path d="M467.252 37.6968L456.359 18.8282H478.146L467.252 37.6968Z" fill="white" fillOpacity="0.45" />
      <path d="M467.254 37.697H445.467L456.36 18.8286L467.254 37.697Z" fill="white" fillOpacity="0.55" />
      <path d="M467.259 37.697L456.365 56.5654L445.471 37.697H467.259Z" fill="white" fillOpacity="0.65" />
      <path d="M499.93 18.8284H478.143L489.036 -0.039917L499.93 18.8284Z" fill="white" fillOpacity="0.9" />
      <path d="M499.93 18.828L489.036 37.6964L478.143 18.828H499.93Z" fill="white" fillOpacity="0.75" />
      <path d="M434.574 18.8286L423.68 -0.0397949H445.468L434.574 18.8286Z" fill="white" fillOpacity="0.95" />
      <path d="M434.574 18.8286H456.361L445.468 37.697L434.574 18.8286Z" fill="white" fillOpacity="0.45" />
      <path d="M434.573 18.8286H412.786L423.68 -0.0397949L434.573 18.8286Z" fill="white" fillOpacity="0.9" />
      <path d="M434.574 18.8286L445.467 -0.039917L456.361 18.8286H434.574Z" fill="white" fillOpacity="0.3" />
      <path d="M434.573 18.8285L423.68 37.6969L412.786 18.8285H434.573Z" fill="white" fillOpacity="0.75" />
      <path d="M401.896 -0.039917L412.789 18.8284H391.002L401.896 -0.039917Z" fill="white" fillOpacity="0.5" />
      <path d="M401.897 -0.039917L391.004 18.8284L380.11 -0.039917H401.897Z" fill="white" fillOpacity="0.6" />
      <path d="M467.252 -0.039917L478.146 18.8284H456.359L467.252 -0.039917Z" fill="white" fillOpacity="0.3" />
      <path d="M467.251 -0.039917H489.038L478.144 18.8284L467.251 -0.039917Z" fill="white" fillOpacity="0.95" />
      <path d="M434.574 56.5653L445.467 75.4337H423.68L434.574 56.5653Z" fill="white" fillOpacity="0.55" />
      <path d="M434.573 56.5654H412.786L423.68 37.697L434.573 56.5654Z" fill="white" fillOpacity="0.4" />
      <path d="M434.574 56.5653L423.68 75.4339L412.786 56.5653H434.574Z" fill="white" fillOpacity="0.45" />
      <path d="M401.896 75.4337L391.002 56.5653H412.789L401.896 75.4337Z" fill="white" fillOpacity="0.55" />
      <path d="M401.897 75.4337H380.11L391.004 56.5653L401.897 75.4337Z" fill="white" fillOpacity="0.5" />
      <path d="M51.103 0.0427246L45.3402 18.2418L41.5347 29.8182L31.8035 0.0427246H26.0407L16.4182 29.9798L12.6126 18.2418L6.79561 0.0427246H0L12.9932 37.7332H19.8432L24.0836 24.8645L28.9765 10.1115L33.8693 24.8645L38.0553 37.7332H45.0686L57.8986 0.0427246H51.103Z" fill="white" />
      <path d="M69.6303 31.972V21.4186H90.3978V15.8189H69.6303V5.75014H91.322V0.0427246H63.324V37.7332H91.6482V31.972H69.6303Z" fill="white" />
      <path d="M129.274 37.7332H136.179L119.163 0.0427246H112.095L95.0247 37.7332H101.875L105.354 29.9259H125.795L129.274 37.7332ZM115.575 6.39626L123.349 24.2184H107.8L115.575 6.39626Z" fill="white" />
      <path d="M165.101 0.0427246H134.059V5.85782H146.4V37.7332H152.761V5.85782H165.101V0.0427246Z" fill="white" />
      <path d="M196.93 0.0427246V15.6573H177.087V0.0427246H170.727V37.7332H177.087V21.5263H196.93V37.7332H203.292V0.0427246H196.93Z" fill="white" />
      <path d="M218.974 31.972V21.4186H239.741V15.8189H218.974V5.75014H240.666V0.0427246H212.668V37.7332H240.992V31.972H218.974Z" fill="white" />
      <path d="M273.781 37.7332H281.718L270.138 24.4876C276.227 23.1955 279.978 18.7264 279.978 12.4806C279.978 4.99633 274.649 0.0427246 266.496 0.0427246H248.663V37.7332H255.024V24.8645H262.745L273.781 37.7332ZM273.671 12.4806C273.671 16.6265 270.952 19.1033 266.441 19.1033H254.97V5.85782H266.441C270.952 5.85782 273.671 8.38848 273.671 12.4806Z" fill="white" />
      <path d="M305.241 18.5649L318.18 0.0427246H310.732L305.513 7.63467L301.109 14.1497L296.76 7.63467L291.542 0.0427246H284.04L296.923 18.5649L283.494 37.7332H291.053L296.706 29.6029L301.055 23.1955L305.351 29.6029L311.004 37.7332H318.669L305.241 18.5649Z" fill="white" />
      <path d="M358.366 0.0427246L343.905 18.2957L329.443 0.0427246H323.681V37.7332H330.042V10.7576L343.198 27.2875H344.557L357.767 10.7037V37.7332H364.074V0.0427246H358.366Z" fill="white" />
    </svg>
  );
}

const CHAIN_GLYPHS = {
  ethereum: (
    <>
      <circle cx="16" cy="16" r="16" fill="#627eea" />
      <path d="M16 5l6.8 11.3L16 20.4l-6.8-4.1z" fill="#fff" />
      <path d="M16 22l6.8-4.1L16 27.2l-6.8-9.3z" fill="#fff" opacity="0.75" />
    </>
  ),
  arbitrum: (
    <>
      <circle cx="16" cy="16" r="16" fill="#213147" />
      <path d="M16 5.5l9.1 5.25v10.5L16 26.5l-9.1-5.25v-10.5z" fill="none" stroke="#9dcced" strokeWidth="1.6" />
      <path d="M11 21l4.4-11h2.3l-4.4 11z" fill="#fff" />
      <path d="M17.3 15.6l1.2-3L22 21h-2.5z" fill="#28a0f0" />
    </>
  ),
  base: (
    <>
      <circle cx="16" cy="16" r="16" fill="#0052ff" />
      <path d="M16 25.5a9.5 9.5 0 100-19 9.5 9.5 0 00-9.45 8.6h12.5v1.8H6.55A9.5 9.5 0 0016 25.5z" fill="#fff" />
    </>
  ),
  solana: (
    <>
      <circle cx="16" cy="16" r="16" fill="#17131f" />
      <path d="M11.2 9h12.3l-2.7 3H8.5z" fill="#00ffa3" />
      <path d="M8.5 14.5h12.3l2.7 3H11.2z" fill="#6f9cf0" />
      <path d="M11.2 20h12.3l-2.7 3H8.5z" fill="#dc1fff" />
    </>
  ),
};

/** Decorative chain mark. The chain name is always written next to it. */
export function ChainIcon({ chain, size = 24 }) {
  return (
    <svg className="wxb-chain-icon" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      {CHAIN_GLYPHS[chain]}
    </svg>
  );
}

/** Verified-contract pill: label + shortened address, linking to the block explorer. */
export function ContractBadge({ label, address, explorer, pathPrefix = '/token/' }) {
  return (
    <a
      className="wxb-badge"
      href={explorer + pathPrefix + address}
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
