#!/usr/bin/env node
// Generates build/build-integrity.json with SHA-256 checksums for every key
// deployed file so anyone can verify the live site against GitHub Actions
// build provenance attestations.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const buildDir = path.join(repoRoot, 'build');
const manifestPath = path.join(buildDir, 'asset-manifest.json');

if (!fs.existsSync(manifestPath)) {
  console.error('Missing build/asset-manifest.json — run npm run build:app first.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const mainJs = manifest.files['main.js'];
const mainCss = manifest.files['main.css'];

if (!mainJs || !mainCss) {
  console.error('Unexpected asset-manifest.json: missing main.js or main.css');
  process.exit(1);
}

function sha256File(absPath) {
  const buf = fs.readFileSync(absPath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const repo = process.env.GITHUB_REPOSITORY || 'WeatherXM/solana-bridge';
const commit = process.env.REACT_APP_COMMIT_SHA || process.env.GITHUB_SHA || '';
const runId = process.env.REACT_APP_RUN_ID || process.env.GITHUB_RUN_ID || '';

const targets = [
  ['/index.html', path.join(buildDir, 'index.html')],
  [mainJs, path.join(buildDir, mainJs.replace(/^\//, ''))],
  [mainCss, path.join(buildDir, mainCss.replace(/^\//, ''))],
  ['/asset-manifest.json', manifestPath],
  ['/_headers', path.join(buildDir, '_headers')],
];

const files = {};
for (const [webPath, absPath] of targets) {
  if (!fs.existsSync(absPath)) {
    console.error('Missing expected build file:', absPath);
    process.exit(1);
  }
  files[webPath] = sha256File(absPath);
}

const workerPath = path.join(repoRoot, 'worker', 'index.js');
const workerSha256 = fs.existsSync(workerPath) ? sha256File(workerPath) : null;

const integrity = {
  schema: 'wxm-bridge-integrity-v1',
  repo,
  commit: commit || null,
  runId: runId || null,
  commitUrl: commit ? `https://github.com/${repo}/commit/${commit}` : null,
  runUrl: runId ? `https://github.com/${repo}/actions/runs/${runId}` : null,
  attestationsUrl: `https://github.com/${repo}/attestations`,
  builtAt: new Date().toISOString(),
  files,
  workerSha256,
};

const outPath = path.join(buildDir, 'build-integrity.json');
fs.writeFileSync(outPath, JSON.stringify(integrity, null, 2) + '\n');
console.log('Wrote', outPath);
for (const [k, v] of Object.entries(files)) {
  console.log(`  ${v}  ${k}`);
}
if (workerSha256) console.log(`  ${workerSha256}  worker/index.js`);
