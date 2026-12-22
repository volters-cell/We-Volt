/* What the Parliament says of each vote of a sitting today: what it is called,
 * in English, how it ended, who had put it forward, and which members said
 * afterwards that they had meant to vote otherwise.
 *
 * On the day of a vote the portal publishes both of its names in French, and
 * the English ones follow within the week: every vote since January 2024 has
 * them. By then the importer had been past, and the French stayed.
 *
 * So they are read again. The importer does it every night for the last
 * fortnight, and scripts/retitle.mjs every week for the last four months, and
 * both read them here:
 *
 *   name    of the item on the voting list, which is the short one a reader
 *           would use: "Revised heat and fuel benchmark values for 2026-2030".
 *
 *   label   of the roll-call itself, which says what exactly was put to the
 *           vote and who wrote the text: "A10-0058/2026 – Elżbieta Katarzyna
 *           Łukacijewska – Motion for a resolution".
 *
 * What becomes of them is decided in scripts/lib/naming.mjs.
 *
 *   outcome  of the roll-call: adopted or rejected, in the Parliament's own
 *            word. It gives one for the votes of recent years and none for the
 *            older ones, where scripts/lib/majority.mjs works it out.
 *
 *   authors  of the motion or of the amendment, and the corrections: for the
 *            same recent years.
 */
import { getAll, english, englishOnly, lastSegment, isRollCall, tallyOf, normaliseGroup } from './portal.mjs';
import { isCommittee } from './committees.mjs';

/* A link, a list of links or a list of things with an id, as their ids. */
export function idsOf(value) {
  return [].concat(value || []).map(function (entry) {
    return typeof entry === 'string' ? entry : (entry && entry.id) || '';
  }).filter(Boolean);
}

/* "eli/dl/doc/A-10-2026-0185" is the report A10-0185/2026. */
export function documentReference(uri) {
  const match = String(uri || '').match(/doc\/([AB])-(\d{1,2})-(\d{4})-(\d{4})/);
  return match ? `${match[1]}${match[2]}-${match[4]}/${match[3]}` : null;
}

/* Roll-calls whose label names the wrong text, as the Parliament's own pages
   show. Each has the number it carries and the one it should.

   18 December 2020, "B9-0425/2020 - Recital N", 665 for, 7 against and 13
   abstentions: that motion on Egypt had been voted down the day before, and
   the recital is one of the joint motion's (results of votes, item 41).

   16 December 2020, "A9-0621/2020 - Esteban González Pons - Decision": there
   is no such report, and theirs of that day is A9-0261/2020.

   April 2021, the discharges: § 127 is of the report on the Parliament's own
   accounts, by Petri Sarvamaa, and not of the one on the Council's (results of
   votes of 28 April, item 49), and Joachim Brudziński's report on Eurofound is
   A9-0094/2021, not the one on the satellite agency.

   28 April 2021, the plan for bluefin tuna, 643 for, 11 against and 47
   abstentions: Giuseppe Ferrandino's report is of 2020 (item 26). The same
   number of 2021 is a report on artificial intelligence.

   15 June 2023, the recommendation on Pegasus: P9_TA(2023)0244 says it is
   B9-0260/2023, and there is no B9-0664/2022. */
const MISLABELLED = new Map([
  // The right number with two other members' names: the recommendation is
  // Thijs Reuten's (its cover, and results of votes of 10 April 2024, item 48).
  ['167902', ['Cindy Franssen, Kira Marie Peter-Hansen', 'Thijs Reuten']],
  // Two amendments labelled without a number: results of votes of 19 June
  // 2020, item 44, with the same figures.
  ['114906', ['Resolutions: Schengen', 'B9-0165/2020']],
  ['114907', ['Resolutions: Schengen', 'B9-0165/2020']],
  // The right number and the wrong year: results of votes of 10 March 2021,
  // items 15 and 16, and of 7 April 2022, items 3 and 4.
  ['128850', ['C9-0430/2021', 'C9-0430/2020']],
  ['128851', ['C9-0431/2021', 'C9-0431/2020']],
  ['141901', ['C9-0132/2021', 'C9-0132/2022']],
  ['141902', ['C9-0126/2021', 'C9-0126/2022']],
  ['126314', ['B9-0425/2020', 'RC-B9-0426/2020']],
  ['125904', ['A9-0621/2020', 'A9-0261/2020']],
  ['130628', ['A9-0074/2021', 'A9-0094/2021']],
  ['130862', ['A9-0074/2021', 'A9-0094/2021']],
  ['130719', ['A9-0149/2021', 'A9-0149/2020']],
  ['156258', ['B9-0664/2022', 'B9-0260/2023']]
]);

