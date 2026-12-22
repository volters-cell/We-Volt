#!/usr/bin/env node
/*
 * Give every member a face, a party, and the groups and parties they had before.
 *
 *   node scripts/fetch-profiles.mjs            # the sitting members, and anyone missing something
 *   node scripts/fetch-profiles.mjs --all      # re-read everyone
 *   node scripts/fetch-profiles.mjs --limit 50 # a slice, for a first run
 *
 * The directory this project builds from the vote records carries a name, a
 * country and a political group. Three things a reader expects are missing
 * from it, and all are in the Parliament's own record of a person:
 *
 *   the portrait   person.img — the address of the official photograph, which
 *                  the Parliament publishes for every member
 *   the party      the membership classified NATIONAL_POLITICAL_GROUP whose
 *                  period has not ended. Its organisation resolves to the
 *                  party's own name (prefLabel) and the abbreviation it is
 *                  known by at home (label): "Centerpartiet", "C".
 *
 *   the past       every group and every party they sat with since July 2019,
 *                  each with the day it began (placesOf in lib/portal.mjs), for
 *                  the members who had more than one. A vote is shown with what
 *                  its members were on that day, not with what they are now.
 *
 * A member's political group is the European one — Renew, EPP, The Left. The
 * party is the national one they were elected for, and the two are not the
 * same story: a reader following an Italian MEP wants to know they stood for
 * Fratelli d'Italia, not only that they sit with the ECR.
 *
 * Organisations are read once and remembered: seven hundred members share
 * about two hundred parties, so the second member of a party costs nothing.
 

*/

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { get, lastSegment, countryCode, groupsOf, partiesOf, setPast } from './lib/portal.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FILE = 'data/reference/meps.json';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const value = (flag) => {
  const at = args.indexOf(flag);
  return at === -1 ? null : args[at + 1];
};

const NATIONAL = 'def/ep-entities/NATIONAL_POLITICAL_GROUP';

const directory = JSON.parse(await readFile(path.join(ROOT, FILE), 'utf8'));
const members = directory.members || {};
const ids = Object.keys(members);

if (!ids.length) {
  console.error(`${FILE} is empty — import some votes first.`);
  process.exit(1);
}

/* Who needs asking. A sitting member, every time: they can change party, or
   group, and only their own record says since when. One who has left cannot,
   so they are read once, and again only while something is missing. --all asks
   for everyone, as does the first run after the histories were added. */
const everyone = has('--all') || !ids.some((id) => members[id].groups);
const wanted = ids.filter((id) => {
  const member = members[id];
  return everyone || !member.former || !member.photo || member.party === null || member.party === undefined;
});

const limit = Number(value('--limit') || 0);
const queue = limit > 0 ? wanted.slice(0, limit) : wanted;

console.log(`${queue.length} of ${ids.length} members to read.`);

/* One organisation, read once. */
const parties = new Map();

async function party(organisation) {
  const id = lastSegment(organisation);
  if (!id) return null;
  if (parties.has(id)) return parties.get(id);

  let resolved = null;
  try {
    const body = await get(`/corporate-bodies/${id}`, {});
    const org = (body && body.data && body.data[0]) || null;
    if (org) {
      // prefLabel is the party's name, in every official language and the same
      // in all of them for a name that is a name. label is what it is called
      // on a ballot paper at home.
      const name = pick(org.prefLabel) || pick(org.altLabel) || org.label || null;
      const short = org.label && org.label !== name ? org.label : null;
      resolved = name
        ? {
            name: name,
            short: short,
            country: countryCode(lastSegment([].concat(org.represents || [])[0])) || null,
            org: id
          }
        : null;
    }
  } catch (error) {
    console.warn(`  org ${id}: ${error.message}`);
  }

  parties.set(id, resolved);
  return resolved;
}

/* A label in the portal is an object of languages. English where there is one,
   otherwise whichever the party itself uses — a national party's name is a
   name, and it is the same string in every language column. */
