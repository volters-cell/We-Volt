#!/usr/bin/env node
/*
 * Rebuild data/decisions/index.json from the decision files themselves, newest
 * first. Run it after adding or editing a decision so the tracker feed and the
 * picker never drift from what is actually in the folder.
 *
 *   node scripts/build-index.mjs
 *
 * It also writes assets/groups/logos.json, the list of political group logos
 * that have actually been added. Without it the page has to guess, and a guess
 * means a browser console full of 404s for the eight groups whose logo nobody
 * has dropped in yet.
 

*/

import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { PLACE_NAMES } from './lib/topics.mjs';
import { voteType, NOT_THE_TEXT, MEANING } from './lib/vote-types.mjs';
import { textOf } from './lib/voted-text.mjs';
import { allTerms, termOf as termNumberOf, labelOf, spanOf } from './lib/terms.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = 'data/decisions';

const files = (await readdir(path.join(ROOT, DIR)))
  /* Records only. This directory also holds what this script writes —
     index.json and a term-N.json for every earlier Parliament — and on the
     second run it read its own output back as if it were a vote: a file with
     no id, which took the sort down with "cannot read properties of undefined".
     Two backfill runs failed that way before the cause was read off the log. */
  .filter((name) => name.endsWith('.json') && name !== 'index.json' &&
    !/^term-\d+\.json$/.test(name));

function tallyOf(decision) {
  if (!Array.isArray(decision.ballots) || !decision.ballots.length) return null;
  const counts = [0, 0, 0];
  decision.ballots.forEach((ballot) => { if (ballot[1] >= 0 && ballot[1] <= 2) counts[ballot[1]] += 1; });
  return counts[0] + counts[1] + counts[2] ? counts : null;
}

/* The words of a text's formal title that nothing else on its entry has. A
   vote is called what people call it — "Air passenger rights" — and the law's
   own name, with "denied boarding" in it, is on its page. Somebody looking for
   those words should still find the vote. */
const SMALL_WORDS = new Set(('the of and to in on for a an by as with from at or its this that be is are was were ' +
  'under into between within eu european union parliament council commission regards other which their it s').split(' '));
const wordsOf = (text) => String(text || '').toLowerCase().split(/[^\p{L}\p{N}/’'-]+/u).filter(Boolean);
function formalWords(decision, rest) {
  if (!decision.officialTitle) return '';
  const have = new Set(wordsOf([decision.title, decision.subtitle, rest].join(' ')));
  return [...new Set(wordsOf(decision.officialTitle))]
    .filter((word) => word.length > 2 && !SMALL_WORDS.has(word) && !have.has(word)).join(' ');
}

// What was voted, in the page's own words (assets/js/voted.js).
const page = { self: {} };
vm.runInNewContext(await readFile(path.join(ROOT, 'assets/js/voted.js'), 'utf8'), page);
const { words: wordsFor, tabler } = page.self.Voted;

const decisions = [];
const tablers = new Map();
for (const name of files) {
  const decision = JSON.parse(await readFile(path.join(ROOT, DIR, name), 'utf8'));
  if (decision.tabledBy) tablers.set(decision.id, tabler(decision));
  // Everything search should match on, flattened once here so the page does
  // not have to load every record to find one.
  // The institution is deliberately not in here: it is identical on every
  // record of a body, so including it made "euro" match all 614 votes through
  // "European Parliament". The filters cover institution already.
  //
  // Only what the entry does not already carry. The title and subtitle are
  // fields of their own, and repeating them here was a quarter of the whole
  // index — 113 KB of the 535 a phone downloads before it can show a vote.
  // The page puts the three together once when it loads.
  const said = [
    decision.summary,
    (decision.procedure && decision.procedure.reference) || '',
    ...(decision.whatItMeans || [])
  ].join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const keywords = (said + ' ' + formalWords(decision, said)).trim();

  decisions.push({
    id: decision.id,
    sourceId: decision.sourceId || null,
    title: decision.title,
    subtitle: decision.subtitle || '',
    date: decision.date,
    body: decision.body,
    bodyLabel: decision.bodyLabel,
    // Only where more in favour than against was not enough: what it took, in
    // the card's words (scripts/lib/majority.mjs).
    ...(decision.votesNeeded
      ? { needs: decision.voteRule === 'two-thirds' ? 'two-thirds' : decision.votesNeeded + ' votes' } : {}),
    // The chips on the card: what the vote is about, read from its title,
    // and the committee that wrote the text where the portal gave one.
    topics: decision.topics || [],
    // What was put to the vote, where the label says (scripts/lib/
    // vote-types.mjs), and whether its result is something other than the
    // text's own fate — a motion to reject, one amendment, a referral back.
    ...(voteType(decision) ? { voteType: voteType(decision) } : {}),
    ...(NOT_THE_TEXT.has(voteType(decision)) ? { aside: true } : {}),
    ...(textOf(decision) ? { text: textOf(decision) } : {}),
    committee: decision.committee || null,
    rollCalls: decision.rollCalls || 1,
    result: (decision.outcome && decision.outcome.result) || 'recorded',
    status: decision.status,
    // For, against, abstained: what the card draws its bar from. Counted from
    // the ballots, the same way the vote page counts them.
    ...(tallyOf(decision) ? { tally: tallyOf(decision) } : {}),
    mepCount: Array.isArray(decision.ballots)
      ? decision.ballots.length
      : Object.values(decision.countries || {})
          .reduce((sum, country) => sum + ((country.meps || []).length), 0),
    // The record's own file is data/decisions/<id>.json for every vote, so the
    // path is not sent: whoever needs it derives it from the id.
    keywords: keywords
  });
}

decisions.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id.localeCompare(b.id)));

