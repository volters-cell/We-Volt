/* A vote's title, in English and short enough to read in a list.
 *
 *
 * The Parliament writes a title three ways and this site inherits all three.
 * The vote item gives a short name — "Global role of the euro" — and often
 * gives it only in French. The document gives a formal one — "REPORT on the
 * proposal for a regulation of the European Parliament and of the Council
 * amending…" — which is usually in English and sometimes 695 characters long.
 * The decision gives a filing code and the time of day.
 *
 * Nothing here translates anything or invents a name. It chooses between what
 * the Parliament published, and it removes the parts of a formal title that
 * are procedure rather than subject — the wrapper every report of that kind
 * carries, identical across hundreds of them, which tells a reader nothing
 * about this one.
 */

import { headline, isAgendaRequest } from './headlines.mjs';

/* Enough English to serve as an English title.

   The test used to be "does it contain an English function word", and it
   failed on the titles that need it most: "A Social Climate Fund", "Russian
   aggression against Ukraine" and "Banking Union – annual report 2019" carry
   no "the", "of" or "on", and were all read as foreign. So the question is
   now the other way round — is there any evidence this is not English —
   because a title with no French or German in it is English, and the ones
   with no evidence either way are short noun phrases that read the same in
   no other language.

   Two things still count as no title at all. A filing reference —
   "RC-B9-0280/2020 - Resolution" — is what a vote is called before anyone has
   said what it was about, and "Resolution" being an English word does not make
   it a subject. And a word carrying a French or German accent, where nothing
   English appears beside it, is the Parliament writing in French or German. */
const ENGLISH = /\b(the|of|on|and|for|to|in|with|from|by|as|its|European Union)\b/i;
const NOT_ENGLISH = /\b(UE|de la|du|des|les|le|la|aux|pour|sur|dans|par|une|et|en|ainsi|afin|concernant|relatif|projet|décharge|règlement|accord|rapport|résolution|mise en œuvre|der|die|das|und|für|über|von|zur|Antrag|Fraktion)\b/i;
const ACCENTED = /[éèêëàâîïôöûüçäÄÖÜßÉÈÊÀÂÎÔÛÇ]/;
/* "RC-B9-0280/2020", "C9-0161/2020", "A9-0088/202" — the Parliament's filing
   reference, at the head of a label that names a procedure rather than a
   subject. */
const FILING = /^(?:RC-)?[A-Z]{1,3}\d{0,2}-\d{3,4}\/\d{3,4}\b/;
/* The same reference anywhere in a label. */
const REFERENCE = /\b(?:RC-)?[A-Z]{1,3}\d{1,2}-\d{2,4}\/\d{4}\b/;

export function looksEnglish(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (FILING.test(value)) return false;
  /* The words, without the codes. "DAS-81419-2" is a genetically modified
     soybean, and the "das" in it had every vote on it read as German. */
  const words = value.replace(/\S*\d\S*/g, ' ')
    // And the ones that are part of a name: "Nguyen Tuong Thuy and Le Huu Minh
    // Tuan" are three journalists in Vietnam, and one French article.
    .replace(/(\S\s)(?:Le|La|Les|Du|Des|Der|Die|Das|Von|En|Et)(?=\s\p{Lu})/gu, '$1');
  // "(" is a title the Parliament published and it is not English, or any
  // other language. Anything with no word in it has to be looked up again.
  if (!/[\p{L}]{3}/u.test(words)) return false;
  if (NOT_ENGLISH.test(words)) return false;
  if (ENGLISH.test(words)) return true;
  if (ACCENTED.test(words)) return false;
  return true;
}

/* The Parliament sometimes publishes one title in three languages at once,
   joined by dashes: "Modification du règlement (UE) nº 575/2013 … - Amending
   Regulation (EU) No 575/2013 … - Änderung der Verordnung (EU) Nr. 575/2013 …".
   All three say the same thing and one of them is English, so the English one
   is the title and the other two are a copy of it in a language this site is
   not written in. */
export function englishPart(title) {
  return englishBlock(title) || englishHalf(title);
}