/* And those that carry another vote's label. On 26 March 2020 the House voted
   on hurrying three laws along and then on the laws. The English labels of the
   second and the third request stand on the two votes on the airport slots; the
   French ones are where they belong, and the minutes give the same figures: 686
   for and 2 abstentions is the law (results of votes, item 3). */
const RELABELLED = new Map([
  ['112987', 'Request for urgency procedure: Specific measures to mobilise investments in the health care ' +
    'systems of the Member States and in other sectors of their economies in response to the COVID-19 ' +
    'outbreak (Coronavirus Response Investment Initiative) - C9-0083/2020'],
  ['112989', 'Request for urgency procedure: Financial assistance to Member States and countries ' +
    'negotiating their accession to the Union that are seriously affected by a major public health ' +
    'emergency - C9-0084/2020'],
  ['112990', 'C9-0082/2020 - Am 1'],
  ['112991', 'C9-0082/2020 - Final vote']
]);

/* Whether a vote's label has been looked up and put right here. */
export function isCorrected(id) {
  return RELABELLED.has(String(id)) || MISLABELLED.has(String(id));
}

export function rightText(id, label) {
  if (RELABELLED.has(String(id))) return RELABELLED.get(String(id));
  const [wrong, right] = MISLABELLED.get(String(id)) || [];
  if (wrong) return String(label).replace(wrong, right);
  // 28 April 2021: a good part of the votes on Petri Sarvamaa's report on the
  // Parliament's own accounts carry the number of Pascal Durand's on the
  // Council's (results of votes, items 49 and 50).
  return typeof label === 'string' ? label.replace(/A9-0056\/2021(?=\s*[–-]\s*Petri Sarvamaa)/, 'A9-0044/2021') : label;
}

/* The Parliament's own number for one roll-call: what a record's sourceId is
   and what the audit names a missing vote by. */
export function votingIdOf(decision) {
  return String(decision.notation_votingId || lastSegment(decision.activity_id));
}

/* What a roll-call is called: in English where there is English, and with the
   text it was really on. */
export function saidOf(decision) {
  return rightText(votingIdOf(decision), english(decision.activity_label));
}

/* Which item of the voting list a roll-call belongs to: the one it points at,
   or else the one about the same document. A ninth-term decision points at
   none, and its label opens with the document's code. */
