#!/usr/bin/env node
/*
 * Check what the site holds against what the Parliament holds.
 *
 *   node scripts/audit-sources.mjs                  the whole term
 *   node scripts/audit-sources.mjs --since 2026-01-01
 *   node scripts/audit-sources.mjs --write          save the report
 *
 * The importer says what it wrote. This says whether that is everything, by
 * asking the portal for every sitting of the term and comparing, vote by vote:
 *
 *   - a roll-call the Parliament recorded and this site does not hold
 *   - a record here with no matching vote at the Parliament
 *   - a tally here that disagrees with the Parliament's own figures
 *   - a ballot naming somebody the member directory cannot identify
 *
 * And the results. Where the Parliament states how a vote ended, that is the
 * result here; where it does not, it is worked out from the totals. With
 * --write, a stated result that is not on file, or not the same, is put there,
 * and one that says otherwise is printed.
 *
 * Votes are matched on the Parliament's own voting id, which each record keeps
 * as sourceId. That is also what makes the older archive checkable: it was
 * seeded before this importer existed, and either its ids are the Parliament's
 * or they are not.
 *
 * Exits non-zero if anything is missing or disagrees, so it can guard a build.
 

*/

import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { getAll, isRollCall, ballotsOf, tallyOf } from './lib/portal.mjs';
import { isFinalVote } from './fetch-plenary.mjs';
import { outcomeOf } from './lib/published.mjs';
import { settle, derived } from './lib/majority.mjs';
import { currentTerm } from './lib/terms.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// The sitting Parliament's first day, from data/reference/terms.json.
const TERM_START = currentTerm().start;
const REPORT = 'data/reference/coverage.json';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    args[key] = !next || next.startsWith('--') ? true : (i += 1, next);
  }
  return args;
}

async function localRecords() {
  const dir = path.join(ROOT, 'data/decisions');
  const files = (await readdir(dir)).filter((name) => name.endsWith('.json') && name !== 'index.json');
  const byId = new Map();
  for (const name of files) {
    const record = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
    if (record.body !== 'parliament') continue;
    const cast = { for: 0, against: 0, abstain: 0, absent: 0 };
    (record.ballots || []).forEach(function (ballot) {
      const position = ['for', 'against', 'abstain', 'absent'][ballot[1]];
      if (position) cast[position] += 1;
    });
    byId.set(String(record.sourceId), {
      file: name,
      date: record.date,
      cast: cast,
      headline: record.outcome && record.outcome.headline,
      result: record.outcome && record.outcome.result,
      derived: derived(record)
    });
  }
  return byId;
}

/* The headline carries the three figures the record claims. Reading them back
   is how a record's arithmetic gets checked against the Parliament's. */