/* The languages are joined with a plain hyphen; a dash inside one of them is
   the Parliament separating a subject from its subtitle — "Electric aviation
   – a solution for short- and mid-range flights" is one title, not two — so
   only the hyphen splits.

   Only halves long enough to be a title count, because the same dash also
   separates a filing code from its rapporteur — "A9-0002/2020 - Geert
   Bourgeois - Consent procedure" — and "Consent procedure" is English and is
   not what the vote was about. And only when exactly one of them is English,
   so nothing is chosen where the test cannot tell. */
export function englishHalf(title) {
  const halves = String(title || '').split(/\s+-\s+/)
    .map(function (half) { return half.trim(); })
    .filter(function (half) { return half.length >= 40; });
  if (halves.length < 2) return '';
  const english = halves.filter(looksEnglish);
  return english.length === 1 ? english[0] : '';
}

/* The same three languages where each is short, or is several short parts. A
   change to the agenda is written like this:

     Ordre du jour de lundi - Demande du groupe The Left - Grèce -
     Monday’s Agenda - Request from The Left Group - Greece -
     Tagesordnung für Montag - Antrag der Fraktion The Left - Griechenland

   No part is long enough for the rule above, and it was these that stood at
   the top of the start page after a plenary, all three languages in one line.
   The order is always French, English, German, and each says the same number
   of things, so the English is the middle third — taken only where the first
   third is not English, the middle one plainly is and the last is German. Now
   and then the whole line comes twice over; once is enough.

   The parts are joined again with the dash the Parliament uses when it writes
   them in English alone: "Thursday’s agenda – Request by The Left Group". */
const GERMAN = /\b(der|die|das|und|für|über|von|vom|zur|zum|eine|einer|Lage|Tagesordnung|Antrag|Fraktion)\b|[äöüß]/i;

export function englishBlock(title) {
  let parts = String(title || '').split(/\s+-\s+/)
    .map(function (part) { return part.trim(); }).filter(Boolean);
  const half = parts.length / 2;
  if (parts.length >= 6 && parts.length % 2 === 0 &&
      parts.slice(0, half).join('\n') === parts.slice(half).join('\n')) {
    parts = parts.slice(0, half);
  }
  const blocks = function (languages) {
    const size = parts.length / languages;
    return Array.from({ length: languages }, function (_, n) {
      return parts.slice(n * size, (n + 1) * size).join(' – ');
    });
  };
  // "A9-0002/2020 - Geert Bourgeois - Consent procedure" is three parts too,
  // and its middle one is a person.
  if (parts.some(function (part) { return REFERENCE.test(part); })) return '';
  const plainly = function (text) {
    return looksEnglish(text) && (ENGLISH.test(text) || text.split(/\s+/).length >= 4);
  };
  if (parts.length >= 3 && parts.length % 3 === 0) {
    const [first, second, third] = blocks(3);
    if (!looksEnglish(first) && plainly(second) && GERMAN.test(third)) return second;
  }
  // Two languages, each in several parts: "Certificat vert numérique -
  // citoyens de l'Union - Digital Green Certificate - Union citizens".
  if (parts.length >= 4 && parts.length % 2 === 0) {
    const [first, second] = blocks(2);
    if (!looksEnglish(first) && plainly(second)) return second;
  }
  return '';
}

/* The wrapper a formal title carries before it says anything. Each of these is
   the Parliament's own boilerplate, repeated identically across hundreds of
   documents, and what follows it is the subject. */
