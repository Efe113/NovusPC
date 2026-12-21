'use strict';

/**
 * Icon pack guard: `npm run check:icons`
 *
 * Verifies that the 500-entry pack is (a) exactly 500 rows, (b) every component
 * identifier is actually imported, (c) every imported lucide name exists in the
 * installed lucide-react, and (d) keys are unique. Catches the failure mode
 * where a renamed/removed lucide icon silently becomes `undefined` at runtime.
 */

const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', 'src', 'renderer', 'components', 'icons', 'novus-set.js');
const src = fs.readFileSync(FILE, 'utf8');

const importBlock = /import \{([\s\S]*?)\} from 'lucide-react';/.exec(src);
if (!importBlock) {
  console.error('FAIL: could not find the lucide-react import block');
  process.exit(1);
}
const imported = importBlock[1]
  .split(',')
  .map((token) => token.trim())
  .filter(Boolean);

const rowRe = /^\s*\['([a-z0-9-]+)',\s*([A-Za-z0-9_]+),\s*'([a-z]+)',\s*'([^']+)',\s*'([^']*)'\],\s*$/gm;
const rows = [];
for (let m = rowRe.exec(src); m; m = rowRe.exec(src)) {
  rows.push({ key: m[1], comp: m[2], group: m[3], label: m[4], keywords: m[5] });
}

const problems = [];
if (rows.length !== 500) problems.push(`row count is ${rows.length}, expected 500`);

const importedSet = new Set(imported);
const used = new Set();
for (const row of rows) {
  used.add(row.comp);
  if (!importedSet.has(row.comp)) problems.push(`${row.key}: <${row.comp}> used but not imported`);
}
for (const name of imported) {
  if (!used.has(name)) problems.push(`import ${name} is unused`);
}

const seen = new Map();
for (const row of rows) {
  if (seen.has(row.key)) problems.push(`duplicate key '${row.key}'`);
  seen.set(row.key, true);
  if (!row.label.trim()) problems.push(`${row.key}: empty label`);
}

(async () => {
  const lucide = await import('lucide-react');
  for (const row of rows) {
    if (!lucide[row.comp]) problems.push(`${row.key}: lucide-react has no '${row.comp}'`);
  }

  const groups = {};
  for (const row of rows) groups[row.group] = (groups[row.group] ?? 0) + 1;

  console.log(`rows=${rows.length} imports=${imported.length} groups=${Object.keys(groups).length}`);
  console.log(`per group: ${Object.entries(groups).map(([g, n]) => `${g}=${n}`).join(' ')}`);
  if (problems.length) {
    console.error(`FAIL (${problems.length}):`);
    for (const problem of problems) console.error(` - ${problem}`);
    process.exit(1);
  }
  console.log('PASS: icon pack is consistent');
})();
