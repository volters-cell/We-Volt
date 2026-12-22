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
     thing and its name in a title. The name the papers gave a law brings up
     that law, whoever gave it first, because it is the only one most readers
     know; the page puts the Parliament's own beside it and uses no other.

     Where a word has several endings, a bar marks how much of it is looked
     for: "agricultur|e" also finds "agricultural". The page shows it whole.

     The short ones are only ever whole words, or "cap" would bring up every
     capital and "ai" every kind of aid. */
  const SHORT = {
    'ai': ['artificial intelligence'],
    'cap': ['common agricultural policy'],
    'cbam': ['carbon border adjustment'],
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
    'mff': ['multiannual financial framework'],
    'sme': ['small and medium'],
    'smes': ['small and medium'],
    'uk': ['United Kingdom'],
    'un': ['United Nations'],
    'us': ['United States'],
    'usa': ['United States'],
    'vat': ['value added tax']
  };
  const SAME = {
    'abortion': ['sexual and reproductive health'],
    'airbnb': ['short-term accommodation rental'],
    'airlines': ['aviation', 'air passenger|s'],
    'airports': ['aviation', 'air passenger|s'],
    'antibiotics': ['antimicrobial|s'],
    'bees': ['pollinator|s'],
    'bitcoin': ['crypto'],
    'brexit': ['withdrawal of the United Kingdom'],
    'bureaucracy': ['administrative burden', 'simplif|ication'],
    'cars': ['vehicle|s'],
    'cigarettes': ['tobacco'],
    'clothes': ['textile|s'],
    'corona': ['covid'],
    'coronavirus': ['covid'],
    'covid': ['coronavirus'],
    'covid19': ['covid|-19', 'coronavirus'],
    'cryptocurrency': ['crypto'],
    'cryptocurrencies': ['crypto'],
    'deportation': ['return of third-country nationals', 'returning illegally staying'],
    'diesel': ['CO2 emission'],
    'disabled': ['disabilit|y'],
    'doctors': ['health workforce', 'healthcare'],
    'drugs': ['medicinal product|s'],
    'elections': ['electoral'],
    'farmers': ['farm|s', 'agricultur|e'],
    'farming': ['farm|s', 'agricultur|e'],
    'fishing': ['fisher|ies'],
    'flights': ['air passenger|s', 'aviation'],
    'gay': ['LGBT|IQ'],
    'greenwashing': ['Green Claims', 'consumers for the green transition'],
    'guns': ['firearm|s'],
    'holland': ['Netherlands', 'Dutch'],
    'hospitals': ['health workforce', 'healthcare'],
    'immigrants': ['migrant|s', 'migration'],
    'immigration': ['migration'],
    'insulation': ['energy performance of buildings'],
    'lgbtq': ['LGBT|IQ'],
    'lobbying': ['transparency register', 'interest representation'],
    'lorries': ['heavy-duty', 'heavy goods'],
    'medicine': ['medicinal product|s'],
    'medicines': ['medicinal product|s'],
    'nurses': ['health workforce', 'healthcare'],
    'palestine': ['Palestinian', 'Gaza'],
    'pesticides': ['plant protection product|s', 'maximum residue level|s'],
    'petrol': ['CO2 emission'],
    'planes': ['aviation', 'aircraft'],
    'qatargate': ['corruption from Qatar'],
    'refugees': ['asylum', 'international protection'],
    'salaries': ['wage|s', 'equal pay'],
    'schools': ['education'],
    'shein': ['e-commerce'],
    'smoking': ['tobacco'],
    'solar': ['renewable energy'],
    'startups': ['start-up|s', 'scale-up|s', '28th regime'],
    'teachers': ['education'],
    'temu': ['e-commerce'],
    'trains': ['rail'],
    'trucks': ['heavy-duty', 'heavy goods', 'lorr|ies'],
    'uber': ['platform work'],
    'usb': ['common charger'],
    'vaping': ['tobacco'],
    'woman': ['women']
  };
  /* The same for names of more than one word. All of it has to have been
     typed, in this order. */
  const NAMES = {
    'air pollution': ['air quality'],
    'big tech': ['Digital Markets Act', 'Digital Services Act'],
    'carbon tax': ['carbon border adjustment', 'emissions trading'],
    'chat control': ['online child sexual abuse'],
    'clean air': ['air quality'],
    'combustion engine': ['CO2 emission standards for cars', 'CO2 emission performance standards'],
    'deep sea mining': ['deep-sea', 'seabed'],
    'eu army': ['security and defence'],
    'fake news': ['disinformation'],
    'farm subsidies': ['common agricultural policy'],
    'fast fashion': ['textile|s'],
    'gene editing': ['genomic techniques'],
    'genetic engineering': ['genetically modified', 'genomic techniques'],
    'golden passports': ['residence by investment'],
    'golden visas': ['residence by investment'],
    'illegal immigration': ['staying illegally', 'illegally staying', 'irregular migration'],
    'illegal migration': ['staying illegally', 'illegally staying', 'irregular migration'],
    'migration pact': ['asylum and migration management', 'common procedure for international protection',
      'reception of applicants', 'crisis and force majeure', 'Resettlement Framework',
      'screening of third-country nationals', 'return border procedure', 'Establishment of ‘Eurodac’',
      'standards for the qualification of third-country nationals'],
    'next generation eu': ['NextGenerationEU', 'Recovery and Resilience Facility'],
    'night trains': ['rail'],
    'no confidence': ['motion of censure'],
    'online shopping': ['e-commerce'],
    'recovery fund': ['NextGenerationEU', 'Recovery and Resilience Facility'],
    'red tape': ['administrative burden', 'simplif|ication'],
    'small business': ['small and medium', 'SMEs'],
    'small businesses': ['small and medium', 'SMEs'],
    'supply chain law': ['sustainability due diligence', 'due diligence requirements'],
    'treaty change': ['amendment of the Treaties', 'revision of the Treaties'],
    'truck drivers': ['posting drivers', 'driving times'],
    'von der leyen': ['election of the Commission', 'censure on the Commission']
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

  // What else a word is called, whether one of them was typed or several.
  function sames(word) {
    const found = own(SHORT, word).concat(own(SAME, word));
    if (found.length || word.length < 3) return found;
    return own(SAME, /s$/.test(word) ? word.slice(0, -1) : word + 's');
  }

  /* A query in the parts it is looked for by: a name of several words is one,
     and every other word is one of its own. */
  function partsOf(query) {
    const words = wordsOf(query);
    const parts = [];
    for (let at = 0; at < words.length; at += 1) {
      let taken = 0;
      for (let size = Math.min(4, words.length - at); size > 1 && !taken; size -= 1) {
        const name = words.slice(at, at + size).join(' ');
        if (own(NAMES, name).length) {
          parts.push({ words: words.slice(at, at + size), others: own(NAMES, name) });
          taken = size;
        }
      }
      if (taken) at += taken - 1;
      else parts.push({ words: [words[at]], others: sames(words[at]) });
    }
    return parts;
  }

  // The other words a query is also looked for under, as they are written.
  function also(query) {
    const said = [];
    partsOf(query).forEach(function (part) {
      part.others.forEach(function (other) {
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
    const plain = set.plain || set.anywhere;
    const parts = plain ? wordsOf(query).map(function (word) { return { words: [word], others: [] }; })
      : partsOf(query);
    const needles = parts.map(function (part) {
      return {
        words: part.words.map(function (word) {
          return {
            word: word,
            whole: (!plain && own(SHORT, word).length > 0) || Boolean(set.strict && word.length === 2),
            forms: plain ? [] : forms(word)
          };
        }),
        others: part.others.map(stem)
      };
    });
    return function (text) {
      return needles.every(function (needle) {
        return needle.words.every(function (one) {
          return (set.anywhere ? text.indexOf(one.word) !== -1 : has(text, one.word, one.whole)) ||
            one.forms.some(function (form) { return has(text, form, true); });
        }) || needle.others.some(function (other) { return has(text, other); });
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
      const known = sames(word).length ||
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
    // The beginning of a name of several words: "chat con", or "chat", which
    // is no other word here.
    const typed = wordsOf(query).join(' ');
    const there = typed.length < 4 || (given.words && Array.from(given.words.keys())
      .some(function (key) { return key.indexOf(typed) === 0; }));
    const begun = there ? [] : Object.keys(NAMES).filter(function (name) {
      return name.indexOf(typed) === 0 && name !== typed;
    }).map(function (name) { return { found: name, off: 0 }; });
    const words = begun.concat(suggest(query, given.words))
      .filter(function (entry) { return given.finds(entry.found); });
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
