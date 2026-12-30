# WXM Bridge (All-Chains)

One UI for moving WXM between Ethereum, Arbitrum, Base and Solana.
Served by a single Cloudflare Worker on two hostnames:

| Hostname | Opens on |
| --- | --- |
| `bridge.weatherxm.network` | Arbitrum ↔ Base |
| `bridge-solana.weatherxm.network` | Ethereum ↔ Solana (legacy URL, unchanged behaviour) |

Any tab can be deep-linked with a hash: `#arbitrum-base`, `#ethereum-solana` (or `#solana`),
`#ethereum-arbitrum`, `#ethereum-base`.

## Routes

| Tab | Mechanism | Implemented in |
| --- | --- | --- |
| Arbitrum ↔ Base | Wormhole Token Bridge (WTT), both directions | `src/wtt/*`, `src/components/WttBridge.js`, `TransferItem.js` |
| Ethereum ↔ Solana | Wormhole NTT via Wormhole Connect | `src/components/SolanaBridge.js` (the original app, lazy-loaded) |
| Ethereum ↔ Arbitrum | Hand-off to the Arbitrum Native Bridge, WXM pre-selected | `src/components/HandoffCards.js` |
| Ethereum ↔ Base | 2-step guide (Ethereum → Arbitrum → Base) | `src/components/HandoffCards.js` |

## Pinned contracts

All addresses live in `src/wtt/constants.js` and are frozen at runtime.

| | Arbitrum One | Base |
| --- | --- | --- |
| EVM chain id / Wormhole chain id | 42161 / 23 | 8453 / 30 |
| WXM | `0xB6093B61544572Ab42A0E43AF08aBaFD41bf25A6` | `0xf4BDD7042f4Ea505838C2d432C787bEB9F603274` |
| Wormhole Token Bridge | `0x0b2402144Bb366A632D14B83F244D2e0e21bD39c` | `0x8d2de8d2f73F1F4cAB472AC9A881C9b123C79627` |
| Wormhole Core | `0xa5f208e072434bC67592E4C49C1B991BA79BCA46` | `0xbebdb6C8ddC678FfA9f8748f85C815C556Dd8ac6` |

Ethereum WXM `0xde654f497A563dd7A121c176a125dD2F11F13a83` · Solana WXM `wxmJYe17a2oGJZJ1wDe6ZyRKUKmrLj2pJsavEdTVhPP`.

Base WXM is the Wormhole-wrapped form of **Arbitrum** WXM (`wrappedAsset(23, bytes32(Arbitrum WXM))`).
Arbitrum → Base locks on Arbitrum and mints on Base; Base → Arbitrum burns on Base and unlocks on Arbitrum.

Re-check every constant against live mainnet (read-only, no keys):

```sh
npm run verify:onchain
```

## How the Arbitrum ↔ Base flow works

1. Wallet connects through the injected EIP-1193 provider (`window.ethereum`): MetaMask, Rabby, Ledger via either.
2. `approve(tokenBridge, amount)` for the **exact** amount (skipped if the allowance already covers it).
3. `transferTokens(wxm, amount, recipientChain, bytes32(recipient), 0, nonce)` with `msg.value = wormhole().messageFee()` read live.
4. The source tx hash is saved to `localStorage` immediately, then Wormholescan is polled for the signed VAA.
5. `completeTransfer(vaa)` on the destination chain, one click.

**Resume / claim by tx hash:** paste any Arbitrum or Base source tx hash. The app finds the receipt on-chain,
reads the Wormhole sequence from the Core contract's log, fetches the VAA and offers the claim. Nothing
needed for the claim is trusted from `localStorage`.

Safety properties (covered by `src/wtt/wtt.test.js`):

- Transactions are only built by `src/wtt/guards.js` from a chain key; `to` is always a pinned contract.
- `sendGuardedTransaction` re-reads the wallet chain id and account right before signing and refuses on mismatch.
- A VAA is only submitted if it was emitted by the pinned source Token Bridge, carries Arbitrum-origin WXM,
  targets the other chain, has no relayer fee, and matches the sequence from the source receipt.
- Amounts are parsed with BigInt only; more than 8 decimals (the Token Bridge wire precision) is rejected, not rounded.
- Recipient is always the connected wallet.

## Worker (`worker/index.js`)

Serves the static build and proxies JSON-RPC so the Alchemy key never reaches the browser.

| Route | Upstream | Methods |
| --- | --- | --- |
| `/rpc/ethereum` | Alchemy Ethereum | read + `eth_sendRawTransaction` (used by Wormhole Connect) |
| `/rpc/solana` | Alchemy Solana | read + `sendTransaction` (used by Wormhole Connect) |
| `/rpc/arbitrum`, `/rpc/base` | Alchemy Arbitrum / Base | **read-only** (6 methods; no broadcast, no `eth_getLogs`) |
| `/rpc/health` | none | reports which upstreams are configured |

Origin allowlist, method allowlist, 64 KB body cap and a 25-item batch cap apply to every route.
Secrets: `ALCHEMY_API_KEY`, or per-chain `ALCHEMY_{ETH,SOL,ARB,BASE}_RPC_URL`. The Alchemy app must have
Arbitrum and Base enabled. If the proxy is unavailable for those two chains, the UI falls back to the public
RPCs for reads. An optional `RPC_RATE_LIMITER` binding enables per-IP rate limiting (see `wrangler.toml`).

## Develop

```sh
npm ci
npm start              # CRA dev server on :3001 (RPC proxy routes need `wrangler dev`)
npm test               # Jest unit tests (src/) + node:test Worker tests (worker/)
npm run verify:onchain # read-only live checks against Arbitrum and Base
npm run build:app      # rebuild ./build
npx wrangler dev       # Worker + ./build locally; put RPC URLs in .dev.vars (gitignored)
npx wrangler deploy --dry-run
```

`./build` is committed and is what gets deployed (`npm run build` is intentionally a no-op), so run
`npm run build:app` and commit the result whenever `src/` or `public/` changes.

## Verify the live site (Build Provenance)

Production deployments are built from clean `src/` inside public GitHub Actions
(`.github/workflows/ci-deploy.yml`) and cryptographically signed with
[GitHub Build Provenance Attestations (Sigstore / SLSA)](https://github.com/WeatherXM/solana-bridge/attestations).

Anyone can verify that the JavaScript and HTML served by `https://bridge.weatherxm.network` match the
exact source code in this repository:

### Option 1 — Automatic verifier (Node 18+, zero dependencies)

```sh
npm run verify:live
```

This downloads `/build-integrity.json`, `/index.html`, the active `main.<hash>.js`, and `main.<hash>.css`,
computes their SHA-256 locally, and confirms the matching GitHub Sigstore attestation.

### Option 2 — Independent cryptographic verification with GitHub CLI

```sh
# 1. Fetch the live JS bundle referenced by index.html
MAIN_JS=$(curl -sS https://bridge.weatherxm.network/ | grep -oE '/static/js/main\.[0-9a-f]+\.js' | head -n1)
curl -sS "https://bridge.weatherxm.network${MAIN_JS}" -o /tmp/live-main.js

# 2. Verify its Sigstore/SLSA provenance directly against WeatherXM/solana-bridge
gh attestation verify /tmp/live-main.js --repo WeatherXM/solana-bridge
```

### Option 3 — Run locally (zero host trust)

Because the Arbitrum ↔ Base bridge works against public RPCs and Wormholescan without any backend,
you can also run it directly from source on your own machine:

```sh
git clone https://github.com/WeatherXM/solana-bridge.git && cd solana-bridge
npm ci && npm start
```
