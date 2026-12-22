/* Roll-calls whose label may name another text than the one voted on.
 *
 * Which text a vote was on is read off its label (voted-text.mjs), and the
 * Parliament has mistyped a few of them in seven years. "A9-0149/2021 -
 * Giuseppe Ferrandino", 643 for and 11 against, is the plan for bluefin tuna,
 * A9-0149/2020, and stood on this site as a vote on artificial intelligence,
 * with three sentences quoted from the wrong report.
 *
 * A machine cannot say which label is wrong. It can say which do not agree with
 * what stands around them, and those are few enough to be looked up in the
 * minutes. What is found there goes into published.mjs. So this only points. The
 * job that quotes the texts leaves a report alone whose cover names somebody
 * else than the vote's label does (`anothersReport`), and the audit prints:
 *
 *   - in two languages the label names two texts;
 *   - one report has two rapporteurs with nothing in common (or it changed
 *     hands, which it does after an election);
 *   - the item the portal ties the vote to is about other texts;
 *   - one number stands alone in the middle of another text's run of votes.
 */
import { votedText } from './voted-text.mjs';
import { idsOf, documentReference, votingIdOf, isCorrected } from './published.mjs';

const OTHER = /\b(?:am|ams|amendments?|proposals?|motions?|provisional|accord|resolutions?|decisions?|vote|votes|consent|rejection|commission|council|recommendations?|draft|projet|referral|renvoi|propositions?|article|recital|title|annex|procedure|request|demande|text|adopt\w*|unique|joint)\b|[§\d]/i;

const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/* "A9-0149/2021 - Giuseppe Ferrandino - Commission proposal": the name behind
   the number, where there is one. */
export function rapporteurIn(label) {
  const parts = String(label || '').split(/\s+[–—-]\s+/);
  const at = parts.findIndex(function (part) { return /\bA\d{1,2}-\d{3,4}\/\d{4}\b/.test(part); });
  const name = at < 0 ? '' : String(parts[at + 1] || '').trim();
  return name && !OTHER.test(name) && /\s/.test(name) ? name : '';
}

/* The same person, or at least one of two, however either spells it. */
const words = (text) => plain(text).replace(/ł/g, 'l').replace(/ø/g, 'o').split(/[^a-z]+/)
  .filter(function (word) { return word.length > 3; });

export function sameName(a, b) {
  const other = new Set(words(b));
  return words(a).some(function (word) { return other.has(word); });
}

/* Who wrote a report, as its cover says: "Rapporteur: Giuseppe Ferrandino", or
   several of them. Those of the opinions in the back come after it. */
export function rapporteursOn(text) {
  const cover = String(text || '').slice(0, 8000);
  const found = /(?:^|\n)[^\S\n]*(?:co-)?rapporteure?s?\s*:\s*([\s\S]{2,300}?)(?=\n\s*\n|\n?\s*(?:CONTENTS|SOMMAIRE|PR_)|$)/i.exec(cover);
  return found ? found[1].replace(/\s+/g, ' ').trim() : '';
}

/* Does the label of a vote name somebody the report it is filed under does not
   have on its cover? Then the number may be a mistype, and nothing should be
   taken from that report. '' where they agree or where either is silent, and
   otherwise what each says. */
export function anothersReport(label, text) {
  const named = rapporteurIn(label);
  const wrote = named && rapporteursOn(text);
  if (!wrote || !words(named).length || sameName(named, wrote)) return '';
  return `the vote names ${named}, the report ${wrote}`;
}

/* The odd ones of one day. `votes` as sittingRollCalls gives them, in
   fetch-plenary.mjs. */
export function oddOnTheDay(votes, date) {
  const odd = [];
  const point = function (vote, why) {
    const id = votingIdOf(vote.decision);
    if (!isCorrected(id)) odd.push({ date: date, votingId: id, label: vote.label, why: why });
  };

  votes.forEach(function (vote) {
    const said = vote.decision.activity_label;
    if (said && typeof said === 'object') {
      const texts = [...new Set(Object.values(said).map(function (text) {
        return votedText([].concat(text)[0], date);
      }).filter(Boolean))];
      if (texts.length > 1) point(vote, `named ${texts.join(' and ')} in different languages`);
    }
    // Only an item the vote points at itself: one found by the number in the
    // label agrees with the label.
    const tied = idsOf(vote.decision.inverse_consists_of).length > 0 && vote.item;
    const kind = /^[AB]\d/.exec(vote.code || '');
    if (tied && kind) {
      const listed = idsOf(vote.item.based_on_a_realization_of).map(documentReference)
        .filter(function (text) { return text && text[0] === kind[0][0]; });
      if (listed.length && !listed.includes(vote.code)) point(vote, `its item is about ${listed.slice(0, 4).join(', ')}`);
    }
  });

  const run = votes.filter(function (vote) { return vote.code; }).sort(function (a, b) {
    return Number(votingIdOf(a.decision)) - Number(votingIdOf(b.decision));
  });
  run.forEach(function (vote, i) {
    const before = run[i - 1];
    const after = run[i + 1];
    if (!before || !after || before.code === vote.code || before.code !== after.code) return;
    // A group's own motion among the votes on the joint one is as it should be.
    if (/^RC-/.test(before.code) && /^B/.test(vote.code)) return;
    point(vote, `alone among the votes on ${before.code}`);
  });
  return odd;
}

/* Reports with two rapporteurs, over all the days that were read. `said` is a
   list of { date, votingId, code, label }. */
export function twoRapporteurs(said) {
  const byText = new Map();
  said.forEach(function (one) {
    const name = /^A/.test(one.code || '') && rapporteurIn(one.label);
    if (!name || isCorrected(one.votingId)) return;
    if (!byText.has(one.code)) byText.set(one.code, []);
    const people = byText.get(one.code);
    const known = people.find(function (person) { return sameName(person.name, name); });
    if (known) known.votes.push(one);
    else people.push({ name: name, votes: [one] });
  });
  return [...byText].filter(function (entry) { return entry[1].length > 1; }).map(function (entry) {
    return {
      text: entry[0],
      people: entry[1].sort(function (a, b) { return b.votes.length - a.votes.length; }).map(function (person) {
        return {
          name: person.name,
          votes: person.votes.length,
          first: person.votes.slice(0, 6).map(function (one) { return `${one.date} ${one.votingId}`; })
        };
      })
    };
  });
}
