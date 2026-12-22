/* What each vote of a day is called.
 *
 * One vote's title can mostly be read off the vote itself, and
 * scripts/lib/titles.mjs does that. Best is the name the Parliament itself
 * gives it: "Carbon Border Adjustment Mechanism: extension of its scope to
 * downstream goods", where the document is called "Amending Regulation (EU)
 * 2023/956 as regards the extension of its scope to downstream goods and
 * anti-circumvention measures". That name, and the label of the roll-call,
 * are in French on the day of the vote and in English within the week.
 *
 * Three more things can only be settled with the whole day in hand, or the
 * whole archive:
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
import { voteType } from './vote-types.mjs';
import {
  splitLabel, budgetName, budgetLabel, isBudgetLabel, isAgendaRequest, plainCharacters, plainTitle
} from './headlines.mjs';

const BARE = 'vote in plenary';
/* A label that opens on the filing number has no subject in it. */
const CODE_FIRST = /^\(?(?:RC-)?[A-Z]{1,3}\d{0,2}-\d{3,4}\/\d{3,4}\b/;
export const CODES = /\b(?:RC-)?[A-Z]{1,3}\d{0,2}-\d{2,4}\/\d{3,4}\b/g;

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
export function codesOf(record, given) {
  const written = plainCharacters([record.document, given && given.label, record.title, record.subtitle,
    record.votedOn, record.procedure && record.procedure.reference].filter(Boolean).join(' | '));
  return [...new Set((written.match(CODES) || [])
    .map(function (code) { return tidyCode(code, record.date); }).filter(Boolean))];
}

/* The label without what this site adds behind it. */
export function labelOf(record) {
  const text = plainCharacters(record.subtitle);
  return text === BARE ? '' : text.replace(/\s*—\s*vote in plenary$/i, '');
}

/* The name a record has to go on. One vote had another's: the portal ties the
   vote on the Soil Monitoring Law, "A9-0138/2024 – Martin Hojsík – Commission
   proposal", to an item of that day called "Wednesday’s agenda – Request by the
   ECR Group". A request about the agenda is no text's name, so such a vote has
   none, and goes by its label until its document is asked. */
export function nameOnFile(record) {
  const label = labelOf(record);
  if (isAgendaRequest(record.title) && CODE_FIRST.test(label)) return label;
  return plainTitle(plainCharacters(record.officialTitle || record.title));
}

/* The subject the Parliament writes at the head of a label, before the filing
   number: "Renewable Energy Directive – A9-0208/2022 – Markus Pieper – …". */
function headOf(label) {
  if (!label || isAgendaRequest(label) || isBudgetLabel(label) || budgetLabel(label)) return '';
  const split = splitLabel(label);
  return split.label && !CODE_FIRST.test(split.title) ? split.title : '';
}

/* What was put to the vote, which is no name for what it was about: "Proposal
   for rejection – Am 1" is all one label of October 2025 says. */
const PUT = /^(?:(?:joint\s+)?(?:proposal|motion)\s+(?:for\s+(?:a\s+)?(?:rejection|resolution|decision)|to\s+reject)|rejection|(?:commission|council)\s+proposal|provisional\s+agreement|resolution|decision)$/i;

/* The short name the Parliament gives a vote, in English: the vote item's, the
   one at the head of the roll-call's label, or the one kept from an earlier
   pass. */
export function shortName(record, given) {
  // "Fisheries control - Commission proposal - A9-0016/2021 - …" says what was
  // put to the vote before the number; the text is called fisheries control.
  const plain = function (text) {
    return plainTitle(plainCharacters(text)).replace(/\s+[-–]\s+(?:Commission|Council)\s+proposal(?=$|\s+[-–]\s+(?:RC-)?[A-C]\d{1,2}-)/i, '');
  };
  const named = function (text) {
    const name = looksEnglish(plain(text)) ? plain(text) : englishPart(plain(text));
    return looksVerbStripped(name) || isAgendaRequest(name) || PUT.test(name) ? '' : name;
  };
  const published = [given && splitLabel(plain(given.name)).title, headOf(plain(given && given.label)),
    record.shortTitle].map(named).find(Boolean);
  if (published) return published;
  // The same words with another apostrophe are not a new name.
  const labelled = [headOf(plain(record.votedOn)), headOf(labelOf(record))].map(named).find(Boolean) || '';
  return labelled && same(labelled, record.title || '') ? record.title : labelled;
}

/* A vote to hurry a text along names the text behind this. On the text's own
   vote it would be the wrong one. */
export const URGENT = /^request\s+for\s+(?:an\s+)?urgen(?:t|cy)\s+procedure\s*:\s*/i;

/* "Draft Commission implementing decision authorising genetically modified
   maize MZHG0JG (SYN-ØØØJG-2)", with 426 votes for: they were for a resolution
   against it. The House can only table one of those to object, under the rule
   that lets it, and since 2021 the Parliament's own title says so: "Objection:
   genetically modified maize …". Before that it stood in the label, in French,
   or nowhere. */
const COMMISSION_ACT = /^(?:(?:joint\s+)?motion\s+for\s+a\s+resolution\s+on\s+)?(?:the\s+)?((?:draft\s+)?commission\s+(?:(?:implementing|delegated)\s+)?(?:regulation|directive|decision)\b.*)$/i;

function objection(record, subject) {
  const act = COMMISSION_ACT.exec(subject);
  if (!act || !(/^(?:joint\s+)?motion\b/i.test(subject) || codesOf(record).some(function (code) { return /^(?:RC-)?B/.test(code); }))) return subject;
  return 'Objection: ' + act[1].replace(/^Draft\b/, 'draft');
}

/* Two motions of 2020 were only ever published in French, and their votes are
   labelled by number. In French they say what the vote was about. */
function foreign(text) {
  const said = plainCharacters(text).replace(/^proposition\s+de\s+résolution\s+(?:commune\s+)?(?:sur\s+(?:l[ea]s?\s+)?|la\s+)?/i, '');
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/* What the archive already says about each filing number: the subject of any
   vote that names one beside it.

   And, apart from those, the Parliament's own short name for it, for the votes
   on the same text whose label leaves it out: "A9-0162/2022 – Peter Liese –
   Provisional agreement" is the vote on the "Revision of the EU Emissions
   Trading System". Only where every vote that names the document gives it one
   name: a report can carry the discharges of two agencies. */
export function subjectsByCode(records, names) {
  const known = new Map();
  known.short = new Map();
  // "Wednesday’s agenda – Request by the ECR Group (A9-0329/2023)" names the
  // report it wants moved, and is not the report's title.
  const texts = records.filter(function (record) { return !isAgendaRequest(record.title); });
  texts.forEach(function (record) {
    const given = names && names.get(String(record.sourceId));
    const short = shortName(record, given).replace(URGENT, '');
    const own = short && codesOf(record, given)[0];
    if (own) {
      const held = known.short.get(own);
      known.short.set(own, held === undefined || same(held, short) ? short : '');
    }
  });
  texts.forEach(function (record) {
    const labelled = splitLabel(labelOf(record)).title;
    const title = [record.officialTitle, record.title, labelled]
      .filter(Boolean)
      .map(function (text) {
        return splitLabel(text).title.replace(URGENT, '');
      })
      .find(looksEnglish);
    // "Regulation (EU) 2019/876 as regards …" lost its verb somewhere, and the
    // document still has it.
    if (!title || looksVerbStripped(title)) return;
    codesOf(record).forEach(function (code) { if (!known.has(code)) known.set(code, title); });
  });
  return known;
}

const same = (a, b) => a.toLowerCase().replace(/\W+/g, ' ').trim() === b.toLowerCase().replace(/\W+/g, ' ').trim();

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

/* Takes the records of one day and corrects their names in place. `names`
   gives, by voting number, what the Parliament calls each vote in English
   today, { name, label }; `found`, the titles the caller has read from the
   Parliament's documents for votes that had none in English.

   Returns the records it changed. */
export function nameVotes(records, options) {
  const { found, known, names } = options || {};
  const before = new Map(records.map(function (record) { return [record, stateOf(record)]; }));
  const made = new Map();   // the name each title is made from
  const budget = records
    .map(function (record) { return budgetName(record.officialTitle || record.title); })
    .find(Boolean) || '';

  records.forEach(function (record) {
    const given = (names && names.get(String(record.sourceId))) || {};
    const published = plainTitle(plainCharacters(given.label));
    if (published) relabel(record, published);

    // The budget and the agenda are named by the label itself: which line, and
    // what the request was about.
    const whole = budgetLabel(published) ? published
      : isAgendaRequest(published) ? longer(published, plainTitle(plainCharacters(given.name)))
        : nameOnFile(record);
    let subject = whole;
    let label = '';
    let official = '';
    let short = '';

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
      const document = (found && found.get(String(record.sourceId))) || '';
      const read = looksEnglish(document) ? document : '';
      short = isAgendaRequest(whole) ? '' : shortName(record, given) ||
        (known && known.short && known.short.get(codesOf(record)[0])) || '';
      const english = short || read || englishName(record, subject, known);
      // The formal title says more than the short name, and is kept beside it.
      official = [subject, read].reduce(function (longest, text) {
        return text && !CODE_FIRST.test(text) && looksEnglish(text) ? longer(longest, text) : longest;
      }, english || '');
      if (CODE_FIRST.test(subject)) {
        // No subject on the vote itself. The number stays the title until
        // somebody says what it is, and is the label from then on.
        label = whole;
        subject = english || foreign(document) || whole;
      } else {
        subject = english || foreign(subject);
      }
      official = official || subject;
      subject = objection(record, subject);
    }

    if (label && label !== subject && !labelOf(record).includes(label) && !labelIsIn(record, label)) {
      record.subtitle = `${label} — ${BARE}`;
    }
    record.title = capitalised(shorten(subject) || subject);
    made.set(record, subject);
    const formal = officialFor(official, record.title);
    // Beside a formal title the short one is kept as well, so that a pass that
    // cannot ask the Parliament makes the same title of it again.
    setAfterTitle(record, 'shortTitle', formal && short && short !== formal ? short : null);
    setAfterTitle(record, 'officialTitle', formal);
  });

  tellApart(records, function (record) { return made.get(record); });
  return records.filter(function (record) { return stateOf(record) !== before.get(record); });
}

const longer = (a, b) => (String(b || '').length > String(a || '').length ? b : a);

/* The roll-call's label in English, in place of the French one the vote was
   imported with. scripts/tidy-summaries.mjs moved some of those to votedOn and
   left the procedure's number in their place, which the record also holds. */
function relabel(record, label) {
  const subtitle = isAgendaRequest(label) ? BARE : `${label} — ${BARE}`;
  // "A9-0439/2023 – Esther de Lange, Margarida Marques" does not say what was
  // put to the vote, and the special committees of December 2024 were set up,
  // in English, by a "Motion for a resolution". A label on file that says it,
  // or says something else, is worth more, in any language.
  const before = voteType(record);
  if (before && before !== voteType({ title: record.title, subtitle: subtitle })) return;
  delete record.votedOn;
  record.subtitle = subtitle;
}

/* "a sustainable rail market in view of the COVID-19 pandemic" is how the
   Parliament wrote it behind "Request for urgent procedure:". A name that
   starts small on purpose, "eCall" or "e-Privacy", is left alone. */
function capitalised(text) {
  return /^[a-z](?:[a-z]+)?\s/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function stateOf(record) {
  return JSON.stringify([record.title, record.officialTitle || '', record.shortTitle || '',
    record.subtitle, record.votedOn || '']);
}

/* A label the vote already carries in another spelling: the same number, with
   more said around it. */
function labelIsIn(record, label) {
  const own = labelOf(record);
  const code = (label.match(CODES) || [])[0];
  return Boolean(own && (code ? own.includes(code) : own.length > label.length));
}

/* The other names go directly behind the title in the file, where whoever
   reads the record looks for them, and not at the end behind 700 ballots.
   Always in one order, so that a vote read again is the same file again. */
const BEHIND_TITLE = ['officialTitle', 'shortTitle'];

export function setAfterTitle(record, field, value) {
  if (!value) { delete record[field]; return; }
  if (record[field] === value) return;
  record[field] = value;
  const names = BEHIND_TITLE.filter(function (name) { return record[name]; })
    .map(function (name) { return [name, record[name]]; });
  const entries = Object.entries(record)
    .filter(function (entry) { return !BEHIND_TITLE.includes(entry[0]); });
  Object.keys(record).forEach(function (name) { delete record[name]; });
  entries.forEach(function (entry) {
    record[entry[0]] = entry[1];
    if (entry[0] === 'title') names.forEach(function (name) { record[name[0]] = name[1]; });
  });
}
