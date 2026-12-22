#!/usr/bin/env node
/*
 * A real page for every vote, so a shared vote looks like that vote.
 *
 *   node scripts/build-vote-pages.mjs
 *
 * Writes v/<voteId>/index.html for all 718, plus a sitemap listing them.
 *
 * Why a page and not a fragment: every unfurler — Bluesky, X, LinkedIn,
 * WhatsApp, Telegram, Slack, iMessage — fetches the shared address and reads
 * the og:image and og:title it is served. A browser never sends the part of a
 * URL after "#", so a server cannot know which vote "#/195719" means, and
 * every vote on this site previewed as the same generic card. A real path can
 * be served a real answer.
 *
 * Each page carries that vote's own preview picture and a plain summary of it,
 * and hands the reader to the app. The summary is not decoration: a crawler
 * does not run scripts, and neither does a reader who has turned them off,
 * and both should still be told how the vote went and where to check it.
 *
 * Everybody else is sent on by the first lines of the page, before it asks for
 * a stylesheet or a picture that would never be seen: a link opened on a phone
 * is waited for. On the way it leaves a note, so the app can show the vote's
 * title at once and ask for the right records first (the head of index.html
 * reads it).
 *
 * Built at publish time and not committed — they are derived from the records,
 * and a copy of derived data in a repository is a copy that goes stale.
 
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { voteType, NOT_THE_TEXT, MEANING } from './lib/vote-types.mjs';
import { termOf } from './lib/terms.mjs';
import { shortOf } from './lib/majority.mjs';
import { buildComparePages } from './lib/compare-pages.mjs';
import { buildMemberPages } from './lib/member-pages.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'v');

/* The site's own address, taken from the page rather than typed again here. */
const SITE = (readFileSync(path.join(ROOT, 'index.html'), 'utf8')
  .match(/<meta property="og:url" content="([^"]+)"/) || [])[1] ||
  'https://we-volt.eu/';
const BASE = SITE.replace(/\/?$/, '/');

// The page and this say the same words over the same lines.
const scripts = { self: {} };
vm.runInNewContext(readFileSync(path.join(ROOT, 'assets/js/voted.js'), 'utf8'), scripts);
const Voted = scripts.self.Voted;

const index = JSON.parse(readFileSync(path.join(ROOT, 'data/decisions/index.json'), 'utf8'));
const VOTE_KEYS = ['for', 'against', 'abstain', 'absent'];
const statesFile = JSON.parse(readFileSync(path.join(ROOT, 'data/reference/member-states.json'), 'utf8'));
const states = statesFile.states;
const SEATS = states.reduce((sum, s) => sum + s.seats, 0);
/* member-states.json describes the sitting Parliament and no earlier one. A
   vote of the ninth term was taken in a House of a different size, so these
   pages say how many members voted and stop there rather than dividing by a
   number that does not apply to it. The same rule as the tracker's own. */
// The seats in member-states.json describe one Parliament (its termNumber);
// a vote of any other prints only how many voted, not a House size.
const SEATS_TERM = (statesFile.metadata && statesFile.metadata.termNumber) || 10;
const houseOf = (date) => (termOf(date) === SEATS_TERM ? SEATS : null);

const MONTHS = ['January','February','March','April','May','June','July','August',
  'September','October','November','December'];
