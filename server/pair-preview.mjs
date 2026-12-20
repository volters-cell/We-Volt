#!/usr/bin/env node
/*
 * A link preview for any two MEPs compared, made when it is asked for.
 *
 *   SITE_DIR=/usr/share/nginx/html PORT=8090 node pair-preview.mjs
 *
 * A shared comparison is c/<first>/?with=<second>. The site is files, and a
 * file server answers that address with the first member's page whatever
 * follows the "?", so on its own a preview can show the first member only.
 * 582,706 pairs of members sat together: too many to draw in advance. This
 * answers each pair as it is asked for:
 *
 *   /c/<a>/?with=<b>   the page, with both names and how often they voted the
 *                      same way in its preview text
 *   /c/<a>/<b>.jpg     the picture: the two members' halves of their own
 *                      cards side by side, the share in a disc between them
 *
 * Anything else under /c/ is the built page on disk, unchanged, so the web
 * server can send all of /c/ here. Everything it reads is in the built site:
 * data/meps/<id>.json, assets/og/c/ (scripts/lib/compare-cards.mjs) and
 * assets/js/compare.js, the same arithmetic the page itself uses.
 *
 * One dependency, jpeg-js, in plain JavaScript. See README.md beside this file.
 */
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const jpeg = require('jpeg-js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(process.env.SITE_DIR || path.join(HERE, '..'));
const PORT = Number(process.env.PORT || 8090);
const HOST = process.env.HOST || '127.0.0.1';

/* The page's own arithmetic, loaded the way a browser loads it: the site's
   package.json makes every .js there a module to Node, which this is not. */
function loadCompare() {
  const context = vm.createContext({ self: {} });
  vm.runInContext(readFileSync(path.join(SITE, 'assets/js/compare.js'), 'utf8'), context);
  return context.self.Compare;
}
const Compare = loadCompare();
const BASE = ((readFileSync(path.join(SITE, 'index.html'), 'utf8')
  .match(/<meta property="og:url" content="([^"]+)"/) || [])[1] || 'https://we-volt.eu/').replace(/\/?$/, '/');

/* Where the pieces go: the same numbers scripts/lib/compare-cards.mjs draws
   them at. Each member's half is x < 600 of their card. */
const W = 1200, H = 630, HALF = 600;
const BADGE = { left: 510, top: 135 };
const BRAND = { left: 430, top: 16 };

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* Files read once and again when they change: a publish replaces them under a
   running server. */
function keeper(limit) {
  const kept = new Map();
  return function cached(file, parse) {
    let stamp;
    try { stamp = statSync(file).mtimeMs; } catch (error) { return null; }
    const hit = kept.get(file);
    if (hit && hit.stamp === stamp) {
      kept.delete(file);
      kept.set(file, hit);
      return hit.value;
    }
    const value = parse(readFileSync(file));
    kept.set(file, { stamp, value });
    if (kept.size > limit) kept.delete(kept.keys().next().value);
    return value;
  };
}
// Member records are small; a decoded half-card is 1.5 MB, so fewer of those.
const records = keeper(400);
const pictures = keeper(40);
const json = (file) => records(file, (buffer) => JSON.parse(buffer.toString('utf8')));
const picture = (file, width) => pictures(file, (buffer) => {
  const full = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true });
  if (!width || width >= full.width) return full;
  const data = new Uint8Array(width * full.height * 4);
  for (let y = 0; y < full.height; y++) {
    data.set(full.data.subarray(y * full.width * 4, (y * full.width + width) * 4), y * width * 4);
  }
  return { width, height: full.height, data };
});

function countries() {
  const file = json(path.join(SITE, 'data/reference/member-states.json'));
  const out = { GB: 'United Kingdom' };
  for (const s of (file && file.states) || []) out[s.code] = s.name;
  return out;
}

function member(id) {
  const m = json(path.join(SITE, 'data/meps', id + '.json'));
  return m && m.name ? m : null;
}

/* The words: what the comparison on the page says, in a sentence. */
function pairWords(a, b) {
  const names = countries();
  const about = (m) => [m.party, m.group, names[m.country] || m.country].filter(Boolean).join(' · ');
  const result = Compare.stats(a.votes, b.votes);
  const title = result.both
    ? a.name + ' vs ' + b.name + ': ' + Compare.percent(result.agreement) + ' voted the same way'
    : a.name + ' vs ' + b.name + ' — votes compared';
  const description = (result.both
    ? 'In ' + result.same + ' of the ' + result.both + ' votes they both took part in. '
    : 'The records held here have no vote they both cast. ') +
    a.name + ': ' + about(a) + '. ' + b.name + ': ' + about(b) + '. From the European Parliament’s own records.';
  return { title, description, result };
}

function pairPage(a, b) {
  const words = pairWords(a, b);
  const address = BASE + 'c/' + a.id + '/?with=' + b.id;
  const image = BASE + 'c/' + a.id + '/' + b.id + '.jpg';
  const alt = a.name + ' and ' + b.name + ', side by side' +
    (words.result.both ? ', ' + Compare.percent(words.result.agreement) + ' of their votes the same.' : '.');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(a.name)} vs ${esc(b.name)} — votes compared — EU Tracker</title>
