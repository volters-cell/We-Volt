#!/usr/bin/env node
/*
 * Import roll-call votes straight from the European Parliament.
 *
 *   node scripts/fetch-plenary.mjs                       the last fortnight
 *   node scripts/fetch-plenary.mjs --date 2026-07-09     one sitting
 *   node scripts/fetch-plenary.mjs --since 2024-07-16    the whole term
 *   node scripts/fetch-plenary.mjs --all                 amendments too
 *   node scripts/fetch-plenary.mjs --date … --dry-run
 *   node scripts/fetch-plenary.mjs --date 2024-11-27 --ids 170611
 *                                   those roll-calls only, each its own record
 *   node scripts/fetch-plenary.mjs --refresh-meps        rebuild the directory
 *
 * The source is the Parliament's open data portal, data.europarl.europa.eu.
 * Its record of a sitting's decisions carries, for every roll-call vote, three
 * lists of person ids: who voted for, who voted against, who abstained. That is
 * the whole of this project's raw material.
 *
 * The Parliament's public website is not used. It answers automated requests
 * with an empty 202 whatever the address, so nothing can be read from it, and
 * a record no longer carries a link into it: what each record names as its
 * source is the open data it was actually read from.
 *
 * A decision belongs to a vote item, and the item names the report and the
 * procedure. That is what turns "Article 3, § 1, point b – Am 16" into a record
 * headed "Establishment of the digital euro", filed under 2023/0212.
 *
 * Nothing editorial is ever generated: a record arrives with an empty summary.
 

*/

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  PORTAL, get, getAll, english, lastSegment, fetchMembers, meetingDate,
  documentTitle, documentCommittee, englishOnly, isRollCall, ballotsOf, tallyOf
} from './lib/portal.mjs';
import { sourcesFor, procedureUrl } from './lib/ep-sources.mjs';
import { isPiece, standsFor } from './lib/vote-types.mjs';
import { committeeOn } from './lib/committees.mjs';
import { looksEnglish, shorten, englishPart, officialFor } from './lib/titles.mjs';
import { splitLabel, budgetLabel, plainCharacters, plainTitle } from './lib/headlines.mjs';
import { nameVotes, subjectsByCode, setAfterTitle, URGENT } from './lib/naming.mjs';
import {
  idsOf, documentReference, votingIdOf, saidOf, itemFinder, namesOf, outcomeOf, authorsOf, correctionsOf
} from './lib/published.mjs';
import { currentTerm } from './lib/terms.mjs';
import { voteRuleOf, settle } from './lib/majority.mjs';
import { setAfter } from './lib/record.mjs';
import { votedText } from './lib/voted-text.mjs';

export { plainTitle, documentReference, votingIdOf, voteRuleOf, outcomeOf };

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// The Parliament sitting now, from data/reference/terms.json, which
// scripts/fetch-sessions.mjs extends after an election.
const TERM = currentTerm().term;
// The default floor for a --since window: the tenth term's first sitting,
// where this importer's own history begins. It does not stop a later term.
const TERM_START = '2024-07-16';
const MEP_CACHE = 'data/reference/meps.json';

/* ------------------------------------------------------------------ helpers */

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

export function slug(value) {
  return String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 58);
}

/* "eli/dl/proc/2023-0212" is the procedure 2023/0212. */
export function procedureReference(uri) {
  const match = String(uri || '').match(/proc\/(\d{4})-(\d{4})/);
  return match ? `${match[1]}/${match[2]}` : null;
}

/* The subject the Parliament writes before the filing code.

   A decision's label often opens with what the vote was about:

     Revision of the EU Emissions Trading System – A9-0162/2022 – Peter Liese
       – Rejection – Am 682

   and everything before the code is the text's own name. It is the closest
   thing the portal has to the title a reader would give this vote, and it
   costs nothing to read. Where the label opens with the code instead, there
   is no subject here and some other route has to supply it. */
export function subjectFromLabel(label) {
  const text = String(label || '').replace(/\s+/g, ' ').trim();
  const at = text.search(/[A-Z]+(?:-[A-Z]+)?\d{1,2}-\d{4}\/\d{4}/);
  if (at <= 0) return '';
  return text.slice(0, at).replace(/\s*[–—-]\s*$/, '').trim();
}

