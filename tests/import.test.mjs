/* Checks the one piece of logic that turns the Parliament's records into this
   project's. The fixtures are cut down from real answers of the open data
   portal, so a change in its shape shows up here rather than on the site.
   Run with `npm test`. No framework — node is enough. 

*/

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import {
  normaliseGroup, countryCode, lastSegment, english, isRollCall, ballotsOf, tallyOf,
  groupsOf, partiesOf, setPast, documentPath
} from '../scripts/lib/portal.mjs';
import {
  buildRecord, isFinalVote, procedureReference, documentReference, voteRuleOf, outcomeOf, slug,
  plainTitle, subjectFromLabel, oneVotePerText, mergedMembers
} from '../scripts/fetch-plenary.mjs';
import { authorsOf, correctionsOf, unknownAuthors, rightText, saidOf } from '../scripts/lib/published.mjs';
import { oddOnTheDay, twoRapporteurs, rapporteurIn, sameName, rapporteursOn, anothersReport } from '../scripts/lib/odd-labels.mjs';
import { setAfter } from '../scripts/lib/record.mjs';
import { committeeOn } from '../scripts/lib/committees.mjs';
import { foldSessions, withAdopted, locationOf, termNumber } from '../scripts/fetch-sessions.mjs';
import { sittingOn, dayAfter } from '../scripts/sitting-day.mjs';
import { shorten, looksEnglish, looksVerbStripped, englishPart } from '../scripts/lib/titles.mjs';
import { splitLabel } from '../scripts/lib/headlines.mjs';
import { nameVotes, subjectsByCode, tidyCode, nameOnFile } from '../scripts/lib/naming.mjs';
import { topicsFor } from '../scripts/lib/topics.mjs';
import { compareWords } from '../scripts/lib/compare-pages.mjs';
import { memberWords } from '../scripts/lib/member-pages.mjs';
import { compareFacts } from '../scripts/lib/compare-cards.mjs';
import { smallPng, readPng } from '../scripts/lib/small-png.mjs';
import { scriptWithoutNotes, styleWithoutNotes, pageWithoutNotes } from '../scripts/lib/plain-code.mjs';
import { opensOnOeil } from '../scripts/lib/ep-sources.mjs';
import { bulletsFrom, quotesFrom, operativeParagraphs, isProcedural } from '../scripts/lib/operative.mjs';
import { votedText, textOf, settleText } from '../scripts/lib/voted-text.mjs';
import { placeOn, groupOn, linesOf } from '../scripts/lib/group-lines.mjs';
import { voteType, isPiece, standsFor, NOT_THE_TEXT, MEANING } from '../scripts/lib/vote-types.mjs';
import { folded, forwarded } from '../scripts/fold-pieces.mjs';
import { merged } from '../scripts/merge-records.mjs';
import { seatsOn, majorityOfAll, ruleOf, carried, settle, shortOf, derived } from '../scripts/lib/majority.mjs';
import { figures, stamp } from '../scripts/stamp-coverage.mjs';
import { restamp, toGitLab } from '../scripts/stamp-repo.mjs';
import { termOf as termAt, currentTerm, spanOf, labelOf, newTerms, allTerms } from '../scripts/lib/terms.mjs';
import { termOf as minutesTerm } from '../scripts/lib/ep-sources.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const read = async (name) => JSON.parse(await readFile(path.join(here, 'fixtures', name), 'utf8'));

const decisions = (await read('decisions.json')).data;
const items = (await read('vote-results.json')).data;
const meetings = (await read('meetings.json')).data;
const members = await read('members.json');

const [finalVote, amendment, showOfHands] = decisions;
const item = items[0];

/* ------------------------------------------------------------ reading names */

assert.equal(lastSegment('person/197628'), '197628');
assert.equal(lastSegment('http://publications.europa.eu/resource/authority/country/FRA'), 'FRA');
assert.equal(english({ fr: 'Vote final', en: 'Final vote' }), 'Final vote');
assert.equal(english({ fr: 'Vote final' }), 'Vote final', 'any language beats none');
assert.equal(english(null), '');

// The Parliament writes Greece EL and its groups its own way; this project has
// one spelling for each, and the map has no EL.
assert.equal(countryCode('FRA'), 'FR');
assert.equal(countryCode('GRC'), 'GR');
assert.equal(countryCode('EL'), 'GR');
/* This asserted null, on the reasoning that a former member state is not a
   member state. True, and it erased the 73 members the United Kingdom sent to
   the ninth term — whose votes are now held here, and have to belong to
   somebody. It is a member state on the days it sat. */
assert.equal(countryCode('GBR'), 'GB', 'the United Kingdom sat until 31 January 2020');
assert.equal(normaliseGroup('PPE'), 'EPP');
assert.equal(normaliseGroup('Verts/ALE'), 'Greens/EFA');
assert.equal(normaliseGroup('Some New Group'), 'Some New Group', 'unknown groups pass through');

/* ---------------------------------------------------------------- the votes */

assert.ok(isRollCall(finalVote), 'an electronic roll call is a roll call');
assert.ok(!isRollCall(showOfHands), 'a show of hands names nobody, so it is not one');

assert.deepEqual(tallyOf(finalVote), { for: 3, against: 1, abstain: 1 });
const ballots = ballotsOf(finalVote);
assert.equal(ballots.length, 5);
assert.deepEqual(ballots[0], [1001, 0], '[member id, 0 = for]');
assert.deepEqual(ballots.find((ballot) => ballot[0] === 1003), [1003, 1], '1 = against');
assert.deepEqual(ballots.find((ballot) => ballot[0] === 1005), [1005, 2], '2 = abstain');
assert.deepEqual(ballots.map((ballot) => ballot[0]).slice().sort((a, b) => a - b),
  ballots.map((ballot) => ballot[0]), 'ballots come back in member order');

// The whole text, or one amendment to it. The portal marks an amendment by the
// thing it amends, so this is read from the record rather than from its wording.
assert.ok(isFinalVote(finalVote));
assert.ok(!isFinalVote(amendment));

/* -------------------------------------------------------------- references */

assert.equal(procedureReference('eli/dl/proc/2023-0212'), '2023/0212');
assert.equal(documentReference('eli/dl/doc/A-10-2026-0185'), 'A10-0185/2026');
assert.equal(procedureReference('eli/dl/doc/A-10-2026-0185'), null);
assert.equal(slug('2023/0212'), '2023-0212');

assert.equal(voteRuleOf('(Majority of votes cast required)').rule, 'simple-majority');
assert.equal(voteRuleOf('(Majority of Parliament\'s component Members)').rule, 'absolute-majority');

assert.equal(outcomeOf(amendment), 'rejected', 'the portal stated this one');
assert.equal(outcomeOf(finalVote), null, 'and did not state this one');
assert.equal(outcomeOf({ decision_outcome: 'def/ep-statuses/ADOPTED' }), 'adopted');
assert.equal(outcomeOf({ had_decision_outcome: 'def/ep-decision-outcomes/ADOPTED' }), 'adopted', 'under its other name too');
assert.equal(outcomeOf({ decision_outcome: 'def/ep-statuses/NOT_ADOPTED' }), null, 'a word nobody here knows decides nothing');

/* Who had put it forward: the ways the Parliament writes it, all of them read
   off real answers. */
{
  const by = (label) => authorsOf({ responsible_organization_label: { en: label } });
  const motion = (heading) => authorsOf({ headingLabel: { en: heading } });
  assert.deepEqual(authorsOf(amendment), ['The Left', 'Greens/EFA']);
  assert.equal(authorsOf(finalVote), null, 'the final vote on a law has no author');
  assert.deepEqual(by('PPE'), ['EPP'], 'under the names this site uses');
  assert.deepEqual(by('S&D\nThe Left'), ['S&D', 'The Left']);
  assert.deepEqual(by('Verts/ALE, S&D, The Left'), ['Greens/EFA', 'S&D', 'The Left']);
  assert.deepEqual(by('committee'), ['committee']);
  assert.deepEqual(by('rapporteur'), ['rapporteur']);
  assert.deepEqual(by('Members'), ['Members']);
  assert.deepEqual(by('ENVI Committee'), ['ENVI']);
  assert.equal(by('original text'), null, 'a paragraph voted apart was tabled by nobody');
  assert.equal(by('eredeti szöveg'), null, 'whatever language that is said in');
  assert.deepEqual(by('ECR, The Left, PfE, MEPs'), ['ECR', 'The Left', 'PfE', 'Members']);
  assert.deepEqual(by('The Left Verts/ALE Renew'), ['The Left', 'Greens/EFA', 'Renew'], 'the commas forgotten');
  assert.deepEqual(motion('Motion for a resolution B10-0431/2026\n(ECR)'), ['ECR']);
  assert.deepEqual(motion('Motion for a resolution B10-0301/2026\n(LIBE, Members)'), ['LIBE', 'Members']);
  assert.deepEqual(motion('Joint motion for a resolution RC-B10-0441/2026\n(PPE, S&D, ECR, Renew, Verts/ALE, Members)'),
    ['EPP', 'S&D', 'ECR', 'Renew', 'Greens/EFA', 'Members']);
  assert.equal(motion('Provisional agreement'), null);
  assert.equal(motion('Annex: Agreement'), null);
  // One name nobody here knows: a list without it would be wrong, so none is given.
  assert.equal(by('ECR, New Group'), null);
  assert.deepEqual([...unknownAuthors], [['ECR, New Group', 1]], 'and the log says so');
  // The same field where the English is missing: "original text", in Hungarian.
  assert.equal(authorsOf({ responsible_organization_label: { hu: 'eredeti szöveg' } }), null);
  assert.equal(unknownAuthors.size, 1);
}

// What members said afterwards they had meant, [member, position], in member
// order; said twice, two ways, it is nobody's to choose.
assert.deepEqual(correctionsOf(amendment), [[1002, 0], [1003, 2], [1004, 0]]);
assert.equal(correctionsOf(finalVote), null);
assert.deepEqual(correctionsOf({ had_voter_intended_favor: 'person/7', had_voter_intended_against: ['person/8', 'person/9'],
  had_voter_intended_abstention: ['person/9'] }), [[7, 0], [8, 1]]);

// A field goes where a reader of the file looks for it, and only when it changes.
{
  const held = { id: 'x', document: 'B10-1', summary: '' };
  assert.ok(setAfter(held, 'tabledBy', ['ECR'], 'document'));
  assert.deepEqual(Object.keys(held), ['id', 'document', 'tabledBy', 'summary']);
  assert.ok(!setAfter(held, 'tabledBy', ['ECR'], 'document'));
  assert.ok(setAfter(held, 'tabledBy', ['PfE'], 'document'));
  assert.ok(setAfter(held, 'tabledBy', null, 'document'));
  assert.ok(!('tabledBy' in held) && !setAfter(held, 'tabledBy', null, 'document'));
}

// A committee goes by the name it had on the day.
assert.equal(committeeOn('ENVI', '2025-01-19').label, 'Environment, Public Health and Food Safety');
assert.equal(committeeOn('ENVI', '2025-01-20').label, 'Environment, Climate and Food Safety');
assert.equal(committeeOn('LIBE', '2020-03-01').short, 'Civil Liberties');

/* --------------------------------------------------------------- a record */

const record = buildRecord(finalVote, item, members, '2026-07-09');

assert.equal(record.body, 'parliament');
assert.equal(record.status, 'verified');
assert.equal(record.date, '2026-07-09');
assert.equal(record.sourceId, 195719);
assert.equal(record.id, 'ep-2026-07-09-2023-0212-195719');
assert.equal(record.title, 'Establishment of the digital euro',
  'the item gives the record its readable title, without the clerk\'s marking');

// *** is consent, ***I ***II ***III the readings of the ordinary legislative
// procedure, * consultation. None of it means anything to a reader, and the
// record keeps the procedure in its own field.
assert.equal(plainTitle('Air passenger rights ***III'), 'Air passenger rights');
assert.equal(plainTitle('EU-Morocco Agreement: amendment ***'), 'EU-Morocco Agreement: amendment');
assert.equal(plainTitle('Consultation of somebody *'), 'Consultation of somebody');
assert.equal(plainTitle('An asterisk*inside a word stays'), 'An asterisk*inside a word stays');
assert.equal(record.procedure.reference, '2023/0212');
assert.equal(record.voteRuleLabel, 'Majority of votes cast');
assert.equal(record.outcome.result, 'adopted', '3 for beats 1 against');
assert.match(record.outcome.headline, /derived/, 'and the record says the result was derived');
assert.match(record.dataNote, /follows from the totals/);
assert.equal(record._counted, 5, 'every voter was found in the directory');

// Where the Parliament states the result, its word stands over the arithmetic.
const stated = buildRecord(amendment, item, members, '2026-07-09');
assert.equal(stated.outcome.result, 'rejected');
assert.doesNotMatch(stated.outcome.headline, /derived/);
assert.doesNotMatch(stated.dataNote, /follows from the totals/);
assert.match(stated.subtitle, /Article 3/, 'an amendment says which part it changed');

// The identities live in the directory; a record stores only [id, position].
assert.deepEqual(record.countries, {}, 'identities are not repeated per record');
/* A record stays small because the identities live in the directory and the
   ballots are [id, position] pairs — not because it is shy about saying where
   it came from. The four provenance links cost about 450 characters once, per
   record; the guard is here to catch a name or a country creeping in beside
   every ballot, and at this size it still does. */
assert.ok(JSON.stringify(record).length < 1900, 'a record stays small');
assert.ok(!/\bname\b/.test(JSON.stringify(record.ballots)), 'ballots carry no names');

// The importer never invents the parts that are editorial.
assert.equal(record.summary, '');
assert.deepEqual(record.whatItMeans, []);

// The source is named: the open data the record was read from.
/* A record names the documents it can be checked against, not the portal's
   front door. The roll-call results lead — that is the document the vote is
   recorded in — and the machine-readable data this project counted from is
   still there, at the end, for anyone recounting it. */
assert.ok(record.sources.length >= 3, 'a record cites at least three places');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)));
assert.equal(record.sources[0].role, 'record');
assert.match(record.sources[0].url, /europarl\.europa\.eu\/doceo\/document\/PV-\d+-\d{4}-\d{2}-\d{2}-RCV_EN\.html/);
assert.ok(record.sources.some((source) => /data\.europarl\.europa\.eu/.test(source.url)),
  'the data it was read from is still cited');
assert.ok(record.sources.every((source) => source.label && source.role));

// A member the directory does not know is counted, not silently dropped.
assert.equal(buildRecord(finalVote, item, {}, '2026-07-09')._counted, 0);

/* ------------------------------------------------------- the plenary calendar */

assert.equal(locationOf(meetings[0]), 'Strasbourg');
assert.equal(locationOf(meetings[3]), 'Brussels');
assert.equal(locationOf({}), null, 'no locality, no guess');

// The portal names a term "org/ep-10"; reading that as a number gives NaN, and
// every sitting of the term gets filtered away.
assert.equal(termNumber('org/ep-10'), 10);
assert.equal(termNumber(meetings[0].parliamentary_term), 10);
assert.equal(termNumber(null), null);

const days = meetings
  .filter((meeting) => meeting.had_activity_type.indexOf('PLENARY') !== -1)
  .map((meeting) => ({ date: meeting.activity_date, location: locationOf(meeting) }));