<meta name="description" content="${esc(words.description)}">
<meta name="robots" content="noindex">
<meta property="og:type" content="website">
<meta property="og:site_name" content="EU Tracker">
<meta property="og:url" content="${esc(address)}">
<meta property="og:title" content="${esc(words.title)}">
<meta property="og:description" content="${esc(words.description)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="${W}">
<meta property="og:image:height" content="${H}">
<meta property="og:image:alt" content="${esc(alt)}">
<meta property="og:locale" content="en_GB">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(words.title)}">
<meta name="twitter:description" content="${esc(words.description)}">
<meta name="twitter:image" content="${esc(image)}">
<meta name="theme-color" content="#0b3a8f">
<link rel="stylesheet" href="../../assets/fonts/fonts.css">
<link rel="stylesheet" href="../../assets/css/style.css">
<style>
  .compare-shell { max-width: 42rem; margin: 0 auto; padding: 3rem 1.25rem; }
  .compare-shell img { width: 100%; height: auto; border-radius: 12px; margin: 0 0 1.6rem; border: 1px solid var(--line); }
  .compare-shell h1 { font-size: clamp(1.6rem, 4.5vw, 2.3rem); line-height: 1.15; margin: 0 0 .8rem; }
  .compare-shell p { font-size: 1.05rem; color: var(--ink-soft); margin: 0 0 1.4rem; }
  .compare-shell a.compare-go { display: inline-block; font-weight: 600; padding: .7rem 1.2rem;
    border-radius: 10px; background: var(--eu-blue); color: #fff; text-decoration: none; }
</style>
</head>
<body>
<script>location.replace('../../#/compare/${a.id}/${b.id}');</script>
<main class="compare-shell">
  <img src="${b.id}.jpg" width="${W}" height="${H}" alt="${esc(alt)}">
  <h1>${esc(words.title)}</h1>
  <p>${esc(words.description)}</p>
  <p><a class="compare-go" href="../../#/compare/${a.id}/${b.id}">See every vote side by side</a></p>
</main>
</body>
</html>
`;
}

/* The picture: each member's half of their own card, and the disc. */
function paste(into, from, left, top, width) {
  const w = Math.min(width || from.width, from.width, W - left);
  for (let y = 0; y < from.height && top + y < H; y++) {
    const source = y * from.width * 4;
    into.set(from.data.subarray(source, source + w * 4), ((top + y) * W + left) * 4);
  }
}

function pairPicture(a, b) {
  const card = (id) => picture(path.join(SITE, 'assets/og/c', id + '.jpg'), HALF);
  const one = card(a.id), other = card(b.id);
  if (!one || !other) return null;
  const { result } = pairWords(a, b);
  const disc = picture(path.join(SITE, 'assets/og/c/badge',
    (result.both ? String(Math.round(Number(Compare.percent(result.agreement).replace('%', '')))) : 'vs') + '.jpg'));
  const brand = picture(path.join(SITE, 'assets/og/c/badge/brand.jpg'));
  const data = new Uint8Array(W * H * 4);
  paste(data, one, 0, 0, HALF);
  paste(data, other, HALF, 0, HALF);
  if (disc) paste(data, disc, BADGE.left, BADGE.top);
  if (brand) paste(data, brand, BRAND.left, BRAND.top);
  return jpeg.encode({ data, width: W, height: H }, 85).data;
}

/* Recent pictures kept (about 90 KB each), so a link posted in a busy thread
   is drawn once. */
const made = new Map();
function remembered(key, make) {
  if (made.has(key)) {
    const value = made.get(key);
    made.delete(key);
    made.set(key, value);
    return value;
  }
  const value = make();
  if (value) {
    made.set(key, value);
    if (made.size > 300) made.delete(made.keys().next().value);
  }
  return value;
}

function send(res, status, type, body, head, maxAge) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': 'public, max-age=' + (maxAge == null ? 3600 : maxAge),
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(head ? undefined : body);
}

function notFound(res, head) {
  const page = path.join(SITE, '404.html');
  const body = existsSync(page) ? readFileSync(page) : Buffer.from('Not found\n');
  send(res, 404, 'text/html; charset=utf-8', body, head, 60);
}

export function handle(req, res) {
  const head = req.method === 'HEAD';
  if (req.method !== 'GET' && !head) { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (error) { return notFound(res, head); }
  try {
    const shot = /^\/c\/(\d{1,9})\/(\d{1,9})\.jpg$/.exec(url.pathname);
    if (shot) {
      const a = member(shot[1]), b = member(shot[2]);
      if (!a || !b || shot[1] === shot[2]) return notFound(res, head);
      const body = remembered(shot[1] + '-' + shot[2], () => pairPicture(a, b));
      if (!body) return notFound(res, head);
      return send(res, 200, 'image/jpeg', Buffer.from(body), head);
    }
    const page = /^\/c\/(\d{1,9})\/(?:index\.html)?$/.exec(url.pathname);
    if (page) {
      const other = url.searchParams.get('with');
      const a = member(page[1]);
      const b = other && /^\d{1,9}$/.test(other) && other !== page[1] ? member(other) : null;
      if (a && b) return send(res, 200, 'text/html; charset=utf-8', Buffer.from(pairPage(a, b)), head);
      // No second member: the page built for the first, as the file server would send it.
      const built = path.join(SITE, 'c', page[1], 'index.html');
      if (existsSync(built)) return send(res, 200, 'text/html; charset=utf-8', readFileSync(built), head, 300);
    }
    return notFound(res, head);
  } catch (error) {
    console.error(new Date().toISOString(), req.url, error && error.message);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(head ? undefined : 'Error\n');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  http.createServer(handle).listen(PORT, HOST, () => {
    console.log('pair previews for ' + SITE + ' on http://' + HOST + ':' + PORT + '/c/ (' + BASE + ')');
  });
}