const spoken = d => { const p = d.split('-'); return Number(p[2]) + ' ' + MONTHS[+p[1]-1] + ' ' + p[0]; };
const esc = s => String(s == null ? '' : s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;');

const RESULT = { adopted: 'Adopted', rejected: 'Rejected' };

/* Votemap's article on a vote, by sourceId: data/reference/votemap.json, which
   scripts/fetch-votemap.mjs writes at publish time. No file, no links. */
const VOTEMAP_FILE = path.join(ROOT, 'data/reference/votemap.json');
const votemap = existsSync(VOTEMAP_FILE) ? JSON.parse(readFileSync(VOTEMAP_FILE, 'utf8')) : {};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const listed = [];
/* Every term, not just the sitting one.

   index.json carries only the Parliament now sitting; the others are beside
   it, named in its manifest. A page is 5 KB, so all of them together are tens
   of megabytes — worth it, because a shared vote of any term has to open on
   something, and without a page of its own it would fall through to 404.html.
   The preview cards are the opposite trade and are drawn for the sitting term
   alone: at 92 KB each they would be hundreds of megabytes against a 1 GB
   ceiling, and nine minutes against a ten-minute deploy. */
const everyDecision = index.decisions.concat(
  ...(index.terms || [])
    .filter((row) => row.file)
    .map((row) => JSON.parse(readFileSync(path.join(ROOT, row.file), 'utf8')).decisions || []));

/* The card for this vote where one was drawn, and the site's own card where it
   was not. Only the sitting term gets a card of its own — the comment above
   says why — and every page pointed at one regardless, so a shared ninth-term
   vote unfurled with a missing image and carried a broken one on the page
   itself. 2,637 of the 3,356 pages were in that state. */
function previewFor(id) {
  return existsSync(path.join(ROOT, 'assets/og', id + '.png'))
    ? { url: `${BASE}assets/og/${id}.png`, src: `../../assets/og/${id}.png`, own: true }
    : { url: `${BASE}assets/social-card.png`, src: `../../assets/social-card.png`, own: false };
}

/* An earlier Parliament's votes are listed in a file of their own. */
const termFile = new Map((index.terms || []).filter((row) => row.file)
  .map((row) => [Number(row.term), row.file]));

/* The note left for the app, as a string inside a script inside a page: "<"
   is spelled out, so nothing in a title can end the script. */
function noteFor(record, entry, kind, aside, day) {
  const needs = [entry.file || 'data/decisions/' + entry.id + '.json'];
  const list = termFile.get(termOf(record.date));
  if (list) needs.unshift(list);
  const note = { id: String(record.sourceId), title: record.title, day, needs };
  if (kind) note.kind = kind;
  if (kind && aside) note.aside = true;
  return JSON.stringify(JSON.stringify(note)).replace(/</g, '\\u003c');
}

for (const entry of everyDecision) {
  const record = JSON.parse(readFileSync(path.join(ROOT, 'data/decisions', entry.id + '.json'), 'utf8'));
  const totals = { for: 0, against: 0, abstain: 0 };
  for (const ballot of record.ballots || []) {
    const key = VOTE_KEYS[ballot[1]];
    if (key && key in totals) totals[key] += 1;
  }
  const cast = totals.for + totals.against + totals.abstain;
  const result = (record.outcome && record.outcome.result) || 'recorded';
  const word = RESULT[result] || 'Recorded';
  /* A procedural vote says so wherever the result is stated: a preview reading
     "Framework for achieving climate neutrality — Rejected" for a motion to
     reject that failed says the opposite of what happened. */
  const kind = voteType(record);
  const aside = NOT_THE_TEXT.has(kind);
  const verdict = aside ? kind + ': ' + word.toLowerCase() : word;
  const id = record.sourceId;
  const preview = previewFor(id);
  const day = spoken(record.date);

  /* What the vote asks for, quoted from the text, where the text asks for
     anything. A link preview is the one place a stranger meets this vote, and
     the tally alone says it happened without saying what it was. The quote
     comes after the result and inside quotation marks, so it reads as the
     text's words and not this site's. Behind the result of an amendment it
     would read as the amendment's, which it is not. */
  const asks = record.whatItMeans || [];
  const said = Voted.quoted(asks, record.whatItMeansFrom, aside);
  const lead = asks.length && !aside ? '\u201c' + asks[0] + '.\u201d' : '';

  /* "Rejected", with more in favour than against, is only understood with what
     it took (scripts/lib/majority.mjs). */
  const needed = shortOf(record);
  const summary = (aside ? kind + ', ' + word.toLowerCase() : word) +
    ' by the European Parliament on ' + day + ' — ' +
    totals.for + ' in favour, ' + totals.against + ' against, ' + totals.abstain +
    ' abstained' + (needed ? '; ' + needed + ' in favour were needed' : '') + '. ' + (lead || ((houseOf(record.date) === null
      ? cast + ' members voted.'
      : cast + ' of ' + houseOf(record.date) + ' members voted.') + ' See how every country ' +
    'and every MEP split.'));

  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<script>
  /* A country travels on the end as a hash (v/195719/#DE): the preview belongs
     to the vote, and the panel to the reader. */
  document.documentElement.style.display = 'none';
  try { sessionStorage.setItem('eu-tracker-opening', ${noteFor(record, entry, kind, aside, day)}); } catch (error) { /* refused */ }
  location.replace('../../#/${id}' + (location.hash ? '/' + location.hash.slice(1) : ''));
</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(record.title)} — ${esc(verdict)} — EU Tracker</title>
<meta name="description" content="${esc(summary)}">
<link rel="canonical" href="${BASE}v/${id}/">

<meta property="og:type" content="article">
<meta property="og:site_name" content="EU Tracker">
<meta property="og:url" content="${BASE}v/${id}/">
<meta property="og:title" content="${esc(record.title)} — ${esc(verdict)}">
<meta property="og:description" content="${esc(summary)}">
<meta property="og:image" content="${preview.url}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(record.title)}: ${esc(verdict)}, ${totals.for} in favour, ${totals.against} against, ${totals.abstain} abstained, with the European Union painted by the vote.">
<meta property="og:locale" content="en_GB">
<meta property="article:published_time" content="${record.date}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(record.title)} — ${esc(verdict)}">
<meta name="twitter:description" content="${esc(summary)}">
<meta name="twitter:image" content="${preview.url}">
<meta name="theme-color" content="#0b3a8f">

<!-- A vote is where most people arrive, so it is where Add to Home Screen has
     to work. Everything in the manifest is relative to the manifest's own
     address, so installing from here still opens the app at the site's root
     rather than at this one vote. -->
<link rel="manifest" href="../../manifest.webmanifest">
<link rel="apple-touch-icon" href="../../assets/icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="EU Tracker">
<meta name="application-name" content="EU Tracker">

<noscript>
<link rel="stylesheet" href="../../assets/fonts/fonts.css">
<link rel="stylesheet" href="../../assets/css/style.css">
<style>
  .vote-shell { max-width: 42rem; margin: 0 auto; padding: 3rem 1.25rem; }
  .vote-shell .vote-day { font-size: .8rem; font-weight: 700; letter-spacing: .1em;
    text-transform: uppercase; color: var(--ink-faint); margin: 0 0 .5rem; }
  .vote-shell h1 { font-size: clamp(1.6rem, 4.5vw, 2.3rem); line-height: 1.15; margin: 0 0 .8rem; }
  .vote-shell .vote-word { font-size: 1.6rem; font-weight: 700; margin: 0 0 .6rem; }
  .vote-shell .vote-word.adopted { color: var(--ink-for); }
  .vote-shell .vote-word.rejected { color: var(--ink-against); }
  .vote-shell .vote-numbers { font-size: 1.05rem; margin: 0 0 1.4rem; color: var(--ink-soft); }
  .vote-shell .vote-open { display: inline-block; font-weight: 600; padding: .7rem 1.2rem;
    border-radius: 10px; background: var(--eu-blue); color: #fff; text-decoration: none; }
  .vote-shell img { width: 100%; height: auto; border-radius: 12px; margin: 0 0 1.6rem;
    border: 1px solid var(--line); }
  .vote-shell h2 { font-size: 1.1rem; margin: 1.8rem 0 .6rem; }
  .vote-shell .vote-asks { margin: 0 0 .6rem; padding-left: 1.2rem; font-family: var(--serif);
    font-size: 1.05rem; line-height: 1.55; }
  .vote-shell .vote-asks li { margin: 0 0 .5rem; }
  .vote-shell .vote-asks-note { font-size: .85rem; color: var(--ink-faint); margin: 0 0 1.6rem; }
</style>
</noscript>
</head>
<body>
<!-- What a crawler, a preview card and a reader without scripts get to see. -->
<main class="vote-shell">
  ${preview.own ? `<noscript><img src="${preview.src}" width="1200" height="630"
       alt="${esc(record.title)}: ${esc(verdict)}, ${totals.for} in favour, ${totals.against} against, ${totals.abstain} abstained."></noscript>` : ''}
  <p class="vote-day">European Parliament · ${esc(day)}</p>
  <h1>${esc(record.title)}</h1>
  ${aside ? `<p class="vote-day">${esc(kind)}</p>
  ` : ''}<p class="vote-word ${esc(result)}">${esc(word)}</p>
  ${aside && MEANING[kind] ? `<p class="vote-numbers">${esc(MEANING[kind])}</p>` : ''}
  <p class="vote-numbers">${totals.for} in favour · ${totals.against} against ·
     ${totals.abstain} abstained. ${houseOf(record.date) === null
       ? `${cast} members voted.`
       : `${cast} of ${houseOf(record.date)} members voted; ${houseOf(record.date) - cast} did not.`}</p>
${needed ? `  <p class="vote-numbers">It needed ${needed} votes in favour: more than half of all members, not only of those who voted.</p>
` : ''}${asks.length ? `  <h2>${said.head}</h2>
  <ul class="vote-asks">
${asks.map((line) => `    <li>${esc(line)}</li>`).join('\n')}
  </ul>
  <p class="vote-asks-note">Quoted from ${record.whatItMeansFrom && record.whatItMeansFrom.url
    ? `<a href="${esc(record.whatItMeansFrom.url)}" rel="noopener noreferrer">${esc(record.whatItMeansFrom.reference)}</a>`
    : 'the text that was voted'}${said.where ? ', ' + said.where : ''}. Each is a whole paragraph, word for word; the text says more than these lines.</p>
` : ''}  <p><a class="vote-open" href="../../#/${id}">See how every country and every MEP voted</a></p>
  <h2>Check it at the European Parliament</h2>
  <ul>
${(record.sources || []).filter(s => s.url).map(s =>
  `    <li><a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.label)}</a></li>`).join('\n')}
  </ul>
${votemap[record.sourceId] ? `  <h2>Read more</h2>
  <ul>
    <li><a href="${esc(votemap[record.sourceId])}" rel="noopener noreferrer">Votemap: an article on this vote</a></li>
  </ul>
` : ''}</main>
</body>
</html>
`;
  mkdirSync(path.join(OUT, String(id)), { recursive: true });
  writeFileSync(path.join(OUT, String(id), 'index.html'), page);
  listed.push({ id, date: record.date });
}

/* The sitemap can finally list the votes, because they are finally pages. */
/* m/<member>/, the page behind a member's own link. */
const people = buildMemberPages(ROOT, BASE, spoken);

const today = new Date().toISOString().slice(0, 10);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Written by scripts/build-vote-pages.mjs at publish time. Every vote is a
     real page now, so every vote can be listed: a crawler used to read
     "#/195719" as the same document as every other vote. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${BASE}</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>
  <url><loc>${BASE}about.html</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>
${listed.map(v =>
  `  <url><loc>${BASE}v/${v.id}/</loc><lastmod>${v.date}</lastmod><priority>0.7</priority></url>`).join('\n')}
${people.map(m =>
  `  <url><loc>${BASE}m/${m.id}/</loc><lastmod>${m.date}</lastmod><priority>0.5</priority></url>`).join('\n')}
</urlset>
`;
writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemap);

console.log('v/ — ' + listed.length + ' vote pages, sitemap listing ' + (listed.length + people.length + 2) + ' urls');

/* And c/<member>/, the page behind a shared comparison: scripts/lib/compare-pages.mjs. */
buildComparePages(ROOT, BASE);