const sessions = foldSessions(days);
assert.equal(sessions.length, 2, 'consecutive sitting days are one session');
assert.deepEqual(sessions[0], { start: '2026-07-06', end: '2026-07-08', location: 'Strasbourg', days: 3 });
assert.deepEqual(sessions[1], { start: '2026-07-22', end: '2026-07-22', location: 'Brussels', days: 1 });
assert.ok(sessions[0].start < sessions[1].start, 'sessions come back in order');
// The adopted calendar says what comes after the last session the portal lists,
// and nothing about the time it does list: a session may have been moved.
const planned = [{ start: '2026-07-20', end: '2026-07-21' }, { start: '2027-01-18', end: '2027-01-21' }];
assert.deepEqual(withAdopted(sessions, planned).slice(2), [{ start: '2027-01-18', end: '2027-01-21', adopted: true }]);
assert.equal(withAdopted([], planned).length, 2);

/* ------------------------------------------------- expanding the short form */

// data.js runs in the browser; load it here with a stand-in for window so the
// expansion the whole page depends on is actually covered.
const shim = { matchMedia: () => ({ matches: false }) };
new Function('window', await readFile(path.join(here, '../assets/js/data.js'), 'utf8'))(shim);

const expanded = shim.Data.expandBallots(JSON.parse(JSON.stringify(record)), members);
assert.deepEqual(Object.keys(expanded.countries).sort(), ['DE', 'FI', 'GR']);
assert.equal(expanded.countries.DE.meps.length, 3);
assert.deepEqual(expanded.countries.DE.meps.map((mep) => mep.name),
  ['Ada Fixture', 'Bo Sample', 'Cato Placeholder']);
assert.deepEqual(expanded.countries.DE.mepGroups.find((group) => group.group === 'EPP'),
  { group: 'EPP', seats: 2, for: 1, against: 1, abstain: 0, absent: 0 });
assert.equal(expanded.expanded.unknown, 0);

// Group rows must account for exactly their own members — the validator relies on it.
for (const country of Object.values(expanded.countries)) {
  const seats = country.mepGroups.reduce((sum, group) => sum + group.seats, 0);
  assert.equal(seats, country.meps.length);
  for (const group of country.mepGroups) {
    assert.equal(group.for + group.against + group.abstain + group.absent, group.seats);
  }
}

// The amendment's own record: whose it was, and who corrected their vote. Each
// stands by the ballot it belongs to, and the ballots stay as they were cast.
{
  const change = buildRecord(amendment, item, members, '2026-07-09');
  assert.deepEqual(change.tabledBy, ['The Left', 'Greens/EFA']);
  assert.deepEqual(change.corrections, [[1002, 0], [1003, 2], [1004, 0]]);
  assert.deepEqual(change.ballots.find((ballot) => ballot[0] === 1002), [1002, 1]);
  assert.ok(!('tabledBy' in record) && !('corrections' in record), 'and nothing is said where the Parliament says nothing');
  const shown = shim.Data.expandBallots(JSON.parse(JSON.stringify(change)), members);
  const said = Object.values(shown.countries).flatMap((country) => country.meps).map((mep) => [mep.id, mep.vote, mep.meant]);
  assert.deepEqual(said.sort((a, b) => a[0] - b[0]), [[1001, 'against', null], [1002, 'against', 'for'],
    [1003, 'for', 'abstain'], [1004, 'against', 'for'], [1005, 'abstain', null]]);
}

/* A vote belongs to the day it was taken, so its members stand under the group
   and the party of that day. Cut down from two members' own records: one whose
   group was dissolved in July 2024 and who has held two offices in the next
   one, and one who left her party for none in June 2023 and joined another the
   year after. What ended before July 2019 is not this site's to tell. */
{
  const sat = (kind, organization, startDate, endDate, role = 'MEMBER') => ({
    organization, role: 'def/ep-roles/' + role, membershipClassification: 'def/ep-entities/' + kind,
    memberDuring: { startDate, ...(endDate ? { endDate } : {}) }
  });
  const names = { 'org/5588': 'ID', 'org/7150': 'PfE', 'org/5704': 'Renew', 'org/2966': 'ALDE',
    'org/5299': 'Democraten 66', 'org/6231': 'Independent', 'org/6524': 'Volt', 'org/4114': 'Democraten 66' };
  const nameOf = async (organization) => names[organization] || null;

  const one = { hasMembership: [
    sat('EU_POLITICAL_GROUP', 'org/7150', '2026-10-20', null, 'CHAIR_CO'),
    sat('NATIONAL_POLITICAL_GROUP', 'org/5299', '2019-07-02', '2024-07-15'),
    sat('EU_POLITICAL_GROUP', 'org/5588', '2019-07-02', '2024-07-15'),
    sat('COMMITTEE_PARLIAMENTARY_STANDING', 'org/6562', '2024-07-19'),
    sat('EU_POLITICAL_GROUP', 'org/7150', '2024-07-16', '2026-10-19', 'CHAIR')
  ] };
  const other = { hasMembership: [
    sat('EU_POLITICAL_GROUP', 'org/2966', '2014-07-01', '2019-07-01'),
    sat('EU_POLITICAL_GROUP', 'org/5704', '2019-07-02', '2024-07-15'),
    sat('NATIONAL_POLITICAL_GROUP', 'org/6524', '2024-05-15', '2024-07-15'),
    sat('NATIONAL_POLITICAL_GROUP', 'org/4114', '2014-07-01', '2019-07-01'),
    sat('NATIONAL_POLITICAL_GROUP', 'org/5299', '2019-07-02', '2023-06-15'),
    sat('NATIONAL_POLITICAL_GROUP', 'org/6231', '2023-06-16', '2024-05-14')
  ] };
  assert.deepEqual(await groupsOf(one, nameOf), [['2019-07-15', 'ID'], ['2024-07-16', 'PfE']]);
  assert.deepEqual(await groupsOf(other, nameOf), [['2019-07-15', 'Renew']]);
  assert.deepEqual(await partiesOf(other, nameOf),
    [['2019-07-15', 'Democraten 66'], ['2023-06-16', 'Independent'], ['2024-05-15', 'Volt']]);
  // Someone who sat before July 2019 and went on sitting is counted from then.
  assert.deepEqual(await groupsOf({ hasMembership: [sat('EU_POLITICAL_GROUP', 'org/5588', '2015-06-15')] }, nameOf),
    [['2019-07-15', 'ID']]);
  // The register put right before the first vote, and a name spelled otherwise,
  // are no change.
  const parties = async (id) => ({ a: '-', b: 'Liste Renaissance', c: 'Visu Latvijai!-LNNK', d: 'Visu Latvijai! - LNNK' })[lastSegment(id)];
  assert.deepEqual(await partiesOf({ hasMembership: [sat('NATIONAL_POLITICAL_GROUP', 'org/a', '2019-07-02', '2019-07-03'),
    sat('NATIONAL_POLITICAL_GROUP', 'org/b', '2019-07-04')] }, parties), [['2019-07-15', 'Liste Renaissance']]);
  assert.deepEqual(await partiesOf({ hasMembership: [sat('NATIONAL_POLITICAL_GROUP', 'org/c', '2019-07-02', '2024-07-15'),
    sat('NATIONAL_POLITICAL_GROUP', 'org/d', '2024-07-16')] }, parties), [['2019-07-15', 'Visu Latvijai! - LNNK']]);
  // A name that cannot be read leaves the whole history out, and what was
  // known before stays; one place is not a history, and takes an old one away.
  assert.equal(await groupsOf({ hasMembership: [sat('EU_POLITICAL_GROUP', 'org/5588', '2019-07-02', '2024-07-15'),
    sat('EU_POLITICAL_GROUP', 'org/9999', '2024-07-16')] }, nameOf), null);
  assert.equal(await groupsOf(null, nameOf), null);
  const kept = { groups: [['2019-07-15', 'ID'], ['2024-07-16', 'PfE']] };
  setPast(kept, 'groups', null);
  assert.equal(kept.groups.length, 2);
  setPast(kept, 'groups', [['2019-07-15', 'ID']]);
  assert.ok(!('groups' in kept));

  const people = {
    1: { name: 'One', country: 'FR', group: 'PfE', party: 'RN', groups: [['2019-07-15', 'ID'], ['2024-07-16', 'PfE']] },
    2: { name: 'Two', country: 'NL', group: 'Renew', party: 'Volt',
      parties: [['2019-07-15', 'Democraten 66'], ['2023-06-16', 'Independent'], ['2024-05-15', 'Volt']] },
    3: { name: 'Three', country: 'NL', group: 'EPP', party: 'CDA' }
  };
  const on = (date) => {
    const vote = shim.Data.expandBallots({ date, countries: {}, ballots: [[1, 0], [2, 1], [3, 2]] }, people);
    return Object.values(vote.countries).flatMap((country) => country.meps).map((mep) => mep.group + ' ' + mep.party).sort();
  };
  assert.deepEqual(on('2020-12-18'), ['EPP CDA', 'ID RN', 'Renew Democraten 66']);
  assert.deepEqual(on('2023-06-15'), ['EPP CDA', 'ID RN', 'Renew Democraten 66'], 'the last day counts');
  assert.deepEqual(on('2023-06-16'), ['EPP CDA', 'ID RN', 'Renew Independent'], 'and so does the first');
  assert.deepEqual(on('2024-07-15'), ['EPP CDA', 'ID RN', 'Renew Volt']);
  assert.deepEqual(on('2024-07-16'), ['EPP CDA', 'PfE RN', 'Renew Volt']);
  assert.deepEqual(Object.values(shim.Data.expandBallots({ date: '2026-12-01', countries: {}, ballots: [[4, 0]] },
    { 4: { name: 'Four', country: 'HR', group: 'S&D', party: null, parties: [['2019-07-15', 'SDP'], ['2026-10-08', '-']] } })
    .countries).map((country) => country.meps[0].party), [null], '"-" is no party');
  // The rows per group are made of the same groups.
  const old = shim.Data.expandBallots({ date: '2020-12-18', countries: {}, ballots: [[1, 0]] }, people);
  assert.deepEqual(old.countries.FR.mepGroups.map((row) => row.group), ['ID']);
}

/* How most of a group voted: more than half of those of it who cast a vote, by
   the group each sat with that day. */
{
  const people = {};
  const put = (from, n, group, more) => { for (let i = 0; i < n; i += 1) people[from + i] = { group: group, ...more }; };
  put(100, 5, 'EPP');
  put(200, 4, 'ECR');
  put(300, 3, 'NI');
  put(400, 3, 'PfE', { groups: [['2019-07-15', 'ID'], ['2024-07-16', 'PfE']] });
  const ballots = [[100, 0], [101, 0], [102, 0], [103, 1], [104, 2], [200, 0], [201, 0], [202, 1], [203, 1],
    [300, 1], [301, 1], [302, 1], [400, 2], [401, 2], [402, 3], [999, 0]];
  const lines = linesOf({ date: '2020-04-16', ballots: ballots }, people);
  assert.deepEqual([...lines], [['EPP', 0], ['ID', 2]], 'half is not most, no group is none, and staying away is no vote');
  assert.deepEqual([...linesOf({ date: '2024-07-17', ballots: ballots }, people)], [['EPP', 0], ['PfE', 2]]);
  assert.equal(groupOn(people[400], '2024-07-15'), 'ID');
  assert.equal(groupOn(undefined, '2024-07-15'), 'NI');
  // One rule for the day, here and in the page.
  const page = await readFile(path.join(here, '..', 'assets/js/data.js'), 'utf8');
  assert.ok(page.includes('function placeOn(places, day)'));
  assert.equal(placeOn([['2019-07-15', 'ID'], ['2024-07-16', 'PfE']], '2019-07-02'), 'ID', 'before the first is the first');
}

// A ballot for somebody the directory has never heard of is counted, not crashed on.
const orphaned = shim.Data.expandBallots({ ballots: [[999999, 0]], countries: {} }, members);
assert.equal(orphaned.expanded.unknown, 1);
assert.deepEqual(Object.keys(orphaned.countries), []);

/* The schedule reads the Parliament's calendar instead of guessing at Monday
   to Thursday, so the reading has to be right at every edge: the first day, the
   last day, the grace day after it, and the day past that. And it has to say
   yes when it cannot tell, because importing on a quiet day writes nothing
   while missing a sitting loses a day of votes. */
const calendar = [
  { start: '2026-09-14', end: '2026-09-17', location: 'Strasbourg' },
  { start: '2026-10-07', end: '2026-10-08', location: 'Brussels' },
  { start: '2026-11-03', end: '2026-11-03', location: 'Brussels' }
];
assert.equal(sittingOn('2026-09-13', calendar).sitting, false, 'the day before is not a sitting');
assert.equal(sittingOn('2026-09-14', calendar).sitting, true, 'the first day is');
assert.equal(sittingOn('2026-09-17', calendar).sitting, true, 'the last day is');
assert.equal(sittingOn('2026-09-18', calendar).sitting, true, 'the day after is, for the late details');
assert.equal(sittingOn('2026-09-19', calendar).sitting, false, 'two days after is not');
assert.equal(sittingOn('2026-11-03', calendar).sitting, true, 'a one-day session is');
assert.equal(sittingOn('2026-11-04', calendar).sitting, true, 'and its grace day');
// A month into the future of the last session: the calendar is stale, so import.
assert.equal(sittingOn('2026-12-20', calendar).sitting, true, 'a stale calendar means yes');
assert.equal(sittingOn('2026-09-19', []).sitting, true, 'no calendar means yes');
assert.equal(sittingOn('2026-09-19', null).sitting, true, 'an unreadable calendar means yes');
assert.equal(dayAfter('2026-12-31'), '2027-01-01', 'the grace day crosses the year');
assert.equal(dayAfter('2028-02-28'), '2028-02-29', 'and the leap day');

/* A card is read by running down it, so a headline has to start with its
   subject. These are the openings that stood in the way of that. */
assert.equal(shorten('Council decision on guidelines for the employment policies of the Member States'),
  'Guidelines for the employment policies of the Member States', 'the instrument and its preposition go');
assert.equal(shorten('Council regulation establishing the Instrument for Nuclear Safety Cooperation'),
  'Establishing the Instrument for Nuclear Safety Cooperation', 'the instrument goes, the verb stays');
assert.equal(shorten('Regulation amending the Multiannual financial framework 2014-2020'),
  'Amending the Multiannual financial framework 2014-2020', 'a vote amending a thing is not the thing');
assert.equal(shorten('The progressive resumption of tourism services in the EU'),
  'Progressive resumption of tourism services in the EU', 'no headline opens on "The"');
assert.equal(shorten('Amending Regulation (EU) 2017/2107 laying down management measures'),
  'Amending Regulation (EU) 2017/2107 laying down management measures', 'a good title is left alone');
assert.equal(shorten('The EU'), 'The EU', 'and a title with nothing to spare keeps its article');

/* The United Kingdom sat in the ninth term and this archive holds 26 of its
   sitting days. Mapping it to null erased 74 members, whose ballots then
   counted as nobody's. */
assert.equal(countryCode('GBR'), 'GB', 'the portal spells it GBR');
assert.equal(countryCode('UK'), 'GB', 'the Union spells it UK');
assert.equal(countryCode('EL'), 'GR', 'and Greece EL, which ISO spells GR');
assert.equal(countryCode('ZZZ'), null, 'a country nobody uses is still nothing');

/* A former member state is named and nothing more: these figures feed the
   qualified-majority arithmetic and the seat counts, and a state that has left
   takes no part in either. */
const reference = JSON.parse(await readFile(new URL('../data/reference/member-states.json', import.meta.url), 'utf8'));
assert.equal(reference.states.length, 27, 'the sitting Parliament is still 27 states');
assert.ok(reference.former.length >= 1, 'and the ones that left are recorded apart from them');
for (const state of reference.former) {
  assert.ok(state.code && state.name, 'a former state has a code and a name');
  assert.equal(state.seats, undefined, 'and claims no seats');
  assert.equal(state.population, undefined, 'and no population');
  assert.equal(state.memberships, undefined, 'and no memberships');
  assert.ok(!reference.states.some((row) => row.code === state.code), 'and is not also a member');
}

