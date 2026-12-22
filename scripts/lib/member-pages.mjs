/*
 * A real page behind every member: m/<id>/index.html.
 *
 * "Copy link" on a member's page gives this address. A link preview reads the
 * page an address is served and never what follows a "#", so the preview shows
 * who the link is about: their portrait, their party, group and country, and
 * how many of their votes are here. A reader with scripts goes straight on to
 * the member in the tracker (#/mep/<id>); one without, and a search engine,
 * get the name, the totals and the newest votes, each with its own page.
 *
 * The picture is the portrait the site already has, shown small beside the
 * words. A drawn one for each member would be sixty megabytes more to store
 * and to send at every publish, for a face and a name.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { compareFacts, monthName } from './compare-cards.mjs';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SAID = ['in favour', 'against', 'abstained', 'did not vote'];
const NEWEST = 12;

/* What a preview of a member's link says. "935 of their votes": the ones they
   cast that are on file, which leaves out votes on single amendments. */
export function memberWords(m) {
  const about = [m.party, m.group, m.country].filter(Boolean).join(' · ');
  const votes = m.votes === 1 ? 'One of their votes' : m.votes.toLocaleString('en-GB') + ' of their votes';
  const when = !m.since ? '' : !m.former ? ' since ' + m.since
    : m.since === m.until ? ' in ' + m.since : ' from ' + m.since + ' to ' + m.until;
  return {
    title: 'How ' + m.name + (m.former ? ' voted' : ' votes') + ' in the European Parliament',
    description: (about ? about + '. ' : '') + votes + when +
      ', one by one, from the European Parliament’s own records.',
    alt: 'Portrait of ' + m.name + (about ? ' (' + about + ')' : '') + '.'
  };
}

/* Every vote's name and day, whichever Parliament it was in. */
function votesByNumber(ROOT) {
  const read = (file) => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
  const index = read('data/decisions/index.json');
  const lists = [index.decisions];
  for (const row of index.terms || []) if (row.file && existsSync(path.join(ROOT, row.file))) lists.push(read(row.file).decisions);
  return new Map(lists.flat().filter((d) => d.sourceId).map((d) => [Number(d.sourceId), d]));
}

export function buildMemberPages(ROOT, BASE, dayInWords) {
  const OUT = path.join(ROOT, 'm');
  rmSync(OUT, { recursive: true, force: true });
  // What was voted on, where it was not the text itself, in the page's own
  // words (assets/js/voted.js): "against" under a law's name, for a motion to
  // throw that law out, would say the opposite of what they did.
  const page = { self: {} };
  vm.runInNewContext(readFileSync(path.join(ROOT, 'assets/js/voted.js'), 'utf8'), page);
  const votedOn = page.self.Voted.words;
  const votes = votesByNumber(ROOT);
  const listed = [];
  for (const facts of compareFacts(ROOT)) {
    const own = JSON.parse(readFileSync(path.join(ROOT, 'data/meps', facts.id + '.json'), 'utf8'));
    const m = Object.assign({}, facts, { former: Boolean(own.former), until: monthName(own.until) });
    const words = memberWords(m);
    const picture = m.face
      ? { url: BASE + m.face, type: 'image/jpeg', width: 240, height: 240, card: 'summary', alt: words.alt }
      : { url: `${BASE}assets/social-card.png`, type: 'image/png', width: 1200, height: 630, card: 'summary_large_image',
        alt: 'A map of the European Union beside the words: every vote of the European Parliament, member by member.' };
    const newest = own.votes.filter(([id]) => votes.has(Number(id))).slice(0, NEWEST);
    const totals = own.totals;
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<script>
  document.documentElement.style.display = 'none';
  location.replace('../../#/mep/${m.id}');
</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(words.title)} — EU Tracker</title>
<meta name="description" content="${esc(words.description)}">
<link rel="canonical" href="${BASE}m/${m.id}/">

<meta property="og:type" content="profile">
<meta property="og:site_name" content="EU Tracker">
<meta property="og:url" content="${BASE}m/${m.id}/">
<meta property="og:title" content="${esc(words.title)}">
<meta property="og:description" content="${esc(words.description)}">
<meta property="og:image" content="${picture.url}">
<meta property="og:image:type" content="${picture.type}">
<meta property="og:image:width" content="${picture.width}">
<meta property="og:image:height" content="${picture.height}">
<meta property="og:image:alt" content="${esc(picture.alt)}">
<meta property="og:locale" content="en_GB">
<meta name="twitter:card" content="${picture.card}">
<meta name="twitter:title" content="${esc(words.title)}">
<meta name="twitter:description" content="${esc(words.description)}">
<meta name="twitter:image" content="${picture.url}">
<meta name="theme-color" content="#0b3a8f">
<link rel="manifest" href="../../manifest.webmanifest">
<link rel="apple-touch-icon" href="../../assets/icons/apple-touch-icon.png">
<noscript>
<link rel="stylesheet" href="../../assets/fonts/fonts.css">
<link rel="stylesheet" href="../../assets/css/style.css">
<style>
  .member-shell { max-width: 42rem; margin: 0 auto; padding: 3rem 1.25rem; }
  .member-shell img { width: 7.5rem; height: 7.5rem; object-fit: cover; border-radius: 50%; margin: 0 0 1.2rem; }
  .member-shell h1 { font-size: clamp(1.6rem, 4.5vw, 2.3rem); line-height: 1.15; margin: 0 0 .8rem; }
  .member-shell h2 { font-size: 1.1rem; margin: 1.8rem 0 .6rem; }
  .member-shell p { font-size: 1.05rem; color: var(--ink-soft); margin: 0 0 1rem; }
  .member-shell a.member-go { display: inline-block; font-weight: 600; padding: .7rem 1.2rem;
    border-radius: 10px; background: var(--eu-blue); color: #fff; text-decoration: none; }
  .member-shell li { margin: 0 0 .5rem; }
</style>
</noscript>
</head>
<body>
<!-- What a crawler, a link preview and a reader without scripts get to see. -->
<main class="member-shell">
  ${m.face ? `<noscript><img src="../../${m.face}" width="240" height="240" alt="${esc(words.alt)}"></noscript>` : ''}
  <h1>${esc(words.title)}</h1>
  <p>${esc(words.description)}</p>
  <p>${totals.for.toLocaleString('en-GB')} in favour · ${totals.against.toLocaleString('en-GB')} against · ${totals.abstain.toLocaleString('en-GB')} abstained.${(own.apart || []).length
      ? ` In ${own.apart.length.toLocaleString('en-GB')} of these votes they voted differently from most of their group.` : ''}</p>
  <p><a class="member-go" href="../../#/mep/${m.id}">See and search all their votes</a></p>
  <h2>${m.former ? 'Their last votes here' : 'Their newest votes'}</h2>
  <ul>
${newest.map(([id, position]) => {
    const vote = votes.get(Number(id));
    const on = votedOn(vote);
    return `    <li><a href="../../v/${id}/">${esc(vote.title)}</a>${on ? ` (${esc(on)})` : ''} — ${SAID[position]}, ${esc(dayInWords(vote.date))}</li>`;
  }).join('\n')}
  </ul>
</main>
</body>
</html>
`;
    mkdirSync(path.join(OUT, String(m.id)), { recursive: true });
    writeFileSync(path.join(OUT, String(m.id), 'index.html'), html);
    listed.push({ id: m.id, date: own.until });
  }
  console.log('m/ — ' + listed.length + ' member pages');
  return listed;
}
