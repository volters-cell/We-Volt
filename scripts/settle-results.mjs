#!/usr/bin/env node
/*
 * Go over every vote on file and put right the majority it needed and, where
 * the result was worked out from the totals, the result: scripts/lib/
 * majority.mjs says how. New votes get the same treatment as they are imported
 * (fetch-plenary.mjs), so this has nothing to do unless the rules change.
 *
 *   node scripts/settle-results.mjs            write
 *   node scripts/settle-results.mjs --dry-run  only say
 */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { settle } from './lib/majority.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = path.join(ROOT, 'data/decisions');
const dry = process.argv.includes('--dry-run');

let changed = 0;
let turned = 0;
for (const name of (await readdir(DIR)).sort()) {
  if (!name.endsWith('.json') || name === 'index.json' || /^term-\d+\.json$/.test(name)) continue;
  const text = await readFile(path.join(DIR, name), 'utf8');
  const record = JSON.parse(text);
  const was = { rule: record.voteRule, result: record.outcome && record.outcome.result };
  if (!settle(record)) continue;
  changed += 1;
  if (was.result !== record.outcome.result) turned += 1;
  console.log(`${record.sourceId} ${record.date} ` +
    (was.result !== record.outcome.result ? `${was.result} -> ${record.outcome.result}, ` : '') +
    (was.rule !== record.voteRule ? `${was.rule} -> ${record.voteRule}, ` : '') +
    `${record.outcome.headline.replace(/ Result derived.*/, '')} ${record.title}`);
  if (!dry) await writeFile(path.join(DIR, name), JSON.stringify(record, null, 2) + '\n', 'utf8');
}
console.log(`${changed} record${changed === 1 ? '' : 's'} ${dry ? 'would change' : 'changed'}, ` +
  `${turned} of them with another result.`);