/* Which references the Legislative Observatory answers for, established by
   opening one of each in a browser rather than by reasoning about it. Half
   this site's "check it at the European Parliament" links used to open Error
   404, which is the one kind of broken link this project cannot afford. */
assert.equal(opensOnOeil('2024/2721(RSP)'), true, 'a procedure reference with its type');
assert.equal(opensOnOeil('2024/0159M(NLE)'), true, 'including the M form');
assert.equal(opensOnOeil('A9-0002/2020'), true, 'a report code, which OEIL resolves');
assert.equal(opensOnOeil('C9-0161/2020'), true, 'and a Council one');
assert.equal(opensOnOeil('2019/0806'), false, 'a procedure number with no type: 404');
assert.equal(opensOnOeil('RC-B9-0006/2019'), false, 'a joint motion: 404');
assert.equal(opensOnOeil(''), false, 'and nothing is not a reference');

/* Three of the Parliament's own sentences under a vote, chosen by a rule
   anybody can apply to the same document and get the same three back. */
const motion = [
  'MOTION FOR A RESOLUTION on search and rescue in the Mediterranean',
  '– having regard to the Geneva Convention of 1951, in particular Article 33 thereof,',
  '1. Welcomes the Commission proposal on search and rescue and looks forward to further work;',
  '3. Calls on Member States and Frontex to step up their efforts in support of search and rescue;',
  '6. Recalls that Member States shall take the measures necessary to ensure that infringements are punishable;',
  '9. Calls on Member States to maintain their ports open to NGO vessels;'
].join('\n');

const asks = bulletsFrom(motion);
assert.equal(asks.length, 3, 'three bullets');
/* Demands first, and among them the one a reader takes in at a glance: the
   66-character paragraph says as much as the 96-character one above it. */
assert.ok(/^Calls on Member States to maintain/.test(asks[0]),
  'the shorter demand leads');
assert.ok(/^Calls on Member States and Frontex/.test(asks[1]),
  'the longer demand follows it');
assert.ok(/^Recalls|^Welcomes/.test(asks[2]),
  'and both demands outrank what the Parliament merely observes');
assert.ok(asks.every((line) => !/^\d/.test(line)), 'the paragraph number comes off');
assert.ok(asks.every((line) => !/[;]$/.test(line)), 'and the closing semicolon');
assert.ok(!asks.some((line) => /having regard/.test(line)), 'a recital is not something a vote asks for');

/* A legislative consent asks for nothing: it approves a text. Quoting it is
   not possible and inventing something is not allowed, so it yields nothing. */
assert.deepEqual(bulletsFrom('DRAFT LEGISLATIVE RESOLUTION\n– having regard to the draft Council decision,'),
  [], 'a document with no operative paragraph gives no bullets');
assert.deepEqual(bulletsFrom(''), [], 'and neither does an empty one');

// A paragraph the length of a page is not a bullet; it stays in the document.
const huge = '4. Calls on the Commission ' + 'to consider every possible aspect '.repeat(20) + ';';
assert.deepEqual(operativeParagraphs(huge), [], 'a half-page paragraph is left where it is');

/* A committee's report carries the opinions of other committees behind it, and
   those are numbered paragraphs opening on the same verbs. What the Committee
   on Fisheries would have liked stood first under the vote on the EU's
   biodiversity strategy. The headings are listed at the top as well. */
const report = [
  'MOTION FOR A EUROPEAN PARLIAMENT RESOLUTION', 'EXPLANATORY STATEMENT', 'OPINION OF THE COMMITTEE ON FISHERIES',
  'INFORMATION ON ADOPTION IN COMMITTEE RESPONSIBLE',
  'MOTION FOR A EUROPEAN PARLIAMENT RESOLUTION',
  '1. Welcomes the ambition of the EU Biodiversity Strategy for 2030 and its aims;',
  '83. Calls on the Commission to count MPAs in international targets only once they are appropriately managed;',
  '84. Instructs its President to forward this resolution to the Council and the Commission.',
  'EXPLANATORY STATEMENT',
  '1. Calls on readers of this statement to bear in mind that it is not a resolution;',
  'OPINION OF THE COMMITTEE ON FISHERIES (25.3.2021)', 'SUGGESTIONS',
  '3. Calls on the Commission to do what the Committee on Fisheries would like;',
  '21. Requests that the above prerequisites also apply to all new MPAs;'
];
assert.deepEqual(quotesFrom(report.join('\n')), [
  { text: 'Calls on the Commission to count MPAs in international targets only once they are appropriately managed', paragraph: 83 },
  { text: 'Welcomes the ambition of the EU Biodiversity Strategy for 2030 and its aims', paragraph: 1 }
], 'only what was voted on, and where it stands');
assert.deepEqual(bulletsFrom(['1. Welcomes the ambition of the strategy for 2030 and all of its aims;', '2. Regrets that it was not written very much earlier;',
  '1. Calls on the Commission to do what another committee would like;'].join('\n')).length, 2,
  'counting from one again is another list, whatever stands over it');
assert.deepEqual(bulletsFrom('21. Requests that the above prerequisites also apply to all new MPAs;'), [], 'half of the paragraph before it');
assert.deepEqual(bulletsFrom('4. Strongly urges them to put an end to this practice without any delay;'), [], 'and so is "them"');
assert.deepEqual(bulletsFrom(['2. Notes that journalists have been arrested in Tunisia since the elections;',
  '3. Strongly condemns the arrests of journalists in Tunisia since the elections;',
  '4. Calls attention to the arrests of journalists in Tunisia since the elections;',
  '5. Calls, in this context, for the immediate release of all the journalists detained in Tunisia;'].join('\n')),
['Calls, in this context, for the immediate release of all the journalists detained in Tunisia',
  'Strongly condemns the arrests of journalists in Tunisia since the elections',
  'Notes that journalists have been arrested in Tunisia since the elections'], 'the verb may come second, and "Calls attention to" is another one');

/* Which text a vote was on: the first number in its own label. The item on the
   agenda lists every group's motion on the subject and not the joint one. */
assert.equal(votedText('RC-B10-0482/2026 – After § 1 – Am 4/2', '2026-10-22'), 'RC-B10-0482/2026');
assert.equal(votedText('Revision of the EU Emissions Trading System – A9-0162/2022 – Peter Liese – Rejection – Am 682', '2023-04-18'), 'A9-0162/2022');
assert.equal(votedText('Cambodia: the case of opposition leader Kem Sokha - RC- B9-0169/2023 - Proposal for a resolution', '2023-03-16'), 'RC-B9-0169/2023');
assert.equal(votedText('The case of Abdulhadi Al-Khawaja in Bahrain – RC-B9-0558/s2022 – § 5/2', '2022-12-15'), 'RC-B9-0558/2022');
assert.equal(votedText('2024/0017(COD) – 04 02 02 – Am 386', '2024-04-24'), null);
assert.equal(documentPath('RC-B9-0375/2020'), 'RC-9-2020-0375', 'a joint motion is filed without the letter of its parts');
assert.equal(documentPath('B9-0154/2019'), 'B-9-2019-0154');
assert.equal(documentPath('A10-0104/2025'), 'A-10-2025-0104');
assert.equal(documentPath('2024/2721(RSP)'), null);
{
  const others = { ...item, based_on_a_realization_of: ['eli/dl/doc/B-10-2026-0487', 'eli/dl/doc/B-10-2026-0482'], inverse_consists_of: [] };
  const joint = { ...finalVote, activity_label: { en: 'RC-B10-0482/2026 – Motion for a resolution (as a whole)' } };
  assert.equal(buildRecord(joint, others, members, '2026-10-22').document, 'RC-B10-0482/2026', 'not the first motion on the list');
  assert.equal(buildRecord(joint, others, members, '2026-10-22').procedure.reference, 'RC-B10-0482/2026');
  assert.equal(buildRecord({ ...finalVote, activity_label: { en: 'Motion for a resolution' } }, others, members, '2026-10-22').document, null,
    'and none where nothing says which');

  const filed = { date: '2022-06-09', title: 'Global threats to abortion rights', subtitle: 'B9-0299/2022 – Motion for a resolution (text as a whole) — vote in plenary',
    document: 'B9-0289/2022', procedure: { reference: 'B9-0289/2022', url: 'x' }, sources: [{ role: 'record' }, { role: 'procedure', label: 'x' }, { role: 'data' }],
    whatItMeans: ['Calls for something else'], whatItMeansFrom: { reference: 'B9-0289/2022', url: 'x' } };
  assert.equal(textOf(filed), 'B9-0299/2022');
  assert.ok(settleText(filed));
  assert.deepEqual([filed.document, filed.procedure.reference, filed.sources[1].label, filed.sources.length, 'whatItMeans' in filed, 'whatItMeansFrom' in filed],
    ['B9-0299/2022', 'B9-0299/2022', 'Procedure file for B9-0299/2022', 3, false, false], 'the quotes of another motion go');
  assert.ok(!settleText(filed), 'a second pass changes nothing');
  assert.equal(textOf({ date: '2024-01-01', title: 'A vote', subtitle: 'vote in plenary', document: 'A9-0001/2024' }), 'A9-0001/2024');
}

/* What the Parliament does with the paper is not what the vote asks for.
   These formulas close almost every resolution it passes — 564 of the first
   1,378 bullets, 41%, were one of them. */
assert.equal(isProcedural('Instructs its President to forward this resolution to the Council'), true);
assert.equal(isProcedural('Instructs its President to forward its position to the Commission'), true);
assert.equal(isProcedural('Calls on the Commission to refer the matter to Parliament if it intends to amend its proposal'), true);
assert.equal(isProcedural('Calls on the Council to notify Parliament if it intends to depart from the text approved'), true);
assert.equal(isProcedural('Asks the Council to consult Parliament again if it intends to substantially amend the Commission proposal'), true);
assert.equal(isProcedural('Calls on the Commission to withdraw its proposal'), true, 'nature restoration was adopted');
assert.equal(isProcedural('Calls on the Commission to refer the matter to the Parliament again if it replaces its proposal'), true);
assert.equal(isProcedural('Calls on the Commission to withdraw the proposal for a regulation and to submit a new one'), false);
assert.equal(isProcedural('Rejects the Commission’s proposal to cut cohesion funding, and calls for more'), false);
assert.equal(isProcedural('Calls on Member States to maintain their ports open to NGO vessels'), false,
  'and a real demand is not procedural');
assert.equal(isProcedural('Urges the Commission to withdraw its draft implementing regulation'), false);

assert.deepEqual(
  bulletsFrom(['1. Instructs its President to forward this resolution to the Council;',
    '2. Calls on Member States to maintain their ports open to NGO vessels;'].join('\n')),
  ['Calls on Member States to maintain their ports open to NGO vessels'],
  'the closing formula is dropped and the demand kept');

/* A paragraph ending on a colon opens a list and says nothing without it.
   Sorting by length put those at the very top, which is how "Calls on the
   Commission and the agencies to:" became a summary of a vote. */
assert.deepEqual(bulletsFrom('4. Calls on the Commission and the agencies to:'), [],
  'the opening line of a list is not a bullet');
assert.deepEqual(bulletsFrom('7. Calls on the EIB to implement the recommendations, namely'), [],
  'and neither is a sentence that trails off into one');
assert.deepEqual(bulletsFrom('5. Calls on the Member States to effectively combat child poverty;'),
  ['Calls on the Member States to effectively combat child poverty'],
  'a complete short sentence is exactly what is wanted');

