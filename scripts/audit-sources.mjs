#!/usr/bin/env node
/*
 * Check what the site holds against what the Parliament holds.
 *
 *   node scripts/audit-sources.mjs                  the whole term
 *   node scripts/audit-sources.mjs --since 2019-07-02
 *   node scripts/audit-sources.mjs --write          save the report
 *   node scripts/audit-sources.mjs --missing <file> the votes to import, a day
 *                                                   a line: "2024-04-10:167500,167502"
 *
 * The importer says what it wrote. This says whether that is everything, by
 * asking the portal for every sitting of the term and comparing, vote by vote:
 *
 *   - a roll-call the Parliament recorded and this site does not hold
 *   - a record here with no matching vote at the Parliament
 *   - a tally here that disagrees with the Parliament's own figures
 *   - a ballot naming somebody the member directory cannot identify
 *   - a day's cards that are not the ones the importer would make of it: a text
 *     without its card, or a card too many
 *
 * With --write, the number of roll-calls a card says its text took is put right
 * as well. And labels that may name the wrong text are printed, for somebody to
 * look up in the minutes (lib/odd-labels.mjs).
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
import { ballotsOf, tallyOf } from './lib/portal.mjs';
import { sittingDates, sittingRollCalls, oneVotePerText } from './fetch-plenary.mjs';
import { outcomeOf, votingIdOf } from './lib/published.mjs';
import { oddOnTheDay, twoRapporteurs } from './lib/odd-labels.mjs';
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
      title: record.title,
      rollCalls: Number(record.rollCalls) || 1,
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

  const dates = await sittingDates(from, until);
  const sittings = new Set(dates);
  console.log(`${dates.length} sittings between ${from} and ${until}; ${held.size} records on file.\n`);

  const days = [];
  const missing = [];
  const unpublished = [];
  const disagreeing = [];
  let absences = 0;
  const strangers = new Map();
  const seen = new Set();
  const amendments = new Set();
  const cardless = [];
  const spare = [];
  const recounted = [];
  const odd = [];
  const labels = [];
  const stated = [];
  const silent = [];
  let rollCallsSeen = 0;
  let finalVotesSeen = 0;
  let matched = 0;

  for (const date of dates) {
    const votes = await sittingRollCalls(date, true) || [];
    const decisions = votes.map(function (vote) { return vote.decision; });
    const saidIn = new Map(votes.map(function (vote) { return [vote.decision, vote.label]; }));
    rollCallsSeen += decisions.length;
    const finals = votes.filter(function (vote) { return !vote.part; }).map(function (vote) { return vote.decision; });
    finalVotesSeen += finals.length;
    odd.push(...oddOnTheDay(votes, date));
    votes.forEach(function (vote) {
      labels.push({ date: date, votingId: votingIdOf(vote.decision), code: vote.code, label: vote.label });
      if (vote.part) amendments.add(votingIdOf(vote.decision));
    });

    // The cards the importer would make of this day, against the ones here.
    const cards = new Map(oneVotePerText(votes).filter(function (vote) {
      return ballotsOf(vote.decision).length;
    }).map(function (vote) { return [votingIdOf(vote.decision), vote]; }));
    cards.forEach(function (vote, id) {
      const record = held.get(id);
      const many = Number(vote.rollCalls) || 1;
      if (!record) {
        if (vote.part) cardless.push({ date: date, votingId: id, title: vote.label || null, ballots: ballotsOf(vote.decision).length });
      } else if (record.rollCalls !== many) {
        recounted.push({ date: date, votingId: id, file: record.file, here: record.rollCalls, there: many });
      }
    });
    if (votes.length) {
      held.forEach(function (record, id) {
        if (record.date === date && !cards.has(id)) spare.push({ date: date, votingId: id, file: record.file, title: record.title, rollCalls: record.rollCalls });
      });
    }
    if (args.write) {
      for (const one of recounted.filter(function (item) { return item.date === date; })) {
        const file = path.join(ROOT, 'data/decisions', one.file);
        const whole = JSON.parse(await readFile(file, 'utf8'));
        whole.rollCalls = one.there;
        await writeFile(file, JSON.stringify(whole, null, 2) + '\n', 'utf8');
      }
    }

    for (const decision of decisions) {
      const id = votingIdOf(decision);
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
      const id = votingIdOf(decision);
      const record = held.get(id);
      if (!record) {
        // A vote the Parliament records as a roll call but publishes no
        // ballots for is not a gap here: there is nothing to hold.
        const list = ballotsOf(decision);
        const where = list.length ? missing : unpublished;
        where.push({
          date: date, votingId: id,
          title: saidIn.get(decision) || null,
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
    textsWithoutCard: cardless,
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
  console.log(`texts without a card     ${cardless.length}`);
  console.log(`cards too many           ${spare.length}`);
  console.log(`cards with another number of roll-calls  ${recounted.length}`);
  console.log(`disagreeing              ${disagreeing.length}`);
  console.log(`ballots naming an unknown member  ${strangers.size}`);
  console.log(`absences held here that the portal does not publish  ${absences}`);
  console.log(`results taken from the Parliament  ${stated.length}, ` +
    `${corrected.length} of them other than the one here`);
  console.log(`votes here it states no result for  ${silent.length}` +
    (silent.length ? `, the last on ${silent[silent.length - 1]}` : ''));
  corrected.forEach(function (item) { console.log('  result   ', JSON.stringify(item)); });

  missing.forEach(function (item) {
    console.log(`  missing  ${item.date}  ${item.votingId}  ${item.title || ''}`);
  });
  cardless.forEach(function (item) { console.log(`  no card  ${item.date}  ${item.votingId}  ${item.title || ''}`); });
  spare.forEach(function (item) { console.log(`  too many ${item.date}  ${item.votingId}  ${item.rollCalls}  ${item.title}`); });
  recounted.forEach(function (item) { console.log(`  counted  ${item.date}  ${item.votingId}  ${item.here} here, ${item.there} there`); });
  disagreeing.slice(0, 20).forEach(function (item) { console.log('  disagrees', JSON.stringify(item)); });
  orphans.slice(0, 10).forEach(function (item) { console.log('  here only', JSON.stringify(item)); });

  const people = twoRapporteurs(labels);
  if (odd.length || people.length) {
    console.log('\n--- labels to look up in the minutes: they may name the wrong text ---');
    odd.forEach(function (item) { console.log(`  label    ${item.date}  ${item.votingId}  ${item.why}: ${item.label}`); });
    people.forEach(function (item) {
      console.log(`  report   ${item.text}  ` + item.people.map(function (person) {
        return `${person.name} (${person.votes}: ${person.first.join(', ')})`;
      }).join('  or  '));
    });
  }

  // The report is about the term, whole: the About page quotes it as that.
  if (args.write && from !== TERM_START) {
    console.log(`\nNot the whole term, so ${REPORT} stays as it is.`);
  } else if (args.write) {
    await writeFile(path.join(ROOT, REPORT), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(`\n${REPORT} written.`);
  }

  if (typeof args.missing === 'string') {
    const byDay = new Map();
    missing.concat(cardless).forEach(function (item) { byDay.set(item.date, (byDay.get(item.date) || []).concat(item.votingId)); });
    await writeFile(args.missing, [...byDay].map(([date, ids]) => `${date}:${ids.join(',')}\n`).join(''), 'utf8');
  }

  const wrong = missing.length + cardless.length + disagreeing.length + strangers.size;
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
