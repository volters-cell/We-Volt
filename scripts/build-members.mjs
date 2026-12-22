#!/usr/bin/env node
/*
 * Turn the votes inside out: one file per member, listing how they voted on
 * every roll-call the site holds.
 *
 *   node scripts/build-members.mjs
 *
 * The vote records answer "who voted how on this". A reader following a
 * particular MEP asks the opposite — "how did this person vote on everything" —
 * and answering that from the vote files would mean downloading all of them.
 * So it is precomputed here: data/meps/<id>.json for each member, plus
 * data/meps/index.json for the search.
 *
 * Each entry is [vote id, position] against the member directory, which keeps a
 * member's whole term at a few kilobytes and the whole Parliament at a few
 * megabytes of static files. A third number is the position the member said
 * afterwards they had meant, in the few votes they corrected.
 *
 * "apart" lists the votes they cast differently from most of their group, as
 * [vote id, how most of the group voted] (lib/group-lines.mjs). A vote they
 * corrected afterwards is not in it: what they pressed was a mistake, and what
 * they meant is not how they voted.
 

*/

import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { groupOn, linesOf } from './lib/group-lines.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = 'data/meps';
const POSITIONS = ['for', 'against', 'abstain', 'absent'];

const read = async (relative) => JSON.parse(await readFile(path.join(ROOT, relative), 'utf8'));

const directory = (await read('data/reference/meps.json')).members || {};
if (!Object.keys(directory).length) {
  console.error('data/reference/meps.json is empty — import some votes first.');
  process.exit(1);
}

const files = (await readdir(path.join(ROOT, 'data/decisions')))
  .filter((name) => name.endsWith('.json') && name !== 'index.json');

const byMember = new Map();
const apart = new Map();
const dayOf = new Map();
let counted = 0;

for (const name of files) {
  const decision = await read(`data/decisions/${name}`);
  if (!Array.isArray(decision.ballots)) continue;
  const voteId = decision.sourceId || decision.id;
  dayOf.set(voteId, decision.date);
  const meant = new Map(decision.corrections || []);
  const lines = linesOf(decision, directory);

  for (const [memberId, position] of decision.ballots) {
    if (!byMember.has(memberId)) byMember.set(memberId, []);
    const entry = [voteId, position];
    if (meant.has(memberId)) entry.push(meant.get(memberId));
    byMember.get(memberId).push(entry);
    counted += 1;

    const line = lines.get(groupOn(directory[memberId], decision.date));
    if (position < 3 && line !== undefined && line !== position && !meant.has(memberId)) {
      if (!apart.has(memberId)) apart.set(memberId, []);
      apart.get(memberId).push([voteId, line]);
    }
  }
}

/* The Parliament gives a party's short name for some of its members and not for
   others of the same party: "CDU" for one who left, nothing for one who sits.
   What it says of one is true of all of them. */
const shortNames = new Map();
const partyOf = (member) => `${member.country} ${member.party}`;
for (const member of Object.values(directory)) {
  if (member.party && member.partyShort) shortNames.set(partyOf(member), member.partyShort);
}

await rm(path.join(ROOT, OUT), { recursive: true, force: true });
await mkdir(path.join(ROOT, OUT), { recursive: true });

const index = [];

for (const [memberId, votes] of byMember) {
  const member = directory[memberId];
  if (!member) continue;
  const short = member.partyShort || (member.party && shortNames.get(partyOf(member))) || null;

  votes.sort((a, b) => b[0] - a[0]); // newest first, which is how they are read

  const totals = { for: 0, against: 0, abstain: 0, absent: 0 };
  votes.forEach(([, position]) => { totals[POSITIONS[position]] += 1; });

  await writeFile(path.join(ROOT, OUT, `${memberId}.json`), JSON.stringify({
    id: memberId,
    name: member.name,
    country: member.country,
    group: member.group,
    party: member.party || null,
    partyShort: short,
    photo: member.photo || null,
    homepage: member.homepage || null,
    // Where they sat before, for the few who changed, and whether they still
    // sit; and the days of the first and the last vote they were on the roll for.
    ...(member.groups ? { groups: member.groups } : {}),
    ...(member.parties ? { parties: member.parties } : {}),
    ...(member.former ? { former: true } : {}),
    since: dayOf.get(votes[votes.length - 1][0]),
    until: dayOf.get(votes[0][0]),
    totals: totals,
    votes: votes,
    apart: (apart.get(memberId) || []).sort((a, b) => b[0] - a[0])
  }) + '\n', 'utf8');

  index.push({
    id: memberId,
    name: member.name,
    country: member.country,
    group: member.group,
    // The party and the portrait travel with the index: a face in a list of
    // seven hundred should not need seven hundred more requests to draw. The
    // party's short name is for the search: "CDU" is what people type.
    party: member.party || null,
    ...(short && short !== member.party ? { short } : {}),
    photo: member.photo || null,
    // The votes they cast. The ones they are only known to have missed are in
    // their list, and are not votes of theirs.
    votes: votes.length - totals.absent,
    // The first and the last vote they were on the roll for. Votes are
    // numbered in the order they were taken, so two members sat in the
    // Parliament together if these overlap: what lets the comparison suggest
    // people who have votes in common and not people who left before the
    // other arrived.
    first: votes[votes.length - 1][0],
    last: votes[0][0]
  });
}

index.sort((a, b) => a.name.localeCompare(b.name));

await writeFile(path.join(ROOT, OUT, 'index.json'), JSON.stringify({
  metadata: {
    updated: new Date().toISOString().slice(0, 10),
    note: 'One file per member alongside this one, listing every vote they cast.'
  },
  members: index
}) + '\n', 'utf8');

console.log(`${OUT} — ${index.length} members, ${counted.toLocaleString('en-GB')} ballots indexed`);
