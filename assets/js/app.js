/* Wiring: load the data, keep one piece of state (decision, layer, country),
   and let the URL carry it so a journalist can link straight to a country. 

*/
(function () {
  'use strict';

  // layerChosen records whether the reader picked the layer or the page did:
  // an automatic default re-derives for each decision, a deliberate choice sticks.
  const state = {
    decision: null, layer: 'vote', layerChosen: false,
    country: null, filter: 'all', isolate: null, unfolded: false, member: null,
    // What is typed in the search box, and whether its answer (or a filter's)
    // is what the reader is looking at. Opening a vote from the answer puts it
    // away without forgetting it: Back brings it out again.
    query: '', asking: false,
    // Two members side by side: { a, b, show, subject } while a comparison is open.
    compare: null,
    // The filter panel's questions: when, where, about what, and by whom.
    from: '', until: '', topics: [], countries: [], committees: [],
    shown: 50,
    // The neighbour whose record is open, if any. It is not `country`: a
    // neighbour has no seats and never narrows the roll-call.
    outside: null
  };

  let calendar = { sessions: [] };
  let directory = null;
  let geoData = null;          // the outlines, kept for the story card
  let outside = null;          // the countries the map draws in grey
  let memberIndex = null;      // every MEP, for search
  let byId = null;             // memberIndex by id, built on first use
  let manyBodies = false;      // is there more than one institution to filter between?
  let memberCache = {};        // their voting records, fetched on demand
  let bySourceId = {};         // vote id in the source data -> record in the index

  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cache = {};
  let states = [];
  let seatsTerm = 10;      // the Parliament member-states.json's seats describe
  let statesByCode = {};
  /* The votes of each plenary, so a fold that was rendered empty can be filled
     when it opens without rebuilding the feed around it. */
  const cardsByKey = {};
  // How many search results are drawn at a time.
  const PAGE = 50;
  let index = null;
  let map = null;

  const dom = {};

  /* The panel has two headings — the prompt when nothing is open, and the
     country's name when something is. Only one of them exists at a time as far
     as a reader is concerned, so the section points at whichever is showing;
     naming a hidden heading is how a panel ends up announced as "Pick a
     country" while Germany is on screen. */
  function panelLabelled(id) {
    const panel = document.getElementById('country-panel');
    if (panel) panel.setAttribute('aria-labelledby', id);
  }

  /* Going back.

     A reader who has just opened a vote, or a country, expects the browser's
     Back button and a phone's back gesture to close it again rather than leave
     the site. So each thing you open pushes a history entry, which gets the
     address of what was opened once it is there (syncAddress). Popping it
     undoes exactly one step, innermost first. The close buttons go through the
     same door, so the two can never drift apart.

     Every entry has a key, and a step knows the key of the entry it was taken
     from (`under`). Coming back to that entry undoes the step. An entry no step
     here leads to — on the way forward, or from before a reload — is opened
     from its address instead.

     A step also knows what lies behind it (`label`, for the button that goes
     there) and what it opened: a vote, a member or a comparison fills the
     screen (`screen`), and a country (`country`) opens beside one. A country
     opened on top of a vote is a step of its own, and "All votes" has to pass
     both. */
  const backStack = [];
  const newKey = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };
  let here = newKey();   // the key of the history entry the reader is on

  function openStep(undo, step) {
    const entry = Object.assign({ undo: undo, label: '', screen: false, country: false, waiting: false, under: here }, step);
    const top = backStack[backStack.length - 1];
    if (top && top.waiting) {
      // Something else was pressed before the last thing had arrived. It takes
      // its place: one thing opens, and one Back closes it.
      asked += 1;
      entry.under = top.under;
      backStack[backStack.length - 1] = entry;
    } else {
      // What is being left keeps its own address.
      syncAddress();
      backStack.push(entry);
      const key = newKey();
      try {
        history.pushState({ euTracker: key }, '', location.href);
        here = key;
      } catch (error) {
        backStack.pop(); // a browser that will not take the entry keeps the button
      }
    }
    labelBack();
    return entry;
  }

  /* A vote, a member and a comparison are fetched before they are shown. The
     step is taken as the row is pressed, so Back can take it back while the
     answer is still on its way; and `asked` counts what the reader has asked
     for, so that what arrives after they went back, or opened something else,
     is not shown over it. Gives nothing where it is no longer wanted. */
  let asked = 0;

  async function bring(load, step) {
    const entry = step && openStep(step.undo, { screen: true, label: step.label, waiting: true });
    const turn = (asked += 1);
    // The thread at the top of the page runs where the wait is long enough to
    // be noticed.
    const slow = window.setTimeout(function () { document.body.classList.add('is-loading'); }, 250);
    let got = null;
    try {
      got = await load();
    } catch (error) {
      if (turn === asked) {
        notice('That could not be loaded. Check your connection and try again.');
        if (entry) history.back();
      }
      return null;
    } finally {
      window.clearTimeout(slow);
      document.body.classList.remove('is-loading');
    }
    if (turn !== asked) return null;
    if (entry) {
      entry.waiting = false;
      labelBack();
    }
    return got;
  }

  // One line at the foot of the screen, for a few seconds.
  let noticeTimer = 0;
  function notice(text) {
    let box = document.getElementById('notice');
    if (!box) {
      box = document.createElement('p');
      box.id = 'notice';
      box.className = 'notice';
      box.setAttribute('role', 'alert');
      document.body.appendChild(box);
    }
    box.textContent = text;
    box.classList.add('is-up');
    window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(function () { box.classList.remove('is-up'); }, 6000);
  }

  function closeStep(fallback) {
    if (backStack.length) {
      history.back();   // the popstate handler does the closing
      return;
    }
    if (fallback) fallback();
  }

  /* A country's own close button, Escape, and a second click on the map. The
     step on top is usually the one that opened it. Where a vote was opened
     since, with the country carried along, it is the vote's, and going back
     would close that instead. */
  function closeCountry() {
    const top = backStack[backStack.length - 1];
    if (top && top.country) history.back();
    else closeOutside();
  }

  // The step that opened what fills the screen now: -1 where a link did.
  function screenStep() {
    for (let i = backStack.length - 1; i >= 0; i -= 1) {
      if (backStack[i].screen && !backStack[i].waiting) return i;
    }
    return -1;
  }

  // Close the vote, the member or the comparison, and whatever is open on it.
  function closeScreen() {
    const at = screenStep();
    if (at === -1) backToVotes();
    else history.go(at - backStack.length);
  }

  /* Undo steps until this many are left. One, usually; more when a button
     passes several, or a reader holds the Back button down and picks from the
     list. */
  function popSteps(left) {
    while (backStack.length > left) backStack.pop().undo();
    labelBack();
  }

  /* The way back to what is on screen now: put together again as it is, with
     the reader on the row they pressed. Every vote, member and comparison
     opens with one of these behind it. */
  function wayBack(row) {
    const place = placeNow(row);
    const country = state.country;
    const asking = Boolean(state.asking && filtering());
    const settle = function (shown) {
      // Passed on the way further back: the last one settles.
      if (!shown) return;
      // The answer to a search made while this was open was on screen too.
      if (asking) {
        state.asking = true;
        renderFeed();
        renderMepResults();
      }
      returnTo(place);
    };
    if (state.compare) {
      const kept = compareKeep();
      return { label: 'The comparison', undo: function () {
        showCompare(kept.a, kept.b, { fromHistory: true, keep: kept }).then(settle);
      } };
    }
    if (state.member) {
      const kept = memberKeep();
      return { label: kept.name, undo: function () {
        showMember(kept.id, { fromHistory: true, keep: kept }).then(settle);
      } };
    }
    if (state.decision) {
      const id = state.decision.id;
      const kept = Object.assign({}, roll);
      return { label: 'The vote', undo: function () {
        loadDecision(id, country, { fromHistory: true, roll: kept }).then(settle);
      } };
    }
    return {
      label: place.members !== null && statesByCode[country] ? statesByCode[country].name
        : filtering() ? 'Search results' : 'All votes',
      undo: function () {
        backToVotes({ fromHistory: true, country: country });
        returnTo(place);
      }
    };
  }

  // The buttons that go back say where to.
  function labelBack() {
    const at = screenStep();
    const text = '← ' + ((at !== -1 && backStack[at].label) || 'All votes');
    ['back-to-votes', 'back-from-member', 'back-from-compare'].forEach(function (id) {
      if (dom[id]) dom[id].textContent = text;
    });
  }

  /* Where the reader is as something opens: how far down the page, on which
     row, and in a country's list of members how far down that. Back puts them
     there again, on the row they left from, instead of at the top of a list
     they had read half of. */
  function placeNow(row) {
    const members = document.querySelector('#country-meps:not([hidden]) ul');
    return { y: window.scrollY, row: row || '', members: members ? members.scrollTop : null };
  }

  function returnTo(place) {
    if (!place) return;
    if (place.members !== null) {
      const button = document.querySelector('#panel-body .seat-toggle[aria-expanded="false"]');
      if (button) toggleCountryMembers(button);
      const members = document.querySelector('#country-meps ul');
      if (members) members.scrollTop = place.members;
    }
    const row = place.row && Array.prototype.find.call(document.querySelectorAll(place.row), function (node) {
      return node.offsetParent !== null;
    });
    if (row) row.focus({ preventScroll: true });
    window.scrollTo({ top: place.y, behavior: 'instant' });
  }

  ['sample-banner', 'sample-banner-text', 'decision-list', 'decision-body', 'decision-status',
   'decision-date', 'decision-type', 'decision-title', 'decision-subtitle', 'decision-summary', 'decision-asks',
   'vote-links', 'vote-others', 'vote-share',
   'outcome', 'map', 'legend', 'map-heading', 'map-hint',
   'panel-empty', 'panel-body', 'header-plenary', 'search-input', 'search-go', 'search-status',
   'member-face', 'member-party',
   'mep-results', 'decision-section', 'back-to-votes', 'session-list',
   'roll', 'roll-bar', 'roll-summary', 'roll-count', 'roll-body', 'roll-name',
   'roll-group', 'roll-country', 'roll-position', 'roll-reset', 'member-section', 'member-name', 'member-group',
   'member-country', 'member-summary', 'member-past', 'member-totals', 'member-votes', 'member-filter',
   'member-link', 'member-list', 'member-show',
   'member-count', 'back-from-member', 'map-back', 'brand-home',
   'compare-open', 'compare-picker', 'compare-search', 'compare-results', 'compare-with-name',
   'compare-picker-note', 'compare-section', 'compare-title', 'compare-people', 'compare-score',
   'compare-subjects', 'compare-show', 'compare-filter', 'compare-count', 'compare-columns',
   'compare-votes', 'compare-list', 'compare-link', 'back-from-compare'].forEach(function (id) {
    dom[id] = document.getElementById(id);
  });

  // What the map means with nothing open. The words are in index.html, so they
  // are on screen from the first moment, and come back from here.
  const START_LEGEND = dom.legend.innerHTML;

  /* On one column, sharing comes after the map rather than before it.

     The brief sits above the map on a phone, and the share card — picture,
     buttons, address — was the last thing in it: four hundred pixels between
     the result and the map, which pushed the map, and the colouring that plays
     on it when a vote opens, off the bottom of the screen. So on a phone the
     card is moved to follow the map (the stylesheet orders it there); on a
     laptop it goes back to the foot of the brief, where it has always been. */
  const ONE_COLUMN = window.matchMedia('(max-width: 62rem)');
  function placeShare() {
    const share = dom['vote-share'];
    const section = dom['decision-section'];
    const brief = section && section.querySelector('.decision-brief');
    if (!share || !brief) return;
    if (ONE_COLUMN.matches) {
      if (share.parentNode !== section) section.insertBefore(share, dom.roll);
    } else if (share.parentNode !== brief) {
      brief.appendChild(share);
    }
  }
  placeShare();
  if (ONE_COLUMN.addEventListener) ONE_COLUMN.addEventListener('change', placeShare);
  else if (ONE_COLUMN.addListener) ONE_COLUMN.addListener(placeShare);

  const PLACEHOLDERS = [
    'Search a vote, a procedure reference, an MEP…',
    'Search a vote, a reference or an MEP…',
    'Search a vote or an MEP…',
    'Search…'
  ];
  let measure = null;
  function fitPlaceholder() {
    const input = dom['search-input'];
    if (!input || !input.clientWidth) return;
    const style = getComputedStyle(input);
    const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 4;
    measure = measure || document.createElement('canvas').getContext('2d');
    if (!measure) return;
    measure.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
    const fits = PLACEHOLDERS.find(function (text) { return measure.measureText(text).width <= room; });
    input.placeholder = fits || PLACEHOLDERS[PLACEHOLDERS.length - 1];
  }

  const esc = Panel.escapeHTML;

  const LAYERS = {
    vote: {
      heading: 'How they voted',
      hint: 'Click a member state to open its record. Arrow keys move between countries.'
    },
    impact: {
      heading: 'What it costs each member state',
      hint: 'Shaded by the estimated effect per person. Every figure carries its source in the country panel.'
    }
  };

  /* ------------------------------------------------------------ motion */

  const animations = [];

  function stopAnimations() {
    while (animations.length) cancelAnimationFrame(animations.pop());
  }

  /* Counts a number up from zero. A vote total that lands rather than simply
     appearing gives the reader a moment to register what it is. */
  function countUp(element, value, duration) {
    if (REDUCED.matches || !duration) {
      element.textContent = value;
      return;
    }
    const started = performance.now();
    function frame(now) {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      element.textContent = Math.round(value * eased);
      if (t < 1) animations.push(requestAnimationFrame(frame));
    }
    animations.push(requestAnimationFrame(frame));
  }

  function animateOutcome(delay) {
    stopAnimations();
    const numbers = dom.outcome.querySelectorAll('[data-count]');
    const fills = dom.outcome.querySelectorAll('.meter-fill');

    const run = function () {
      Array.prototype.forEach.call(numbers, function (element) {
        countUp(element, Number(element.getAttribute('data-count')), 900);
      });
      Array.prototype.forEach.call(fills, function (fill) {
        fill.style.width = fill.getAttribute('data-width');
      });
    };

    if (REDUCED.matches || !delay) run();
    else window.setTimeout(run, delay);
  }

  /* ------------------------------------------------------------ search */

  /* How what somebody typed is read — without accents, from the start of a
     word, with the Parliament's own word for an everyday one — is in search.js.
     A browser can hold an older index.html, which has no line for that file,
     beside this script; a plain match then stands in for it. */
  const Finder = window.Search || plainFinder();

  function plainFinder() {
    const fold = function (text) { return String(text || '').toLowerCase(); };
    const none = function () { return []; };
    return {
      fold: fold, also: none, countries: none, countryNames: none, vocabulary: none,
      near: function () { return { people: [], words: [] }; },
      finder: function (query) {
        const words = fold(query).split(/\s+/).filter(Boolean);
        return function (text) {
          return words.every(function (word) { return text.indexOf(word) !== -1; });
        };
      }
    };
  }

  /* What a search looks through: the title, the subtitle, and the rest the
     index carries for it — the procedure, the title in full, and the
     paragraphs the vote asks for. Put together once per vote rather than
     shipped already joined. */
  function searchText(item) {
    if (item.searchText === undefined) {
      item.searchText = Finder.fold([item.title, item.subtitle, item.keywords].join(' '))
        .replace(/\s+/g, ' ').trim();
    }
    return item.searchText;
  }

  function titleText(item) {
    if (item.titleText === undefined) item.titleText = Finder.fold(item.title);
    return item.titleText;
  }

  /* The votes a search finds: those whose title says it, then those that only
     mention it in their text, each newest first. */
  function votesFor(query) {
    // Two letters are a whole word — "EU", "UK" — unless no vote has it, and
    // then they are the start of one still being typed.
    let test = Finder.finder(query, { strict: true });
    let found = index.decisions.filter(function (item) { return test(searchText(item)); });
    if (!found.length) {
      test = Finder.finder(query);
      found = index.decisions.filter(function (item) { return test(searchText(item)); });
    }
    const named = [];
    const mentioned = [];
    found.forEach(function (item) { (test(titleText(item)) ? named : mentioned).push(item); });
    return { named: named, mentioned: mentioned };
  }

  /* A group's own words for itself, where they are not its short name. */
  const GROUP_WORDS = {
    'EPP': 'Christian Democrats', 'S&D': 'Socialists Democrats', 'PfE': 'Patriots',
    'ECR': 'Conservatives Reformists', 'Renew': 'Liberals', 'ESN': 'Sovereign Nations',
    'NI': 'Non-attached', 'ID': 'Identity Democracy'
  };

  // Everything a member is found by: the name, the party, the group and the
  // country, by its other names too, so that "dutch greens" is a question.
  function memberText(member) {
    if (member.foundBy === undefined) {
      const country = statesByCode[member.country];
      member.nameText = Finder.fold(member.name);
      member.foundBy = Finder.fold([member.name, member.party, member.short, member.group,
        GROUP_WORDS[member.group], country && country.name]
        .concat(Finder.countryNames(member.country)).filter(Boolean).join(' '));
    }
    return member.foundBy;
  }

  // Sat only in an earlier Parliament: their last vote comes before this one's
  // first. `floor` is termFloor(), asked for once rather than per member.
  function leftBefore(member, floor) {
    return Boolean(floor && member.last < floor);
  }

  /* The countries and the members a search finds. Members by their name come
     first — those who sit today, then the family name that begins with what
     was typed — and those found by their party, group or country after them.
     Where the search is a country's name, the answer is the country: its two
     hundred members are a click inside it. */
  function peopleFor(query) {
    const found = {
      countries: Finder.countries(query, Object.keys(statesByCode).map(function (code) {
        return statesByCode[code];
      })),
      names: [], others: []
    };
    if (!memberIndex) return found;
    const test = Finder.finder(query, { plain: true });
    const first = Finder.fold(query).split(/\s+/)[0];
    const floor = termFloor();
    const rank = new Map();
    memberIndex.forEach(function (member) {
      if (!test(memberText(member))) return;
      if (test(member.nameText)) found.names.push(member);
      else if (!found.countries.length) found.others.push(member);
      else return;
      const surname = surnameKey(member.name);
      const begins = Finder.fold(surname).split(/[\s'-]+/).some(function (part) {
        return part.indexOf(first) === 0;
      });
      rank.set(member, (leftBefore(member, floor) ? '2' : '1') + (begins ? '1' : '2') + surname);
    });
    const order = function (a, b) { return rank.get(a).localeCompare(rank.get(b), 'en'); };
    found.names.sort(order);
    found.others.sort(order);
    return found;
  }

  /* The whole answer to what is typed, worked out once for each thing typed
     and again when more has loaded. Where nothing at all is found, it holds
     the nearest names and words instead. */
  let answered = { key: '' };
  let words = null;

  function answer() {
    const waiting = loadingTerms.size > 0 || !membersKnown;
    const key = [state.query, index.decisions.length, membersKnown, waiting].join('|');
    if (answered.key === key) return answered;
    const votes = votesFor(state.query);
    const people = peopleFor(state.query);
    answered = {
      key: key, waiting: waiting, named: votes.named, mentioned: votes.mentioned,
      countries: people.countries, names: people.names, others: people.others,
      near: { people: [], words: [] }
    };
    answered.somebody = Boolean(people.countries.length || people.names.length || people.others.length);
    if (waiting || answered.somebody || votes.named.length || votes.mentioned.length) return answered;

    if (!words || words.of !== index.decisions.length) {
      words = Finder.vocabulary(index.decisions.map(function (item) { return item.title; })
        .concat(Object.keys(statesByCode).map(function (code) { return statesByCode[code].name; })));
      words.of = index.decisions.length;
    }
    answered.near = Finder.near(state.query, {
      people: memberIndex || [],
      nameOf: function (member) { memberText(member); return member.nameText; },
      words: words,
      finds: function (text) {
        const would = votesFor(text);
        return would.named.length + would.mentioned.length > 0 || peopleFor(text).countries.length > 0;
      }
    });
    return answered;
  }

  /* Where a vote's own record is. The same for every vote, so the index does
     not spend fifty kilobytes saying it. */
  function recordFile(entry) {
    return entry.file || 'data/decisions/' + entry.id + '.json';
  }

  /* The filter panel, applied to the same list the search narrows, so the two
     compose: a search inside a date range inside a set of topics.

     A vote carries at most two topics, so "any of the chosen" is the only
     sensible reading of several — asking for votes that are about both Ukraine
     and Migration would answer with almost nothing and look broken. */
  function withinFilters(item) {
    if (state.from && item.date < state.from) return false;
    if (state.until && item.date > state.until) return false;

    const carried = item.topics || [];
    const anyOf = function (chosen) {
      return !chosen.length || chosen.some(function (name) { return carried.indexOf(name) !== -1; });
    };
    // Within a heading, any of the chosen; between headings, all of them. A
    // reader asking for Ukraine and for Migration means either subject; a
    // reader who also picks a committee means that committee as well.
    if (!anyOf(state.countries)) return false;
    if (!anyOf(state.topics)) return false;

    if (state.committees.length) {
      const committee = item.committee && item.committee.code;
      if (!committee || state.committees.indexOf(committee) === -1) return false;
    }
    return true;
  }

  function filtersOn() {
    return Boolean(state.from || state.until ||
      state.topics.length || state.countries.length || state.committees.length);
  }

  /* The member directory (who each ballot's id is) and the member index (every
     MEP, for search and for a country's list) are a hundred kilobytes between
     them, compressed — a third of a first visit — and the start page needs
     neither: it shows the map and the list of votes. They used to be in the
     set the page waited for before drawing anything, which on a slow phone
     connection held the first screen back by seconds. Now they load the first
     time something needs them — a vote opened, a search typed, a country's
     members unfolded — and, once the page is up and idle, in the background,
     so they are usually there before anyone asks. */
  let membersLoading = null;
  let membersKnown = false;   // asked for, and an answer came, even if it was "no"
  function needMembers() {
    if (!membersLoading) {
      membersLoading = Promise.all([
        // Identities live here, once, rather than inside every vote record.
        Data.getJSON('data/reference/meps.json').catch(function () { return null; }),
        // Every member, for search; their voting records load one at a time.
        Data.getJSON('data/meps/index.json').catch(function () { return null; })
      ]).then(function (got) {
        directory = got[0] && got[0].members ? got[0].members : null;
        memberIndex = (got[1] && got[1].members) || null;
        membersKnown = true;
        byId = null;
        // A connection that dropped: asked again the next time they are needed.
        if (!directory || !memberIndex) membersLoading = null;
      });
    }
    return membersLoading;
  }

  /* "See the 81 MEPs" in a country's panel is a door. Behind it are the
     members who hold those seats, by name, each one opening their own record.

     The directory runs back to July 2019, two Parliaments, so the list leads
     with the members of this one and puts those who sat only in the previous
     one after them, under their own heading. This Parliament can still show
     more people than seats: a seat changes hands when someone resigns or is
     elected to something else, and everyone who has held one is listed. Where
     the two numbers differ the list says so rather than looking like a
     miscount. */
  function surnameKey(name) {
    const parts = String(name || '').split(/\s+/);
    const capitals = parts.filter(function (part) {
      return part.length > 1 && part === part.toUpperCase();
    });
    return (capitals.length ? capitals.join(' ') : String(name || '')).toLowerCase();
  }

  /* The first vote of this Parliament, by number. Votes are numbered in the
     order they were taken, so a member whose last vote comes before it sat
     only in an earlier one. */
  function termFloor() {
    const now = ((index && index.terms) || []).find(function (row) { return !row.file; });
    if (!now || !now.start) return 0;
    let floor = Infinity;
    index.decisions.forEach(function (item) {
      if (item.date >= now.start && item.sourceId) floor = Math.min(floor, Number(item.sourceId));
    });
    return isFinite(floor) ? floor : 0;
  }

  /* A heading inside a country's list: which Parliament, and how many. */
  function termHeading(earlier, count, rest) {
    const terms = (index && index.terms) || [];
    const rows = terms.filter(function (row) { return earlier ? row.file : !row.file; });
    const last = terms[terms.length - 1];
    const title = rows.length === 1 ? rows[0].label + ', ' + rows[0].span
      : 'Earlier Parliaments' + (last && last.span ? ', since ' + last.span.slice(0, 4) : '');
    return '<li class="meps-term"><h3>' + esc(title) + '</h3>' +
      '<span>' + count + (rest ? ' not in this one' : '') + '</span></li>';
  }

  function memberRow(member) {
    const group = window.Groups ? Groups.name(member.group) : member.group;
    return '<li><button type="button" class="mep-hit" data-member="' + esc(member.id) + '">' +
      (window.Faces ? Faces.avatar(member, { size: 'md' })
        : (window.Groups ? Groups.swatch(member.group) : '')) +
      '<span class="mep-name">' + esc(member.name) + '</span>' +
      '<span class="mep-meta">' +
      (member.party ? esc(member.party) + ' · ' : '') + esc(group) + ' · ' +
      member.votes.toLocaleString('en-GB') + ' votes</span>' +
      '</button></li>';
  }

  function countryMembersHTML(code) {
    if (!memberIndex) {
      return '<p class="neutral-note">The member directory has not loaded.</p>';
    }
    const country = statesByCode[code];
    const people = memberIndex.filter(function (member) {
      return member.country === code;
    }).sort(function (a, b) {
      return surnameKey(a.name).localeCompare(surnameKey(b.name), 'en');
    });

    if (!people.length) {
      return '<p class="neutral-note">No member of this country is in the directory yet.</p>';
    }

    const floor = termFloor();
    const before = people.filter(function (member) { return floor && member.last < floor; });
    const now = people.filter(function (member) { return !(floor && member.last < floor); });

    // The two numbers can differ in both directions, and each says something
    // different: more people than seats means a seat changed hands, fewer
    // means someone holds a seat but has cast no vote in the records here.
    let note = '';
    if (country && now.length > country.seats) {
      note = '<p class="seat-note">' + now.length + ' people have held ' +
        esc(Panel.ofCountry(country.name)) + ' ' + country.seats + ' seats in this Parliament — a seat ' +
        'that changes hands has more than one holder.</p>';
    } else if (country && now.length && now.length < country.seats) {
      note = '<p class="seat-note">' + now.length + ' of ' + esc(Panel.ofCountry(country.name)) + ' ' +
        country.seats + ' seats have a member on record here.</p>';
    }

    // Headings only where there are two lists to tell apart, or where the
    // only list is not this Parliament's (the United Kingdom's).
    const headed = before.length > 0;
    return note + '<ul>' +
      (headed && now.length ? termHeading(false, now.length) : '') +
      now.map(memberRow).join('') +
      (headed ? termHeading(true, before.length, now.length > 0) : '') +
      before.map(memberRow).join('') +
      '</ul>';
  }

  function toggleCountryMembers(button) {
    const list = document.getElementById('country-meps');
    if (!list) return;
    const code = button.getAttribute('data-seats');

    if (button.getAttribute('aria-expanded') === 'true') {
      list.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      return;
    }

    if (!memberIndex) {
      list.innerHTML = '<p class="neutral-note">Loading the members…</p>';
      list.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      needMembers().then(function () {
        list.innerHTML = countryMembersHTML(code);
        list.dataset.code = code;
        if (window.Groups) Groups.loadLogos(list);
      });
      return;
    }

    // Built once per country, then kept: the panel is rebuilt often enough
    // that rendering seven hundred rows on every open would be felt.
    if (list.dataset.code !== code) {
      list.innerHTML = countryMembersHTML(code);
      list.dataset.code = code;
      if (window.Groups) Groups.loadLogos(list);
    }
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
  }

  // Is the answer to a search or a filter on screen, or put away behind
  // something that was opened from it?
  function browsing() {
    return !(state.decision || state.member || state.compare) ||
      Boolean(state.asking && (state.query || filtersOn()));
  }

  let everyMember = false;   // "Show all" was pressed

  function memberHit(member, floor) {
    const country = statesByCode[member.country] || { name: member.country };
    return '<li><button type="button" class="mep-hit member-hit" data-member="' +
      esc(member.id) + '">' +
      (window.Faces ? Faces.avatar(member, { size: 'md' }) : '') +
      '<span class="mep-name">' + esc(member.name) + '</span>' +
      '<span class="mep-meta">' + esc(country.name) + ' · ' + esc(member.group) +
        (member.party ? ' · ' + esc(member.party) : '') +
        (leftBefore(member, floor) ? ' · in an earlier Parliament' : '') + '</span>' +
      '<span class="card-rule">' + member.votes.toLocaleString('en-GB') + ' votes</span></button></li>';
  }

  function countryHit(country) {
    return '<li><button type="button" class="mep-hit country-hit" data-code="' + esc(country.code) + '">' +
      '<span class="bd-tile bd-tile-country" aria-hidden="true">' + esc(country.code) + '</span>' +
      '<span class="mep-name">' + esc(country.name) + '</span>' +
      '<span class="mep-meta">' + (country.seats
        ? country.seats + ' MEPs, by name, and the country’s profile'
        : 'Left the European Union' + (country.leftOn ? ' on ' + esc(Data.formatDate(country.leftOn)) : '')) +
      '</span></button></li>';
  }

  /* Above the votes: the countries and the members a search found. Five
     members at most where there are votes under them, or "green" would put a
     hundred between the reader and the votes; the rest are one press away. */
  function renderMepResults() {
    const box = dom['mep-results'];
    const found = state.query && browsing() ? answer() : null;
    const floor = termFloor();
    let html = '';

    if (found && found.near.people.length) {
      html = '<h3>Did you mean</h3><ul>' +
        found.near.people.map(function (member) { return memberHit(member, floor); }).join('') + '</ul>';
    } else if (found && found.somebody) {
      const everybody = found.names.concat(found.others);
      const first = found.named.length || found.mentioned.length ? 5 : 20;
      // Members found only by their party or group wait behind the button
      // where there are many of them and votes to read.
      const shown = everyMember || everybody.length <= first + 3 ? everybody
        : (found.names.length || first > 5 ? everybody : []).slice(0, first);
      const rows = found.countries.map(countryHit)
        .concat(shown.map(function (member) { return memberHit(member, floor); }));
      html = '<h3>' + [found.countries.length ? 'Countries' : '', everybody.length ? 'Members' : '']
        .filter(Boolean).join(' and ').replace(/^Countries$/, found.countries.length === 1 ? 'Country' : 'Countries')
        .replace('and Members', 'and members') + '</h3>' +
        (rows.length ? '<ul>' + rows.join('') + '</ul>' : '') +
        (everybody.length > shown.length
          ? '<button type="button" class="mep-more" id="mep-more">Show ' +
            (shown.length ? 'all ' : '') + plural(everybody.length, 'member') +
            (shown.length ? '' : ' matching “' + esc(state.query) + '”') + '</button>'
          : '');
    }
    box.hidden = !html;
    box.innerHTML = html;
  }

  /* ------------------------------------------------------------- one member */

  // A member's page as the reader left it, for Back to put together again.
  function memberKeep() {
    return state.member && {
      id: String(state.member.id), name: state.member.name,
      limit: memberLimit, filter: dom['member-filter'].value, show: memberShow
    };
  }

  /* A real page, m/<id>/, so a preview of the link shows who it is about
     (scripts/lib/member-pages.mjs). "#/mep/<id>" opens too. */
  function memberUrl(id) {
    return SITE + 'm/' + id + '/';
  }

  // "July 2024", out of a day.
  function monthOf(day) {
    return Data.formatDate(day).replace(/^\d+\s+/, '');
  }

  /* How many votes, and from when to when. Votes cast: the ones a member is
     only known to have missed are in the list and not in this number. */
  function memberSpan(member) {
    const totals = member.totals;
    const cast = plural(totals.for + totals.against + totals.abstain, 'vote') + ' here';
    if (!member.since) return cast + '.';
    const from = monthOf(member.since);
    if (!member.former) return cast + ' since ' + from + '.';
    const to = monthOf(member.until);
    return cast + (from === to ? ' in ' + from : ' from ' + from + ' to ' + to) +
      '. No longer in the Parliament.';
  }

  /* "Identity and Democracy (ID) until July 2024, then PfE": where a member sat
     before, for the few who changed. The month is the last one in the old
     place. ID in full, because it has ended and no filter names it any more. */
  function pastWords(places) {
    const named = function (name) {
      if (name === 'NI') return 'no group';
      if (name === '-') return 'none named';
      return name === 'ID' && window.Groups ? Groups.name(name) + ' (ID)' : name;
    };
    let before = '';
    return places.map(function (place, at) {
      const next = places[at + 1];
      if (!next) return 'then ' + named(place[1]);
      const last = monthOf(new Date(Date.parse(next[0]) - 864e5).toISOString().slice(0, 10));
      // A day or two between two parties, and both "until November 2023".
      if (last === before) return '';
      before = last;
      return named(place[1]) + ' until ' + last;
    }).filter(Boolean).join(', ');
  }

  // Says whether it was shown: the reader may have gone elsewhere meanwhile.
  async function showMember(id, options) {
    // Where the reader came from, so Back puts them there. Opening a member
    // from a country's own list and landing on the vote list instead would
    // lose the place they were keeping.
    const member = await bring(function () { return memberRecord(id); },
      options && options.fromHistory ? null : wayBack('[data-member="' + id + '"]'));
    if (!member) return false;
    const keep = options && options.keep;
    memberLimit = (keep && keep.limit) || MEMBER_PAGE;
    memberShow = (keep && keep.show) || 'all';
    dom['member-filter'].value = (keep && keep.filter) || '';
    state.member = member;
    state.decision = null;
    state.compare = null;
    state.asking = false;

    dom['decision-section'].hidden = true;
    dom['compare-section'].hidden = true;
    document.querySelector('.layer-tabs').hidden = true;
    dom['member-section'].hidden = false;
    arrived();
    closeComparePicker();
    // One subject at a time: the country panel belongs to a vote, not a person.
    document.getElementById('country-panel').hidden = true;
    state.country = null;
    syncAddress();

    const country = statesByCode[member.country] || { name: member.country };
    dom['member-name'].textContent = member.name;
    // The group's own mark beside its name, the same mark the breakdown of a
    // vote and a country's table carry.
    dom['member-group'].innerHTML =
      (window.Groups ? Groups.swatch(member.group) : '') +
      '<span>' + esc(member.group) + '</span>';
    dom['member-group'].className = 'badge badge-parliament badge-group';
    if (window.Groups) Groups.loadLogos(dom['member-group']);
    dom['member-country'].textContent = country.name;

    // The face and the party they were elected for. The political group is in
    // the line above; the party is the other half of who they are, and the one
    // a reader at home recognises.
    if (dom['member-face']) {
      dom['member-face'].innerHTML = window.Faces
        ? Faces.avatar(member, { size: 'lg', eager: true }) : '';
    }
    if (dom['member-party']) {
      const label = member.party
        ? member.party + (member.partyShort && !member.party.includes(member.partyShort)
            ? ' (' + member.partyShort + ')' : '')
        : '';
      dom['member-party'].textContent = label;
      dom['member-party'].hidden = !label;
    }
    // The one thing about them their own numbers do not show, and the way to it.
    const apart = (member.apart || []).length;
    dom['member-summary'].innerHTML = esc(memberSpan(member)) + (apart
      ? '<button type="button" class="voted-who member-apart" data-show="apart">In ' + apart.toLocaleString('en-GB') +
        ' they voted differently from most of their group</button>' : '');
    if (dom['member-past']) {
      const past = [['Political group', member.groups], ['National party', member.parties]]
        .filter(function (row) { return row[1] && row[1].length > 1; });
      dom['member-past'].innerHTML = past.map(function (row) {
        return '<span>' + row[0] + ': ' + esc(pastWords(row[1])) + '.</span>';
      }).join(' ');
      dom['member-past'].hidden = !past.length;
    }
    if (dom['member-link']) dom['member-link'].setAttribute('data-copy', memberUrl(member.id));

    // The three ways to vote. Not a fourth for "did not vote": who was missing
    // is on record for some votes only, and the number would read as how often
    // they were away.
    dom['member-totals'].innerHTML = ['for', 'against', 'abstain'].map(function (key) {
      return '<button type="button" class="tally-cell tally-' + key + '" data-show="' + key + '">' +
        '<span class="tally-number">' + Number(member.totals[key] || 0).toLocaleString('en-GB') + '</span>' +
        '<span class="tally-label">' + esc(Panel.VOTE_LABEL[key]) +
        '<span class="visually-hidden">: show these votes</span></span></button>';
    }).join('');

    renderMemberVotes();
    renderFeed();
    renderMepResults();
    // A member of the previous Parliament voted on records that sit in its
    // own file, which the page has not fetched yet: fetch it, and the list
    // fills in. Without it the list stopped at the sitting Parliament while
    // the totals above it counted both.
    needEveryTermFor(member);
    // Comparing is offered straight away: the suggestions are open under the
    // totals as soon as a member's page is.
    if (pickerAfterMember) {
      pickerAfterMember = false;
      openComparePicker();
    } else {
      openComparePicker({ quiet: true });
    }
    // The page opens below the search results, out of sight: a click on a
    // name seemed to do nothing but colour the map. Bring it into view.
    const top = dom['member-section'].getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.6) {
      dom['member-section'].scrollIntoView({ block: 'start', behavior: REDUCED.matches ? 'auto' : 'smooth' });
    }

    // Put their country on the map, so the person has a place.
    if (map) {
      map.paint(function (code) {
        return code === member.country
          ? { className: 'layer-neutral', label: country.name }
          : { className: 'layer-vote vote-unknown', label: '' };
      }, function (code) {
        return code === member.country ? '<span>' + esc(member.name) + '</span>' : '';
      });
      map.setSelected(member.country);
    }
    dom['map-hint'].textContent = member.name + sitsFor(member) + '. ' +
      'Click any country for its MEPs.';
    dom.legend.innerHTML = '';
    return true;
  }

  // " sits for the Netherlands", or " sat for" where they have left.
  function sitsFor(member) {
    const country = statesByCode[member.country] || { name: member.country };
    return (member.former ? ' sat for ' : ' sits for ') + Panel.withArticle(country.name);
  }

  /* In a member's list and in a comparison: what they voted on, where it was
     not the text itself. "Against" under a law's name, for a motion to throw
     that law out, said the opposite of what they did. */
  function votedOn(record) {
    const words = Voted.words(record);
    return words ? '<span class="voted-on">' + esc(words) + '</span> · ' : '';
  }

  /* What a member told the Parliament afterwards they had meant. It publishes
     that beside the vote and leaves the result as it was, and so does this. */
  const MEANT = { for: 'in favour', against: 'against', abstain: 'abstention' };
  function meantOn(position, meant, whose) {
    if (!MEANT[meant]) return '';
    const said = (position === 'absent' ? 'declared afterwards: ' : 'corrected afterwards: ') + MEANT[meant];
    return '<span class="meant">' + esc(whose ? whose + ' ' + said : said.charAt(0).toUpperCase() + said.slice(1)) + '</span>';
  }

  /* A member's votes come a page at a time, like a comparison's: the most
     recent first, then "Show 300 more" for as long as there are more. */
  const MEMBER_PAGE = 300;
  let memberLimit = MEMBER_PAGE;

  // Which of their votes the list shows, as in a comparison.
  let memberShow = 'all';
  const MEMBER_SHOW = [
    ['all', 'All', ''],
    ['for', 'In favour', ' in favour'],
    ['against', 'Against', ' against'],
    ['abstain', 'Abstained', ' where they abstained'],
    ['absent', 'Did not vote', ' they did not take part in'],
    ['apart', 'Not with their group', ' cast differently from most of their group']
  ];
  // What most of the group did, where they did not (scripts/lib/group-lines.mjs).
  const GROUP_DID = { for: 'voted in favour', against: 'voted against', abstain: 'abstained' };

  function renderMemberVotes() {
    const member = state.member;
    if (!member) return;
    const filter = dom['member-filter'].value.trim();
    const test = Finder.finder(filter, { strict: true });
    let waiting = false;

    const apart = new Map(member.apart || []);
    const base = member.votes.map(function (entry) {
      return { record: bySourceId[entry[0]], position: POSITIONS[entry[1]], meant: POSITIONS[entry[2]],
        group: GROUP_DID[POSITIONS[apart.get(entry[0])]] };
    }).filter(function (row) {
      if (!row.record) waiting = true;
      return row.record && (!filter || test(searchText(row.record)));
    });
    const shows = function (show) {
      return show === 'all' ? base : base.filter(function (row) {
        return show === 'apart' ? row.group : row.position === show;
      });
    };

    // A way of voting they never used is not offered.
    if (dom['member-show']) {
      dom['member-show'].innerHTML = MEMBER_SHOW.filter(function (option) {
        return option[0] === 'all' || (option[0] === 'apart' ? apart.size : member.totals[option[0]]);
      }).map(function (option) {
        return '<button type="button" data-show="' + option[0] + '" aria-pressed="' +
          (memberShow === option[0]) + '">' + option[1] + ' <span class="compare-show-count">' +
          shows(option[0]).length.toLocaleString('en-GB') + '</span></button>';
      }).join('');
    }

    const rows = shows(memberShow);
    const said = (MEMBER_SHOW.find(function (option) { return option[0] === memberShow; }) || MEMBER_SHOW[0])[2];
    dom['member-count'].textContent = plural(rows.length, 'vote') + said +
      (filter ? ', matching “' + filter + '”' : '') +
      (waiting && loadingTerms.size ? ' · loading the previous Parliament’s votes…' : '') +
      (memberShow === 'absent' ? '. Who was missing is on record for some votes only, so this is not ' +
        'how often they were away.' : '') +
      (memberShow === 'apart' ? '. Most is more than half of those who voted, in the group they sat with that day.' : '');

    const LIMIT = memberLimit;
    dom['member-votes'].innerHTML = rows.slice(0, LIMIT).map(function (row) {
      const key = row.position;
      return '<li><button type="button" class="member-vote" data-id="' + esc(row.record.id) + '">' +
        '<span class="mv-title">' + esc(row.record.title) + '</span>' +
        '<span class="vote-pill vote-' + key + '">' + esc(Panel.VOTE_LABEL[key]) + '</span>' +
        '<span class="mv-date">' + votedOn(row.record) + esc(Data.formatDate(row.record.date)) +
          (row.group ? '<span class="meant">Most of their group ' + row.group + '</span>' : '') +
          meantOn(key, row.meant) + '</span>' +
        '<span class="result result-' + esc(row.record.result) + '">' +
        esc(RESULT_LABEL[row.record.result] || row.record.result) + '</span>' +
        '</button></li>';
    }).join('') + (rows.length > LIMIT
      ? '<li class="compare-page"><button type="button" class="compare-more-votes">Show ' +
        Math.min(MEMBER_PAGE, rows.length - LIMIT).toLocaleString('en-GB') + ' more</button> ' +
        '<span>' + (rows.length - LIMIT).toLocaleString('en-GB') + ' older not shown yet</span></li>'
      : '') + (!rows.length && !waiting ? '<li class="feed-empty">No vote here. Try “All”, or other words.</li>' : '');
  }

  // Shows one way of voting in the list, from the number above it or from the
  // buttons over the list itself.
  function showMemberVotes(show, fromAbove) {
    if (!dom['member-show']) return;
    memberShow = show;
    memberLimit = MEMBER_PAGE;
    renderMemberVotes();
    dom['member-votes'].scrollTop = 0;
    const pressed = dom['member-show'].querySelector('[aria-pressed="true"]');
    if (pressed) pressed.focus({ preventScroll: true });
    if (fromAbove) {
      dom['member-list'].scrollIntoView({ block: 'start', behavior: REDUCED.matches ? 'auto' : 'smooth' });
    }
  }

  /* ----------------------------------------------------------- two members

     One member's votes beside another's. The way in is the member's own
     record: "Compare with another MEP" opens a search there, with a few
     suggestions — the same party, then the same country — and picking a name
     puts the two side by side: how often they voted the same way, where they
     split, subject by subject, and every vote they both sat for, each with
     both their votes on it. The arithmetic is in compare.js. */

  // Set on the way back to a member's record to choose another to compare.
  let pickerAfterMember = false;

  // The family name, as the Parliament writes it: in capitals.
  function surnameOf(name) {
    const parts = String(name || '').split(/\s+/);
    const capitals = parts.filter(function (part) {
      return part.length > 1 && part === part.toUpperCase() && /[A-ZÀ-Þ]/.test(part);
    });
    return capitals.length ? capitals.join(' ') : String(name || '');
  }

  function memberRecord(id) {
    if (memberCache[id]) return Promise.resolve(memberCache[id]);
    return Data.getJSON('data/meps/' + id + '.json').then(function (member) {
      memberCache[id] = member;
      return member;
    });
  }

  /* Whoever is open may have voted in the previous Parliament, whose votes
     sit in a file the page fetches only when asked. */
  function needEveryTermFor() {
    const missing = Array.prototype.some.call(arguments, function (member) {
      return member && (member.votes || []).some(function (entry) { return !bySourceId[entry[0]]; });
    });
    if (missing) loadEveryTerm();
  }

  /* Were the two in the Parliament at the same time? The index carries the
     first and last vote each member is on the roll for; votes are numbered in
     the order they were taken. Where the index does not say, assume yes. */
  function overlaps(member, entry) {
    const votes = member.votes || [];
    if (!votes.length || !entry.first || !entry.last) return true;
    const last = votes[0][0];
    const first = votes[votes.length - 1][0];
    return entry.first <= last && first <= entry.last;
  }

  function closeComparePicker() {
    if (!dom['compare-picker']) return;
    dom['compare-picker'].hidden = true;
    dom['compare-open'].setAttribute('aria-expanded', 'false');
  }

  /* Open with suggestions under it. Quiet, when it opens by itself with a
     member's page: no focus, so a phone does not raise its keyboard and the
     page does not jump. */
  function openComparePicker(options) {
    if (!state.member || !dom['compare-picker']) return;
    dom['compare-picker'].hidden = false;
    dom['compare-open'].setAttribute('aria-expanded', 'true');
    dom['compare-with-name'].textContent = state.member.name;
    dom['compare-search'].value = '';
    renderCompareResults();
    if (!memberIndex) needMembers().then(renderCompareResults);
    if (!(options && options.quiet)) dom['compare-search'].focus();
  }

  function compareCandidates(member, query) {
    if (!memberIndex) return null;
    const self = String(member.id);
    const others = memberIndex.filter(function (entry) { return String(entry.id) !== self; });
    // Members who sat at the same time first: anyone else has nothing to compare.
    const together = function (x, y) {
      return (overlaps(member, y) ? 1 : 0) - (overlaps(member, x) ? 1 : 0);
    };
    if (query) {
      const test = Finder.finder(query, { plain: true });
      const byName = function (entry) { return test(entry.nameText) ? 1 : 0; };
      const found = others.filter(function (entry) { return test(memberText(entry)); })
        .sort(function (x, y) { return together(x, y) || byName(y) - byName(x); }).slice(0, 8);
      // Nobody by that name: the nearest ones, for a slip of the finger.
      return found.length ? found : Finder.near(query, {
        people: others, nameOf: function (entry) { memberText(entry); return entry.nameText; },
        words: null, finds: function () { return false; }
      }).people;
    }
    // Before anything is typed: the same party, then the same country, among
    // those who sat at the same time, the busiest voters first.
    const current = others.filter(function (entry) { return overlaps(member, entry); });
    const busiest = function (x, y) { return y.votes - x.votes; };
    const party = member.party
      ? current.filter(function (entry) { return entry.party === member.party; }).sort(busiest)
      : [];
    const country = current.filter(function (entry) {
      return entry.country === member.country && party.indexOf(entry) === -1;
    }).sort(busiest);
    return party.concat(country).slice(0, 6);
  }

  function renderCompareResults() {
    const member = state.member;
    const list = dom['compare-results'];
    const note = dom['compare-picker-note'];
    if (!member || !list) return;
    const query = dom['compare-search'].value.trim();
    const found = compareCandidates(member, query);
    if (found === null) {
      note.textContent = 'Loading the members…';
      list.innerHTML = '';
      return;
    }
    const test = Finder.finder(query, { plain: true });
    note.textContent = query
      ? (!found.length ? 'No member matches “' + query + '”.'
        : test(memberText(found[0])) ? '' : 'No member matches “' + query + '”. Did you mean:')
      : (found.length ? 'Suggestions — or type a name:' : 'Type the name of another member.');
    list.innerHTML = found.map(function (entry) {
      const country = statesByCode[entry.country] || { name: entry.country };
      const apart = !overlaps(member, entry);
      return '<li><button type="button" class="mep-hit compare-hit' + (apart ? ' is-apart' : '') +
        '" data-compare="' + esc(entry.id) + '">' +
        (window.Faces ? Faces.avatar(entry, { size: 'md' }) : '') +
        '<span class="mep-name">' + esc(entry.name) + '</span>' +
        '<span class="mep-meta">' + esc(country.name) + ' · ' + esc(entry.group) +
          (entry.party ? ' · ' + esc(entry.party) : '') +
          (apart ? ' · not in the Parliament at the same time' : '') + '</span>' +
        '</button></li>';
    }).join('');
  }

  // What a comparison needs to be put back as it was, by Back.
  function compareKeep() {
    const c = state.compare;
    return { a: c.a.id, b: c.b.id, from: c.from, show: c.show, subject: c.subject,
      limit: c.limit, filter: dom['compare-filter'].value };
  }

  /* A real page, c/<a>/, so a link preview shows who is being compared
     (scripts/lib/compare-pages.mjs), and the second member after "?with=",
     which that page passes on. "#/compare/a/b" still opens too. */
  function compareUrl(a, b) {
    return SITE + 'c/' + a + '/?with=' + b;
  }

  async function showCompare(idA, idB, options) {
    const ids = [String(idA), String(idB)];
    if (ids[0] === ids[1]) return false;
    const keep = (options && options.keep) || {};
    // Back from here goes where the reader came from: the first member's
    // record, if that is where the comparison was opened.
    const from = keep.from !== undefined ? keep.from : (state.member ? String(state.member.id) : null);
    const pair = await bring(function () { return Promise.all(ids.map(memberRecord)); },
      options && options.fromHistory ? null : wayBack('[data-compare="' + ids[1] + '"]'));
    if (!pair) return false;
    state.compare = {
      a: pair[0], b: pair[1], from: from, limit: keep.limit || null,
      show: keep.show || 'all', subject: keep.subject || null, allSubjects: false
    };
    state.asking = false;
    state.member = null;
    state.decision = null;
    state.country = null;
    syncAddress();

    dom['decision-section'].hidden = true;
    dom['member-section'].hidden = true;
    document.querySelector('.layer-tabs').hidden = true;
    document.getElementById('country-panel').hidden = true;
    dom['compare-section'].hidden = false;
    arrived();
    dom['compare-filter'].value = keep.filter || '';

    renderCompare();
    renderFeed();
    renderMepResults();
    needEveryTermFor(pair[0], pair[1]);

    // Both their countries on the map.
    const a = pair[0];
    const b = pair[1];
    const nameOf = function (code) { return (statesByCode[code] || { name: code }).name; };
    if (map) {
      map.paint(function (code) {
        return code === a.country || code === b.country
          ? { className: 'layer-neutral', label: nameOf(code) }
          : { className: 'layer-vote vote-unknown', label: '' };
      }, function (code) {
        const here = [a, b].filter(function (member) { return member.country === code; });
        return here.length ? '<span>' + here.map(function (member) { return esc(member.name); })
          .join(' · ') + '</span>' : '';
      });
      map.setSelected(null);
    }
    dom['map-hint'].textContent = a.country !== b.country
      ? a.name + sitsFor(a) + ', ' + b.name + sitsFor(b) + '.'
      : (a.former || b.former ? 'Both were elected in ' : 'Both sit for ') +
        Panel.withArticle(nameOf(a.country)) + '.';
    dom['map-hint'].textContent += ' Click any country for its MEPs.';
    dom.legend.innerHTML = '';

    // Opened from further down the page, the comparison starts at its top.
    const top = dom['compare-section'].getBoundingClientRect().top;
    if (top < 0) {
      dom['compare-section'].scrollIntoView({ block: 'start', behavior: REDUCED.matches ? 'auto' : 'smooth' });
    }
    return true;
  }

  function comparePerson(member, side) {
    const country = statesByCode[member.country] || { name: member.country };
    return '<div class="compare-person compare-' + side + '">' +
      '<button type="button" class="compare-who" data-member="' + esc(member.id) + '">' +
        (window.Faces ? Faces.avatar(member, { size: 'lg', eager: true }) : '') +
        '<span class="compare-name">' + esc(member.name) + '</span>' +
      '</button>' +
      (member.party ? '<span class="compare-party">' + esc(member.party) + '</span>' : '') +
      '<span class="compare-group">' + (window.Groups ? Groups.swatch(member.group) : '') +
        '<span>' + esc(member.group) + '</span></span>' +
      '<span class="compare-country">' + esc(country.name) + '</span>' +
      (side === 'b' ? '<button type="button" class="compare-change">Change</button>' : '') +
    '</div>';
  }

  function plural(n, word) {
    return n.toLocaleString('en-GB') + ' ' + word + (n === 1 ? '' : 's');
  }

  function compareScoreHTML(result, a, b) {
    const n = function (x) { return x.toLocaleString('en-GB'); };
    if (!result.common) {
      return '<p class="compare-none">' + esc(a.name) + ' and ' + esc(b.name) + ' were not members ' +
        'of the Parliament at the same time: the records held here have no vote they could both ' +
        'cast.</p>';
    }
    if (!result.both) {
      return '<p class="compare-none">They sat together for ' + plural(result.common, 'vote') +
        ', but never both cast a vote in the same one.</p>';
    }
    const segment = function (kind, value) {
      return value ? '<span class="cb-' + kind + '" style="flex-grow:' + value + '"></span>' : '';
    };
    const key = function (kind, label, value) {
      return '<li><span class="cb-key cb-' + kind + '"></span>' + label + ' <strong>' + n(value) +
        '</strong></li>';
    };
    return '<p class="compare-figure"><strong>' + Compare.percent(result.agreement) + '</strong>' +
        '<span>voted the same way</span></p>' +
      '<p class="compare-sentence">In ' + n(result.same) + ' of the ' + plural(result.both, 'vote') +
        ' they both took part in.</p>' +
      '<div class="compare-bar" aria-hidden="true">' +
        segment('same', result.same) + segment('partly', result.partly) +
        segment('opposite', result.opposite) +
      '</div>' +
      '<ul class="compare-legend">' +
        key('same', 'Same vote', result.same) +
        key('partly', 'One abstained', result.partly) +
        key('opposite', 'Opposite votes', result.opposite) +
      '</ul>' +
      (result.onlyOne
        ? '<p class="compare-note">Not counted: ' + plural(result.onlyOne, 'vote') +
          ' where only one of them voted.</p>'
        : '');
  }

  function renderCompare() {
    const c = state.compare;
    if (!c) return;
    const a = c.a;
    const b = c.b;
    c.result = Compare.stats(a.votes, b.votes);
    dom['compare-title'].textContent = a.name + ' and ' + b.name + ': their votes compared';
    dom['compare-link'].setAttribute('data-copy', compareUrl(a.id, b.id));
    dom['compare-people'].innerHTML = comparePerson(a, 'a') +
      '<span class="compare-vs" aria-hidden="true">vs</span>' + comparePerson(b, 'b');
    if (window.Groups) Groups.loadLogos(dom['compare-people']);
    dom['compare-score'].innerHTML = compareScoreHTML(c.result, a, b);
    dom['compare-columns'].innerHTML = '<span></span><span>' + esc(surnameOf(a.name)) +
      '</span><span>' + esc(surnameOf(b.name)) + '</span>';
    dom['compare-list'].hidden = !c.result.common;
    renderCompareSubjects();
    renderCompareVotes();
  }

  function renderCompareSubjects() {
    const c = state.compare;
    const box = dom['compare-subjects'];
    if (!c || !box) return;
    const subjects = c.result && c.result.both
      ? Compare.bySubject(c.result.rows, function (id) {
          const record = bySourceId[id];
          return record ? record.topics : null;
        }, 3)
      : [];
    box.hidden = !subjects.length;
    if (!subjects.length) {
      box.innerHTML = '';
      return;
    }
    const FIRST = 8;
    const shown = c.allSubjects ? subjects : subjects.slice(0, FIRST);
    box.innerHTML = '<h3 class="compare-heading">By subject</h3>' +
      '<p class="compare-note">How often they voted the same way, on each subject both voted on. ' +
        'Pick one to list its votes.</p>' +
      '<ul class="compare-subject-list">' + shown.map(function (cell) {
        const share = Math.round(cell.agreement * 100);
        return '<li><button type="button" class="compare-subject" data-subject="' + esc(cell.subject) +
          '" aria-pressed="' + (c.subject === cell.subject) + '">' +
          '<span class="cs-name">' + esc(cell.subject) + '</span>' +
          '<span class="cs-bar" aria-hidden="true"><span style="width:' + share + '%"></span></span>' +
          '<span class="cs-value">' + Compare.percent(cell.agreement) + '</span>' +
          '<span class="cs-count">' + plural(cell.both, 'vote') + '</span>' +
        '</button></li>';
      }).join('') + '</ul>' +
      (subjects.length > FIRST
        ? '<button type="button" class="compare-more">' +
          (c.allSubjects ? 'Fewer subjects' : 'All ' + subjects.length + ' subjects') + '</button>'
        : '');
  }

  const COMPARE_PAGE = 300;
  const COMPARE_SHOW = [
    ['all', 'All', ''],
    ['same', 'Same', ' where they voted the same way'],
    ['differ', 'Different', ' where they voted differently'],
    ['opposite', 'Opposite', ' where one voted in favour and the other against']
  ];

  function compareShows(row, show) {
    if (show === 'same') return row.kind === 'same';
    if (show === 'differ') return row.kind === 'partly' || row.kind === 'opposite';
    if (show === 'opposite') return row.kind === 'opposite';
    return true;
  }

  function renderCompareVotes() {
    const c = state.compare;
    if (!c || !c.result) return;
    const filter = dom['compare-filter'].value.trim();
    const test = Finder.finder(filter, { strict: true });
    let waiting = 0;
    const base = c.result.rows.filter(function (row) {
      const record = bySourceId[row.id];
      if (!record) { waiting += 1; return false; }
      if (c.subject && (record.topics || []).indexOf(c.subject) === -1) return false;
      if (filter && !test(searchText(record))) return false;
      return true;
    });

    dom['compare-show'].innerHTML = COMPARE_SHOW.map(function (option) {
      const count = base.filter(function (row) { return compareShows(row, option[0]); }).length;
      return '<button type="button" data-show="' + option[0] + '" aria-pressed="' +
        (c.show === option[0]) + '">' + option[1] + ' <span class="compare-show-count">' +
        count.toLocaleString('en-GB') + '</span></button>';
    }).join('');

    const rows = base.filter(function (row) { return compareShows(row, c.show); });
    const said = (COMPARE_SHOW.find(function (option) { return option[0] === c.show; }) || COMPARE_SHOW[0])[2];
    dom['compare-count'].innerHTML = esc(plural(rows.length, 'vote') + said) +
      (c.subject ? ', on ' + esc(c.subject) +
        ' <button type="button" class="compare-clear-subject">Show every subject</button>' : '') +
      (filter ? ', matching “' + esc(filter) + '”' : '') +
      (waiting && loadingTerms.size ? ' · loading the previous Parliament’s votes…' : '');

    const a = c.a;
    const b = c.b;
    const pill = function (position, member) {
      const key = Compare.POSITIONS[position] || 'absent';
      return '<span class="cv-pill"><span class="vote-pill vote-' + key + '">' +
        '<span class="visually-hidden">' + esc(surnameOf(member.name)) + ': </span>' +
        esc(Panel.VOTE_LABEL[key]) + '</span></span>';
    };
    // Long lists come a few hundred at a time; the browser stays quick.
    const LIMIT = c.limit || COMPARE_PAGE;
    dom['compare-votes'].innerHTML = rows.slice(0, LIMIT).map(function (row) {
      const record = bySourceId[row.id];
      return '<li><button type="button" class="compare-vote cv-' + row.kind + '" data-id="' +
        esc(record.id) + '">' +
        '<span class="cv-title">' + esc(record.title) + '</span>' +
        '<span class="cv-meta">' + votedOn(record) + esc(Data.formatDate(record.date)) + ' · ' +
          '<span class="result result-' + esc(record.result) + '">' +
          esc(RESULT_LABEL[record.result] || record.result) + '</span>' +
          meantOn(POSITIONS[row.a], POSITIONS[row.meantA], surnameOf(a.name)) +
          meantOn(POSITIONS[row.b], POSITIONS[row.meantB], surnameOf(b.name)) + '</span>' +
        pill(row.a, a) + pill(row.b, b) +
        '</button></li>';
    }).join('') + (rows.length > LIMIT
      ? '<li class="compare-page"><button type="button" class="compare-more-votes">Show ' +
        Math.min(COMPARE_PAGE, rows.length - LIMIT).toLocaleString('en-GB') + ' more</button> ' +
        '<span>' + (rows.length - LIMIT).toLocaleString('en-GB') + ' older not shown yet</span></li>'
      : '') + (!rows.length && c.result.common
      ? '<li class="feed-empty">No vote here. Try “All”, or another subject.</li>'
      : '');
  }

  /* Choosing another member to compare with: back on the first one's record,
     the search open. */
  function changeCompare() {
    const c = state.compare;
    if (!c) return;
    const first = String(c.a.id);
    pickerAfterMember = true;
    if (c.from === first && backStack.length) closeScreen();
    else showMember(first);
  }

  function onCompareClick(event) {
    const c = state.compare;
    if (!c) return;
    const target = event.target;
    if (target.closest('#back-from-compare')) {
      closeScreen();
      return;
    }
    if (target.closest('.compare-change')) {
      changeCompare();
      return;
    }
    const person = target.closest('.compare-who');
    if (person) {
      showMember(person.getAttribute('data-member'));
      return;
    }
    const subject = target.closest('.compare-subject');
    if (subject) {
      const name = subject.getAttribute('data-subject');
      c.subject = c.subject === name ? null : name;
      c.limit = null;
      renderCompareSubjects();
      renderCompareVotes();
      return;
    }
    if (target.closest('.compare-clear-subject')) {
      c.subject = null;
      c.limit = null;
      renderCompareSubjects();
      renderCompareVotes();
      return;
    }
    if (target.closest('.compare-more-votes')) {
      const before = c.limit || COMPARE_PAGE;
      c.limit = before + COMPARE_PAGE;
      renderCompareVotes();
      // The button is rebuilt with the list; keyboard focus goes on to the
      // first of the votes it brought in.
      const next = dom['compare-votes'].querySelectorAll('.compare-vote')[before];
      if (next) next.focus({ preventScroll: true });
      return;
    }
    if (target.closest('.compare-more')) {
      c.allSubjects = !c.allSubjects;
      renderCompareSubjects();
      return;
    }
    const show = target.closest('[data-show]');
    if (show) {
      c.show = show.getAttribute('data-show');
      c.limit = null;
      renderCompareVotes();
      return;
    }
    const row = target.closest('.compare-vote');
    if (row) loadDecision(row.getAttribute('data-id'));
  }

  /* Every Parliament's votes, before a search or a filter answers.

     The earlier Parliament's votes sit in a file of their own, fetched when a
     reader unfolds it. A search did not fetch it, so "ukraine" answered with
     the sitting Parliament's 25 votes and said nothing about the ninth term's
     — under a line promising "this Parliament and the one before it". A search
     now fetches whatever is not loaded yet, and the list fills in when it
     arrives. */
  function loadEveryTerm() {
    (index.terms || []).forEach(function (row) {
      if (row.file && !loadedTerms.has(row.term)) {
        loadTerm(Number(row.term), row.file, { quiet: true });
      }
    });
  }

  function filtering() {
    return Boolean(state.query || state.from || state.until ||
      state.topics.length || state.countries.length || state.committees.length);
  }

  function setQuery(value) {
    state.query = String(value || '').trim();
    state.asking = filtering();
    state.shown = PAGE;
    everyMember = false;
    if (state.query) loadEveryTerm();
    renderFeed();
    renderMepResults();
    syncSoon();
    if (state.query && !membersKnown) {
      needMembers().then(function () {
        if (!state.query) return;
        renderFeed();
        renderMepResults();
      });
    }
  }

  // Ask for something as if it had been typed: a word the page suggested.
  function ask(text) {
    dom['search-input'].value = text;
    setQuery(text);
  }

  /* On one column the search sits under the map, with what it finds under it
     again: off the bottom of the screen, or behind the keyboard. So as
     somebody starts to type, the box goes to the top. */
  function liftSearch() {
    if (!ONE_COLUMN.matches) return;
    const box = dom['search-input'].closest('.search');
    const top = box.getBoundingClientRect().top;
    // At once: a page still gliding when the next letter comes stops halfway.
    if (top < 0 || top > 60) box.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  /* The header's own way to the box. What is open stays open, and what was
     typed is selected, so the next word replaces it. */
  if (document.getElementById('header-search')) {
    document.getElementById('header-search').addEventListener('click', function () {
      dom['search-input'].focus({ preventScroll: true });
      dom['search-input'].select();
      liftSearch();
    });
  }

  /* ------------------------------------------------------- plenary sessions */

  /* The Parliament is sitting today, or it is not. A session runs several days
     and the site has no way of knowing whether the chamber is in the room at
     this minute, so "ongoing" means the day falls inside the session — which is
     what a reader means when they ask whether the plenary is happening. */
  function ongoingSession() {
    const today = new Date().toISOString().slice(0, 10);
    return (calendar.sessions || []).find(function (session) {
      return session.start <= today && today <= session.end;
    }) || null;
  }

  function isOngoing(session) {
    const now = ongoingSession();
    return Boolean(session && now && session.start === now.start);
  }

  function renderPlenary() {
    const today = new Date().toISOString().slice(0, 10);
    const sessions = calendar.sessions || [];
    const past = sessions.filter(function (session) { return session.end < today; });
    const now = ongoingSession();
    // A session that has begun is not the next one, it is this one.
    const next = sessions.filter(function (session) {
      return session.end >= today && (!now || session.start !== now.start);
    })[0];

    if (now) {
      setHeaderPlenary(
        'Plenary sitting now · ' + sessionLabel(now),
        'Sitting now · ' + sessionRange(now, true)
      );
      return;
    }

    if (past.length) {
      const last = past[past.length - 1];
      setHeaderPlenary(
        'Last plenary ' + sessionLabel(last) + (next ? ' · next ' + sessionLabel(next) : ''),
        // On a phone it shares one line with two links. The last plenary heads
        // the list of votes anyway, so what is said here is the next one.
        next ? 'Next plenary ' + sessionRange(next, true) : 'Plenary ' + sessionRange(last)
      );
      return;
    }

    // No calendar imported yet: say what the records themselves show.
    const latest = index.decisions
      .filter(function (item) { return item.body === 'parliament'; })
      .map(function (item) { return item.date; })
      .sort()
      .pop();
    setHeaderPlenary(latest ? 'Latest sitting on record ' + Data.formatDate(latest) : '');
    dom['header-plenary'].title = 'Plenary calendar not imported yet — run npm run sessions.';
  }

  /* The header line comes in two lengths and the screen picks one. Both are
     kept on the element, so a rotation or a resize swaps them without the
     calendar being read again. */
  const narrowHeader = window.matchMedia('(max-width: 40rem)');

  function setHeaderPlenary(full, short) {
    const node = dom['header-plenary'];
    if (!node) return;
    node.dataset.full = full || '';
    node.dataset.short = short || full || '';
    applyHeaderPlenary();
  }

  function applyHeaderPlenary() {
    const node = dom['header-plenary'];
    if (!node || node.dataset.full === undefined) return;
    node.textContent = narrowHeader.matches ? node.dataset.short : node.dataset.full;
  }

  if (narrowHeader.addEventListener) {
    narrowHeader.addEventListener('change', applyHeaderPlenary);
  } else if (narrowHeader.addListener) {
    narrowHeader.addListener(applyHeaderPlenary);   // Safari before 14
  }

  function sessionLabel(session) {
    return sessionRange(session) + (session.location ? ', ' + session.location : '');
  }

  /* ------------------------------------------------------------ the feed */

  const RESULT_LABEL = {
    adopted: 'Adopted',
    rejected: 'Rejected',
    blocked: 'Not adopted',
    recorded: 'Recorded'
  };

  /* Votes belong to sittings, and sittings belong to plenary sessions. Grouping
     them that way is how the Parliament's own week is shaped, and it keeps the
     landing page to a handful of lines instead of a wall of votes. */
  /* Which Parliament a date belongs to. The index carries the terms it holds,
     each with the day it first sat (from data/reference/terms.json, which the
     calendar refresh extends after an election), so the page needs no table of
     its own and cannot disagree with the minutes a record cites. */
  let termRows = null;
  function terms() {
    if (!termRows || termRows.source !== index) {
      const rows = ((index && index.terms) || []).map(function (row) {
        return { term: row.term, from: row.start || row.from, label: row.label, span: row.span };
      }).sort(function (a, b) { return a.from < b.from ? 1 : -1; });
      rows.source = index;
      termRows = rows;
    }
    return termRows;
  }

  function termFor(date) {
    const rows = terms();
    return rows.find(function (term) { return date >= term.from; }) || rows[rows.length - 1] ||
      { term: 0, from: '', label: '', span: '' };
  }

  function sessionFor(date) {
    const found = (calendar.sessions || []).find(function (session) {
      return session.start <= date && date <= session.end;
    });
    if (found) return { key: found.start, session: found };
    return { key: date.slice(0, 7), session: null };
  }

  function sessionLabelFor(group) {
    if (group.session) {
      return (group.session.location ? group.session.location + ' · ' : '') +
        sessionRange(group.session);
    }
    const date = new Date(group.key + '-01T00:00:00Z');
    return date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  // Made once: making one is slow, and every fold of the list has its dates.
  const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'UTC' });
  const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const DAY_MONTH_YEAR = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
  });

  function sessionRange(session, yearless) {
    const start = new Date(session.start + 'T00:00:00Z');
    const end = new Date(session.end + 'T00:00:00Z');
    const sameMonth = session.start.slice(0, 7) === session.end.slice(0, 7);
    const last = (yearless ? DAY_MONTH : DAY_MONTH_YEAR).format(end);
    // A session of one day is that day, not "27–27 Jan".
    return session.start === session.end ? last
      : (sameMonth ? DAY : DAY_MONTH).format(start) + '–' + last;
  }

  function renderFeed() {
    // Reading one vote should not mean scrolling past every other one. The list
    // steps aside while a vote or a member is open, and comes back the moment
    // you search or ask for all votes again.
    const listed = browsing();
    dom['session-list'].hidden = !listed;
    document.querySelector('.tracker-filters').hidden = !listed || !manyBodies;
    document.getElementById('intro').hidden = Boolean(state.decision || state.member || state.compare);
    if (!listed) {
      dom['search-status'].hidden = true;
      return;
    }

    const inside = function (item) {
      return (state.filter === 'all' || item.body === state.filter) && withinFilters(item);
    };
    if (filtering()) {
      renderAnswer(inside);
      return;
    }
    dom['search-status'].hidden = true;
    const items = index.decisions.filter(inside);

    const groups = [];
    const byKey = {};
    items.forEach(function (item) {
      const where = sessionFor(item.date);
      if (!byKey[where.key]) {
        byKey[where.key] = { key: where.key, session: where.session, items: [] };
        groups.push(byKey[where.key]);
      }
      byKey[where.key].items.push(item);
    });
    groups.sort(function (a, b) { return a.key < b.key ? 1 : -1; });

    if (!groups.length) {
      dom['session-list'].innerHTML = '<p class="feed-empty">No votes recorded yet.</p>';
      return;
    }

    // Landing folded is the point: the page opens on the search box, and the
    // session headers say what is behind them. A search opens what it found.
    /* The current year opens by itself; every earlier one waits to be asked.

       Somebody arriving wants this year's votes, and making them open the
       newest session before they can read anything is a click charged for the
       obvious. Everything older is still one press away, which is what the
       folds are for.

       "The current year" is the year of the newest vote held, not the year on
       the clock. That way it follows the data: when 2027 arrives and the first
       votes of it are imported, they are the ones that open, with no date
       written into this file to go stale. And a site serving an old checkout
       opens its own newest year rather than an empty one. */
    const newestYear = (index.decisions[0] && index.decisions[0].date || '').slice(0, 4);

    /* Three levels, each one a press: a year, the plenaries in it, the votes
       in one of those.

       A plenary week is four days and can be two hundred votes, and a year is
       a dozen of those. Opening a year straight onto its votes buries the
       thing the reader is choosing between — which week — under the thing they
       have not chosen yet. So a year opens onto its plenaries and stops there,
       and a plenary is what opens onto votes.

       The current year is open on landing, because that is the one somebody
       came for, and so is its latest plenary: the votes just taken are what
       most visitors want, and a first screen of shut folds showed none. The
       other plenaries are listed shut. A reader who folds the latest one
       keeps it folded until they unfold it again. */
    const newestSession = index.decisions[0] ? sessionFor(index.decisions[0].date).key : null;
    const sessionHtml = function (group) {
      const open = state.unfolded || unfoldedSessions.has(group.key) ||
        (group.key === newestSession && !foldedSessions.has(group.key));
      const current = state.decision && group.items.some(function (item) {
        return item.id === state.decision.id;
      });
      const showing = open || current;

      /* A plenary that is shut builds no cards.

         Every one of them used to, open or not: landing on the site put 770
         card buttons into the page and unfolding the earlier Parliament put
         3,752 there, almost all of them inside folds nobody had opened. The
         browser laid out, styled and kept all of it, which is what made
         scrolling and every re-render cost what they did.

         A shut plenary now gets an empty list that fills itself the moment it
         is opened. Searching is unaffected: a search opens what it matches, so
         the cards are built for the matches and for nothing else. */
      cardsByKey[group.key] = group.items;
      return '<details class="session" data-session="' + esc(group.key) + '"' +
        (showing ? ' open' : '') + '>' +
        '<summary>' +
          '<span class="session-label">' + esc(sessionLabelFor(group)) + '</span>' +
          (isOngoing(group.session)
            ? '<span class="session-now">Ongoing</span>' : '') +
          '<span class="session-count">' + group.items.length + ' vote' +
            (group.items.length === 1 ? '' : 's') + '</span>' +
        '</summary>' +
        '<ul class="decision-list"' + (showing ? '' : ' data-unbuilt="' + esc(group.key) + '"') + '>' +
          // The day, on every card: a plenary is four days. (This was
          // map(decisionCard), which passed each card's position as the flag
          // and so dated every card but the first.)
          (showing ? group.items.map(function (item) { return decisionCard(item, true); }).join('') : '') +
        '</ul>' +
        '</details>';
    };

    /* The years of one Parliament, newest first, each holding its plenaries. */
    const yearsOf = function (sessions) {
      const years = [];
      const byYear = {};
      sessions.forEach(function (group) {
        const year = group.items[0].date.slice(0, 4);
        if (!byYear[year]) {
          byYear[year] = { year: year, groups: [], votes: 0 };
          years.push(byYear[year]);
        }
        byYear[year].groups.push(group);
        byYear[year].votes += group.items.length;
      });
      years.sort(function (a, b) { return a.year < b.year ? 1 : -1; });
      return years;
    };

    const yearHtml = function (row) {
      const key = 'year-' + row.year;
      const holds = state.decision && row.groups.some(function (group) {
        return group.items.some(function (item) { return item.id === state.decision.id; });
      });
      const open = state.unfolded || unfoldedSessions.has(key) || holds ||
        (row.year === newestYear && !foldedSessions.has(key));
      return '<details class="year" data-session="' + esc(key) + '"' +
        (open ? ' open' : '') + '>' +
        '<summary>' +
          '<span class="year-label">' + esc(row.year) + '</span>' +
          '<span class="year-count">' + row.groups.length + ' plenar' +
            (row.groups.length === 1 ? 'y' : 'ies') + ' · ' +
            row.votes.toLocaleString('en-GB') + ' vote' +
            (row.votes === 1 ? '' : 's') + '</span>' +
        '</summary>' +
        '<div class="year-sessions">' + row.groups.map(sessionHtml).join('') + '</div>' +
        '</details>';
    };

    /* Sessions belong to a Parliament, and an earlier Parliament is a
       different subject: those members are gone, those seats were apportioned
       differently, and a reader who came for how their MEP voted did not come
       for 2019. So the sitting Parliament's sessions stand where they always
       have, at the top of the list and unwrapped, and every earlier one is
       behind a fold of its own that opens on request.

       The fold is never in the way of a search: a search bypasses this branch
       entirely and answers with one flat list across every term. */
    const byTerm = [];
    const termKeys = {};
    groups.forEach(function (group) {
      const term = termFor(group.items[0].date);
      if (!termKeys[term.term]) {
        termKeys[term.term] = { term: term, groups: [], votes: 0 };
        byTerm.push(termKeys[term.term]);
      }
      termKeys[term.term].groups.push(group);
      termKeys[term.term].votes += group.items.length;
    });
    byTerm.sort(function (a, b) { return b.term.term - a.term.term; });

    const latest = byTerm.length ? byTerm[0].term.term : 0;

    /* A term whose index has not been fetched has no groups to show, but the
       manifest in index.json says it exists and how many votes are in it. It
       gets a fold of the same shape, empty, which fills itself when opened —
       so the reader sees what is available before paying to load it. */
    (index.terms || []).forEach(function (row) {
      if (!row.file || loadedTerms.has(row.term)) return;
      if (termKeys[row.term]) return;
      byTerm.push({
        term: { term: row.term, label: row.label, span: row.span },
        groups: [],
        votes: row.votes,
        pending: row.file
      });
    });
    byTerm.sort(function (a, b) { return b.term.term - a.term.term; });

    dom['session-list'].innerHTML =
      '<p class="session-tools"><button type="button" id="unfold-all" aria-expanded="' +
      (state.unfolded ? 'true' : 'false') + '">' +
      (state.unfolded ? 'Fold all sessions' : 'Unfold all sessions') + '</button></p>' +
      byTerm.map(function (row) {
        const sessions = yearsOf(row.groups).map(yearHtml).join('');
        if (row.term.term === latest) return sessions;

        const key = 'term-' + row.term.term;
        const holds = state.decision && row.groups.some(function (group) {
          return group.items.some(function (item) { return item.id === state.decision.id; });
        });
        const open = state.unfolded || unfoldedSessions.has(key) || holds;
        const inside = row.pending
          ? '<p class="term-loading">Loading the votes of that Parliament…</p>'
          : sessions;
        return '<details class="term" data-session="' + esc(key) + '"' +
          (row.pending ? ' data-term-file="' + esc(row.pending) + '"' +
            ' data-term="' + esc(String(row.term.term)) + '"' : '') +
          (open ? ' open' : '') + '>' +
          '<summary>' +
            '<span class="term-label">' + esc(row.term.label) + '</span>' +
            '<span class="term-span">' + esc(row.term.span) + '</span>' +
            '<span class="session-count">' + row.votes.toLocaleString('en-GB') + ' vote' +
              (row.votes === 1 ? '' : 's') + '</span>' +
          '</summary>' +
          '<div class="term-sessions">' + inside + '</div>' +
          '</details>';
      }).join('');
  }

  /* The answer to a question, typed or ticked or both, in words as well as in
     the list. It comes back flat rather than unfolding every session it
     touches: votes whose title says it, then those that only mention it, the
     newest first in each.

     Fifty at a time, and a button for the next fifty. It used to stop at fifty
     and tell the reader to narrow the search, which is a fine suggestion and a
     poor wall: "ukraine" matches more votes than that across two Parliaments,
     and every one of them is a real answer. */
  function renderAnswer(inside) {
    const found = state.query ? answer()
      : { named: index.decisions, mentioned: [], near: { people: [], words: [] },
          waiting: loadingTerms.size > 0 };
    const named = found.named.filter(inside);
    const mentioned = found.mentioned.filter(inside);
    const items = named.concat(mentioned);
    const without = found.named.length + found.mentioned.length - items.length;
    const asked = state.query ? '“' + state.query + '”' : '';
    const what = [asked, filtersOn() ? 'your filters' : ''].filter(Boolean).join(' and ');

    const status = dom['search-status'];
    const also = Finder.also(state.query);
    let said;
    if (items.length) {
      said = plural(items.length, 'vote') + (items.length === 1 ? ' matches ' : ' match ') + what +
        (also.length ? ' · also searched: ' + (also.length > 4
          ? also.slice(0, 3).join(', ') + ' and ' + (also.length - 3) + ' more' : also.join(', ')) : '') +
        (found.waiting ? ' · still loading the previous Parliament’s votes…' : '');
    } else if (found.waiting) {
      said = 'Searching…';
    } else if (found.somebody && !filtersOn()) {
      said = 'No vote mentions ' + asked + '.';
    } else if (without || !state.query) {
      said = 'No vote matches ' + what + '.';
    } else {
      said = 'Nothing found for ' + what + '.';
    }
    status.hidden = false;
    // Said again only when it changes: a screen reader reads it out.
    if (status.textContent !== said) status.textContent = said;

    if (!items.length) {
      dom['session-list'].innerHTML = found.waiting ? '' : emptyAnswer(found, without);
      return;
    }
    const cards = function (list) {
      return list.length ? '<ul class="decision-list">' + list.map(function (item) {
        return decisionCard(item, true);
      }).join('') + '</ul>' : '';
    };
    const shown = items.slice(0, state.shown);
    const rest = shown.slice(named.length);
    dom['session-list'].innerHTML = cards(shown.slice(0, named.length)) +
      (rest.length && named.length
        ? '<h3 class="feed-part">' + mentioned.length.toLocaleString('en-GB') + ' more ' +
          (mentioned.length === 1 ? 'mentions' : 'mention') + ' it in the text</h3>'
        : '') +
      cards(rest) +
      (items.length > shown.length
        ? '<p class="feed-more"><button type="button" id="show-more">Show ' +
          Math.min(PAGE, items.length - shown.length) + ' more</button>' +
          '<span>' + shown.length + ' of ' + items.length.toLocaleString('en-GB') + '</span></p>'
        : '');
  }

  /* Nothing to list: say what would help. The filters, where they are what
     hides it; the word that was probably meant, where one is close; and what
     can be typed here at all. */
  function emptyAnswer(found, without) {
    if (without && filtersOn()) {
      return '<p class="feed-empty">' + (state.query
        ? plural(without, 'vote') + (without === 1 ? ' matches' : ' match') + ' without your filters. ' : '') +
        '<button type="button" class="link-button" data-unfilter>Clear the filters</button></p>';
    }
    if (found.somebody) return '';
    const words = found.near.words.map(function (word) {
      return '<button type="button" class="link-button" data-ask="' + esc(word) + '">' + esc(word) + '</button>';
    });
    return (words.length
      ? '<p class="feed-empty feed-near">Did you mean ' + words.join(words.length === 2 ? ' or ' : ', ') + '?</p>'
      : '') +
      (words.length || found.near.people.length ? ''
        : '<p class="feed-empty">Try an MEP’s name, a country, a word from the title of a vote, ' +
          'or a reference such as 2023/0212(COD).</p>');
  }

  /* Does this country sit in the Parliament the map describes? A former member
     state is in statesByCode so its members can be named, and carries no seats
     precisely so that nothing counts it as sitting. */
  function seated(code) {
    const state = statesByCode[code];
    return !!(state && state.seats);
  }

  /* Did it take part in this vote? The United Kingdom is grey on the map for
     every vote since January 2020 and has to be coloured on the ones before,
     where 73 of its members were voting — a map calling that "did not vote"
     while the list beneath it names them voting is the site contradicting
     itself. */
  function votedHere(decision, code) {
    const here = decision && decision.countries && decision.countries[code];
    return !!(here && (here.meps || []).length);
  }

  /* What it took, where more in favour than against was not enough. Most votes
     are won by whoever has more of the votes cast and their cards say nothing
     of it; "Rejected" beside 291 for and 276 against needs explaining. */
  function neededOn(item) {
    return item.needs ? '<span class="card-rule">' + esc(item.needs) + ' needed</span>' : '';
  }

  /* What the vote asks for, in the text's own sentences.

     Three operative paragraphs lifted whole out of the text that was voted —
     "Calls on Member States to maintain their ports open to NGO vessels" —
     with their number and closing semicolon taken off and nothing else
     touched. The document they came from is named and linked beside them, with
     the numbers, so a reader can check every word against it.

     It says whose words they are, in the open, because a reader arriving at
     three tidy bullets under a heading has every reason to assume a person or
     a machine wrote them for this site. Neither did. */
  function asksBlock(decision) {
    const asks = decision.whatItMeans || [];
    if (!asks.length) return '';
    const from = decision.whatItMeansFrom || {};
    const cite = from.url
      ? '<a href="' + esc(from.url) + '" rel="noopener noreferrer">' +
          esc(from.reference || 'the text') + '</a>'
      : esc(from.reference || 'the text');
    const said = Voted.quoted(asks, from, decision.aside);
    return '<p class="asks-head">' + said.head + '</p>' +
      '<ul class="asks-list">' +
        asks.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') +
      '</ul>' +
      '<p class="asks-note">Quoted from ' + cite + (said.where ? ', ' + said.where : '') +
        '. Each is a whole paragraph, word for word; the text says more than these lines.</p>';
  }

  /* The cost layer is data-driven: it appears when a decision carries sourced
     figures and stays out of the way when it does not. */
  function hasImpact(decision) {
    return Object.keys(decision.countries).some(function (code) {
      const impact = decision.countries[code].impact;
      return impact && typeof impact.value === 'number';
    });
  }

  /* Title first, then a single line of labels.

     It used to open on a badge reading PARLIAMENT, which is true of all 3,586
     votes here and so tells a reader nothing, in the loudest style on the
     card; and it printed the date twice, once under the badge and again at the
     foot, on a list already grouped under the date. Four rows where two say
     more. The subject is what somebody is scanning for, so the subject goes
     first and everything that qualifies it sits on one line beneath. */
  /* How the House split, drawn: a bar in the vote's own colours and the three
     numbers beside it. A list of titles says what was voted on; this says how
     it went at a glance, before the vote is opened — which is what a reader
     scanning a plenary of forty votes is looking for. The numbers are the
     record's own, counted from its ballots by scripts/build-index.mjs. */
  function tallyRow(item) {
    const t = item.tally;
    if (!t || !(t[0] + t[1] + t[2])) return '';
    const said = t[0] + ' in favour, ' + t[1] + ' against, ' + t[2] + ' abstained';
    const segment = function (kind, n) {
      return n ? '<span class="tally-' + kind + '" style="flex-grow:' + n + '"></span>' : '';
    };
    return '<span class="card-tally">' +
      '<span class="tally-bar" aria-hidden="true">' +
        segment('for', t[0]) + segment('against', t[1]) + segment('abstain', t[2]) +
      '</span>' +
      '<span class="tally-figures" aria-hidden="true">' +
        '<span class="tf-for">' + t[0] + '</span>' +
        '<span class="tf-against">' + t[1] + '</span>' +
        '<span class="tf-abstain">' + t[2] + '</span>' +
      '</span>' +
      '<span class="visually-hidden">' + said + '.</span>' +
    '</span>';
  }

  /* The landing panel: the latest plenary at a glance — where and when, and
     how many votes were adopted and rejected. A vote whose result is not the
     text's own fate (a motion to reject, an amendment, a referral) is counted
     apart, so the counts are decisions on texts and nothing else. */
  function latestPlenary() {
    const newest = index && index.decisions[0];
    if (!newest) return '';
    const where = sessionFor(newest.date);
    const items = index.decisions.filter(function (item) {
      return sessionFor(item.date).key === where.key;
    }).slice().reverse();
    const counted = { adopted: 0, rejected: 0, aside: 0 };
    items.forEach(function (item) {
      if (item.aside) counted.aside += 1;
      else if (item.result === 'adopted') counted.adopted += 1;
      else if (item.result === 'rejected') counted.rejected += 1;
    });
    const label = sessionLabelFor({ key: where.key, session: where.session, items: items });
    return '<p class="latest-where">' + esc(label) + '</p>' +
      '<p class="latest-stats">' +
        '<span><strong>' + items.length + '</strong> votes</span>' +
        '<span class="latest-adopted"><strong>' + counted.adopted + '</strong> adopted</span>' +
        '<span class="latest-rejected"><strong>' + counted.rejected + '</strong> rejected</span>' +
        (counted.aside ? '<span class="latest-aside"><strong>' + counted.aside +
          '</strong> on amendments or procedure</span>' : '') +
      '</p>';
  }

  function decisionCard(item, withDate) {
    const current = state.decision && item.id === state.decision.id;
    return '<li>' +
      '<button type="button" class="decision-card' + (current ? ' is-current' : '') + '"' +
      ' data-id="' + esc(item.id) + '"' + (current ? ' aria-current="true"' : '') + '>' +
        '<span class="card-title" title="' + esc(item.title) + '">' +
          esc(item.title) + '</span>' +
        tallyRow(item) +
        '<span class="card-meta">' +
          // The institution only earns a word when it is not the one every
          // other card names.
          (item.body && item.body !== 'parliament'
            ? '<span class="chip chip-body">' + esc(shortBody(item.body)) + '</span>' : '') +
          cardChips(item) +
          // What was voted, where the result is not the text's own fate or
          // where another card that day has the same title.
          (Voted.words(item)
            ? '<span class="chip chip-type' + (item.aside ? ' chip-aside' : '') + '">' +
                esc(Voted.words(item)) + '</span>'
            : '') +
          '<span class="chip chip-result chip-' + esc(item.result) + '">' +
            esc(RESULT_LABEL[item.result] || item.result) + '</span>' +
          neededOn(item) +
          (withDate
            ? '<time class="card-when" datetime="' + esc(item.date) + '">' +
                esc(Data.formatDate(item.date)) + '</time>'
            : '') +
        '</span>' +
      '</button></li>';
  }

  /* The committee that wrote the text, as a chip under the title.

     This is the Parliament's own answer to "what is this about": it chose the
     committee, and Environment or Civil Liberties or Budgets tells a reader
     more in two words than the title's first line does. The subject vocabulary
     the Parliament tags documents with — EuroVoc — would say "Gender equality"
     instead, and it publishes the tags but not the words for them, so this is
     what can be shown without taking data from somewhere it did not come from.

     A text with no committee simply has no chip. Nothing is guessed. */
  function cardChips(item) {
    const chips = [];

    /* What the vote is about, first, because that is what a reader is
       scanning for: Ukraine, Migration, Public health. It is read from the
       title the Parliament gave the text, so it says only what the title
       says. */
    (item.topics || []).forEach(function (topic) {
      chips.push('<span class="chip chip-topic">' + esc(topic) + '</span>');
    });

    /* Then who wrote it, where the portal named a committee — unless it would
       say what the subject already said. A card reading "Trade  Trade", or
       "Transport  Transport", spends a second chip telling a reader nothing:
       the committee on transport writes about transport, so its name only
       earns the space when it adds something the subject did not. */
    const committee = item.committee;
    if (committee && committee.code) {
      const full = committee.label || committee.code;
      const short = committee.short || full;
      const said = (item.topics || []).map(function (topic) { return topic.toLowerCase(); });
      const echoes = said.some(function (topic) {
        const name = short.toLowerCase();
        return topic === name || topic.indexOf(name) !== -1 || name.indexOf(topic) !== -1;
      });
      if (!echoes) {
        chips.push('<span class="chip chip-quiet" title="' +
          esc('Committee on ' + full) + '">' + esc(short) + '</span>');
      }
    }

    if (item.rollCalls > 1) {
      chips.push('<span class="chip chip-quiet">' + item.rollCalls + ' roll-calls</span>');
    }

    return chips.join('');
  }

  function shortBody(body) {
    return { parliament: 'Parliament', council: 'Council', commission: 'Commission' }[body] || body;
  }

