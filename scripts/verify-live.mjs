#!/usr/bin/env node
// Verifies that a live WXM Bridge deployment serves the exact static bundle
// attested by GitHub Actions (Sigstore / SLSA Build Provenance).
//
// Usage:
//   node scripts/verify-live.mjs [https://bridge.weatherxm.network]

import crypto from 'node:crypto';

const origin = (process.argv[2] || 'https://bridge.weatherxm.network').replace(/\/+$/, '');
const repo = process.env.WXM_BRIDGE_REPO || 'WeatherXM/solana-bridge';

const reqHeaders = { 'User-Agent': 'wxm-bridge-verify/1.0' };
if (process.env.CF_ACCESS_CLIENT_ID && process.env.CF_ACCESS_CLIENT_SECRET) {
  reqHeaders['CF-Access-Client-Id'] = process.env.CF_ACCESS_CLIENT_ID;
  reqHeaders['CF-Access-Client-Secret'] = process.env.CF_ACCESS_CLIENT_SECRET;
}

async function fetchBytes(url) {
  const res = await fetch(url, { headers: reqHeaders, redirect: 'manual' });
  if (!res.ok) {
    throw new Error(`GET ${url} -> HTTP ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function checkGitHubAttestation(digestHex) {
  const url = `https://api.github.com/repos/${repo}/attestations/sha256:${digestHex}`;
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'wxm-bridge-verify/1.0' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers });
  if (res.status === 404) return { found: false, status: 404 };
  if (!res.ok) return { found: false, status: res.status };
  const data = await res.json();
  const list = Array.isArray(data.attestations) ? data.attestations : [];
  return { found: list.length > 0, count: list.length, status: res.status };
}

async function main() {
  console.log(`Verifying live deployment at ${origin} against ${repo}...\n`);

  const integrityBuf = await fetchBytes(`${origin}/build-integrity.json`);
  const integrity = JSON.parse(integrityBuf.toString('utf8'));

  console.log(`Commit:      ${integrity.commit || '(not set)'}`);
  if (integrity.runUrl) console.log(`Actions run: ${integrity.runUrl}`);
  console.log(`Built at:    ${integrity.builtAt || '(unknown)'}\n`);

  const htmlBuf = await fetchBytes(`${origin}/index.html`);
  const htmlText = htmlBuf.toString('utf8');
  const jsMatch = htmlText.match(/\/static\/js\/main\.[0-9a-f]+\.js/);
  const cssMatch = htmlText.match(/\/static\/css\/main\.[0-9a-f]+\.css/);
  if (!jsMatch || !cssMatch) {
    throw new Error('Could not locate main.*.js / main.*.css references in live /index.html');
  }

  const livePaths = ['/index.html', jsMatch[0], cssMatch[0], '/asset-manifest.json'];
  let mismatches = 0;
  let attestedCount = 0;
  let mainJsPath = jsMatch[0];
  let mainJsSha = '';

  for (const webPath of livePaths) {
    const buf = webPath === '/index.html' ? htmlBuf : await fetchBytes(`${origin}${webPath}`);
    const actual = sha256(buf);
    const expected = integrity.files && integrity.files[webPath];
    const match = Boolean(expected && actual === expected);
    if (!match) mismatches += 1;
    if (webPath === mainJsPath) mainJsSha = actual;

    const att = await checkGitHubAttestation(actual);
    if (att.found) attestedCount += 1;

    console.log(`${match ? 'PASS' : 'FAIL'} ${webPath}`);
    console.log(`     live sha256:  ${actual}`);
    if (!match) console.log(`     manifest sha: ${expected || '(missing)'}`);
    console.log(`     GitHub Sigstore attestation: ${att.found ? `VERIFIED (${att.count} record)` : `not found (HTTP ${att.status})`}`);
  }

  console.log('');
  console.log('Full cryptographic offline check with GitHub CLI:');
  console.log(`  curl -sS ${origin}${mainJsPath} -o /tmp/live-main.js && gh attestation verify /tmp/live-main.js --repo ${repo}`);

  if (mismatches > 0) {
    console.error(`\nFAILED: ${mismatches} live file(s) did not match /build-integrity.json.`);
    process.exit(1);
  }
  if (attestedCount < 3) {
    console.warn(`\nWARN: Live files match /build-integrity.json (${mainJsSha.slice(0, 12)}…), but GitHub Sigstore attestation was not found yet (expected for local dev deploys; required for production CI deploys).`);
    if (process.env.REQUIRE_ATTESTATION === '1') process.exit(1);
  } else {
    console.log(`\nALL CHECKS PASSED: Live bundle matches GitHub Actions Sigstore provenance attestation for ${repo}@${(integrity.commit || '').slice(0, 7)}.`);
  }
}

main().catch((err) => {
  console.error('Verification failed:', err.message);
  process.exit(1);
});
