/*
 * How many votes it took, and whether there were enough.
 *
 * Most votes are won by whoever has more of the votes cast. Some are not. For
 * certain things the Treaties ask for more than half of all the members there
 * are, whether they vote or not: to stop a measure the Commission takes on its
 * own, to throw out or change what the Council has agreed, to change the draft
 * budget or the Parliament's own rules. There 291 in favour and 276 against is
 * a defeat, because it took 361.
 *
 * The portal states how a vote ended for the votes of recent years and not for
 * the older ones. Where it does, that is the result. Where it does not, the
 * result is worked out from the totals, and working it out by the first rule
 * alone had put "Adopted" on votes that had failed.
 *
 *   node scripts/settle-results.mjs     go over every record on file
 */
import { readFileSync } from 'node:fs';
import { termOf } from './terms.mjs';
import { voteType, voteLabel } from './vote-types.mjs';

/* How many members there are, from which day. 751 until the United Kingdom
   left, 705 after that, 720 since the last election. The House of a later
   election is read from the file that describes the sitting one. */
const HOUSES = [['2024-07-16', 720], ['2020-02-01', 705], ['2014-07-01', 751]];
const sitting = JSON.parse(readFileSync(new URL('../../data/reference/member-states.json', import.meta.url), 'utf8')).metadata || {};

export function seatsOn(date) {
  if (sitting.termNumber > 10 && termOf(date) >= sitting.termNumber) return sitting.seatsTotal;
  return (HOUSES.find((row) => date >= row[0]) || HOUSES[HOUSES.length - 1])[1];
}

/* More than half of them. */
export function majorityOfAll(date) {
  return Math.floor(seatsOn(date) / 2) + 1;
}

export const RULES = {
  'simple-majority': 'Majority of votes cast',
  'absolute-majority': 'Majority of Parliament\'s component members',
  'two-thirds': 'Two-thirds of the votes cast'
};

/* The majority as the Parliament's own label for the vote states it, in the
   languages it is published in. Two thirds first: a motion of censure takes
   both, "two-thirds of the votes cast, representing a majority of the component
   Members". */
export function voteRuleOf(label) {
  const text = String(label || '');
  const rule = /two[- ]thirds|deux tiers/i.test(text) ? 'two-thirds'
    : /component Members|membres qui (?:le )?composent|composantes|Mitglieder des Parlaments/i.test(text)
      ? 'absolute-majority' : 'simple-majority';
  return { rule: rule, label: RULES[rule] };
}

const PIECES = new Set(['Amendment', 'Amendments', 'Part of the text']);

/* What takes a majority of all members, by what it is called:
   - an objection to a delegated act (Article 290 TFEU; Rule 111(3), now
     114(3)) or to a measure under the older procedure with scrutiny, which the
     Rules treat the same way: "Rule 112(2) and (3), and (4)(c)";
   - a motion to reject the Council's position (Article 294);
   - the Parliament's own Rules of Procedure (Article 232);
   - an amendment to the draft budget (Article 314). */
