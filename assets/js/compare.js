/* Two members' votes, side by side.

   Each member's file lists every roll-call they were on the roll for, newest
   first, as [vote id, position], position being 0 in favour, 1 against,
   2 abstained, 3 did not vote. A vote that is missing from a file is one
   taken while that person was not a member. A third number, where there is
   one, is what they said afterwards they had meant. The counts are of the
   votes as they were cast; the list says who corrected theirs.

   Agreement is counted only where both of them cast a vote. A vote one of
   them missed says nothing about whether they agree, and a vote taken before
   one of them arrived even less, so those are set aside and said separately
   rather than counted against either. Where both voted, three things can
   happen: the same vote; opposite votes, one in favour and one against; or
   one of them abstained while the other took a side.

   No markup here, and nothing from the page: the figures can be checked on
   their own (tests/import.test.mjs). */
(function (root) {
  'use strict';

  const POSITIONS = ['for', 'against', 'abstain', 'absent'];
  const ABSENT = 3;

  function kindOf(a, b) {
    if (a === ABSENT || b === ABSENT) return 'absent';
    if (a === b) return 'same';
    if (a === 2 || b === 2) return 'partly';
    return 'opposite';
  }

  /* Every vote both were members for, in the first member's order (newest
     first), and the counts the comparison is drawn from. */
  function stats(aVotes, bVotes) {
    const theirs = new Map();
    (bVotes || []).forEach(function (entry) { theirs.set(String(entry[0]), entry); });

    const rows = [];
    const counts = { same: 0, partly: 0, opposite: 0, absent: 0 };
    let onlyOne = 0;
    (aVotes || []).forEach(function (entry) {
      const other = theirs.get(String(entry[0]));
      if (other === undefined) return;
      const b = other[1];
      const kind = kindOf(entry[1], b);
      counts[kind] += 1;
      if (kind === 'absent' && !(entry[1] === ABSENT && b === ABSENT)) onlyOne += 1;
      rows.push({ id: entry[0], a: entry[1], b: b, kind: kind, meantA: entry[2], meantB: other[2] });
    });

    const both = counts.same + counts.partly + counts.opposite;
    return {
      rows: rows,
      // Votes both sat for, whether or not they voted.
      common: rows.length,
      // Votes both cast a vote in: what agreement is out of.
      both: both,
      same: counts.same,
      partly: counts.partly,
      opposite: counts.opposite,
      differ: counts.partly + counts.opposite,
      // One voted, the other did not.
      onlyOne: onlyOne,
      agreement: both ? counts.same / both : null
    };
  }

  /* Agreement within each subject, for the votes both cast. A vote can carry
     more than one subject and counts in each. Biggest subjects first; the ones
     with fewer than `least` shared votes are left out, because two votes is
     an anecdote, not a pattern. */
  function bySubject(rows, subjectsOf, least) {
    const floor = least || 3;
    const table = new Map();
    rows.forEach(function (row) {
      if (row.kind === 'absent') return;
      (subjectsOf(row.id) || []).forEach(function (subject) {
        let cell = table.get(subject);
        if (!cell) { cell = { subject: subject, both: 0, same: 0 }; table.set(subject, cell); }
        cell.both += 1;
        if (row.kind === 'same') cell.same += 1;
      });
    });
    return Array.from(table.values())
      .filter(function (cell) { return cell.both >= floor; })
      .map(function (cell) {
        cell.agreement = cell.same / cell.both;
        return cell;
      })
      .sort(function (x, y) {
        return y.both - x.both || x.subject.localeCompare(y.subject, 'en');
      });
  }

  /* Whole percentages, without claiming a certainty the count cannot carry:
     99.6% of a thousand is not "100%" while there was a vote they split on. */
  function percent(share) {
    if (share === null || share === undefined) return '—';
    let value = Math.round(share * 100);
    if (value === 100 && share < 1) value = 99;
    if (value === 0 && share > 0) value = 1;
    return value + '%';
  }

  const api = { POSITIONS: POSITIONS, kindOf: kindOf, stats: stats, bySubject: bySubject, percent: percent };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Compare = api;
}(typeof self !== 'undefined' ? self : this));
