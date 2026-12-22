#!/usr/bin/env node
/*
 * Put three sentences of the text itself under every vote that has them.
 *
 *   node scripts/fetch-summaries.mjs --minutes 80
 *   node scripts/fetch-summaries.mjs --again      re-read records already done
 *   node scripts/fetch-summaries.mjs --since 2026-08-01   only votes from then on
 *
 * HowTheyVote writes three bullets under each title and asks its readers what
 * they think of them, because a machine wrote them. This site cannot do that:
 * it publishes what the Parliament published and nothing a reader cannot check
 * against it.
 *
 * The texts do say it, though, without meaning to. A motion for a resolution is
 * numbered operative paragraphs, each a whole sentence beginning with a verb
 * chosen on purpose — "Calls on Member States to maintain their ports open to
 * NGO vessels;". Three of those say what a vote was about and can be checked
 * word for word against the document they came from, which is linked beside
 * them, with the numbers of the paragraphs.
 *
 * Nothing is written, paraphrased or condensed. A vote whose document has no
 * operative paragraphs — a legislative consent approves a text rather than
 * asking for anything — gets nothing, and shows nothing.
 *
 * www.europarl.europa.eu answers a plain HTTP client with an empty 202, so the
 * documents are opened in a browser. Run from Actions.
 *
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { documentPath } from './lib/portal.mjs';
import { quotesFrom, isProcedural, isDangling } from './lib/operative.mjs';
import { settleText, textOf } from './lib/voted-text.mjs';
import { voteLabel } from './lib/vote-types.mjs';
import { anothersReport } from './lib/odd-labels.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = 'data/decisions';
const DOCEO = 'https://www.europarl.europa.eu/doceo/document/';

function arg(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? null : process.argv[at + 1];
}
const AGAIN = process.argv.includes('--again');
/* Re-apply the rule to what is already written, without asking the Parliament
   for anything. A formula spotted after a run is not worth reading 1,460
   documents again to remove. */
const TIDY = process.argv.includes('--tidy');
const DRY = process.argv.includes('--dry-run');
const MINUTES = Number(arg('minutes') || 0);
const DEADLINE = MINUTES > 0 ? Date.now() + MINUTES * 60000 : Infinity;

/* The kinds of text there are, those that always ask for something first: a
   joint motion, a group's motion, a committee's report. A proposal of the
   Commission, C10-0043/2026, is no document of the Parliament's and has
   nothing to quote. */
const KINDS = ['RC', 'B', 'A'];
const kindOf = (reference) => (/^(RC|B|A)/.exec(String(reference || '')) || [])[1] || null;

/* Newest first, so a run on the clock reaches the votes just imported before
   it spends its time on old ones. And --since, for the scheduled run: the
   Parliament publishes the texts a few days to a few weeks after a sitting,
   so a weekly pass over the last months picks each one up once it exists,
   without reopening the 1,600 older texts that have nothing to quote. */
const SINCE = arg('since');
const files = (await readdir(path.join(ROOT, DIR)))
  .filter((n) => n.endsWith('.json') && n !== 'index.json' && !/^term-\d+\.json$/.test(n))
  .filter((n) => !SINCE || (n.match(/^ep-(\d{4}-\d{2}-\d{2})/) || [])[1] >= SINCE)
  .sort()
  .reverse();

const read = async (name) => JSON.parse(await readFile(path.join(ROOT, DIR, name), 'utf8'));
const save = async (name, record) => {
  if (!DRY) await writeFile(path.join(ROOT, DIR, name), JSON.stringify(record, null, 2) + '\n', 'utf8');
};

function take(record) {
  delete record.whatItMeans;
  delete record.whatItMeansFrom;
}

if (TIDY) {
  let trimmed = 0;
  let emptied = 0;
  let moved = 0;
  for (const name of files) {
    const record = await read(name);
    const settled = settleText(record);
    if (settled) moved += 1;
    const from = record.whatItMeansFrom || {};
    const stays = (record.whatItMeans || []).map(function (line) { return !isProcedural(line) && !isDangling(line); });
    if (stays.length && !stays.includes(true)) {
      take(record);
      emptied += 1;
    } else if (stays.includes(false)) {
      record.whatItMeans = record.whatItMeans.filter(function (line, i) { return stays[i]; });
      if (from.paragraphs) from.paragraphs = from.paragraphs.filter(function (n, i) { return stays[i]; });
      trimmed += 1;
    } else if (!settled) continue;
    await save(name, record);
  }
  console.log(`Tidied: ${trimmed} records lost a formulaic line, ${emptied} were left with none, ` +
    `${moved} were filed or quoted under a text they were not on.`);
  process.exit(0);
}

/* What there is to read: one entry per document, however many votes were taken
   on it, because a plenary takes several on the same text.

   A quote without the number of its paragraph was read before the numbers were
   kept, when the opinions of other committees in the back of a report counted
   as the report (scripts/lib/operative.mjs). It is read once more. */
const wanted = new Map();
for (const name of files) {
  const record = await read(name);
  const moved = settleText(record);
  if (moved) await save(name, record);
  const reference = textOf(record);
  if (!KINDS.includes(kindOf(reference)) || !documentPath(reference)) continue;
  const quoted = (record.whatItMeans || []).length > 0;
  if (quoted && !AGAIN && (record.whatItMeansFrom || {}).paragraphs) continue;
  if (!wanted.has(reference)) wanted.set(reference, { reference: reference, names: [], quoted: false });
  wanted.get(reference).names.push(name);
  if (quoted) wanted.get(reference).quoted = true;
}
// What is on the site and may be wrong comes before what is only missing.
const queue = [...wanted.values()].sort(function (a, b) {
  return Number(b.quoted) - Number(a.quoted) || KINDS.indexOf(kindOf(a.reference)) - KINDS.indexOf(kindOf(b.reference));
});

