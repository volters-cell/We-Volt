#!/usr/bin/env node
/*
 * What the Parliament calls every vote on file today, in English.
 *
 *   node scripts/probe-titles.mjs --from 2024-01-01 --until 2024-12-31
 *
 * On the day of a vote the portal publishes its short name and its label in
 * French. The English follows within the week — "Revised heat and fuel
 * benchmark values for 2026-2030", where the document's formal name is 131
 * characters of regulation numbers — and by then the importer had been past.
 *
 * So this walks the sittings and prints, for every vote on file, one line of
 * JSON behind "@@": the vote item's English name, the roll-call's English
 * label, whether the portal says the text carried, and, where neither name is
 * English, the title of each document the vote cites.
 *
 * Reads and prints. Writes nothing.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { getAll, englishOnly, lastSegment, isRollCall, documentTitle, documentPath, tallyOf } from './lib/portal.mjs';
import { looksEnglish, looksVerbStripped } from './lib/titles.mjs';
import { codesOf } from './lib/naming.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = 'data/decisions';
function arg(name, instead) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? instead : process.argv[at + 1];
}
const FROM = arg('from', '2019-07-01');
const UNTIL = arg('until', '2099-12-31');

const ids = (value) => [].concat(value || [])
  .map((entry) => (typeof entry === 'string' ? entry : (entry && entry.id) || '')).filter(Boolean);
const said = (value) => (value && typeof value === 'object' ? englishOnly(value) : '') || undefined;
const documentOf = (uri) => {
  const match = /doc\/([AB])-(\d{1,2})-(\d{4})-(\d{4})/.exec(String(uri || ''));
  return match ? `${match[1]}${match[2]}-${match[4]}/${match[3]}` : null;
};

const days = new Map();
for (const name of await readdir(path.join(ROOT, DIR))) {
  if (!/^ep-.*\.json$/.test(name)) continue;
  const record = JSON.parse(await readFile(path.join(ROOT, DIR, name), 'utf8'));
  if (record.date < FROM || record.date > UNTIL) continue;
  if (!days.has(record.date)) days.set(record.date, []);
  days.get(record.date).push(record);
}

for (const date of [...days.keys()].sort()) {
  let decisions = [];
  let items = [];
  try {
    decisions = (await getAll(`/meetings/MTG-PL-${date}/decisions`, {}, 500)).filter(isRollCall);
  } catch (error) { console.log(`## ${date} decisions: ${error.message}`); }
  try {
    items = await getAll(`/meetings/MTG-PL-${date}/vote-results`, {}, 500);
  } catch (error) { console.log(`## ${date} items: ${error.message}`); }
  const byId = new Map(items.map((item) => [String(item.activity_id || lastSegment(item.id)), item]));
  const byDocument = new Map();
  items.forEach((item) => ids(item.based_on_a_realization_of).forEach((uri) => {
    const code = documentOf(uri);
    if (code && !byDocument.has(code)) byDocument.set(code, item);
  }));
  const byVote = new Map(decisions.map((decision) => [String(decision.notation_votingId || lastSegment(decision.activity_id)), decision]));

  for (const record of days.get(date)) {
    const decision = byVote.get(String(record.sourceId));
    const codes = codesOf(record);
    const linked = decision && ids(decision.inverse_consists_of).map((id) => byId.get(lastSegment(id))).find(Boolean);
    const item = linked || codes.map((code) => byDocument.get(code)).find(Boolean);
    const line = { i: Number(record.sourceId), n: item && said(item.activity_label), l: decision && said(decision.activity_label) };
    if (!decision) line.x = 'no decision';
    if (item && !linked) line.by = 'document';
    if (decision) {
      const totals = tallyOf(decision);
      line.v = [totals.for, totals.against, totals.abstain];
      if (decision.had_decision_outcome) line.o = lastSegment(decision.had_decision_outcome);
    }
    if (item) {
      const rule = said(item.structuredLabel);
      if (rule) line.s = rule.replace(/\s+/g, ' ').slice(0, 200);
      const procedure = ids(item.inverse_consists_of).filter((id) => /proc\//.test(id)).map(lastSegment);
      if (procedure.length) line.p = procedure[0];
    }
    const english = [line.n, record.officialTitle, record.title].some((title) => title && looksEnglish(title) && !looksVerbStripped(title));
    if (!english) {
      line.d = {};
      for (const code of codes.filter(documentPath).filter((code) => !/^C/.test(code))) {
        const own = await documentTitle(code);
        const joint = own || !/^RC-/.test(code) ? null : await documentTitle(code.replace(/^RC-/, ''));
        if (own || joint) line.d[own ? code : code.replace(/^RC-/, '')] = own || joint;
      }
    }
    console.log('@@' + JSON.stringify(line));
  }
}
