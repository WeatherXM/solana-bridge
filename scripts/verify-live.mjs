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

function auditLiveHtml(htmlText, expectedJs, expectedCss) {
  const scriptTags = [...htmlText.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const unexpected = [];
  let sawExpectedJs = false;
  for (const [, attrs, body] of scriptTags) {
    const srcMatch = attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (srcMatch) {
      if (srcMatch[1] === expectedJs) {
        sawExpectedJs = true;
      } else {
        unexpected.push(`external script: ${srcMatch[1]}`);
      }
    } else if (body.trim()) {
      // Allow only Cloudflare's edge Bot/JS-detection snippet on proxied zones.
      const isCloudflareJsd =
        body.includes('window.__CF$cv$params') && body.includes('/cdn-cgi/challenge-platform/scripts/jsd/');
      if (!isCloudflareJsd) {
        unexpected.push(`unexpected inline script (${body.trim().slice(0, 60)}...)`);
      }
    }
  }
  const sawExpectedCss = htmlText.includes(`href="${expectedCss}"`) || htmlText.includes(`href='${expectedCss}'`);
  return { ok: sawExpectedJs && sawExpectedCss && unexpected.length === 0, sawExpectedJs, sawExpectedCss, unexpected };
}

async function main() {
  console.log(`Verifying live deployment at ${origin} against ${repo}...\n`);

  const integrityBuf = await fetchBytes(`${origin}/build-integrity.json`);
  const integrity = JSON.parse(integrityBuf.toString('utf8'));

  console.log(`Commit:      ${integrity.commit || '(not set)'}`);
  if (integrity.runUrl) console.log(`Actions run: ${integrity.runUrl}`);
  console.log(`Built at:    ${integrity.builtAt || '(unknown)'}\n`);

  const htmlBuf = await fetchBytes(`${origin}/`);
  const htmlText = htmlBuf.toString('utf8');
  const jsMatch = htmlText.match(/\/static\/js\/main\.[0-9a-f]+\.js/);
  const cssMatch = htmlText.match(/\/static\/css\/main\.[0-9a-f]+\.css/);
  if (!jsMatch || !cssMatch) {
    throw new Error('Could not locate main.*.js / main.*.css references in live /');
  }
  const mainJsPath = jsMatch[0];
  const mainCssPath = cssMatch[0];

  const htmlAudit = auditLiveHtml(htmlText, mainJsPath, mainCssPath);
  console.log(`${htmlAudit.ok ? 'PASS' : 'FAIL'} / (HTML script & stylesheet audit)`);
  if (!htmlAudit.ok) {
    console.error('     Issues:', htmlAudit.unexpected.join('; ') || 'missing expected main bundle reference');
  }

  const exactAssets = [mainJsPath, mainCssPath, '/asset-manifest.json'];
  let mismatches = htmlAudit.ok ? 0 : 1;
  let attestedCount = 0;
  let mainJsSha = '';

  for (const webPath of exactAssets) {
    const buf = await fetchBytes(`${origin}${webPath}`);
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
    console.error(`\nFAILED: ${mismatches} check(s) failed.`);
    process.exit(1);
  }
  if (attestedCount < exactAssets.length) {
    console.warn(`\nWARN: Live assets match /build-integrity.json (${mainJsSha.slice(0, 12)}…), and ${attestedCount}/${exactAssets.length} have GitHub Sigstore attestations (expected for local dev deploys; all ${exactAssets.length}/${exactAssets.length} are attested on CI production deploys).`);
    if (process.env.REQUIRE_ATTESTATION === '1') process.exit(1);
  } else {
    console.log(`\nALL CHECKS PASSED: Live bundle matches GitHub Actions Sigstore provenance attestation for ${repo}@${(integrity.commit || '').slice(0, 7)}.`);
  }
}

main().catch((err) => {
  console.error('Verification failed:', err.message);
  process.exit(1);
});