/* Two cards on one day under one title — the resolution and a vote on one of
   its recitals, a discharge decision and the resolution beside it — are told
   apart only by what was voted. The card names it for those, and whose it was
   where the Parliament says: two objections on one subject, one tabled by the
   ECR and one by the PfE. Where the words are the same too, the document's
   number is all that is left to tell them by, and `twin` says so. */
const shared = (keyOf) => {
  const seen = new Map();
  decisions.forEach((decision) => seen.set(keyOf(decision), (seen.get(keyOf(decision)) || 0) + 1));
  return (decision) => seen.get(keyOf(decision)) > 1;
};
const sameDay = shared((decision) => decision.date + '\n' + decision.title);
decisions.forEach((decision) => {
  if (sameDay(decision)) decision.twin = true;
  if ((decision.twin || decision.aside) && tablers.has(decision.id)) decision.by = tablers.get(decision.id);
});
/* The other votes on one text, for the vote's page: a law's adoption is one
   step from the refused motion to throw it out. A text voted on once needs no
   number here. */
const sameText = shared((decision) => decision.text || decision.id);
decisions.filter((decision) => !sameText(decision)).forEach((decision) => { delete decision.text; });
const sameWords = shared((decision) => decision.date + '\n' + decision.title + '\n' + wordsFor(decision));
decisions.forEach((decision) => { if (decision.twin && sameWords(decision)) decision.twin = 'document'; });

/* One index per Parliament, not one for all of them.

   The sitting term is about 700 votes and its index is half a megabyte. The
   ninth is 7,676 — measured against the portal, not guessed — and a single
   index carrying both would put six megabytes into every first visit, most of
   it about a Parliament that no longer exists, to render a list that starts
   folded. So each term gets its own file, index.json carries the sitting one
   and a manifest of the rest, and the page fetches an earlier term the moment
   somebody opens its fold.

   The boundaries are read from data/reference/terms.json, the same file
   scripts/lib/ep-sources.mjs uses to build the address of the minutes a record
   cites — a vote and its citation have to agree about which Parliament they
   belong to — and the one the calendar refresh extends after an election. So
   the first votes of a new Parliament open a fold of their own, labelled
   "This Parliament", and the one before becomes "Previous Parliament", with
   nobody editing this file. */
const termOf = (date) => {
  const term = termNumberOf(date);
  return { term, start: (allTerms().find((row) => row.term === term) || {}).start || null };
};

const metadata = {
  project: 'EU Tracker',
  // Which topic labels name a place, so the filter panel can offer "Country"
  // and "Topic" as the two different questions they are. Written here rather
  // than repeated in the browser, so the vocabulary has one home.
  places: PLACE_NAMES,
  // What the result of each kind of procedural vote means, for the vote page.
  // One home for the wording: scripts/lib/vote-types.mjs.
  voteKinds: MEANING,
  updated: new Date().toISOString().slice(0, 10),
  dataStatus: 'Votes of the European Parliament, from its open data portal. ' +
    'Summaries are editorial and may be absent. See about.html.'
};

const byTerm = new Map();
decisions.forEach((decision) => {
  const term = termOf(decision.date);
  if (!byTerm.has(term.term)) byTerm.set(term.term, { term, decisions: [] });
  byTerm.get(term.term).decisions.push(decision);
});

const present = [...byTerm.values()].sort((a, b) => b.term.term - a.term.term);
const latest = present[0];

/* Every term but the newest is written beside index.json under its own name,
   and index.json names them so the page knows what it can ask for without
   asking for it. */
const terms = [];
for (const row of present) {
  const file = row === latest ? 'index.json' : `term-${row.term.term}.json`;
  terms.push({
    term: row.term.term,
    label: labelOf(row.term.term, latest.term.term),
    span: spanOf(row.term.term),
    // The day that Parliament first sat, so the page can tell which one a
    // date belongs to without a table of its own.
    start: row.term.start,
    votes: row.decisions.length,
    from: row.decisions[row.decisions.length - 1].date,
    until: row.decisions[0].date,
    file: row === latest ? null : `${DIR}/${file}`
  });
  if (row === latest) continue;
  await writeFile(path.join(ROOT, DIR, file),
    JSON.stringify({ metadata, term: row.term.term, decisions: row.decisions }, null, 2) + '\n', 'utf8');
  console.log(`${file} — ${row.decisions.length} decisions, ${row.decisions[row.decisions.length - 1].date} to ${row.decisions[0].date}`);
}

const index = {
  metadata,
  term: latest.term.term,
  terms,
  decisions: latest.decisions
};

await writeFile(path.join(ROOT, DIR, 'index.json'), JSON.stringify(index, null, 2) + '\n', 'utf8');
console.log(`index.json — ${latest.decisions.length} decisions of term ${latest.term.term}, ` +
  `newest ${latest.decisions[0].date}; ${terms.length - 1} earlier term${terms.length === 2 ? '' : 's'} beside it`);

/* Which group logos exist. Drop a file into assets/groups/ and run this. */
const GROUP_DIR = 'assets/groups';
let logos = [];
try {
  logos = (await readdir(path.join(ROOT, GROUP_DIR)))
    .filter((name) => /\.(svg|png|jpe?g)$/i.test(name))
    .sort();
} catch (error) {
  logos = [];
}
await writeFile(path.join(ROOT, GROUP_DIR, 'logos.json'), JSON.stringify(logos) + '\n', 'utf8');
console.log(`${GROUP_DIR}/logos.json — ${logos.length} logo${logos.length === 1 ? '' : 's'}`);
