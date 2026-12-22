/* How most of each political group voted, on one vote.
 *
 * "Most" is more than half of the group's members who cast a vote. A group
 * that split three ways has no answer, and nobody in it voted differently from
 * most of it. The non-attached members are no group. Each member counts for
 * the group they sat with on the day (docs/DATA-MODEL.md).
 *
 * Arithmetic on the Parliament's own list and no more than that: it says what
 * the others did, not what anybody ought to have done.
 */

/* Where somebody was on a given day, from [["2019-07-15", "ID"], ["2024-07-16", "PfE"]].
   The same as placeOn in assets/js/data.js. */
export function placeOn(places, day) {
  if (!Array.isArray(places) || !places.length) return null;
  return places.reduce(function (found, place) { return place[0] <= day ? place : found; })[1];
}

export function groupOn(member, day) {
  return (member && (placeOn(member.groups, day) || member.group)) || 'NI';
}

/* The position of most of each group, 0 for, 1 against, 2 abstention, by the
   group's name; a group without one is not in it. */
export function linesOf(decision, members) {
  const cast = new Map();
  (decision.ballots || []).forEach(function (ballot) {
    if (ballot[1] > 2) return;
    const group = groupOn(members[ballot[0]], decision.date);
    if (group === 'NI') return;
    if (!cast.has(group)) cast.set(group, [0, 0, 0]);
    cast.get(group)[ballot[1]] += 1;
  });
  const lines = new Map();
  cast.forEach(function (votes, group) {
    const all = votes[0] + votes[1] + votes[2];
    const most = votes.findIndex(function (n) { return n * 2 > all; });
    if (most !== -1) lines.set(group, most);
  });
  return lines;
}
