/* Finding what somebody typed.

   Names are typed without their accents: "perez", "laszlo", "kosa", from a
   keyboard that has no á to offer. So both sides are folded before they are
   compared: small letters, no accents, ł read as l and ø as o. A word matches
   where a word starts, as it always has here: "ukrain" finds Ukraine, and
   "euro" does not find the middle of some unrelated word.

   A reader also types the word they know, which is not always the one the
   Parliament uses. SHORT and SAME hold those pairs, few on purpose: only where
   both words name the same thing, so that every vote they bring up is one the
   reader asked about. The page says which other words it looked for.

   And where nothing is found, the nearest word or name that would have found
   something is offered: "immigraton", did you mean "immigration"?

   No markup here, and nothing from the page, so it can be checked on its own
   (tests/import.test.mjs). */
(function (root) {
  'use strict';

  /* Letters that are not an accent on another letter, so taking accents off
     leaves them standing, and the marks a phone types in place of the plain
     ones. */
  const LETTERS = {
    'ł': 'l', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe',
    'ı': 'i', 'ħ': 'h', 'ŋ': 'n', '’': '\'', '‘': '\'', '´': '\'', '\u2010': '-',
    '\u2011': '-', '–': '-', '—': '-', '\u00a0': ' ', '“': '"', '”': '"', '„': '"'
  };
  const folded = Object.create(null);

  function plain(letter) {
    if (folded[letter] === undefined) {
      folded[letter] = LETTERS[letter] !== undefined ? LETTERS[letter]
        : letter.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    return folded[letter];
  }

  function fold(text) {
    return String(text === undefined || text === null ? '' : text)
      .toLowerCase().replace(/[^\x00-\x7f]/g, plain);
  }

  const LETTER = /[\p{L}\p{N}]/u;

  // Whether `word` stands in `text` where a word starts; and, for `whole`,
  // whether it also ends where one ends. Both already folded.
  function has(text, word, whole) {
    let at = text.indexOf(word);
    while (at !== -1) {
      if ((at === 0 || !LETTER.test(text.charAt(at - 1))) &&
          (!whole || !LETTER.test(text.charAt(at + word.length)))) return true;
      at = text.indexOf(word, at + 1);
    }
    return false;
  }

  function wordsOf(query) {
    return fold(query).split(/[\s,;"]+/).filter(Boolean);
  }

  /* The word a reader types, and the words the Parliament writes for the same
     thing: an abbreviation and what it stands for, the everyday name of a
     thing and its name in a title. Nothing that takes a side: a campaign's
     name for a law is not a second name for it here.

     Where a word has several endings, a bar marks how much of it is looked
     for: "agricultur|e" also finds "agricultural". The page shows it whole.

     The short ones are only ever whole words, or "cap" would bring up every
     capital and "ai" every kind of aid. */
  const SHORT = {
    'ai': ['artificial intelligence'],
    'cap': ['common agricultural policy'],
    'cfp': ['common fisheries policy'],
    'dma': ['Digital Markets Act'],
    'dsa': ['Digital Services Act'],
    'ecb': ['European Central Bank'],
    'eib': ['European Investment Bank'],
    'eppo': ['European Public Prosecutor'],
    'ets': ['emissions trading', 'emission allowance|s'],
    'gdpr': ['General Data Protection'],
    'gmo': ['genetically modified'],
    'gmos': ['genetically modified'],
    'uk': ['United Kingdom'],
    'un': ['United Nations'],
    'us': ['United States'],
    'usa': ['United States'],
    'vat': ['value added tax']
  };
  const SAME = {
    'abortion': ['sexual and reproductive health'],
    'brexit': ['withdrawal of the United Kingdom'],
    'cars': ['vehicle|s'],
    'corona': ['covid'],
    'coronavirus': ['covid'],
    'covid': ['coronavirus'],
    'covid19': ['covid|-19', 'coronavirus'],
    'drugs': ['medicinal product|s'],
    'elections': ['electoral'],
    'farmers': ['farm|s', 'agricultur|e'],
    'farming': ['farm|s', 'agricultur|e'],
    'fishing': ['fisher|ies'],
    'flights': ['air passenger|s', 'aviation'],
    'gay': ['LGBT|IQ'],
    'guns': ['firearm|s'],
    'holland': ['Netherlands', 'Dutch'],
    'immigrants': ['migrant|s', 'migration'],
    'immigration': ['migration'],
    'lgbtq': ['LGBT|IQ'],
    'lorries': ['heavy-duty', 'heavy goods'],
    'medicine': ['medicinal product|s'],
    'medicines': ['medicinal product|s'],
    'palestine': ['Palestinian', 'Gaza'],
    'planes': ['aviation', 'aircraft'],
    'refugees': ['asylum', 'international protection'],
    'salaries': ['wage|s', 'equal pay'],
    'trains': ['rail'],
    'trucks': ['heavy-duty', 'heavy goods', 'lorr|ies'],
    'woman': ['women']
  };

  /* What else a country is called: by its people, and by itself. */
  const COUNTRIES = {
    AT: ['Austrian', 'Österreich'],
    BE: ['Belgian', 'België', 'Belgique'],
    BG: ['Bulgarian', 'България'],
    CY: ['Cypriot', 'Κύπρος'],
    CZ: ['Czech Republic', 'Česko'],
    DE: ['German', 'Deutschland'],
    DK: ['Danish', 'Danmark'],
    EE: ['Estonian', 'Eesti'],
    ES: ['Spanish', 'España'],
    FI: ['Finnish', 'Suomi'],
    FR: ['French'],
    GB: ['UK', 'British', 'Great Britain'],
    GR: ['Greek', 'Ελλάδα'],
    HR: ['Croatian', 'Hrvatska'],
    HU: ['Hungarian', 'Magyarország'],
    IE: ['Irish', 'Éire'],
    IT: ['Italian', 'Italia'],
    LT: ['Lithuanian', 'Lietuva'],
    LU: ['Luxembourgish', 'Lëtzebuerg', 'Luxemburg'],
    LV: ['Latvian', 'Latvija'],
    MT: ['Maltese'],
    NL: ['Dutch', 'Holland', 'Nederland'],
    PL: ['Polish', 'Polska'],
    PT: ['Portuguese'],
    RO: ['Romanian', 'România'],
    SE: ['Swedish', 'Sverige'],
    SI: ['Slovenian', 'Slovene', 'Slovenija'],
    SK: ['Slovak', 'Slovensko']
  };

  const own = function (table, key) {
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : [];
  };
  const stem = function (word) { return fold(word.split('|')[0]); };

  // The other words a query is also looked for under, as they are written.
  function also(query) {
    const said = [];
    wordsOf(query).forEach(function (word) {
      own(SHORT, word).concat(own(SAME, word)).forEach(function (other) {
        const whole = other.replace('|', '');
        if (said.indexOf(whole) === -1) said.push(whole);
      });
    });
    return said;
  }

  // A country's other names, for the text its members are found by.
  function countryNames(code) {
    return own(COUNTRIES, code);
  }

  /* The countries whose name begins with what was typed, or one of their
     other names: "dutch", "czech rep", "polska". From three letters on, or
     every country would be offered for its first. */
  function countries(query, states) {
    const typed = wordsOf(query).join(' ').replace(/^the /, '');
    if (typed.length < 3 && typed !== 'uk') return [];
    return states.filter(function (state) {
      return [state.name].concat(countryNames(state.code)).some(function (name) {
        return fold(name).indexOf(typed) === 0;
      });
    });
  }

  /* One and many: "batteries" for "battery", "wolf" for "wolves". Compared as
     whole words, so that "taxes" finds "tax" and not "taxonomy". */
  function forms(word) {
    if (word.length < 4 || (word.length < 5 && !/[^aeiou]y$|f$/.test(word))) return [];
    if (/ies$/.test(word)) return [word.slice(0, -3) + 'y'];
    if (/ves$/.test(word)) return [word.slice(0, -3) + 'f', word.slice(0, -1)];
    if (/(?:x|ch|sh|ss)es$/.test(word)) return [word.slice(0, -2)];
    if (/s$/.test(word) && !/ss$/.test(word)) return [word.slice(0, -1)];
    if (/[^aeiou]y$/.test(word)) return [word.slice(0, -1) + 'ies'];
    if (/f$/.test(word)) return [word.slice(0, -1) + 'ves'];
    return [];
  }

  /* One test for a whole query, to be asked of any number of folded texts:
     every word of it has to be there, or a word that means the same.

       strict    a word of two letters is a whole word: "eu" is not "euro"
       plain     only the words as typed, for a person's name or a party
       anywhere  in the middle of a word as well, for a list being narrowed */
  function finder(query, options) {
    const set = options || {};
    const needles = wordsOf(query).map(function (word) {
      const plain = set.plain || set.anywhere;
      const short = !plain && own(SHORT, word).length > 0;
      return {
        word: word,
        whole: short || Boolean(set.strict && word.length === 2),
        others: plain ? [] : own(SHORT, word).concat(own(SAME, word)).map(stem),
        forms: plain ? [] : forms(word)
      };
    });
    return function (text) {
      return needles.every(function (needle) {
        if (set.anywhere ? text.indexOf(needle.word) !== -1 : has(text, needle.word, needle.whole)) return true;
        return needle.others.some(function (other) { return has(text, other); }) ||
          needle.forms.some(function (form) { return has(text, form, true); });
      });
    };
  }

  /* How many letters have to change to turn `typed` into `word`: one missing,
     one too many, one wrong, or two the wrong way round. Measured against the
     start of the word as well, for a reader who has not finished typing.
     Gives up past `most`. */
  function distance(typed, word, most) {
    const m = typed.length;
    const n = Math.min(word.length, m + most);
    if (word.length + most < m) return most + 1;
    let before = null;
    let last = [];
    for (let j = 0; j <= n; j += 1) last[j] = j;
    for (let i = 1; i <= m; i += 1) {
      const row = [i];
      let least = i;
      for (let j = 1; j <= n; j += 1) {
        const cost = typed.charAt(i - 1) === word.charAt(j - 1) ? 0 : 1;
        let value = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + cost);
        if (before && i > 1 && j > 1 && typed.charAt(i - 1) === word.charAt(j - 2) &&
            typed.charAt(i - 2) === word.charAt(j - 1)) value = Math.min(value, before[j - 2] + 1);
        row[j] = value;
        if (value < least) least = value;
      }
      if (least > most) return most + 1;
      before = last;
      last = row;
    }
    const whole = n === word.length ? last[n] : most + 1;
    // The start of a longer word counts half a letter less good than the
    // word itself, so "kosa" comes before "kosak".
    let start = most + 1;
    for (let j = Math.max(1, m - most); j <= n; j += 1) start = Math.min(start, last[j]);
    return Math.min(whole, start + 0.5);
  }

  /* How far off a word of this length is still that word. The half is for a
     word not typed to its end: see distance(). */
  function slack(word) {
    return word.length < 3 ? 0.5 : word.length < 5 ? 1 : word.length < 7 ? 1.5 : 2.5;
  }

  /* The people whose name is nearest to what was typed, best first: for
     "strolemberg" and "bardela". Every word typed has to be near one of the
     words of the name. `nameOf` gives a person's name, folded. */
  function nearest(query, people, nameOf) {
    const typed = wordsOf(query);
    if (!typed.some(function (word) { return word.length > 3; })) return [];
    const near = [];
    people.forEach(function (person) {
      const parts = nameOf(person).split(/[\s-]+/).filter(Boolean);
      let off = 0;
      for (const word of typed) {
        const most = slack(word);
        let best = Infinity;
        parts.forEach(function (part) {
          if (part.length < 3) return;
          const here = distance(word, part, Math.floor(most));
          // The first letter is the one people get right; where it is not the
          // same, one slip is allowed and no second.
          if (here <= most && (part.charAt(0) === word.charAt(0) || here <= 1)) best = Math.min(best, here);
        });
        if (best === Infinity) return;
        off += best;
      }
      near.push({ found: person, off: off });
    });
    return near.sort(function (a, b) { return a.off - b.off; });
  }

  /* The words that would have found something, as { folded: { word, weight } }:
     how each is written, and how many times it is there to be found. */
  function vocabulary(texts, into) {
    const words = into || new Map();
    texts.forEach(function (text) {
      const found = String(text || '').match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) || [];
      found.forEach(function (word) {
        const key = fold(word).replace(/'s$/, '');
        if (key.length < 4 || /^[\d-]+$/.test(key)) return;
        const held = words.get(key);
        if (held) held.weight += 1;
        else words.set(key, { word: word.replace(/[’']s$/, ''), weight: 1 });
      });
    });
    return words;
  }

  /* The query as it was probably meant, best first. Words that are there to
     be found are left as they were typed; a word that is not is changed for
     the nearest that is. */
  function suggest(query, words) {
    const typed = wordsOf(query);
    if (!typed.length || !words || !words.size) return [];
    const keys = Array.from(words.keys());
    const everyday = Object.keys(SAME);
    let options = [{ parts: [], off: 0 }];
    let changed = false;
    typed.forEach(function (word) {
      const known = own(SHORT, word).length || own(SAME, word).length ||
        keys.some(function (key) { return key.indexOf(word) === 0; });
      if (known || word.length < 5) {
        options.forEach(function (option) { option.parts.push(word); });
        return;
      }
      const most = slack(word);
      const near = [];
      everyday.concat(keys).forEach(function (key, at) {
        const off = distance(word, key, Math.floor(most));
        if (off > most || (key.charAt(0) !== word.charAt(0) && off > 1)) return;
        const held = at < everyday.length ? { word: key, weight: 1 } : words.get(key);
        near.push({ word: held.word, off: off, weight: held.weight });
      });
      near.sort(function (a, b) { return a.off - b.off || b.weight - a.weight || a.word.length - b.word.length; });
      changed = true;
      const grown = [];
      near.slice(0, 4).forEach(function (entry) {
        options.forEach(function (option) {
          grown.push({ parts: option.parts.concat(entry.word), off: option.off + entry.off });
        });
      });
      options = grown;
    });
    if (!changed) return [];
    return options.sort(function (a, b) { return a.off - b.off; })
      .map(function (option) { return { found: option.parts.join(' '), off: option.off }; });
  }

  /* Did you mean: the nearest names and the nearest words, weighed against
     each other, so that a word one letter off is not offered beside a name
     that is two. `finds` says whether a corrected query would find anything. */
  function near(query, given) {
    const names = nearest(query, given.people || [], given.nameOf);
    const words = suggest(query, given.words).filter(function (entry) { return given.finds(entry.found); });
    const best = Math.min(names.length ? names[0].off : Infinity, words.length ? words[0].off : Infinity);
    const close = function (entry) { return entry.off <= best + 0.5; };
    const said = [];
    words.filter(close).forEach(function (entry) {
      // "Environment", "environmental", "environments": one of them will do.
      const start = fold(entry.found).slice(0, 6);
      if (!said.some(function (other) { return fold(other).slice(0, 6) === start; })) said.push(entry.found);
    });
    return {
      people: names.filter(close).slice(0, 4).map(function (entry) { return entry.found; }),
      words: said.slice(0, 3)
    };
  }

  root.Search = {
    fold: fold, finder: finder, also: also, countries: countries,
    countryNames: countryNames, vocabulary: vocabulary, near: near
  };
}(typeof self !== 'undefined' ? self : this));
