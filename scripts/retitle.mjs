#!/usr/bin/env node
/*
 * Put a readable English title on every vote on file, and with it what else the
 * Parliament says of the vote today: the result, who had put the text forward,
 * and which members corrected their vote.
 *
 *   node scripts/retitle.mjs --offline --dry-run
 *   node scripts/retitle.mjs --from 2020-01-01 --until 2024-07-15
 *   node scripts/retitle.mjs --minutes 90
 *
 * A vote is imported on the day it is taken, and that day the Parliament has
 * its names in French: "Conclusion de l'accord de libre-échange entre l'Union
 * européenne et le Viêt Nam". The English ones follow within the week. So
 * every sitting of the window is asked again what its votes are called
 * (scripts/lib/published.mjs), and where that gives nothing in English, which
 * is the rule before 2024, the document voted on is asked for its title.
 *
 * Everything else is settled from what is already on file, by the same code
 * the importer uses (scripts/lib/naming.mjs), a day at a time: a title written
 * in three languages gives up its English third, a filing number is looked up
 * among the votes that say what it stands for, and a law's full citation is
 * brought down to the words that say what the vote was about. --offline does
 * that part alone, in a minute, for both Parliaments.
 *
 * The same answer says how each vote ended, and that word goes in the place of
 * a result worked out from the totals (scripts/lib/majority.mjs). Where it says
 * nothing, which is the rule before 2024, what is on file stays.
 *
 * Nothing is translated and nothing is invented: a vote whose document has no
 * English title either keeps what the Parliament published, because a French
 * title is worth more than no title.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { documentTitle, documentPath } from './lib/portal.mjs';
import { looksEnglish, looksVerbStripped } from './lib/titles.mjs';
import { nameVotes, subjectsByCode, codesOf, englishName, shortName } from './lib/naming.mjs';
import { publishedNames, unknownAuthors } from './lib/published.mjs';
import { setAfter } from './lib/record.mjs';
import { committeeOn, isCommittee } from './lib/committees.mjs';
import { splitLabel } from './lib/headlines.mjs';
import { settle, derived } from './lib/majority.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = 'data/decisions';
const DRY = process.argv.includes('--dry-run');
const OFFLINE = process.argv.includes('--offline');

function arg(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? null : process.argv[at + 1];
}
const FROM = arg('from');
const UNTIL = arg('until');

/* A thousand documents read one at a time can outlast the runner, and a run
   killed by the clock commits nothing at all — the work is done and thrown
   away. So the pass stops itself with time to spare and says what is left;
   run it again and it picks up the rest, because it only looks up titles
   that are still not English. */
const MINUTES = Number(arg('minutes') || 0);
const DEADLINE = MINUTES > 0 ? Date.now() + MINUTES * 60000 : Infinity;

/* The title the Parliament holds for a reference, and whether that reference
   is the vote's own document.

   A joint motion is filed under the motion it was built from. The portal has
   nothing at all for RC-B-9-2020-0166 and a full English title for
   B-9-2020-0166 — "MOTION FOR A RESOLUTION on the progressive resumption of
   tourism services" — which is how fifty-six votes came to be looked up, answer
   in under a second, and stay titled "RC-B9-0166/2020 - Resolution".

   The subject is the same either way: a joint motion is several motions on one
   subject merged, so the first of them names it. The document is not the same,
   though — it is one of the parts, not the text that was voted — so a title
   found this way is taken and the document is not recorded. A link that is
   nearly right is worse than no link. */
async function englishTitleFor(reference) {
  const direct = await within(documentTitle(reference));
  if (direct) return { title: direct, document: reference };

  const plain = String(reference).replace(/^RC-/, '');
  if (plain === reference) return { title: null, document: null };
  const joint = await within(documentTitle(plain));
  return { title: joint || null, document: null };
}

/* A lookup that gives up, for the same reason the committee pass has one: a
   label is not worth stalling a run over. */
function within(promise, budget) {
  return Promise.race([promise,
    new Promise(function (resolve) { setTimeout(function () { resolve(null); }, budget || 20000); })]);
}

const names = (await readdir(path.join(ROOT, DIR)))
  .filter((n) => n.endsWith('.json') && n !== 'index.json' && !/^term-\d+\.json$/.test(n));

const files = new Map();
const days = new Map();
const archive = [];
for (const name of names) {
  const record = JSON.parse(await readFile(path.join(ROOT, DIR, name), 'utf8'));
  archive.push(record);
  if (FROM && record.date < FROM) continue;
  if (UNTIL && record.date > UNTIL) continue;
  files.set(record, name);
  if (!days.has(record.date)) days.set(record.date, []);
  days.get(record.date).push(record);
}

const newestFirst = [...days.keys()].sort().reverse();

/* What the Parliament calls these votes today. A day it does not answer for,
   or that the clock leaves unread, is not touched at all: it was named from
   its own answer once, and half an answer must not change that. */
const called = new Map();
let silent = 0;
if (!OFFLINE) {
  for (const date of newestFirst) {
    if (Date.now() > DEADLINE) { days.delete(date); silent += 1; continue; }
    try {
      (await publishedNames(date, days.get(date), codesOf)).forEach(function (given, id) { called.set(id, given); });
    } catch (error) {
      console.warn(`${date}: ${error.message}. Its votes keep the names they have.`);
      days.delete(date);
      silent += 1;
    }
  }
  console.log(`${days.size} sittings asked what their votes are called today: ${called.size} names.`);
}