export function statedTally(headline) {
  const match = String(headline || '').match(/(\d+) in favour, (\d+) against, (\d+) abstained/);
  return match ? { for: +match[1], against: +match[2], abstain: +match[3] } : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const from = typeof args.since === 'string' ? args.since : TERM_START;
  const until = typeof args.until === 'string' ? args.until : new Date().toISOString().slice(0, 10);

  const held = await localRecords();
  const directory = JSON.parse(await readFile(path.join(ROOT, 'data/reference/meps.json'), 'utf8')).members || {};

  const years = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(until.slice(0, 4)); year += 1) years.push(year);
  const sittings = new Set();
  for (const year of years) {
    (await getAll('/meetings', { year: year }, 400)).forEach(function (meeting) {
      const date = meeting.activity_date;
      if (!date || date < from || date > until) return;
      if (meeting.had_activity_type && meeting.had_activity_type.indexOf('PLENARY') === -1) return;
      sittings.add(date);
    });
  }
  const dates = [...sittings].sort();
  console.log(`${dates.length} sittings between ${from} and ${until}; ${held.size} records on file.\n`);

  const days = [];
  const missing = [];
  const unpublished = [];
  const disagreeing = [];
  let absences = 0;
  const strangers = new Map();
  const seen = new Set();
  const amendments = new Set();
  const stated = [];
  const silent = [];
  let rollCallsSeen = 0;
  let finalVotesSeen = 0;
  let matched = 0;

  for (const date of dates) {
    const decisions = (await getAll(`/meetings/MTG-PL-${date}/decisions`, {}, 500)).filter(isRollCall);
    rollCallsSeen += decisions.length;
    const finals = decisions.filter(isFinalVote);
    finalVotesSeen += finals.length;
    for (const decision of decisions) {
      const id = String(decision.notation_votingId || '');
      if (!isFinalVote(decision)) amendments.add(id);
      // Whichever vote stands for the text here, an amendment included.
      const record = held.get(id);
      const result = outcomeOf(decision);
      if (record && !result) silent.push(date);
      if (!record || !result || (result === record.result && !record.derived)) continue;
      stated.push({ date: date, votingId: id, file: record.file, here: record.result, there: result });
      if (!args.write) continue;
      const file = path.join(ROOT, 'data/decisions', record.file);
      const whole = JSON.parse(await readFile(file, 'utf8'));
      settle(whole, result, tallyOf(decision));
      await writeFile(file, JSON.stringify(whole, null, 2) + '\n', 'utf8');
    }

    let here = 0;
    for (const decision of finals) {
      const id = String(decision.notation_votingId || '');
      const record = held.get(id);
      if (!record) {
        // A vote the Parliament records as a roll call but publishes no
        // ballots for is not a gap here: there is nothing to hold.
        const list = ballotsOf(decision);
        const where = list.length ? missing : unpublished;
        where.push({
          date: date, votingId: id,
          title: (decision.activity_label && decision.activity_label.en) || null,
          ballots: list.length
        });
        continue;
      }
      here += 1;
      matched += 1;
      seen.add(id);

      const theirs = tallyOf(decision);
      const ours = statedTally(record.headline);
      if (ours && (ours.for !== theirs.for || ours.against !== theirs.against || ours.abstain !== theirs.abstain)) {
        disagreeing.push({ file: record.file, kind: 'headline', ours: ours, theirs: theirs });
      }

      // Only the three positions the Parliament publishes are compared. A
      // record may also hold who was absent, which the portal does not say —
      // that is more than the source, not different from it.
      const ballots = ballotsOf(decision);
      const cast = record.cast;
      if (cast.for !== theirs.for || cast.against !== theirs.against || cast.abstain !== theirs.abstain) {
        disagreeing.push({
          file: record.file, kind: 'ballots',
          here: { for: cast.for, against: cast.against, abstain: cast.abstain },
          there: theirs
        });
      }
      if (cast.absent) absences += cast.absent;
      ballots.forEach(function (ballot) {
        if (!directory[String(ballot[0])]) strangers.set(String(ballot[0]), (strangers.get(String(ballot[0])) || 0) + 1);
      });
    }

    days.push({ date: date, rollCalls: decisions.length, finalVotes: finals.length, onFile: here });
    const flag = here === finals.length ? ' ' : '!';
    console.log(`${flag} ${date}  ${String(decisions.length).padStart(3)} roll-calls  ` +
      `${String(finals.length).padStart(3)} final  ${String(here).padStart(3)} on file`);
  }

  // Records here that the Parliament's sittings did not produce. An amendment
  // vote counts as matched too: the default filter skips those on import, but
  // holding one is not an error.
  const orphans = [];
  for (const [id, record] of held) {
    if (record.date < from || record.date > until) continue;
    if (!sittings.has(record.date)) orphans.push({ file: record.file, date: record.date, reason: 'no such sitting' });
    else if (!seen.has(id) && !amendments.has(id)) {
      orphans.push({ file: record.file, votingId: id, reason: 'not among the sitting\'s votes' });
    }
  }

  const corrected = stated.filter(function (item) { return item.here !== item.there; });
  const report = {
    checked: new Date().toISOString().slice(0, 10),
    window: { from: from, until: until },
    sittings: dates.length,
    rollCallVotes: rollCallsSeen,
    finalVotes: finalVotesSeen,
    onFile: matched,
    withoutBallotsAtSource: unpublished.length,
    absencesHeldHere: absences,
    recordsHere: held.size,
    missing: missing,
    unpublished: unpublished,
    disagreeing: disagreeing,
    unknownVoters: [...strangers.keys()],
    resultsTaken: stated.length,
    resultsCorrected: corrected,
    resultsNotStated: silent.length,
    hereOnly: orphans,
    days: days
  };

  console.log('\n--- what the Parliament has, and what is here ---');
  console.log(`sittings                 ${dates.length}`);
  console.log(`roll-call votes          ${rollCallsSeen}`);
  console.log(`  of them votes on a text ${finalVotesSeen}`);
  console.log(`  held here               ${matched}`);
  console.log(`  no ballots published    ${unpublished.length}`);
  console.log(`records on file          ${held.size}`);
  console.log(`missing                  ${missing.length}`);
  console.log(`disagreeing              ${disagreeing.length}`);
  console.log(`ballots naming an unknown member  ${strangers.size}`);
  console.log(`absences held here that the portal does not publish  ${absences}`);
  console.log(`results taken from the Parliament  ${stated.length}, ` +
    `${corrected.length} of them other than the one here`);
  console.log(`votes here it states no result for  ${silent.length}` +
    (silent.length ? `, the last on ${silent[silent.length - 1]}` : ''));
  corrected.forEach(function (item) { console.log('  result   ', JSON.stringify(item)); });

  missing.slice(0, 20).forEach(function (item) {
    console.log(`  missing  ${item.date}  ${item.votingId}  ${String(item.title || '').slice(0, 70)}`);
  });
  if (missing.length > 20) console.log(`  … and ${missing.length - 20} more`);
  disagreeing.slice(0, 20).forEach(function (item) { console.log('  disagrees', JSON.stringify(item)); });
  orphans.slice(0, 10).forEach(function (item) { console.log('  here only', JSON.stringify(item)); });

  // The report is about the term, whole: the About page quotes it as that.
  if (args.write && from !== TERM_START) {
    console.log(`\nNot the whole term, so ${REPORT} stays as it is.`);
  } else if (args.write) {
    await writeFile(path.join(ROOT, REPORT), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(`\n${REPORT} written.`);
  }

  const wrong = missing.length + disagreeing.length + strangers.size;
  if (wrong) {
    console.log('\nThe site does not hold everything the Parliament recorded.');
    process.exit(1);
  }
  console.log('\nEverything the Parliament recorded for this window is here, with matching figures.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
}
