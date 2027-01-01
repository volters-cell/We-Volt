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
import { readFileSync, readdirSync } from 'node:fs';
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
      // As the hosts do: this page for any address there is nothing at.
      response.writeHead(404, { 'content-type': 'text/html' });
      response.end(await readFile(path.join(ROOT, '404.html')));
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

/* Each check has a page of its own, so they run side by side: three at a time,
   which is what a small machine does without making any of them wait for a
   processor. ONLY=back,search runs those whose name says so, and PART=1/2 every
   second one, for two of these beside each other. */
const checks = [];
function check(name, run) { checks.push({ name: name, run: run }); }

for (const [width, dark] of [[390, false], [1280, true]]) check('the start page, a vote and a search at ' + width, async function () {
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
});

for (const where of ['/about.html', '/404.html', '/embed.html']) check(where, async function () {
  const page = await open(1000, false);
  const answer = await page.goto(base + where, { waitUntil: 'commit' });
  await page.waitForTimeout(2000);
  if (!answer || answer.status() >= 400) problems.push(`${where}: HTTP ${answer && answer.status()}`);
  await page.close();
});

/* The embed draws a real vote, and what the address carries is text, never
   markup. It was a placeholder that wrote ?vote= straight into the page. */
check('the embedded map', async function () {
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
});

/* Two members compared: from a member's record, through the suggestions, to
   the comparison and back again through a vote opened from it. */
check('a comparison', async function () {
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
});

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

check('a country on the map', async function () {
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
});

