#!/usr/bin/env node
/*
 * The site, in a browser, on both widths and both themes.
 *
 *   node tests/browser.test.mjs            (serves the checkout itself)
 *   BASE=http://localhost:8812 node tests/browser.test.mjs
 *
 * This lived in a scratch directory for months and was lost twice to a
 * restarted container, rewritten from memory both times. It belongs here: it
 * is the check that says whether the thing a reader opens actually works, and
 * it has already caught a 404 on the embed page that three passes of reading
 * the code did not.
 *
 * It needs Playwright. Where there is none it says so and exits 0, so that
 * running the test suite on a machine without a browser is not a failure.
 *
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch (error) {
  try {
    ({ chromium } = await import('playwright-core'));
  } catch (also) {
    console.log('browser.test.mjs: skipped — no Playwright here.');
    process.exit(0);
  }
}

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'
};

let base = process.env.BASE;
let server = null;
if (!base) {
  server = createServer(async function (request, response) {
    const asked = decodeURIComponent(request.url.split('?')[0]);
    const file = path.join(ROOT, asked.endsWith('/') ? asked + 'index.html' : asked);
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      response.end(body);
    } catch (error) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('not found');
    }
  });
  await new Promise(function (resolve) { server.listen(0, resolve); });
  base = 'http://localhost:' + server.address().port;
}

const problems = [];
const newest = JSON.parse(await readFile(path.join(ROOT, 'data/decisions/index.json'), 'utf8')).decisions[0];
const newestKey = String(newest.sourceId || newest.id);
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

async function open(width, dark) {
  const page = await browser.newPage({ viewport: { width: width, height: 900 }, colorScheme: dark ? 'dark' : 'light' });
  page.on('pageerror', (e) => problems.push(`JS ERROR ${width}px: ${String(e).slice(0, 120)}`));
  page.on('console', (m) => {
    const text = m.text();
    // Google Fonts cannot be reached from a sandbox that intercepts TLS, and
    // the site does not load it any more; anything the site serves itself is
    // caught by the response listener below.
    if (m.type() === 'error' && !/ERR_CERT|fonts\.g/.test(text)) {
      problems.push(`CONSOLE ${width}px: ${text.slice(0, 120)}`);
    }
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(base)) {
      problems.push(`HTTP ${r.status()}: ${r.url().replace(base, '')}`);
    }
  });
  return page;
}

/* The page ends where its content does. A label kept for screen readers is
   positioned absolutely, and inside a list that scrolls on its own it once
   escaped the list and stretched the page by tens of thousands of pixels of
   white below a comparison. */
async function blankTail(page, label) {
  const tail = await page.evaluate(() => {
    const shown = [...document.body.children].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.height > 0 && getComputedStyle(e).position !== 'fixed';
    });
    const end = Math.max(0, ...shown.map((e) => e.getBoundingClientRect().bottom + window.scrollY));
    return Math.round(document.documentElement.scrollHeight - end);
  });
  if (tail > 160) problems.push(`${label}: ${tail}px of empty page below the content`);
}

for (const [width, dark] of [[390, false], [1280, true]]) {
  const label = width + (dark ? ' dark' : ' light');
  const page = await open(width, dark);
  await page.goto(base + '/index.html', { waitUntil: 'commit' });
  await page.waitForTimeout(6000);
  if (dark) await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));

  if (await page.locator('.load-error').count()) problems.push(`${label}: load error shown`);

  // The latest plenary is open on landing, with its votes showing.
  if (!(await page.locator('details.session[open]').count())) problems.push(`${label}: the latest plenary is not open`);
  if (!(await page.locator('.decision-card').count())) problems.push(`${label}: the latest plenary showed no votes`);
  // A shut plenary builds its cards when it opens, so open one.
  await page.locator('details.session:not([open]) summary').first().click().catch(() => {});
  await page.waitForTimeout(800);
  if (await page.locator('details.session[open]').count() < 2) problems.push(`${label}: opening a second plenary did nothing`);

  await page.locator('.decision-card').first().click().catch(() => {});
  await page.waitForTimeout(1400);
  const title = (await page.locator('#decision-title').textContent().catch(() => '')) || '';
  if (!title.trim()) problems.push(`${label}: opening a vote gave no title`);
  const roll = await page.locator('#roll-body .roll-row, #roll-body li, #roll-body tr').count();
  if (!roll) problems.push(`${label}: a vote opened with an empty roll-call`);

  // The map is filled from the stylesheet, so ask for the computed fill.
  const painted = await page.evaluate(() => [...document.querySelectorAll('#map path')]
    .filter((el) => { const f = getComputedStyle(el).fill; return f && f !== 'none'; }).length);
  if (painted < 20) problems.push(`${label}: map not painted (${painted} filled paths)`);
  await blankTail(page, label + ', a vote');

  await page.locator('#back-to-votes').click().catch(() => {});
  await page.waitForTimeout(600);

  await page.fill('#search-input', 'ukraine').catch(() => {});
  await page.locator('#search-go').click().catch(() => {});
  await page.waitForTimeout(1200);
  if (!(await page.locator('.decision-card').count())) problems.push(`${label}: search found nothing for ukraine`);

  await page.fill('#search-input', 'metsola').catch(() => {});
  await page.locator('#search-go').click().catch(() => {});
  await page.waitForTimeout(1200);
  if (!(await page.locator('.mep-hit').count())) problems.push(`${label}: no MEP result for "metsola"`);

  const sideways = await page.evaluate(() =>
    document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  if (sideways) problems.push(`${label}: the page scrolls sideways`);
  await page.close();
}

