/* What a resolution actually asks for, in its own words.
 *
 *
 * A motion for a resolution is built of numbered operative paragraphs, each
 * beginning with a verb the Parliament uses deliberately: "Calls on Member
 * States to maintain their ports open to NGO vessels;". Three of those under a
 * vote say what it was about in a way a reader can check word for word against
 * the document they are quoted from.
 *
 * Nothing here writes, paraphrases or condenses a sentence. It selects whole
 * paragraphs and takes off their number and their closing semicolon. If the
 * document has no operative paragraphs — a legislative consent has none, it
 * approves a text rather than asking for anything — it yields nothing, and the
 * vote goes without rather than with something invented for it.
 */

/* The verbs, strongest first. A resolution opens on throat-clearing —
   "Welcomes the Commission proposal", "Notes that" — and buries the demand
   at paragraph 9. Ranking by the verb rather than by position puts what the
   text asks for above what it observes, and it is a rule anybody can apply to
   the same document and get the same three back.

   "Calls on" comes with words in the middle as well: "Calls, in this context,
   on the Commission", "Calls once again for". "Calls attention to" is another
   verb. */
const VERBS = [
  /^(?:calls(?!\s+(?:attention|into\s+question|to\s+mind)\b)(?:,?\s[^;:.]{1,40}?,?)?\s(?:on|upon|for)|urges|demands|requests|insists|instructs)\b/i,
  /^(?:asks|invites|encourages|recommends|expects)\b/i,
  /^(?:condemns|denounces|deplores|regrets|rejects|opposes|welcomes|supports|commends|expresses)\b/i,
  /^(?:stresses|underlines|underscores|emphasises|highlights|notes|takes\s+note|recalls|considers|points\s+out|reiterates|reaffirms|believes|recognises|acknowledges)\b/i
];
/* "Strongly condemns", "Further calls on": the verb is the second word. */
const HOW = /^(?:strongly|firmly|deeply|highly|fully|utterly|resolutely|unequivocally|categorically|vehemently|warmly|urgently|once\s+again|once\s+more|again|also|further|furthermore|moreover|additionally|likewise|equally|therefore|particularly|especially),?\s+/i;

function rankOf(body) {
  const text = body.replace(HOW, '');
  return VERBS.findIndex(function (verbs) { return verbs.test(text); });
}

/* The formulas every resolution ends on, which say what the Parliament does
   with a text rather than what it wants done in the world. "Instructs its
   President to forward this resolution to the Council" is the last paragraph
   of almost every resolution ever passed — it appeared 371 times in the first
   pass, and "Calls on the Commission to refer the matter to Parliament" 131
   more. Between them they were 41% of everything quoted: three bullets under
   a vote, two of them identical to the two under the vote before it.

   They are excluded by what they say, not by where they sit, because the
   Parliament does not always put them last. */