function pick(label) {
  if (!label) return null;
  if (typeof label === 'string') return label;
  const languages = Object.keys(label);
  if (!languages.length) return null;
  return label.en || label[languages[0]] || null;
}

/* The party a member sits for now: the national membership whose period has
   not ended. A member who has changed party mid-term has two; the open one is
   the current one. */
function currentParty(person) {
  const memberships = [].concat((person && person.hasMembership) || []);
  const national = memberships.filter((membership) =>
    membership.membershipClassification === NATIONAL && membership.organization);

  const open = national.filter((membership) =>
    !(membership.memberDuring && membership.memberDuring.endDate));
  const pool = open.length ? open : national;
  if (!pool.length) return null;

  // Latest start wins, so a member who switched shows the party they are in.
  pool.sort((a, b) => String((b.memberDuring || {}).startDate || '')
    .localeCompare(String((a.memberDuring || {}).startDate || '')));
  return pool[0].organization;
}

let photos = 0;
let named = 0;
let blank = 0;
let at = 0;

for (const id of queue) {
  at += 1;
  if (at % 50 === 0) console.log(`  ${at}/${queue.length}…`);

  let person = null;
  try {
    const body = await get(`/meps/${id}`, {});
    person = (body && body.data && body.data[0]) || null;
  } catch (error) {
    console.warn(`  ${id}: ${error.message}`);
    continue;
  }
  if (!person) continue;

  const member = members[id];

  if (typeof person.img === 'string' && person.img) {
    member.photo = person.img;
    photos += 1;
  }

  const organisation = currentParty(person);
  // "-" is the record's way of naming no party.
  const listed = organisation ? await party(organisation) : null;
  const found = listed && listed.name !== '-' ? listed : null;
  if (listed && !found) {
    member.party = null;
    delete member.partyShort;
  }
  if (found) {
    member.party = found.name;
    if (found.short) member.partyShort = found.short;
    named += 1;
  } else {
    // Recorded as asked-and-not-there, so the next run does not ask again.
    if (member.party === undefined) member.party = null;
    blank += 1;
  }

  if (person.homepage) member.homepage = person.homepage;

  // Left as they were where a name in them could not be read.
  setPast(member, 'groups', await groupsOf(person));
  setPast(member, 'parties', await partiesOf(person, async (organisation) => {
    const found = await party(organisation);
    return found && found.name;
  }));
}

directory.fetched = new Date().toISOString().slice(0, 10);
directory.note = 'Every member who has held a seat in this Parliament: name, ' +
  'country, political group, the national party they were elected for, and the ' +
  'address of the portrait the Parliament publishes. Where someone has sat ' +
  'with more than one group or party since July 2019, "groups" and "parties" ' +
  'say which from which day. Vote records reference ' +
  'members by id rather than repeating this, which keeps a whole term of votes ' +
  'at tens of megabytes. Members marked former have left the House; the portal ' +
  'no longer states their group.';

await writeFile(path.join(ROOT, FILE), JSON.stringify(directory, null, 2) + '\n', 'utf8');

const withPhoto = ids.filter((id) => members[id].photo).length;
const withParty = ids.filter((id) => members[id].party).length;

console.log(`${FILE}: ${photos} portraits and ${named} parties read this run ` +
  `(${blank} with no national party in the record).`);
console.log(`  ${withPhoto} of ${ids.length} members now have a portrait, ` +
  `${withParty} a party, from ${parties.size} organisations.`);
console.log(`  ${ids.filter((id) => members[id].groups).length} have sat with more than one group since ` +
  `July 2019, ${ids.filter((id) => members[id].parties).length} with more than one party.`);

/* The last group of a history is the one the list of sitting members gives.
   Where the two disagree the list is right about today, and the difference is
   worth a look. */
for (const id of ids) {
  const past = members[id].groups;
  const last = past && past[past.length - 1][1];
  if (last && last !== members[id].group) {
    console.log(`  ${id} ${members[id].name}: ${last} by their own record, ${members[id].group} in the list`);
  }
}