/* Canada is drawn in an inset, and an inset must never cost the Union an
   inch: the frame is fitted to the member states, and a box of somewhere else
   takes no part in fitting it. Laid out with and without Canada, every member
   state has to land on exactly the same pixels. */
{
  const { default: vm } = await import('node:vm');
  const context = { window: {}, Math };
  vm.createContext(context);
  vm.runInContext(await readFile(new URL('../assets/js/projection.js', import.meta.url), 'utf8'), context);
  const Projection = context.window.Projection;
  const geo = JSON.parse(await readFile(new URL('../data/eu-countries.geo.json', import.meta.url), 'utf8'));
  const withoutCanada = { type: geo.type, features: geo.features.filter((f) => f.properties.code !== 'CA') };

  const paths = (collection, wide) => Object.fromEntries(
    Projection.layout(collection, 760, 700, 12, { insets: true, wide: wide }).shapes
      .filter((shape) => shape.member).map((shape) => [shape.code, shape.path]));
  assert.deepEqual(paths(geo, false), paths(withoutCanada, false),
    'adding an inset moves or resizes no member state by a single pixel, on a phone');
  assert.deepEqual(paths(geo, true), paths(withoutCanada, true),
    'or on a laptop');

  // On a laptop Canada sits at the left side of the map, below Greenland and
  // level with the United Kingdom; on a phone, below Spain.
  const laid = (wide) => Projection.layout(geo, 760, 700, 12, { insets: true, wide: wide }).shapes;
  const where = (wide) => laid(wide).find((shape) => shape.code === 'CA').inset;
  const extent = (code) => {
    const ys = [...laid(true).find((shape) => shape.code === code).path
      .matchAll(/[ML]-?[\d.]+ (-?[\d.]+)/g)].map((match) => Number(match[1]));
    return { top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  assert.ok(where(true).x < 40, 'on a laptop, at the left side');
  assert.ok(where(true).y > extent('GL').bottom && where(true).y > extent('IS').bottom,
    'below Greenland and Iceland');
  const middle = where(true).y + where(true).h / 2;
  assert.ok(middle > extent('GB').top && middle < extent('GB').bottom, 'level with the United Kingdom');
  assert.ok(where(false).y > 550, 'on a phone, in the corner below Spain');

  // The map can name the box itself, in drawing units — on a laptop with a
  // band of sea beside the drawing, Canada goes into it — and Europe still
  // does not move.
  const west = { x: -50, y: 207, w: 100, h: 111 };
  const placed = Projection.layout(geo, 760, 700, 12, { insets: true, wide: true, places: { CA: west } });
  assert.deepEqual(placed.shapes.find((shape) => shape.code === 'CA').inset, west,
    'Canada goes where the map puts it');
  assert.deepEqual(Object.fromEntries(placed.shapes.filter((shape) => shape.member)
    .map((shape) => [shape.code, shape.path])), paths(geo, true), 'and Europe stays where it was');

  const drawn = Projection.layout(geo, 760, 700, 12, { insets: true }).shapes;
  const canada = drawn.find((shape) => shape.code === 'CA');
  assert.ok(canada && canada.inset, 'the map draws Canada, in an inset');
  assert.ok(canada.inset.x >= 0 && canada.inset.x + canada.inset.w <= 760, 'inside the frame');

  // The story card and the preview pictures do not ask for insets.
  assert.ok(!Projection.layout(geo, 400, 470, 6).shapes.some((shape) => shape.code === 'CA'),
    'and the cards, laid out by hand without it, are drawn as they were');
}

// What was put to the vote, read from the label.
{
  const is = (subtitle, votedOn) => voteType({ subtitle: subtitle + ' — vote in plenary', votedOn });
  assert.equal(is('', 'Proposition de rejet - Am 72'), 'Motion to reject');
  assert.equal(is('', 'Accord provisoire - Am 69'), 'Provisional agreement',
    'an agreement tabled as an amendment is a vote on the agreement');
  assert.equal(is('A9-0228/2020 - Ondřej Kovařík - Provisional Agreement - Am 2'), 'Provisional agreement');
  assert.equal(is('A9-0161/2023 – Jan Huitema – Am 10'), 'Amendment');
  assert.equal(is('B9-0154/2019- Am 69/3'), 'Amendment', 'a hyphen with no space before it still splits');
  assert.equal(is('B9-0239/2019 - § 11/2'), 'Part of the text');
  assert.equal(is('C10-0119/2024 – Provisional agreement (Commission proposal – unamended)'),
    'Provisional agreement', 'the type is not always the last part');
  assert.equal(is('A9-0015/2020 - Lucy Nethsingha - Decision'), 'Proposal for a decision');
  assert.equal(is('A10-0197/2025 – Jörgen Warborn – Request for referral back (Rule 60(4))'),
    'Referral back to committee');
  assert.equal(is('Alternative dispute resolution – A9-0001/2020 – Jane Doe – Am 3'), 'Amendment',
    'a word in the title does not outrank what the last part says');
  assert.equal(is('B10-0322/2025 – Motion for a resolution'), 'Motion for a resolution');
  assert.equal(is('2024/0017(COD)'), null, 'a label naming no type gets none, not a guess');
  assert.ok(isProcedural('Considers that the financial implications of the requested proposal should be covered by existing budgetary allocations'),
    'the closing line of a request for legislation asks for nothing');
  assert.equal(voteType({ subtitle: 'vote in plenary' }), null);
  assert.equal(voteType({ title: 'Monday’s agenda – Request by The Left Group – ECB', subtitle: 'vote in plenary' }),
    'Agenda request', 'an agenda change is named in its title');
  assert.equal(voteType({ title: 'Ordre du jour de mercredi - Demande des groupes S&D et Renew' }), 'Agenda request');
  assert.equal(voteType({ title: 'Implementing the 2030 Agenda', subtitle: 'B9-0001/2021 – Motion for a resolution' }),
    'Motion for a resolution', 'the 2030 Agenda is not an agenda request');
  for (const type of NOT_THE_TEXT) assert.ok(MEANING[type], `${type} says what its result means`);
}

// Which Parliament a date belongs to: one table, data/reference/terms.json.
{
  assert.equal(termAt('2024-07-16'), 10, 'the tenth from its first sitting');
  assert.equal(termAt('2024-07-15'), 9);
  assert.equal(termAt('2019-07-02'), 9);
  assert.equal(termAt('2012-03-01'), 8, 'before the earliest on file: the earliest');
  assert.equal(minutesTerm('2025-05-07'), 10, 'the minutes addresses read the same table');
  assert.equal(spanOf(9), '2019–2024');
  assert.equal(labelOf(10, 10), 'This Parliament');
  assert.equal(labelOf(9, 10), 'Previous Parliament');
  assert.equal(labelOf(9, 11), 'Ninth Parliament', 'after an election the ninth is named, not "previous"');
  assert.ok(currentTerm('2026-10-07').term >= 10);

  // The next election, as the calendar refresh will see it in 2029.
  const known = allTerms();
  const days = [
    { date: '2029-06-20', term: 10 },
    { date: '2029-07-17', term: 11 },
    { date: '2029-07-16', term: 11 },
    { date: '2029-09-10', term: 11 },
    { date: '2029-07-18', term: null }
  ];
  assert.deepEqual(newTerms(known, days), [{ term: 11, start: '2029-07-16' }],
    'a new Parliament is added with its first sitting day');
  const after = [{ term: 11, start: '2029-07-16' }].concat(known);
  assert.equal(termAt('2029-07-16', after), 11);
  assert.equal(termAt('2029-07-15', after), 10, 'the last days of the old Parliament stay in it');
  assert.equal(currentTerm('2029-10-01', after).term, 11);
  assert.deepEqual(newTerms(after, days), [], 'and only once');
}

// The About page's figures come from the audit, and the claim of
// completeness is only made when the audit supports it.
{
  const report = { checked: '2026-10-07', window: { from: '2024-07-16' }, sittings: 119,
    rollCallVotes: 6319, finalVotes: 723, onFile: 685, unpublished: [1, 2], disagreeing: [], missing: [] };
  const page = '<td data-coverage="onFile">647</td> <span data-coverage="verdict">old</span> <b data-coverage="nope">x</b>';
  const done = stamp(page, figures(report));
  assert.ok(done.includes('<td data-coverage="onFile">685</td>'));
  assert.ok(/every vote on a text .* is here/.test(done));
  assert.ok(done.includes('<b data-coverage="nope">x</b>'), 'an unknown field is left alone');
  const behind = stamp(page, figures(Object.assign({}, report, { missing: [{}, {}, {}] })));
  assert.ok(!/every vote on a text .* is here/.test(behind), 'no claim of completeness when votes are missing');
  assert.ok(behind.includes('3 votes on a text'));
  assert.equal(figures(report).amendments, '5,596');
}

// One card per text for its amendments, but every vote on a text as a whole
// is a card of its own, as the audit expects.
{

  const vote = (id, label, extra) => Object.assign({
    decision: Object.assign({ notation_votingId: id, activity_label: { en: label } }, extra || {}),
    item: { activity_id: 'item-2877' }, code: null, label: label, subject: '', part: false
  });
  const day = [
    vote('170722', 'Motion for a resolution B10-0200/2024'),
    vote('170611', 'Election of the Commission'),
    vote('170700', 'Am 3', { decisionAboutId: 'x' }),
    vote('170726', 'Motion for a resolution B10-0201/2024')
  ];
  const kept = oneVotePerText(day).map((v) => v.decision.notation_votingId).sort();
  assert.deepEqual(kept, ['170611', '170722', '170726'],
    'the election is kept beside the motions on the same item; the amendment is folded');
  // A split vote on one paragraph is part of the text, even on the day it is
  // held, when the portal has not yet marked it as anything.
  const split = [
    vote('197457', 'A10-0237/2026 - Hilde Vautmans - Proposition de résolution (ensemble du texte)'),
    vote('197847', 'A10-0237/2026 - Hilde Vautmans - § 1, point au/2'),
    vote('197855', 'A10-0237/2026 - Hilde Vautmans - Considérant F/2')
  ].map((v) => Object.assign(v, { part: /§|Considérant/.test(v.label), code: 'A10-0237/2026' }));
  assert.deepEqual(oneVotePerText(split).map((v) => v.decision.notation_votingId), ['197457'],
    'paragraph and recital votes fold into the vote on the whole text');
  const { isFinalVote } = await import('../scripts/fetch-plenary.mjs');
  assert.equal(isFinalVote(split[2].decision), false, 'and the audit does not count them');
  assert.equal(voteType({ subtitle: 'A10-0237/2026 - Hilde Vautmans - Considérant F/2 — vote in plenary' }), 'Part of the text');
  const budget = [1, 2, 3].map((n) => vote('5' + n, 'Am ' + n, { decisionAboutId: 'x' }))
    .concat([vote('59', 'Motion for a resolution')]);
  assert.equal(oneVotePerText(budget).length, 1, 'a hundred amendments still make one card');

  /* A law's adoption is tabled as an amendment, and is no amendment. On
     10 April 2024 the Migration and Asylum Pact was adopted, and what the site
     had of it was the request to vote on the amendments first, refused. */
  const law = (id, last, extra) => {
    const label = 'A9-0152/2023 – Tomas Tobé – ' + last;
    return Object.assign(vote(id, label, extra), { code: 'A9-0152/2023', part: !isFinalVote({ activity_label: { en: label }, ...extra }) });
  };
  const pact = [
    law('1', 'Provisional agreement – Am 473', { decisionAboutId: 'x' }),
    law('2', 'Request to vote on the amendments to the draft legislative act'),
    law('3', 'Article 7, § 2 – Am 489', { decisionAboutId: 'x' }),
    law('4', 'Proposal for rejection – Am 2', { decisionAboutId: 'x' })
  ];
  const cards = oneVotePerText(pact);
  assert.deepEqual(cards.map((v) => v.decision.notation_votingId).sort(), ['1', '2', '4'],
    'the adoption, the request and the motion to reject; the amendment is folded');
  assert.equal(cards.find((v) => v.rollCalls === 4).decision.notation_votingId, '1', 'the adoption stands for the text');

  const pieces = ['Am 5', 'After § 14 – Am 33', 'A9-0001/2021 - Gilles Lebreton - § 22/1 09/03/2021 16:47:58.618', 'Annex, recommendation 16/3',
    'A10-0223/2025 – Ondřej Knotek – Article 1 – § 1 – point 2; Regulation (EU) 2021/1119 – Article 4 – paragraph 3/2',
    'Block 3', 'After § 10 - am: 8', '04 02 02 - Am 386'];
  assert.deepEqual(pieces.filter((label) => !isPiece(label)), [], 'an amendment or a part, however it is written');
  const own = ['Provisional agreement – Am 190', 'Accord provisoire - Am 69', 'Proposal for rejection – Am 1= 2= 7=', 'Rejection – Am 682',
    'Motion for a resolution (as a whole)', 'Commission proposal', 'Request to vote on the amendments to the draft legislative act',
    'Election of the Commission', 'Ongoing hearings under Article 7(1) TEU regarding Hungary'];
  assert.deepEqual(own.filter((label) => isPiece(label)), [], 'a decision on the text, or on what becomes of it');
  assert.ok(isPiece('Something nobody has seen', 'x'), 'the portal marks it as an amendment');

  // The two side by side on file: the piece goes, and what it counted stays.
  const filed = (id, label, more) => ({ sourceId: id, date: '2026-10-06', subtitle: label + ' — vote in plenary', ...more });
  const whole = filed(197484, 'A10-0225/2026 – Estelle Ceulemans – Motion for a resolution (as a whole)', { rollCalls: 1 });
  const annex = filed(197643, 'A10-0225/2026 – Estelle Ceulemans – Annex, recommendation 16/3', { rollCalls: 17 });
  const eve = filed(197001, 'A10-0225/2026 – Estelle Ceulemans – § 4', { date: '2026-10-05' });
  const lone = filed(197002, 'B10-0423/2026 – § 24', { rollCalls: 3 });
  const put = folded([annex, whole, eve, lone]);
  assert.deepEqual(put.away, [annex], 'not the one of another day, nor the one that is all its text has');
  assert.deepEqual([...put.counted], [[whole, 17]]);

  assert.equal(rightText(126314, 'B9-0425/2020 - Recital N'), 'RC-B9-0426/2020 - Recital N', 'the label had the wrong text');
  assert.equal(rightText(126203, 'B9-0425/2020 - Resolution'), 'B9-0425/2020 - Resolution');
  assert.equal(rightText('125904', 'A9-0621/2020 - Esteban González Pons - Decision'), 'A9-0261/2020 - Esteban González Pons - Decision');
  assert.equal(rightText(130719, 'Plan pluriannuel - A9-0149/2021 - Giuseppe Ferrandino'), 'Plan pluriannuel - A9-0149/2020 - Giuseppe Ferrandino',
    'the plan for bluefin tuna, and not the report on artificial intelligence a year later');
  assert.equal(rightText(130116, 'A9-0056/2021 - Petri Sarvamaa - § 115/1'), 'A9-0044/2021 - Petri Sarvamaa - § 115/1');
  assert.equal(rightText(129618, 'A9-0056/2021 - Pascal Durand - § 19 - Am 6'), 'A9-0056/2021 - Pascal Durand - § 19 - Am 6');

  /* 26 March 2020, as the portal has it: the English labels of two requests
     stand on two votes on another law. */
  const crossed = (id, en, fr) => ({ notation_votingId: id, activity_label: { ...(en ? { en } : {}), fr } });
  const slots = [
    crossed('112986', 'Request for urgency procedure: Common rules for the allocation of slots at Community airports - C9-0082/2020 26/03/2020 11:00:00.000', 'Demande - C9-0082/2020'),
    crossed('112987', '', 'Demande d’application de la procédure d’urgence: Mesures spécifiques - C9-0083/2020'),
    crossed('112990', 'Request for urgency procedure: Specific measures - C9-0083/2020 26/03/2020 11:00:00.100', 'C9-0082/2020 - Am 1'),
    crossed('112991', 'Request for urgency procedure: Financial assistance - C9-0084/2020 26/03/2020 11:00:00.300', 'C9-0082/2020 - Vote final')
  ].map((decision) => ({ decision, label: saidOf(decision), code: votedText(saidOf(decision), '2020-03-26'),
    subject: subjectFromLabel(saidOf(decision)), part: !isFinalVote(decision) }));
  assert.deepEqual(slots.map((v) => [v.code, voteType({ subtitle: v.label }), v.part]), [
    ['C9-0082/2020', 'Urgent procedure request', false], ['C9-0083/2020', 'Urgent procedure request', false],
    ['C9-0082/2020', 'Amendment', true], ['C9-0082/2020', 'Single vote', false]
  ], 'the last is the law on the slots');
  assert.deepEqual(oneVotePerText(slots).map((v) => [v.decision.notation_votingId, v.rollCalls]).sort(),
    [['112986', 1], ['112987', 1], ['112991', 3]], 'the law carries the three roll-calls it took');
  assert.equal(oneVotePerText(slots).find((v) => v.decision.notation_votingId === '112991').subject,
    'Common rules for the allocation of slots at Community airports', 'and is not called a request');
  assert.deepEqual(oddOnTheDay(slots, '2020-03-26'), [], 'what has been looked up is not pointed at again');
}

/* A text with votes on its parts alone: one card, for the one with the highest
   number, in whatever order the portal lists them that night. */
{
  const parts = [['197899', 'B10-0423/2026 – After § 34 – Am 14'], ['197902', 'B10-0423/2026 – After recital F – Am 1'], ['197893', 'B10-0423/2026 – § 24']];
  const votes = parts.map(([id, label]) => ({ decision: { notation_votingId: id, activity_label: { en: label } }, label, code: 'B10-0423/2026', part: true }));
  for (const list of [votes, votes.slice().reverse()]) {
    assert.deepEqual(oneVotePerText(list).map((v) => [v.decision.notation_votingId, v.rollCalls]), [['197902', 3]]);
  }
  const cards = parts.map(([id, label]) => ({ sourceId: Number(id), date: '2026-10-08', subtitle: label + ' — vote in plenary', rollCalls: 14 }));
  const agenda = { sourceId: 168147, date: '2024-04-10', rollCalls: 1, subtitle: 'vote in plenary',
    title: 'Wednesday’s agenda – Request by the ECR Group (A9-0138/2024)', document: 'A9-0138/2024' };
  const soil = { sourceId: 167486, date: '2024-04-10', rollCalls: 48, title: 'Soil Monitoring and Resilience',
    subtitle: 'A9-0138/2024 – Martin Hojsík – Commission proposal — vote in plenary' };
  assert.deepEqual([textOf(agenda), textOf(soil)], [null, 'A9-0138/2024']);
  assert.equal(folded([agenda, soil]).counted.size, 0, 'a request about the agenda is no vote on the text it names');
  const { away, moved, counted } = folded(cards);
  assert.deepEqual([away.map((r) => r.sourceId), counted.size], [[197899, 197893], 0]);
  assert.deepEqual([...moved], [['197899', '197902'], ['197893', '197902']], 'a shared link leads to the one that stays');
  assert.deepEqual(forwarded({ 1: '2', 4: '5', 7: '8' }, new Map([['2', '3']]), new Set(['3', '4', '5'])), { 1: '3', 2: '3' },
    'straight there; not from a vote that is back, nor to one that is not on file');
}

/* The nightly import reads the members again, and leaves what it does not read. */
{
  const known = {
    1: { name: 'A', party: 'Parti Socialiste', partyShort: 'PS', photo: 'p.jpg', homepage: 'https://a.eu/' },
    2: { name: 'B', party: 'Old', partyShort: 'O', photo: 'b.jpg', former: true }, 3: { name: 'C', former: true }
  };
  assert.deepEqual(mergedMembers(known, { 1: { name: 'A', party: 'Parti Socialiste', group: 'S&D' }, 2: { name: 'B', party: 'New' }, 4: { name: 'D' } }), {
    1: { name: 'A', party: 'Parti Socialiste', group: 'S&D', photo: 'p.jpg', partyShort: 'PS', homepage: 'https://a.eu/' },
    2: { name: 'B', party: 'New', photo: 'b.jpg' }, 3: { name: 'C', former: true }, 4: { name: 'D' }
  });
}

/* Labels that do not agree with what stands around them are pointed at, for
   somebody to look up. */
{
  const vote = (id, label, more) => {
    const decision = { notation_votingId: id, activity_label: { en: label }, ...(more || {}) };
    return { decision, label, code: votedText(label, '2021-04-28'), item: more && more.item };
  };
  const day = [
    vote('1', 'A9-0044/2021 - Petri Sarvamaa - § 126/2'), vote('2', 'A9-0056/2021 - Petri Sarvamaa - § 127/1'),
    vote('3', 'A9-0044/2021 - Petri Sarvamaa - § 127/2'), vote('4', 'RC-B9-0505/2022 - § 4'),
    vote('5', 'RC-B9-0505/2022 - B9-0497/2022'), vote('6', 'RC-B9-0505/2022 - § 6')
  ];
  assert.deepEqual(oddOnTheDay(day, '2021-04-28').map((o) => [o.votingId, o.why]), [['2', 'alone among the votes on A9-0044/2021']],
    'but not a group’s motion among the votes on the joint one');
  const twice = vote('7', 'Request: Specific measures - C9-0083/2020');
  twice.decision.activity_label.fr = 'C9-0082/2020 - Am 1';
  assert.match(oddOnTheDay([twice], '2021-04-28')[0].why, /^named C9-0083\/2020 and C9-0082\/2020/);
  const tied = vote('8', 'A10-0001/2026 – Somebody Else – Commission proposal', { inverse_consists_of: ['eli/x'],
    item: { based_on_a_realization_of: ['eli/dl/doc/A-10-2026-0002'] } });
  assert.match(oddOnTheDay([tied], '2026-01-20')[0].why, /its item is about A10-0002\/2026/);

  assert.equal(rapporteurIn('Digital future - A9-0149/2021 - Deirdre Clune - § 70/2'), 'Deirdre Clune');
  assert.equal(rapporteurIn('A9-0088/2021 - Proposals for decision'), '');
  assert.ok(sameName('Lina Gálvez Muñoz', 'GALVEZ MUÑOZ') && sameName('Maria Grapini', 'Marie Grapini') && !sameName('Petri Sarvamaa', 'Pascal Durand'));
  const said = day.concat(vote('9', 'A9-0056/2021 - Pascal Durand - § 19 - Am 6'), vote('10', 'A9-0056/2021 - Pascal Durand - § 25'))
    .map((v) => ({ date: '2021-04-28', votingId: v.decision.notation_votingId, code: v.code, label: v.label }));
  assert.deepEqual(twoRapporteurs(said).map((r) => [r.text, r.people.map((p) => p.name + ' ' + p.votes)]),
    [['A9-0056/2021', ['Pascal Durand 2', 'Petri Sarvamaa 1']]]);
}

/* The cover of a report says who wrote it, and a vote that names somebody else
   was not on that report. */
{
  const cover = (who, more) => 'REPORT on something\n\n30.4.2021 - (2020/2216(INI))\n\nCommittee on the Internal Market and Consumer Protection\n' +
    who + '\n\nPR_INI\n\nCONTENTS\n\nMOTION FOR A EUROPEAN PARLIAMENT RESOLUTION' + (more || '');
  assert.equal(rapporteursOn(cover('Rapporteur: Deirdre Clune')), 'Deirdre Clune');
  assert.equal(rapporteursOn(cover('Rapporteurs:\nSiegfried Mureşan, Dragoş Pîslaru')), 'Siegfried Mureşan, Dragoş Pîslaru');
  assert.equal(rapporteursOn(cover('', '\nThe rapporteur thanks: everybody')), '', 'not a sentence about them');
  const label = 'A9-0149/2021 - Giuseppe Ferrandino - Commission proposal';
  assert.match(anothersReport(label, cover('Rapporteur: Deirdre Clune')), /Ferrandino.*Clune/);
  assert.equal(anothersReport(label, cover('Rapporteurs: Deirdre Clune, FERRANDINO Giuseppe')), '');
  assert.equal(anothersReport(label, 'a page that does not say'), '');
  assert.equal(anothersReport('A9-0149/2021 - Commission proposal', cover('Rapporteur: Deirdre Clune')), '');
  assert.equal(anothersReport('A9-0304/2023 – Antonius Manders, Domènec Ruiz Devesa – Annex, remainder', cover('Rapporteur: Domènec Ruiz Devesa')), '', 'one of two');
}

/* A group's own motion is put to the vote before the joint one, and carries
   both numbers. */
assert.equal(votedText('Human rights situation in Egypt - RC-B9-0505/2022 - B9-0496/2022', '2022-11-24'), 'B9-0496/2022');
assert.equal(textOf({ subtitle: 'RC-B9-0505/2022 - B9-0497/2022 — vote in plenary', date: '2022-11-24' }), 'B9-0497/2022');
assert.equal(voteType({ subtitle: 'RC-B9-0505/2022 - B9-0497/2022 — vote in plenary' }), 'Motion for a resolution');
assert.equal(votedText('RC-B9-0505/2022 - B9-0497/2022 - Am 3', '2022-11-24'), 'RC-B9-0505/2022', 'something is said behind it');
assert.ok(isPiece('A9-0354/2021 - David McAllister - Before § 17, Sub-title 2/1'));
assert.equal(voteType({ subtitle: 'Final vote - European citizens’ initiative: temporary measures - C9-0142/2020 — vote in plenary' }), 'Single vote');
assert.equal(voteType({ subtitle: 'Final votes - Third voting session - Visa reciprocity (B9-0339/2020) — vote in plenary' }), 'Single vote',
  'a subject, and not the French word for a citation');
assert.equal(voteType({ subtitle: 'B9-0221/2021 - Visa 3 — vote in plenary' }), 'Part of the text');

/* Which of several votes on a text stands for it, and says how many roll-calls
   it took: its adoption, and not the request to vote on the amendments first,
   nor the referral after it. */
{
  const of = (number, label) => ({ number, label });
  const pact = [of('167530', 'A9-0152/2023 – Tomas Tobé – Request to vote on the amendments'), of('167531', 'A9-0152/2023 – Tomas Tobé – Provisional agreement – Am 473')];
  assert.equal(standsFor(pact).number, '167531');
  assert.equal(standsFor([of('144284', 'A9-0162/2022 – Peter Liese – Referral back (Rule 59(4))'), of('144283', 'A9-0162/2022 – Peter Liese – Commission proposal'),
    of('145256', 'A9-0162/2022 – Peter Liese – Proposal to reject the Commission proposal – Am 268')]).number, '144283');
  assert.equal(standsFor([of('9', 'A – Request to vote on the amendments'), of('10', 'A – Proposal for rejection – Am 1')]).number, '10', 'numbers, not words');

  const filed = (id, label, rollCalls) => ({ sourceId: id, date: '2024-04-10', subtitle: label + ' — vote in plenary', rollCalls });
  const asked = filed(167682, 'A8-0316/2017 – Malin Björk – Request to vote on the amendments', 5);
  const taken = filed(167683, 'A8-0316/2017 – Malin Björk – Provisional agreement – Am 121CP1', 1);
  const thrown = filed(167681, 'A8-0316/2017 – Malin Björk – Rejection – Am 122', 1);
  const { away, counted } = folded([asked, taken, thrown]);
  assert.deepEqual(away, []);
  assert.deepEqual([...counted], [[asked, 1], [taken, 5]], 'the count moves to the adoption');
}

/* Two jobs, one record: the one that ran for two hours added quotes, and one
   that came and went meanwhile put the title into English. */
{
  const before = { id: 'v', title: 'Situation en Algérie', whatItMeans: [], ballots: [[1, 0], [2, 1]], rollCalls: 1, votedOn: 'x' };
  const branch = { id: 'v', title: 'Situation in Algeria', shortTitle: 'Algeria', whatItMeans: [], document: 'RC-B9-0375/2020', ballots: [[1, 0], [2, 1]], rollCalls: 1 };
  const job = { id: 'v', title: 'Situation en Algérie', whatItMeans: ['Calls on …'], whatItMeansFrom: { paragraphs: [1] }, ballots: [[1, 0], [2, 2]], rollCalls: 1, votedOn: 'x' };
  const one = merged(before, branch, job);
  assert.deepEqual(one, { id: 'v', title: 'Situation in Algeria', shortTitle: 'Algeria', whatItMeans: ['Calls on …'],
    whatItMeansFrom: { paragraphs: [1] }, document: 'RC-B9-0375/2020', ballots: [[1, 0], [2, 2]], rollCalls: 1 }, 'each keeps what it did');
  assert.deepEqual(Object.keys(one).slice(3, 5), ['whatItMeans', 'whatItMeansFrom'], 'in the place it was given');
  assert.deepEqual(merged({ a: { x: 1, y: 1 } }, { a: { x: 2, y: 1 } }, { a: { x: 1, y: 3 } }), { a: { x: 2, y: 3 } }, 'and inside a field');
  assert.deepEqual(merged({ a: 1, b: 2 }, { a: 1, b: 2 }, { a: 1 }), { a: 1 }, 'a field this job took off is off');
  assert.deepEqual(merged({ a: 1 }, { a: 2 }, { a: 3 }), { a: 3 }, 'both changed it: this job read it last');
}

// package.json must stay valid JSON: the publish step runs npm, and on
// 12 October a trailing comma left there stopped every publish for a month
// while the imports went on committing votes nobody could see.
{
  const pkg = await readFile(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'package.json'), 'utf8');
  assert.doesNotThrow(() => JSON.parse(pkg), 'package.json parses');
}

/* The source links follow the copy the site is built from: on GitLab, the
   GitLab project, with GitLab's /-/ paths. */
{
  const gl = 'https://gitlab.com/someone/We-Volt';
  assert.equal(toGitLab('https://github.com/volters-cell/We-Volt', gl), gl);
  assert.equal(toGitLab('https://github.com/volters-cell/We-Volt/issues', gl), gl + '/-/issues');
  assert.equal(toGitLab('https://github.com/volters-cell/We-Volt/blob/HEAD/NOTICE', gl), gl + '/-/blob/HEAD/NOTICE');
  assert.equal(toGitLab('https://github.com/volters-cell/We-Volt.git', gl), gl);
  const page = '<a href="https://github.com/volters-cell/We-Volt">code</a> ' +
    '<a href="https://github.com/volters-cell/We-Volt/issues">an issue</a> ' +
    '<a href="https://github.com/volters-cell/We-Volt-other">not ours</a> ' +
    '<a href="https://github.com/IBM/plex">fonts</a>';
  const { html, count } = restamp(page, gl, true);
  assert.equal(count, 2);
  assert.ok(html.includes('href="' + gl + '"'));
  assert.ok(html.includes('href="' + gl + '/-/issues"'));
  assert.ok(html.includes('We-Volt-other') && html.includes('github.com/IBM/plex'), 'other links untouched');
  assert.equal(restamp(html, gl, true).count, 0, 'a second run changes nothing');
}

/* Two members compared. Agreement is out of the votes both cast: a vote one of
   them missed, or one taken before one of them arrived, counts for neither. */
{
  const { default: vm } = await import('node:vm');
  const context = { self: {} };
  vm.createContext(context);
  vm.runInContext(await readFile(new URL('../assets/js/compare.js', import.meta.url), 'utf8'), context);
  const Compare = context.self.Compare;
  // Arrays made inside the sandbox have its own prototypes; compare plain copies.
  const plain = (value) => JSON.parse(JSON.stringify(value));

  assert.equal(Compare.kindOf(0, 0), 'same');
  assert.equal(Compare.kindOf(2, 2), 'same', 'both abstaining is the same vote');
  assert.equal(Compare.kindOf(0, 1), 'opposite');
  assert.equal(Compare.kindOf(1, 0), 'opposite');
  assert.equal(Compare.kindOf(0, 2), 'partly', 'one abstained: not counted as opposite');
  assert.equal(Compare.kindOf(2, 1), 'partly');
  assert.equal(Compare.kindOf(3, 0), 'absent');
  assert.equal(Compare.kindOf(3, 3), 'absent');

  // Newest first, as in the member files. 99 is a vote B was not a member for,
  // 100 one A was not.
  const a = [[10, 0], [9, 0], [8, 1], [7, 2], [6, 3], [5, 3], [4, 0], [99, 0]];
  const b = [[100, 1], [10, 0], [9, 1], [8, 1], [7, 0], [6, 0], [5, 3], [4, 3]];
  const s = Compare.stats(a, b);
  assert.deepEqual(plain(s.rows.map((row) => row.id)), [10, 9, 8, 7, 6, 5, 4], "in the first member's order, shared votes only");
  assert.equal(s.common, 7, 'votes both were members for');
  assert.equal(s.both, 4, 'votes both cast');
  assert.equal(s.same, 2);
  assert.equal(s.opposite, 1);
  assert.equal(s.partly, 1);
  assert.equal(s.differ, 2);
  assert.equal(s.onlyOne, 2, 'one voted, the other did not; neither voting is not counted here');
  assert.equal(s.agreement, 0.5);
  assert.deepEqual(plain(s.rows.find((row) => row.id === 9)), { id: 9, a: 0, b: 1, kind: 'opposite' });

  // A vote corrected afterwards counts as it was cast, and the row says what was meant.
  const mended = Compare.stats([[1, 1, 0]], [[1, 0]]);
  assert.equal(mended.opposite, 1);
  assert.equal(mended.rows[0].meantA, 0);
  assert.equal(mended.rows[0].meantB, undefined);

  // Ids can come as numbers on one side and strings on the other.
  assert.equal(Compare.stats([[1, 0]], [['1', 0]]).same, 1);

  const apart = Compare.stats([[1, 0]], [[2, 0]]);
  assert.equal(apart.common, 0);
  assert.equal(apart.agreement, null, 'never members together: no figure at all, not 0%');
  const silent = Compare.stats([[1, 3]], [[1, 0]]);
  assert.equal(silent.common, 1);
  assert.equal(silent.both, 0);
  assert.equal(silent.agreement, null);
  assert.deepEqual(plain(Compare.stats(null, undefined).rows), []);

  const subjects = { 10: ['Budget', 'Climate'], 9: ['Climate'], 8: ['Climate'], 7: ['Budget'], 6: ['Climate'], 4: ['Budget'] };
  const table = Compare.bySubject(s.rows, (id) => subjects[id], 2);
  assert.deepEqual(plain(table.map((cell) => [cell.subject, cell.both, cell.same])),
    [['Climate', 3, 2], ['Budget', 2, 1]], 'votes not both cast are left out; biggest subject first');
  assert.equal(table[0].agreement, 2 / 3);
  assert.deepEqual(plain(Compare.bySubject(s.rows, (id) => subjects[id]).map((cell) => cell.subject)), ['Climate'],
    'three shared votes at least, by default');
  assert.deepEqual(plain(Compare.bySubject(s.rows, () => undefined)), [], 'votes with no subject are skipped');

  assert.equal(Compare.percent(null), '—');
  assert.equal(Compare.percent(0), '0%');
  assert.equal(Compare.percent(1), '100%');
  assert.equal(Compare.percent(0.5), '50%');
  assert.equal(Compare.percent(0.996), '99%', 'not 100% while they split on a vote');
  assert.equal(Compare.percent(0.004), '1%', 'not 0% while they agreed on a vote');
}

/* What somebody types finds what they mean: without its accents, by the
   everyday word, and with a letter wrong. */
{
  const { default: vm } = await import('node:vm');
  const context = { self: {} };
  vm.createContext(context);
  vm.runInContext(await readFile(new URL('../assets/js/search.js', import.meta.url), 'utf8'), context);
  const Search = context.self.Search;
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const finds = (query, text, options) => Search.finder(query, options)(Search.fold(text));

  assert.equal(Search.fold('Iratxe GARCÍA PÉREZ'), 'iratxe garcia perez');
  assert.equal(Search.fold('Wałęsa Søren Weiß Kovařík'), 'walesa soren weiss kovarik');
  assert.equal(Search.fold('Ελλάδα'), 'ελλαδα');
  assert.equal(Search.fold(null), '');
  assert.ok(finds('perez', 'Alvise PÉREZ') && finds('pérez', 'Alvise PEREZ'), 'accents on either side');
  assert.ok(finds('garcia perez', 'Iratxe GARCÍA PÉREZ') && finds('perez garcia', 'Iratxe GARCÍA PÉREZ'), 'in any order');

  // From the start of a word, as it always was.
  assert.ok(finds('ukrain', 'Support for Ukraine'));
  assert.ok(!finds('raine', 'Support for Ukraine'));
  assert.ok(finds('raine', 'Support for Ukraine', { anywhere: true }), 'a list being narrowed looks inside words too');
  assert.ok(!finds('ukraine budget', 'Support for Ukraine'), 'every word has to be there');
  assert.ok(finds('', 'anything'));
  assert.ok(finds('2023/0212', 'Digital euro 2023/0212(COD)'));

  // Two letters are a whole word where the page asks for that.
  assert.ok(finds('eu', 'The EU budget', { strict: true }) && !finds('eu', 'The euro', { strict: true }));
  // An abbreviation is one as well, always, and is what it stands for.
  assert.ok(finds('ai', 'Artificial intelligence act') && finds('ai', 'The AI Act') && !finds('ai', 'Aid to farmers'));
  assert.ok(finds('uk', 'Agreement with the United Kingdom') && !finds('cap', 'Capital markets'));
  assert.deepEqual(plain(Search.also('uk farmers')), ['United Kingdom', 'farms', 'agriculture'], 'the page says what else it looked for');
  assert.ok(finds('farmers', 'Agricultural products') && finds('trains', 'A sustainable rail market'));
  assert.ok(!finds('cars', 'Electric vehicles', { plain: true }), 'not in a name or a party');
  assert.ok(finds('pesticide', 'Plant protection products') && finds('pesticides', 'Plant protection products'), 'one or many');

  // A name of several words is one thing: none of them is looked for alone,
  // and the rest of the query still has to be there.
  assert.ok(finds('chat control', 'Combating online child sexual abuse'));
  assert.ok(finds('chat control 2024', 'Combating online child sexual abuse 2024') &&
    !finds('chat control 2024', 'Combating online child sexual abuse 2021'));
  assert.ok(finds('control', 'Border control') && !finds('chat control', 'Border control') && !finds('control chat', 'Online child sexual abuse'));
  assert.ok(finds('red tape', 'Simplification of the rules') && finds('red tape', 'Cutting red tape'));
  assert.deepEqual(plain(Search.also('red tape for farmers')), ['administrative burden', 'simplification', 'farms', 'agriculture']);
  assert.ok(!finds('chat control', 'Combating online child sexual abuse', { plain: true }), 'not in a name or a party');

  // One and many, as whole words.
  assert.ok(finds('batteries', 'Battery Regulation') && finds('wolf', 'Protection of wolves') && finds('taxes', 'A tax on profits'));
  assert.ok(!finds('taxes', 'Taxonomy Regulation'));

  // A country by its people and by its own name, from three letters.
  const states = [{ code: 'NL', name: 'Netherlands' }, { code: 'PL', name: 'Poland' }, { code: 'GB', name: 'United Kingdom' }];
  const country = (query) => plain(Search.countries(query, states)).map((state) => state.code).join();
  assert.equal(country('dutch'), 'NL');
  assert.equal(country('the netherlands'), 'NL');
  assert.equal(country('polska'), 'PL');
  assert.equal(country('uk'), 'GB');
  assert.equal(country('po'), '', 'two letters are not a country yet');
  const codes = JSON.parse(await readFile(new URL('../data/reference/member-states.json', import.meta.url), 'utf8'));
  for (const state of codes.states) assert.ok(Search.countryNames(state.code).length, state.name + ' has another name to be found by');

  // Did you mean: the nearest name, or the nearest word that finds something.
  const people = ['Anna STROLENBERG', 'Jordan BARDELLA', 'Roberta METSOLA', 'Hannah NEUMANN'].map((name) => ({ name }));
  const words = Search.vocabulary(['Migration and asylum', 'Support for Ukraine', 'The environment', 'Environmental crime']);
  const near = (query) => {
    const got = plain(Search.near(query, {
      people, nameOf: (person) => Search.fold(person.name), words, finds: () => true
    }));
    return got.people.map((person) => person.name).concat(got.words).join(' | ');
  };
  assert.equal(near('strolemberg'), 'Anna STROLENBERG');
  assert.equal(near('bardela'), 'Jordan BARDELLA');
  assert.equal(near('metzola'), 'Roberta METSOLA');
  assert.equal(near('immigraton'), 'immigration');
  assert.equal(near('ukriane'), 'Ukraine');
  assert.equal(near('enviroment'), 'environment', 'one of a family of words will do');
  assert.equal(near('qwertz'), '');
  assert.equal(near('migration'), '', 'a word that is there needs no other');
  assert.equal(near('chat con'), 'chat control', 'a name of several words, half typed');
  assert.equal(near('chat'), 'chat control', 'or only its first');
}

/* What a shared comparison says in a link preview: the first member, by the
   records, and nothing about the second, which the address alone cannot tell. */
{
  const facts = compareFacts(path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'));
  assert.ok(facts.length > 1000, 'every member gets a comparison page');
  const anna = facts.find((m) => m.id === 256990);
  assert.equal(anna.country, 'Netherlands');
  assert.ok(facts.filter((m) => m.country === 'United Kingdom').length > 0, 'members for the United Kingdom are named so');
  const words = compareWords(anna);
  assert.equal(words.title, 'Anna STROLENBERG vs another MEP — votes compared');
  assert.match(words.description, /^Volt · Greens\/EFA · Netherlands\. How often do they vote the same way\? Every vote on record since \w+ \d{4},/);
  for (const m of facts) {
    const w = compareWords(m);
    assert.ok(!/undefined|null|NaN/.test(w.title + w.description + w.alt), 'no gap in the words for ' + m.id);
  }
}

/* And a member's own link: who they are, and how many of their votes, from when
   to when. Somebody who has left "voted"; nobody is said to have cast only
   these, for votes on single amendments are not on file. */
{
  const sits = { name: 'Ada EXAMPLE', party: 'A Party', group: 'EPP', country: 'Malta', votes: 1234, since: 'July 2024' };
  const says = (change) => memberWords(Object.assign({}, sits, change));
  assert.equal(says({}).title, 'How Ada EXAMPLE votes in the European Parliament');
  assert.equal(says({}).description,
    'A Party · EPP · Malta. 1,234 of their votes since July 2024, one by one, from the European Parliament’s own records.');
  assert.equal(says({ former: true }).title, 'How Ada EXAMPLE voted in the European Parliament');
  assert.match(says({ former: true, until: 'May 2025' }).description, / of their votes from July 2024 to May 2025, /);
  assert.match(says({ former: true, until: 'July 2024' }).description, / of their votes in July 2024, /);
  assert.match(says({ party: null, votes: 1 }).description, /^EPP · Malta\. One of their votes since /);
}

/* Titles a reader can read. Every one of these is on file, as the Parliament
   wrote it. */
{
  const reads = (title, expected) => assert.equal(shorten(title), expected);

  // A law by what it changes, not by its number.
  reads('Amending Directives 2001/18/EC and 2010/53/EU as regards the placing on the market of genetically modified ' +
    'micro-organisms and the processing of organs',
  'Placing on the market of genetically modified micro-organisms and the processing of organs');
  reads('Amending Regulations (EC) No 561/2006, (EU) 2018/858, (EU) 2019/2144 and (EU) 2024/1257 of the European ' +
    'Parliament and of the Council as regards the simplification of technical requirements and testing procedures for ' +
    'motor vehicles and repealing Council Directives 70/157/EEC and 80/1269/EEC',
  'Simplification of technical requirements and testing procedures for motor vehicles');
  reads('Draft Commission regulation amending Annex XVII to Regulation (EC) No 1907/2006 of the European Parliament and ' +
    'of the Council concerning the Registration, Evaluation, Authorisation and Restriction of Chemicals (REACH) as ' +
    'regards lead in gunshot', 'Draft Commission regulation on lead in gunshot');
  reads('Draft Commission implementing decision amending Implementing Decision (EU) 2016/2323 as regards updates to the ' +
    'European List of ship recycling facilities',
  'Draft Commission implementing decision on updates to the European List of ship recycling facilities');
  reads('Payment services in the internal market and amending Regulation (EU) No 1093/2010',
    'Payment services in the internal market');
  reads('Asylum and migration management and amending Council Directive (EC) 2003/109 and the proposed Regulation (EU) ' +
    'XXX/XXX [Asylum and Migration Fund]', 'Asylum and migration management');
  // Where nothing says what is changed, the law is what there is to say.
  reads('Amending Regulation (EU) 2021/1232 of the European Parliament and of the Council on a temporary derogation from ' +
    'certain provisions of Directive 2002/58/EC for the purpose of combating online child sexual abuse',
  'Amending Regulation (EU) 2021/1232 on a temporary derogation from certain provisions of Directive 2002/58/EC for ' +
    'the purpose of combating online child sexual abuse');

  // One shape for every discharge.
  reads('Discharge in respect of the implementation of the general budget of the European Union for the financial year ' +
    '2019, Section VIII – European Ombudsman', 'Discharge 2019: EU general budget – European Ombudsman');
  reads('Discharge in respect of the implementation of the general budget of the European Union for the financial year ' +
    '2020, Section IX', 'Discharge 2020: EU general budget – European Data Protection Supervisor');
  reads('Discharge in respect of the implementation of the budget of the European Environment Agency for the financial ' +
    'year 2022', 'Discharge 2022: European Environment Agency');
  reads('2022 discharge: EU general budget - European Economic and Social Committee',
    'Discharge 2022: EU general budget – European Economic and Social Committee');

  // The agenda, with the groups under the names this site uses.
  reads('Wednesday’s agenda – Request by the PPE, S&D, Renew and Verts/ALE groups – Ukraine (resolution)',
    'Wednesday’s agenda – Request by the EPP, S&D, Renew and Greens/EFA groups – Ukraine (resolution)');
  reads('Wednesday’s Agenda - Request from the Verts/ALE group', 'Wednesday’s agenda – Request from the Greens/EFA Group');

  reads('INTERIM REPORT on the proposal for a Council decision on the conclusion, on behalf of the European Union, of the ' +
    'Advanced Framework Agreement between the European Union and its Member States, of the one part, and the Republic of ' +
    'Chile, of the other part',
  'Interim report: Advanced Framework Agreement between the European Union and its Member States and the Republic of Chile');
  reads('REPORT with recommendations to the Commission on the right to disconnect', 'Right to disconnect');
  reads('Draft Commission implementing decision renewing the authorisation for the placing on the market of products ' +
    'containing, consisting of or produced from genetically modified soybean MON 89788 (MON-89788-1) pursuant to ' +
    'Regulation (EC) No 1829/2003 of the European Parliament and of the Council',
  'Draft Commission implementing decision renewing the authorisation for genetically modified soybean MON 89788 (MON-89788-1)');

  // Shortening a short title leaves it alone.
  for (const short of ['Discharge 2022: European Environment Agency', 'Simplification of technical requirements and testing ' +
    'procedures for motor vehicles', 'Situation in Venezuela', 'EU Digital COVID Certificate - Union citizens',
  'Wednesday’s agenda – Request by the EPP Group', 'Regulation (EU) 2016/1628: Extension of the empowerment to adopt delegated acts']) {
    assert.equal(shorten(short), short);
  }

  // Three languages in one line give up the English one.
  assert.equal(englishPart('Ordre du jour de lundi - Demande du groupe The Left - Grèce - Monday’s Agenda - Request from ' +
    'The Left Group - Greece - Tagesordnung für Montag - Antrag der Fraktion The Left - Griechenland'),
  'Monday’s Agenda – Request from The Left Group – Greece');
  assert.equal(englishPart('Stratégie européenne pour les données - European strategy for data - Eine europäische Datenstrategie'),
    'European strategy for data');
  assert.equal(englishPart('A9-0002/2020 - Geert Bourgeois - Consent procedure'), '', 'a rapporteur is not a subject');

  assert.equal(looksEnglish('Genetically modified soybean DAS-81419-2'), true, 'a code is not a German article');
  assert.equal(looksEnglish('B10-0380/2026 – Motion for a resolution'), false, 'a filing number is not a subject');
  assert.equal(looksEnglish('Banking Union – annual report 2019'), true);
  assert.equal(looksEnglish('Union bancaire - rapport annuel 2019'), false);
  assert.equal(looksVerbStripped('Regulations (EU) No 575/2013 and (EU) 2019/876 as regards adjustments'), true);
  assert.equal(looksVerbStripped('Regulation (EU) 2016/1628: Extension of the empowerment to adopt delegated acts'), false);

  // The label some sittings write behind the subject.
  assert.deepEqual(splitLabel('Macro-financial assistance to Moldova - A9\u20110166/2023 - Markéta Gregorová - Commission proposal'),
    { title: 'Macro-financial assistance to Moldova', label: 'A9-0166/2023 - Markéta Gregorová - Commission proposal' });
  assert.deepEqual(splitLabel('Situation in Venezuela'), { title: 'Situation in Venezuela', label: '' });
  assert.deepEqual(splitLabel('Tuesday’s agenda – Request from The Left Group – Motions for resolutions').label, '');

  // A filing number mistyped at the Parliament can only be one thing.
  assert.equal(tidyCode('A9-057/2021', '2021-04-29'), 'A9-0057/2021');
  assert.equal(tidyCode('A-0269/2020', '2021-01-21'), 'A9-0269/2020');
  assert.equal(tidyCode('A9-0088/202', '2020-05-13'), 'A9-0088/2020');
  assert.equal(tidyCode('RC-B9-0375/2020', '2020-11-26'), 'RC-B9-0375/2020');
  assert.equal(tidyCode('20 03 13 01', '2023-10-18'), null);
}

/* A day's votes, named together. */
{
  let next = 1;
  const vote = (title, subtitle, more) => Object.assign({ sourceId: next++, title, subtitle: subtitle || 'vote in plenary', date: '2022-10-19' }, more);

  // The budget is named once, for the whole run of votes on it.
  const budget = [
    vote('Draft general budget of the European Union for the financial year 2023 – all sections - 04 02 01 - Am 385'),
    vote('20 03 13 01 - Am 131'),
    vote('Block 3 - Ams 512, 879, 946')
  ];
  nameVotes(budget);
  assert.deepEqual(budget.map((r) => r.title), [
    'Draft EU budget for 2023 – budget line 04 02 01, amendment 385',
    'Draft EU budget for 2023 – budget line 20 03 13 01, amendment 131',
    'Draft EU budget for 2023 – block 3 of amendments']);
  assert.deepEqual(budget.map(voteType), ['Amendment', 'Amendment', 'Amendments'], 'and each says it was an amendment');
  assert.equal(budget[1].subtitle, '20 03 13 01 - Am 131 — vote in plenary');
  assert.equal(budget[1].officialTitle, undefined, 'the name it was given on another vote is not its own formal title');
  assert.equal(nameVotes(budget).length, 0, 'a second pass changes nothing');

  // A number is looked up among the votes that say what it stands for.
  const earlier = vote('Request for urgent procedure: temporary measures in relation to value added tax for COVID-19 vaccines',
    'Request for urgent procedure: temporary measures in relation to value added tax for COVID-19 vaccines - C9-0352/2020 - ' +
    '2020/0311(CNS) — vote in plenary', { date: '2020-11-23' });
  const later = vote('C9-0352/2020 - Commission Proposal', 'vote in plenary', { date: '2020-11-26' });
  const known = subjectsByCode([earlier, later]);
  nameVotes([later], { known });
  assert.equal(later.title, 'Temporary measures in relation to value added tax for COVID-19 vaccines');
  assert.equal(later.subtitle, 'C9-0352/2020 - Commission Proposal — vote in plenary');
  assert.equal(voteType(later), 'Commission proposal');
  nameVotes([earlier], { known });
  assert.equal(voteType(earlier), 'Urgent procedure request');

  // Two laws that would shorten to the same words keep what tells them apart.
  const twins = [
    vote('Amending certain Directives as regards digitalisation and common specifications (Omnibus IV)'),
    vote('Amending certain Regulations as regards digitalisation and common specifications (Omnibus IV)')
  ];
  nameVotes(twins);
  assert.notEqual(twins[0].title, twins[1].title);
  // Two votes on one text do not.
  const same = [vote('Amending Directives 2001/18/EC and 2010/53/EU as regards the placing on the market of modified micro-organisms', 'A10-0001/2026 – Am 1 — vote in plenary'),
    vote('Amending Directives 2001/18/EC and 2010/53/EU as regards the placing on the market of modified micro-organisms', 'A10-0001/2026 – Commission proposal — vote in plenary')];
  nameVotes(same);
  assert.equal(same[0].title, 'Placing on the market of modified micro-organisms');
  assert.equal(same[1].title, same[0].title);
  assert.equal(same[0].officialTitle, 'Amending Directives 2001/18/EC and 2010/53/EU as regards the placing on the market of modified micro-organisms');
  assert.deepEqual(Object.keys(same[0]).slice(0, 3), ['sourceId', 'title', 'officialTitle'], 'the formal title sits behind the title');

  // No English anywhere: what the Parliament published stays.
  const french = [vote('Loi européenne sur le climat')];
  nameVotes(french);
  assert.equal(french[0].title, 'Loi européenne sur le climat');
  // Only a request about the agenda has one English form, whatever it is about.
  const agenda = [vote('Ordre du jour de mardi - demande du groupe ID'),
    vote('Ordre du jour de lundi - Demande du groupe ECR – Émeutes de lycéens en France')];
  const thrown = [{ sourceId: 180521, date: '2025-10-23', title: 'Dates of application and transitional provisions for chemical products',
    subtitle: 'Proposal for rejection – Am 1 — vote in plenary' }, { sourceId: 128848, date: '2021-03-10', title: 'Fisheries control - Commission proposal',
    subtitle: 'Fisheries control - Commission proposal - A9-0016/2021 - Clara Aguilera - Commission proposal — vote in plenary' }];
  nameVotes(thrown);
  assert.deepEqual(thrown.map((record) => record.title), ['Dates of application and transitional provisions for chemical products', 'Fisheries control'],
    'what was put to the vote is no name');
  nameVotes(agenda);
  assert.deepEqual(agenda.map((record) => record.title), ['Tuesday’s agenda – Request by the ID Group',
    'Monday’s agenda – Request by the ECR Group – Émeutes de lycéens en France']);
  // And it is the name of no text: the portal ties the vote on the Soil
  // Monitoring Law to an item about the agenda.
  const soil = [vote('Wednesday’s agenda – Request by the ECR Group', 'A9-0138/2024 – Martin Hojsík – Commission proposal — vote in plenary', { date: '2024-04-10' })];
  const tied = new Map([[String(soil[0].sourceId), { name: 'Wednesday’s agenda – Request by the ECR Group', label: 'A9-0138/2024 – Martin Hojsík – Commission proposal' }]]);
  assert.match(nameOnFile(soil[0]), /^A9-0138\/2024/, 'its number is all there is to go on');
  nameVotes(soil, { names: tied, found: new Map([[String(soil[0].sourceId),
    'REPORT on the proposal for a directive of the European Parliament and of the Council on Soil Monitoring and Resilience (Soil Monitoring Law)']]) });
  assert.equal(soil[0].title, 'Soil Monitoring and Resilience (Soil Monitoring Law)');
  assert.equal(nameVotes(soil, { names: tied }).length, 0, 'and it keeps that name');
  const unknown = [vote('RC-B9-0375/2020 - Resolution', 'vote in plenary', { date: '2020-11-26' })];
  nameVotes(unknown, { known: new Map() });
  assert.equal(unknown[0].title, 'RC-B9-0375/2020 - Resolution');
  assert.equal(nameVotes(unknown, { found: new Map([[String(unknown[0].sourceId), 'MOTION FOR A RESOLUTION on EU Trade Policy Review']]) }).length, 1);
  assert.equal(unknown[0].title, 'EU Trade Policy Review');
  assert.equal(unknown[0].subtitle, 'RC-B9-0375/2020 - Resolution — vote in plenary');
  // A text published in French alone still says more than its number.
  const algeria = [vote('RC-B9-0375/2020 - Resolution', 'vote in plenary', { date: '2020-11-26' })];
  nameVotes(algeria, { found: new Map([[String(algeria[0].sourceId),
    'PROPOSITION DE RÉSOLUTION sur la situation en Algérie']]) });
  assert.equal(algeria[0].title, 'Situation en Algérie');
  assert.equal(algeria[0].officialTitle, undefined);

  /* What the Parliament calls a vote today, where it was imported in French
     on the day: the item's short name is the title, the label is in English,
     and the formal name is kept. */
  const formal = 'Amending Regulation (EU) 2023/956 as regards the extension of its scope to downstream goods and anti-circumvention measures';
  const cbam = [vote(formal, 'A10-0200/2026 — vote in plenary', { date: '2026-10-08', votedOn: 'Proposition de la Commission' })];
  const names = new Map([[String(cbam[0].sourceId), {
    name: 'Carbon Border Adjustment Mechanism: extension of its scope to downstream goods ***I',
    label: 'A10-0200/2026 – A Rapporteur – Commission proposal' }]]);
  assert.equal(nameVotes(cbam, { names }).length, 1);
  assert.equal(cbam[0].title, 'Carbon Border Adjustment Mechanism: extension of its scope to downstream goods');
  assert.equal(cbam[0].officialTitle, formal);
  assert.equal(cbam[0].subtitle, 'A10-0200/2026 – A Rapporteur – Commission proposal — vote in plenary');
  assert.equal(cbam[0].votedOn, undefined, 'the French one is not wanted beside it');
  assert.equal(voteType(cbam[0]), 'Commission proposal');
  assert.equal(nameVotes(cbam, { names }).length, 0, 'nothing more to change');
  assert.equal(nameVotes(cbam).length, 0, 'nor where the Parliament cannot be asked');

  // The same text, voted on another day under a label that leaves the name out.
  const sister = [vote(formal, 'A10-0200/2026 – A Rapporteur – Provisional agreement – Am 3 — vote in plenary', { date: '2026-12-15' })];
  nameVotes(sister, { known: subjectsByCode([cbam[0], sister[0]]) });
  assert.equal(sister[0].title, cbam[0].title);

  // A label that says less than the one on file does not replace it.
  const mandate = [vote('Economic governance', 'Decision to enter into interinstitutional negotiations — vote in plenary', { date: '2024-01-17' })];
  nameVotes(mandate, { names: new Map([[String(mandate[0].sourceId), { name: 'Economic governance', label: 'A9-0439/2023 – Esther de Lange' }]]) });
  assert.equal(voteType(mandate[0]), 'Mandate for negotiations');

  // The House votes on a draft of the Commission's only to object to it.
  const maize = [vote('MOTION FOR A RESOLUTION on the draft Commission implementing decision authorising the placing on the market of products ' +
    'containing genetically modified maize MZHG0JG (SYN-ØØØJG-2), pursuant to Regulation (EC) No 1829/2003 of the European Parliament and of the Council',
  'B9-0107/2019 - Resolution — vote in plenary', { date: '2019-10-10', document: 'B9-0107/2019' })];
  nameVotes(maize);
  assert.equal(maize[0].title, 'Objection: draft Commission implementing decision authorising genetically modified maize MZHG0JG (SYN-ØØØJG-2)');
  assert.equal(nameVotes(maize).length, 0);
  const council = [vote('Draft Council implementing decision on the launch of automated data exchange', 'A9-0003/2019 — vote in plenary', { document: 'A9-0003/2019' })];
  nameVotes(council);
  assert.doesNotMatch(council[0].title, /^Objection/);

  // The fund for workers who lost their jobs: whose, and where.
  const fund = ['Mobilisation of the European Globalisation Adjustment Fund for Displaced Workers: application EGF/2026/003 FI/Valmet Automotive – Finland',
    'Mobilisation of the European Globalisation Adjustment Fund (application from Belgium – EGF/2019/001 BE/Carrefour)',
    'Mobilisation of the European Globalisation Adjustment Fund: application EGF/2024/001 BE/Match-Smatch',
    'Mobilisation of the European Globalisation Adjustment Fund: Application EGF/2025/000 TA 2025 - Technical assistance at the initiative of the Commission'];
  assert.deepEqual(fund.map((title) => shorten(title).replace(/^Mobilisation of the European Globalisation Adjustment Fund: /, '')),
    ['Valmet Automotive – Finland', 'Carrefour – Belgium', 'Match-Smatch – Belgium', 'technical assistance 2025']);

  // Names of people are not a language.
  assert.ok(looksEnglish('Human rights situation in Vietnam, in particular the case of Nguyen Tuong Thuy and Le Huu Minh Tuan'));
  assert.ok(!looksEnglish('Relations UE-Inde'));

  assert.deepEqual(topicsFor('Discharge 2019: EU general budget – European Economic and Social Committee'), ['The EU budget']);
  assert.deepEqual(topicsFor('Lead in gunshot', 'Restriction of Chemicals (REACH) as regards lead in gunshot').length > 0, true);
}

/* A preview picture kept as a list of its colours is the same picture. */
{
  const width = 90;
  const height = 40;
  const inks = [[255, 255, 255], [21, 120, 95], [179, 56, 44], [19, 26, 36]];
  const pixel = (x, y) => inks[y < 4 ? 1 : x < 30 ? 3 : (x + y) % 7 ? 0 : 2];
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) Buffer.from(pixel(x, y)).copy(raw, y * (width * 3 + 1) + 1 + x * 3);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(8 + body.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);   // the checksum is left at 0: this reader does not ask for it
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
  assert.deepEqual([...readPng(png).pixels.subarray(0, 3)], inks[1]);

  const small = smallPng(png);
  assert.ok(small.length < png.length / 4);
  assert.equal(small[25], 3);   // colours from a list
  const parts = {};
  for (let at = 8; at < small.length; at += 12 + small.readUInt32BE(at)) {
    parts[small.toString('latin1', at + 4, at + 8)] = small.subarray(at + 8, at + 8 + small.readUInt32BE(at));
  }
  const rows = zlib.inflateSync(parts.IDAT);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = rows[y * (width + 1) + 1 + x] * 3;
      assert.deepEqual([...parts.PLTE.subarray(at, at + 3)], pixel(x, y));
    }
  }
  // Not a picture it knows: handed back untouched.
  const other = Buffer.from('not a picture at all, and long enough to look at');
  assert.equal(smallPng(other), other);
}

