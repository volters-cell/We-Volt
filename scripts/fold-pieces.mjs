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
 * The importer would not make the second one today, so it goes. The same where a
 * text has nothing but pieces: one card, for the last of them. Nothing is lost
 * that the portal does not hold: --ids imports any roll-call by its number.
 *
 * Somebody may have shared the card that goes. data/reference/moved.json says
 * which vote stands for its text now, and its old link leads there.
 *
 * And the number of roll-calls the text took that day belongs to the one vote
 * that stands for it (standsFor, vote-types.mjs): to the adoption of a law, not
 * to the request made before it.
 */
import { readdir, readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { textOf } from './lib/voted-text.mjs';
import { isPiece, standsFor, voteLabel } from './lib/vote-types.mjs';

/* Which records go, and how many roll-calls the ones that stay then count,
   where that is another number than before. */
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
  const moved = new Map();
  const counted = new Map();
  byText.forEach(function (members) {
    const said = function (record) { return voteLabel(record) || record.title; };
    const pieces = members.filter(function (record) { return isPiece(said(record)); });
    const whole = members.filter(function (record) { return !pieces.includes(record); });
    if (members.length < 2) return;
    // Nothing but pieces: the last of them stands for the text, and once.
    const stay = whole.length ? whole : [standsFor(pieces.map(function (record) {
      return { label: said(record), number: record.sourceId, record: record };
    })).record];
    const many = Math.max(...members.map(function (record) { return Number(record.rollCalls) || 1; }));
    const one = standsFor(stay.map(function (record) {
      return { label: said(record), number: record.sourceId, record: record };
    })).record;
    pieces.filter(function (record) { return !stay.includes(record); }).forEach(function (record) {
      away.push(record);
      moved.set(String(record.sourceId), String(one.sourceId));
    });
    stay.forEach(function (record) {
      const count = record === one ? many : 1;
      if (count !== (Number(record.rollCalls) || 1)) counted.set(record, count);
    });
  });
  return { away, moved, counted };
}

/* Where each address that has gone leads, always straight to a vote on file. */
export function forwarded(before, moved, held) {
  const all = new Map([...Object.entries(before), ...moved]);
  const out = {};
  [...all.keys()].sort().forEach(function (old) {
    let to = all.get(old);
    for (const seen = new Set([old]); !held.has(to) && all.has(to) && !seen.has(to); to = all.get(to)) seen.add(to);
    if (!held.has(old) && held.has(to)) out[old] = to;
  });
  return out;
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
  const { away, moved, counted } = folded([...files.keys()]);
  for (const record of away) {
    console.log(`${DRY ? 'would fold' : 'folded'} ${record.sourceId} ${record.date} ${voteLabel(record).slice(0, 110)}`);
    if (!DRY) await unlink(path.join(DIR, files.get(record)));
  }
  for (const [record, many] of counted) {
    if (DRY) continue;
    record.rollCalls = many;
    await writeFile(path.join(DIR, files.get(record)), JSON.stringify(record, null, 2) + '\n', 'utf8');
  }
  if (!DRY) {
    const MOVED = path.join(ROOT, 'data/reference/moved.json');
    const before = JSON.parse(await readFile(MOVED, 'utf8').catch(function () { return '{}'; }));
    const held = new Set([...files.keys()].filter(function (record) { return !away.includes(record); })
      .map(function (record) { return String(record.sourceId); }));
    await writeFile(MOVED, JSON.stringify(forwarded(before, moved, held), null, 1) + '\n', 'utf8');
  }
  console.log(`${files.size} votes on file, ${away.length} on a piece of a text that has another card that day; ` +
    `${counted.size} with another number of roll-calls.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
}
