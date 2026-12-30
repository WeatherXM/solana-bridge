# WXM Bridge

Official all-chains web bridge for moving **WXM** 1:1 across **Ethereum**, **Arbitrum**, **Base**, and **Solana**.

- **Live App:** [bridge.weatherxm.network](https://bridge.weatherxm.network)
- **Build Attestations:** [GitHub Sigstore / SLSA Provenance](https://github.com/WeatherXM/wxm-bridge/attestations)
- **CI / Deploy Workflow:** [`.github/workflows/ci-deploy.yml`](.github/workflows/ci-deploy.yml)

---

## What It Looks Like

### Arbitrum ↔ Base (1:1 Wormhole Token Bridge)
Send WXM on Arbitrum and claim the exact same amount on Base (or vice versa) in ~15–20 minutes, with built-in transfer recovery by tx hash or shareable resume link (`?tx=0x...`).

![Arbitrum to Base WXM Bridge](docs/screenshots/arbitrum-base.png)

### Ethereum ↔ Base (2-Step Guided Route) & Ethereum ↔ Solana (Wormhole NTT)
Because Base WXM is the Wormhole-wrapped representation of **Arbitrum** WXM, moving between Ethereum and Base routes safely via Arbitrum (1:1, avoiding cross-chain swap slippage and wrong wrapped tokens). Ethereum ↔ Solana uses the embedded Wormhole Connect NTT flow.

| Ethereum ↔ Base (2-step guide) | Ethereum ↔ Solana (Wormhole NTT) |
| --- | --- |
| ![Ethereum to Base 2-step guide](docs/screenshots/ethereum-base.png) | ![Ethereum to Solana Wormhole NTT](docs/screenshots/ethereum-solana.png) |

---

## Domains & Routes

| Domain | Behaviour |
| --- | --- |
| `https://bridge.weatherxm.network` | Canonical production app (defaults to **Arbitrum ↔ Base**) |
| `https://bridge-solana.weatherxm.network` | `301` redirect → `https://bridge.weatherxm.network/#ethereum-solana` (`/rpc/*` kept active temporarily for open tabs) |
| `https://bridge.weatherxm.net` | `301` redirect → `https://bridge.weatherxm.network` |

Any tab can be deep-linked via hash: `#arbitrum-base`, `#ethereum-solana` (or `#solana`), `#ethereum-arbitrum`, `#ethereum-base`.

| Tab | Protocol / Mechanism | Source |
| --- | --- | --- |
| **Arbitrum ↔ Base** | Wormhole Token Bridge (WTT), both directions | `src/wtt/*`, `src/components/WttBridge.js`, `src/components/TransferItem.js` |
| **Ethereum ↔ Solana** | Wormhole NTT via Wormhole Connect (lazy-loaded) | `src/components/SolanaBridge.js` |
| **Ethereum ↔ Arbitrum** | Pre-filled hand-off to the official Arbitrum Native Bridge | `src/components/HandoffCards.js` |
| **Ethereum ↔ Base** | 2-step guided route (Ethereum → Arbitrum → Base) | `src/components/HandoffCards.js` |

---

## Verifiable Deployments & Sigstore Attestation

With a crypto bridge UI, users shouldn't have to take anyone's word that the website serves the exact open-source code in GitHub.

Production deployments to `bridge.weatherxm.network` run **exclusively** through [`.github/workflows/ci-deploy.yml`](.github/workflows/ci-deploy.yml) — direct dashboard auto-builds are disabled:

1. **Clean CI Build:** Every push to `main` installs from the locked `package-lock.json`, runs all Jest + Worker tests, and builds fresh from `src/` with `GENERATE_SOURCEMAP=false`.
2. **Integrity Manifest:** `scripts/generate-integrity.mjs` hashes `index.html`, `main.<hash>.js`, `main.<hash>.css`, `asset-manifest.json`, `_headers`, and `worker/index.js` into `/build-integrity.json` and embeds the commit SHA + run ID into the page footer (`Build <sha> · Verify build`).
3. **Cryptographic Signing (Sigstore / SLSA):** `actions/attest-build-provenance@v4` issues a publicly auditable **Sigstore / SLSA Build Provenance Attestation** signed by GitHub's OIDC identity, binding the exact SHA-256 digests of the build outputs to the exact commit and workflow run in `WeatherXM/wxm-bridge`.
4. **Attested-Only Deploy & Post-Deploy Audit:** The deploy job downloads that exact attested artifact, deploys it to Cloudflare Workers, and automatically runs `REQUIRE_ATTESTATION=1 node scripts/verify-live.mjs` to confirm the live bytes on `bridge.weatherxm.network` match the signed attestation.

### Verify the Live Site Yourself

**Option 1 — One-command automatic check (Node 18+, zero dependencies):**
```sh
npm run verify:live
```
Audits live HTML for unexpected script/stylesheet injections, hashes the live JS/CSS/manifest bytes, and checks them against GitHub's public Sigstore attestation API.

**Option 2 — Offline cryptographic check with GitHub CLI:**
```sh
MAIN_JS=$(curl -sS https://bridge.weatherxm.network/ | grep -oE '/static/js/main\.[0-9a-f]+\.js' | head -n1)
curl -sS "https://bridge.weatherxm.network${MAIN_JS}" -o /tmp/live-main.js
gh attestation verify /tmp/live-main.js --repo WeatherXM/wxm-bridge
```

**Option 3 — Run locally with zero host trust:**
```sh
git clone https://github.com/WeatherXM/wxm-bridge.git && cd wxm-bridge
npm ci && npm start
```

---

## Pinned Mainnet Contracts

All EVM addresses live in `src/wtt/constants.js` and are deeply frozen at runtime.

| Contract | Arbitrum One (`42161` / WH `23`) | Base (`8453` / WH `30`) |
| --- | --- | --- |
| **WXM Token** | `0xB6093B61544572Ab42A0E43AF08aBaFD41bf25A6` | `0xf4BDD7042f4Ea505838C2d432C787bEB9F603274` |
| **Wormhole Token Bridge** | `0x0b2402144Bb366A632D14B83F244D2e0e21bD39c` | `0x8d2de8d2f73F1F4cAB472AC9A881C9b123C79627` |
| **Wormhole Core** | `0xa5f208e072434bC67592E4C49C1B991BA79BCA46` | `0xbebdb6C8ddC678FfA9f8748f85C815C556Dd8ac6` |

- **Ethereum WXM:** `0xde654f497A563dd7A121c176a125dD2F11F13a83`
- **Solana WXM:** `wxmJYe17a2oGJZJ1wDe6ZyRKUKmrLj2pJsavEdTVhPP`

Verify every pinned constant live against mainnet (read-only, no keys needed):
```sh
npm run verify:onchain
```

---

## Arbitrum ↔ Base Flow & Safety Model

1. Connects via the browser's injected EIP-1193 wallet (`window.ethereum`: MetaMask, Rabby, Ledger via either).
2. Checks that the connected address is a standard **EOA** on both Arbitrum and Base (blocking smart-contract wallets like Safe in v1 so funds can't be sent to an undeployed address on the destination chain).
3. Requests an **exact-amount** ERC-20 `approve(tokenBridge, amount)` (skipped when allowance already covers it).
4. Submits `transferTokens(...)` with the live `wormhole().messageFee()` and saves the source tx hash locally.
5. Polls Wormholescan for the guardian-signed VAA (~15–20 min), then submits `completeTransfer(vaa)` on the destination chain.

**Recovery:** If you close the tab or switch devices before Step 2, open your shareable resume link (`https://bridge.weatherxm.network/#arbitrum-base?tx=0x...`) or paste the source tx hash into **Find it**. The app reconstructs everything directly from on-chain receipts and Wormholescan — nothing in `localStorage` is trusted for claiming.

**Key invariants (unit-tested in `src/wtt/wtt.test.js`):**
- `to` is always a pinned contract built by `src/wtt/guards.js`; `sendGuardedTransaction` re-verifies wallet chain ID and account immediately before signing.
- VAAs are validated against pinned emitter, Arbitrum-origin WXM, destination chain, zero relayer fee, and exact sequence from the source receipt.
- Amounts use `BigInt` only; inputs with more than 8 decimals (Wormhole Token Bridge wire precision) are rejected rather than silently rounded.

---

## Cloudflare Worker RPC Proxy (`worker/index.js`)

Serves static assets with anti-framing/security headers (`X-Frame-Options: DENY`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`) and proxies JSON-RPC so Alchemy credentials never touch the browser.

| Route | Upstream | Allowed Methods |
| --- | --- | --- |
| `/rpc/ethereum` | Alchemy Ethereum | Read + `eth_sendRawTransaction` (Wormhole Connect) |
| `/rpc/solana` | Alchemy Solana | Read + `sendTransaction` (Wormhole Connect) |
| `/rpc/arbitrum`, `/rpc/base` | Alchemy Arbitrum / Base | **Read-only** (no broadcast, no `eth_getLogs`; falls back to public RPCs if unavailable) |
| `/rpc/health` | — | Reports upstream configuration status without leaking keys |

Protected by origin allowlist, per-chain method allowlist, UTF-8 64 KB payload cap, 25-item batch cap, sanitized upstream error responses, and per-IP `RPC_RATE_LIMITER` binding (`wrangler.toml`).

---

## Local Development

```sh
npm ci
npm start              # React dev server on :3001
npm test               # Jest unit tests (src/) + node:test Worker tests (worker/)
npm run verify:onchain # Read-only live checks against Arbitrum & Base mainnet
npm run verify:live    # Verify live bridge.weatherxm.network against GitHub Sigstore
npm run build:app      # Rebuild ./build locally
npx wrangler dev       # Run Worker + ./build locally (put secrets in .dev.vars)
```
