import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const rootDir = process.cwd();
const distDir = path.resolve(rootDir, 'dist');
const indexHtml = path.join(distDir, 'index.html');
const assetsDir = path.join(distDir, 'assets');

function fail(message) {
  console.error(`\n[ERROR] Build output verification failed: ${message}`);
  console.error('Run "bun run build" and verify it succeeds before running "npx wrangler deploy".\n');
  process.exit(1);
}

if (!fs.existsSync(distDir) || !fs.statSync(distDir).isDirectory()) {
  fail(`Missing build output directory: ${distDir}`);
}

if (!fs.existsSync(indexHtml) || !fs.statSync(indexHtml).isFile()) {
  fail(`Missing production entry point: ${indexHtml}`);
}

if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
  fail(`Missing compiled assets directory: ${assetsDir}`);
}

const assetEntries = fs.readdirSync(assetsDir);
if (assetEntries.length === 0) {
  fail(`Compiled assets directory is empty: ${assetsDir}`);
}

console.log(
  `[OK] Verified production build output at ${distDir} (index.html + ${assetEntries.length} asset files).`
);
