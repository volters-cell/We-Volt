/* The form a title takes in a list.
 *
 *
 * scripts/lib/titles.mjs chooses between the titles the Parliament published
 * and takes off the wrapper every report carries. What is left can still be a
 * law's full citation — "Amending Regulations (EC) No 561/2006, (EU) 2018/858,
 * (EU) 2019/2144 and (EU) 2024/1257 of the European Parliament and of the
 * Council as regards the simplification of technical requirements and testing
 * procedures for motor vehicles and repealing Council Directive 70/157/EEC …"
 * — 347 characters of which nine words say what the vote was about. A phone
 * showed two such votes to a screen.
 *
 * The rules here find those nine words. Each one only takes words away, or
 * puts the Parliament's words in the order the Parliament itself uses in its
 * short titles; none adds a word about the subject. The title before any of
 * this is kept on the record as officialTitle, and the vote's page shows it.
 */

import { STAMPED } from './ep-sources.mjs';

/* The parts of the Union's budget, by the number a formal title calls them.
   Fixed by the budget itself, and the same every year: "Section VIII" is the
   Ombudsman's and tells a reader nothing. */
export const BUDGET_SECTIONS = {
  I: 'European Parliament',
  II: 'European Council and Council',
  III: 'Commission',
  IV: 'Court of Justice of the European Union',
  V: 'Court of Auditors',
  VI: 'European Economic and Social Committee',
  VII: 'Committee of the Regions',
  VIII: 'European Ombudsman',
  IX: 'European Data Protection Supervisor',
  X: 'European External Action Service'
};

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const dashes = (text) => text.replace(/\s+-\s+/g, ' – ');

/* Every spring the House votes on how each body spent its money, and the same
   votes came out in four shapes: "Discharge in respect of the implementation
   of the budget of the European Medicines Agency for the financial year 2022",
   "2022 discharge: European Union Agency for Railways", "2019 Discharge: …"
   and the one the Parliament settled on, "Discharge 2024: European
   Ombudsman". They all take that one. */
const DISCHARGE = /^discharge\s+in\s+respect\s+of\s+the\s+implementation\s+of\s+the\s+(general\s+)?budget\s+of\s+(?:the\s+)?(.+?)\s+for\s+(?:the\s+)?financial\s+year\s+(\d{4})\s*(?:,?\s*section\s+([IVX]+)\b)?\s*(?:[-–—:,]\s*(.+))?$/i;
const FORMER_NAME = /\s*\((?:before|now|from|since|formerly)\b[^()]*(?:\([^()]*\)[^()]*)*\)/gi;

function discharge(text) {
  const long = DISCHARGE.exec(text);
  if (long) {
    const [, general, body, year, section, rest] = long;
    const name = general
      ? 'EU general budget' + (rest || BUDGET_SECTIONS[section] ? ' – ' + (rest || BUDGET_SECTIONS[section]) : '')
      : capital(body) + (rest ? ' – ' + rest : '');
    return 'Discharge ' + year + ': ' + dashes(name).replace(FORMER_NAME, '');
  }
  const short = /^(?:(\d{4})\s+discharge|discharge\s+(\d{4}))\s*:\s*(.+)$/i.exec(text);
  if (short) {
    return 'Discharge ' + (short[1] || short[2]) + ': ' + dashes(short[3]).replace(FORMER_NAME, '');
  }
  return text;
}

/* A request to change the week's agenda. The dash, the capital and the group
   are written differently from one plenary to the next, and the group is
   sometimes under its French initials: PPE is the EPP, Verts/ALE the
   Greens/EFA, and those are the names this site uses everywhere else. */
const AGENDA = /\bagenda\b.*\b(?:request|group)\b/i;

export function isAgendaRequest(text) {
  return AGENDA.test(String(text || ''));
}

/* On the day itself the label is in French only, and it opens the plenary, so
   it stood at the top of the start page: "Ordre du jour de mardi - Demande du
   groupe Renew - …". The form is fixed and has one English one. What the
   request is about stays as the Parliament wrote it. */
