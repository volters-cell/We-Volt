/*
 * Checks pair-preview.mjs against a built site: the page names both members
 * and how often they voted the same way, the picture is a 1200x630 JPEG, and
 * anything it does not know falls back to the built page or a 404.
 *
 *   node scripts/build-og-cards.mjs && node scripts/build-vote-pages.mjs
 *   cd server && npm ci && npm test
 *
 * SITE_DIR defaults to the repository above this folder. OUT=<dir> also saves
 * the picture drawn, to look at.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { handle } from './pair-preview.mjs';

const require = createRequire(import.meta.url);
const jpeg = require('jpeg-js');
const SITE = path.resolve(process.env.SITE_DIR || path.join(path.dirname(new URL(import.meta.url).pathname), '..'));

// Two members with a card each: Anna STROLENBERG and whoever else was drawn.
const cards = readdirSync(path.join(SITE, 'assets/og/c')).filter((f) => /^\d+\.jpg$/.test(f)).map((f) => f.slice(0, -4));
const A = cards.includes('256990') ? '256990' : cards[0];
const B = cards.find((id) => id !== A);
assert.ok(A && B, 'needs two comparison cards: run scripts/build-og-cards.mjs first');

const server = http.createServer(handle);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const get = async (url, method) => {
  const response = await fetch(base + url, { method: method || 'GET', redirect: 'manual' });
  return { status: response.status, type: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) };
};

try {
  const page = await get('/c/' + A + '/?with=' + B);
  assert.equal(page.status, 200);
  const html = page.body.toString('utf8');
  const title = (html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1];
  const pic = (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1];
  assert.match(title, / vs .*(: \d+% voted the same way| — votes compared)$/, 'the title names both and the share');
  assert.ok(pic.endsWith('/c/' + A + '/' + B + '.jpg'), 'the picture is the pair\'s');
  assert.match(html, new RegExp("location\\.replace\\('\\.\\./\\.\\./#/compare/" + A + '/' + B + "'\\)"));
  console.log('  ' + title);

  const shot = await get('/c/' + A + '/' + B + '.jpg');
  assert.equal(shot.status, 200);
  assert.equal(shot.type, 'image/jpeg');
  const decoded = jpeg.decode(shot.body);
  assert.equal(decoded.width, 1200);
  assert.equal(decoded.height, 630);
  console.log('  picture: ' + Math.round(shot.body.length / 1024) + ' KB');
  if (process.env.OUT) writeFileSync(path.join(process.env.OUT, A + '-' + B + '.jpg'), shot.body);

  // No second member, the same one twice, or one with no record: the built page.
  for (const tail of ['', '?with=', '?with=' + A, '?with=999999999', '?with=abc']) {
    const plain = await get('/c/' + A + '/' + tail);
    assert.equal(plain.status, 200, tail);
    assert.match(plain.body.toString('utf8'), / vs another MEP — votes compared/, 'the built page for ' + (tail || 'no query'));
  }
  assert.equal((await get('/c/' + A + '/?with=' + B, 'HEAD')).status, 200);
  assert.equal((await get('/c/' + A + '/' + A + '.jpg')).status, 404);
  assert.equal((await get('/c/999999999/' + B + '.jpg')).status, 404);
  assert.equal((await get('/c/../../etc/passwd')).status, 404);
  assert.equal((await get('/data/meps/' + A + '.json')).status, 404, 'nothing outside /c/');
  assert.equal((await get('/c/' + A + '/?with=' + B, 'POST')).status, 405);
  console.log('server/test.mjs: ok');
} finally {
  server.close();
}