/* The same for a link to a vote: Back closes it. */
check('a link to a vote', async function () {
  const page = await open(1280, false);
  await page.goto(base + '/index.html#/' + encodeURIComponent(newest.id), { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  if (!(await page.locator('#decision-section').isVisible())) problems.push('a link to a vote did not open it');
  await page.locator('#back-to-votes').click().catch(() => {});
  await page.waitForTimeout(1000);
  if (await page.locator('#decision-section').isVisible()) problems.push('Back from a linked vote reopened it');
  // A card that has made way for another vote on the same text.
  const [old, now] = Object.entries(JSON.parse(readFileSync(path.join(ROOT, 'data/reference/moved.json'), 'utf8')))[0];
  await page.goto('about:blank');
  await page.goto(base + '/index.html#/' + old, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  if (!(await page.locator('#decision-section').isVisible())) problems.push(`the old link ${old} did not lead to ${now}`);
  else {
    const name = readdirSync(path.join(ROOT, 'data/decisions')).find((file) => file.endsWith(`-${now}.json`));
    const meant = JSON.parse(readFileSync(path.join(ROOT, 'data/decisions', name), 'utf8')).title;
    const said = await page.locator('#decision-title').textContent();
    if (said.trim() !== meant) problems.push(`the old link ${old} led to "${said}" and not to "${meant}"`);
  }
  await page.close();
});

/* Nothing moves while the page loads: whatever comes later goes where a place
   was kept for it, and no record is asked for twice. The records are slowed
   down, because a fast connection hides what a slow one shows. 0.1 is where a
   browser stops calling it good; before places were kept, a link to a vote
   came to 1.07 on a phone. */
for (const width of [390, 1280]) check('loading without a jump at ' + width, async function () {
  const newestRecord = '/data/decisions/' + newest.id + '.json';
  for (const [what, address, ready] of [
    ['the start page', '/index.html', '.decision-card'],
    ['a link to a vote', '/index.html#/' + newestKey, '.roll-member'],
    ['a link to a comparison', '/index.html#/compare/256990/197439', '.compare-vote'],
    ['a link to a member', '/index.html#/mep/256990', '.member-vote']
  ]) {
    const page = await open(width, false);
    const asked = {};
    page.on('request', function (request) {
      const file = new URL(request.url()).pathname;
      if (file.startsWith('/data/')) asked[file] = (asked[file] || 0) + 1;
    });
    await page.addInitScript(function () {
      window.__moved = 0;
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) { if (!entry.hadRecentInput) window.__moved += entry.value; });
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.route('**/data/**', async function (route) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.continue().catch(() => {});
    });
    // The link's own page left the title: it is there before the record is.
    const title = 'The title the link left';
    await page.route('**' + newestRecord, async function (route) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue().catch(() => {});
    });
    if (what === 'a link to a vote') {
      await page.addInitScript(function (note) {
        sessionStorage.setItem('eu-tracker-opening', JSON.stringify(note));
      }, { id: newestKey, title: title, day: '1 January 2026', kind: 'Motion for a resolution',
        needs: [newestRecord.slice(1)] });
    }
    await page.goto(base + address, { waitUntil: 'commit' });
    if (what === 'a link to a vote') {
      await page.waitForSelector('#opening-title', { timeout: 5000 });
      const first = await page.locator('#opening-title').textContent();
      if (first !== title) problems.push(`${width}: a shared vote opened without its title ("${first}")`);
      if (await page.locator('.intro').isVisible()) problems.push(`${width}: a shared vote opened on the start page`);
    }
    await page.waitForSelector(ready, { timeout: 20000 });
    await page.waitForTimeout(900);
    const moved = await page.evaluate(() => window.__moved);
    if (moved > 0.05) problems.push(`${width}: ${what} jumps while it loads (${moved.toFixed(3)})`);
    if (await page.locator('#opening').isVisible()) problems.push(`${width}: ${what} is there, and so is the place kept for it`);
    const twice = Object.keys(asked).filter((file) => asked[file] > 1);
    if (twice.length) problems.push(`${width}: ${what} asked twice for ${twice.join(', ')}`);
    await page.close();
  }
});

/* The address at the top is the one of what is open, the same as "Copy link"
   gives: it can be copied from there, reloaded, and gone back and forward to. */
check('the address follows the reader', async function () {
  const page = await open(1280, false);
  const say = (what, more) => problems.push('address: ' + what + (more === undefined ? '' : ' ' + JSON.stringify(more)));
  const where = async (meant, what) => {
    await page.waitForFunction((url) => location.href === url, base + meant, { timeout: 6000 }).catch(() => {});
    if (page.url() !== base + meant) say(what + ' is at', page.url());
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    if (canonical !== 'https://we-volt.eu' + meant) say(what + ' would be shared by a phone as', canonical);
  };
  const shows = async (id, what) => {
    await page.locator(id).waitFor({ timeout: 6000 }).catch(() => say(what + ' was not on screen'));
  };
  const lost = [];
  page.on('response', (r) => { if (r.status() >= 400) lost.push(r.url()); });

  await page.goto(base + '/index.html?fbclid=abc', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await where('/', 'the start page');
  const plain = await page.title();

  const card = page.locator('.decision-card').first();
  const vote = '/v/' + (await card.getAttribute('data-id')).split('-').pop() + '/';
  await card.click();
  await where(vote, 'a vote');
  if ((await page.title()) === plain) say('a vote left the name of the tab as it was');
  await pickCountry(page, 'DE');
  await where(vote + '#DE', 'a country on a vote');
  const link = await page.locator('#panel-body .permalink').getAttribute('data-copy');
  if (link !== base + vote + '#DE') say('Copy link gives another address', link);
  await pickCountry(page, 'FR');
  await where(vote + '#FR', 'the next country');
  await page.locator('#roll-body [data-member]').first().click();
  await shows('#member-section', 'a member');
  const member = page.url().slice(base.length);
  if (!/^\/m\/\d+\/$/.test(member)) say('a member is at', member);
  await page.locator('#compare-results [data-compare]').first().click();
  await shows('#compare-section', 'a comparison');
  const pair = page.url().slice(base.length);
  if (!new RegExp('^/c/' + member.split('/')[2] + '/\\?with=\\d+$').test(pair)) say('a comparison is at', pair);
  await where(pair, 'a comparison');

  // Back, one at a time, and forward again.
  await page.goBack(); await shows('#member-section', 'Back to the member'); await where(member, 'Back from a comparison');
  await page.goBack(); await shows('#decision-section', 'Back to the vote'); await where(vote + '#FR', 'Back from a member');
  await page.goForward(); await shows('#member-section', 'Forward to the member'); await where(member, 'Forward');
  await page.goBack(); await shows('#decision-section', 'Back again'); await where(vote + '#FR', 'Back again');

  // Pictures and records asked for from inside an address still arrive.
  await page.fill('#search-input', 'strolenberg');
  await page.locator('.member-hit').first().click();
  await where('/m/256990/', 'a member found from inside a vote');
  await page.waitForTimeout(500);
  if (lost.length) say('not found from inside an address:', lost.slice(0, 3));

  // A reload shows the same again, and puts nothing extra behind it.
  for (let i = 0; i < 2; i += 1) {
    await page.reload({ waitUntil: 'load' });
    await shows('#member-section', 'a reload');
    await where('/m/256990/', 'a reload');
  }
  const length = await page.evaluate(() => history.length);
  await page.reload({ waitUntil: 'load' });
  await shows('#member-section', 'a third reload');
  if ((await page.evaluate(() => history.length)) !== length) say('a reload adds to the history');
  await page.goBack(); await shows('#decision-section', 'Back after a reload'); await where(vote + '#FR', 'Back after a reload');

  // Within the page, and home.
  await page.locator('.skip-link').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await where(vote + '#FR', 'after "Skip to the votes"');
  await page.locator('#brand-home').click();
  await page.waitForTimeout(700);
  await where('/', 'home');
  if ((await page.title()) !== plain) say('home kept the name of a vote', await page.title());

  // A search has an address too, with its filters: reloaded, sent on, left
  // for a vote and come back to.
  await page.fill('#search-input', 'nature restoration');
  await where('/#/search?q=nature+restoration', 'a search');
  await page.reload({ waitUntil: 'load' });
  await page.locator('#session-list .decision-card').first().waitFor({ timeout: 9000 }).catch(() => say('a reloaded search found nothing'));
  if ((await page.locator('#search-input').inputValue()) !== 'nature restoration') say('a reload emptied the search box');
  await page.locator('#session-list .decision-card').first().click();
  await shows('#decision-section', 'a vote that was found');
  await page.waitForTimeout(600);
  if (!/\/v\/\d+\/$/.test(page.url())) say('a vote that was found is at', page.url());
  await page.goBack();
  await where('/#/search?q=nature+restoration', 'Back to the search');
  await page.fill('#search-input', '');
  await where('/', 'a search emptied');
  await page.goto('about:blank');
  await page.goto(base + '/#/search?committee=AFET&from=2026-12-01&until=2026-12-31', { waitUntil: 'load' });
  await page.locator('#session-list .decision-card').first().waitFor({ timeout: 9000 }).catch(() => say('filters from a link found nothing'));
  if ((await page.locator('#filter-count').textContent()) !== '2') say('the filters of a link are counted as', await page.locator('#filter-count').textContent());
  await where('/#/search?committee=AFET&from=2026-12-01&until=2026-12-31', 'filters from a link');
  await page.locator('#brand-home').click();
  await page.waitForTimeout(700);
  await where('/', 'home from a search');

  // A country alone, one of the neighbours, and the same from a link.
  await pickCountry(page, 'NL');
  await where('/#/NL', 'a country');
  await pickCountry(page, 'NL');
  await where('/', 'a country closed');
  await pickCountry(page, 'GB');
  await where('/#/GB', 'a neighbour');
  await page.goto('about:blank');
  await page.goto(base + '/#/GB', { waitUntil: 'load' });
  await shows('#panel-body .panel-close', 'a link to a neighbour');
  await where('/#/GB', 'a link to a neighbour');
  await page.goto('about:blank');
  await page.goto(base + vote + '#GB', { waitUntil: 'load' });
  await shows('#panel-body .panel-close', 'a link to a neighbour on a vote');
  await where(vote + '#GB', 'a link to a neighbour on a vote');
  await page.close();

  // A link opened for the first time: Back leads to the start page.
  const fresh = await open(390, false);
  await fresh.goto(base + vote + '#DE', { waitUntil: 'load' });
  await fresh.locator('#decision-section').waitFor({ timeout: 6000 }).catch(() => say('a link opened nothing'));
  await fresh.waitForTimeout(900);
  if (fresh.url() !== base + vote + '#DE') say('a link to a vote is at', fresh.url());
  await fresh.locator('#back-to-votes').click();
  await fresh.waitForTimeout(900);
  if (fresh.url() !== base + '/') say('"All votes" from a link is at', fresh.url());
  if (await fresh.locator('#decision-section').isVisible()) say('"All votes" left a linked vote open');
  await fresh.close();
});

/* Nothing is wider than the phone: a page that is can be pushed sideways, and
   the phone shrinks it to fit. Measured as a phone does it, and against the
   width of the phone, because there the window grows with the page. */
for (const width of [320, 360, 390]) check('no wider than a phone of ' + width, async function () {
  const context = await browser.newContext({ viewport: { width: width, height: 740 }, isMobile: true, hasTouch: true });
  await Promise.all(['/index.html', '/index.html#/' + newestKey, '/index.html#/mep/256990',
    '/index.html#/compare/256990/197439', '/index.html#/FR', '/index.html#/search?q=nature', '/about.html'].map(async function (address) {
    const page = await context.newPage();
    await page.goto(base + address, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    if (wide > width) problems.push(`${width}: ${address} is ${wide} wide`);
    await page.close();
  }));
  await context.close();
});

/* A shared link opens even where its page was not built. */
check('an address that was not built', async function () {
  const page = await browser.newPage();
  for (const [asked, meant] of [['v/195719/', '#/195719'], ['v/195719/#DE', '#/195719/DE'], ['m/256990/', '#/mep/256990'],
    ['c/256990/?with=197439', '#/compare/256990/197439'], ['c/256990/', '#/mep/256990'], ['x/1/', 'x/1/']]) {
    await page.goto('about:blank');
    await page.goto(base + '/nowhere/' + asked, { waitUntil: 'load' });
    await page.waitForTimeout(150);
    if (page.url() !== base + '/nowhere/' + meant) problems.push(`404: ${asked} led to ${page.url()}`);
  }
  // However deep the address, the page has its style and its way home.
  await page.goto(base + '/v/abc/def/', { waitUntil: 'load' });
  const family = await page.evaluate(() => getComputedStyle(document.querySelector('.brand-name')).fontWeight);
  if (Number(family) < 600) problems.push('404: no style under a deep address');
  if ((await page.evaluate(() => document.querySelector('.button-link').href)) !== base + '/') problems.push('404: no way home from a deep address');
  await page.close();
});

/* What somebody types, and what they are shown for it. */
const seen = (page) => page.evaluate(() => {
  const text = (query) => [...document.querySelectorAll(query)]
    .filter((node) => node.offsetParent !== null).map((node) => node.textContent.trim());
  return {
    people: text('#mep-results .mep-name'), status: text('#search-status').join(''),
    parts: text('#mep-results h3, .feed-part'), offers: text('[data-ask]'),
    cards: document.querySelectorAll('.decision-card').length,
    box: Math.round(document.querySelector('.search').getBoundingClientRect().top)
  };
});

for (const width of [390, 1280]) check('finding what was typed at ' + width, async function () {
  const page = await open(width, false);
  await page.goto(base + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const type = async function (words) {
    await page.fill('#search-input', '');
    await page.locator('#search-input').pressSequentially(words, { delay: 4 });
    await page.waitForTimeout(700);
    return seen(page);
  };
  const wrong = (words, what, got) => problems.push(`search ${width}: “${words}” ${what} (${JSON.stringify(got).slice(0, 160)})`);

  // The first search fetches the votes of the Parliament before as well.
  await type('perez');
  await page.waitForTimeout(2000);
  let got = await seen(page);
  if (!got.people.some((name) => /PÉREZ/.test(name))) wrong('perez', 'did not find Pérez', got);
  if (width === 390 && !(got.box >= 0 && got.box <= 60)) wrong('perez', 'left the box out of the way of the answer', got);
  got = await type('cdu');
  if (got.people.length < 5) wrong('cdu', 'did not find the members of a party by its short name', got);
  got = await type('strolemberg');
  if (!got.people.some((name) => /STROLENBERG/.test(name)) || !/did you mean/i.test(got.parts.join())) {
    wrong('strolemberg', 'did not offer Strolenberg', got);
  }
  got = await type('immigraton');
  if (got.offers[0] !== 'immigration') wrong('immigraton', 'did not offer immigration', got);
  await page.locator('[data-ask]').first().click().catch(() => {});
  await page.waitForTimeout(600);
  got = await seen(page);
  if (await page.inputValue('#search-input') !== 'immigration' || !got.cards) wrong('immigration', 'found nothing when offered', got);
  got = await type('dutch');
  if (got.people[0] !== 'Netherlands') wrong('dutch', 'did not offer the Netherlands', got);
  await page.locator('#mep-results .mep-hit').first().click().catch(() => {});
  await page.waitForTimeout(900);
  const panel = (await page.locator('#country-panel').textContent().catch(() => '')) || '';
  if (!/Netherlands/.test(panel)) wrong('dutch', 'did not open the Netherlands', panel.slice(0, 80));
  await page.close();
});

/* The way to the box from wherever a phone has scrolled to. */
check('the search link in the header', async function () {
  const page = await open(390, false);
  await page.goto(base + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('.decision-card').nth(2).click();
  await page.waitForTimeout(1200);
  await page.locator('#header-search').scrollIntoViewIfNeeded();
  await page.locator('#header-search').click();
  await page.waitForTimeout(400);
  const got = await page.evaluate(() => ({
    box: Math.round(document.querySelector('.search').getBoundingClientRect().top),
    typing: document.activeElement === document.querySelector('#search-input'),
    vote: !document.querySelector('#decision-section').hidden
  }));
  if (got.box < 0 || got.box > 60 || !got.typing || !got.vote) problems.push('search link 390: ' + JSON.stringify(got));
  await page.close();
});

/* Back puts the reader where they were: on the row they pressed, with what
   they had typed still in the box and its answer still under it. */
const spot = (page) => page.evaluate(() => {
  const at = document.activeElement;
  return {
    y: Math.round(window.scrollY),
    on: (at && (at.getAttribute('data-id') || at.getAttribute('data-member'))) || '',
    typed: document.querySelector('#search-input').value,
    vote: !document.querySelector('#decision-section').hidden,
    member: !document.querySelector('#member-section').hidden,
    compare: !document.querySelector('#compare-section').hidden,
    country: document.querySelector('#panel-body').offsetParent ? document.querySelector('#panel-body h2, #panel-body h3').textContent.trim() : ''
  };
});

/* Until the page has stopped growing and moving, and for at least so long: a
   search answers at once from this Parliament's votes and the ones before it
   come in behind, and the way to a vote is scrolled, not jumped. A machine
   with several of these running takes its time over both. */
const steady = (page, least, still) => page.evaluate(([least, still]) => new Promise((resolve) => {
  const began = performance.now();
  let last = '';
  let since = began;
  const look = () => {
    const now = performance.now();
    const state = document.documentElement.scrollHeight + ' ' + Math.round(window.scrollY);
    if (state !== last) { last = state; since = now; }
    if ((now - began >= least && now - since >= still) || now - began > 9000) resolve(); else setTimeout(look, 40);
  };
  look();
}), [least, still]);

for (const width of [390, 1280]) check('back to the same place at ' + width, async function () {
  const page = await open(width, false);
  const say = (what, got) => problems.push(`back ${width}: ${what} ${JSON.stringify(got).slice(0, 220)}`);
  const settled = () => steady(page, 700, 300);
  await page.goto(base + '/index.html', { waitUntil: 'networkidle' });
  await page.fill('#search-input', 'ukraine');
  await steady(page, 1500, 700);

  const card = page.locator('.decision-card').nth(9);
  const id = await card.getAttribute('data-id');
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const before = await spot(page);
  await card.click();
  await settled();
  let title = await page.locator('#decision-title').boundingBox();
  if (!title || title.y < 0 || title.y > 760) say('a vote opened from a search is out of sight', title);
  const button = page.locator('#back-to-votes');
  if ((await button.textContent()) !== '← Search results') say('the button does not say what it goes back to:', await button.textContent());
  await button.click();
  await settled();
  let now = await spot(page);
  if (now.vote || now.typed !== 'ukraine' || now.on !== id || Math.abs(now.y - before.y) > 4) say('a search was not put back as it was', { before, now, id });

  // Vote, one of its members, and back twice.
  await page.locator('.decision-card[data-id="' + id + '"]').click();
  await settled();
  await page.locator('#roll-body [data-member]').nth(3).click().catch(() => {});
  await settled();
  now = await spot(page);
  if (!now.member) say('a member did not open from a vote', now);
  await page.goBack();
  await settled();
  now = await spot(page);
  if (!now.vote || now.member) say('Back from a member did not return to the vote', now);
  await page.goBack();
  await settled();
  now = await spot(page);
  if (now.vote || now.typed !== 'ukraine' || Math.abs(now.y - before.y) > 4) say('Back from that vote did not return to the search', { before, now });

  // One of the votes on a member's own page, and back to that row.
  await page.locator('.decision-card[data-id="' + id + '"]').click();
  await settled();
  await page.locator('#roll-body [data-member]').nth(3).click().catch(() => {});
  await settled();
  const cast = page.locator('#member-votes .member-vote').nth(24);
  await cast.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const row = await cast.getAttribute('data-id');
  const from = await spot(page);
  await cast.click();
  await settled();
  await page.goBack();
  await settled();
  now = await spot(page);
  if (!now.member || now.on !== row || Math.abs(now.y - from.y) > 4) say('a member’s page was not put back as it was', { from, now, row });
  await page.goBack();
  await settled();
  await page.goBack();
  await settled();

  // A country opened on a vote: its own button closes the country, the
  // vote's closes both.
  await page.locator('.decision-card[data-id="' + id + '"]').click();
  await settled();
  await pickCountry(page, 'FR');
  await page.locator('#panel-body .panel-close').click().catch(() => {});
  await settled();
  now = await spot(page);
  if (!now.vote || now.country) say('closing a country closed the vote, or not the country', now);
  await pickCountry(page, 'FR');
  await page.locator('#back-to-votes').click();
  await settled();
  now = await spot(page);
  if (now.vote || now.country || now.typed !== 'ukraine') say('the vote’s button did not close the vote and the country on it', now);

  // A country's members, one of them, and back to the list as it was.
  await page.locator('#search-input').fill('');
  await page.waitForTimeout(500);
  await pickCountry(page, 'FR');
  await page.locator('#panel-body .seat-toggle').click();
  await page.waitForTimeout(500);
  const someone = page.locator('#country-meps .mep-hit').nth(20);
  await someone.scrollIntoViewIfNeeded();
  const who = await someone.getAttribute('data-member');
  await someone.click();
  await settled();
  if ((await page.locator('#back-from-member').textContent()) !== '← France') say('a member opened from France does not go back to it:', await page.locator('#back-from-member').textContent());
  await page.locator('#back-from-member').click();
  await settled();
  now = await spot(page);
  if (now.on !== who || !(await page.locator('#country-meps').isVisible())) say('France’s list was not put back as it was', { now, who });
  await page.close();
});

/* A slow connection, and one that drops. */
check('back on a slow connection', async function () {
  const page = await open(390, false);
  const say = (what, got) => problems.push(`slow: ${what} ${JSON.stringify(got).slice(0, 200)}`);
  await page.goto(base + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  let wait = 1200;
  let broken = false;
  await page.route('**/data/decisions/ep-*.json*', async function (route) {
    if (broken) { await route.abort(); return; }
    await new Promise((resolve) => setTimeout(resolve, wait));
    await route.continue().catch(() => {});
  });
  const cards = page.locator('.decision-card');
  await cards.nth(0).click();
  await page.waitForTimeout(200);
  await page.goBack();
  await page.waitForTimeout(1800);
  let now = await spot(page);
  if (now.vote) say('a vote opened after the reader had gone back', now);

  // Two rows pressed one after the other: the second is what opens, and one
  // Back closes it.
  const second = ((await cards.nth(2).locator('.card-title').textContent()) || '').trim();
  await cards.nth(1).click();
  await page.waitForTimeout(150);
  await cards.nth(2).click();
  await page.waitForTimeout(2200);
  now = await spot(page);
  const shown = ((await page.locator('#decision-title').textContent()) || '').trim();
  if (!now.vote || shown !== second) say('of two rows pressed, the last did not open', { shown, second });
  await page.goBack();
  await page.waitForTimeout(700);
  now = await spot(page);
  if (now.vote) say('one Back did not close it', now);

  broken = true;
  const quiet = problems.length;
  await cards.nth(4).click();
  await page.waitForTimeout(900);
  // The browser's own complaint about the dropped request is not a fault.
  problems.splice(quiet, problems.length - quiet, ...problems.slice(quiet).filter((line) => !/ERR_FAILED/.test(line)));
  now = await spot(page);
  const told = await page.locator('#notice.is-up').textContent().catch(() => '');
  if (now.vote || !/could not be loaded/.test(told || '')) say('a dropped connection was not said', { now, told });
  await page.close();
});

/* More in favour than against, and rejected: without the reason that reads as
   a mistake. And on a vote whose label names who leads on the text, the name
   opens that member, whose list says what each vote was on. */
check('what a vote was on and what it took', async function () {
  const page = await open(390, false);
  const say = (what, got) => problems.push(`what a vote was on: ${what} — ${JSON.stringify(got).slice(0, 200)}`);
  await page.goto(base + '/#/198176', { waitUntil: 'load' });
  await page.locator('.roll-member').first().waitFor();
  const outcome = await page.locator('#outcome').innerText();
  if (!/Rejected — 291 in favour, 276 against/.test(outcome) || !/It needed 361 votes in favour/.test(outcome)) {
    say('198176 does not say why it failed', outcome);
  }
  const above = await page.evaluate(() => document.getElementById('outcome').getBoundingClientRect().top <
    document.getElementById('vote-links').getBoundingClientRect().top);
  if (!above) say('the links stand above the result', above);

  await page.goto('about:blank');
  await page.goto(base + '/#/201823', { waitUntil: 'load' });
  const lead = page.locator('#decision-subtitle [data-member]').first();
  await lead.waitFor();
  const name = await lead.textContent();
  const paper = await page.locator('#decision-subtitle a[href*="/doceo/document/"]').first().getAttribute('href').catch(() => '');
  if (!/\/(?:A|B|RC)-\d+-\d{4}-\d{4}_EN\.html$/.test(paper)) say('the document it was on is not a link to the text', paper);
  await lead.click();
  await page.locator('#member-votes .vote-pill').first().waitFor();
  const opened = await page.locator('#member-name').textContent();
  if (opened.toLowerCase() !== name.toLowerCase()) say('the lead MEP opened somebody else', { name, opened });
  if (!await page.locator('#member-votes .voted-on').count()) say('the member’s list does not say what was voted on', 0);

  await page.goto('about:blank');
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.locator('.decision-card').first().waitFor();
  await page.fill('#search-input', 'monacolins');
  await page.locator('.decision-card', { hasText: 'Monacolins' }).first().waitFor();
  const card = await page.locator('.decision-card', { hasText: 'Monacolins' }).first().innerText();
  if (!/361 votes needed/.test(card)) say('the card does not say what it took', card);
  await page.close();
});

/* From a motion to throw a law out to the vote on the law, and back. */
check('the other votes on a text', async function () {
  const page = await open(390, false);
  const say = (what, got) => problems.push(`the other votes on a text: ${what} — ${JSON.stringify(got).slice(0, 200)}`);
  await page.goto(base + '/#/182614', { waitUntil: 'load' });
  const row = page.locator('#vote-others [data-id$="-182518"]');
  await row.waitFor();
  const said = await row.innerText();
  if (!/Provisional agreement/.test(said) || !/Adopted/.test(said)) say('the law’s adoption is not named', said);
  if (await page.locator('#vote-others [data-id$="-182614"]').count()) say('the vote lists itself', 1);
  await row.click();
  await page.locator('#vote-others [data-id$="-182614"]').waitFor();
  const type = await page.locator('#decision-type').textContent();
  if (type !== 'Provisional agreement') say('it opened another vote', type);
  await page.goBack();
  await row.waitFor();
  await page.goto('about:blank');
  await page.goto(base + '/#/201823', { waitUntil: 'load' });
  await page.locator('.roll-member').first().waitFor();
  if (await page.locator('#vote-others').isVisible()) say('a text voted on once has a list', 1);
  await page.close();
});

/* What the Parliament says around a vote, and what its members were that day.
   The record is changed on its way to the page, so this reads the same
   whatever the data on file says: who tabled the text, a member who said
   afterwards they had meant to vote the other way, and one who sat with a
   group and a party that are not theirs any more. */
check('who tabled it, a corrected vote, and the group of the day', async function () {
  const page = await open(390, false);
  const say = (what, got) => problems.push(`the facts around a vote: ${what} — ${JSON.stringify(got).slice(0, 200)}`);
  const read = async (file) => JSON.parse(await readFile(path.join(ROOT, file), 'utf8'));
  const entry = (await read('data/decisions/index.json')).decisions.find((row) => String(row.sourceId) === '198176');
  const file = 'data/decisions/' + entry.id + '.json';
  const record = await read(file);
  const directory = await read('data/reference/meps.json');
  const known = record.ballots.filter((ballot) => ballot[1] === 1 && directory.members[ballot[0]]);
  const [one, two] = [known[0][0], known[1][0]];
  record.tabledBy = ['ECR', 'PfE'];
  record.corrections = [[one, 0]];
  Object.assign(directory.members[two], {
    groups: [['2019-07-02', 'ID'], ['2100-01-01', directory.members[two].group]],
    parties: [['2019-07-02', 'A Party of Then'], ['2100-01-01', directory.members[two].party || 'None']]
  });
  const own = await read('data/meps/' + one + '.json');
  own.votes = own.votes.map((row) => (String(row[0]) === '198176' ? [row[0], row[1], 0] : row));
  await page.route('**/' + file + '*', (route) => route.fulfill({ json: record }));
  await page.route('**/data/reference/meps.json*', (route) => route.fulfill({ json: directory }));
  await page.route('**/data/meps/' + one + '.json*', (route) => route.fulfill({ json: own }));

  await page.goto(base + '/#/198176', { waitUntil: 'load' });
  await page.locator('.roll-member').first().waitFor();
  const about = await page.locator('#decision-section').innerText();
  if (!/Tabled by ECR and PfE/.test(about)) say('nothing says who tabled it', about.slice(0, 400));
  if (!/1 member corrected their vote afterwards, which does not change the result/.test(about)) {
    say('the count does not say that a vote was corrected', about.slice(0, 900));
  }
  const row = await page.locator(`.roll-member[data-member="${one}"]`).innerText();
  if (!/Corrected afterwards: in favour/.test(row) || !/Against/i.test(row)) say('the row does not say both', row);
  const other = await page.locator(`.roll-member[data-member="${two}"]`).innerText();
  if (!/ · ID · A Party of Then/.test(other)) say('a member stands under a group of another day', other);
  const groups = await page.locator('#roll-group option').allTextContents();
  if (!groups.includes('ID')) say('the group of that day cannot be picked', groups);

  await page.locator(`.roll-member[data-member="${one}"]`).click();
  await page.locator('#member-votes .vote-pill').first().waitFor();
  await page.fill('#member-filter', entry.title.split(' ').slice(0, 4).join(' '));
  await page.waitForTimeout(300);
  const list = await page.locator('#member-votes').innerText();
  if (!/Corrected afterwards: in favour/.test(list)) say('the member’s own list does not say it', list.slice(0, 300));
  await page.close();
});

/* A member's own link, and their totals: each shows those votes in the list,
   and Back from one of them finds the list as it was. A country has a link too. */
check('a link to a member, and their votes by how they voted', async function () {
  const page = await open(390, false);
  const say = (what, got) => problems.push(`a member’s page: ${what} — ${JSON.stringify(got).slice(0, 200)}`);
  const pressed = () => page.locator('#member-show [aria-pressed="true"]').getAttribute('data-show');
  await page.goto(base + '/#/mep/256990', { waitUntil: 'load' });
  await page.locator('.member-vote').first().waitFor();
  const name = await page.locator('#member-name').textContent();
  if (!/STROLENBERG/.test(name)) say('the link opened somebody else', name);
  if (await page.locator('.intro').isVisible()) say('the link opened the start page as well', 0);
  const link = await page.locator('#member-link').getAttribute('data-copy');
  if (link !== base + '/m/256990/') say('the link to copy is', link);
  if (!/ sits for the Netherlands\./.test(await page.locator('#map-hint').textContent())) {
    say('the map says', await page.locator('#map-hint').textContent());
  }

  // The total, the button over the list and the list say the same number.
  const total = page.locator('#member-totals [data-show="against"]');
  const number = ((await total.locator('.tally-number').textContent()) || '').trim();
  await total.click();
  await page.waitForTimeout(700);
  const count = await page.locator('#member-count').textContent();
  if (await pressed() !== 'against' || count !== number + ' votes against') say('a total did not show its votes', { number, count });
  const others = await page.locator('#member-votes .vote-pill:not(.vote-against)').count();
  if (others) say('votes cast another way are in the list of votes against', others);
  const box = await page.locator('#member-show').boundingBox();
  if (!box || box.y < 0 || box.y > 700) say('the list a total leads to is out of sight', box);

  const row = page.locator('#member-votes .member-vote').nth(5);
  const id = await row.getAttribute('data-id');
  await row.click();
  await page.locator('#decision-section').waitFor();
  await page.waitForTimeout(600);
  await page.goBack();
  await page.waitForTimeout(900);
  const now = await spot(page);
  if (!now.member || now.on !== id || await pressed() !== 'against') say('Back did not put the list back as it was', { now, id, show: await pressed() });
  await page.locator('#member-show [data-show="all"]').click();
  await page.waitForTimeout(300);
  if (await page.locator('#member-votes .vote-pill:not(.vote-against)').count() === 0) say('“All” does not show all', 0);

  // The votes they cast differently from most of their group: the line under
  // the name leads to them, and each says what most of the group did.
  const record = JSON.parse(await readFile(path.join(ROOT, 'data/meps/256990.json'), 'utf8'));
  await page.locator('#member-summary [data-show="apart"]').click();
  await page.waitForTimeout(900);
  const apart = await page.evaluate(() => ({
    pressed: (document.querySelector('#member-show [aria-pressed="true"]') || {}).textContent,
    said: document.querySelector('#member-count').textContent,
    rows: document.querySelectorAll('#member-votes .member-vote').length,
    noted: [...document.querySelectorAll('#member-votes .member-vote')].filter((row) => /Most of their group (voted|abstained)/.test(row.textContent)).length
  }));
  if (!apart.pressed || !apart.pressed.endsWith(String(record.apart.length)) || !apart.rows || apart.rows !== apart.noted ||
      !/^\d+ votes cast differently from most of their group/.test(apart.said)) {
    say('the votes that differ from their group are not listed', apart);
  }

  // Where someone sat before is on their page, and an old vote knows it.
  await page.goto('about:blank');
  await page.goto(base + '/#/mep/131580', { waitUntil: 'load' });
  await page.locator('.member-vote').first().waitFor({ timeout: 9000 }).catch(() => {});
  const past = (await page.locator('#member-past').textContent().catch(() => '')) || '';
  if (!/Identity and Democracy \(ID\) until July 2024, then PfE/.test(past)) say('the group they were in before is missing', past);
  await page.goto('about:blank');
  await page.goto(base + '/#/113030', { waitUntil: 'load' });
  await page.locator('#group-rows, .group-row, #groups').first().waitFor({ timeout: 9000 }).catch(() => {});
  await page.waitForTimeout(900);
  const then = await page.locator('#decision-section').innerText();
  if (!/\bID\b|Identity and Democracy/.test(then) || /Patriots for Europe|\bPfE\b/.test(then)) {
    say('a vote of 2020 shows the groups of today', (then.match(/PfE|Patriots for Europe|\bID\b/) || [''])[0]);
  }
  await page.goto('about:blank');
  await page.goto(base + '/#/mep/256990', { waitUntil: 'load' });
  await page.locator('.member-vote').first().waitFor({ timeout: 9000 }).catch(() => {});

  // Who was missing is on record for some votes only, and the page says so.
  const absent = page.locator('#member-show [data-show="absent"]');
  if (await absent.count()) {
    await absent.click();
    const words = await page.locator('#member-count').textContent();
    if (!/for some votes only/.test(words)) say('the votes they missed read as how often they were away', words);
  }

  await page.locator('#back-from-member').click();
  await page.waitForTimeout(900);
  if (await page.locator('#member-section').isVisible()) say('Back from a linked member opened them again', 0);

  // Where the pages are built (build-vote-pages.mjs), the shared link and a
  // comparison's page without a second name lead to the same member.
  for (const address of ['/m/256990/', '/c/256990/']) {
    const built = await page.goto(base + address, { waitUntil: 'load' }).catch(() => null);
    if (!built || !built.ok()) continue;
    await page.locator('.member-vote').first().waitFor({ timeout: 9000 }).catch(() => {});
    if (!/STROLENBERG/.test(await page.locator('#member-name').textContent())) say(address + ' did not open the member', page.url());
  }

  await page.goto('about:blank');
  await page.goto(base + '/#/NL', { waitUntil: 'load' });
  await page.locator('#panel-body .panel-close').waitFor({ timeout: 9000 }).catch(() => {});
  const country = await page.locator('#panel-body').innerText();
  if (!/Netherlands/.test(country)) say('a link to a country did not open it', country.slice(0, 80));
  const own = await page.locator('#panel-body .permalink').getAttribute('data-copy').catch(() => null);
  if (own !== base + '/#/NL') say('the link to a country is', own);
  await page.close();
});

const only = (process.env.ONLY || '').split(',').filter(Boolean);
const [part, parts] = (process.env.PART || '1/1').split('/').map(Number);
const queue = checks.filter((entry) => !only.length || only.some((word) => entry.name.includes(word)))
  .filter((entry, index) => index % parts === part - 1);
await Promise.all([0, 1, 2].map(async function () {
  while (queue.length) {
    const entry = queue.shift();
    const began = Date.now();
    try {
      await entry.run();
    } catch (error) {
      problems.push(`${entry.name}: ${String(error && error.message || error).split('\n')[0].slice(0, 200)}`);
    }
    if (process.env.TIMES) console.log(`${((Date.now() - began) / 1000).toFixed(1)}s  ${entry.name}`);
  }
}));

await browser.close();
if (server) server.close();

if (problems.length) {
  console.log('browser.test.mjs: PROBLEMS');
  [...new Set(problems)].forEach((line) => console.log('  ' + line));
  process.exit(1);
}
console.log('browser.test.mjs: ok');