const WRAPPERS = [
  /^(?:(?:draft|second|third)\s+)?report\s+on\s+the\s+proposal\s+for\s+an?\s+[a-z ]*?\bof\s+the\s+european\s+parliament\s+and\s+of\s+the\s+council\s+(?=\b(?:on|amending|establishing|laying\s+down|as\s+regards)\b)/i,
  // "…on the conclusion, on behalf of the Union, of the Free Trade Agreement
  // between…" — everything up to that last "of" is the machinery of ratifying
  // a treaty, and the treaty is what the vote was about.
  /^(?:draft\s+)?recommendation\s+on\s+the\s+draft\s+council\s+decision\s+on\s+the\s+(?:conclusion|signing|ratification|renewal)(?:\s*,?\s*on\s+behalf\s+of\s+the\s+(?:european\s+)?union(?:\s+and\s+its\s+member\s+states)?)?\s*,?\s*of\s+/i,
  /^(?:draft\s+)?report\s+on\s+the\s+proposal\s+for\s+a[n]?\s+/i,
  /^(?:draft\s+)?recommendation\s+on\s+the\s+draft\s+council\s+decision\s+/i,
  /^(?:joint\s+)?motion\s+for\s+a\s+resolution\s+on\s+/i,
  /^(?:draft\s+)?report\s+on\s+/i,
  /^(?:draft\s+)?recommendation\s+on\s+/i,
  /^proposal\s+for\s+an?\s+[a-z ]*?\bof\s+the\s+european\s+parliament\s+and\s+of\s+the\s+council\s+(?=\b(?:on|amending|establishing)\b)/i,
  // "RECOMMENDATION FOR SECOND READING on the Council position at first
  // reading with a view to the adoption of a regulation of the European
  // Parliament and of the Council amending…" — 130 characters of reading
  // stages before the subject is named.
  /^recommendation\s+for\s+second\s+reading\s+on\s+the\s+council\s+position(?:\s+at\s+first\s+reading)?\s+with\s+a\s+view\s+to\s+the\s+adoption\s+of\s+an?\s+[a-z ]*?\b(?:of\s+the\s+european\s+parliament\s+and\s+of\s+the\s+council\s+)?(?=\b(?:on|amending|establishing|laying\s+down|as\s+regards)\b)/i
];

/* The rule a motion is tabled under is procedure and the objection is the
   subject: "Objection pursuant to Rule 112(2) and (3): Genetically modified
   maize MZIR098" is about the maize, and every one of the ninety-odd
   objections cites a rule number no reader is looking for. The word
   "Objection" stays, because that is what the vote was. */
const RULE = /^objection\s+pursuant\s+to\s+rule\s+[\d()\sand,;.\/c-]*?:\s*/i;

/* A title that opens with the bare name of a law is one an earlier version of
   this shortening damaged: it removed "amending" along with the wrapper in
   front of it, and left the card claiming to be the regulation rather than the
   vote that changed it. The verb is not recoverable from what is left, so such
   a title is read again from the document. */
const VERB_STRIPPED =
  /^(?![^:]{0,40}\d:\s)(?:council\s+|commission\s+)?(?:regulations?|directives?|decisions?|recommendation)\b\s*(?:\((?:EU|EC|EEC|Euratom)[^)]*\)|No\b|\(\w+\)|\d{1,4}\/\d)/i;

export function looksVerbStripped(title) {
  return VERB_STRIPPED.test(String(title || '').trim());
}

/* The kind of instrument, where the title opens on it. "Council decision on
   guidelines for the employment policies of the Member States" is a vote about
   the guidelines; that it takes the form of a Council decision is procedure,
   and it is the same procedure on every one of them. The verb stays, for the
   same reason it stays after a wrapper: "Regulation amending the Multiannual
   financial framework" is not the framework. */
const INSTRUMENT_VERB =
  /^(?:council|commission|european\s+parliament)?\s*(?:regulation|decision|directive)\s+(?=\b(?:establishing|setting\s+up|laying\s+down|amending|authorising)\b)/i;
/* "…decision on the AIEM tax" leaves "On the AIEM tax", and no headline opens
   on "On", so where the instrument is followed by a bare preposition the
   preposition goes with it. */
const INSTRUMENT_ON =
  /^(?:council|commission|european\s+parliament)?\s*(?:regulation|decision|directive)\s+on\s+/i;

/* And the article the wrapper left behind. Stripping "Report on" from "Report
   on the progressive resumption of tourism services" leaves "The progressive
   resumption of tourism services", which is how 336 titles came to open on a
   word that carries nothing. A headline does not start with "The". */
const ARTICLE = /^the\s+(?=\p{L})/iu;