const OBJECTION = /\bobjection\b.*\brule (?:105|111|114)\s*\(3\)|\bobjection\b.*\brule\b.*\(4\)\s*\(c\)/i;
const COUNCIL_POSITION = /\bcouncil(?:['’]s)? position\b|\bposition of the council\b/i;
const OWN_RULES = /^amendments? to (?:the |parliament['’]s )?rules of procedure\b/i;
const DRAFT_BUDGET = /^draft (?:general|eu) budget\b/i;
const CENSURE = /^motion of censure\b/i;

/* One paragraph of a resolution, or a change to one, takes a majority of the
   votes cast even where the resolution as a whole takes more ("in the final
   vote", say the Rules). Motions are filed under B; a committee's report is a
   resolution where its procedure has a number from 2000 up. */
function ofResolution(record) {
  const code = String(record.document || voteLabel(record) || '');
  if (/^(?:RC-)?B\d/i.test(code)) return true;
  return /^\d{4}\/2\d{3}\b/.test(String((record.procedure && record.procedure.reference) || ''));
}

/* What a record needed. Its own voteRule is what the portal's label said, and
   it stands, but for the pieces of a resolution. `given` is the result the
   Parliament states, where it does. */
export function ruleOf(record, totals, given) {
  const names = [record.officialTitle, record.title].filter(Boolean);
  const named = (pattern) => names.some((name) => pattern.test(name));
  const type = voteType(record);
  // Adopted, says the Parliament, with fewer than that: then it took no more
  // than a majority of the votes cast, whatever it is called.
  if (given === 'adopted' && totals.for < majorityOfAll(record.date)) return 'simple-majority';
  if (PIECES.has(type)) {
    if (named(DRAFT_BUDGET) || named(OWN_RULES)) return 'absolute-majority';
    return ofResolution(record) ? 'simple-majority' : record.voteRule;
  }
  if (record.voteRule === 'two-thirds' || named(CENSURE)) return 'two-thirds';
  if (record.voteRule === 'absolute-majority') return 'absolute-majority';
  if (named(OBJECTION) || OBJECTION.test(voteLabel(record))) return 'absolute-majority';
  if (named(OWN_RULES)) return 'absolute-majority';
  if (type === 'Motion to reject' && (named(COUNCIL_POSITION) || COUNCIL_POSITION.test(voteLabel(record)))) {
    return 'absolute-majority';
  }
  // The Parliament says it failed, with more in favour than against and fewer
  // than half of all members: that is this rule, whatever the label left out.
  if (given === 'rejected' && totals.for > totals.against &&
      totals.for < majorityOfAll(record.date)) return 'absolute-majority';
  return 'simple-majority';
}

/* Enough votes? A tie is not a majority. */
export function carried(totals, rule, date) {
  const enough = totals.for >= majorityOfAll(date);
  if (rule === 'absolute-majority') return enough;
  if (rule === 'two-thirds') return enough && totals.for * 3 >= (totals.for + totals.against) * 2;
  return totals.for > totals.against;
}

const DERIVED = ' Result derived from the totals.';
const WORD = { adopted: 'Adopted', rejected: 'Rejected', lapsed: 'Lapsed', withdrawn: 'Withdrawn' };

export const NOTES = {
  stated: 'Vote of the European Parliament, imported from its open data portal. ' +
    'The portal records how each member voted and states whether the text carried.',
  derived: 'Vote of the European Parliament, imported from its open data portal. ' +
    'The portal records how each member voted; it does not state whether this text ' +
    'carried, so the result below follows from the totals — more in favour than ' +
    'against. Votes needing an absolute majority are the exception.',
  // Those exceptions.
  needing: 'Vote of the European Parliament, imported from its open data portal. ' +
    'The portal records how each member voted; it does not state whether this text ' +
    'carried, so the result below follows from the totals and from the number of ' +
    'votes in favour it needed, which is in votesNeeded.'
};

/* Whether the result on file was worked out here, for want of a stated one. */
export function derived(record) {
  return String((record.outcome && record.outcome.headline) || '').endsWith(DERIVED);
}

/* The count the Parliament gave, which is in the headline, and otherwise the
   names it published. They can differ: on 16 April 2020 it counted 593 against
   an amendment and named 591 of them. */
export function totalsOf(record) {
  const said = /(\d+) in favour, (\d+) against, (\d+) abstained/
    .exec((record.outcome && record.outcome.headline) || '');
  if (said) return { for: +said[1], against: +said[2], abstain: +said[3] };
  const totals = { for: 0, against: 0, abstain: 0 };
  (record.ballots || []).forEach(function (ballot) {
    const key = ['for', 'against', 'abstain'][ballot[1]];
    if (key) totals[key] += 1;
  });
  return totals;
}

/* A field set where a reader of the file would look for it. */
function setAfter(record, name, value, before) {
  if (value === null) { delete record[name]; return; }
  if (name in record) { record[name] = value; return; }
  const entries = Object.entries(record);
  entries.forEach(function (entry) { delete record[entry[0]]; });
  entries.forEach(function (entry) {
    record[entry[0]] = entry[1];
    if (entry[0] === before) record[name] = value;
  });
}

/* The majority, the number it came to and the result, put right on a record.
   `stated` is what the Parliament says of the result today: a word, null where
   it says nothing, and left out (undefined) to keep to what is on file. What the Parliament
   states is never argued with. `counted` is its own count, for a new record.
   Returns whether anything changed. */
export function settle(record, stated, counted) {
  if (record.body !== 'parliament' || !(record.ballots || []).length) return false;
  const before = JSON.stringify(record);
  const totals = counted || totalsOf(record);
  const held = derived(record) ? null : (record.outcome && record.outcome.result) || null;
  const given = stated !== undefined ? stated : held;

  record.voteRule = ruleOf(record, totals, given);
  record.voteRuleLabel = RULES[record.voteRule];
  setAfter(record, 'votesNeeded',
    record.voteRule === 'simple-majority' ? null : majorityOfAll(record.date), 'voteRuleLabel');

  const result = given || (carried(totals, record.voteRule, record.date) ? 'adopted' : 'rejected');
  record.outcome = Object.assign({}, record.outcome, {
    result: result,
    headline: `${WORD[result]} — ${totals.for} in favour, ${totals.against} against, ` +
      `${totals.abstain} abstained.` + (given ? '' : DERIVED)
  });
  // The note says where the result comes from, and is left alone where that is
  // what it was: the votes of the first archive name another source.
  if (!given) record.dataNote = record.votesNeeded ? NOTES.needing : NOTES.derived;
  else if (given !== held) record.dataNote = NOTES.stated;
  return JSON.stringify(record) !== before;
}

/* "Rejected", with more in favour than against: the number it had needed, to be
   said wherever the result stands beside the figures. Null for every other
   vote, where the figures explain themselves. */
export function shortOf(record) {
  const totals = totalsOf(record);
  return record.votesNeeded && record.outcome && record.outcome.result === 'rejected' &&
    totals.for > totals.against ? record.votesNeeded : null;
}