const DAYS = { lundi: 'Monday', mardi: 'Tuesday', mercredi: 'Wednesday', jeudi: 'Thursday', vendredi: 'Friday' };
const ORDRE_DU_JOUR = /^ordre du jour d[eu] (lundi|mardi|mercredi|jeudi|vendredi)\s*[-–]\s*demande du groupe\s+(.+?)(\s+[-–]\s+.+)?$/i;

function ordreDuJour(text) {
  const match = ORDRE_DU_JOUR.exec(text);
  if (!match) return text;
  const group = match[2].replace(/^the left$/i, 'The Left');
  return `${DAYS[match[1].toLowerCase()]}’s agenda – Request by ${group === 'The Left' ? '' : 'the '}${group} Group${match[3] || ''}`;
}

function agenda(title) {
  const text = ordreDuJour(title);
  if (!AGENDA.test(text)) return text;
  return dashes(text)
    .replace(/(day’s) Agenda\b/, '$1 agenda')
    .replace(/\s*[(–-]+\s*$/, '')
    .replace(/– request\b/, '– Request')
    .replace(/\bPPE\b/g, 'EPP')
    .replace(/\bVerts\/ALE\b/g, 'Greens/EFA')
    .replace(/\b((?:from|by)\s+(?:the\s+)?(?:EPP|S&D|PfE|ECR|Renew|Greens\/EFA|The Left|GUE\/NGL|ESN|ID|EFDD))\s+group\b/, '$1 Group');
}

/* One amendment to one line of the budget. "20 03 13 01" is the line, and the
   Parliament writes the year out in full before it every time. */
const BUDGET_LINE = /^draft\s+general\s+budget\s+of\s+the\s+european\s+union\s+for\s+(?:the\s+financial\s+year\s+)?(\d{4})\s*[-–]\s*all\s+sections\s*[-–]\s*(.+)$/i;
const LINE = /^([A-Z]?\s?\d{1,2}(?:\s\d{1,2}){1,4})\s*[-–]\s*(?:ams?)\s+(.+)$/i;

function budgetLine(text) {
  const match = BUDGET_LINE.exec(text);
  if (!match) return text;
  const [, year, rest] = match;
  const start = 'Draft EU budget for ' + year + ' – ';
  const line = LINE.exec(rest);
  if (line) return start + 'budget line ' + line[1] + ', amendment ' + line[2];
  const block = /^block\s+(\d+)/i.exec(rest);
  if (block) return start + 'block ' + block[1] + ' of amendments';
  const one = /^am\s+(.+)$/i.exec(rest);
  if (one) return start + 'amendment ' + one[1];
  return text;
}

/* What of a budget title is the label of the vote: "20 03 13 01 – Am 639". */
export function budgetLabel(title) {
  const match = BUDGET_LINE.exec(plainCharacters(title));
  return match ? match[2] : '';
}

/* On the budget's day the Parliament names the budget once, on the first vote
   of the run, and labels the ninety after it "04 02 02 - Am 386". This is the
   name they all share, taken from that first one. */
export function budgetName(title) {
  const match = /^(draft\s+general\s+budget\s+of\s+the\s+european\s+union\s+for\s+.*?all\s+sections)\s*[-–]/i.exec(plainCharacters(title));
  return match ? match[1] : '';
}

export function isBudgetLabel(title) {
  const text = plainCharacters(title);
  return LINE.test(text) || /^block\s+\d+\s*[-–]\s*ams?\b/i.test(text);
}

/* A law by its number: "Regulation (EU) No 1306/2013", "Council Directive
   70/157/EEC", "Directives 2008/98/EC, 2010/75/EU and (EU) 2015/2193". */
const NUMBER = '(?:\\((?:EU|EC|EEC|EU, Euratom|Euratom)[^)]*\\)\\s*)?(?:No\\s*)?\\d{1,4}\\/\\d{1,4}(?:\\/(?:EU|EC|EEC|JHA|CFSP|Euratom))?';
const LAW = '(?:(?:Council|Commission|Implementing|Delegated|Framework)\\s+)*(?:Regulation|Directive|Decision)s?\\s+' +
  NUMBER + '(?:\\s*,\\s*' + NUMBER + ')*(?:\\s*,?\\s+and\\s+' + NUMBER + ')?';
const LAWS = '(?:' + LAW + ')(?:\\s*,\\s*' + LAW + ')*(?:\\s*,?\\s+and\\s+' + LAW + ')?';
const BY_BOTH = /(\d\/\d+(?:\/(?:EU|EC|EEC|JHA|Euratom))?)\s+of\s+the\s+European\s+Parliament\s+and\s+of\s+the\s+Council(?:\s+of\s+\d{1,2}\s+[A-Z][a-z]+\s+\d{4})?/g;

/* The laws a new one replaces or touches on its way: true, on nearly every
   legislative title, and never the reason anyone is reading. */
const OTHER_LAWS = '\\s+(?:certain\\s+|the\\s+proposed\\s+)?(?:(?:Council|Commission|Implementing|Delegated|Framework)\\s+)*(?:Regulation|Directive|Decision|Joint\\s+Action)s?\\b.*$';
const REPEALING = new RegExp('\\s*,?\\s+(?:and\\s+)?repealing' + OTHER_LAWS, 'i');
const AMENDING = new RegExp('\\s*,?\\s+(?:and\\s+)?amending' + OTHER_LAWS, 'i');
// Where these come first, the law that is amended is the subject.
const ABOUT_A_LAW = /^(?:draft\s+)?(?:commission|council|objection|no\s+objections|amending|delegated|implementing|authorising)\b/i;

function withoutTail(text, tail) {
  const cut = text.replace(tail, '');
  const rest = text.slice(cut.length);
  // "European Union Agency for Railways and amending … as regards …" can be
  // about the last of these, unless what comes first is a title of its own.
  const enough = cut.length >= 60 && /^\s*,?\s+and\b/i.test(rest);
  return cut.length >= 20 && (enough || !/\bas\s+regards\b/i.test(rest)) ? cut : text;
}

/* "Amending Regulation (EU) No 575/2013 on prudential requirements for credit
   institutions as regards requirements for securitisation exposures": what a
   law is about, and what is being changed in it. The number goes; both of the
   others stay, in the Parliament's own short form, with a colon. */
const SUBJECT = new RegExp('^' + LAWS + '\\s+(?:on|concerning|laying\\s+down|establishing|setting\\s+up)\\s+(?:the\\s+)?(.+)$', 'i');
const ONLY_LAWS = new RegExp('^(?:certain\\s+)?(?:' + LAWS + '|(?:Regulations|Directives|Decisions))$', 'i');

function asRegards(text) {
  const parts = text.split(/\s+as\s+regards\s+/i);
  if (parts.length !== 2) return text;
  const before = parts[0];
  const change = parts[1].replace(/^the\s+/i, '');
  // "as regards the extension of its period of application": whose?
  if (change.length < 10 || /^(?:certain|other)\s+\w+$/i.test(change) || /\bits\b/i.test(change)) return text;

  // "Objection: amending Delegated Regulation (EU) 2023/2429 as regards …".
  if (/^objection:\s+amending\b/i.test(before)) return 'Objection: ' + parts[1];

  const act = /^((?:(?:no\s+)?objections?:\s+)?(?:draft\s+)?commission\s+(?:implementing\s+|delegated\s+)?(?:regulation|decision|directive))\b.*?\bamending\b/i.exec(before);
  if (act) return act[1] + ' on ' + parts[1];

  const amending = /^amending\s+(?:of\s+)?(?:the\s+)?(.+)$/i.exec(before);
  if (!amending) return text;
  const law = amending[1];
  if (ONLY_LAWS.test(law)) return capital(change);
  const subject = SUBJECT.exec(law);
  if (subject && !/\d\/\d/.test(subject[1])) return capital(subject[1]) + ': ' + change;
  // "certain CAP Regulations": the law by its subject, with no number.
  if (!/\d/.test(law)) return capital(law.replace(/^certain\s+/i, '')) + ': ' + change;
  return text;
}

/* The authorisation of a genetically modified plant, and what every one of
   them says around the plant's name. */
function authorisation(text) {
  return text
    .replace(/(\bauthorising|\brenewing the authorisation for)\s+the placing on the market of (?:products|feed|food)[^()]*?(?:containing|consisting of|produced from)[^()]*?(?=genetically modified\b)/i, '$1 ')
    .replace(/(genetically modified\b.*?)\s*,?\s+pursuant to Regulation \(EC\) No 1829\/2003\b.*$/i, '$1');
}

/* The fund for workers who lost their jobs: which ones, and where, stand behind
   the fund's full name and the number of the application. "EGF/2024/001
   BE/Match-Smatch" has the country in it, as the Union's two letters for it. */
const FUND = /^(mobilisation\s+of\s+the\s+european\s+globalisation\s+adjustment\s+fund)\b.*?\bEGF\/(\d{4})\/\d{3}\s*(.+)$/i;
const COUNTRY = new Intl.DisplayNames(['en'], { type: 'region' });

function displacedWorkers(text) {
  const match = FUND.exec(text);
  if (!match) return text;
  const [, fund, year, rest] = match;
  if (/^TA\b/.test(rest)) return `${fund}: technical assistance ${year}`;
  const applied = /^([A-Z]{2})\s*\/\s*(.+?)\)?$/.exec(rest);
  if (!applied) return text;
  const country = COUNTRY.of(applied[1] === 'EL' ? 'GR' : applied[1]);
  const who = dashes(applied[2]);
  return `${fund}: ${who}${who.includes(country) ? '' : ' – ' + country}`;
}

