/*
 * A real page behind every shared comparison: c/<id>/index.html, one per member.
 *
 * The comparison link is c/<id>/?with=<other id>. A link preview reads the
 * page an address is served, and a file server serves this one whatever
 * follows the "?", so the preview names the first member and leaves the
 * second open (scripts/lib/compare-cards.mjs draws the picture). A reader with
 * scripts goes straight on to the two members side by side, or to the first
 * one's own page where the address names nobody else.
 *
 * The "?with=" is a real part of the address, not a "#", on purpose: a server
 * that one day answers each pair with its own preview can read it, and every
 * link shared before then is already in the right shape.
 */
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { compareFacts } from './compare-cards.mjs';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* What a preview says, in one place, for the page and for anything that
   answers a pair one day. */
export function compareWords(m) {
  const about = [m.party, m.group, m.country].filter(Boolean).join(' · ');
  return {
    title: m.name + ' vs another MEP — votes compared',
    description: (about ? about + '. ' : '') + 'How often do they vote the same way? Every vote on record' +
      (m.since ? ' since ' + m.since : '') + ', side by side, from the European Parliament’s own records.',
    alt: m.name + (about ? ' (' + about + ')' : '') + ' beside an empty place for another member of the European Parliament.'
  };
}

export function buildComparePages(ROOT, BASE) {
  const OUT = path.join(ROOT, 'c');
  rmSync(OUT, { recursive: true, force: true });
  const members = compareFacts(ROOT);
  let pictures = 0;
  for (const m of members) {
    const own = existsSync(path.join(ROOT, 'assets/og/c', m.id + '.jpg'));
    if (own) pictures += 1;
    const picture = own
      ? { url: `${BASE}assets/og/c/${m.id}.jpg`, type: 'image/jpeg' }
      : { url: `${BASE}assets/social-card.png`, type: 'image/png' };
    const words = compareWords(m);
    // A reader with scripts goes on to the two members by the first lines,
    // before the page asks for a stylesheet or a picture nobody will see.
    const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<script>
  (function () {
    var other = (/[?&]with=(\\d{1,9})(?:&|$)/.exec(location.search) || [])[1];
    document.documentElement.style.display = 'none';
    location.replace('../../#/' + (other && other !== '${m.id}' ? 'compare/${m.id}/' + other : 'mep/${m.id}'));
  }());
</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(m.name)} — votes compared — EU Tracker</title>
<meta name="description" content="${esc(words.description)}">
<meta name="robots" content="noindex">
<link rel="canonical" href="${BASE}c/${m.id}/">

<meta property="og:type" content="website">
<meta property="og:site_name" content="EU Tracker">
<meta property="og:url" content="${BASE}c/${m.id}/">
<meta property="og:title" content="${esc(words.title)}">
<meta property="og:description" content="${esc(words.description)}">
<meta property="og:image" content="${picture.url}">
<meta property="og:image:type" content="${picture.type}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(words.alt)}">
<meta property="og:locale" content="en_GB">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(words.title)}">
<meta name="twitter:description" content="${esc(words.description)}">
<meta name="twitter:image" content="${picture.url}">
<meta name="theme-color" content="#0b3a8f">
<link rel="apple-touch-icon" href="../../assets/icons/apple-touch-icon.png">
<noscript>
<link rel="stylesheet" href="../../assets/fonts/fonts.css">
<link rel="stylesheet" href="../../assets/css/style.css">
<style>
  .compare-shell { max-width: 42rem; margin: 0 auto; padding: 3rem 1.25rem; }
  .compare-shell img { width: 100%; height: auto; border-radius: 12px; margin: 0 0 1.6rem;
    border: 1px solid var(--line); }
  .compare-shell h1 { font-size: clamp(1.6rem, 4.5vw, 2.3rem); line-height: 1.15; margin: 0 0 .8rem; }
  .compare-shell p { font-size: 1.05rem; color: var(--ink-soft); margin: 0 0 1.4rem; }
  .compare-shell a.compare-go { display: inline-block; font-weight: 600; padding: .7rem 1.2rem;
    border-radius: 10px; background: var(--eu-blue); color: #fff; text-decoration: none; }
</style>
</noscript>
</head>
<body>
<!-- What a link preview and a reader without scripts get to see. -->
<main class="compare-shell">
  <noscript><img src="${own ? `../../assets/og/c/${m.id}.jpg` : '../../assets/social-card.png'}" width="1200" height="630" alt="${esc(words.alt)}"></noscript>
  <h1>${esc(m.name)}, vote by vote</h1>
  <p>${esc(words.description)}</p>
  <p><a class="compare-go" href="../../m/${m.id}/">See their votes</a></p>
</main>
</body>
</html>
`;
    mkdirSync(path.join(OUT, String(m.id)), { recursive: true });
    writeFileSync(path.join(OUT, String(m.id), 'index.html'), page);
  }
  console.log('c/ — ' + members.length + ' comparison pages, ' + pictures + ' with their own picture');
  return members.length;
}