/* The published code is this code without its notes, and with nothing else
   gone: what only looks like a note stays, and a file that cannot be read with
   certainty is published as it is. */
{
  assert.equal(scriptWithoutNotes([
    '/* a note */ const a = 1;',
    "  const url = 'https://example.org/*';   // beside code: it stays",
    '  // gone',
    '  const slashes = /\\/\\/[*]/;',
    '  /* over',
    '     two lines */',
    "  const b = 'not // a note';",
    ''
  ].join('\n')), [
    'const a = 1;',
    "const url = 'https://example.org/*';   // beside code: it stays",
    'const slashes = /\\/\\/[*]/;',
    "const b = 'not // a note';",
    ''
  ].join('\n'));
  for (const unsure of ['const text = `\n// part of the text\n`;\n', "const text = 'one \\\n// two';\n",
    '// a note\nthis is not a script\n', '/* never closed\nconst a = 1;\n']) {
    assert.equal(scriptWithoutNotes(unsure), unsure);
  }

  assert.equal(styleWithoutNotes('/* note */\na { content: "/* kept */"; }\n\n  b { background: url(x/*y*/z.png); }\n'),
    'a { content: "/* kept */"; }\nb { background: url(x/*y*/z.png); }\n');

  assert.equal(pageWithoutNotes('<p>One</p>\n<!-- note\n over lines -->\n<pre>a\n\n<!-- b --></pre>\n' +
    '<script>\n  // note\n  var a = 1;\n</script>\n<script type="application/ld+json">{ "a": "//b" }</script>\n'),
    '<p>One</p>\n<pre>a\n\n<!-- b --></pre>\n<script>\nvar a = 1;\n</script>\n' +
    '<script type="application/ld+json">{ "a": "//b" }</script>\n');

  const site = path.join(here, '..');
  let long = 0;
  let short = 0;
  for (const name of (await readdir(path.join(site, 'assets/js'))).filter((file) => file.endsWith('.js'))) {
    const source = await readFile(path.join(site, 'assets/js', name), 'utf8');
    const plain = scriptWithoutNotes(source);
    long += source.length;
    short += plain.length;
    // The strings a reader sees are all still there.
    const said = (text) => (text.match(/'(?:[^'\\\n]|\\.)*'/g) || []).filter((words) => / /.test(words)).length;
    if (plain !== source) assert.ok(said(plain) > 0 || said(source) === 0, name);
  }
  assert.ok(short < long * 0.75, `the scripts are published with their notes: ${short} of ${long} characters`);
}