/* A clause the Parliament appends to nearly every legislative title, naming
   what the act repeals or amends. True, and never the reason anyone is
   reading. */
const TAIL = /\s*(?:\(codification\)|\(recast\)|\(codified text\))\s*$/i;

export function shorten(title, options) {
  let text = String(title || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';

  for (const wrapper of WRAPPERS) {
    /* The verb the wrapper ends on is kept, because it is the difference
       between a vote and the law it acts on: "Amending Regulation (EU)
       2017/2107 laying down…" is what happened, and "Regulation (EU)
       2017/2107 laying down…" reads as though the card were the regulation
       itself. Only a bare "on" goes, which carries nothing once the report it
       belonged to has been removed. */
    const trimmed = text.replace(wrapper, '').replace(/^on\s+/i, '');
    if (trimmed !== text && trimmed.length > 12) {
      text = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
      break;
    }
  }
  text = text.replace(RULE, function () { return 'Objection: '; });

  for (const opening of [INSTRUMENT_ON, INSTRUMENT_VERB, ARTICLE]) {
    const trimmed = text.replace(opening, '');
    if (trimmed !== text && trimmed.length > 12) {
      text = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
    }
  }
  text = text.replace(TAIL, '').trim();

  // The forms that are readable only to a lawyer (scripts/lib/headlines.mjs).
  text = headline(text, options);

  /* A title that is still a paragraph is usually the Parliament listing
     several things at once, separated by semicolons. The first of them is the
     one the title leads with; the rest can be read on the vote's own page. Cut
     at the first separator past the fortieth character, so the result is a
     whole clause rather than a word cut in half. Not a request about the
     agenda: what it asks for is said last. */
  if (text.length > 120 && !isAgendaRequest(text) && !(options && options.whole)) {
    // Not inside brackets: "(EEA: EU-Iceland-Liechtenstein-Norway; Norwegian:
    // EU-Norway)" is one thing said twice.
    let depth = 0;
    for (let at = 0; at < text.length; at += 1) {
      if (/[([]/.test(text[at])) depth += 1;
      else if (/[)\]]/.test(text[at])) depth -= 1;
      else if (at > 40 && depth === 0 && /^(?:; | — | – )/.test(text.slice(at, at + 3))) {
        text = text.slice(0, at).trim();
        break;
      }
    }
  }
  return text.replace(/[\s,;:–—-]+$/, '').trim();
}

/* What a vote is called, and the name it is called that in full where that
   says more. The long one is kept beside the short one, for the vote's own
   page: a short title is this site's, and the reader can see what it is short
   for. A few words of wrapper are not worth a second line. */
export function officialFor(full, short) {
  const text = String(full || '').replace(/\s+/g, ' ').trim();
  return text && looksEnglish(text) && text.length - String(short || '').length > 24 ? text : null;
}

/* Two laws put to the vote on one day can both be changed "as regards
   simplification of some requirements and reduction of administrative burden",
   and then only the number tells them apart. So where one day would show one
   title over two different texts, those keep the law in it, and whatever a
   long title was cut short of: the two halves of one treaty, "– EU accession:
   institutions" and "– EU accession: judicial cooperation".

   Takes a day's records and corrects their titles in place; returns those it
   changed. `nameOf` gives the name a title was made from, where that is not
   the formal one. */
export function tellApart(records, nameOf) {
  const full = function (record) {
    return (nameOf && nameOf(record)) || record.officialTitle || record.title;
  };
  const byTitle = new Map();
  records.forEach(function (record) {
    if (!byTitle.has(record.title)) byTitle.set(record.title, []);
    byTitle.get(record.title).push(record);
  });
  const changed = [];
  byTitle.forEach(function (same) {
    if (new Set(same.map(full)).size < 2) return;
    same.forEach(function (record) {
      const longer = shorten(full(record), { keepLaw: true, whole: true });
      if (!longer || longer === record.title) return;
      record.title = longer;
      if (record.officialTitle === longer) delete record.officialTitle;
      changed.push(record);
    });
  });
  return changed;
}
