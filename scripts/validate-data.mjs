#!/usr/bin/env node
/*
 * Checks every decision file against the rules in docs/DATA-MODEL.md before it
 * is published. Run it locally, and let CI run it on every pull request:
 *
 *   node scripts/validate-data.mjs
 

*/

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { settleText } from './lib/voted-text.mjs';
import { settle } from './lib/majority.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const BODIES = ['parliament', 'council', 'commission'];
const POSITION_CODES = [0, 1, 2, 3];
const POSITIONS = ['for', 'against', 'abstain', 'absent', 'not-applicable'];
const VOTE_KEYS = ['for', 'against', 'abstain', 'absent'];

const problems = [];
const notes = [];

function fail(file, message) { problems.push(`${file}: ${message}`); }
function note(file, message) { notes.push(`${file}: ${message}`); }

async function readJSON(relative) {
  return JSON.parse(await readFile(path.join(ROOT, relative), 'utf8'));
}

/* The compact form: identities in the directory, votes as [id, position]. */
function checkBallots(file, decision, directory) {
  if (!Array.isArray(decision.ballots)) return;

  const seen = new Set();
  let unknown = 0;

  decision.ballots.forEach(function (ballot, i) {
    if (!Array.isArray(ballot) || ballot.length !== 2) {
      fail(file, `ballot ${i} is not a [member id, position] pair`);
      return;
    }
    if (typeof ballot[0] !== 'number') fail(file, `ballot ${i} has a non-numeric member id`);
    if (!POSITION_CODES.includes(ballot[1])) {
      fail(file, `ballot ${i} has position ${ballot[1]}; expected 0 for, 1 against, 2 abstain, 3 absent`);
    }
    if (seen.has(ballot[0])) fail(file, `member ${ballot[0]} votes twice`);
    seen.add(ballot[0]);
    if (directory && !directory[ballot[0]]) unknown += 1;
  });

  if (!directory) {
    note(file, `${decision.ballots.length} ballots, but no member directory to resolve them ` +
      '— run scripts/fetch-plenary.mjs --refresh-meps');
    return;
  }

  if (unknown) {
    fail(file, `${unknown} ballots name members the directory does not know`);
  }

  // Every member state should be represented in a plenary roll-call. A missing
  // one usually means the directory is behind, not that a country abstained.
  const represented = new Set();
  decision.ballots.forEach(function (ballot) {
    const member = directory[ballot[0]];
    if (member && member.country) represented.add(member.country);
  });
  const absent = MEMBER_CODES.filter((code) => !represented.has(code));
  if (absent.length) {
    note(file, `no member from ${absent.join(', ')} appears in this roll-call`);
  }

  /* A record from before a country left the Union names members it no longer
     has. The United Kingdom sat until 31 January 2020 in a 751-seat House, so
     every roll-call before that date carries 73 ballots from a state that is
     not on this map.

     Those ballots stay. They were cast, they are in the Parliament's own
     record, and dropping them would mean publishing a total that disagrees
     with the source — on a site whose whole argument is that every number can
     be checked. The map paints the Union as it is; the count is the count
     that was taken. This says so out loud rather than leaving a reader to
     wonder why the seats do not add up. */
  const outside = [...represented].filter((code) => !MEMBER_CODES.includes(code)).sort();
  if (outside.length) {
    note(file, `${outside.join(', ')} voted in this roll-call and is not a member state today — ` +
      'the ballots are kept so the totals match the Parliament, and the map shows the Union as it is');
  }
}

/* Who put the text forward, and what members said afterwards they had meant:
   both as scripts/lib/published.mjs reads them off the Parliament's data. */
function checkSaid(file, decision) {
  if ('tabledBy' in decision && !(Array.isArray(decision.tabledBy) && decision.tabledBy.length &&
      decision.tabledBy.every((name) => typeof name === 'string' && name))) {
    fail(file, 'tabledBy must be a list of names, or be left out');
  }
  if (!('corrections' in decision)) return;
  const corrections = decision.corrections;
  if (!Array.isArray(corrections) || !corrections.length ||
      !corrections.every((one) => Array.isArray(one) && one.length === 2 && typeof one[0] === 'number' &&
        [0, 1, 2].includes(one[1]))) {
    fail(file, 'corrections must be [member id, position] pairs, 0 for, 1 against, 2 abstain, or be left out');
    return;
  }
  if (new Set(corrections.map((one) => one[0])).size !== corrections.length) {
    fail(file, 'a member corrects their vote twice');
  }
}

/* The document a vote stands under is the one its label names, and what is
   quoted is quoted from that one. 54 votes once quoted another group's motion
   on the same subject (scripts/lib/voted-text.mjs). Tried on a copy. */