/* A document title as the Parliament files it — "RECOMMENDATION on the draft
   Council decision on the conclusion..." — set in the case a sentence is
   written in. The shouting is a filing convention, not emphasis. */
export function plainSubject(title) {
  const text = String(title || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const match = /^([A-Z]{4,}(?:\s+[A-Z]{4,})*)\b/.exec(text);
  if (!match) return text;
  const head = match[1];
  return head.charAt(0) + head.slice(1).toLowerCase() + text.slice(head.length);
}

/* The portal returns a link either as a bare string or as an object with an
   id. Both mean the same thing. */
/* ---------------------------------------------------------- the directory */

/* What the portal says of the members today, laid over what was known.

   It adds and corrects, and never removes: fetchMembers builds its answer from
   the sitting members plus the term it was asked for, so a tenth-term member
   who has since left may not be in it, and every ballot that names them would
   be a number with no name.

   Nor does it know the portrait, the short name of a party or a member's own
   site. fetch-profiles.mjs reads those once a month, and until 22 December 2026
   every night's import threw them away again. The short name goes with the
   party it is short for. */
export function mergedMembers(known, fetched) {
  const merged = Object.assign({}, known);
  Object.keys(fetched).forEach(function (id) {
    const before = known[id] || {};
    const now = Object.assign({}, fetched[id]);
    ['photo', 'partyShort', 'homepage'].forEach(function (field) {
      if (!(field in before) || field in now) return;
      if (field === 'partyShort' && before.party !== now.party) return;
      now[field] = before[field];
    });
    merged[id] = now;
  });
  return merged;
}

async function loadMembers(args) {
  const cachePath = path.join(ROOT, MEP_CACHE);
  let cached = null;
  try {
    cached = JSON.parse(await readFile(cachePath, 'utf8'));
  } catch (error) {
    cached = null;
  }

  const known = (cached && cached.members) || {};
  if (!args['refresh-meps'] && Object.keys(known).length) return known;

  let members;
  try {
    members = await fetchMembers(Number(args.term || TERM), { known: known });
  } catch (error) {
    if (!Object.keys(known).length) {
      throw new Error(`The member directory could not be fetched (${error.message}) and nothing is cached.`);
    }
    console.warn(`The member directory could not be refreshed (${error.message}); using the cached one.`);
    return known;
  }

  const merged = mergedMembers(known, members);
  const added = Object.keys(merged).length - Object.keys(known).length;
  /* Which terms this directory covers. Seeded from the single "term" the file
     used to carry as well as the list, or the first merge would claim the file
     holds only the term just fetched — it holds both. */
  const terms = [...new Set([].concat((cached && cached.terms) || [],
    (cached && cached.term) || [], Number(args.term || TERM)))]
    .sort(function (a, b) { return b - a; });

  const sitting = Object.values(merged).filter(function (member) { return !member.former; }).length;
  await writeFile(cachePath, JSON.stringify({
    source: `${PORTAL}/meps/show-current`,
    fetched: new Date().toISOString().slice(0, 10),
    term: Number(args.term || TERM),
    terms: terms,
    note: 'Every member who has held a seat in this Parliament: name, country and ' +
      'political group, stored once. Vote records reference members by id rather ' +
      'than repeating this, which keeps a whole term of votes at tens of megabytes. ' +
      'Members marked former have left the House; the portal no longer states their group. ' +
      'Where someone has sat with more than one group or party since July 2019, "groups" and ' +
      '"parties" say which from which day.',
    members: merged
  }, null, 2) + '\n', 'utf8');
  console.log(`${MEP_CACHE}: ${sitting} sitting, ${Object.keys(merged).length} known across terms ` +
    `${terms.join(', ')} (${added >= 0 ? '+' : ''}${added} this run).`);
  return merged;
}

/* --------------------------------------------------------- sitting days */

/* Which days the Parliament sat, from the portal's own meeting list. Cheaper
   and truer than trying every weekday and collecting 404s.

   The day comes from meetingDate rather than straight off the field, because
   the portal spells that field differently in different years and the plain
   spelling is absent for the whole of 2019. See the note there. */
export async function sittingDates(from, until) {
  const years = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(until.slice(0, 4)); year += 1) years.push(year);

  const dates = new Set();
  for (const year of years) {
    const meetings = await getAll('/meetings', { year: year }, 400);
    meetings.forEach(function (meeting) {
      const date = meetingDate(meeting);
      if (!date || date < from || date > until) return;
      if (meeting.had_activity_type && meeting.had_activity_type.indexOf('PLENARY') === -1) return;
      dates.add(date);
    });
  }
  return [...dates].sort();
}