/* The head of the page asks for the records the app starts with before the app
   is there to ask. A name in it that the app does not use would be downloaded
   for nothing, and one that moved would not be found. */
{
  const site = path.join(here, '..');
  const page = await readFile(path.join(site, 'index.html'), 'utf8');
  const app = await readFile(path.join(site, 'assets/js/app.js'), 'utf8');
  const early = page.slice(page.indexOf('window.__EU_TRACKER_ASKED__ ='), page.indexOf('<meta name="viewport"'));
  const named = [...early.matchAll(/'(data\/[^']+\.json)'/g)].map((match) => match[1]);
  assert.ok(named.length >= 8, 'the head of index.html no longer asks for the records early');
  for (const file of named) {
    assert.ok(app.includes(`getJSON('${file}')`), `index.html asks for ${file}, which the app does not`);
    await readFile(path.join(site, file));
  }
  // And the ones it starts with are all asked for.
  const start = app.slice(app.indexOf('async function start()'), app.indexOf('calendar = plenary'));
  for (const [, file] of start.matchAll(/getJSON\('([^']+)'\)/g)) {
    assert.ok(named.includes(file), `the app starts with ${file}, which index.html does not ask for early`);
  }
}

/* ------------------------------------------------------ how many votes it took */

/* On 8 October 2026 an objection had 291 in favour and 276 against, and failed:
   it took more than half of all 720 members. The site said "Adopted". */
{
  assert.deepEqual(['2019-07-15', '2020-01-31', '2020-02-01', '2024-04-25', '2024-07-16', '2026-12-17'].map(seatsOn),
    [751, 751, 705, 705, 720, 720]);
  assert.deepEqual(['2019-10-23', '2023-12-14', '2026-10-08'].map(majorityOfAll), [376, 353, 361]);

  assert.equal(carried({ for: 291, against: 276 }, 'simple-majority', '2026-10-08'), true);
  assert.equal(carried({ for: 291, against: 276 }, 'absolute-majority', '2026-10-08'), false);
  assert.equal(carried({ for: 361, against: 300 }, 'absolute-majority', '2026-10-08'), true);
  assert.equal(carried({ for: 200, against: 200 }, 'simple-majority', '2026-10-08'), false, 'a tie is not a majority');
  assert.equal(carried({ for: 390, against: 260 }, 'two-thirds', '2026-10-08'), false, 'enough members, not two thirds');
  assert.equal(carried({ for: 300, against: 100 }, 'two-thirds', '2026-10-08'), false, 'two thirds, not enough members');
  assert.equal(carried({ for: 400, against: 200 }, 'two-thirds', '2026-10-08'), true);

  // The Parliament's label, in the languages it comes in.
  assert.equal(voteRuleOf('(Majorité des membres qui composent le Parlement requise pour l’adoption)').rule, 'absolute-majority');
  assert.equal(voteRuleOf('(Two-thirds majority of the votes cast, representing a majority of the component Members)').rule, 'two-thirds');
  assert.equal(voteRuleOf('').rule, 'simple-majority');

  // What the name of the vote says, where the label did not.
  const vote = (title, more) => Object.assign({
    title, subtitle: 'vote in plenary', date: '2026-10-08', voteRule: 'simple-majority'
  }, more);
  const rule = (record, given) => ruleOf(record, { for: 291, against: 276, abstain: 13 }, given);
  assert.equal(rule(vote('Objection pursuant to Rule 114(3): origin labelling for fruit')), 'absolute-majority');
  assert.equal(rule(vote('Objection under Rule 111(3): Determining cases where identity data')), 'absolute-majority');
  assert.equal(rule(vote('Objection pursuant to Rule 112(2) and (3), and (4)(c): Maximum residue levels')), 'absolute-majority');
  assert.equal(rule(vote('Objection pursuant to Rule 115(2) and (3): Genetically modified maize')), 'simple-majority',
    'an objection to an ordinary implementing act has no such rule');
  assert.equal(rule(vote('Objection: Maximum residue levels', {
    officialTitle: 'Objection pursuant to Rule 115(2), (3) and (4)(c): Maximum residue levels'
  })), 'absolute-majority', 'the full name is read too');
  assert.equal(rule(vote('Amendments to Parliament’s Rules of Procedure concerning question time')), 'absolute-majority');
  assert.equal(rule(vote('Motion of censure on the Commission')), 'two-thirds');
  assert.equal(rule(vote('Draft EU budget for 2021 – amendment 225', {
    subtitle: '07 02 04 - Am 225 — vote in plenary'
  })), 'absolute-majority');
  assert.equal(rule(vote('Specific rules for posting drivers', {
    officialTitle: 'Recommendation for second reading on the Council position at first reading',
    subtitle: 'A9-0114/2020 - Proposal for rejection — vote in plenary'
  })), 'absolute-majority', 'throwing out what the Council agreed');
  assert.equal(rule(vote('Batteries', { subtitle: 'A9-0031/2022 – Proposal for rejection — vote in plenary' })),
    'simple-majority', 'a motion to reject at first reading is an ordinary one');
  // One paragraph of a resolution goes by the votes cast, whatever the whole takes.
  assert.equal(rule(vote('Psychosocial risks at work', {
    subtitle: 'A10-0225/2026 – Estelle Ceulemans – Annex, recommendation 16/3 — vote in plenary',
    voteRule: 'absolute-majority', document: 'A10-0225/2026', procedure: { reference: '2026/2023(INL)' }
  })), 'simple-majority');
  // An amendment at second reading does not.
  assert.equal(rule(vote('Compulsory licensing of patents', {
    subtitle: 'A10-0240/2025 – Am 5 — vote in plenary',
    voteRule: 'absolute-majority', document: 'A10-0240/2025', procedure: { reference: '2023/0129(COD)' }
  })), 'absolute-majority');
  // And what the Parliament states settles it either way.
  assert.equal(rule(vote('A measure'), 'rejected'), 'absolute-majority');
  assert.equal(rule(vote('Objection under Rule 111(3): A measure'), 'adopted'), 'simple-majority');

  // A record put right, and only what was worked out here.
  const onFile = (headline, more) => vote('Objection pursuant to Rule 114(3): A measure', Object.assign({
    body: 'parliament', voteRuleLabel: 'Majority of votes cast', document: null, ballots: [[1, 0]],
    outcome: { result: headline.split(' ')[0].toLowerCase(), headline }
  }, more));
  const wrong = onFile('Adopted — 291 in favour, 276 against, 13 abstained. Result derived from the totals.');
  assert.ok(derived(wrong));
  assert.equal(settle(wrong), true);
  assert.deepEqual(wrong.outcome, {
    result: 'rejected',
    headline: 'Rejected — 291 in favour, 276 against, 13 abstained. Result derived from the totals.'
  });
  assert.equal(wrong.votesNeeded, 361);
  const fields = Object.keys(wrong);
  assert.equal(fields[fields.indexOf('voteRuleLabel') + 1], 'votesNeeded', 'side by side in the file');
  assert.equal(shortOf(wrong), 361);
  assert.equal(settle(wrong), false, 'nothing left to do');
  assert.match(wrong.dataNote, /votesNeeded/, 'and the note says what the result follows from');
  // The Parliament states it after all: its word replaces ours.
  assert.equal(settle(wrong, 'rejected'), true);
  assert.equal(derived(wrong), false);
  assert.match(wrong.dataNote, /states whether the text carried/);
  // The votes of the first archive have theirs from the minutes, and say so.
  const minutes = onFile('Rejected — 276 in favour, 291 against, 13 abstained.', {
    dataNote: 'The record is the annex to the minutes.'
  });
  settle(minutes);
  assert.equal(settle(minutes, 'rejected'), false, 'the same result from the portal changes nothing');
  assert.match(minutes.dataNote, /annex to the minutes/);
  const theirs = onFile('Adopted — 291 in favour, 276 against, 13 abstained.');
  settle(theirs);
  assert.equal(theirs.outcome.result, 'adopted', 'a stated result is never argued with');
  assert.equal(theirs.votesNeeded, undefined);
  // It counted 593 against an amendment and named 591 of them: the count stands.
  const counted = onFile('Rejected — 75 in favour, 593 against, 21 abstained. Result derived from the totals.');
  settle(counted);
  assert.match(counted.outcome.headline, /593 against/);
  assert.equal(shortOf(counted), null, 'fewer in favour than against explains itself');

  // And a new vote arrives right: three for, one against, and it took 361.
  const strict = buildRecord(finalVote, Object.assign({}, item, {
    structuredLabel: { en: '(Majority of Parliament’s component Members required)' }
  }), members, '2026-07-09');
  assert.equal(strict.outcome.result, 'rejected');
  assert.equal(strict.votesNeeded, 361);
  assert.equal(record.votesNeeded, undefined, 'most votes need no more than a majority of the votes cast');
}

