#!/usr/bin/env node
/*
 * Is there a shorter or an English name for a vote than the one it has?
 *
 * Two kinds of title still read badly. Some 350 votes carry a document's
 * formal name — "Amending Regulations (EC) No 561/2006, (EU) 2018/858 … as
 * regards the simplification of technical requirements and testing procedures
 * for motor vehicles …" — because on the day they were imported the vote
 * item's short name existed in French alone. And a few hundred of 2019-2021
 * are French, or are nothing but a filing reference.
 *
 * So this asks, for a spread of sittings, what the portal says today: the
 * vote item's label and the languages it is in, what the item is linked to,
 * and the title of the document the vote names in its own label.
 *
 * Reads and prints. Writes nothing.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { get, getAll, english, englishOnly, lastSegment, isRollCall, documentTitle } from './lib/portal.mjs';
import { looksEnglish } from './lib/titles.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = 'data/decisions';
const DAYS = (process.argv[2] || ['2026-12-15', '2026-12-17', '2026-11-25', '2026-10-07', '2026-09-16',
  '2026-03-11', '2025-10-08', '2024-04-10', '2023-07-11', '2021-04-28', '2020-12-18', '2020-11-26',
  '2020-05-13', '2019-11-28'].join(',')).split(',');

const CODE = /((?:RC-)?[A-Z]{1,3}\d{1,2}[-\u2011]\d{4}\/\d{4})/;
const languages = (value) => !value ? 'none'
  : typeof value === 'string' ? 'plain text' : Object.keys(value).length + ' languages' + (value.en ? ', English' : ', NO ENGLISH: ' + Object.keys(value).slice(0, 6).join(' '));

const files = (await readdir(path.join(ROOT, DIR)))
  .filter((n) => n.endsWith('.json') && n !== 'index.json' && !/^term-\d+\.json$/.test(n));

for (const day of DAYS) {
  const held = [];
  for (const name of files.filter((n) => n.startsWith('ep-' + day))) {
    held.push(JSON.parse(await readFile(path.join(ROOT, DIR, name), 'utf8')));
  }
  const decisions = (await getAll(`/meetings/MTG-PL-${day}/decisions`, {}, 500)).filter(isRollCall);
  let items = [];
  try { items = await getAll(`/meetings/MTG-PL-${day}/vote-results`, {}, 500); } catch (error) { console.log(day, 'items:', error.message); }
  const byId = new Map();
  items.forEach((item) => byId.set(String(item.activity_id || lastSegment(item.id)), item));
  const withEnglish = items.filter((item) => englishOnly(item.activity_label)).length;
  console.log(`\n=== ${day}: ${held.length} on file, ${decisions.length} roll-calls, ${items.length} items, ${withEnglish} with an English name`);

  const poor = held.filter((r) => !looksEnglish(r.title) || r.title.length > 110 || CODE.test(r.title));
  let shown = 0;
  for (const record of poor) {
    if (shown >= 14) break;
    shown += 1;
    const decision = decisions.find((d) => String(d.notation_votingId || lastSegment(d.activity_id)) === String(record.sourceId));
    const item = decision && [].concat(decision.inverse_consists_of || [])
      .map((e) => (typeof e === 'string' ? e : (e && e.id) || ''))
      .map((id) => byId.get(lastSegment(id))).find(Boolean);
    console.log(`-- ${record.sourceId} [${record.title.length}] ${record.title.slice(0, 120)}`);
    console.log(`   decision: ${decision ? languages(decision.activity_label) + ' :: ' + english(decision.activity_label).slice(0, 130) : 'NOT FOUND'}`);
    if (item) {
      console.log(`   item: ${languages(item.activity_label)} :: ${(englishOnly(item.activity_label) || english(item.activity_label)).slice(0, 170)}`);
      console.log(`   item links: ${JSON.stringify([].concat(item.based_on_a_realization_of || []).map((e) => typeof e === 'string' ? e : e && e.id)).slice(0, 160)}`);
      if (shown <= 2) console.log(`   item keys: ${Object.keys(item).join(' ')}`);
    } else {
      console.log(`   item: none; the decision names ${JSON.stringify(decision && decision.inverse_consists_of || null).slice(0, 120)}`);
      if (decision && shown <= 2) console.log(`   decision keys: ${Object.keys(decision).filter((k) => !/voter/.test(k)).join(' ')}`);
    }
    const code = (CODE.exec(String(record.document || '')) || CODE.exec(record.subtitle) || CODE.exec(record.title) || [])[1];
    if (code) {
      const clean = code.replace(/\u2011/g, '-');
      const own = await documentTitle(clean);
      const plain = own || !/^RC-/.test(clean) ? null : await documentTitle(clean.replace(/^RC-/, ''));
      console.log(`   document ${clean}: ${own ? own.slice(0, 170) : 'nothing'}${plain ? ' | without RC-: ' + plain.slice(0, 150) : ''}`);
    }
  }
}

/* What a joint motion or a Commission proposal can be asked for by, where its
   own number answers nothing. */
console.log('\n=== other doors');
for (const door of ['/documents/RC-B-9-2020-0375', '/documents/B-9-2020-0375', '/documents/C-9-2020-0345', '/documents/C-9-2020-0396',
  '/plenary-documents/RC-B9-0375-2020', '/adopted-texts/TA-9-2020-0332', '/plenary-session-documents/RC-B-9-2020-0375']) {
  try {
    const answer = await get(door, {});
    const row = (answer && answer.data && answer.data[0]) || answer;
    console.log(door, row ? Object.keys(row).slice(0, 12).join(' ') + ' :: ' + String(row.title_dcterms ? (englishOnly(row.title_dcterms) || english(row.title_dcterms)) : '').slice(0, 160) : 'nothing');
  } catch (error) {
    console.log(door, String(error.message).slice(0, 90));
  }
}