/* ------------------------------------------------------- a sitting's votes */

export function buildRecord(decision, item, members, date, subject, code, rollCalls, committee) {
  const ballots = ballotsOf(decision);

  const itemTitle = plainTitle(english(item && item.activity_label).replace(/\s+/g, ' '));
  const decisionTitle = plainTitle(saidOf(decision).replace(/\s+/g, ' '));
  // The report's own title, where the sitting's items reach neither this
  // decision nor its report. It is the last thing that names a subject, and
  // without it a ninth-term vote is titled by its filing reference.
  const documentSubject = plainTitle(String(subject || '').replace(/\s+/g, ' '));
  /* The subject first, then the item, then the decision — but an English one
     ahead of a longer list in another language, because this site is written
     in English and the Parliament publishes the same vote both ways. */
  const candidates = [documentSubject, itemTitle, decisionTitle].filter(Boolean);
  /* A candidate published in three languages at once counts as the English
     one it contains, not as the paragraph of all three. */
  const chosen = candidates.find(looksEnglish) ||
    candidates.map(englishPart).find(Boolean) ||
    candidates[0] || 'Roll-call vote';
  // The subject, without the label some sittings write behind it.
  const subjectOnly = splitLabel(chosen).title;
  const title = shorten(subjectOnly);
  const officialTitle = officialFor(subjectOnly, title);
  const labelled = plainCharacters(decisionTitle);
  const detail = title !== labelled ? (budgetLabel(labelled) || labelled) : '';

  // What the item's own label says of the majority, before settle() below.
  const rule = voteRuleOf(english(item && item.structuredLabel));
  // The text voted on, by the decision's own label. This is what gives a
  // ninth-term vote a procedure link at all. The item is only asked where the
  // label names none, and only believed where it lists one text: under a debate
  // it lists every group's motion (scripts/lib/voted-text.mjs).
  const listed = new Set(idsOf(item && item.based_on_a_realization_of).map(documentReference).filter(Boolean));
  const report = code || votedText(decisionTitle, date) || (listed.size === 1 ? [...listed][0] : null);
  const procedure = idsOf(item && item.inverse_consists_of).map(procedureReference).find(Boolean) || null;

  const votingId = votingIdOf(decision);

  const counted = ballots.filter(function (ballot) { return members[String(ballot[0])]; }).length;

  const record = {
    id: `ep-${date}-${slug(procedure || report || title) || 'vote'}-${votingId}`,
    sourceId: Number(votingId) || votingId,
    status: 'verified',
    dataNote: '',
    body: 'parliament',
    bodyLabel: 'European Parliament',
    title: title,
    // The formal name, where the title above is short for it.
    ...(officialTitle ? { officialTitle: officialTitle } : {}),
    subtitle: (detail ? detail + ' — ' : '') + 'vote in plenary',
    date: date,
    voteRule: rule.rule,
    voteRuleLabel: rule.label,
    procedure: {
      reference: procedure || report,
      url: procedureUrl(procedure || report)
    },
    // The document itself, kept beside the procedure rather than behind it.
    // procedure.reference holds whichever of the two the portal offered, so a
    // tenth-term vote records 2024/2721(RSP) and a ninth-term one A9-0162/2022,
    // and anything needing the document — the committee that wrote it — could
    // not tell which it had been given.
    document: report || null,
    summary: '',
    whatItMeans: [],
    outcome: {},
    // The committee that wrote the text, where the document names one. Which
    // committee is the Parliament's own record; the readable name is a caption,
    // because the portal's label for ENVI is "ENVI" and it publishes no
    // vocabulary that would name the subject instead.
    committee: committee ? committeeOn(committee, date) : null,
    // How many times the Parliament went to a roll-call on this text that day.
    // One record stands for all of them, and a text voted on fourteen times is
    // a different thing from one voted on once.
    rollCalls: Number(rollCalls) || 1,
    ballots: ballots,
    // Where a reader can check this vote at the Parliament: the roll-call
    // results it is recorded in, the minutes of the sitting, the procedure
    // file where there is one, and the data this was read from. Every shape
    // was tried against the Parliament's servers before it was written here —
    // see scripts/probe-vote-links.mjs.
    sources: sourcesFor(date, procedure || report),
    countries: {},
    _counted: counted
  };
  // The majority it needed, the result and where that comes from.
  settle(record, outcomeOf(decision), tallyOf(decision));
  // Who had put it forward, and who said afterwards they had meant otherwise.
  setAfter(record, 'tabledBy', authorsOf(decision), 'document');
  setAfter(record, 'corrections', correctionsOf(decision), 'ballots');
  return record;
}