function checkText(file, decision) {
  const { ballots, ...rest } = decision;
  if (settleText(JSON.parse(JSON.stringify(rest)))) {
    fail(file, 'it is filed under, or quotes, a text that was not the one voted on — run ' +
      'node scripts/fetch-summaries.mjs --tidy');
  }
  const lines = decision.whatItMeans || [];
  const from = decision.whatItMeansFrom || {};
  if (lines.length && !(from.reference && from.url)) fail(file, 'whatItMeans is quoted from nowhere: whatItMeansFrom is missing');
  if (lines.length && !(Array.isArray(from.paragraphs) && from.paragraphs.length === lines.length &&
      from.paragraphs.every((n) => Number.isInteger(n) && n > 0))) {
    fail(file, 'whatItMeansFrom.paragraphs must give the number of each paragraph quoted');
  }
}

function checkDecision(file, decision, states) {
  const seats = Object.fromEntries(states.map((s) => [s.code, s.seats]));
  const codes = Object.keys(seats);

  ['id', 'body', 'title', 'date', 'outcome'].forEach((key) => {
    if (!decision[key]) fail(file, `missing "${key}"`);
  });

  // A summary is editorial: imported records arrive without one and an editor
  // writes it. Worth flagging, not worth blocking a publish over.
  if (!decision.summary) note(file, 'no summary yet — an editor should write one');
  if (!BODIES.includes(decision.body)) fail(file, `body must be one of ${BODIES.join(', ')}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(decision.date || '')) fail(file, 'date must be YYYY-MM-DD');
  if (!['sample', 'verified'].includes(decision.status)) fail(file, 'status must be "sample" or "verified"');
  if (decision.status === 'sample' && !decision.dataNote) {
    fail(file, 'a sample record must carry a dataNote saying so — readers have to be able to tell');
  }
  if (!Array.isArray(decision.sources) || !decision.sources.length) {
    fail(file, 'every decision needs at least one source');
  }
  checkSaid(file, decision);
  checkText(file, decision);

  // "Adopted" stood on votes that had more in favour than against and had
  // failed, because they took more than half of all members. Tried on a copy.
  if (settle(Object.assign({}, decision))) {
    fail(file, 'the majority it needed, or the result worked out from it, is not what ' +
      'scripts/lib/majority.mjs makes it — run node scripts/settle-results.mjs');
  }

  const countries = decision.countries || {};

  // A compact record carries its member states inside the ballots; the page
  // resolves them through the directory. Coverage is checked there instead.
  const compact = Array.isArray(decision.ballots) && decision.ballots.length;
  if (!compact) {
    const missing = codes.filter((code) => !countries[code]);
    if (missing.length) {
      fail(file, `no entry for ${missing.join(', ')} — all 27 member states must appear`);
    }
  }
  Object.keys(countries).filter((code) => !seats[code])
    .forEach((code) => fail(file, `"${code}" is not an EU member state code`));

  Object.entries(countries).forEach(([code, country]) => {
    const where = `${file} [${code}]`;

    if (country.position && !POSITIONS.includes(country.position)) {
      fail(where, `position "${country.position}" is not one of ${POSITIONS.join(', ')}`);
    }
    if (decision.body === 'council' && !country.position) {
      fail(where, 'a Council decision needs a recorded position for every member state');
    }

    if (Array.isArray(country.mepGroups) && country.mepGroups.length) {
      let total = 0;
      country.mepGroups.forEach((group) => {
        if (!group.group) fail(where, 'a group row has no group name');
        const cast = VOTE_KEYS.reduce((sum, key) => sum + (group[key] || 0), 0);
        if (cast !== group.seats) {
          fail(where, `group ${group.group}: votes total ${cast} but the group holds ${group.seats} seats`);
        }
        total += group.seats || 0;
      });
      if (total !== seats[code]) {
        fail(where, `group seats total ${total}, but ${code} holds ${seats[code]} seats`);
      }
    }

    if (Array.isArray(country.meps) && country.meps.length) {
      if (country.meps.length !== seats[code]) {
        note(where, `${country.meps.length} MEPs listed, ${seats[code]} seats — check for vacancies`);
      }
      country.meps.forEach((mep) => {
        if (!mep.name) fail(where, 'an MEP row has no name');
        if (!VOTE_KEYS.includes(mep.vote)) fail(where, `MEP "${mep.name}" has vote "${mep.vote}"`);
      });
    }

    if (country.impact && country.impact.value != null && typeof country.impact.value !== 'number') {
      fail(where, 'impact.value must be a number');
    }
    if (country.impact && typeof country.impact.value === 'number' && !country.impact.note) {
      fail(where, 'an impact figure needs a note explaining what it measures');
    }

  });
}

function checkGeometry(file, geo, states) {
  const drawn = geo.features
    .filter((feature) => feature.properties.member !== false)
    .map((feature) => feature.properties.code)
    .sort();
  const expected = states.map((state) => state.code).sort();
  if (drawn.join() !== expected.join()) {
    fail(file, 'the map outline and the member-state list disagree');
  }
}

const reference = await readJSON('data/reference/member-states.json');
const states = reference.states;
const MEMBER_CODES = states.map((state) => state.code);

if (states.length !== 27) fail('member-states.json', `${states.length} member states listed, expected 27`);
const totalSeats = states.reduce((sum, state) => sum + state.seats, 0);
if (totalSeats !== 720) fail('member-states.json', `seats total ${totalSeats}, expected 720`);

checkGeometry('eu-countries.geo.json', await readJSON('data/eu-countries.geo.json'), states);

let directory = null;
try {
  const cache = await readJSON('data/reference/meps.json');
  directory = cache.members && Object.keys(cache.members).length ? cache.members : null;
} catch (error) {
  directory = null;
}

/* Every member should have a face and the party they were elected for: both
   are in the Parliament's own record of them, and both are what a reader looks
   for first. A member who has just arrived will be missing them until the next
   run of scripts/fetch-profiles.mjs, so this says so rather than failing. */
if (directory) {
  const ids = Object.keys(directory);
  const faceless = ids.filter((id) => !directory[id].photo);
  // One or two new members wait for the monthly profile run. Most of them
  // without one means that something wrote the directory anew and lost it.
  if (faceless.length > ids.length / 10) {
    fail('data/reference/meps.json', `${faceless.length} of ${ids.length} members have no portrait — run node scripts/fetch-profiles.mjs --all`);
  }
  const partyless = ids.filter((id) => !directory[id].party);
  if (faceless.length) {
    note('meps.json', `${faceless.length} of ${ids.length} members have no portrait — ` +
      'run npm run profiles');
  }
  if (partyless.length) {
    note('meps.json', `${partyless.length} of ${ids.length} members have no national party — ` +
      'run npm run profiles');
  }
}

/* Where somebody sat before: two places or more, each with the day it began,
   in order. An error here would put a member in the wrong group on every vote
   of theirs, so it stops the publish. */
for (const [id, member] of Object.entries(directory || {})) {
  for (const field of ['groups', 'parties']) {
    const places = member[field];
    if (places === undefined) continue;
    if (!Array.isArray(places) || places.length < 2) {
      fail('meps.json', `${id}: ${field} is a history, so it has two entries or more`);
      continue;
    }
    places.forEach((place, at) => {
      if (!Array.isArray(place) || !/^\d{4}-\d{2}-\d{2}$/.test(place[0]) || !place[1] || typeof place[1] !== 'string') {
        fail('meps.json', `${id}: ${field} has an entry that is not a day and a name`);
      } else if (at && !(places[at - 1][0] < place[0])) {
        fail('meps.json', `${id}: ${field} is not in the order of its days`);
      } else if (at && places[at - 1][1] === place[1]) {
        fail('meps.json', `${id}: ${field} names ${place[1]} twice running`);
      }
    });
  }
}

const index = await readJSON('data/decisions/index.json');

/* The Parliament numbers each vote once. Two records carrying the same number
   are the same vote twice, which puts it on the page twice — and is exactly
   what happened when records written by different importers met. */
const bySource = new Map();

// The votes of the earlier Parliaments are listed in files of their own.
const everyEntry = index.decisions.slice();
for (const term of (index.terms || []).filter((row) => row.file)) {
  everyEntry.push(...(await readJSON(term.file)).decisions);
}

for (const entry of everyEntry) {
  // The index no longer carries the path; every record lives at its id.
  entry.file = entry.file || `data/decisions/${entry.id}.json`;
  const decision = await readJSON(entry.file);
  if (decision.id !== entry.id) fail(entry.file, `id "${decision.id}" does not match the index entry "${entry.id}"`);
  checkDecision(path.basename(entry.file), decision, states);
  checkBallots(path.basename(entry.file), decision, directory);

  if (decision.sourceId === undefined || decision.sourceId === null) continue;
  const key = String(decision.sourceId);
  const first = bySource.get(key);
  if (first) {
    fail(path.basename(entry.file), `holds the Parliament's vote ${key}, which ${first} already holds`);
  } else {
    bySource.set(key, path.basename(entry.file));
  }
}

// What is said of a thousand records is said once, with how many.
const said = new Map();
notes.forEach(function (message) {
  const [, file, text] = /^([^:]*): ([\s\S]*)$/.exec(message);
  said.set(text, (said.get(text) || []).concat(file));
});
said.forEach(function (files, text) {
  if (files.length > 3) console.log(`note  ${files.length} records: ${text}`);
  else files.forEach((file) => console.log(`note  ${file}: ${text}`));
});
if (problems.length) {
  problems.forEach((message) => console.error(`FAIL  ${message}`));
  console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'} found.`);
  process.exit(1);
}
console.log(`OK — ${everyEntry.length} decisions, ${states.length} member states, ${totalSeats} seats.`);