for (const where of ['/about.html', '/404.html', '/embed.html']) {
  const page = await open(1000, false);
  const answer = await page.goto(base + where, { waitUntil: 'commit' });
  await page.waitForTimeout(2000);
  if (!answer || answer.status() >= 400) problems.push(`${where}: HTTP ${answer && answer.status()}`);
  await page.close();
}

/* The embed draws a real vote, and what the address carries is text, never
   markup. It was a placeholder that wrote ?vote= straight into the page. */
{
  const page = await open(800, false);
  await page.goto(base + '/embed.html?vote=' + encodeURIComponent(newestKey), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const painted = await page.locator('svg.eu-map [data-code][class*="vote-"]').count();
  if (painted < 27) problems.push(`embed: ${painted} member states coloured for vote ${newestKey}`);
  let ran = false;
  page.on('dialog', (dialog) => { ran = true; dialog.dismiss(); });
  await page.goto(base + '/embed.html?vote=' + encodeURIComponent('<img src=x onerror=alert(1)>'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  if (ran || await page.locator('main img').count()) problems.push('embed: the address was written into the page as markup');
  await page.close();
}

/* Two members compared: from a member's record, through the suggestions, to
   the comparison and back again through a vote opened from it. */
{
  const page = await open(1280, false);
  await page.goto(base + '/index.html', { waitUntil: 'networkidle' });
  await page.fill('#search-input', 'strolenberg');
  await page.waitForTimeout(900);
  await page.locator('.mep-hit').first().click().catch(() => {});
  await page.waitForTimeout(1200);
  // Offered straight away, without a click, and without taking the focus.
  const offered = page.locator('#compare-results .mep-hit');
  if (!(await offered.count())) problems.push('compare: no member suggested to compare with when the member opened');
  await blankTail(page, 'a member');
  // A member's votes come a page at a time, and "Show more" brings the next.
  const firstPage = await page.locator('#member-votes .member-vote').count();
  await page.locator('#member-votes .compare-more-votes').click().catch(() => {});
  await page.waitForTimeout(400);
  const secondPage = await page.locator('#member-votes .member-vote').count();
  if (!(firstPage === 300 && secondPage > firstPage)) problems.push(`member: votes paged ${firstPage} then ${secondPage}`);
  if (await page.evaluate(() => document.activeElement && document.activeElement.id === 'compare-search')) {
    problems.push('compare: the suggestions took the focus when the member opened');
  }
  // The button folds them away and opens them again.
  await page.locator('#compare-open').click().catch(() => {});
  if (!(await page.locator('#compare-picker').isHidden())) problems.push('compare: the button did not fold the suggestions away');
  await page.locator('#compare-open').click().catch(() => {});
  await page.waitForTimeout(400);
  const other = await offered.first().getAttribute('data-compare').catch(() => null);
  await offered.first().click().catch(() => {});
  await page.waitForTimeout(1500);
  if (!(await page.locator('#compare-section').isVisible())) problems.push('compare: picking a member opened no comparison');
  const figure = (await page.locator('.compare-figure strong').textContent().catch(() => '')) || '';
  if (!/^\d+%$/.test(figure.trim())) problems.push(`compare: no agreement figure (${figure.trim() || 'empty'})`);
  if (!(await page.locator('.compare-vote').count())) problems.push('compare: no vote listed side by side');
  await blankTail(page, 'a comparison');
  // The link to share is the first member's own page, so a preview shows who
  // is compared (scripts/lib/compare-pages.mjs), with the second after ?with=.
  const shared = (await page.locator('#compare-link').getAttribute('data-copy').catch(() => '')) || '';
  if (!new RegExp('/c/256990/\\?with=' + other + '$').test(shared)) problems.push(`compare: the link to share is ${shared || 'missing'}`);
  await page.locator('.compare-vote').first().click().catch(() => {});
  await page.waitForTimeout(1000);
  await page.locator('#back-to-votes').click().catch(() => {});
  await page.waitForTimeout(1000);
  if (!(await page.locator('#compare-section').isVisible())) problems.push('compare: Back from a vote did not return to the comparison');

  // A link to the comparison opens it, and Back then closes it rather than
  // opening it again from the address left in the history.
  if (other) {
    await page.goto(base + '/index.html#/compare/256990/' + other, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    if (!(await page.locator('#compare-section').isVisible())) problems.push('compare: a link to a comparison did not open it');
    await page.locator('#back-from-compare').click().catch(() => {});
    await page.waitForTimeout(1000);
    if (await page.locator('#compare-section').isVisible()) problems.push('compare: Back from a linked comparison reopened it');

    // Where the pages are built (build-vote-pages.mjs), the shared link opens
    // the same comparison.
    const built = await page.goto(base + '/c/256990/?with=' + other, { waitUntil: 'networkidle' }).catch(() => null);
    if (built && built.ok()) {
      await page.waitForTimeout(1500);
      if (!(await page.locator('#compare-section').isVisible())) problems.push('compare: the shared link did not open the comparison');
      const names = (await page.locator('#compare-people').textContent().catch(() => '')) || '';
      if (!/STROLENBERG/.test(names)) problems.push('compare: the shared link opened a different comparison');
    }
  }
  await page.close();
}

/* A country clicked on the map, wherever the reader is, opens that country
   with its members offered; under a member's record it takes the record's
   place, and Back puts the record back. Keyboard rather than a click: the map
   answers Enter the same way, and a country's shape is no fixed place on the
   screen. */
async function pickCountry(page, code) {
  await page.locator('svg.eu-map [data-code="' + code + '"]').first().focus().catch(() => {});
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
}

async function membersOffered(page, label) {
  const panel = page.locator('#country-panel');
  if (!(await panel.isVisible())) { problems.push(`${label}: clicking France showed no country`); return; }
  const offer = page.locator('#panel-body .seat-toggle');
  if (!(await offer.isVisible())) { problems.push(`${label}: France's MEPs were not offered`); return; }
  await offer.click().catch(() => {});
  await page.waitForTimeout(600);
  const rows = await page.locator('#country-meps .mep-hit').count();
  const headings = await page.locator('#country-meps .meps-term h3').allTextContents();
  if (rows < 81) problems.push(`${label}: France's list has ${rows} members`);
  if (!(headings.length === 2 && /^This Parliament/.test(headings[0]) && /^Previous Parliament/.test(headings[1]))) {
    problems.push(`${label}: France's list is headed ${JSON.stringify(headings)}`);
  }
}

{
  const page = await open(1280, false);
  await page.goto(base + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3200);   // the Union drawn as one, then its members
  await pickCountry(page, 'FR');
  await membersOffered(page, 'the start page');

  await page.goto(base + '/index.html#/' + encodeURIComponent(newest.id), { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await pickCountry(page, 'FR');
  await membersOffered(page, 'a vote');

  await page.goto('about:blank');
  await page.goto(base + '/index.html', { waitUntil: 'networkidle' });
  await page.fill('#search-input', 'strolenberg');
  await page.waitForTimeout(900);
  await page.locator('.member-hit').first().click().catch(() => {});
  await page.waitForTimeout(1200);
  await pickCountry(page, 'FR');
  await membersOffered(page, 'a member');
  if (await page.locator('#member-section').isVisible()) problems.push('a member: France opened beside the record, not in its place');
  await page.goBack();
  await page.waitForTimeout(1000);
  if (!(await page.locator('#member-section').isVisible())) problems.push('a member: Back from France did not return to the record');

  await page.goto('about:blank');
  await page.goto(base + '/index.html#/compare/256990/197439', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await pickCountry(page, 'FR');
  await membersOffered(page, 'a comparison');
  await page.goBack();
  await page.waitForTimeout(1000);
  if (!(await page.locator('#compare-section').isVisible())) problems.push('a comparison: Back from France did not return to it');

  // The United Kingdom's members voted until it left, and are offered too.
  await pickCountry(page, 'GB');
  const uk = page.locator('#panel-body .seat-toggle');
  if (!(await uk.isVisible())) problems.push('the United Kingdom: its MEPs were not offered');
  await page.close();
}

/* The same for a link to a vote: Back closes it. */
{
  const page = await open(1280, false);
  await page.goto(base + '/index.html#/' + encodeURIComponent(newest.id), { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  if (!(await page.locator('#decision-section').isVisible())) problems.push('a link to a vote did not open it');
  await page.locator('#back-to-votes').click().catch(() => {});
  await page.waitForTimeout(1000);
  if (await page.locator('#decision-section').isVisible()) problems.push('Back from a linked vote reopened it');
  await page.close();
}

await browser.close();
if (server) server.close();

if (problems.length) {
  console.log('browser.test.mjs: PROBLEMS');
  [...new Set(problems)].forEach((line) => console.log('  ' + line));
  process.exit(1);
}
console.log('browser.test.mjs: ok');
