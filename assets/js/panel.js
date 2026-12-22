/* The country panel — the thing the whole map exists to open: how did this
   country vote, member by member and group by group. 

*/
(function (global) {
  'use strict';

  const VOTE_LABEL = {
    for: 'In favour',
    against: 'Against',
    abstain: 'Abstained',
    absent: 'Did not vote',
    'not-applicable': 'No vote taken',
    unknown: 'Not recorded'
  };

  let totalPopulation = 0;

  function setStates(states) {
    totalPopulation = states.reduce(function (sum, state) { return sum + state.population; }, 0);
  }

  /* A vote count in the colour of the vote it counts. */
  function num(value, kind) {
    return '<span class="n-' + kind + '">' + escapeHTML(value) + '</span>';
  }

  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function bar(totals, seats) {
    const cast = totals.for + totals.against + totals.abstain + totals.absent;
    const total = cast || seats || 1;
    return '<div class="vote-bar" role="img" aria-label="' +
      totals.for + ' in favour, ' + totals.against + ' against, ' +
      totals.abstain + ' abstained, ' + totals.absent + ' did not vote">' +
      Data.VOTE_KEYS.map(function (key) {
        const share = (totals[key] / total) * 100;
        if (share <= 0) return '';
        return '<span class="seg seg-' + key + '" style="width:' + share.toFixed(2) + '%"></span>';
      }).join('') + '</div>';
  }

  function groupRows(country) {
    const groups = (country.mepGroups || []).filter(function (group) {
      return (group.for || 0) + (group.against || 0) + (group.abstain || 0) > 0;
    });
    if (!groups.length) return '';
    // Votes cast, not seats held: no record says how large a national
    // delegation's group was on the day, so nothing is claimed about it. The
    // members who did not vote are stated once, above, for the whole
    // delegation, where the seat count makes it a stable figure.
    return '<div class="table-scroll"><table class="group-table">' +
      '<caption>By political group</caption>' +
      '<thead><tr><th scope="col">Group</th><th scope="col">Votes cast</th>' +
      '<th scope="col">For</th><th scope="col">Against</th>' +
      '<th scope="col">Abstain</th></tr></thead><tbody>' +
      groups.map(function (group) {
        const cast = (group.for || 0) + (group.against || 0) + (group.abstain || 0);
        // The group's name is a door: it opens the list of members, filtered
        // to that group, the same list the breakdown above opens.
        return '<tr><th scope="row" class="group-cell">' +
          '<button type="button" class="group-open" data-group="' +
            escapeHTML(group.group) + '" title="See the members of this group">' +
            (global.Groups ? global.Groups.swatch(group.group) : '') +
            '<span>' + escapeHTML(group.group) + '</span>' +
            '<span class="group-go" aria-hidden="true">›</span>' +
          '</button></th>' +
          '<td>' + cast + '</td>' +
          '<td class="cell-for">' + (group.for || 0) + '</td>' +
          '<td class="cell-against">' + (group.against || 0) + '</td>' +
          '<td class="cell-abstain">' + (group.abstain || 0) + '</td></tr>';
      }).join('') +
      '</tbody></table></div>';
  }

  function positionSection(decision, country, state) {
    if (decision.body === 'commission') {
      return '<section class="card"><h3>Position</h3>' +
        '<p class="no-vote">No member state vote. ' + escapeHTML(state.name) +
        ' had no ballot to cast here — the Commission acted on powers the member states delegated to it. ' +
        'The record below is what the decision did to this country all the same.</p></section>';
    }

    const totals = Data.mepTotals(country);
    const derived = Data.countryPosition(decision, state.code);

    let html = '<section class="card"><h3>How ' + escapeHTML(withArticle(state.name)) + ' voted</h3>';

    if (decision.body === 'council') {
      html += '<p class="position position-' + escapeHTML(derived.position) + '">' +
        escapeHTML(VOTE_LABEL[derived.position] || derived.position) + '</p>' +
        '<p class="position-detail">One seat, one vote in the Council — cast by the ' +
        escapeHTML(country.representative || 'responsible minister') + '. ' +
        'Weight in the qualified majority: <strong>' + state.population.toFixed(1) +
        ' million</strong> people, <strong>' +
        ((state.population / (totalPopulation || 1)) * 100).toFixed(1) +
        '%</strong> of the Union.</p>';
    }

    if (totals) {
      // The delegation's size is the seats it holds, always — never the number
      // of ballots this particular record happens to carry. Records read from
      // the Parliament's portal name only the members who voted, so counting
      // ballots would change the denominator from one vote to the next.
      const cast = totals.for + totals.against + totals.abstain;
      const silent = Math.max(0, state.seats - cast);
      totals.total = state.seats;
      const share = cast ? Math.round((totals.for / cast) * 100) : null;
      html += '<p class="position position-' + escapeHTML(derived.position) + '">' +
        escapeHTML(VOTE_LABEL[derived.position]) + '</p>' +
        '<p class="position-detail">' +
        num(totals.for, 'for') + ' of ' + state.seats + ' MEPs in favour, ' +
        num(totals.against, 'against') + ' against, ' +
        num(totals.abstain, 'abstain') + ' abstained, ' +
        num(silent, 'absent') + ' did not vote' +
        (share === null ? '.' : ' — ' + num(share + '%', totals.for > totals.against ? 'for' : 'against') +
          ' of votes cast were in favour.') +
        '</p>' + bar(totals, state.seats) + groupRows(country) +
        '<p class="panel-actions"><button type="button" class="show-in-roll" data-country="' +
        escapeHTML(state.code) + '">Show ' + escapeHTML(ofCountry(state.name)) + ' members in the vote' +
        '</button></p>';
    }

    return html + '</section>';
  }

  function impactSection(decision, country) {
    const impact = country.impact;
    // No figure, no card. An empty box promising a number is worse than the
    // honest absence of one.
    if (!impact || typeof impact.value !== 'number') return '';
    const direction = impact.value < 0 ? 'cost' : (impact.value > 0 ? 'gain' : 'neutral');
    return '<section class="card"><h3>' + escapeHTML(decision.impactLabel || 'What it costs') + '</h3>' +
      '<p class="impact-value impact-' + direction + '">' +
      escapeHTML(Data.formatImpact(impact.value, decision.impactUnit)) + '</p>' +
      '<p class="impact-note">' + escapeHTML(impact.note || '') +
      (impact.sample ? ' <span class="chip chip-sample">sample figure</span>' : '') + '</p>' +
      (impact.source && impact.source.url
        ? '<p class="impact-source"><a href="' + escapeHTML(impact.source.url) + '">' +
          escapeHTML(impact.source.label || 'Source') + '</a></p>'
        : '') +
      '</section>';
  }

  const BLOCS = [
    ['euro', 'Euro', 'Outside the euro'],
    ['schengen', 'Schengen', 'Outside Schengen'],
    ['nato', 'NATO', 'Not in NATO']
  ];

  /* Which clubs a member state belongs to. Half of what makes a country's vote
     legible is which rooms it is already in: a euro member votes on economic
     governance it is bound by, a non-NATO member sits out defence files. */
  function blocs(state) {
    const memberships = state.memberships || {};
    const chips = ['<span class="bloc bloc-in bloc-eu">EU since ' + state.joined + '</span>'];

    BLOCS.forEach(function (entry) {
      const membership = memberships[entry[0]] || { member: false };
      const inside = membership.member;
      const label = inside ? entry[1] + ' since ' + membership.since : entry[2];
      const title = membership.note || (inside
        ? entry[1] + ', since ' + membership.since
        : entry[2]);
      chips.push('<button type="button" class="bloc ' + (inside ? 'bloc-in' : 'bloc-out') +
        ' bloc-' + entry[0] + '" data-bloc="' + entry[0] + '" aria-pressed="false" title="' +
        escapeHTML(title) + '">' + escapeHTML(label) + '</button>');
    });

    // Two notes side by side need to say which club each one is about.
    const notes = BLOCS
      .filter(function (entry) { return (memberships[entry[0]] || {}).note; })
      .map(function (entry) {
        return '<span class="bloc-note"><strong>' + escapeHTML(entry[1]) + ':</strong> ' +
          escapeHTML(memberships[entry[0]].note) + '</span>';
      });

    return '<div class="blocs">' + chips.join('') + '</div>' +
      (notes.length ? '<p class="bloc-notes">' + notes.join('') + '</p>' : '');
  }

  /* The line under a country's name: plain facts. */
  function facts(state) {
    return '<p class="panel-facts">' + state.seats + ' seats · ' +
        state.population.toFixed(1) + ' million people · capital ' +
        escapeHTML(state.capital) +
      '</p>';
  }

  /* The way to the people. Whatever brought the reader to a country — the map
     on the start page, a vote, a member's record, a comparison — its members
     are offered in the same place and the same words: a button under the
     chips, and the list it unfolds right beneath it, filled in by the page,
     which is the part that holds the member directory. */
  const PEOPLE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
    ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/>' +
    '<path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18.5 14a6.5 6.5 0 0 1 3 6"/></svg>';

  function membersOffer(code, label) {
    return '<p class="meps-cta">' +
        '<button type="button" class="seat-toggle" data-seats="' + escapeHTML(code) + '"' +
          ' aria-expanded="false" aria-controls="country-meps">' + PEOPLE +
          '<span>' + escapeHTML(label) + '</span>' +
          '<span class="seat-caret" aria-hidden="true">\u25be</span>' +
        '</button>' +
      '</p>' +
      '<div class="country-meps" id="country-meps" hidden></div>';
  }

  function seatsLabel(state) {
    return 'See the ' + state.seats + ' MEPs';
  }

  function renderProfile(node, state, permalink) {
    node.innerHTML =
      '<header class="panel-head">' +
        '<button type="button" class="panel-close" aria-label="Close ' +
          escapeHTML(state.name) + '">Close</button>' +
        '<p class="panel-eyebrow">Member state</p>' +
        '<h2 id="panel-title">' + escapeHTML(state.name) + '</h2>' +
        facts(state) +
        blocs(state) +
        membersOffer(state.code, seatsLabel(state)) +
      '</header>' +
      '<section class="card">' +
        '<p class="neutral-note">Pick a vote from the list to see how ' +
        escapeHTML(withArticle(state.name)) + ' voted, member by member.</p>' +
        '<p class="panel-actions"><a class="permalink" href="' + escapeHTML(permalink) +
        '" data-copy="' + escapeHTML(permalink) + '">Copy link to this country</a></p>' +
      '</section>';
    node.hidden = false;
  }

  /* A country the map draws in grey. It has no vote in these records, so what
     is worth saying is who they are and where they stand with the Union. */
  function renderOutside(node, code, country) {
    const eu = country.eu || {};
    const chips = [];

    if (eu.status === 'candidate') {
      chips.push('<span class="bloc bloc-in bloc-candidate">EU candidate since ' + eu.since + '</span>');
    } else if (eu.status === 'applicant') {
      // Applied, but not granted candidate status — the distinction the
      // Commission draws, and the one Kosovo sits on.
      chips.push('<span class="bloc bloc-in bloc-candidate">Applied to join in ' + eu.since + '</span>');
    } else if (eu.status === 'former') {
      chips.push('<span class="bloc bloc-out">Left the EU in ' + eu.since + '</span>');
    } else {
      chips.push('<span class="bloc bloc-out">Not in the EU</span>');
    }
    if (country.eea) chips.push('<span class="bloc bloc-in">European Economic Area</span>');
    chips.push(country.schengen
      ? '<span class="bloc bloc-in">Schengen</span>'
      : '<span class="bloc bloc-out">Outside Schengen</span>');
    chips.push(country.nato
      ? '<span class="bloc bloc-in bloc-nato">NATO since ' + country.nato + '</span>'
      : '<span class="bloc bloc-out">Not in NATO</span>');
    if (country.euro) {
      chips.push('<span class="bloc bloc-in bloc-euro">Uses the euro ' +
        escapeHTML(country.euro === true ? '' : country.euro) + '</span>');
    }

    const people = country.population >= 1
      ? country.population.toFixed(1) + ' million people'
      : Math.round(country.population * 1000) + ' thousand people';

    node.innerHTML =
      '<header class="panel-head">' +
        '<button type="button" class="panel-close" aria-label="Close ' +
          escapeHTML(country.name) + '">Close</button>' +
        '<p class="panel-eyebrow">Outside the Union</p>' +
        '<h2 id="panel-title">' + escapeHTML(country.name) + '</h2>' +
        '<p class="panel-facts">' + escapeHTML(people) + ' · capital ' +
          escapeHTML(country.capital) + '</p>' +
        '<div class="blocs">' + chips.join('') + '</div>' +
        (eu.note || country.populationNote || country.natoNote
          ? '<p class="bloc-notes">' +
            (eu.note ? '<span class="bloc-note">' + escapeHTML(eu.note) + '</span>' : '') +
            // A territory can be covered by an alliance without being a member
            // of it; the chip alone would say the wrong thing about Greenland.
            (country.natoNote
              ? '<span class="bloc-note">NATO: ' + escapeHTML(country.natoNote) + '</span>'
              : '') +
            (country.populationNote
              ? '<span class="bloc-note">Population: ' + escapeHTML(country.populationNote) + '</span>'
              : '') + '</p>'
          : '') +
        (sentMembers(country)
          ? membersOffer(code, 'See the MEPs it sent until ' + (country.eu || {}).since)
          : '') +
      '</header>' +
      '<section class="card"><p class="neutral-note">' + representation(country) + '</p>' +
        '<p class="welcome-note">The Union\u2019s border is not a wall. The people of ' +
        escapeHTML(withArticle(country.name)) + ' are always welcome here \u2014 to follow ' +
        'what Europe decides, and to be part of the conversation.</p></section>';
    node.hidden = false;
  }

  /* "The people of the United Kingdom", not "of United Kingdom". */
  const NEEDS_THE = { 'United Kingdom': true, 'Faroe Islands': true, 'Netherlands': true };

  function withArticle(name) {
    return NEEDS_THE[name] ? 'the ' + name : name;
  }

  // "Italy’s", "the Netherlands’".
  function ofCountry(name) {
    return withArticle(name) + (/s$/.test(name) ? '’' : '’s');
  }

  /* Whether this country's members voted in these records.

     It used to say that no country outside the Union ever had, which stopped
     being true the day the ninth term's first sitting days were imported:
     the United Kingdom sent 73 members until 31 January 2020, and their votes
     from July 2019 until then are here. A country that left before the records
     begin — Greenland, in 1985 — genuinely has none. */
  const RECORDS_BEGIN = 2019;

  /* A country that left after the records begin had members voting in them. */
  function sentMembers(country) {
    const eu = country.eu || {};
    return eu.status === 'former' && eu.since >= RECORDS_BEGIN;
  }

  function representation(country) {
    const eu = country.eu || {};
    // At the start of a sentence: "The United Kingdom no longer sends…".
    const bare = withArticle(country.name);
    const name = escapeHTML(bare.charAt(0).toUpperCase() + bare.slice(1));
    if (sentMembers(country)) {
      return name + ' no longer sends members to the European Parliament. Its members\u2019 ' +
        'votes from July 2019 until it left are in these records.';
    }
    return name + ' sends no members to the European Parliament, so it casts no votes ' +
      'in these records.';
  }

  function render(node, decision, state, permalink) {
    const country = decision.countries[state.code] || {};
    node.innerHTML =
      '<header class="panel-head">' +
        '<button type="button" class="panel-close" aria-label="Close ' +
          escapeHTML(state.name) + '">Close</button>' +
        '<p class="panel-eyebrow">' + escapeHTML(decision.bodyLabel) + ' · ' +
          escapeHTML(Data.formatDate(decision.date)) + '</p>' +
        '<h2 id="panel-title">' + escapeHTML(state.name) + '</h2>' +
        facts(state) +
        blocs(state) +
        membersOffer(state.code, seatsLabel(state)) +
        '<p class="panel-actions"><a class="permalink" href="' + escapeHTML(permalink) +
          '" data-copy="' + escapeHTML(permalink) +
          '">Copy link to this country’s record</a></p>' +
      '</header>' +
      positionSection(decision, country, state) +
      impactSection(decision, country) +
      (country.note ? '<p class="country-note">' + escapeHTML(country.note) + '</p>' : '');
    if (global.Groups) global.Groups.loadLogos(node);
    node.hidden = false;
  }

  global.Panel = { render: render, renderProfile: renderProfile, renderOutside: renderOutside,
    setStates: setStates, VOTE_LABEL: VOTE_LABEL, escapeHTML: escapeHTML,
    withArticle: withArticle, ofCountry: ofCountry };
})(window);
