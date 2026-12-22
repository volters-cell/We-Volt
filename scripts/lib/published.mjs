/* What the Parliament says of each vote of a sitting today: what it is called,
 * in English, and how it ended.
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
 */
import { getAll, englishOnly, lastSegment, isRollCall, tallyOf } from './portal.mjs';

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

/* The Parliament's own number for one roll-call: what a record's sourceId is
   and what the audit names a missing vote by. */
export function votingIdOf(decision) {
  return String(decision.notation_votingId || lastSegment(decision.activity_id));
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

export function namesOf(decision, item) {
  return {
    name: englishOnly(item && item.activity_label),
    label: englishOnly(decision && decision.activity_label)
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
    if (given.name || given.label || given.outcome) names.set(id, given);
  });
  return names;
}