/* What each filing number is, wherever on file a vote says so. Read from the
   whole archive, not from the days asked for: the vote that names
   C9-0352/2020 was taken three days before the one that only cites it. */
const known = subjectsByCode(archive, called);

let looked = 0;
let rewritten = 0;
let stated = 0;
let turned = 0;
let authored = 0;
let corrected = 0;
let stillOther = 0;
let linked = 0;
let leftForNextTime = 0;
let outOfTime = false;

/* The documents this vote names, in the order worth asking: its own, then the
   ones its label cites. "C9-0186/2020" is the Commission's proposal as it was
   referred to a committee, which the document service does not hold; it is
   asked for last, and mostly in vain. */
function documentsOf(record) {
  const codes = codesOf(record).filter(documentPath);
  return codes.sort(function (a, b) { return Number(/^C/.test(a)) - Number(/^C/.test(b)); });
}

async function readTitle(record) {
  let other = null;
  for (const reference of documentsOf(record)) {
    looked += 1;
    const answer = await englishTitleFor(reference);
    /* The document answered, so it exists. A vote titled by its filing
       reference usually has no document recorded either, and this is the same
       one — so the vote's page gets a source link it did not have. */
    if (answer.document && !record.document && !/^C/.test(reference)) {
      record.document = answer.document;
      linked += 1;
    }
    if (!answer.title) continue;
    if (looksEnglish(answer.title)) return answer.title;
    other = other || answer.title;
  }
  // Two motions of 2020 exist in French alone, and their votes are labelled by
  // number: any title says more than that (scripts/lib/naming.mjs).
  return other;
}

for (const date of newestFirst.filter(function (day) { return days.has(day); })) {
  const records = days.get(date);
  const found = new Map();
  const documents = new Map(records.map(function (record) { return [record, record.document || null]; }));

  for (const record of records) {
    const subject = splitLabel(record.officialTitle || record.title).title;
    const named = shortName(record, called.get(String(record.sourceId))) || englishName(record, subject, known);
    if (named && !looksVerbStripped(named)) continue;
    if (OFFLINE || outOfTime || Date.now() > DEADLINE) {
      outOfTime = outOfTime || !OFFLINE;
      if (!named) leftForNextTime += 1;
      continue;
    }
    const title = await readTitle(record);
    if (title) found.set(String(record.sourceId), title);
    if (!named && !looksEnglish(title)) stillOther += 1;
    if (looked % 25 === 0 && looked) console.log(`  ${looked} documents read (${date})`);
  }

  const renamed = new Set(nameVotes(records, { found: found, known: known, names: called }));
  rewritten += renamed.size;
  // How it ended, in the Parliament's word where it gives one. Where it does
  // not, a name in English can say which majority the vote needed.
  records.forEach(function (record) {
    const given = called.get(String(record.sourceId)) || {};
    if (given.authors && setAfter(record, 'tabledBy', given.authors, 'document')) { renamed.add(record); authored += 1; }
    if (given.corrections && setAfter(record, 'corrections', given.corrections, 'ballots')) { renamed.add(record); corrected += 1; }
    // A committee that has changed its name is called what it was that day.
    const wrote = record.committee && isCommittee(record.committee.code) ? record.committee.code : null;
    if (wrote && setAfter(record, 'committee', committeeOn(wrote, record.date))) renamed.add(record);
    const before = { result: record.outcome && record.outcome.result, derived: derived(record) };
    if (!settle(record, given.outcome || undefined, given.counted)) return;
    renamed.add(record);
    if (before.derived && !derived(record)) stated += 1;
    if (before.result === record.outcome.result) return;
    turned += 1;
    console.log(`  ${record.sourceId} ${record.date}: ${before.result} here, now ${record.outcome.headline} ${record.title}`);
  });
  if (DRY) continue;
  for (const record of records) {
    if (!renamed.has(record) && (record.document || null) === documents.get(record)) continue;
    await writeFile(path.join(ROOT, DIR, files.get(record)), JSON.stringify(record, null, 2) + '\n', 'utf8');
  }
}

console.log(`${files.size} records: ${looked} documents asked for an English title, ` +
  `${rewritten} votes renamed, ${stillOther} the Parliament publishes in no English at all. ` +
  `${linked} gained a link to the document they are named after.`);
console.log(`${stated} results worked out from the totals replaced by the Parliament's own, ` +
  `${turned} votes with another result than before. ${authored} say who had put the text forward, ` +
  `${corrected} which members corrected their vote.`);
unknownAuthors.forEach(function (times, name) { console.log(`  not known as an author: ${JSON.stringify(name)}, ${times} times`); });
if (OFFLINE && leftForNextTime) {
  console.log(`${leftForNextTime} have no English title on file; run without --offline to ask the portal.`);
}
if (silent) console.log(`${silent} sittings gave no answer and were left as they are.`);
if (outOfTime) {
  console.log(`Stopped on the clock after ${MINUTES} minutes with ${leftForNextTime} ` +
    'records unread. What is written here is kept; run the pass again to go on.');
}
if (DRY) console.log('Dry run: nothing written.');