/* Thirty pesticides by name: three say what kind of list it is. */
function longList(text) {
  const at = /\bactive substances\s+/i.exec(text);
  if (!at) return text;
  const start = at.index + at[0].length;
  const names = text.slice(start).split(/\s*,\s+/);
  return names.length > 5 ? text.slice(0, start) + names.slice(0, 3).join(', ') + ' and others' : text;
}

/* Forms a formal title opens with that say what kind of text it is. */
const TREATY = '\\s*(?:,?\\s*on\\s+behalf\\s+of\\s+the\\s+(?:european\\s+)?union(?:\\s+and\\s+its\\s+member\\s+states)?\\s*,?)?\\s*of\\s+(?:an?\\s+|the\\s+)?';
const OPENINGS = [
  [new RegExp('^report\\s+containing\\s+a\\s+motion\\s+for\\s+a\\s+(?:non-legislative\\s+)?resolution\\s+on\\s+(?:the\\s+)?' +
    '(?:(?:draft|proposal\\s+for\\s+a)\\s+council\\s+decision\\s+on\\s+the\\s+(?:conclusion|signing)' + TREATY + ')?', 'i'), ''],
  [new RegExp('^(?:amended\\s+)?(?:proposal\\s+for\\s+a\\s+)?(?:draft\\s+)?council\\s+decision\\s+on\\s+the\\s+(?:conclusion|signing)' + TREATY, 'i'), ''],
  [/^conclusion\s*,?\s*on\s+behalf\s+of\s+the\s+(?:european\s+)?union\s*,?\s*of\s+(?:an?\s+|the\s+)?/i, ''],
  [/^report\s+(?=towards\b)/i, ''],
  [/^second\s+report\s+on\s+(?=discharge\b)/i, ''],
  [/^proposal\s+for\s+a\s+decision\s+on\s+(?:the\s+)?/i, ''],
  [/^laying\s+down\s+(?:an?\s+|the\s+)?/i, ''],
  [/^regulation\s+(?=guidelines\s+for\b)/i, ''],
  [/^(?:JOINT\s+)?MOTION\s+FOR\s+A\s+RESOLUTION\s+(?:on\s+)?(?:[Tt]he\s+)?/, ''],
  [/^report\s+with\s+recommendations\s+to\s+the\s+commission\s+on\s+(?:the\s+)?/i, ''],
  [/^(?:an?\s+)?european\s+parliament\s+recommendation\s+to\s+.+?\s+(?:concerning(?:\s+on)?|on)\s+(?:the\s+)?/i, ''],
  [/^interim\s+report\s+on\s+the\s+(?:proposal\s+for\s+a|draft)\s+council\s+decision\s+on\s+the\s+conclusion\s*(?:,\s*on\s+behalf\s+of\s+the\s+(?:european\s+)?union\s*,)?\s+of\s+(?:an?\s+|the\s+)?/i, 'Interim report: '],
  [/^interim\s+report\s+(?:in\s+view\s+of\s+the\s+consent\s+procedure\s+)?on\s+(?:the\s+)?(?:proposal\s+for\s+a\s+council\s+decision\s+on\s+(?:the\s+)?)?/i, 'Interim report: '],
  [/^recommendation\s+for\s+a\s+decision\s+to\s+raise\s+no\s+objections\s+to\s+(?:the\s+)?/i, 'No objections: '],
  [/^(?:amended\s+)?proposal\s+for\s+a\s+(?:regulation|directive|decision)\s+of\s+the\s+european\s+parliament\s+and\s+of\s+the\s+council\s+/i, ''],
  [/^draft\s+for\s+a\s+council\s+(?:regulation|directive|decision)\s+/i, ''],
  [/^(?:council\s+)?(?:regulation|directive|decision)\s+of\s+the\s+european\s+parliament\s+and\s+of\s+the\s+council\s+(?=(?:on|[a-z]+ing)\b)/i, ''],
  [/^report\s+[‘“'"]\s*(?=.+[’”'"]$)/i, ''],
  // In capitals it is the form's own heading: "REPORT Implementation of the
  // common security and defence policy".
  [/^REPORT\s+(?:report\s+on\s+(?:the\s+)?)?(?=\S)/, '']
];

/* Characters that got in on the way out of the Parliament's own software. */
export function plainCharacters(text) {
  return String(text || '')
    .replace(/_x000D_/g, ' ')
    // The hyphen that does not break, as in "A9\u20110164/2023", the dash in
    // "A10–0004/2024", and a stray accent where an apostrophe was meant.
    .replace(/\u2011/g, '-')
    .replace(/\b(?:RC[–-])?([A-Z]{1,2}\d{1,2})[–-](\d{4}\/\d{4})\b/g, function (code) { return code.replace(/–/g, '-'); })
    .replace(/([a-z])`(s)\b/g, '$1’$2')
    // "COVID---19".
    .replace(/(\w)-{2,}(?=\w)/g, '$1-')
    .replace(/\s+/g, ' ').trim();
}

/* The Parliament marks the procedure a text is under in its own title: *** for
   consent, ***I, ***II and ***III for the readings of the ordinary legislative
   procedure, * for consultation. It means something to a clerk and nothing to a
   reader, and the record keeps the procedure in its own field anyway. */
export function plainTitle(text) {
  return String(text || '')
    // "09/03/2021 16:47:58.618" is when the vote was taken, not part of its
    // name, and the date is already on the record.
    .replace(STAMPED, '')
    .replace(/\*{1,3}(?:I{1,3})?(?=\s|$)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^\s*[–—-]\s+/, '')
    .replace(/\s+([–—-])\s*$/, '')
    .trim();
}

/* "Macro-financial assistance to Moldova - A9-0166/2023 - Markéta Gregorová -
   Commission proposal": the subject, and behind it the label the same vote
   carries on other days in a field of its own — the report, who wrote it, what
   exactly was put to the vote. The subject is the title. The label is kept,
   because it is what says whether the House voted on the text or on one
   amendment to it (scripts/lib/vote-types.mjs). */
const CODED = /^(.{6,}?)(?:\s+[-–]\s*|\s*[-–]\s+)((?:RC-)?[A-Z]{1,3}\d{1,2}-\d{3,4}\/\d{4}\b.*)$/;
// The dash left out: "… Council and European Council A9-0056/2021 – Pascal
// Durand". And a procedure's number that closes the title.
const NUMBERED = /^(.{6,}?)\s+([A-Z]{1,3}\d{1,2}-\d{3,4}\/\d{4}\s+[-–]\s+.+|\((?:RC-)?[A-Z]{1,3}\d{1,2}-\d{3,4}\/\d{4}\)|\(\d{4}\/\d{3,4}\([A-Z]{3}\)\))$/;
const PROPOSAL = /^(.{6,}?)\s*[-–(]\s*\(?((?:COM|JOIN)\(\d{4}\)\s?\d{4})\)?$/;
// "Research Fund for Coal and Steel - Cristian-Silviu Buşoi - Am 1-2, 4-6".
const BY_NAME = /^(.{6,}?)\s+[-–]\s+(\p{Lu}[\p{L}’'-]+(?:\s\p{Lu}[\p{L}’'-]+){1,3}\s+[-–]\s+Ams?\s?\d.*)$/u;
const PUT_TO_THE_VOTE = /^(.{6,}?)\s+[-–]\s+((?:proposals? for (?:a )?decisions?|motions? for (?:a )?(?:decision|resolution)|consent procedure|commission proposal|draft council decision|provisional agreement|single vote|ams?\s?\d|§\s?\d|recital\s\w).*)$/i;

export function splitLabel(title) {
  let text = plainCharacters(title);
  const labels = [];
  const final = /^(?:final votes?(?:\s*[-–]\s*\w+ voting session)?|decision to enter into interinstitutional negotiations)\s*[-–:]\s*(?=.{10,}$)/i.exec(text);
  if (final) {
    labels.push(final[0].replace(/\s*[-–:]\s*$/, ''));
    text = text.slice(final[0].length);
  }
  if (!/^draft\s+general\s+budget\b/i.test(text) && !AGENDA.test(text)) {
    const take = function (patterns) {
      const match = patterns.map(function (pattern) { return pattern.exec(text); }).find(Boolean);
      if (!match) return false;
      text = match[1];
      labels.unshift(match[2]);
      return true;
    };
    const numbered = take([CODED, NUMBERED, BY_NAME]);
    // The number of the document can stand behind the Commission's own:
    // "… outbreak (COM(2020)0171 - C9-0096/2020 - 2020/2056(BUD))".
    if (!take([PROPOSAL]) && !numbered) take([PUT_TO_THE_VOTE]);
  }
  return { title: text.trim(), label: labels.join(' - ') };
}

export function headline(title, options) {
  let text = plainCharacters(title);
  if (!text) return '';

  for (const [opening, instead] of OPENINGS) {
    const rest = text.replace(opening, '');
    // "MOTION FOR A RESOLUTION on Egypt" is about Egypt.
    if (rest === text || rest.length < (/^(?:JOINT\s+)?MOTION\b/.test(text) ? 4 : 12)) continue;
    text = instead ? instead + rest : capital(rest.replace(/^on\s+/i, ''));
    if (/^report\s/i.test(title)) text = text.replace(/[’”'"]$/, '');
    break;
  }

  text = budgetLine(agenda(discharge(text)));
  text = text.replace(BY_BOTH, '$1')
    .replace(/\b(Regulation|Directive|Decision)\s+of\s+the\s+European\s+Parliament\s+and\s+of\s+the\s+Council\b/g, '$1')
    // A treaty names its two sides twice over.
    .replace(/\s*,?\s+of\s+the\s+(?:one|other)\s+part\b\s*,?/gi, '');

  text = withoutTail(text, REPEALING);
  // "… for SMEs – amending directive" and "… for SMEs – amending certain
  // regulations" are two laws of one package, voted on one day.
  const oneOfTwo = options && options.keepLaw && /\s[–—-]\s+amending\b/i.test(text);
  if (!oneOfTwo && !ABOUT_A_LAW.test(text)) text = withoutTail(text, AMENDING);
  if (!options || !options.keepLaw) text = asRegards(text);
  text = longList(authorisation(displacedWorkers(text)));
  return text.replace(/[\s,;:–—-]+$/, '').replace(/([a-z)])\.$/, '$1').trim();
}