/* A vote on the text as a whole, rather than on one amendment to it or on one
   part of it: a paragraph, a recital, a split vote (isPiece, vote-types.mjs).
   Amendments are the bulk of a plenary and the least of its meaning. The
   importer folds them into the text's own card, and the audit, which uses this
   same rule, does not count them. */
export function isFinalVote(decision) {
  return !isPiece(saidOf(decision), decision.decisionAboutId);
}

/* One card per text, which is what a sitting actually decided.

   A plenary day is dozens or hundreds of roll-calls on a handful of files. 18
   April 2023 is sixteen roll-calls on ten texts: the Emissions Trading System
   twice over, machinery products, the Social Climate Fund, sustainable carbon
   cycles — each voted on several times, as amendments, as rejections, and
   finally as a whole. Counting the ballots says sixteen. Counting what the
   Parliament decided says ten, and ten is what a reader means by "votes that
   day". HowTheyVote lists exactly those ten; this project listed four, having
   thrown away every text whose only roll-call that day was an amendment.

   So the roll-calls on one text collapse into one record. The record is built
   from the decision that best represents the text — the vote on the whole,
   where there was one, and otherwise the last roll-call taken on it — and it
   keeps every ballot of that decision, so nobody's vote is invented or
   averaged. rollCalls says how many there were, because a text voted on
   fourteen times is a different thing from one voted on once, and the record
   should not hide that.

   Texts are told apart by the document the Parliament files them under. A
   decision with no document code stands alone under its own label, which is
   right: an agenda request is its own text and shares nothing. */
