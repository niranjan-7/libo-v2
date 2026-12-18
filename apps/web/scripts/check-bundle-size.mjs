// Fails the build if the JavaScript a first visit downloads grows past its budget.
// The entry chunk (and anything it imports up front) is what a slow phone waits on
// before showing anything; screens loaded on demand have a looser per-file budget.
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const BUDGET_INITIAL_GZIP_KB = Number(process.env.BUDGET_INITIAL_GZIP_KB ?? 120);
const BUDGET_LAZY_CHUNK_GZIP_KB = Number(process.env.BUDGET_LAZY_CHUNK_GZIP_KB ?? 125);

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const initial = new Set(
  [...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map((m) => m[1]),
);
const gz = (file) => gzipSync(readFileSync(join(dist, 'assets', file))).length / 1024;

let failed = false;
let initialKb = 0;
const rows = [];
for (const file of readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'))) {
  const kb = gz(file);
  const isInitial = initial.has(file);
  if (isInitial) initialKb += kb;
  else if (kb > BUDGET_LAZY_CHUNK_GZIP_KB) {
    failed = true;
    rows.push(`  OVER  ${file}: ${kb.toFixed(1)} KB gzip (lazy chunk budget ${BUDGET_LAZY_CHUNK_GZIP_KB} KB)`);
  }
}
console.log(`Initial JavaScript: ${initialKb.toFixed(1)} KB gzip (budget ${BUDGET_INITIAL_GZIP_KB} KB) [${[...initial].join(', ')}]`);
if (initialKb > BUDGET_INITIAL_GZIP_KB) {
  failed = true;
  rows.push(`  OVER  initial JavaScript is ${initialKb.toFixed(1)} KB gzip; move a screen or library behind a lazy import.`);
}
rows.forEach((r) => console.log(r));
if (failed) process.exit(1);
console.log('Bundle size OK.');
