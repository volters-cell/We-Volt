/* What each vote of a day is called.
 *
 * One vote's title can mostly be read off the vote itself, and
 * scripts/lib/titles.mjs does that. Three things can only be settled with the
 * whole day in hand, or the whole archive:
 *
 *   The budget is named once, on the first vote of its run, and the ninety
 *   after it are labelled "04 02 02 - Am 386".
 *
 *   A vote can be labelled by a filing number alone — "C9-0352/2020 -
 *   Commission Proposal" — while another vote, three days before, says what
 *   that number is: "Request for urgent procedure: temporary measures in
 *   relation to value added tax for COVID-19 vaccines … - C9-0352/2020".
 *
 *   Two texts of one day can shorten to the same words.
 *
 * It is one function for both ways a record comes in, the importer and the
 * weekly pass over the records already on file, so a vote is called the same
 * whichever of the two wrote it.
 *
 * Nothing here reads the network, and nothing here is invented: every title is
 * words the Parliament published, for this vote or for the text it is on.
 */

import {
  looksEnglish, looksVerbStripped, shorten, englishPart, officialFor, tellApart
} from './titles.mjs';
import {
  splitLabel, budgetName, budgetLabel, isBudgetLabel, plainCharacters
} from './headlines.mjs';

const BARE = 'vote in plenary';
/* A label that opens on the filing number has no subject in it. */
const CODE_FIRST = /^\(?(?:RC-)?[A-Z]{1,3}\d{0,2}-\d{3,4}\/\d{3,4}\b/;
const CODES = /\b(?:RC-)?[A-Z]{1,3}\d{0,2}-\d{2,4}\/\d{3,4}\b/g;

/* A filing number as the document service knows it. Three in seven years were
   mistyped at the Parliament: "A9-057/2021" lost a zero, "A-0269/2020" the
   Parliament's number and "A9-0088/202" the last figure of the year. Each can
   only be one thing, because the vote's own date says the rest. */
export function tidyCode(code, date) {
  const match = /^((?:RC-)?[A-Z]{1,3})(\d{0,2})-(\d{2,4})\/(\d{3,4})$/.exec(String(code || ''));
  if (!match) return null;
  const day = String(date || '');
  const term = match[2] || (day >= '2024-07-16' ? '10' : day >= '2019-07-02' ? '9' : '');
  if (!term) return null;
  const year = match[4].length === 4 ? match[4]
    : day.slice(0, 3) === match[4] ? day.slice(0, 4) : null;
  return year ? `${match[1]}${term}-${match[3].padStart(4, '0')}/${year}` : null;
}

/* Every filing number written on a vote, its own document first. */
export function codesOf(record) {
  const written = [record.document, record.title, record.subtitle, record.votedOn,
    record.procedure && record.procedure.reference].filter(Boolean).join(' | ');
  return [...new Set((written.match(CODES) || [])
    .map(function (code) { return tidyCode(code, record.date); }).filter(Boolean))];
}

/* The label without what this site adds behind it. */
export function labelOf(record) {
  const text = plainCharacters(record.subtitle);
  return text === BARE ? '' : text.replace(/\s*—\s*vote in plenary$/i, '');
}

/* What the archive already says about each filing number: the subject of any
   vote that names one beside it. */
export function subjectsByCode(records) {
  const known = new Map();
  records.forEach(function (record) {
    const labelled = splitLabel(labelOf(record)).title;
    const title = [record.officialTitle, record.title, labelled]
      .filter(Boolean)
      .map(function (text) {
        return splitLabel(text).title.replace(/^request\s+for\s+(?:an\s+)?urgent\s+procedure\s*:\s*/i, '');
      })
      .find(looksEnglish);
    // "Regulation (EU) 2019/876 as regards …" lost its verb somewhere, and the
    // document still has it.
    if (!title || looksVerbStripped(title)) return;
    codesOf(record).forEach(function (code) { if (!known.has(code)) known.set(code, title); });
  });
  return known;
}

/* The name in English for one vote, or '' where nothing in hand gives one. */
export function englishName(record, subject, known) {
  if (looksEnglish(subject)) return subject;
  const part = englishPart(subject);
  if (part) return part;
  // The subject written at the head of the vote's own label. A label with no
  // number to split it at is only taken where it is plainly a title: a request
  // about the agenda is its own label.
  const label = labelOf(record);
  const labelled = splitLabel(label).title;
  if (labelled && !CODE_FIRST.test(labelled) && looksEnglish(labelled) &&
      (labelled !== label || /\bagenda\b/i.test(label))) return labelled;
  const half = labelled && englishPart(labelled);
  if (half) return half;
  if (!known) return '';
  return codesOf(record).map(function (code) { return known.get(code); }).find(Boolean) || '';
}

/* Takes the records of one day and corrects their names in place. `found`
   gives, by voting number, the titles the caller has read from the
   Parliament's documents for votes that had none in English.

   Returns the records it changed. */
export function nameVotes(records, options) {
  const { found, known } = options || {};
  const before = new Map(records.map(function (record) { return [record, stateOf(record)]; }));
  const budget = records
    .map(function (record) { return budgetName(record.officialTitle || record.title); })
    .find(Boolean) || '';

  records.forEach(function (record) {
    const whole = plainCharacters(record.officialTitle || record.title);
    let subject = whole;
    let label = '';
    let official = '';

    if (budget && isBudgetLabel(whole)) {
      // "04 02 02 - Am 386", on the day the budget is voted.
      label = whole;
      subject = `${budget} - ${whole}`;
    } else if (budgetLabel(whole)) {
      label = budgetLabel(whole);
      official = whole;
    } else {
      const split = splitLabel(whole);
      subject = split.title;
      label = split.label;
      const read = found && found.get(String(record.sourceId));
      const english = read || englishName(record, subject, known);
      if (CODE_FIRST.test(subject)) {
        // No subject on the vote itself. The number stays the title until
        // somebody says what it is, and is the label from then on.
        label = whole;
        subject = english || whole;
      } else if (english) {
        subject = english;
      }
      official = subject;
    }

    if (label && label !== subject && !labelOf(record).includes(label) && !labelIsIn(record, label)) {
      record.subtitle = `${label} — ${BARE}`;
    }
    record.title = capitalised(shorten(subject) || subject);
    const formal = officialFor(official, record.title);
    if (formal) setAfterTitle(record, formal);
    else delete record.officialTitle;
  });

  tellApart(records);
  return records.filter(function (record) { return stateOf(record) !== before.get(record); });
}

/* "a sustainable rail market in view of the COVID-19 pandemic" is how the
   Parliament wrote it behind "Request for urgent procedure:". A name that
   starts small on purpose, "eCall" or "e-Privacy", is left alone. */
function capitalised(text) {
  return /^[a-z](?:[a-z]+)?\s/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function stateOf(record) {
  return JSON.stringify([record.title, record.officialTitle || '', record.subtitle]);
}

/* A label the vote already carries in another spelling: the same number, with
   more said around it. */
function labelIsIn(record, label) {
  const own = labelOf(record);
  const code = (label.match(CODES) || [])[0];
  return Boolean(own && (code ? own.includes(code) : own.length > label.length));
}

/* The formal title goes directly behind the title in the file, where whoever
   reads the record looks for it, and not at the end behind 700 ballots. */
function setAfterTitle(record, formal) {
  if (record.officialTitle !== undefined) { record.officialTitle = formal; return; }
  const entries = Object.entries(record);
  entries.forEach(function (entry) { delete record[entry[0]]; });
  entries.forEach(function (entry) {
    record[entry[0]] = entry[1];
    if (entry[0] === 'title') record.officialTitle = formal;
  });
}
