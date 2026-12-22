/* What was put to the vote, read out of the Parliament's own label.

   The Parliament gives a vote one line for everything: "A10-0307/2026 –
   Željana Zovko – Motion for a resolution (as a whole)", or "RC-B10-0468/2026
   – After § 14 – Am 33". Nobody outside Brussels gets much from that, and it
   stood under the title of every vote. Here it is taken apart: the document,
   the member who leads on it, and the part of it that was voted, in words.

   Only what the label says, said plainly. The kind of vote and the title are
   already on the page, so they are not repeated, and a piece this does not
   recognise is handed back as the Parliament wrote it.

   No markup here, and nothing from the page, so it can be checked on its own
   (tests/import.test.mjs). */
(function (root) {
  'use strict';

  // A hyphen inside a name has no space beside it; the ones between parts do.
  const SPLIT = /\s*[–—-]\s+|\s+[–—-]\s*/;

  // A9-0163/2022 is a committee's report, B a motion, RC-B a joint motion,
  // C a text sent by another institution.
  const CODE = /^((?:RC-)?[ABC]\d{1,2}-\d{4}\/\d{4})(?:\/REV\d*)?(?:\s*\(.*\)?)?$/i;

  // Said by the chip above the title: "Motion for a resolution (as a whole)".
  const KIND = new RegExp('^(?:' + [
    'motions? (?:for|to|of|calling)', 'proposals? (?:for|to)', 'requests? (?:for|to)', 'draft',
    '(?:legislative )?resolution', 'decision', 'recommendation', 'commis+i?on proposal', 'vote:',
    'council (?:draft|position|decision)', 'consent', 'approval', 'single vote', 'final vote',
    'joint text', 'provisi?onn?al agreement', 'referr?al', 'refer back', 'renvoi', 'rejection',
    'alternative motion', 'postponement', 'procedural motion under',
    'separate vote', 'vote (?:en bloc|unique|final)', 'block vote', 'put to the vote collectively',
    'propositions?', 'projet', 'résolution', 'décision', 'recommandation', 'demande', 'accord provisoire',
    'procédure', 'texte commun', 'antrag'
  ].join('|') + ')(?![\\p{L}])', 'iu');

  // Numbers other offices use for the same text: COM(2021)0551, 2021/0211(COD).
  const NUMBERS = /^\(?(?:COM|JOIN|SEC|SWD)?\(?\d{4}\)?[\d/]*\)?(?:\s*[-–]?\s*\d{4}\/\d{4}[A-Z]?\([A-Z]+\)\)?)?$|^\(?\d{4}\/\d{4}[A-Z]?\([A-Z]+\)?\)?$|^\d{5}\/\d{4}(?:\s.*)?$/;

  // A piece of the text: "§ 30/2", "After recital F", "Am 1= 2=", "Block 13".
  const PIECE = /^(?:ams?(?![\p{L}])|amendments?\s+\d|amendments by|§|sub§|(?:after|before|title before|après|avant)\s|paragraph|recital|consid(?:é|e)rant|citation|visa\s+\d|sous-titre|article|annex|point|bloc?k?\s+(?:\d|\p{Lu}(?!\p{L})))/iu;

  function fold(text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[łŁ]/g, 'l').replace(/[øØ]/g, 'o').replace(/[đĐ]/g, 'd').replace(/ß/g, 'ss')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function listed(numbers) {
    if (numbers.length < 2) return numbers.join('');
    // Forty numbers are not read; how many there were is.
    if (numbers.length > 6) {
      return numbers.slice(0, 4).join(', ') + ' and ' + (numbers.length - 4) + ' more';
    }
    return numbers.slice(0, -1).join(', ') + ' and ' + numbers[numbers.length - 1];
  }

  function amendment(text) {
    const said = text.replace(/^(?:amendments?|ams?)\s*[:/]?\s*/i, '');
    if (said.charAt(0) === '§') return piece(said);
    // "Ams 837, 838, 839", and "Am 1= 2= 7=": the same one, tabled three times.
    if (/^\d\w*(?:\s*[,=]+\s*\d\w*)*\s*=?$/.test(said) && /[,=]/.test(said)) {
      const numbers = said.match(/\w+/g);
      const same = numbers.length > 1 && said.match(/=/g) && said.match(/=/g).length === numbers.length;
      return 'amendment' + (numbers.length > 1 ? 's ' : ' ') + listed(numbers) + (same ? ' (identical)' : '');
    }
    // "Am 11/1": put to the vote in parts, and this is the first.
    const part = /^(\d+)\s*\/\s*(\d+)$/.exec(said);
    if (part) return 'amendment ' + part[1] + ', part ' + part[2];
    return (/^\d+\s*[-,]/.test(said) ? 'amendments ' : 'amendment ') + said;
  }

  function piece(text) {
    if (/^(?:ams?(?![\p{L}])|amendments?\s+\d)/iu.test(text)) return amendment(text);
    return text
      .replace(/^Après (?:le |la |l['’])?/i, 'after ').replace(/^Avant (?:le |la |l['’])?/i, 'before ')
      .replace(/\bsub§\s*/gi, 'subparagraph ').replace(/§\s*/g, 'paragraph ')
      .replace(/^consid(?:é|e)rant\b/i, 'recital').replace(/^visa\b/i, 'citation').replace(/^bloc\b/i, 'block')
      .replace(/^sous-titre$/i, 'subheading')
      .replace(/^(?:(?:After|Before|Title before) )?(?:After|Before|Title|Recital|Annex|Article|Block|Point|Paragraph|Citation|Amendments)\b/i,
        function (words) { return words.toLowerCase(); })
      // "§ 30/2": voted in parts, and this is the second. "No 816/2006" is not.
      .replace(/\s*\/\s*(\d{1,2})$/, ', part $1');
  }

  function capital(text) { return text.charAt(0).toUpperCase() + text.slice(1); }

  /* Where the Parliament keeps the text itself: A10-0307/2026 is at
     A-10-2026-0307, the joint motion RC-B10-0570/2026 at RC-10-2026-0570. The
     job that reads the texts for what they ask found every one of 2,648 there
     but two, and those two numbers were typing errors. What another
     institution sent, a C number, is not there. */
  function addressOf(code) {
    const parts = /^(RC-)?([AB])(\d{1,2})-(\d{4})\/(\d{4})$/.exec(code || '');
    return parts ? 'https://www.europarl.europa.eu/doceo/document/' +
      [parts[1] ? 'RC' : parts[2], parts[3], parts[5], parts[4]].join('-') + '_EN.html' : '';
  }

  /* Who had put it forward, in words: the political groups by their names, a
     committee by its subject where the record has it. Empty where the
     Parliament's data does not say, which is the rule before 2024. */
  const OTHERS = {
    Members: 'individual members', NI: 'non-attached members',
    committee: 'the committee responsible', rapporteur: 'the rapporteur'
  };

  function tabler(decision) {
    const committee = decision.committee || {};
    const names = (decision.tabledBy || []).map(function (name) {
      if (OTHERS[name]) return OTHERS[name];
      if (!/^[A-Z]{4}$/.test(name)) return name;
      return 'the ' + (committee.code === name && committee.short || name) + ' committee';
    });
    return names.length > 1
      ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names.join('');
  }

  // "Željana Zovko", "Kim Van Sparrentak", "CARVALHAIS".
  const NAME = /^\p{Lu}[\p{L}'’.-]*(?:\s+(?:\p{Lu}[\p{L}'’.-]*|(?:in )?['’]t|and|d[aeiou]|dos|das|del|della|der|den|e|i|in|la|le|ter|ten|und|van|von|y|zu)){0,6}$/u;

  /* The label as the Parliament wrote it. "Vote in plenary" was put after it
     when the record was made, and is all there is where it wrote none. */
  function labelOf(decision) {
    return String(decision.votedOn || decision.subtitle || '')
      .replace(/(?:^|\s*—\s*)vote in plenary\s*$/, '').trim();
  }

  /* find(name) answers with the number of the member of that name, or nothing. */
  function read(decision, find) {
    const label = labelOf(decision)
      // A dash between brackets does not end a part.
      .replace(/\([^()]*\)/g, function (aside) { return aside.replace(/[–—-]/g, '\u2011'); });
    const titles = [decision.title, decision.officialTitle].map(fold).filter(Boolean);
    // Already in the title, whole words only: "Am 64" is not in "Am 641".
    const titled = function (text) {
      const words = ' ' + fold(text) + ' ';
      return titles.some(function (title) {
        return (' ' + title + ' ').includes(words) || (title.length > 12 && words.includes(' ' + title + ' '));
      });
    };
    const found = { code: '', people: [], place: '', tabled: '', rest: '' };
    const places = [];
    const rest = [];

    label.split(SPLIT).map(function (part) { return part.trim(); }).filter(Boolean).forEach(function (part) {
      const code = CODE.exec(part);
      if (code) {
        if (!found.code) found.code = code[1].toUpperCase();
        return;
      }
      if (NUMBERS.test(part) || /^all sections$/i.test(part)) return;
      if (PIECE.test(part)) {
        const words = piece(part);
        if (!titled(words)) places.push(words);
        return;
      }
      // Forty agencies in one report, and the vote was on one of them.
      const agency = /\bon discharge \(([\w-]+)\)$/i.exec(part);
      if (agency) { rest.push(agency[1]); return; }
      if ((decision.voteType && KIND.test(part)) || titled(part)) return;
      // What stands before the document's number is the text's own name again,
      // often in French.
      if (!found.code) return;
      // A committee's report is followed by whoever leads on it.
      const people = part.split(/\s*,\s*|\s+(?:and|et|&)\s+/).filter(Boolean).map(function (name) {
        return { name: name, id: find ? find(name) : null };
      });
      const known = people.every(function (one) { return one.id; });
      if (!found.people.length && !KIND.test(part) && (known || (found.code.charAt(0) === 'A' &&
          people.every(function (one) { return NAME.test(one.name); })))) {
        found.people = people;
        return;
      }
      rest.push(part);
    });

    // "Amendments by the committee responsible – Am 1-243", as one phrase.
    if (places.length > 1 && /^amendments by the committee/.test(places[0]) && /^amendments? /.test(places[1])) {
      places.splice(0, 2, places[1] + places[0].replace('amendments', ''));
    }
    // A deal struck with the Council, or a motion to throw a law out, reaches
    // the vote as an amendment. The vote is on the deal, not on one change, so
    // the number is a fact about the paper and not the place that was voted.
    if (places.length === 1 && /^amendments? /.test(places[0]) &&
        (decision.voteType === 'Provisional agreement' || decision.voteType === 'Motion to reject')) {
      found.tabled = 'tabled as ' + places.pop();
    }
    found.place = capital(places.join(', '));
    found.rest = rest.join(' – ').replace(/\u2011/g, '-');
    return found;
  }

  /* The vote in a few words, for a list that has the text's title and how
     somebody voted: the part of the text where the label names one, else the
     kind of vote. Only where the title does not say it all (aside and twin,
     scripts/build-index.mjs): "Against" beside a law's name means the opposite
     when what they voted against was a motion to throw the law out. */
  function words(item) {
    const type = item.voteType || '';
    if (!type || !(item.aside || item.twin)) return '';
    const found = read(item);
    const by = item.by ? ' by ' + item.by : '';
    if (/^(?:Amendments?|Part of the text)$/.test(type) && found.place) {
      return (/amendment/i.test(found.place) ? found.place
        : type + ': ' + found.place.charAt(0).toLowerCase() + found.place.slice(1)) + by;
    }
    // Several motions on one subject, voted one after the other: whose it was,
    // and where that does not tell this one from the next, the number of the
    // paper if nothing else does.
    const whose = type + by;
    if (item.twin !== 'document') return whose;
    const own = found.tabled || (found.rest.length <= 20 && found.rest) || found.code;
    return own ? whose + ', ' + own : whose;
  }

  /* A member by the name a label gives. Mostly it is the directory's but for
     capitals and accents; sometimes one of the two has a second surname the
     other leaves out, or the label has the surname alone. Only where one member
     fits: a wrong person is worse than none. */
  function finder(members) {
    const people = (members || []).map(function (member) {
      return { id: member.id, name: fold(member.name), words: fold(member.name).split(' ') };
    });
    const within = function (few, many) {
      return few.every(function (word) { return many.includes(word); });
    };
    return function (name) {
      const words = fold(name).split(' ');
      const exact = people.filter(function (one) { return one.name === words.join(' '); });
      const near = exact.length ? exact : people.filter(function (one) {
        if (words.length < 2) return name === name.toUpperCase() && one.words.includes(words[0]);
        return one.words.length > 1 && (within(words, one.words) || within(one.words, words));
      });
      return near.length === 1 ? near[0].id : null;
    };
  }

  /* What stands over the lines quoted from the text, and where in it they are.

     "What it asks for" only where every one of them asks: the accounts of an
     agency are discharged by a resolution that notes how the money was spent.
     "In its own words" because they are not always the Parliament's. A group's
     motion that was voted down says what the group wanted. And where the vote
     was on one amendment, or on putting the text off, "it" would be something
     else. */
  const ASKS = new RegExp('^(?:(?:[a-z]+ly|(?:once )?again|once more|also|further|furthermore|moreover|therefore|likewise),? )?' +
    '(?:calls(?! attention)|urges|demands|requests|insists|instructs|asks|invites|encourages|recommends|expects)\\b', 'i');

  function quoted(lines, from, aside) {
    const numbers = ((from && from.paragraphs) || []).map(String);
    const last = numbers.pop();
    return {
      head: 'What ' + (aside ? 'the whole text' : 'it') +
        ((lines || []).every(function (line) { return ASKS.test(line); }) ? ' asks for' : ' says') + ', in its own words',
      where: !last ? '' : numbers.length ? 'paragraphs ' + numbers.join(', ') + ' and ' + last : 'paragraph ' + last
    };
  }

  root.Voted = {
    read: read, words: words, tabler: tabler, finder: finder, labelOf: labelOf, quoted: quoted, addressOf: addressOf
  };
}(typeof self !== 'undefined' ? self : this));