const PROCEDURAL = [
  /^Instructs its Presidents? to (forward|declare|sign|transmit|send|arrange for publication)/i,
  /^Calls on the Commission to refer the matter to (?:the )?Parliament/i,
  /^(?:Asks|Calls on) the Council to (?:consult|notify|inform) (?:the )?Parliament (?:again )?(?:if|where|should) it intends to/i,
  // What a committee would have the House say when it wants a law thrown out.
  // The House went on to adopt nature restoration, and under "Adopted" stood
  // "Calls on the Commission to withdraw its proposal".
  /^Rejects the (?:Commission|Council)(?:['’]s)? (?:proposal|position|draft)\b[^,;]*$/i,
  /^Calls on the Commission to withdraw its proposal[.;]?$/i,
  /^Notes that the act is adopted in accordance with the Council position/i,
  /^Calls on the Council to (notify|inform) Parliament if it intends to depart/i,
  /^(Approves|Takes note of) the (Commission|Council|joint)/i,
  /^Approves the .{0,40}(proposal|position|draft|text) (annexed|as amended|thereto)/i,
  /^Instructs its President to forward/i,
  /^Decides to (consult|forward|refer)/i,
  /^Consents? to (the )?conclusion of/i,
  /alter its proposal accordingly, in accordance with Article 293\(2\)/i,
  // The closing line of every request for a legislative proposal (INL).
  /financial implications of the requested proposal|requested proposal (?:will|does) not have (?:any )?financial implications/i
];

export function isProcedural(text) {
  return PROCEDURAL.some(function (pattern) { return pattern.test(String(text || '').trim()); });
}

/* A bullet has to be readable at a glance, so a paragraph running to a
   half-page of conditions is not one. The Parliament writes plenty of those
   and they are left where they are, in the document. */
const SHORTEST = 45;
const LONGEST = 230;

/* A paragraph that ends on a colon is the opening of a list, and everything
   it asks for is in the indented items below it. "Calls on the Commission and
   the agencies to:" is 44 characters and says nothing at all — and sorting by
   length put exactly those at the top of the page. Complete sentences only. */
export function isDangling(text) {
  const body = String(text || '').trim();
  /* The colon only. Every operative paragraph the Parliament writes ends on a
     semicolon — it is how they are separated — so testing for one rejected
     every paragraph in existence, which the tests caught at once. */
  return /:$/.test(body) || /\b(namely|as follows|the following)$/i.test(body);
}

/* And one that leans on the paragraph before it says nothing on its own
   either: "Requests that the above prerequisites also apply to all new MPAs",
   "Urges them to stop this practice". */
const LEANS = /\b(?:the\s+above|above-?\s?mentioned|afore-?\s?mentioned|the\s+foregoing|the\s+said)\b/i;
const SOMEBODY = /^\S+(?:\s+(?:on|upon|for))?\s+(?:it|them|him|her|this|these|those|such|the\s+latter|both)\b/i;

export function leansOnAnother(text) {
  const body = String(text || '').trim().replace(HOW, '');
  return LEANS.test(body) || SOMEBODY.test(body);
}

/* Where the text that was voted begins and ends in its document.

   A committee's report is the motion, then an explanatory statement, then the
   opinions of other committees, and an opinion is numbered paragraphs opening
   on the very same verbs. "Requests that the above prerequisites also apply to
   all new MPAs" stood first under the vote on the EU's biodiversity strategy:
   paragraph 21 of what the Committee on Fisheries would have liked to see in
   it. The headings are in capitals, and listed once at the top as well.

   A motion a group has tabled is all text and has none of them. */
const BEGINS = /^(?:\d{1,2}\.\s*)?(?:(?:JOINT )?MOTION FOR A\b|DRAFT EUROPEAN PARLIAMENT\b|PROPOSAL FOR A EUROPEAN PARLIAMENT\b)/;
const ENDS = /^(?:EXPLANATORY STATEMENT|SUMMARY OF FACTS|JUSTIFICATION|(?:DRAFT )?OPINION\b|POSITION IN THE FORM|AMENDMENTS? (?:OF|BY) THE COMMITTEE|LETTER\b|ANNEX\b|MINORITY\b|INFORMATION ON ADOPTION|FINAL VOTE|SUGGESTIONS\b|PROCEDURE\b)/;
const NUMBERED = /^(\d{1,3})\.\s+(?=\S)/;

export function operativeParagraphs(text) {
  const found = [];
  const seen = new Set();
  let inside = true;
  let last = 0;
  String(text || '').split('\n').forEach(function (line) {
    const trimmed = line.replace(/\s+/g, ' ').trim();
    if (BEGINS.test(trimmed)) { inside = true; last = 0; return; }
    if (ENDS.test(trimmed)) { inside = false; return; }
    const numbered = NUMBERED.exec(trimmed);
    if (!numbered) return;
    // Counting from one again is another list, whatever stands over it.
    const number = Number(numbered[1]);
    if (number === 1 && last > 1) inside = false;
    last = number;
    if (!inside || trimmed.length < SHORTEST || trimmed.length > LONGEST) return;

    // Strip the paragraph number and the semicolon that ends it.
    const body = trimmed.replace(NUMBERED, '').replace(/\s*[;,.]\s*$/, '').trim();
    const rank = rankOf(body);
    if (rank < 0 || seen.has(body)) return;
    // What the Parliament does with the paper is not what the vote asks for.
    if (isProcedural(body)) return;
    // Nor is the opening line of a list, or half of the paragraph before, a
    // thing anybody can read on its own.
    if (isDangling(body) || leansOnAnother(body)) return;
    seen.add(body);
    found.push({ text: body, order: number, rank: rank });
  });
  return found;
}

/* Three bullets a reader takes in at a glance, which means the short ones.

   The Parliament makes the same demand at several lengths — "Calls on Member
   States to maintain their ports open to NGO vessels" is 66 characters and
   says as much as the 226-character paragraph three lines below it. Ranking by
   verb and then by length puts what it asks for first and, among those, the
   sentence that can be read without stopping. Still whole paragraphs: this
   chooses between them, it does not cut any of them down.

   With the number each has in the document, which is where a reader who wants
   to check it will look. */
export function quotesFrom(text, howMany) {
  return operativeParagraphs(text)
    .sort(function (a, b) {
      return a.rank - b.rank || a.text.length - b.text.length || a.order - b.order;
    })
    .slice(0, howMany || 3)
    .map(function (item) { return { text: item.text, paragraph: item.order }; });
}

export function bulletsFrom(text, howMany) {
  return quotesFrom(text, howMany).map(function (item) { return item.text; });
}