/* Loaded here rather than at the top, because --tidy needs no browser and a
   top-level import of one stops the offline path running anywhere it is not
   installed. */
const { chromium } = await import('playwright');
const browser = await chromium.launch();
const context = await browser.newContext({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  locale: 'en-GB'
});
// The words are all that is wanted, and a thousand pages without their
// pictures and fonts are a good deal less to ask for.
await context.route('**/*', function (route) {
  return ['image', 'media', 'font', 'stylesheet'].includes(route.request().resourceType())
    ? route.abort() : route.continue();
});
const page = await context.newPage();

/* What the page says, once it says anything. The first answer to a new visitor
   is an empty page that runs a script and sends itself again; read at that
   moment, it was taken for a text with nothing in it to quote, and every text
   voted on between November 2022 and July 2023 went without. */
const bare = (text) => text.replace(/\s/g, '').length < 400;

async function shown() {
  for (let i = 0; i < 24; i += 1) {
    try {
      const got = await page.evaluate(() => ({ title: document.title, text: document.body ? document.body.innerText : '' }));
      if (!bare(got.text)) return got;
    } catch (error) { /* on its way to the page it is sending itself to */ }
    await page.waitForTimeout(500);
  }
  return null;
}

async function open(url) {
  for (const pause of [0, 5000, 20000, 60000]) {
    if (pause) await page.waitForTimeout(pause);
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (response && [404, 410].includes(response.status())) return { missing: true };
      const got = await shown();
      if (got) return got;
    } catch (error) { /* no answer; once more, after a while */ }
  }
  return null;
}

await open('https://www.europarl.europa.eu/portal/en');

const plain = (text) => String(text || '').replace(/[\u2010-\u2013]/g, '-').replace(/\s+/g, ' ');

/* `quotes` where there are any, and otherwise why not: the text has none, there
   is no such page, or nobody answered, which says nothing about the text. The
   page has to carry the number that was asked for. */
async function quotesOf(reference) {
  const url = DOCEO + documentPath(reference) + '_EN.html';
  const got = await open(url);
  if (!got) return { why: 'silent' };
  if (got.missing || !plain(got.title + ' ' + got.text).includes(reference)) return { why: 'missing' };
  const quotes = quotesFrom(got.text);
  return { ...(quotes.length ? { quotes: quotes, url: url } : { why: 'nothing' }), text: got.text };
}

const counts = new Map(KINDS.map(function (kind) {
  return [kind, { quoted: 0, nothing: 0, missing: 0, silent: 0, left: 0 }];
}));
let written = 0;
let corrected = 0;
let emptied = 0;
let inARow = 0;
let stopped = '';
const gone = [];
const anothers = [];

for (const one of queue) {
  const count = counts.get(kindOf(one.reference));
  if (!stopped && Date.now() > DEADLINE) stopped = `Stopped on the clock after ${MINUTES} minutes`;
  if (stopped) { count.left += 1; continue; }

  const found = await quotesOf(one.reference);
  count[found.quotes ? 'quoted' : found.why] += 1;
  inARow = found.why === 'silent' ? inARow + 1 : 0;
  if (inARow === 3) stopped = 'Stopped because the Parliament’s site no longer answers';
  // No answer is no reason to change anything, and nor is a page that has gone.
  if (found.why === 'missing') gone.push(one.reference + (one.quoted ? ' (quoted here)' : ''));
  if (found.why === 'silent' || found.why === 'missing') continue;

  for (const name of one.names) {
    const record = await read(name);
    const before = JSON.stringify(record.whatItMeans || []);
    // A mistyped number leads to somebody else's report. The plan for bluefin
    // tuna quoted one on artificial intelligence that way.
    const another = anothersReport(voteLabel(record), found.text);
    if (another) anothers.push(`${record.date} ${record.sourceId} ${one.reference}: ${another} | ${record.title}`);
    if (found.quotes && !another) {
      record.whatItMeans = found.quotes.map(function (quote) { return quote.text; });
      record.whatItMeansFrom = {
        reference: one.reference, url: found.url,
        paragraphs: found.quotes.map(function (quote) { return quote.paragraph; })
      };
      written += 1;
      if (before !== '[]' && before !== JSON.stringify(record.whatItMeans)) corrected += 1;
      if (written % 50 === 0) console.log(`  ${written} votes quoted (${one.reference}, ${record.date})`);
    } else {
      if (before === '[]') continue;
      take(record);
      emptied += 1;
    }
    await save(name, record);
  }
}

await browser.close();
console.log(`${files.length} votes, ${queue.length} texts to read. ${written} votes quoted, ` +
  `${corrected} of them differently than before, ${emptied} that were quoted from something else now have nothing.`);
counts.forEach(function (count, kind) {
  console.log(`  ${{ RC: 'joint motions', B: 'motions', A: 'reports' }[kind]}: ${count.quoted} quoted, ` +
    `${count.nothing} with nothing to quote, ${count.missing} not there, ${count.silent} not answered, ${count.left} not reached.`);
});
if (gone.length) console.log(`  Not there: ${gone.join(', ')}`);
if (anothers.length) {
  console.log('  Not quoted, because the vote names another rapporteur than the report does. Either the report changed');
  console.log('  hands or the number is a mistype: look it up in the minutes, and see scripts/lib/published.mjs.');
  anothers.forEach(function (line) { console.log(`    ${line}`); });
}
if (stopped) console.log(`${stopped}. What is written here is kept; run it again to go on.`);
if (DRY) console.log('Dry run: nothing written.');