/* ------------------------------------------------------------- the filters */

  /* The three lists a reader can narrow by, counted over everything currently
     loaded — which grows when an earlier Parliament is opened, so the numbers
     follow what is actually searchable rather than promising votes that have
     not been fetched. */
  const FACETS = {
    countries: { list: 'filter-countries', search: 'filter-country-search' },
    topics: { list: 'filter-topics', search: 'filter-topic-search' },
    committees: { list: 'filter-committees', search: 'filter-committee-search' }
  };

  const SHOWN = 5;   // as many as fit before a list stops being scannable

  function isPlace(name) {
    const places = (index && index.metadata && index.metadata.places) || [];
    return places.indexOf(name) !== -1;
  }

  function facetCounts(facet) {
    const counts = new Map();
    const labels = new Map();
    index.decisions.forEach(function (item) {
      if (facet === 'committees') {
        const committee = item.committee;
        if (!committee || !committee.code) return;
        counts.set(committee.code, (counts.get(committee.code) || 0) + 1);
        // Newest first, so a committee that changed its name goes by the new one.
        if (!labels.has(committee.code)) {
          labels.set(committee.code, (committee.label || committee.code) + ' (' + committee.code + ')');
        }
        return;
      }
      (item.topics || []).forEach(function (topic) {
        const place = isPlace(topic);
        if ((facet === 'countries') !== place) return;
        counts.set(topic, (counts.get(topic) || 0) + 1);
        labels.set(topic, topic);
      });
    });
    return [...counts.entries()]
      .sort(function (a, b) { return b[1] - a[1] || a[0].localeCompare(b[0]); })
      .map(function (row) { return { value: row[0], count: row[1], label: labels.get(row[0]) }; });
  }

  /* The panel edits its own copy and writes nothing until Apply is pressed:
     ticking six boxes should not redraw the list six times underneath. */
  let draft = { from: '', until: '', topics: [], countries: [], committees: [] };
  const expanded = {};

  function paintFacet(facet) {
    const wiring = FACETS[facet];
    const box = document.getElementById(wiring.list);
    if (!box) return;

    const needle = String((document.getElementById(wiring.search) || {}).value || '').trim();
    const test = Finder.finder(needle, { anywhere: true });
    const rows = facetCounts(facet).filter(function (row) {
      return !needle || test(Finder.fold(row.label));
    });

    if (!rows.length) {
      box.innerHTML = '<p class="filter-empty">Nothing matches that.</p>';
      return;
    }

    // A search shows everything it found; otherwise the long tail waits behind
    // one press, because five is as many as a reader takes in at a glance.
    const open = expanded[facet] || needle;
    const shown = open ? rows : rows.slice(0, SHOWN);
    const hidden = rows.length - shown.length;

    box.innerHTML = shown.map(function (row) {
      const id = 'facet-' + facet + '-' + row.value.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
      return '<label class="filter-topic" for="' + id + '">' +
        '<input type="checkbox" id="' + id + '" value="' + esc(row.value) + '"' +
        (draft[facet].indexOf(row.value) !== -1 ? ' checked' : '') + '>' +
        '<span class="filter-topic-name">' + esc(row.label) + '</span>' +
        '<span class="filter-topic-count">' + row.count + '</span>' +
        '</label>';
    }).join('') +
      (hidden > 0
        ? '<button type="button" class="filter-more" data-more="' + facet + '">Show ' +
            hidden + ' more</button>'
        : (open && !needle && rows.length > SHOWN
            ? '<button type="button" class="filter-more" data-more="' + facet + '">Show fewer</button>'
            : ''));
  }

  function paintFilters() {
    Object.keys(FACETS).forEach(paintFacet);
  }

  function openFilters() {
    const panel = document.getElementById('filter-panel');
    if (!panel) return;
    draft = {
      from: state.from, until: state.until,
      topics: state.topics.slice(),
      countries: state.countries.slice(),
      committees: state.committees.slice()
    };
    document.getElementById('filter-from').value = draft.from;
    document.getElementById('filter-until').value = draft.until;
    Object.keys(FACETS).forEach(function (facet) {
      const search = document.getElementById(FACETS[facet].search);
      if (search) search.value = '';
      expanded[facet] = false;
    });
    paintFilters();
    if (typeof panel.showModal === 'function') panel.showModal();
    else panel.setAttribute('open', '');
  }

  function closeFilters() {
    const panel = document.getElementById('filter-panel');
    if (!panel) return;
    if (typeof panel.close === 'function' && panel.open) panel.close();
    else panel.removeAttribute('open');
  }

  function applyFilters() {
    state.from = document.getElementById('filter-from').value || '';
    state.until = document.getElementById('filter-until').value || '';
    state.topics = draft.topics.slice();
    state.countries = draft.countries.slice();
    state.committees = draft.committees.slice();
    showFilterCount();
    closeFilters();
    state.shown = PAGE;
    state.asking = filtering();
    if (filtering()) loadEveryTerm();
    renderFeed();
    renderMepResults();
    syncSoon();
  }

  function clearFilters() {
    state.from = '';
    state.until = '';
    state.topics = [];
    state.countries = [];
    state.committees = [];
    showFilterCount();
    renderFeed();
    renderMepResults();
    syncSoon();
  }

  function showFilterCount() {
    const badge = document.getElementById('filter-count');
    const clear = document.getElementById('filter-clear');
    const many = state.topics.length + state.countries.length + state.committees.length +
      (state.from || state.until ? 1 : 0);
    if (badge) {
      badge.hidden = !many;
      badge.textContent = many;
    }
    if (clear) clear.hidden = !filtersOn();
  }

  /* The quick ranges, as dates rather than as a mode, so they land in the two
     boxes a reader can then adjust. */
  function presetRange(which) {
    const today = new Date();
    const iso = function (date) { return date.toISOString().slice(0, 10); };
    if (which === 'term') {
      const term = terms()[0];
      return { from: (term && term.from) || '2024-07-16', until: iso(today) };
    }
    if (which === 'year') {
      return { from: today.getFullYear() + '-01-01', until: iso(today) };
    }
    return { from: iso(new Date(today.getTime() - 30 * 86400000)), until: iso(today) };
  }

  function wireFilters() {
    const open = document.getElementById('filter-open');
    if (!open) return;
    open.addEventListener('click', openFilters);

    const close = document.getElementById('filter-close');
    if (close) close.addEventListener('click', closeFilters);

    const clear = document.getElementById('filter-clear');
    if (clear) clear.addEventListener('click', clearFilters);

    const reset = document.getElementById('filter-reset');
    if (reset) reset.addEventListener('click', function () {
      draft = { from: '', until: '', topics: [], countries: [], committees: [] };
      document.getElementById('filter-from').value = '';
      document.getElementById('filter-until').value = '';
      paintFilters();
    });

    const form = document.getElementById('filter-form');
    if (form) form.addEventListener('submit', function (event) {
      event.preventDefault();
      applyFilters();
    });

    Object.keys(FACETS).forEach(function (facet) {
      const search = document.getElementById(FACETS[facet].search);
      if (search) search.addEventListener('input', function () { paintFacet(facet); });

      const list = document.getElementById(FACETS[facet].list);
      if (!list) return;

      list.addEventListener('change', function (event) {
        const box = event.target;
        if (!box || box.type !== 'checkbox') return;
        const at = draft[facet].indexOf(box.value);
        if (box.checked && at === -1) draft[facet].push(box.value);
        if (!box.checked && at !== -1) draft[facet].splice(at, 1);
      });

      list.addEventListener('click', function (event) {
        const button = event.target.closest && event.target.closest('[data-more]');
        if (!button) return;
        expanded[facet] = !expanded[facet];
        paintFacet(facet);
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-range]'), function (button) {
      button.addEventListener('click', function () {
        const range = presetRange(button.getAttribute('data-range'));
        document.getElementById('filter-from').value = range.from;
        document.getElementById('filter-until').value = range.until;
      });
    });
  }

  function setFilter(filter) {
    state.filter = filter;
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-filter') === filter));
    });
    renderFeed();
  }

  /* ---------------------------------------------------------------- painting */

  function paint() {
    const decision = state.decision;
    if (!map) return;

    if (!decision) {
      // No vote open: the Union itself is the subject.
      map.paint(function (code) {
        return seated(code)
          ? { className: 'layer-neutral', label: 'member state of the European Union' }
          : null;
      }, function (code) {
        const item = statesByCode[code];
        // A former member state has no seats and no memberships to report: it
        // is on the map because it was in the Parliament, not because it is.
        if (!item || !item.seats) return '';
        const inside = ['euro', 'schengen', 'nato'].filter(function (key) {
          return ((item.memberships || {})[key] || {}).member;
        });
        return '<span>' + item.seats + ' MEPs' +
          (inside.length ? ' · ' + inside.map(function (key) {
            return { euro: 'euro', schengen: 'Schengen', nato: 'NATO' }[key];
          }).join(' · ') : '') + '</span>';
      });
      renderLegend();
      if (state.isolate) applyIsolation();
      return;
    }

    if (state.layer === 'impact') {
      const scale = Data.impactScale(decision);
      map.paint(function (code) {
        if (!seated(code) && !votedHere(decision, code)) return null;
        const impact = (decision.countries[code] || {}).impact;
        const value = impact ? impact.value : null;
        return {
          className: 'layer-impact impact-' + scale.bucket(value),
          label: Data.formatImpact(value, decision.impactUnit)
        };
      }, function (code) {
        const impact = (decision.countries[code] || {}).impact;
        return '<span>' + esc(Data.formatImpact(impact ? impact.value : null, decision.impactUnit)) + '</span>';
      });
    } else {
      map.paint(function (code) {
        if (!seated(code) && !votedHere(decision, code)) return null;
        const position = Data.countryPosition(decision, code);
        return {
          className: 'layer-vote vote-' + position.position,
          label: Panel.VOTE_LABEL[position.position]
        };
      }, function (code) {
        const position = Data.countryPosition(decision, code);
        const totals = position.totals;
        return '<span>' + esc(Panel.VOTE_LABEL[position.position]) +
          (totals ? ' · ' + totals.for + '–' + totals.against +
            (totals.abstain ? '–' + totals.abstain : '') : '') + '</span>';
      });
    }

    renderLegend();
    if (state.isolate) applyIsolation();
  }

  function legendRow(className, label, key) {
    const swatch = '<span class="swatch ' + className + '"></span>';
    if (!key) return '<li>' + swatch + esc(label) + '</li>';
    const on = Boolean(state.isolate) && state.isolate.kind === 'layer' && state.isolate.key === key;
    return '<li><button type="button" data-isolate="' + esc(key) + '" aria-pressed="' +
      (on ? 'true' : 'false') + '">' + swatch + esc(label) + '</button></li>';
  }

  function renderLegend() {
    const decision = state.decision;
    let html = '';

    if (!decision) {
      dom.legend.innerHTML = START_LEGEND;
      return;
    }

    if (state.layer === 'vote') {
      const keys = decision.body === 'commission'
        ? [['vote-not-applicable', 'No vote taken']]
        : [['vote-for', 'In favour'], ['vote-against', 'Against'],
           ['vote-abstain', 'Abstained'], ['vote-absent', 'Did not vote']];
      html = keys.map(function (pair) {
        return legendRow('layer-vote ' + pair[0], pair[1], pair[0].replace('vote-', ''));
      }).join('');
    } else if (state.layer === 'impact') {
      const scale = Data.impactScale(decision);
      const unit = decision.impactUnit || '';
      const step = scale.step;
      const fmt = function (value) { return Math.abs(value).toFixed(step < 5 ? 1 : 0); };
      html =
        legendRow('layer-impact impact-cost-3', 'Cost over ' + fmt(step * 2) + ' ' + unit) +
        legendRow('layer-impact impact-cost-2', 'Cost ' + fmt(step) + '–' + fmt(step * 2) + ' ' + unit) +
        legendRow('layer-impact impact-cost-1', 'Cost under ' + fmt(step) + ' ' + unit) +
        legendRow('layer-impact impact-zero', 'No measurable effect') +
        legendRow('layer-impact impact-gain-1', 'Gain under ' + fmt(step) + ' ' + unit) +
        legendRow('layer-impact impact-gain-2', 'Gain ' + fmt(step) + '–' + fmt(step * 2) + ' ' + unit) +
        legendRow('layer-impact impact-gain-3', 'Gain over ' + fmt(step * 2) + ' ' + unit);
    }

    const clickable = html.indexOf('data-isolate') !== -1;
    dom.legend.innerHTML = '<ul>' + html + '</ul>' +
      (state.isolate
        ? '<p class="legend-hint">' + esc(isolateSummary()) + '</p>'
        : (clickable
            ? '<p class="legend-hint">Click a group to isolate it on the map and in the table. ' +
              'The chips on a country do the same for the euro area, Schengen and NATO.</p>'
            : ''));
  }

  /* Two things can be isolated: a group within the current layer (everyone who
     voted against), or a bloc (everyone in the euro area). */
  function isolateMatches(code) {
    const isolate = state.isolate;
    if (!isolate) return true;
    if (isolate.kind === 'layer' && !state.decision) return true;

    if (isolate.kind === 'bloc') {
      const memberships = (statesByCode[code] || {}).memberships || {};
      const membership = memberships[isolate.key];
      return Boolean(membership && membership.member);
    }
    return Data.countryPosition(state.decision, code).position === isolate.key;
  }

  const BLOC_LABEL = { euro: 'the euro area', schengen: 'the Schengen area', nato: 'NATO' };

  function isolateSummary() {
    const isolate = state.isolate;
    if (!isolate) return '';
    const inside = states.filter(function (item) { return isolateMatches(item.code); }).length;
    if (isolate.kind === 'bloc') {
      return 'Showing ' + BLOC_LABEL[isolate.key] + ' — ' + inside + ' of 27 member states. ' +
        'Click the chip again to bring the rest back.';
    }
    return 'Showing one group — ' + inside + ' of 27. Click it again to bring the rest back.';
  }

  function applyIsolation() {
    // A vote group cannot be isolated when no vote is open; a bloc always can.
    if (state.isolate && state.isolate.kind === 'layer' && !state.decision) state.isolate = null;
    if (map) map.setDimmed(state.isolate ? isolateMatches : null);
    Array.prototype.forEach.call(dom['roll-body'].querySelectorAll('[data-code]'), function (row) {
      row.classList.toggle('is-dimmed',
        Boolean(state.isolate) && !isolateMatches(row.getAttribute('data-code')));
    });
    Array.prototype.forEach.call(dom['panel-body'].querySelectorAll('[data-bloc]'), function (chip) {
      const on = Boolean(state.isolate) && state.isolate.kind === 'bloc' &&
        state.isolate.key === chip.getAttribute('data-bloc');
      chip.setAttribute('aria-pressed', String(on));
    });
    renderLegend();
  }

  function setIsolate(kind, key) {
    const current = state.isolate;
    state.isolate = current && current.kind === kind && current.key === key
      ? null
      : { kind: kind, key: key };
    applyIsolation();
  }

  function setHovered(code) {
    if (map) map.setHovered(code);
    Array.prototype.forEach.call(dom['roll-body'].querySelectorAll('[data-code]'), function (row) {
      row.classList.toggle('is-hovered', row.getAttribute('data-code') === code);
    });
  }

  /* ------------------------------------------------------------- roll-call */

  const POSITIONS = ['for', 'against', 'abstain', 'absent'];

  const roll = { tab: 'members', name: '', group: '', country: '', position: '' };
  let delegations = [];

  /* Which plenary sessions the reader has unfolded. The list is rebuilt on
     every render, so without this, closing a vote would drop them back to a
     folded list with no memory of where they had been reading. */
  const unfoldedSessions = new Set();
  /* Which earlier terms have been fetched. index.json carries the sitting term
     and names the others; opening a fold is what asks for one. */
  /* Sessions the reader has explicitly closed. Needed only because some now
     open by themselves: without it, closing one would last until the next
     render and then spring back open. */
  const foldedSessions = new Set();
  const loadedTerms = new Set();
  const loadingTerms = new Map();   // the promise of each one still on its way

  /* Fetch an earlier Parliament's votes and fold them into the index.

     Once only, and never on the way in: a reader who never opens the fold
     never pays for it, which is the whole reason the index was split. */
  function loadTerm(term, file, options) {
    if (loadedTerms.has(term)) return Promise.resolve();
    if (!loadingTerms.has(term)) loadingTerms.set(term, fetchTerm(term, file, options));
    return loadingTerms.get(term);
  }

  async function fetchTerm(term, file, options) {
    // Fetched for a search, not because the reader opened that Parliament:
    // its votes join the list, but its fold stays shut.
    const quiet = !!(options && options.quiet);
    try {
      const older = await Data.getJSON(file);
      const seen = new Set(index.decisions.map(function (item) { return item.id; }));
      (older.decisions || []).forEach(function (item) {
        if (!seen.has(item.id)) index.decisions.push(item);
        // The members' lists find a vote by the Parliament's own number.
        if (item.sourceId && !bySourceId[item.sourceId]) bySourceId[item.sourceId] = item;
      });
      index.decisions.sort(function (a, b) {
        return a.date < b.date ? 1 : a.date > b.date ? -1 : a.id.localeCompare(b.id);
      });
      loadedTerms.add(term);
      loadingTerms.delete(term);
      if (!quiet) unfoldedSessions.add('term-' + term);
      // Not while a link is still being opened: the list belongs to the start
      // page, and this was fetched to find the vote the link names.
      if (!ROOT.hasAttribute('data-opening')) renderFeed();
      if (state.query) renderMepResults();
      // Whoever is open may have voted on them.
      if (state.compare) renderCompare();
      else if (state.member) renderMemberVotes();
    } catch (error) {
      const box = document.querySelector('.term[data-term="' + term + '"] .term-loading');
      if (box) box.textContent = 'Those votes could not be loaded. Reload the page to try again.';
      // A search waiting for them answers with what there is.
      loadingTerms.delete(term);
      if (filtering()) {
        renderFeed();
        renderMepResults();
      }
    } finally {
      loadingTerms.delete(term);
    }
  }


  /* Every ballot in the open vote, flattened once, with everything the filters
     and the three breakdowns need. */
  function ballotList() {
    const decision = state.decision;
    if (!decision) return [];
    const out = [];
    Object.keys(decision.countries).forEach(function (code) {
      (decision.countries[code].meps || []).forEach(function (mep) {
        out.push({
          id: mep.id,
          name: mep.name,
          group: mep.group || 'NI',
          country: code,
          countryName: (statesByCode[code] || {}).name || code,
          party: mep.party || null,
          photo: mep.photo || null,
          position: mep.vote,
          meant: mep.meant || null,
          haystack: Finder.fold(mep.name + ' ' + (mep.party || ''))
        });
      });
    });
    out.sort(function (a, b) { return a.name.localeCompare(b.name); });
    return out;
  }

  function tally(list) {
    const totals = { for: 0, against: 0, abstain: 0, absent: 0 };
    list.forEach(function (item) { totals[item.position] += 1; });
    return totals;
  }

  function filtered(list) {
    const named = Finder.finder(roll.name, { anywhere: true });
    return list.filter(function (item) {
      if (roll.group && item.group !== roll.group) return false;
      if (roll.country && item.country !== roll.country) return false;
      if (roll.position && item.position !== roll.position) return false;
      if (roll.name && !named(item.haystack)) return false;
      return true;
    });
  }

  function share(count, total) {
    return total ? Math.round((count / total) * 100) : 0;
  }

  /* Every denominator on this page comes from the size of the chamber, never
     from the number of ballots a particular record happens to carry.

     The Parliament has 720 seats. Some records name every member including
     those who did not vote; others, the ones read from the portal, name only
     the members who did — the portal does not publish absences. Counting the
     ballots would therefore make "of N members" mean 720 on one vote and 607
     on the next, for no reason a reader could see. So the seats decide, the
     votes cast are counted, and what is left is what it says: members who did
     not vote. */
  /* How many seats the House held when this vote was taken.

     member-states.json describes the sitting Parliament: 27 states, 720 seats,
     cited to the Council decision that set them. It says nothing about any
     earlier one, and earlier ones were different — the ninth term sat 705 from
     February 2020 and 751 before that, when the United Kingdom was still in it.

     So for a vote outside the term that file describes, this returns null, and
     everywhere the House size is printed says only what the record supports:
     how many members voted. "532 of 720 members voted; 188 did not" on a vote
     of the ninth term was a true number, a wrong number and a number invented
     by subtracting them, and this site's whole claim is that its figures can
     be checked against the Parliament's.

     Giving the earlier terms their own seat tables would be better than
     silence, and needs the Council decisions that set them — a sourced number,
     not one typed from memory. Until then, silence. */
  function chamberSeats(date) {
    const current = states.reduce(function (sum, item) { return sum + item.seats; }, 0);
    // The Parliament member-states.json describes. After an election the file
    // still describes the last one until it is updated, so the new term's
    // votes print how many voted and no House size.
    const described = seatsTerm || 10;
    if (!date) return terms()[0] && terms()[0].term !== described ? null : current;
    return termFor(date).term === described ? current : null;
  }

  function seatsOf(code) {
    const state = statesByCode[code];
    /* A state that has left has no seats in the sitting Parliament, and its
       delegation's size on an old vote is whatever that vote recorded. Returning
       0 is what the share below already falls back on: votes cast, then members
       present. Nothing is claimed that the record does not hold. */
    return (state && state.seats) || 0;
  }

  function castOf(totals) {
    return totals.for + totals.against + totals.abstain;
  }

  /* The bar: the whole chamber in one line, each part clickable, because the
     first thing a reader wants after seeing "32% against" is the 32%. */
  function renderBar(totals, corrected) {
    const cast = totals.for + totals.against + totals.abstain;
    const segments = ['for', 'against', 'abstain'].filter(function (key) { return totals[key]; });

    dom['roll-bar'].innerHTML = segments.map(function (key) {
      const percent = share(totals[key], cast);
      return '<button type="button" class="seg seg-' + key +
        (roll.position === key ? ' is-active' : '') + '" data-position="' + key + '"' +
        ' style="flex: ' + totals[key] + ' 1 0"' +
        ' aria-pressed="' + (roll.position === key ? 'true' : 'false') + '"' +
        ' title="' + esc(Panel.VOTE_LABEL[key]) + ': ' + totals[key] + ' members">' +
        '<span class="seg-value">' + percent + '%</span>' +
        // A segment narrower than about a tenth of the bar cannot hold a word
        // without clipping it, and "abst…" reads worse than nothing: the
        // percentage and the colour already say which part this is, and the
        // sentence underneath names all three.
        (percent >= 9 ? '<span class="seg-label">' + esc(Panel.VOTE_LABEL[key]) + '</span>' : '') +
        '</button>';
    }).join('');

    const decision = state.decision;
    const result = (decision.outcome && decision.outcome.result) || 'recorded';
    const seats = chamberSeats(decision.date);
    const silent = seats === null ? null : Math.max(0, seats - cast);
    dom['roll-summary'].innerHTML =
      '<span class="result result-' + esc(result) + '">' +
        esc(RESULT_LABEL[result] || result) + '</span> · ' +
      '<span class="n-for">' + totals.for + '</span> in favour, ' +
      '<span class="n-against">' + totals.against + '</span> against, ' +
      '<span class="n-abstain">' + totals.abstain + '</span> abstained. ' +
      (seats === null
        ? cast + ' members voted.'
        : cast + ' of ' + seats + ' members voted; ' +
          '<span class="n-absent">' + silent + '</span> did not.') +
      (corrected ? ' ' + plural(corrected, 'member') + ' corrected their vote afterwards, which ' +
        'does not change the result.' : '');
  }

  function renderMembersTab(list) {
    if (!list.length) return '<p class="empty">No member matches these filters.</p>';
    return '<ul class="roll-members">' + list.slice(0, 800).map(function (item) {
      return '<li data-code="' + esc(item.country) + '">' +
        '<button type="button" class="roll-member" data-member="' + esc(item.id) + '">' +
          (window.Faces ? Faces.avatar(item) : '') +
          '<span class="rm-name">' + esc(item.name) + '</span>' +
          '<span class="rm-meta">' + esc(item.countryName) + ' · ' + esc(item.group) +
            (item.party ? ' · ' + esc(item.party) : '') + meantOn(item.position, item.meant) + '</span>' +
          '<span class="vote-pill vote-' + item.position + '">' +
            esc(Panel.VOTE_LABEL[item.position]) + '</span>' +
        '</button></li>';
    }).join('') + '</ul>' +
      (list.length > 800 ? '<p class="empty">Showing the first 800. Filter to narrow it down.</p>' : '');
  }

  /* A row per group or per country: who they are, how many of them voted, and
     the shape of that vote. The bar is the same instrument as the one at the
     top of the page, at a smaller size, so the two read together. */
  function breakdownRows(list, keyOf, labelOf, tileOf, kind) {
    const groups = {};
    list.forEach(function (item) {
      const key = keyOf(item);
      if (!groups[key]) groups[key] = [];
      groups[key].push(item);
    });

    const rows = Object.keys(groups).map(function (key) {
      const totals = tally(groups[key]);
      const cast = castOf(totals);
      return {
        key: key,
        label: labelOf(key),
        tile: tileOf(key),
        // A member state's delegation is a fixed size; a political group's is
        // not recorded per vote, so nothing is claimed about it.
        seats: kind === 'country' ? seatsOf(key) : 0,
        size: groups[key].length,
        totals: totals,
        cast: cast
      };
    });
    rows.sort(function (a, b) { return b.size - a.size; });

    if (!rows.length) return '<p class="empty">Nothing matches these filters.</p>';

    return '<ul class="breakdown">' + rows.map(function (row) {
      const parts = POSITIONS.filter(function (key) { return row.totals[key]; })
        .map(function (key) {
          const percent = share(row.totals[key], row.seats || row.cast || row.size);
          return '<span class="bd-seg bd-' + key + '" style="flex:' + row.totals[key] + ' 1 0"' +
            ' title="' + esc(Panel.VOTE_LABEL[key]) + ': ' + row.totals[key] +
            ' (' + percent + '%)"></span>';
        }).join('');

      return '<li' + (kind === 'country' ? ' data-code="' + esc(row.key) + '"' : '') + '>' +
        '<button type="button" class="breakdown-row"' +
          (kind === 'country'
            ? ' data-country="' + esc(row.key) + '" title="Open this country\u2019s record"'
            : ' data-group="' + esc(row.key) + '" title="See the members of this group"') + '>' +
          tile(row, kind) +
          '<span class="bd-main">' +
            '<span class="bd-label">' + esc(row.label) + '</span>' +
            '<span class="bd-sub">' +
              (row.seats
                ? row.cast + ' of ' + row.seats + ' members voted'
                : row.cast + ' vote' + (row.cast === 1 ? '' : 's') + ' cast') +
              (row.cast
                ? ' · <span class="n-for">' + row.totals.for + '</span> for, ' +
                  '<span class="n-against">' + row.totals.against + '</span> against, ' +
                  '<span class="n-abstain">' + row.totals.abstain + '</span> abstained'
                : '') +
            '</span>' +
            '<span class="bd-bar">' + parts + '</span>' +
          '</span>' +
          '<span class="bd-go" aria-hidden="true">\u203a</span>' +
        '</button></li>';
    }).join('') + '</ul>';
  }

  /* A group's own logo where one has been added, its conventional colour
     otherwise. The image is swapped in only once it has actually loaded, so a
     missing file leaves the tile alone rather than leaving a hole. */
  function tile(row, kind) {
    if (kind !== 'group') {
      return '<span class="bd-tile bd-tile-country">' + esc(row.tile) + '</span>';
    }
    return Groups.mark(row.key);
  }

  function renderRoll() {
    const decision = state.decision;
    if (!decision) return;

    const all = ballotList();
    if (!all.length) {
      dom.roll.hidden = true;
      return;
    }
    dom.roll.hidden = false;

    renderBar(tally(all), all.filter(function (item) { return item.meant && item.position !== 'absent'; }).length);

    // The dropdowns list what this vote actually contains, not a fixed menu.
    const groups = [...new Set(all.map(function (item) { return item.group; }))].sort();
    const countries = [...new Set(all.map(function (item) { return item.country; }))]
      .sort(function (a, b) {
        return ((statesByCode[a] || {}).name || a).localeCompare((statesByCode[b] || {}).name || b);
      });

    fillSelect(dom['roll-group'], 'All groups', groups.map(function (g) { return [g, g]; }), roll.group);
    fillSelect(dom['roll-country'], 'All countries', countries.map(function (code) {
      return [code, (statesByCode[code] || {}).name || code];
    }), roll.country);
    fillSelect(dom['roll-position'], 'All positions', POSITIONS.map(function (key) {
      return [key, Panel.VOTE_LABEL[key]];
    }), roll.position);

    const list = filtered(all);
    const active = Boolean(roll.name || roll.group || roll.country || roll.position);
    dom['roll-reset'].hidden = !active;

    dom['roll-count'].textContent = active
      ? list.length + ' of ' + all.length + ' listed members match'
      : all.length + ' members listed';

    Array.prototype.forEach.call(document.querySelectorAll('[data-roll-tab]'), function (tab) {
      tab.setAttribute('aria-selected', String(tab.getAttribute('data-roll-tab') === roll.tab));
    });

    if (roll.tab === 'groups') {
      dom['roll-body'].innerHTML = breakdownRows(list,
        function (item) { return item.group; },
        Groups.name,
        Groups.tile,
        'group');
    } else if (roll.tab === 'countries') {
      dom['roll-body'].innerHTML = breakdownRows(list,
        function (item) { return item.country; },
        function (key) { return (statesByCode[key] || {}).name || key; },
        function (key) { return key; },
        'country');
    } else {
      dom['roll-body'].innerHTML = renderMembersTab(list);
    }

    // Wherever a group mark has just been drawn, its logo replaces the tile.
    Groups.loadLogos(dom['roll-body']);
    if (state.isolate) applyIsolation();
  }

  function fillSelect(select, allLabel, options, value) {
    select.innerHTML = '<option value="">' + esc(allLabel) + '</option>' +
      options.map(function (pair) {
        return '<option value="' + esc(pair[0]) + '"' +
          (pair[0] === value ? ' selected' : '') + '>' + esc(pair[1]) + '</option>';
      }).join('');
  }

  function setRoll(changes) {
    Object.assign(roll, changes);
    renderRoll();
  }

  /* ---------------------------------------------------------------- outcome */

  function meter(label, figure, rest, share, threshold, met) {
    const width = Math.min(100, share * 100).toFixed(1) + '%';
    return '<div class="meter ' + (met ? 'met' : 'unmet') + '">' +
      '<p class="meter-label">' + esc(label) + '</p>' +
      '<div class="meter-track" role="img" aria-label="' + esc(figure + ' ' + rest) + '">' +
        '<span class="meter-fill" data-width="' + width + '" style="width:0"></span>' +
        '<span class="meter-threshold" style="left:' + (threshold * 100).toFixed(1) + '%"></span>' +
      '</div>' +
      '<p class="meter-value"><strong>' + esc(figure) + '</strong> ' + esc(rest) + '</p>' +
    '</div>';
  }

  /* One member out of the directory, by the id every ballot uses. (byId is
     declared with the other state, above, so needMembers can reset it.) */
  function memberById(id) {
    if (!memberIndex) return null;
    if (!byId) {
      byId = new Map();
      memberIndex.forEach(function (member) { byId.set(String(member.id), member); });
    }
    return byId.get(String(id)) || null;
  }

  /* How a named party's members voted on this record. The Parliament publishes
     a member's country and political group but not the party they stood for,
     so the membership comes from data/reference/delegations.json and is read
     against this vote's own ballots. Nothing is inferred: a member with no
     ballot in the record did not vote. */
  function delegationVote(decision, delegation) {
    const positions = new Map();
    (decision.ballots || []).forEach(function (ballot) {
      positions.set(String(ballot[0]), POSITIONS[ballot[1]]);
    });
    const meant = new Map((decision.corrections || []).map(function (one) {
      return [String(one[0]), POSITIONS[one[1]]];
    }));

    /* Only the people who were in the House when this vote was taken.

       Every member was shown on every vote, so a vote of January 2024 listed
       all five of Volt's members and recorded four of them as "did not vote".
       They had not abstained: three of them were elected five months later.
       "Did not vote" is a thing a member does, and saying it of someone who
       was not a member is simply false.

       The dates are each person's own parliamentary mandates, read from the
       portal by scripts/fetch-delegation-terms.mjs. A member with none
       recorded is shown, which is what the site did before this and is the
       safer way to be wrong: a name too many is visible, a name missing is
       not. */
    const sat = delegation.members.filter(function (member) {
      if (!member.mandates || !member.mandates.length) return true;
      return member.mandates.some(function (mandate) {
        return decision.date >= mandate.from && (!mandate.until || decision.date <= mandate.until);
      });
    });

    const members = sat.map(function (member) {
      // The directory is the fuller record: it writes the name the way the
      // Parliament writes it, and it knows the group the member sits in now.
      const known = memberById(member.id);
      return {
        id: member.id,
        name: (known && known.name) || member.name,
        country: member.country,
        group: (known && known.group) || delegation.group,
        party: (known && known.party) || delegation.name,
        photo: known ? known.photo : null,
        position: positions.get(String(member.id)) || 'absent',
        meant: meant.get(String(member.id)) || null
      };
    });

    const totals = { for: 0, against: 0, abstain: 0, absent: 0 };
    members.forEach(function (member) { totals[member.position] += 1; });
    return { members: members, totals: totals, cast: castOf(totals) };
  }

  function delegationLine(decision) {
    if (!delegations.length || !(decision.ballots || []).length) return '';

    return delegations.map(function (delegation) {
      const result = delegationVote(decision, delegation);
      const parts = ['for', 'against', 'abstain'].filter(function (key) { return result.totals[key]; })
        .map(function (key) {
          return '<span class="n-' + key + '">' + result.totals[key] + '</span> ' +
            esc(DELEGATION_WORD[key]);
        });
      if (result.totals.absent) {
        parts.push('<span class="n-absent">' + result.totals.absent + '</span> did not vote');
      }

      // Each member with their own face, and the row is a door to their record
      // — the same door the roll-call rows open.
      const names = result.members.map(function (member) {
        return '<li><button type="button" class="dg-member" data-member="' + esc(member.id) + '">' +
          (window.Faces ? Faces.avatar(member) : '') +
          '<span class="dg-name">' + esc(member.name) + meantOn(member.position, member.meant) + '</span>' +
          '<span class="vote-pill vote-' + member.position + '">' +
          esc(Panel.VOTE_LABEL[member.position]) + '</span></button></li>';
      }).join('');

      /* Open on every vote, not folded away behind a summary. This is the
         one delegation the site follows, it is a handful of people, and how
         they voted is the thing a reader came for — not a footnote to be
         unfolded once they have read everything else. The fold stays, for
         anyone who wants the outcome without the faces. */
      return '<details class="delegation" open>' +
        '<summary>' +
          '<span class="dg-mark" style="background:' + esc(delegation.colour || '#444') + '"></span>' +
          '<span class="dg-label">' + esc(delegation.name) + '</span>' +
          '<span class="dg-sum">' + parts.join(', ') + '</span>' +
        '</summary>' +
        '<ul class="dg-members">' + names + '</ul>' +
        /* The number of people above it, not the number on file: on a vote
           of the previous Parliament that is one, and saying five under a
           list of one is the same error in words. */
        '<p class="dg-note">' + esc(delegation.note || '') + ' ' +
          esc(result.members.length) + ' member' +
          (result.members.length === 1 ? '' : 's') + ' of the Parliament.</p>' +
        '</details>';
    }).join('');
  }

  /* Where to check this vote, at the Parliament's own address.

     This used to be a row of loose links, and the one it called "the source"
     went to data.europarl.europa.eu — the front door, with nothing behind it
     for this vote. 603 of the 718 records cited that. A citation nobody can
     follow is not a citation, and on a site whose only claim is that every
     number here came from the Parliament, that was the weakest part of it.

     Now each record names the documents it can actually be checked against.
     The roll-call results come first because that is the document this vote
     is recorded in — the Parliament's own list of who voted which way at that
     sitting. The rest is context: the minutes, the procedure file, and the
     machine-readable data these figures were counted from.

     Every address was tried against the Parliament's servers, across five
     sittings spanning the term, before any of it was written down. */
  const SOURCE_NOTE = {
    record: 'The Parliament\u2019s own record of who voted which way',
    minutes: 'What the House did that day, in order',
    procedure: 'The whole legislative file, stage by stage',
    data: 'The same sitting as data, to count the figures again'
  };

  /* Votemap's article on a vote, by sourceId (data/reference/votemap.json,
     written at publish time by scripts/fetch-votemap.mjs). Loaded once, on the
     first vote opened; without the file the vote simply has no such link. */
  let votemapLinks = null;
  function votemapBlock(decision) {
    if (!votemapLinks) {
      votemapLinks = Data.getJSON('data/reference/votemap.json').catch(function () { return {}; });
    }
    return votemapLinks.then(function (links) {
      const url = links[String(decision.sourceId)];
      if (!url) return '';
      return '<section class="sources" aria-labelledby="votemap-title">' +
        '<h3 class="sources-title" id="votemap-title">Read more</h3>' +
        '<ul class="source-list"><li><a class="source-link" href="' + esc(url) +
        '" target="_blank" rel="noopener noreferrer">' +
        '<span class="source-label">Votemap<span class="source-out" aria-hidden="true">\u2197</span></span>' +
        '<span class="source-note">An article on this vote</span></a></li></ul></section>';
    });
  }

  function sourceBlock(decision) {
    const sources = (decision.sources || []).filter(function (source) { return source.url; });
    if (!sources.length) return '';

    return '<section class="sources" aria-labelledby="sources-title">' +
      '<h3 class="sources-title" id="sources-title">Check it at the European Parliament</h3>' +
      '<ul class="source-list">' + sources.map(function (source) {
        const note = SOURCE_NOTE[source.role] || '';
        return '<li><a class="source-link' + (source.role === 'record' ? ' is-record' : '') +
          '" href="' + esc(source.url) + '" target="_blank" rel="noopener noreferrer">' +
          '<span class="source-label">' + esc(source.label) +
          '<span class="source-out" aria-hidden="true">\u2197</span></span>' +
          (note ? '<span class="source-note">' + esc(note) + '</span>' : '') +
          '</a></li>';
      }).join('') + '</ul>' +
      (DERIVED.test((decision.outcome || {}).headline || '')
        ? '<p class="sources-note">For this vote the Parliament’s data gives the votes, not the ' +
          'result: whether it was adopted is worked out from the totals.</p>' : '') +
      '</section>';
  }

  /* The other votes on the same text, the first one first. "Rejected" on a
     motion to throw a law out says little without the vote on the law. */
  function renderOthers(decision) {
    const box = dom['vote-others'];
    if (!box) return;
    const own = index.decisions.find(function (item) { return item.id === decision.id; });
    const others = !own || !own.text ? [] : index.decisions.filter(function (item) {
      return item.text === own.text && item.id !== own.id;
    }).sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : Number(a.sourceId) - Number(b.sourceId);
    });
    box.hidden = !others.length;
    box.innerHTML = !others.length ? '' : '<h3 class="sources-title">' +
      (others.length === 1 ? 'The other vote on this text' : 'Other votes on this text') + '</h3><ul>' +
      others.map(function (item) {
        const what = Voted.words(Object.assign({}, item, { twin: item.twin || true })) || 'Vote on the text';
        return '<li><button type="button" class="member-vote" data-id="' + esc(item.id) + '">' +
          '<span class="mv-title">' + esc(what) + '</span>' +
          '<span class="result result-' + esc(item.result) + '">' + esc(RESULT_LABEL[item.result] || item.result) + '</span>' +
          '<span class="mv-date">' + esc(Data.formatDate(item.date)) + '</span></button></li>';
      }).join('') + '</ul>';
  }

  /* Under the title: the part of the text that was voted, who leads on it and
     the document, out of the label the Parliament gave the vote (voted.js). A
     name opens that member's own record, like every other name here. The law's
     full name is a line longer than anybody reads, so it is folded away: there
     for whoever needs to know which law exactly. */
  let numberOf = null;   // a member's number by the name in a label; made once
  function votedBlock(decision) {
    if (!numberOf && directory) {
      numberOf = Voted.finder(Object.keys(directory).map(function (id) {
        return { id: id, name: directory[id].name };
      }));
    }
    const found = Voted.read(decision, numberOf);
    const facts = [];
    if (found.people.length) {
      facts.push((found.people.length > 1 ? 'Lead MEPs (rapporteurs): ' : 'Lead MEP (rapporteur): ') +
        found.people.map(function (one) {
          return one.id
            ? '<button type="button" class="voted-who" data-member="' + esc(one.id) + '">' + esc(one.name) + '</button>'
            : esc(one.name);
        }).join(', '));
    }
    if (found.rest) facts.push(esc(found.rest));
    // "tabled as amendment 84" belongs to whoever tabled it, where that is known.
    const by = Voted.tabler(decision);
    if (by) facts.push(esc('Tabled by ' + by + found.tabled.replace(/^tabled/, '')));
    if (found.code) {
      const at = Voted.addressOf(found.code);
      const name = 'Document ' + esc(found.code);
      facts.push((at ? '<a class="voted-who" href="' + esc(at) + '" rel="noopener noreferrer" ' +
          'title="Read the text at the European Parliament">' + name +
          '<span class="source-out" aria-hidden="true">\u2197</span></a>' : name) +
        (!by && found.tabled ? ', ' + esc(found.tabled) : ''));
    } else if (!by && found.tabled) {
      facts.push(esc(found.tabled.charAt(0).toUpperCase() + found.tabled.slice(1)));
    }
    const formal = decision.officialTitle;
    return (found.place ? '<p class="voted-place">' + esc(found.place) + '</p>' : '') +
      (facts.length ? '<p class="facts"><span>' + facts.join('</span><span>') + '</span></p>' : '') +
      (formal && formal !== decision.title
        ? '<details class="formal-title"><summary>Full title</summary><p>' + esc(formal) + '</p></details>' : '');
  }

  const DELEGATION_WORD = { for: 'in favour', against: 'against', abstain: 'abstained' };

  /* For the votes whose result is not the text's own fate, what the result
     means — said once, under it. The wording lives in scripts/lib/
     vote-types.mjs and reaches the page through the index, so the vote page
     and the share page say the same thing. */
  function kindNote(type) {
    const kinds = (index && index.metadata && index.metadata.voteKinds) || {};
    return type && kinds[type] ? kinds[type] : '';
  }

  /* Said at the end of the records' own headline where the portal gave the
     votes and not the result. True, and worth saying, but not in bold beside
     the word everybody came for: it stands with the sources instead. */
  const DERIVED = /\s*Result derived from the totals\.$/;

  /* Under the result, where it does not follow from who had more. */
  function neededNote(decision) {
    if (!decision.votesNeeded) return '';
    return '<p class="outcome-note vote-kind">' + (decision.voteRule === 'two-thirds'
      ? 'It needed two-thirds of the votes cast, and at least ' + decision.votesNeeded + ' votes in favour.'
      : 'It needed ' + decision.votesNeeded + ' votes in favour: more than half of all members, ' +
        'not only of those who voted.') + '</p>';
  }

  function renderOutcome() {
    const decision = state.decision;
    const result = decision.outcome || {};
    let html =
      '<p class="outcome-result outcome-' + esc(result.result || 'unknown') + '">' +
      esc((result.headline || result.result || '').replace(DERIVED, '')) + '</p>';

    if (decision.body === 'council' && decision.voteRule === 'unanimity') {
      // Unanimity is a different arithmetic: population does not enter it, the
      // threshold is every member state, and an abstention is not a veto.
      const qmv = Data.qualifiedMajority(decision, states);
      const against = qmv.groups.against;
      html += '<div class="meters">' +
        meter('Member states in favour',
          qmv.statesFor + ' of 27', '— all 27 needed',
          qmv.statesShare, 1, qmv.statesFor === states.length) +
        '</div>' +
        '<p class="outcome-note">' +
        (against.length
          ? 'Voting against: ' + against.map(function (code) {
              return statesByCode[code] ? statesByCode[code].name : code;
            }).join(', ') + '. On a file like this one, that is enough on its own. '
          : 'No member state voted against. ') +
        'Abstaining does not block a unanimous decision — only a vote against does.</p>';
    } else if (decision.body === 'council') {
      const qmv = Data.qualifiedMajority(decision, states);
      html += '<div class="meters">' +
        meter('Member states in favour',
          qmv.statesFor + ' of 27', '— 15 needed',
          qmv.statesShare, 15 / 27, qmv.statesFor >= 15) +
        meter('Population represented',
          (qmv.populationShare * 100).toFixed(1) + '%', '— 65% needed',
          qmv.populationShare, 0.65, qmv.populationShare >= 0.65) +
        '</div>' +
        '<p class="outcome-note">' +
        (qmv.blocking.formed
          ? 'A blocking minority formed: ' + qmv.blocking.states + ' member states holding ' +
            (qmv.blocking.populationShare * 100).toFixed(1) + '% of the population.'
          : 'The states not voting in favour — ' + qmv.blocking.states + ' of them, ' +
            (qmv.blocking.populationShare * 100).toFixed(1) + '% of the population — fell short of a ' +
            'blocking minority, which needs at least 4 states and more than 35%.') +
        ' Abstaining counts the same as voting against when a qualified majority is being counted.</p>';
    } else if (decision.body === 'parliament') {
      // The stacked bar below carries the numbers; repeating them here twice
      // over would just be furniture. What it was a vote on is not furniture
      // when it was not the text itself.
      html += neededNote(decision);
      if (kindNote(decision.voteType)) {
        html += '<p class="outcome-note vote-kind">' + esc(kindNote(decision.voteType)) + '</p>';
      }
    } else {
      html += '<p class="outcome-note">No country-by-country vote exists for this act: ' +
        'the Commission used powers the member states had already delegated to it.</p>';
    }

    dom.outcome.innerHTML = html + delegationLine(decision);
  }

  /* ---------------------------------------------------------------- routing */

  /* A vote's address.

     The Parliament gives every roll-call its own number, and that number is
     the tail of every id held here, so a link can carry the number alone:
     "#/195719" rather than "#/ep-2026-07-09-2023-0212-cod-195719". Short
     enough to read out, to print on a picture and to type back in; and the
     code drawn on the story card has half as much to carry, so it stays
     coarse enough to scan from a phone held up to a screen.

     The long form still opens, so every link shared before this keeps
     working. */
  function shortId(decision) {
    if (!decision) return '';
    return decision.sourceId ? String(decision.sourceId) : decision.id;
  }

  /* ...and back again: the number first, then the full id. */
  function resolveId(token) {
    if (!token) return null;
    const wanted = String(token);
    if (!index || !index.decisions) return wanted;
    const found = index.decisions.find(function (item) {
      return item.id === wanted || String(item.sourceId) === wanted;
    });
    return found ? found.id : wanted;
  }

  function permalink(code) {
    const id = shortId(state.decision);
    return '#/' + id + (code ? '/' + code : '');
  }

  /* An address someone can paste somewhere, not a fragment that only means
     something inside this page. */
  /* The address a vote is shared at.

     Not "#/195719". A browser never sends the part of a URL after the hash, so
     no server can know which vote it names — which meant every vote shared to
     Bluesky, X, LinkedIn, WhatsApp or Telegram unfurled as the same generic
     card, whatever it was about. Those buttons are ordinary links and a link
     carries no picture; the only thing that reaches a feed is what the address
     itself serves.

     So a vote is shared at a real path, "v/195719/", which is a real page
     carrying that vote's own preview picture and its own headline, and which
     hands the reader straight into the tracker. A country carries on the end
     as a hash, and the page passes it along.

     Old "#/195719" links still open: the app has always read them and still
     does. */
  function shareUrl(code) {
    const id = shortId(state.decision);
    if (!id) return SITE + (code ? '#/' + code : '');
    return SITE + 'v/' + id + '/' + (code ? '#' + code : '');
  }

  /* Sharing a vote. The address carries the vote, so anyone opening it lands
     on the same record; the text is the vote's own headline, so the reader who
     receives it knows what they are being sent before they click. */
  function shareText(decision) {
    if (!decision) return 'EU Tracker — Every vote of the European Parliament, member by member.';
    const outcome = (decision.outcome && decision.outcome.result) || '';
    return decision.title + (outcome ? ' — ' + (RESULT_LABEL[outcome] || outcome) : '') +
      ' in the European Parliament';
  }

  /* One picture, and it fits wherever Instagram offers to put it: the card is
     composed inside the middle four-by-five, which is the story's safe area
     and the feed's crop at once. */
  /* Short, because the picture beside it now says most of this. */
  const STORY_HINT = 'Opens the share sheet with the picture. Choose Instagram, then ' +
    'Story \u2014 the link is copied ready for the sticker.';
  const STORY_DONE = 'Link copied. In Instagram: Sticker \u2192 Link \u2192 paste, ' +
    'and the story opens this vote.';
  const STORY_SAVED = 'Picture saved, link copied. Open Instagram, swipe up in the ' +
    'story camera to pick it, then paste the link into the link sticker.';

  function plainUrl(url) {
    return String(url).replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  }

  /* Everything one vote can be shared as, in one card: the address itself,
     spelled out so a reader can see what they are about to send and one press
     from the clipboard; the picture, for a story; the phone's own share sheet
     where there is one; and the places people actually post.

     Each place is a mark and a word. Eight unlabelled glyphs are a puzzle. */
  function shareCard(decision) {
    const url = shareUrl();
    const text = shareText(decision);
    const e = encodeURIComponent;
    // The marks the header's own share menu uses, so one hand drew both.
    const mark = function (key) {
      return (window.ShareMarks && window.ShareMarks[key]) || '';
    };
    const targets = [
      { key: 'bluesky', label: 'Bluesky',
        href: 'https://bsky.app/intent/compose?text=' + e(text + ' ' + url) },
      { key: 'x', label: 'X',
        href: 'https://x.com/intent/tweet?text=' + e(text) + '&url=' + e(url) },
      { key: 'linkedin', label: 'LinkedIn',
        href: 'https://www.linkedin.com/sharing/share-offsite/?url=' + e(url) },
      { key: 'whatsapp', label: 'WhatsApp',
        href: 'https://wa.me/?text=' + e(text + ' ' + url) },
      { key: 'telegram', label: 'Telegram',
        href: 'https://t.me/share/url?url=' + e(url) + '&text=' + e(text) },
      { key: 'email', label: 'Email', aria: 'Send this vote by email',
        href: 'mailto:?subject=' + e(text) + '&body=' + e(text + '\n\n' + url) }
    ];

    /* One button first, and every other way of sending it in plain sight.

       A web page cannot hand a picture straight to Instagram Stories the way
       the X app does, and this is settled rather than assumed — read off
       Instagram's own Sharing to Stories documentation by
       scripts/probe-story-share.mjs, which can be re-run if the platform ever
       moves. It asks for three things at once:

         an Info.plist  "Add instagram-stories to the LSApplicationQueriesSchemes
                        key in your app's Info.plist" — so, an app bundle
         an App ID      "Facebook App ID — Your Facebook App ID"; without a
                        valid one Instagram tells the user the app "doesn't
                        currently support sharing to Stories"
         a pasteboard   the picture set on UIPasteboard under the proprietary
                        key com.instagram.sharedSticker.backgroundImage

       navigator.share takes a fixed list of MIME types and Clipboard.write
       writes MIME types; neither can produce an Apple UTI, and a website has
       no Info.plist and no App ID. The deep link would open the story camera
       empty. So the share sheet is as direct as the web gets, and reaching the
       story composer in one tap needs a native wrapper around this site.

       So the sheet is what the one button opens, with the picture already
       drawn and the link already copied. But it is not the only thing on
       offer: Bluesky, X, LinkedIn, WhatsApp, Telegram and email each take the
       link straight away, and asking for them behind "Other ways to share"
       was a click charged for something that was never advanced. They sit in
       the open now, under the button, in one line that scrolls. */
    const choice = function (inner, extra, attrs) {
      return '<li class="share-choice' + (extra ? ' ' + extra : '') + '"' +
        (attrs || '') + '>' + inner + '</li>';
    };

    return '<section class="share-card" aria-labelledby="share-card-title">' +
      '<h3 class="share-card-title" id="share-card-title">Share this vote</h3>' +

      '<div class="share-make">' +
        /* The picture, shown before it is sent. It is already drawn by the
           time anyone looks at this — that is what makes the sheet open
           instantly — so showing it costs nothing and answers the question
           every one of these blocks leaves hanging: what am I about to post? */
        '<figure class="story-preview" data-result="' +
          esc((decision.outcome && decision.outcome.result) || 'recorded') + '">' +
          '<img alt="" hidden>' +
          '<figcaption>What gets posted</figcaption>' +
        '</figure>' +

        '<div class="share-make-side">' +
          '<button type="button" class="share-act is-primary is-lead share-story"' +
            ' title="Draws this vote as a picture and opens the share sheet.' +
            ' Choose Instagram, then Story.">' +
            mark('instagram') + '<span>Share to Story</span></button>' +
          /* Hidden until the sheet has failed to come. Rendered rather than
             built on demand, so the card is one shape and revealing it moves
             nothing around it. */
          '<a class="share-act share-open-ig" href="https://www.instagram.com/"' +
            ' target="_blank" rel="noopener noreferrer" hidden>' +
            mark('instagram') + '<span>Open Instagram</span></a>' +
          '<p class="share-note" id="share-note">' + esc(STORY_HINT) + '</p>' +
        '</div>' +
      '</div>' +

      '<div class="share-rest">' +
        '<p class="share-rest-label" id="share-rest-label">Or send it as a link</p>' +
        '<div class="share-scroller">' +
          '<ul class="share-choices" aria-labelledby="share-rest-label">' +

            choice('<button type="button" class="share-act share-native"' +
              ' data-share-url="' + esc(url) + '" data-share-text="' + esc(text) + '">' +
              mark('device') + '<span>Share…</span></button>', 'share-choice-native', ' hidden') +

            choice('<button type="button" class="share-act share-address-copy"' +
              ' data-copy="' + esc(url) + '">' +
              mark('copy') + '<span>Copy link</span></button>') +

            targets.map(function (target) {
              return choice('<a class="share-act share-place" href="' + esc(target.href) +
                '" target="_blank" rel="noopener noreferrer" aria-label="' +
                esc(target.aria || ('Share this vote on ' + target.label)) + '">' +
                mark(target.key) + '<span>' + esc(target.label) + '</span></a>');
            }).join('') +

          '</ul>' +
        '</div>' +

        /* The address, for a reader who wants to see what they are about to
           send. Shown without its scheme, which is the form anyone would say
           out loud; Copy link puts the whole thing on the clipboard. */
        '<input class="share-address-field" type="text" readonly spellcheck="false"' +
          ' aria-label="Link to this vote" value="' + esc(plainUrl(url)) + '">' +
      '</div>' +

      '</section>';
  }

  /* The line under the card, which says what just happened. It is a status
     rather than an alert: nothing has gone wrong, there is only something to
     read before switching to the other app. */
  let noteTimer = 0;
  function shareNote(words) {
    const note = document.getElementById('share-note');
    if (!note) return;
    window.clearTimeout(noteTimer);
    note.textContent = words;
    note.classList.add('is-live');
    noteTimer = window.setTimeout(function () {
      note.textContent = STORY_HINT;
      note.classList.remove('is-live');
    }, 14000);
  }

  /* The card, once it is in the page: the address selects itself when it is
     touched, so copying it by hand is one gesture; and the system share sheet
     appears where the browser has one — a phone, mostly. The sheet button is
     revealed rather than rendered conditionally so the markup stays the same. */
  /* The fade at the right edge of the row of choices means "there is more this
     way". It is only true while there is, so it is asked rather than assumed —
     on a wide screen everything fits and nothing is faded. */
  function armScroller(root) {
    const scroller = root.querySelector('.share-scroller');
    const row = scroller && scroller.querySelector('.share-choices');
    if (!row) return;

    const look = function () {
      const more = row.scrollWidth - row.clientWidth - row.scrollLeft > 4;
      scroller.classList.toggle('has-more', more);
    };
    row.addEventListener('scroll', look, { passive: true });

    /* Tabbing into a choice brings it fully into view.

       The browser is supposed to do this and mostly does, but measured across
       the row it left two of the nine sticking out past the right edge without
       scrolling at all — so a keyboard user was aimed at a control they could
       only half see. Rather than argue with the heuristic, the row is moved
       here, by the smallest amount that clears both edges. */
    row.addEventListener('focusin', function (event) {
      const item = event.target.closest('.share-choice');
      if (!item) return;
      const edge = 12;
      const box = item.getBoundingClientRect();
      const frame = row.getBoundingClientRect();
      let by = 0;
      if (box.right > frame.right - edge) by = box.right - frame.right + edge;
      else if (box.left < frame.left + edge) by = box.left - frame.left - edge;
      if (!by) return;
      if (row.scrollBy) row.scrollBy({ left: by, behavior: REDUCED.matches ? 'auto' : 'smooth' });
      else row.scrollLeft += by;
    });
    if (window.ResizeObserver) new ResizeObserver(look).observe(row);
    else window.addEventListener('resize', look);
    // After layout, and again once the marks have drawn.
    look();
    window.setTimeout(look, 60);
  }

  function armShareCard(root) {
    armScroller(root);
    const field = root.querySelector('.share-address-field');
    if (field) {
      const all = function () { field.select(); };
      field.addEventListener('focus', all);
      field.addEventListener('click', all);
    }

    if (!navigator.share) return;
    Array.prototype.forEach.call(root.querySelectorAll('.share-native'), function (button) {
      // The row is what is hidden, so that a browser without a share sheet
      // leaves no gap in the line rather than an empty slot.
      const row = button.closest('.share-choice');
      if (row) row.hidden = false;
      button.hidden = false;
      button.onclick = function () {
        navigator.share({
          title: 'EU Tracker',
          text: button.getAttribute('data-share-text'),
          url: button.getAttribute('data-share-url')
        }).catch(function () { /* the reader closed the sheet */ });
      };
    });
  }

  /* The vote as a 1080x1920 picture, handed to the phone's own share sheet.

     No web page can post into Instagram Stories by itself — Instagram accepts
     that only from a registered native app — so this opens the sheet the phone
     already has, with every app on it. Choosing Instagram there offers Add to
     story, and the picture arrives as the story.

     The picture is drawn BEFORE anybody asks for it, and that is the whole
     trick. navigator.share() may only be called while the tap that triggered
     it is still live — "transient activation" — and drawing this card is not
     quick: it waits for the fonts, loads the Volt mark as an image, and paints
     a canvas the size of a phone screen. Doing that between the tap and the
     sheet spent the tap. iOS Safari then refused the call outright, the
     refusal was mistaken for "this browser dislikes this payload", and the
     tap ended by quietly saving a file instead — which on a phone is no use
     to anyone. That was the bug.

     So the card is drawn when the vote opens, while nobody is waiting, and the
     tap does nothing but hand the finished file over. It is also the version
     that feels instant, which is the same thing as easier. */
  let story = { key: null, file: null, url: null };

  function storyKey(decision) {
    return decision ? decision.id + '|' + shareUrl() : null;
  }

  function storyTotals(decision) {
    const totals = tally(ballotList());
    const seats = chamberSeats(decision && decision.date);
    // The same arithmetic as the line under the bar: the seats are the
    // denominator, the ballots are what was cast, and the rest did not vote.
    // Where the House size is not known for that term the card says neither,
    // and story.js drops the line rather than printing a guess.
    totals.absent = seats === null ? 0 : Math.max(0, seats - castOf(totals));
    return { totals: totals, seats: seats };
  }

  async function drawStory(decision, url) {
    const counted = storyTotals(decision);

    // The Union painted by this vote, from the same outline and the same
    // reading of the record as the map on the page.
    const positions = {};
    Object.keys(statesByCode).forEach(function (code) {
      positions[code] = Data.countryPosition(decision, code).position;
    });

    const blob = await Story.card({
      // "Motion to reject: Framework for achieving climate neutrality", so a
      // picture reading "Rejected" is not taken for the law being thrown out.
      title: decision.aside && decision.voteType
        ? decision.voteType + ': ' + decision.title : decision.title,
      subtitle: decision.subtitle,
      bodyLabel: decision.bodyLabel,
      dateLabel: Data.formatDate(decision.date),
      result: (decision.outcome && decision.outcome.result) || 'recorded',
      totals: counted.totals,
      seats: counted.seats,
      // Rejected with more for than against: the picture says what it took.
      needed: decision.votesNeeded && (decision.outcome || {}).result === 'rejected' &&
        counted.totals.for > counted.totals.against ? decision.votesNeeded : null,
      url: url,
      geo: geoData,
      positions: positions
    });
    if (!blob) return null;

    // Named for the vote as well as the day, so a folder of these can be told
    // apart and matched back to what it shows.
    return new File([blob], 'eu-tracker-' + decision.date + '-' + shortId(decision) + '.png',
      { type: 'image/png' });
  }

  /* Drawn in the gaps, when the vote opens. If the reader moves on first the
     result is thrown away: the key it was drawn for no longer matches. */
  function primeStory() {
    const decision = state.decision;
    if (!decision || !window.Story || !geoData) return;
    const key = storyKey(decision);
    if (story.key === key) return;

    story = { key: key, file: null, url: shareUrl() };
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    const soon = window.requestIdleCallback ||
      function (fn) { return window.setTimeout(fn, 300); };
    soon(function () {
      if (story.key !== key) return;
      drawStory(decision, story.url).then(function (file) {
        if (story.key !== key) return;
        story.file = file;
        showPreview(file);
      }, function () {
        // Nothing to do: the tap will draw it the slow way and say so.
        showPreview(null);
      });
    });
  }

  /* The drawn card, put on screen at the size of a thumbnail. The address it
     was drawn from is released when it is replaced: one of these is a couple
     of hundred kilobytes, and a reader working through a sitting would collect
     one per vote otherwise. */
  let previewUrl = null;

  function showPreview(file) {
    const figure = document.querySelector('.story-preview');
    if (!figure) return;
    const image = figure.querySelector('img');
    const caption = figure.querySelector('figcaption');

    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }

    if (!file) {
      figure.classList.add('is-empty');
      caption.textContent = 'Drawn when you share it';
      return;
    }
    previewUrl = URL.createObjectURL(file);
    image.src = previewUrl;
    image.hidden = false;
    image.alt = 'The picture this vote makes: its title, its result, the ' +
      'numbers, and the Union painted by the vote.';
    figure.classList.add('is-ready');
    caption.textContent = 'What gets posted';
  }

  /* Hands one payload to the sheet, synchronously, inside the tap.

     One payload, not three tried in turn: activation is spent by the first
     call, so a retry after a refusal is refused again for a different reason
     and only muddies what went wrong. The shape is chosen up front instead,
     by asking the browser which it will take. */
  function offerStory(file, decision, url) {
    if (!navigator.share) return null;
    const shapes = [
      // The address as its own field, so an app with a place for a link fills
      // it in rather than trailing it after a sentence...
      { files: [file], text: shareText(decision), url: url },
      // ...and written into the words for one that has not.
      { files: [file], text: shareText(decision) + ' ' + url },
      { files: [file] }
    ];
    let payload = null;
    for (let i = 0; i < shapes.length && !payload; i++) {
      if (!navigator.canShare || navigator.canShare(shapes[i])) payload = shapes[i];
    }
    if (!payload) return null;
    return navigator.share(payload);
  }

  /* The file, saved. What a laptop gets, and the last resort on a phone. */
  function keepStory(file) {
    const href = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = href;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(href); }, 4000);
  }

  /* Asked for, never waited on. A refusal is not worth a message: the reader
     is on their way to another app and the address is on the page behind
     them. */
  function copyQuietly(url) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return;
    try {
      const written = navigator.clipboard.writeText(url);
      if (written && written.catch) written.catch(function () { /* refused */ });
    } catch (error) { /* no clipboard */ }
  }

  /* When the sheet did not come and the picture was saved instead, the reader
     is holding everything they need and no way to get where they are going.
     This is that way: it opens Instagram, where the saved picture is one swipe
     up in the story camera and the link is already on the clipboard.

     www.instagram.com rather than a scheme of the kind instagram://…. Both
     phones treat the address as a link into the installed app, and it is the
     only form that also does something sensible when the app is not there —
     an unhandled scheme opens nothing at all and says nothing about why. */
  function openInstagram(root) {
    const way = (root || document).querySelector('.share-open-ig');
    if (way) way.hidden = false;
  }

  function shareStory(button) {
    if (!window.Story || !state.decision) return;
    const decision = state.decision;
    // The button carries a mark beside its words, so only the words change.
    const label = button.querySelector('span') || button;
    const said = label.textContent;
    const say = function (words) { label.textContent = words; };
    const restore = function () {
      window.setTimeout(function () { say(said); button.disabled = false; }, 1600);
    };
    const failed = function () {
      say('Could not draw it');
      restore();
    };

    const ready = story.file && story.key === storyKey(decision) ? story.file : null;
    const url = ready ? story.url : shareUrl();

    /* The clipboard used to be written first. It is written second now, and
       the order is the whole of the fix.

       Both calls want the transient activation the tap grants, and the first
       one to ask can spend it. A Safari that treats writeText as spending it
       leaves navigator.share to throw NotAllowedError, which lands in the
       branch below that saves the picture — so the button copied a link,
       downloaded a file, and never opened the sheet where Instagram is. That
       is exactly what it looked like from the outside: "it copies the link".

       So the sheet is asked for first, inside the tap, and the clipboard is
       asked for immediately after, in the same turn, before anything is
       awaited. If the clipboard is refused nothing is lost: the address is in
       the field under the card, and it rides in the share payload for every
       app with a place to put it. */
    if (ready) {
      const shared = offerStory(ready, decision, url);
      copyQuietly(url);
      if (shared) {
        button.disabled = true;
        shared.then(function () {
          say('Shared');
          shareNote(STORY_DONE);
          restore();
        }, function (error) {
          // The reader closing the sheet is not a failure and re-opening it
          // would be rude. Anything else means the sheet never came: save the
          // picture, which always works.
          if (!error || error.name === 'AbortError') { restore(); return; }
          keepStory(ready);
          say('Image saved');
          shareNote(STORY_SAVED);
          openInstagram(button.closest('.share-card'));
          restore();
        });
        return;
      }
      // No share sheet here — a laptop, mostly, where the way into Instagram
      // is not offered because there is no app for it to open.
      keepStory(ready);
      say('Image saved');
      shareNote(STORY_SAVED);
      if (navigator.share) openInstagram(button.closest('.share-card'));
      restore();
      return;
    }

    /* Not drawn yet — the reader was faster than the idle callback. Draw it
       now. The sheet cannot be opened from here on iOS, for the reason above,
       so this saves the picture and says so rather than pretending. */
    button.disabled = true;
    say('Drawing…');
    copyQuietly(url);
    drawStory(decision, url).then(function (file) {
      if (!file) { failed(); return; }
      story = { key: storyKey(decision), file: file, url: url };
      keepStory(file);
      say('Image saved');
      shareNote(STORY_SAVED);
      if (navigator.share) openInstagram(button.closest('.share-card'));
      restore();
    }, failed);
  }

  async function copyLink(button) {
    const text = button.getAttribute('data-copy');
    // Where the control carries a mark beside its words, only the words move.
    const label = button.querySelector('span') || button;
    const original = label.textContent;
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (error) {
      // Clipboard access can be refused; fall back to selecting the text so the
      // reader can copy it themselves.
      const field = document.createElement('input');
      field.value = text;
      field.className = 'copy-fallback';
      button.after(field);
      field.select();
      copied = document.execCommand && document.execCommand('copy');
      field.remove();
    }
    label.textContent = copied ? 'Link copied' : text;
    window.setTimeout(function () { label.textContent = original; }, copied ? 1600 : 6000);
  }

  /* A search and its filters: "#/search?q=ukraine&topic=Energy&from=2026-01-01".
     Only where nothing is open: what is open has an address of its own. */
  const ASKED = { topic: 'topics', country: 'countries', committee: 'committees' };

  function searchAddress() {
    const said = new URLSearchParams();
    if (state.query) said.set('q', state.query);
    Object.keys(ASKED).forEach(function (name) {
      state[ASKED[name]].forEach(function (value) { said.append(name, value); });
    });
    if (state.from) said.set('from', state.from);
    if (state.until) said.set('until', state.until);
    return '#/search?' + said.toString();
  }

  function openSearch(text) {
    const said = new URLSearchParams(text || '');
    const day = function (name) {
      const value = said.get(name) || '';
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
    };
    state.from = day('from');
    state.until = day('until');
    Object.keys(ASKED).forEach(function (name) { state[ASKED[name]] = said.getAll(name).slice(0, 40); });
    showFilterCount();
    ask((said.get('q') || '').slice(0, 200));
    if (filtering()) loadEveryTerm();
  }

  function readHash() {
    const search = (location.hash || '').match(/^#\/search\?(.*)$/);
    if (search) return { search: search[1], decisionId: null, code: null };
    const parts = (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
    // "#/compare/256990/197400": two members side by side.
    if (parts[0] === 'compare' && /^\d{1,9}$/.test(parts[1] || '') && /^\d{1,9}$/.test(parts[2] || '')) {
      return { compare: [parts[1], parts[2]], decisionId: null, code: null };
    }
    // "#/mep/197400": one member's page.
    if (parts[0] === 'mep' && /^\d{1,9}$/.test(parts[1] || '')) {
      return { member: parts[1], decisionId: null, code: null };
    }
    // "#/DE": a country, with no vote open. "#/GB": one of the neighbours.
    const code = (parts[0] || '').toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && (statesByCode[code] || (outside && outside[code]))) {
      return { decisionId: null, code: code };
    }
    return {
      decisionId: resolveId(parts[0]),
      code: (parts[1] || '').toUpperCase() || null
    };
  }

  /* What an address names: the real ones, "v/195719/#DE", "m/256990/" and
     "c/256990/?with=197439", and the ones after a hash, which readHash knows. */
  function readAddress() {
    const at = location.href.indexOf(SITE) === 0 && !/^#\//.test(location.hash)
      && location.pathname.slice(new URL(SITE).pathname.length).match(/^([vmc])\/(\d{1,9})\/?$/);
    if (!at) return readHash();
    const other = (location.search.match(/[?&]with=(\d{1,9})(?:&|$)/) || [])[1];
    if (at[1] === 'c' && other) return { compare: [at[2], other], decisionId: null, code: null };
    if (at[1] !== 'v') return { member: at[2], decisionId: null, code: null };
    return { decisionId: resolveId(at[2]), code: location.hash.slice(1).toUpperCase() || null };
  }

  /* Open what an address names. In its place: no step is taken, because the
     entry the reader is on is already that address's own. */
  async function follow(route, inPlace) {
    const options = { fromHistory: Boolean(inPlace) };
    if (route.compare) {
      await needMembers();
      await showCompare(route.compare[0], route.compare[1], options);
    } else if (route.member) {
      await showMember(route.member, options);
    } else if (route.search !== undefined || (inPlace && !route.decisionId && !route.code)) {
      // A search, or the start page with none.
      clearDecision(options);
      openSearch(route.search);
    } else {
      // A neighbour first: the United Kingdom is one, and among the states its
      // former members sat for as well, which have no record to open.
      const near = Boolean(route.code && outside && outside[route.code]);
      await loadDecision(route.decisionId, near ? null : route.code, options);
      // Unless the reader has moved on meanwhile.
      const still = !state.member && !state.compare && Boolean(state.decision) === Boolean(route.decisionId);
      if (near && still) selectOutside(route.code, options);
    }
  }

  /* The address says what is open, so it can be copied from the top of the
     browser at any moment, and a reload or a bookmark comes back to it. It is
     the address "Copy link" gives: a real page with its own preview picture.

     The rest of the site is written with relative addresses, and the <base>
     the page starts with keeps those pointing where they did. A copy without
     one (a single file) has no such pages, and names things after the hash. */
  const BASE = document.querySelector('base');
  const SITE = BASE ? BASE.href : location.origin + location.pathname.replace(/index\.html$/, '');
  const START_TITLE = document.title;
  const CANONICAL = document.querySelector('link[rel="canonical"]');
  const OG_URL = document.querySelector('meta[property="og:url"]');
  const PUBLISHED = CANONICAL ? CANONICAL.href : SITE;

  function addressNow() {
    const code = state.country || state.outside || '';
    if (state.compare) {
      const pair = [state.compare.a.id, state.compare.b.id];
      return BASE ? 'c/' + pair[0] + '/?with=' + pair[1] : '#/compare/' + pair.join('/');
    }
    if (state.member) return BASE ? 'm/' + state.member.id + '/' : '#/mep/' + state.member.id;
    if (state.decision) {
      const id = shortId(state.decision);
      return BASE && /^\d+$/.test(id) ? 'v/' + id + '/' + (code ? '#' + code : '')
        : '#/' + id + (code ? '/' + code : '');
    }
    return code ? '#/' + code : filtering() ? searchAddress() : '';
  }

  function titleNow() {
    const code = state.country || state.outside;
    const country = code && (statesByCode[code] || (outside && outside[code]) || {}).name;
    const what = state.compare ? state.compare.a.name + ' and ' + state.compare.b.name
      : state.member ? state.member.name
        : state.decision ? state.decision.title
          : country || (state.query ? '“' + state.query + '”' : '');
    return what ? what + ' — EU Tracker' : START_TITLE;
  }

  function syncAddress() {
    if (goingHome) return;
    const address = addressNow();
    const full = BASE ? SITE + address : location.href.replace(/#.*$/, '') + address;
    if (location.href !== full || !history.state || history.state.euTracker !== here) {
      try {
        history.replaceState({ euTracker: here }, '', full);
      } catch (error) {
        // a sandbox that refuses history writes: nothing else to do
      }
    }
    document.title = titleNow();
    // A phone's own Share button sends the canonical address, not the one shown.
    if (CANONICAL) CANONICAL.href = PUBLISHED + address;
    if (OG_URL) OG_URL.content = PUBLISHED + address;
    if (address && address.indexOf('#/search') !== 0) rememberBeen(address);
  }

  // After a letter typed, once the typing rests: browsers refuse an address
  // that changes too often.
  let syncTimer = 0;
  function syncSoon() {
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(syncAddress, 350);
  }

  /* Where this tab has been. A link opened for the first time has the start
     page put behind it, for Back. A reload, or coming back from another site,
     opens the same address again, and must not add one more each time. */
  function been() {
    try {
      return JSON.parse(sessionStorage.getItem('eu-tracker-been')) || [];
    } catch (error) {
      return [];
    }
  }

  function rememberBeen(address) {
    const list = been();
    if (list.indexOf(address) !== -1) return;
    try {
      sessionStorage.setItem('eu-tracker-been', JSON.stringify(list.concat(address).slice(-60)));
    } catch (error) { /* refused: a reload adds a start page behind it */ }
  }

  // The address of what a link names, in the same words as addressNow.
  function addressOf(route) {
    if (route.compare) return 'c/' + route.compare[0] + '/?with=' + route.compare[1];
    if (route.member) return 'm/' + route.member + '/';
    if (route.decisionId) {
      return 'v/' + String(route.decisionId).split('-').pop() + '/' + (route.code ? '#' + route.code : '');
    }
    return route.code ? '#/' + route.code : '';
  }

  /* ---------------------------------------------------------------- render */

  /* Clicking a grey country opens its profile, in the same place a member
     state's record appears. */
  function selectOutside(code, options) {
    const country = outside && outside[code];
    if (!country) return;
    // Opening a neighbour is a step like any other, so Back closes it.
    if (code !== state.outside && !(options && (options.fromHistory || options.replaceStep))) {
      openStep(function () { closeOutside(); }, { country: true });
    }
    state.outside = code;
    if (map) map.setSelected(code);
    state.country = null;
    dom['panel-empty'].hidden = true;
    dom['panel-body'].hidden = false;
    document.getElementById('country-panel').hidden = false;
    document.getElementById('country-panel').classList.remove('is-invite');
    Panel.renderOutside(dom['panel-body'], code, country);
    syncAddress();
    bringPanelIntoView();
  }

  /* A country clicked on the map while a member's record or a comparison is
     open. The country panel stands aside for those, so the click used to
     change nothing that could be seen. Now the country takes their place,
     its members offered at the top, and Back puts the record back as it was:
     one step, the one the reader took. */
  function leaveRecord() {
    if (!state.member && !state.compare) return false;
    const back = wayBack('');
    openStep(function () {
      state.outside = null;
      back.undo();
    }, { country: true, label: back.label });
    clearDecision();
    return true;
  }

  /* Puts the reading column back to its invitation. selectCountry(null) does
     the work; this only makes sure the neighbour is forgotten with it. */
  function closeOutside() {
    state.outside = null;
    selectCountry(null, { replaceStep: true });
  }

  /* Put the country's record where the reader can see it.

     On a narrow screen the panel is far below the map and always has to be
     brought up. On a wide one it sits beside the map, and jumping the page
     when the answer is already on screen would be rude — but the map is tall,
     and a reader who has scrolled down to reach Portugal has left the top of
     that column behind. Then clicking a country changes something they cannot
     see. So the test is not the width of the screen but the simple question of
     whether the answer is actually in front of them. */
  function bringPanelIntoView() {
    const panel = document.getElementById('country-panel');
    if (!panel) return;
    const box = panel.getBoundingClientRect();
    const height = window.innerHeight || document.documentElement.clientHeight;
    // Enough of it to read: its top on screen, and a few lines of it showing —
    // down to the offer of the country's members, which is what most people
    // open a country for.
    const offer = panel.querySelector('.meps-cta');
    const seen = box.top >= 0 && box.top <= height - Math.min(160, box.height) &&
      (!offer || offer.getBoundingClientRect().bottom <= height);
    if (seen) return;
    panel.scrollIntoView({
      behavior: REDUCED.matches ? 'auto' : 'smooth',
      block: 'start'
    });
  }

  function selectCountry(code, options) {
    const opening = Boolean(code && statesByCode[code]) && code !== state.country;
    // Before anything changes: the step is taken from what is open now.
    if (opening && !(options && options.replaceStep)) {
      openStep(function () { selectCountry(null); }, { country: true });
    }
    state.country = code && statesByCode[code] ? code : null;
    if (state.country || !code) state.outside = null;
    if (map) map.setSelected(state.country);

    // Picking a country narrows the roll-call to its members: the question
    // after clicking Spain is who in Spain voted which way.
    if (state.decision && (roll.country || state.country)) {
      setRoll({ country: state.country || '', tab: state.country ? 'members' : roll.tab });
    }

    // With a vote open and no country picked, one line and not a card: it
    // stood between the reader and the vote.
    document.getElementById('country-panel').classList
      .toggle('is-invite', Boolean(state.decision && !state.country));
    if (!state.country) {
      dom['panel-body'].hidden = true;
      dom['panel-empty'].hidden = false;
      panelLabelled('panel-empty-title');
      document.getElementById('panel-invite').hidden = !state.decision;
      // On landing, the latest plenary leads; once a vote is open the panel
      // is about that vote and goes back to its plain heading.
      const latest = document.getElementById('latest-plenary');
      const landing = !state.decision && !state.member && !state.compare;
      if (latest) {
        latest.innerHTML = landing ? latestPlenary() : '';
        latest.hidden = !landing || !latest.innerHTML;
      }
      document.getElementById('panel-empty-title').textContent = landing && latest && !latest.hidden
        ? 'The latest plenary' : 'Pick a country';
    } else {
      dom['panel-empty'].hidden = true;
      panelLabelled('panel-title');
      if (state.decision) {
        Panel.render(dom['panel-body'], state.decision, statesByCode[state.country],
          shareUrl(state.country));
      } else {
        Panel.renderProfile(dom['panel-body'], statesByCode[state.country],
          shareUrl(state.country));
      }
      if (state.isolate) applyIsolation();
      if (!options || options.scroll !== false) bringPanelIntoView();
    }

    Array.prototype.forEach.call(dom['roll-body'].querySelectorAll('[data-code]'), function (row) {
      row.classList.toggle('is-selected', row.getAttribute('data-code') === state.country);
    });

    syncAddress();
  }

  function renderDecision() {
    const decision = state.decision;
    arrived();

    dom['decision-body'].textContent = decision.bodyLabel;
    dom['decision-body'].className = 'badge badge-' + decision.body;
    dom['decision-date'].textContent = Data.formatDate(decision.date);
    dom['decision-date'].setAttribute('datetime', decision.date);
    dom['decision-title'].textContent = decision.title;
    dom['decision-subtitle'].innerHTML = votedBlock(decision);
    dom['decision-type'].textContent = decision.voteType || '';
    dom['decision-type'].className = 'chip chip-type' + (decision.aside ? ' chip-aside' : '');
    dom['decision-type'].hidden = !decision.voteType;
    dom['decision-summary'].textContent = decision.summary || '';
    dom['decision-asks'].innerHTML = asksBlock(decision);
    dom['decision-asks'].hidden = !(decision.whatItMeans || []).length;



    renderOthers(decision);
    dom['vote-links'].innerHTML = sourceBlock(decision);
    dom['vote-links'].hidden = false;
    votemapBlock(decision).then(function (html) {
      // Only if the reader is still on the same vote.
      if (html && state.decision === decision) dom['vote-links'].insertAdjacentHTML('beforeend', html);
    });

    // Sharing is its own card, below the outcome: the last thing on the brief,
    // where a reader who has read the result is ready to pass it on.
    dom['vote-share'].innerHTML = shareCard(decision);
    armShareCard(dom['vote-share']);
    dom['vote-share'].hidden = false;
    // Draw the picture now, while nobody is waiting for it, so the tap that
    // shares it has nothing left to do but open the sheet.
    primeStory();

    const isSample = decision.status === 'sample';
    dom['decision-status'].hidden = !isSample;
    dom['sample-banner'].hidden = !isSample;

    const costs = hasImpact(decision);
    document.getElementById('tab-impact').hidden = !costs;

    if (!state.layerChosen) {
      setLayer('vote');
    } else if (!costs && state.layer === 'impact') {
      setLayer('vote');
    }

    roll.name = '';
    roll.group = '';
    roll.country = '';
    roll.position = '';
    roll.tab = 'members';
    if (dom['roll-name']) dom['roll-name'].value = '';

    renderOutcome();
    renderRoll();
    paint();
    renderFeed();
    renderMepResults();
  }

  /* The list of votes, as it was: a search that found this vote is still in
     the box, and its answer is under it again. */
  function backToVotes(options) {
    // Carries options.country through, so coming back from a member returns to
    // the country whose list they were opened from.
    clearDecision(options);
    if (options && options.fromHistory) return;
    // Opened by a link, so there is no place to go back to: the list starts
    // here. Not focused on a phone, where that would raise the keyboard.
    if (!window.matchMedia('(pointer: coarse)').matches) dom['search-input'].focus({ preventScroll: true });
    document.getElementById('tracker').scrollIntoView({ block: 'start', behavior: REDUCED.matches ? 'auto' : 'smooth' });
  }

  /* Nothing open: no vote, no member, no country, no neighbour. The start
     page, however the reader arrived at it. */
  function atStart() {
    return !state.decision && !state.member && !state.compare && !state.country && !state.outside;
  }

  /* The Union drawn as one country, on arriving at the start page — by the
     name, by Back, or by opening the site. Only where there is nothing else on
     the map to say: a Back that merely closes a country while a vote stays
     open has a vote to show, and that comes first. */
  function greetHome() {
    if (map && atStart()) map.unite();
  }

  /* True while the way home is unwinding the history, so that the entry it
     lands on is not read as a reader asking for what that entry names. */
  let goingHome = false;

  /* The way home, from anywhere: a vote, a member, a country, a search. It
     undoes every step at once rather than one at a time, and lets the history
     go back the same number, so Back afterwards leaves the site as it would
     have from the start page rather than walking back in through the door the
     reader just came out of. */
  function goHome() {
    const steps = backStack.length;
    if (steps) {
      const start = backStack[0].under;
      goingHome = true;
      try {
        history.go(-steps);
        here = start;
        // Over when the history has moved; and in case it never does.
        window.setTimeout(homeAgain, 1000);
      } catch (error) {
        goingHome = false;   // a browser that will not move: the page is still put back below
      }
    }
    backStack.length = 0;

    dom['search-input'].value = '';
    state.query = '';
    state.country = null;
    clearFilters();
    clearDecision();
    closeOutside();
    labelBack();
    window.scrollTo({ top: 0, behavior: REDUCED.matches ? 'auto' : 'smooth' });
    // And the map says what the name means: for a few seconds the internal
    // frontiers go and the Union is one country, outlined in its own gold.
    // After clearDecision, which stops whatever the map was doing.
    greetHome();
  }

  function homeAgain() {
    if (!goingHome) return;
    goingHome = false;
    syncAddress();   // whatever that entry named, home has no address of its own
  }

  /* What a link opens has a place kept for it until it is there (the head of
     index.html, and .opening in the stylesheet). Given up as it is filled, or
     when it turns out there is nothing to fill it with. */
  const ROOT = document.documentElement;
  function arrived() {
    ROOT.removeAttribute('data-opening');
  }

  /* Nothing open: the map is the Union, the list is the way in. */
  function clearDecision(options) {
    arrived();
    asked += 1;   // whatever is still on its way is no longer wanted
    if (map) map.stop();
    state.decision = null;
    state.member = null;
    state.compare = null;
    dom['member-section'].hidden = true;
    dom['compare-section'].hidden = true;
    document.getElementById('country-panel').hidden = false;
    state.isolate = null;
    state.layerChosen = false;
    state.layer = 'vote';
    dom['decision-section'].hidden = true;
    document.querySelector('.layer-tabs').hidden = true;
    dom['map-hint'].textContent = 'Click a member state for its profile and its MEPs, or ' +
      'pick a vote from the list.';
    // Nothing open: the line is the way in, and is said out loud again.
    dom['map-hint'].classList.remove('is-quiet');
    if (map) map.revealAll();
    paint();
    renderFeed();
    renderMepResults();
    // Coming back, a country that was open is open again; its step is still
    // there from when it was opened.
    selectCountry((options && options.country) || null,
      { scroll: false, replaceStep: Boolean(options && options.fromHistory) });
  }

  async function loadDecision(id, code, options) {
    if (!id) {
      clearDecision({ country: code, fromHistory: Boolean(options && options.fromHistory) });
      return false;
    }
    // Back has to undo the step the reader actually took. Opening a vote from
    // a member's own list is a step out of that member's record, not out of
    // the vote list: going back has to put them where they were, with the
    // country they had open if they had one.
    const fromHistory = Boolean(options && options.fromHistory);
    const step = !fromHistory && (!state.decision || state.decision.id !== id)
      ? wayBack('[data-id="' + id + '"]') : null;
    const find = function (other) {
      const asked = String(other || id);
      return index.decisions.find(function (item) {
        return item.id === asked || String(item.sourceId) === asked;
      });
    };
    let entry = find();
    /* An earlier Parliament's votes are not in the index the page starts with:
       they sit in their own file and are fetched when a reader unfolds that
       Parliament. A link naming one of them unfolds nothing, so the vote was
       simply not found and the page sat there showing the map — which is every
       one of the 2,982 ninth-term votes, each of whose own page carries a link
       saying "see how every country and every MEP voted".

       So a link that names a vote this page has not got is a reason to fetch
       the rest, not a reason to give up. */
    const wanted = await bring(async function () {
      if (!entry) {
        const files = (index.terms || []).filter(function (row) { return row.file; });
        for (const row of files) await loadTerm(Number(row.term), row.file);
        entry = find();
        if (!entry && files.some(function (row) { return !loadedTerms.has(Number(row.term)); })) {
          throw new Error('The earlier votes could not be loaded');
        }
        // A card shared once and since replaced by another vote on the same
        // text (scripts/fold-pieces.mjs) leads to the one that stands now.
        if (!entry) {
          const moved = await Data.getJSON('data/reference/moved.json').catch(function () { return {}; });
          const now = moved[String(id).split('-').pop()];
          if (now) entry = find(now);
        }
      }
      if (!entry) return 'nothing';
      if (!cache[entry.id]) {
        const loaded = await Promise.all([Data.getJSON(recordFile(entry)), needMembers()]);
        // Without the names there is no roll-call to show, and a record kept
        // without them would stay that way.
        if (!directory) throw new Error('The members could not be loaded');
        cache[entry.id] = Data.expandBallots(loaded[0], directory);
      }
      return 'found';
    }, step);
    if (!wanted) return false;
    if (wanted === 'nothing') {
      // A link to a vote that is not on file: the start page, with no step to
      // undo that would lead to the same page.
      if (step) history.back();
      else clearDecision({ country: code, fromHistory: fromHistory });
      return false;
    }
    const changed = !state.decision || state.decision.id !== entry.id;
    state.member = null;
    state.compare = null;
    state.asking = false;
    dom['member-section'].hidden = true;
    dom['compare-section'].hidden = true;
    document.getElementById('country-panel').hidden = false;
    state.decision = cache[entry.id];
    // What was put to the vote is read once, at build time, from the label
    // (scripts/lib/vote-types.mjs); the index carries it, the record does not.
    if (entry.voteType) state.decision.voteType = entry.voteType;
    if (entry.aside) state.decision.aside = true;
    state.isolate = null;
    dom['decision-section'].hidden = false;
    document.querySelector('.layer-tabs').hidden = false;
    dom['map-hint'].textContent = 'Click a member state to open its record. ' +
      'Click the sea to close it. Arrow keys move between countries.';
    // Kept for a screen reader, taken out of the way for everyone else: with a
    // vote open the map is showing the vote, and an instruction has no business
    // standing between the reader and it.
    dom['map-hint'].classList.add('is-quiet');
    renderDecision();
    // As it was: the names being filtered, the tab, the country.
    if (options && options.roll) {
      if (dom['roll-name']) dom['roll-name'].value = options.roll.name;
      setRoll(options.roll);
    }
    selectCountry(code || null, { scroll: false, replaceStep: fromHistory });
    // The result plays on the map once, when the vote is opened.
    if (fromHistory) animateOutcome(0);
    else if (changed) playReveal();

    // On one column the vote opens above the map, which is above the list the
    // reader just tapped: without this they would be left looking at the list
    // with the answer off the top of the screen. On two columns too, when it
    // was opened from further down the page (a member's list of votes, a
    // comparison): the vote starts at its title, as a member and a comparison
    // start at theirs. Opened by a link it is under the site's name already,
    // and nothing moves.
    const brief = document.querySelector('.decision-brief');
    if (changed && !fromHistory && brief) {
      const top = brief.getBoundingClientRect().top;
      if (top < 0 || (ONE_COLUMN.matches && top > window.innerHeight * 0.6)) {
        brief.scrollIntoView({ behavior: REDUCED.matches ? 'auto' : 'smooth', block: 'start' });
      }
    }
    return true;
  }

  /* The outcome first — the whole Union in the colour of the result — then
     each member state turning to its own vote, west to east. */
  function playReveal() {
    if (!map || !state.decision) return;
    const result = (state.decision.outcome && state.decision.outcome.result) || 'recorded';
    const hold = REDUCED.matches ? 0 : 620;
    map.play('result-' + result, { hold: hold, step: 46 });
    animateOutcome(hold);
  }

  function setLayer(layer, chosen) {
    // "Against" means nothing once the map is showing what a decision costs. A bloc
    // still does, so that one stays.
    if (layer !== state.layer && state.isolate && state.isolate.kind === 'layer') {
      state.isolate = null;
    }
    state.layer = layer;
    if (chosen) state.layerChosen = true;
    // One button now, and it is a switch rather than one of a pair: pressed
    // means the map is showing what the vote costs.
    Array.prototype.forEach.call(document.querySelectorAll('[data-layer]'), function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-layer') === layer));
    });
    dom['map-heading'].textContent = LAYERS[layer].heading;
    dom['map-hint'].textContent = LAYERS[layer].hint;
    paint();
  }

  /* ---------------------------------------------------------------- start */

  async function start() {
    try {
      const [reference, geo, decisionIndex, plenary, neighbours, blocs] =
        await Promise.all([
        Data.getJSON('data/reference/member-states.json'),
        Data.getJSON('data/eu-countries.geo.json'),
        Data.getJSON('data/decisions/index.json'),
        Data.getJSON('data/reference/plenary-calendar.json').catch(function () {
          return { sessions: [] };
        }),
        Data.getJSON('data/reference/neighbours.json').catch(function () { return null; }),
        // Parties worth following as a bloc: the Parliament records a member's
        // group but not the party they were elected for, so the membership is
        // kept here, by person id.
        Data.getJSON('data/reference/delegations.json').catch(function () { return null; })
      ]);
      calendar = plenary || { sessions: [] };
      outside = (neighbours && neighbours.countries) || {};
      delegations = (blocs && blocs.delegations) || [];

      document.body.classList.remove('is-loading');

      // A placeholder that fits the box it is in. The long one was clipped
      // mid-word on a phone, and on a laptop too ("…a procedure reference,
      // a"), which reads as a broken field. The longest that fits is used,
      // measured in the field's own font, and again when the window resizes.
      fitPlaceholder();
      window.addEventListener('resize', fitPlaceholder);

      states = reference.states;
      seatsTerm = (reference.metadata && reference.metadata.termNumber) || 10;
      statesByCode = {};
      states.forEach(function (item) { statesByCode[item.code] = item; });
      /* And the states that have left. The ninth term opened with the United
         Kingdom in it, so 26 sitting days of this archive record votes by
         members it sent, and a card reading "GB" where every other reads
         "Ireland" is the site failing to say who voted. They are named and
         nothing more: no seats, no population, no memberships — a former
         member state takes no part in the sitting Parliament, and none of the
         arithmetic on this site may treat it as though it did. */
      (reference.former || []).forEach(function (item) {
        if (!statesByCode[item.code]) statesByCode[item.code] = item;
      });
      Panel.setStates(states);
      index = decisionIndex;

      const counts = index.decisions.reduce(function (totals, item) {
        totals[item.body] = (totals[item.body] || 0) + 1;
        return totals;
      }, {});
      // Institutions with nothing in them are not offered as filters: an empty
      // shelf reads as a broken site rather than an honest gap.
      Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (button) {
        const body = button.getAttribute('data-filter');
        button.hidden = body !== 'all' && !counts[body];
      });
      manyBodies = Object.keys(counts).filter(function (key) { return counts[key]; }).length > 1;

      /* Two facts, and both read from the records rather than
         written here. The date used to say "since 16 July 2024", which was true
         when this site held one Parliament and stopped being true the day it
         gained another — 2,637 votes of the previous term sat behind a line
         claiming the record began in 2024. */
      const seats = chamberSeats(null);
      const held = (index.terms && index.terms.length ? index.terms : null);
      const began = held
        ? held.map(function (row) { return row.from; }).filter(Boolean).sort()[0]
        : (index.decisions[index.decisions.length - 1] || {}).date;
      document.getElementById('intro-stats').textContent =
        (seats ? seats + ' seats · ' : '') +
        (began ? 'since ' + Data.formatDate(began) : '');

      index.decisions.forEach(function (item) {
        if (item.sourceId) bySourceId[item.sourceId] = item;
      });

      renderPlenary();

      geoData = geo;
      map = new EUMap(dom.map, geo, {
        // Clicking a country a second time closes it again. The map is the
        // way in and the same click is the way out, which is what a reader
        // tries first — and it goes back through the history step the first
        // click pushed, so Back and the second click end in the same place.
        onSelect: function (code) {
          if (code && code === state.country) {
            closeCountry();
            return;
          }
          if (code && leaveRecord()) {
            selectCountry(code, { replaceStep: true });
            return;
          }
          selectCountry(code);
        },
        onDeselect: function () {
          if (state.country || state.outside) closeCountry();
        },
        onHover: function (code) { setHovered(code); },
        onOutside: function (code) {
          if (code && code === state.outside) {
            closeCountry();
            return;
          }
          if (code && outside && outside[code] && leaveRecord()) {
            selectOutside(code, { replaceStep: true });
            return;
          }
          selectOutside(code);
        }
      });

      // A shared link opens what it names, with the start page behind it; an
      // address this tab has been to before opens where it is.
      const route = readAddress();
      const again = been().indexOf(addressOf(route)) !== -1;
      if (!again) syncAddress();   // the start page's, until the link's step is taken
      await follow(route, again);
      // Opening the site on nothing in particular: the Union, once, before the
      // reader starts. A shared link naming a vote has that to show instead.
      greetHome();
      // The member files, in the background once the page has drawn, so a
      // search or a vote opened a moment later rarely waits for them.
      (window.requestIdleCallback || function (fn) { return setTimeout(fn, 1500); })(
        function () { needMembers(); }, { timeout: 4000 });
      dom['session-list'].addEventListener('click', function (event) {
        const card = event.target.closest('.decision-card');
        if (card) {
          loadDecision(card.getAttribute('data-id'), state.country);
          return;
        }
        if (event.target.closest('#show-more')) {
          // The button is rebuilt with the list, so keyboard focus would fall
          // back to the top of the page. It goes to the first new card instead.
          const before = state.shown;
          state.shown += PAGE;
          renderFeed();
          const next = dom['session-list'].querySelectorAll('.decision-card')[before];
          if (next) next.focus();
          return;
        }
        const word = event.target.closest('[data-ask]');
        if (word) {
          ask(word.getAttribute('data-ask'));
          dom['search-input'].focus({ preventScroll: true });
          return;
        }
        if (event.target.closest('[data-unfilter]')) {
          clearFilters();
          return;
        }
        if (event.target.closest('#unfold-all')) {
          state.unfolded = !state.unfolded;
          unfoldedSessions.clear();
          foldedSessions.clear();
          renderFeed();
        }
      });

      // Which sessions are open is the reader's place in the list. Remember it,
      // so closing a vote puts them back where they were rather than at the top
      // of a folded list.
      dom['session-list'].addEventListener('toggle', function (event) {
        const details = event.target.closest('.session, .year, .term');
        if (!details) return;
        const key = details.getAttribute('data-session');
        if (details.open) {
          unfoldedSessions.add(key);
          foldedSessions.delete(key);
        } else {
          unfoldedSessions.delete(key);
          foldedSessions.add(key);
        }

        const file = details.getAttribute('data-term-file');
        if (details.open && file) loadTerm(Number(details.getAttribute('data-term')), file);

        /* A plenary opened for the first time builds its cards now. The feed
           around it is left alone: rebuilding it would throw away every other
           fold's state and cost more than the cards it is trying to save. */
        if (details.open && details.classList.contains('session')) {
          const list = details.querySelector('.decision-list[data-unbuilt]');
          if (list) {
            const items = cardsByKey[list.getAttribute('data-unbuilt')] || [];
            list.innerHTML = items.map(function (item) { return decisionCard(item, true); }).join('');
            list.removeAttribute('data-unbuilt');
          }
        }
      }, true);

      Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (button) {
        button.addEventListener('click', function () {
          setFilter(button.getAttribute('data-filter'));
        });
      });

      wireFilters();

      dom['search-input'].addEventListener('input', function (event) {
        setQuery(event.target.value);
        if (state.query) liftSearch();
      });
      dom['search-input'].addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && dom['search-input'].value) {
          event.stopPropagation();
          ask('');
        } else if (event.key === 'Enter') {
          event.preventDefault();
          searchNow();
        } else if (event.key === 'ArrowDown') {
          // Down goes into what was found, as it does in any list of answers.
          const first = document.querySelector('#mep-results .mep-hit, #session-list:not([hidden]) .decision-card');
          if (first && state.query) {
            event.preventDefault();
            first.focus();
          }
        }
      });
      /* Typing already searches. The button is for the reader who has typed and
         is waiting to be asked — and on a phone it takes the keyboard away,
         which is the difference between seeing two results and seeing none. */
      /* Guarded, because everything below runs inside the try that shows "The
         votes could not be loaded". A control that is absent — an older
         index.html served from a cache beside a newer script, say — used to
         throw here and take the whole site down with a message about the
         records, which were fine. A missing button should cost its own
         button. */
      if (dom['search-go']) dom['search-go'].addEventListener('click', searchNow);

      function searchNow() {
        setQuery(dom['search-input'].value);
        if (!state.query) {
          dom['search-input'].focus();
          return;
        }
        if (ONE_COLUMN.matches) dom['search-input'].blur();
        liftSearch();
      }

      dom['mep-results'].addEventListener('click', function (event) {
        if (event.target.closest('#mep-more')) {
          // The button goes as the list grows: keyboard focus moves on to the
          // first of the members it brought in.
          const before = dom['mep-results'].querySelectorAll('.member-hit').length;
          everyMember = true;
          renderMepResults();
          const next = dom['mep-results'].querySelectorAll('.member-hit')[before];
          if (next) next.focus({ preventScroll: true });
          return;
        }
        const hit = event.target.closest('.mep-hit');
        if (!hit) return;
        const code = hit.getAttribute('data-code');
        if (hit.hasAttribute('data-member')) showMember(hit.getAttribute('data-member'));
        else if (!seated(code) && outside && outside[code]) selectOutside(code);
        else if (code !== state.country) selectCountry(code);
        else bringPanelIntoView();
      });

      // A delegation's members open their own record, and so does the member
      // who leads on the text, like every other name on the page.
      [dom.outcome, dom['decision-subtitle']].forEach(function (part) {
        part.addEventListener('click', function (event) {
          const person = event.target.closest('[data-member]');
          if (person) showMember(person.getAttribute('data-member'));
        });
      });

      if (dom['vote-others']) dom['vote-others'].addEventListener('click', function (event) {
        const row = event.target.closest('[data-id]');
        if (row) loadDecision(row.getAttribute('data-id'), state.country);
      });
      dom['member-votes'].addEventListener('click', function (event) {
        if (event.target.closest('.compare-more-votes')) {
          const before = memberLimit;
          memberLimit += MEMBER_PAGE;
          renderMemberVotes();
          // Keyboard focus goes on to the first of the votes it brought in.
          const next = dom['member-votes'].querySelectorAll('.member-vote')[before];
          if (next) next.focus({ preventScroll: true });
          return;
        }
        const row = event.target.closest('.member-vote');
        if (row) loadDecision(row.getAttribute('data-id'), state.country);
      });

      dom['member-filter'].addEventListener('input', function () {
        memberLimit = MEMBER_PAGE;
        renderMemberVotes();
      });
      // The numbers at the top, and the buttons over the list, choose which of
      // their votes it shows.
      [['member-totals', true], ['member-summary', true], ['member-show', false]].forEach(function (place) {
        if (dom[place[0]]) dom[place[0]].addEventListener('click', function (event) {
          const button = event.target.closest('[data-show]');
          if (button) showMemberVotes(button.getAttribute('data-show'), place[1]);
        });
      });

      // Comparing two members. Guarded like the search button: an older
      // index.html beside this script has none of these.
      if (dom['compare-open'] && dom['compare-section']) {
        dom['compare-open'].addEventListener('click', function () {
          if (dom['compare-picker'].hidden) openComparePicker();
          else closeComparePicker();
        });
        dom['compare-search'].addEventListener('input', renderCompareResults);
        dom['compare-search'].addEventListener('keydown', function (event) {
          const first = dom['compare-results'].querySelector('[data-compare]');
          if (event.key === 'Enter' && first) {
            event.preventDefault();
            first.click();
          } else if (event.key === 'ArrowDown' && first) {
            event.preventDefault();
            first.focus();
          } else if (event.key === 'Escape') {
            closeComparePicker();
            dom['compare-open'].focus();
          }
        });
        dom['compare-results'].addEventListener('keydown', function (event) {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          const hits = Array.prototype.slice.call(dom['compare-results'].querySelectorAll('[data-compare]'));
          const at = hits.indexOf(document.activeElement);
          if (at === -1) return;
          event.preventDefault();
          if (event.key === 'ArrowUp' && at === 0) dom['compare-search'].focus();
          else if (hits[at + (event.key === 'ArrowDown' ? 1 : -1)]) hits[at + (event.key === 'ArrowDown' ? 1 : -1)].focus();
        });
        dom['compare-results'].addEventListener('click', function (event) {
          const hit = event.target.closest('[data-compare]');
          if (hit && state.member) showCompare(state.member.id, hit.getAttribute('data-compare'));
        });
        dom['compare-section'].addEventListener('click', onCompareClick);
        dom['compare-filter'].addEventListener('input', function () {
          if (state.compare) state.compare.limit = null;
          renderCompareVotes();
        });
      }

      dom['back-from-member'].addEventListener('click', closeScreen);

      // Escape closes the open country from anywhere on the page.
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && state.country) closeCountry();
      });

      dom['panel-body'].addEventListener('click', function (event) {
        if (event.target.closest('.panel-close')) {
          closeCountry();
          return;
        }
        const inRoll = event.target.closest('.show-in-roll');
        if (inRoll) {
          setRoll({ country: inRoll.getAttribute('data-country'), tab: 'members' });
          dom.roll.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        const seats = event.target.closest('.seat-toggle');
        if (seats) {
          toggleCountryMembers(seats);
          return;
        }
        const person = event.target.closest('[data-member]');
        if (person) {
          showMember(person.getAttribute('data-member'));
          return;
        }
        const group = event.target.closest('[data-group]');
        if (group) {
          setRoll({ group: group.getAttribute('data-group'), tab: 'members' });
          dom.roll.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        const chip = event.target.closest('[data-bloc]');
        if (chip) setIsolate('bloc', chip.getAttribute('data-bloc'));
      });

      Array.prototype.forEach.call(document.querySelectorAll('[data-layer]'), function (button) {
        const layer = button.getAttribute('data-layer');
        button.addEventListener('click', function () {
          // A switch: pressing it again puts the vote back on the map.
          setLayer(state.layer === layer ? 'vote' : layer, true);
        });
      });

      // One step back, wherever the reader is: the same door Back uses, so the
      // two can never disagree. With nothing left to undo it goes home.
      dom['map-back'].addEventListener('click', function () {
        closeStep(function () { goHome(); });
      });

      dom['brand-home'].addEventListener('click', function () { goHome(); });


      dom.legend.addEventListener('click', function (event) {
        const button = event.target.closest('[data-isolate]');
        if (button) setIsolate('layer', button.getAttribute('data-isolate'));
      });

      // Copy-link controls, wherever they appear. They are real links, so a
      // modifier click opens them in a tab as any link would; a plain click
      // copies the address instead of reloading the page you are already on.
      document.addEventListener('click', function (event) {
        const story = event.target.closest('.share-story');
        if (story) {
          shareStory(story);
          return;
        }
        const control = event.target.closest('[data-copy]');
        if (!control) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        copyLink(control);
      });

      // The bar is a filter: click "Against" to see only those who did.
      dom['roll-bar'].addEventListener('click', function (event) {
        const segment = event.target.closest('[data-position]');
        if (!segment) return;
        const position = segment.getAttribute('data-position');
        setRoll({ position: roll.position === position ? '' : position, tab: 'members' });
        dom['roll-count'].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });

      Array.prototype.forEach.call(document.querySelectorAll('[data-roll-tab]'), function (tab) {
        tab.addEventListener('click', function () {
          setRoll({ tab: tab.getAttribute('data-roll-tab') });
        });
      });

      dom['roll-name'].addEventListener('input', function (event) {
        setRoll({ name: event.target.value.trim() });
      });
      dom['roll-group'].addEventListener('change', function (event) {
        setRoll({ group: event.target.value });
      });
      dom['roll-country'].addEventListener('change', function (event) {
        setRoll({ country: event.target.value });
      });
      dom['roll-position'].addEventListener('change', function (event) {
        setRoll({ position: event.target.value });
      });
      dom['roll-reset'].addEventListener('click', function () {
        dom['roll-name'].value = '';
        setRoll({ name: '', group: '', country: '', position: '' });
      });

      dom['roll-body'].addEventListener('click', function (event) {
        const member = event.target.closest('[data-member]');
        if (member) {
          showMember(member.getAttribute('data-member'));
          return;
        }
        const country = event.target.closest('[data-country]');
        if (country) selectCountry(country.getAttribute('data-country'));
        const group = event.target.closest('[data-group]');
        if (group) {
          setRoll({ group: group.getAttribute('data-group'), tab: 'members' });
          dom.roll.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });

      dom['roll-body'].addEventListener('mouseover', function (event) {
        const row = event.target.closest('[data-code]');
        setHovered(row ? row.getAttribute('data-code') : null);
      });
      dom['roll-body'].addEventListener('mouseleave', function () { setHovered(null); });

      dom['back-to-votes'].addEventListener('click', closeScreen);

      window.addEventListener('popstate', async function (event) {
        const key = event.state && event.state.euTracker;
        if (goingHome) {
          here = key || here;
          homeAgain();
          return;
        }
        // A link typed over this one: the hashchange that follows opens it.
        if ((!key && location.hash) || key === here) return;
        const at = backStack.findIndex(function (step) { return step.under === key; });
        if (at !== -1) {
          here = key;
          popSteps(at);
        } else {
          await arriveAt(key);
        }
        // Back can close a country and leave the vote up, which has its own
        // thing to show. Only a Back that lands on the start page is home.
        greetHome();
      });

      // Another link followed in the same tab: an entry of its own already.
      window.addEventListener('hashchange', function () {
        if (goingHome || (history.state && history.state.euTracker)) return;
        arriveAt(null);
      });

      // An entry no step here leads to: its address says what to open.
      async function arriveAt(key) {
        here = key || newKey();
        backStack.length = 0;
        labelBack();
        await follow(readAddress(), true);
      }

      // "Skip to the votes" moves within the page. Followed as a link it would
      // leave the address of what is open.
      document.addEventListener('click', function (event) {
        const link = event.target.closest && event.target.closest('a[href^="#"]');
        const target = link && document.getElementById(link.getAttribute('href').slice(1));
        if (!target) return;
        event.preventDefault();
        if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
        target.style.outline = 'none';
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'start' });
      });
    } catch (error) {
      arrived();
      document.body.classList.remove('is-loading');
      document.body.classList.add('has-failed');
      const local = location.protocol === 'file:';
      document.querySelector('main').insertAdjacentHTML('afterbegin',
        '<div class="load-error" role="alert">' +
          '<p><strong>The votes could not be loaded.</strong> ' +
          (local
            ? 'The site reads its records over HTTP, so it cannot run from a ' +
              '<code>file://</code> path. Serve the folder — <code>python3 -m http.server</code> — ' +
              'and open it at <code>localhost</code>.'
            : 'That is usually a connection that dropped mid-request. Nothing is lost; ' +
              'the records are static files and will load on a second try.') +
          '</p>' +
          '<p class="load-error-detail">' + esc(error.message) + '</p>' +
          (local ? '' : '<p><button type="button" class="button-link" id="retry-load">Try again</button></p>') +
        '</div>');
      const retry = document.getElementById('retry-load');
      if (retry) retry.addEventListener('click', function () { location.reload(); });
    }
  }

  start();
})();