export function oneVotePerText(rollCalls) {
  const groups = new Map();

  rollCalls.forEach(function (vote, index) {
    /* Three ways to say which text this is, in the order they can be trusted.

       The document code first, where the label carries one. Then the vote
       item, which is the Parliament's own unit for "the thing being voted on"
       and the only identity a tenth-term roll-call has: its decisions carry no
       code in the label, so on 23 October 2024 a hundred amendments to the 2025
       budget each fell into a group of their own and the site showed a hundred
       cards, every one of them titled "General budget of the European Union for
       the financial year 2025". They share one item; keyed on it they are one
       text, which is what they are.

       Only then the label, and only then the position in the sitting — which
       groups nothing with nothing, and is right for a vote that genuinely
       stands alone, like an agenda request. */
    const item = vote.item && (vote.item.activity_id || vote.item.id);
    const key = vote.code ||
      (item ? `item:${lastSegment(String(item))}` : '') ||
      `label:${vote.subject || vote.label || index}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(vote);
  });

  const chosen = [];
  groups.forEach(function (members) {
    // The vote on the text as a whole, where the sitting held one (standsFor,
    // vote-types.mjs, says which of several); otherwise the last roll-call on
    // it, which is as close as the day came to deciding. The last by its
    // number: the portal lists them in another order from one night to the next,
    // and each time the site got one more card for the same text.
    const whole = members.filter(function (vote) { return !vote.part; });
    const pick = standsFor((whole.length ? whole : members).map(function (vote) {
      return { label: vote.label, number: votingIdOf(vote.decision), vote: vote };
    })).vote;

    // The subject may be written on any of the sibling roll-calls: the label
    // that opens "Sustainable carbon cycles – A9-0066/2023 – …" names the text
    // that "A9-0066/2023 – Alexander Bernhuber – Motion for a resolution"
    // leaves unnamed. They are the same file, so either may speak for it. Of
    // "Request for urgent procedure: …" it is what comes behind that.
    const named = (members.map(function (vote) { return vote.subject; }).find(Boolean) || '').replace(URGENT, '');

    chosen.push(Object.assign({}, pick, {
      subject: pick.subject || named,
      rollCalls: members.length
    }));

    /* Every other vote on the text as a whole is a decision of its own, not a
       sibling to fold away. An agenda item can carry several: on 27 November
       2024 the election of the Commission shared one with two motions on it,
       and one card per item kept a motion and dropped the election; a report
       can carry the discharges of two agencies, and the Frontex one was lost
       behind the EUAA's. The audit found them a month later. Kept here, they
       are on the site the day they are voted — the same rule as the audit's,
       isFinalVote, so the two agree about what should be on file. */
    members.forEach(function (vote) {
      if (vote === pick || !isFinalVote(vote.decision)) return;
      chosen.push(Object.assign({}, vote, { subject: vote.subject || named, rollCalls: 1 }));
    });
  });

  return chosen;
}

/* The roll-calls of a sitting, each with the item it belongs to, the text it
   is on, what the label says it was about, and whether it is on a part of the
   text only. Null for a day on which none was held. The audit reads a sitting
   through this as well, so the two agree about what a day's cards are.

   `tiedOnly` leaves the items out where no roll-call points at one. Before
   2024 none does, and an item is then good for a name and nothing else, which
   the audit has no use for. */
export async function sittingRollCalls(date, tiedOnly) {
  const decisions = await getAll(`/meetings/MTG-PL-${date}/decisions`, {}, 500);
  if (!decisions.length) return null;
  const tied = decisions.some(function (decision) { return idsOf(decision.inverse_consists_of).length > 0; });

  /* The vote-result items are worth having and not worth losing a year over.
     They carry a subject where the decision's label carries a filing code, but
     the decision carries the ballots, the totals and the outcome — everything
     a record is — and the subject has a second route through the report. So a
     sitting whose items the portal will not serve is imported without them.

     This tolerance is for the items alone. The decisions above are fetched
     without it, because a sitting that silently imported as empty would, on a
     re-read, look like a day the Parliament did not vote. */
  let items = [];
  try {
    if (tied || !tiedOnly) items = await getAll(`/meetings/MTG-PL-${date}/vote-results`, {}, 500);
  } catch (error) {
    console.warn(`${date}: the portal would not serve the vote items ` +
      `(${error.message}). Titles for this sitting come from the reports instead.`);
  }
  const itemOf = itemFinder(items);

  return decisions.filter(isRollCall).map(function (decision) {
    const label = saidOf(decision);
    const code = votedText(label, date);
    return {
      decision: decision,
      item: itemOf(decision, code),
      code: code,
      label: label,
      subject: subjectFromLabel(label),
      part: !isFinalVote(decision)
    };
  });
}

/* `only`, when given, is a set of voting ids: those roll-calls and nothing
   else, each as a record of its own. It is for the votes the audit finds
   missing because they shared a text with another decision — the election
   of the Commission shares its agenda item with two motions on it, and one
   card per text kept a motion and dropped the election. */
export async function sittingVotes(date, everyRollCall, only) {
  const rollCalls = await sittingRollCalls(date);
  if (!rollCalls) return null;

  // Asked for by number, a vote is the card it would have been on the day, with
  // the roll-calls its text took, or, an amendment, one of its own.
  const cards = everyRollCall ? [] : oneVotePerText(rollCalls);
  const votes = everyRollCall || only
    ? rollCalls.filter(function (vote) { return !only || only.has(votingIdOf(vote.decision)); }).map(function (vote) {
      return cards.find(function (card) { return card.decision === vote.decision; }) || Object.assign({}, vote, { rollCalls: 1 });
    })
    : cards;

  /* Where neither route reaches a usable title, the report itself still has
     one, and a sitting turns on a handful of reports between a hundred votes —
     so this is a few requests, cached across the whole run, not one per vote.

     "No usable title", not "no item". An item can be published with an empty
     label, and testing for the item rather than for the title left those votes
     titled by their filing code with the answer one request away. */
  for (const vote of votes) {
    if (!vote.code) continue;
    // The document is asked for whenever nothing English is in hand yet — not
    // only when nothing is in hand at all. A vote item's short name is often
    // French alone while the document carries a full one in English, and
    // taking the first title rather than the best English one is what put
    // 1,088 votes on an English site in another language.
    if (looksEnglish(vote.subject)) continue;
    if (looksEnglish(englishOnly(vote.item && vote.item.activity_label))) continue;
    const found = plainSubject(await documentTitle(vote.code));
    if (found && (!vote.subject || looksEnglish(found))) vote.subject = found;
  }

  /* The committee is on the same document as the subject. Filled here for new
     imports; scripts/fetch-topics.mjs does the same for records already on
     file, so a whole term need not be read again to gain one field. */
  for (const vote of votes) {
    if (!vote.code) continue;
    vote.committee = await documentCommittee(vote.code);
  }

  return votes;
}

/* Every voting id already on file, and the record that holds it. The
   Parliament numbers each vote once, so holding the same number twice would
   put the same vote on the page twice — which is what a backfill over records
   written before this importer existed would otherwise do.

   Read on the way past, because every record is opened here anyway: what each
   filing number stands for, wherever a vote on file says so. */
async function alreadyHeld(outDir) {
  const directory = path.resolve(ROOT, outDir);
  const held = new Map();
  const cited = [];
  held.subjects = new Map();
  let names;
  try {
    names = await readdir(directory);
  } catch (error) {
    return held; // nothing imported yet
  }
  for (const name of names) {
    if (!name.endsWith('.json') || name === 'index.json') continue;
    try {
      const { sourceId, date, title, officialTitle, shortTitle, subtitle, document, procedure, votedOn } =
        JSON.parse(await readFile(path.join(directory, name), 'utf8'));
      if (sourceId !== undefined && sourceId !== null) held.set(String(sourceId), name);
      if (title) cited.push({ sourceId, date, title, officialTitle, shortTitle, subtitle, document, procedure, votedOn });
    } catch (error) {
      // a file that will not parse is the validator's problem, not this one's
    }
  }
  held.subjects = subjectsByCode(cited);
  return held;
}

/* --------------------------------------------------------------- the run */

function requestedDates(args) {
  if (args.date) return { from: String(args.date), until: String(args.date) };
  if (args.since) {
    return {
      from: String(args.since),
      until: args.until ? String(args.until) : new Date().toISOString().slice(0, 10)
    };
  }
  // Default: the last fortnight, which covers a plenary that has just finished.
  const until = new Date();
  const from = new Date(until.getTime() - 14 * 86400000);
  return { from: from.toISOString().slice(0, 10), until: until.toISOString().slice(0, 10) };
}

/* The same fields in the order the file has them, so that a night on which
   the Parliament changed nothing changes no file. */
export function inOrderOf(before, record) {
  const ordered = {};
  Object.keys(before).forEach(function (name) {
    if (record[name] !== undefined) ordered[name] = record[name];
  });
  return Object.assign(ordered, record);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const floor = typeof args.from === 'string' ? args.from : TERM_START;
  const outDir = typeof args.out === 'string' ? args.out : 'data/decisions';

  const members = await loadMembers(args);

  const window = requestedDates(args);
  const from = window.from < floor ? floor : window.from;
  const dates = await sittingDates(from, window.until);
  console.log(`${dates.length} sitting day${dates.length === 1 ? '' : 's'} between ${from} and ${window.until}.`);

  // --ids 170611,170398: only these roll-calls, each as its own record.
  const only = typeof args.ids === 'string'
    ? new Set(args.ids.split(/[\s,]+/).filter(Boolean))
    : null;

  const held = await alreadyHeld(outDir);
  const written = [];
  const taken = new Set();
  let collapsed = 0;
  let already = 0;
  let renamed = 0;

  for (const date of dates) {
    const votes = await sittingVotes(date, Boolean(args.all), only);
    if (!votes || !votes.length) {
      console.log(`${date}: no roll-call votes recorded.`);
      continue;
    }

    /* No filter here any more. sittingVotes has already collapsed the
       sitting's roll-calls into one per text, and dropping a text because the
       roll-call that represents it happens to be an amendment is exactly the
       mistake that left 18 April 2023 showing four votes where the Parliament
       decided ten things. --all now means "every roll-call, ungrouped", for
       anyone who wants the ballots rather than the decisions. */
    const built = votes.map(function (vote) {
      collapsed += Number(vote.rollCalls) || 1;
      const record = buildRecord(vote.decision, vote.item, members, date,
        vote.subject, vote.code, vote.rollCalls, vote.committee);
      const counted = record._counted;
      delete record._counted;
      return { vote: vote, record: record, counted: counted };
    });
    /* A vote is read again every night for a fortnight, and in that time the
       Parliament translates its names. One that is on file under another file
       name — the names in French made it — keeps that file, because its page
       and every link to it are called after it, and is only given the names it
       has today. One that is written anew keeps what this run did not read. */
    for (const one of built) {
      const name = held.get(String(one.record.sourceId));
      if (!name) continue;
      const text = await readFile(path.join(path.resolve(ROOT, outDir), name), 'utf8');
      const before = JSON.parse(text);
      if (name !== `${one.record.id}.json`) {
        one.record = before;
        one.held = { name: name, text: text };
        continue;
      }
      if (String(before.officialTitle || '').length > String(one.record.officialTitle || '').length) {
        setAfterTitle(one.record, 'officialTitle', before.officialTitle);
      }
      setAfterTitle(one.record, 'shortTitle', before.shortTitle);
      ['summary', 'whatItMeans', 'whatItMeansFrom', 'topics'].forEach(function (field) {
        if (before[field] && before[field].length !== 0) one.record[field] = before[field];
      });
      // No label in English today: the one on file may be, from an earlier day.
      if (!namesOf(one.vote.decision, one.vote.item).label) {
        ['subtitle', 'votedOn'].forEach(function (field) {
          if (before[field]) one.record[field] = before[field];
        });
      }
      one.record = inOrderOf(before, one.record);
    }

    /* The day's names are settled together: the budget is named once for
       ninety votes, and two laws can shorten to the same words. */
    nameVotes(built.map(function (one) { return one.record; }), {
      known: held.subjects,
      names: new Map(built.map(function (one) {
        return [votingIdOf(one.vote.decision), namesOf(one.vote.decision, one.vote.item)];
      }))
    });
    // The name can say what the label did not: "Objection pursuant to Rule 114(3)".
    built.forEach(function (one) { settle(one.record); });

    for (const { vote, record, counted, held: onFile } of built) {
      if (!record.ballots.length) continue;

      if (onFile) {
        already += 1;
        const text = JSON.stringify(record, null, 2) + '\n';
        if (text === onFile.text) continue;
        renamed += 1;
        console.log(`${args['dry-run'] ? 'would rename' : 'renamed'} ${onFile.name} — ${record.title}`);
        if (!args['dry-run']) await writeFile(path.join(path.resolve(ROOT, outDir), onFile.name), text, 'utf8');
        continue;
      }
      if (taken.has(record.id)) record.id += '-' + taken.size;
      taken.add(record.id);

      const unknown = record.ballots.length - counted;
      if (unknown) {
        console.warn(`${date}: ${unknown} of ${record.ballots.length} ballots name a member ` +
          'the directory does not know — run with --refresh-meps.');
      }

      // resolve, not join: an absolute --out must not end up under the repo.
      const directory = path.resolve(ROOT, outDir);
      const file = path.join(directory, `${record.id}.json`);
      const shown = path.relative(ROOT, file);
      const totals = tallyOf(vote.decision);
      const tally = `${record.outcome.result} ${totals.for}/${totals.against}/${totals.abstain}`;
      if (args['dry-run']) {
        console.log(`would write ${shown} — ${tally} — ${record.title}`);
      } else {
        await mkdir(directory, { recursive: true });
        await writeFile(file, JSON.stringify(record, null, 2) + '\n', 'utf8');
        console.log(`${shown} — ${tally} — ${record.title}`);
      }
      held.set(String(record.sourceId), `${record.id}.json`);
      written.push(record.id);
    }
  }

  console.log(`\n${written.length} text${written.length === 1 ? '' : 's'}` +
    (collapsed ? ` from ${collapsed} roll-calls` : '') +
    (already ? `, ${already} already held` : '') +
    (renamed ? `, ${renamed} of them renamed` : '') + '.');
  if ((written.length || renamed) && !args['dry-run']) {
    console.log('Next: node scripts/build-index.mjs, then node scripts/validate-data.mjs');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