export function itemFinder(items) {
  const byId = new Map();
  const byDocument = new Map();
  items.forEach(function (item) {
    byId.set(String(item.activity_id || lastSegment(item.id)), item);
    idsOf(item.based_on_a_realization_of).forEach(function (uri) {
      const reference = documentReference(uri);
      if (reference && !byDocument.has(reference)) byDocument.set(reference, item);
    });
  });
  return function (decision, codes) {
    return idsOf(decision && decision.inverse_consists_of)
      .map(function (id) { return byId.get(lastSegment(id)) || byId.get(String(id).replace(/^.*event\//, '')); })
      .find(Boolean) ||
      [].concat(codes || []).map(function (code) { return byDocument.get(code); }).find(Boolean) || null;
  };
}

/* How a vote ended, where the Parliament says: "def/ep-statuses/ADOPTED". The
   importer looked for it under another name until December 2026, found nothing,
   and worked out for itself what the Parliament had been saying all along. */
const ENDINGS = { ADOPTED: 'adopted', REJECTED: 'rejected', LAPSED: 'lapsed', WITHDRAWN: 'withdrawn' };

export function outcomeOf(decision) {
  const word = (decision && (decision.decision_outcome || decision.had_decision_outcome)) || '';
  return ENDINGS[lastSegment(String(word)).toUpperCase()] || null;
}

/* Who put it forward. An amendment has its authors in a field of its own ("The
   Left, Verts/ALE"), a motion in brackets behind its number: "Joint motion for
   a resolution RC-B10-0441/2026 (PPE, S&D, Members)". Here they are the groups
   under the names this site uses, a committee by its letters, "committee" for
   the one responsible, "rapporteur" for the member who leads on the text, and
   "Members" for members in their own name.

   A paragraph of the original text, voted apart, has no author of its own.
   And a name this does not know leaves the whole list out, and is remembered
   for the log: a list with somebody missing would be wrong. */
const ORIGINAL = /^(?:original text|texte original|originaltexten|originaltext|pôvodný text|eredeti szöveg|pierwotny tekst|testo originale|texto original)$/i;
const GROUPS = new Set(['EPP', 'S&D', 'PfE', 'ECR', 'Renew', 'Greens/EFA', 'The Left', 'ESN', 'NI', 'ID']);
export const unknownAuthors = new Map();

function author(name) {
  if (/^(?:(?:more than |at least |plus de )?\d+ )?(?:members?|meps?|deputies|députés?)$/i.test(name)) return 'Members';
  if (/^(?:(?:lead|responsible) )?(?:committee|commission)(?: responsible| compétente)?$/i.test(name)) return 'committee';
  if (/^rapporteure?s?$/i.test(name)) return 'rapporteur';
  const letters = name.replace(/\s+committee$/i, '');
  if (isCommittee(letters)) return letters.toUpperCase();
  const group = normaliseGroup(name);
  return GROUPS.has(group) ? group : null;
}

export function authorsOf(decision) {
  const own = english(decision && decision.responsible_organization_label);
  const heading = english(decision && decision.headingLabel).replace(/\s+/g, ' ').trim();
  const motion = /^(?:(?:joint )?motion for a resolution|proposition de résolution(?: commune)?)\b.*\(([^()]+)\)$/i.exec(heading);
  const said = own || (motion ? motion[1] : '');
  if (!said || ORIGINAL.test(said.trim())) return null;
  const names = said.split(/\s*[,;\n]\s*|\s+(?:and|et)\s+/).map(function (name) { return name.replace(/[\s:.]+$/, '').trim(); }).filter(Boolean);
  let known = names.map(author);
  // "The Left Verts/ALE Renew", without the commas.
  if (names.length === 1 && known[0] === null) {
    const marks = said.match(/The Left|Verts\/ALE|Greens\/EFA|S&D|[A-Z]{2,3}\b|Renew|PfE/g) || [];
    if (marks.join('') === said.replace(/\s+/g, ' ').split(' ').join('').replace('TheLeft', 'The Left')) known = marks.map(author);
  }
  if (!known.length || known.includes(null)) {
    // "eredeti szöveg", where the English is missing, is the original text again.
    if (englishOnly(decision.responsible_organization_label) || motion) {
      unknownAuthors.set(said, (unknownAuthors.get(said) || 0) + 1);
    }
    return null;
  }
  return [...new Set(known)];
}

/* "Corrections to votes and voting intentions", in the minutes: what a member
   declared after the vote that they had meant to do. It changes no result. As
   the ballots are, [member, position], 0 for, 1 against, 2 abstention. */
export function correctionsOf(decision) {
  const declared = ['favor', 'against', 'abstention'].flatMap(function (word, position) {
    return idsOf(decision && decision['had_voter_intended_' + word]).map(function (id) {
      return [Number(lastSegment(id)), position];
    });
  });
  // Declared twice, two ways: nobody can tell which holds.
  const times = new Map();
  declared.forEach(function (one) { times.set(one[0], (times.get(one[0]) || 0) + 1); });
  const clear = declared.filter(function (one) { return one[0] && times.get(one[0]) === 1; });
  return clear.length ? clear.sort(function (a, b) { return a[0] - b[0]; }) : null;
}

export function namesOf(decision, item) {
  return {
    name: englishOnly(item && item.activity_label),
    label: decision ? rightText(votingIdOf(decision), englishOnly(decision.activity_label)) : ''
  };
}

/* The names of the votes on file for one day, by voting number, each with the
   result where the Parliament states one and its own count beside it. `codesOf`
   gives the documents a record is about.

   A day whose roll-calls the portal will not serve throws: without them the
   caller cannot tell a vote that has no English name from one it was not told
   about. The items are worth less, and a day is named from the labels alone
   where they are missing. */
export async function publishedNames(date, records, codesOf) {
  const decisions = (await getAll(`/meetings/MTG-PL-${date}/decisions`, {}, 500)).filter(isRollCall);
  let items = [];
  try {
    items = await getAll(`/meetings/MTG-PL-${date}/vote-results`, {}, 500);
  } catch (error) {
    console.warn(`${date}: the portal would not serve the voting list (${error.message}).`);
  }
  const itemOf = itemFinder(items);
  const byVote = new Map(decisions.map(function (decision) { return [votingIdOf(decision), decision]; }));
  const names = new Map();
  records.forEach(function (record) {
    const id = String(record.sourceId);
    const decision = byVote.get(id);
    if (!decision) return;
    const given = namesOf(decision, itemOf(decision, codesOf(record)));
    given.outcome = outcomeOf(decision);
    if (given.outcome) given.counted = tallyOf(decision);
    given.authors = authorsOf(decision);
    given.corrections = correctionsOf(decision);
    if (Object.values(given).some(Boolean)) names.set(id, given);
  });
  return names;
}