/* ------------------------------------------- the label of a vote, in words */

/* "A10-0307/2026 – Željana Zovko – Motion for a resolution (as a whole)" stood
   under the title of every vote. assets/js/voted.js takes it apart. */
{
  const page = { self: {} };
  vm.runInNewContext(await readFile(path.join(here, '../assets/js/voted.js'), 'utf8'), page);
  const Voted = page.self.Voted;
  const find = Voted.finder([
    { id: '1', name: 'Željana ZOVKO' }, { id: '2', name: 'Kim VAN SPARRENTAK' },
    { id: '3', name: 'Isabel CARVALHAIS' }, { id: '4', name: 'Maria da Graça CARVALHO' },
    { id: '5', name: 'Anna SMITH' }, { id: '6', name: 'Anna SMITH-JONES' }
  ]);
  const read = (subtitle, more) => {
    const found = Voted.read(Object.assign({ title: 'A text', subtitle: subtitle + ' — vote in plenary' }, more), find);
    return JSON.parse(JSON.stringify(found));
  };
  const whole = read('A10-0307/2026 – Željana Zovko – Motion for a resolution (as a whole)', { voteType: 'Motion for a resolution' });
  assert.deepEqual(whole, { code: 'A10-0307/2026', people: [{ name: 'Željana Zovko', id: '1' }], place: '', tabled: '', rest: '' });
  assert.equal(read('RC-B10-0468/2026 – After § 14 – Am 33', { voteType: 'Amendment' }).place, 'After paragraph 14, amendment 33');
  assert.equal(read('B9-0239/2019 – § 11/2', { voteType: 'Part of the text' }).place, 'Paragraph 11, part 2');
  assert.equal(read('A9-0001/2020 – Considérant F', { voteType: 'Part of the text' }).place, 'Recital F');
  assert.equal(read('A9-0001/2020 – Ams 837, 838, 839', { voteType: 'Amendments' }).place, 'Amendments 837, 838 and 839');
  assert.equal(read('A9-0001/2020 – Am 1= 2= 7=', { voteType: 'Amendment' }).place, 'Amendments 1, 2 and 7 (identical)');
  // A deal struck with the Council is tabled as an amendment, but is no change.
  const deal = read('A10-0097/2025 – Kim Van Sparrentak – Provisional agreement – Am 190', { voteType: 'Provisional agreement' });
  assert.equal(deal.place, '');
  assert.equal(deal.tabled, 'tabled as amendment 190');
  assert.equal(deal.people[0].id, '2');
  // Two who lead on a text together, one of them by the surname alone.
  assert.deepEqual(read('A9-0002/2021 – CARVALHAIS, Maria da Graça Carvalho – Vote final', { voteType: 'Single vote' })
    .people.map((one) => one.id), ['3', '4']);
  // A name that is nobody's here is shown and not linked; one that could be two is not guessed.
  assert.deepEqual(read('A9-0002/2021 – Jane Doe – Resolution', { voteType: 'Motion for a resolution' }).people, [{ name: 'Jane Doe', id: null }]);
  assert.equal(find('Anna Smith'), '5', 'the exact name first');
  assert.equal(find('Smith'), null);
  // What it does not understand is handed back as it was written, and the title is not said twice.
  assert.equal(read('A9-0002/2021 – Something new entirely; as such', { voteType: 'Single vote' }).rest, 'Something new entirely; as such');
  assert.equal(read('A9-0002/2021 – A text', {}).rest, '');
  assert.equal(Voted.labelOf({ subtitle: 'vote in plenary' }), '');

  // The text itself, at the Parliament.
  const doceo = 'https://www.europarl.europa.eu/doceo/document/';
  assert.equal(Voted.addressOf('A10-0307/2026'), doceo + 'A-10-2026-0307_EN.html');
  assert.equal(Voted.addressOf('B9-0154/2019'), doceo + 'B-9-2019-0154_EN.html');
  assert.equal(Voted.addressOf('RC-B10-0570/2026'), doceo + 'RC-10-2026-0570_EN.html');
  assert.equal(Voted.addressOf('C9-0083/2020'), '', 'a text another institution sent is not kept there');
  assert.equal(Voted.addressOf(''), '');

  // In a list: only where the title does not say it all.
  const words = (more) => Voted.words(Object.assign({ title: 'A text' }, more));
  assert.equal(words({ subtitle: 'RC-B10-0468/2026 – After § 14 – Am 33 — vote in plenary', voteType: 'Amendment', aside: true }), 'After paragraph 14, amendment 33');
  assert.equal(words({ subtitle: 'B9-0239/2019 – § 30/2 — vote in plenary', voteType: 'Part of the text', aside: true }), 'Part of the text: paragraph 30, part 2');
  assert.equal(words({ subtitle: 'A9-0114/2020 – Rejection – Am 3 — vote in plenary', voteType: 'Motion to reject', aside: true }), 'Motion to reject');
  assert.equal(words({ subtitle: 'B10-0311/2025 – Motion for a resolution — vote in plenary', voteType: 'Motion for a resolution', twin: 'document' }), 'Motion for a resolution, B10-0311/2025');
  assert.equal(words({ subtitle: 'B10-0311/2025 – Motion for a resolution — vote in plenary', voteType: 'Motion for a resolution' }), '', 'one vote on one text needs no more than its title');
  assert.equal(words({ subtitle: 'C10-0178/2026 – Proposal for rejection – Am 1= 2= 7= — vote in plenary', voteType: 'Motion to reject', aside: true, twin: 'document' }), 'Motion to reject, tabled as amendments 1, 2 and 7 (identical)');
  assert.equal(words({ subtitle: 'C10-0178/2026 – Proposal for rejection — vote in plenary', voteType: 'Motion to reject', aside: true, twin: 'document' }), 'Motion to reject, C10-0178/2026');
  assert.equal(words({ subtitle: 'A10-0065/2025 – Erik Marquardt – Proposal for a decision on discharge (Frontex) — vote in plenary', voteType: 'Proposal for a decision', twin: 'document' }), 'Proposal for a decision, Frontex');

  // Whose it was tells two motions on one subject apart, better than a number does.
  assert.equal(words({ subtitle: 'B10-0431/2026 – Motion for a resolution — vote in plenary', voteType: 'Motion for a resolution', twin: true, by: 'ECR' }), 'Motion for a resolution by ECR');
  assert.equal(words({ subtitle: 'RC-B10-0468/2026 – After § 14 – Am 33 — vote in plenary', voteType: 'Amendment', aside: true, by: 'The Left and Greens/EFA' }), 'After paragraph 14, amendment 33 by The Left and Greens/EFA');
  assert.equal(Voted.tabler({ tabledBy: ['ECR'] }), 'ECR');
  assert.equal(Voted.tabler({ tabledBy: ['EPP', 'S&D', 'Members'] }), 'EPP, S&D and individual members');
  assert.equal(Voted.tabler({ tabledBy: ['ENVI'], committee: { code: 'ENVI', short: 'Environment' } }), 'the Environment committee');
  assert.equal(Voted.tabler({ tabledBy: ['ENVI', 'NI'] }), 'the ENVI committee and non-attached members');
  assert.equal(Voted.tabler({ tabledBy: ['committee'] }), 'the committee responsible');
  assert.equal(Voted.tabler({}), '');

  const over = (lines, from, aside) => ({ ...Voted.quoted(lines, from, aside) });
  assert.deepEqual(over(['Calls on Iran to stop', 'Strongly urges the EU to act'], { paragraphs: [3, 12] }),
    { head: 'What it asks for, in its own words', where: 'paragraphs 3 and 12' });
  assert.deepEqual(over(['Calls on Iran to stop', 'Notes that it has not'], { paragraphs: [3, 1, 2] }),
    { head: 'What it says, in its own words', where: 'paragraphs 3, 1 and 2' }, 'a note asks for nothing');
  assert.deepEqual(over(['Calls for peace'], {}, true), { head: 'What the whole text asks for, in its own words', where: '' });

  // The kinds of vote its rules lean on.
  const kind = (label) => voteType({ title: 'A text', subtitle: label + ' — vote in plenary' });
  assert.equal(kind('A9-0114/2020 – Rejection – Am 3'), 'Motion to reject');
  assert.equal(kind('Request for the amendments to be put to the vote'), 'Request to vote on amendments');
  assert.equal(kind('A9-0001/2020 – Renvoi en commission'), 'Referral back to committee');
  assert.equal(kind('A10-0225/2026 – Estelle Ceulemans – Annex, recommendation 16/3'), 'Part of the text');
  assert.equal(kind('A10-0225/2026 – Estelle Ceulemans – Recommendation'), 'Recommendation');
}

console.log('import.test.mjs: ok');
