#!/usr/bin/env node
/*
 * One card per text and day: put a vote on an amendment or a paragraph away
 * where the vote on the text itself is on file.
 *
 *   node scripts/fold-pieces.mjs --dry-run
 *   node scripts/fold-pieces.mjs
 *
 * A text whose only roll-calls of a day are on amendments is shown by the last
 * of them, marked as what it is (oneVotePerText, fetch-plenary.mjs). Where the
 * text's own vote comes on file later, because the portal had not published it
 * yet, or because its label was not understood, the two stand side by side:
 * "Psychosocial risks, stress and mental health at work" adopted, and beside
 * it recommendation 16, part 3 of its annex, one of seventeen, adopted too.
 *
 * The importer would not make the second one today, so it goes, and the number
 * of roll-calls it counted passes to the text's own vote. Nothing is lost that
 * the portal does not hold: --ids imports any roll-call by its number.
 */
import { readdir, readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { textOf } from './lib/voted-text.mjs';
import { isPiece, voteLabel } from './lib/vote-types.mjs';

/* Which records go, and what their text's own votes then count. */
export function folded(records) {
  const byText = new Map();
  records.forEach(function (record) {
    const text = textOf(record);
    if (!text) return;
    const key = `${record.date} ${text}`;
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(record);
  });
  const away = [];
  const counted = new Map();
  byText.forEach(function (members) {
    const pieces = members.filter(function (record) { return isPiece(voteLabel(record) || record.title); });
    const whole = members.filter(function (record) { return !pieces.includes(record); });
    if (!pieces.length || !whole.length) return;
    away.push(...pieces);
    const many = Math.max(...members.map(function (record) { return Number(record.rollCalls) || 1; }));
    // On the last of them, which is the one the importer counts on.
    const last = whole.sort(function (a, b) { return Number(a.sourceId) - Number(b.sourceId); })[whole.length - 1];
    if (many > (Number(last.rollCalls) || 1)) counted.set(last, many);
  });
  return { away, counted };
}

async function main() {
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const DIR = path.join(ROOT, 'data/decisions');
  const DRY = process.argv.includes('--dry-run');

  const files = new Map();
  for (const name of await readdir(DIR)) {
    if (!name.endsWith('.json') || name === 'index.json' || /^term-\d+\.json$/.test(name)) continue;
    files.set(JSON.parse(await readFile(path.join(DIR, name), 'utf8')), name);
  }
  const { away, counted } = folded([...files.keys()]);
  for (const record of away) {
    console.log(`${DRY ? 'would fold' : 'folded'} ${record.sourceId} ${record.date} ${voteLabel(record).slice(0, 110)}`);
    if (!DRY) await unlink(path.join(DIR, files.get(record)));
  }
  for (const [record, many] of counted) {
    if (DRY) continue;
    record.rollCalls = many;
    await writeFile(path.join(DIR, files.get(record)), JSON.stringify(record, null, 2) + '\n', 'utf8');
  }
  console.log(`${files.size} votes on file, ${away.length} on a piece of a text whose own vote of that day is there too.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
}
