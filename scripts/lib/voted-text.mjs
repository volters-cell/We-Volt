/* Which text a vote was on.
 *
 * The roll-call's own label says it, by its first filing number: "B9-0154/2019
 * - Am 69/3". The item on the agenda does not. It lists every motion tabled on
 * its subject, each group's own, in no order, and leaves out the joint motion
 * that replaced them. The first of that list used to be taken for the text
 * voted on, and 78 votes stood on file under a motion nobody had voted on, 54
 * of them quoting it under "What it asks for": what one group had wanted, on
 * the vote on what another did.
 *
 * So the label comes first, everywhere: in the importer, in the weekly pass
 * over the votes on file, where the quotes are read, and in the check that
 * keeps it that way.
 */
import { isAgendaRequest } from './headlines.mjs';
import { plainCharacters } from './headlines.mjs';
import { CODES, tidyCode } from './naming.mjs';
import { opensOnOeil, procedureUrl, sourcesFor, STAMPED } from './ep-sources.mjs';

/* A report, a motion, a joint motion, or a proposal referred to a committee.

   Wherever it falls in the label, not only at its head. On 18 April 2023
   "Revision of the EU Emissions Trading System – A9-0162/2022 – Peter Liese –
   Rejection – Am 682" and "A9-0162/2022 – Peter Liese – Provisional agreement –
   Am 680" are one file voted on twice, and reading only the head made two texts
   of them. The first number, because that is the text being voted on; a second
   one is a text the first refers to. */
const TEXT = /^(?:RC-)?[ABC]\d/;

/* Two slips of the hand in seven years: "RC- B9-0169/2023", "RC-B9-0558/s2022". */
function spelled(text) {
  return plainCharacters(text)
    .replace(/\bRC\s?-\s?(?=[AB]\d)/g, 'RC-')
    .replace(/\/s(?=\d{4}\b)/g, '/');
}

/* "RC-B9-0505/2022 - B9-0497/2022": the joint motion the House went on to
   adopt, and after it the one it was voting on, a group's own. The last number
   is the text where nothing is said behind it. */
const ALONE = /\s[–—-]\s+((?:RC-)?[ABC]\d{1,2}-\d{3,4}\/\d{4})$/;

export function votedText(label, date) {
  const text = spelled(label).replace(STAMPED, '').replace(/\s*—\s*vote in plenary\s*$/, '').trim();
  const codes = (text.match(CODES) || [])
    .map(function (code) { return tidyCode(code, date); })
    .filter(function (code) { return code && TEXT.test(code); });
  const alone = codes.length > 1 && ALONE.exec(text);
  return (alone && tidyCode(alone[1], date)) || codes[0] || null;
}

/* The same for a vote on file. The label is in its subtitle, or beside it where
   it was in French, or it is all the vote is called. "Wednesday’s agenda –
   Request by the ECR Group (A9-0138/2024)" was on the agenda, and not on the
   report it names. */
export function textOf(record) {
  const on = function (labels) {
    return labels.map(function (label) { return votedText(label, record.date); }).find(Boolean);
  };
  return on([record.subtitle, record.votedOn]) ||
    (isAgendaRequest(record.title) ? null : on([record.officialTitle, record.title]) || record.document || null);
}

/* Puts a vote on file under the text it was on, and takes off it whatever was
   quoted from another one. Returns whether anything had to change. */
export function settleText(record) {
  const text = textOf(record);
  if (!text) return false;
  let changed = false;

  const filed = record.document;
  if (filed && filed !== text) {
    record.document = text;
    if (record.procedure && record.procedure.reference === filed) {
      record.procedure = Object.assign({}, record.procedure, { reference: text, url: procedureUrl(text) });
      const at = (record.sources || []).findIndex(function (source) { return source.role === 'procedure'; });
      if (at >= 0) {
        record.sources.splice(at, 1, ...(opensOnOeil(text)
          ? sourcesFor(record.date, text).filter(function (source) { return source.role === 'procedure'; }) : []));
      }
    }
    changed = true;
  }

  const from = record.whatItMeansFrom && record.whatItMeansFrom.reference;
  if (from && from !== text) {
    delete record.whatItMeans;
    delete record.whatItMeansFrom;
    changed = true;
  }
  return changed;
}
