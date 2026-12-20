/*
 * The link preview of a comparison: one 1200x630 picture per member.
 *
 * A shared comparison is c/<id>/?with=<other> (scripts/lib/compare-pages.mjs).
 * A link preview is fetched from the address alone, and a file server answers
 * an address the same whatever follows the "?", so the picture can only be
 * about the first member: their face, name, party, group and country on the
 * left, and on the right the other side of the comparison, left open.
 * 582,706 pairs of members sat at the same time, and a picture per pair is
 * out of reach for a site made of files.
 *
 * The left half (x < 600) is the member's alone and nothing else reaches into
 * it, so a server that does know the pair can put two left halves side by
 * side (server/pair-preview.mjs).
 *
 * JPEG, unlike the vote cards: a photograph is most of the picture, and as PNG
 * it would weigh three times as much for no visible gain.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

/* Everything a member's card and page say, from the records alone. */
export function compareFacts(ROOT) {
  const index = JSON.parse(readFileSync(path.join(ROOT, 'data/meps/index.json'), 'utf8'));
  const members = Array.isArray(index) ? index : (index.members || []);
  const states = JSON.parse(readFileSync(path.join(ROOT, 'data/reference/member-states.json'), 'utf8')).states;
  // The sitting member states, and the one that left: 74 members sat for the
  // United Kingdom before February 2020.
  const country = Object.assign({ GB: 'United Kingdom' }, Object.fromEntries(states.map((s) => [s.code, s.name])));

  // A member's first vote here, as a month: "since July 2024".
  const decisions = JSON.parse(readFileSync(path.join(ROOT, 'data/decisions/index.json'), 'utf8'));
  const dates = {};
  const remember = (list) => (list || []).forEach((d) => { if (d.sourceId) dates[d.sourceId] = d.date; });
  remember(decisions.decisions);
  for (const row of decisions.terms || []) {
    if (row.file && existsSync(path.join(ROOT, row.file))) {
      remember(JSON.parse(readFileSync(path.join(ROOT, row.file), 'utf8')).decisions);
    }
  }
  const month = (date) => {
    if (!date) return '';
    const [y, m] = date.split('-');
    return MONTHS[Number(m) - 1] + ' ' + y;
  };

  return members.map((m) => ({
    id: m.id,
    name: m.name,
    party: m.party || '',
    group: m.group || '',
    country: country[m.country] || m.country || '',
    votes: m.votes || 0,
    since: month(dates[m.first]),
    face: existsSync(path.join(ROOT, 'assets/faces', m.id + '.jpg')) ? 'assets/faces/' + m.id + '.jpg' : ''
  }));
}

const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="assets/fonts/fonts.css">
<script src="assets/js/groups.js"></script>
<style>
  * { margin: 0; box-sizing: border-box; }
  body { width: 1200px; height: 630px; background: #ffffff; color: #131a24; overflow: hidden;
         font-family: 'IBM Plex Sans', system-ui, sans-serif; position: relative; }
  .half { position: absolute; top: 0; width: 600px; height: 630px; overflow: hidden;
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          padding: 40px 56px 34px; text-align: center; }
  #one { left: 0; }
  #other { left: 600px; background: #f4f6fa; padding-bottom: 80px; }
  .edge { position: absolute; top: 0; left: 0; right: 0; height: 9px; }
  .face { width: 236px; height: 236px; border-radius: 50%; overflow: hidden; flex: none;
          border: 7px solid #d6dae3; background: #d6dae3; position: relative;
          display: flex; align-items: center; justify-content: center;
          font-size: 84px; font-weight: 700; }
  .face img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  h1 { font-family: 'Source Serif 4', Georgia, serif; font-weight: 700; letter-spacing: -.01em;
       line-height: 1.08; margin-top: 26px; max-width: 100%; }
  .party { margin-top: 12px; font-size: 24px; font-weight: 600; color: #4d5666; line-height: 1.25;
           max-width: 100%; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
           overflow: hidden; }
  .where { margin-top: 16px; display: flex; align-items: center; gap: 12px; font-size: 22px;
           color: #4d5666; flex-wrap: wrap; justify-content: center; }
  .tile { font-weight: 700; font-size: 20px; padding: 5px 12px; border-radius: 6px; letter-spacing: .01em; }
  .ghost { width: 200px; height: 200px; border-radius: 50%; flex: none; border: 6px dashed #b8c0ce;
           display: flex; align-items: center; justify-content: center;
           font-family: 'Source Serif 4', Georgia, serif; font-size: 104px; font-weight: 700; color: #b8c0ce; }
  .other-name { font-family: 'Source Serif 4', Georgia, serif; font-weight: 700; font-size: 44px;
                margin-top: 20px; line-height: 1.08; }
  .question { margin-top: 14px; font-size: 25px; font-weight: 600; color: #4d5666; line-height: 1.3; }
  /* Nothing of the other side reaches into the member's half (x < 600). */
  .vs { width: 76px; height: 76px; border-radius: 50%; background: #0b3a8f; color: #fff; flex: none;
        display: flex; align-items: center; justify-content: center; margin-bottom: 18px;
        font-weight: 700; font-size: 27px; letter-spacing: .03em; }
  .brand { position: absolute; left: 900px; bottom: 26px; transform: translateX(-50%);
           display: flex; align-items: center; gap: 10px; background: #ffffff;
           padding: 8px 18px; border-radius: 999px; border: 1px solid #e2e6ee; white-space: nowrap; }
  .dot { width: 22px; height: 22px; border-radius: 50%; background: #0b3a8f; border: 3px dashed #f6c700; }
  .brand b { font-size: 19px; letter-spacing: .03em; }
  .brand span { font-size: 18px; color: #656c7b; }
</style></head><body>
  <section class="half" id="one">
    <div class="edge" id="edge"></div>
    <div class="face" id="face"></div>
    <h1 id="name"></h1>
    <div class="party" id="party"></div>
    <div class="where"><span class="tile" id="tile"></span><span id="country"></span></div>
  </section>
  <section class="half" id="other">
    <div class="edge" style="background:#b8c0ce"></div>
    <div class="vs">VS</div>
    <div class="ghost">?</div>
    <div class="other-name">Another MEP</div>
    <div class="question">How often do they vote<br>the same way?</div>
  </section>
  <div class="brand"><span class="dot"></span><b>EU TRACKER</b><span>· votes compared</span></div>
<script>
  function colours(group) {
    const c = window.Groups ? window.Groups.colour(group) : null;
    return c && /^#/.test(c.fill) ? c : { fill: '#9aa2b1', ink: '#14181f' };
  }
  function initials(name) {
    const parts = String(name || '').split(/\\s+/).filter(Boolean);
    const sur = parts.find((p) => p.length > 1 && p === p.toUpperCase()) || parts[parts.length - 1] || '';
    return ((parts[0] || '')[0] || '') + (sur[0] || '');
  }
  window.paint = async function (m) {
    const c = colours(m.group);
    document.getElementById('edge').style.background = c.fill;
    const face = document.getElementById('face');
    face.style.borderColor = c.fill;
    face.style.background = c.fill;
    face.style.color = c.ink;
    face.textContent = initials(m.name);
    if (m.face) {
      const img = new Image();
      img.src = m.face;
      img.alt = '';
      try { await img.decode(); face.appendChild(img); } catch (e) { /* initials stay */ }
    }
    const name = document.getElementById('name');
    name.textContent = m.name;
    // The name takes the largest size at which it fits on two lines.
    for (const size of [52, 46, 41, 37, 33, 30]) {
      name.style.fontSize = size + 'px';
      if (name.scrollHeight <= size * 1.08 * 2 + 2 && name.scrollWidth <= 490) break;
    }
    document.getElementById('party').textContent = m.party;
    const tile = document.getElementById('tile');
    tile.textContent = m.group;
    tile.style.background = c.fill;
    tile.style.color = c.ink;
    document.getElementById('country').textContent = m.country;
  };
</script></body></html>`;

/* Draws assets/og/c/<id>.jpg for every member, in the browser already open. */
export async function drawCompareCards(browser, ROOT, options = {}) {
  const OUT = path.join(ROOT, 'assets/og/c');
  const SCRATCH = path.join(ROOT, '.compare-cards.html');
  let members = compareFacts(ROOT);
  if (options.limit) members = members.slice(0, options.limit);
  if (options.only && options.only.length) members = members.filter((m) => options.only.includes(String(m.id)));

  writeFileSync(SCRATCH, html, 'utf8');
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto('file://' + SCRATCH, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  const started = Date.now();
  let bytes = 0;
  for (let i = 0; i < members.length; i++) {
    await page.evaluate((m) => window.paint(m), members[i]);
    const shot = await page.screenshot({ path: path.join(OUT, members[i].id + '.jpg'), type: 'jpeg', quality: 82 });
    bytes += shot.length;
    if ((i + 1) % 200 === 0 || i === members.length - 1) {
      console.log('  members ' + (i + 1) + '/' + members.length + '  ' +
        Math.round((Date.now() - started) / 1000) + 's  ' + (bytes / 1024 / 1024).toFixed(1) + ' MB so far');
    }
  }
  await page.close();
  rmSync(SCRATCH, { force: true });
  await drawBadges(browser, ROOT);
  console.log('assets/og/c — ' + members.length + ' comparison cards, ' + (bytes / 1024 / 1024).toFixed(1) +
    ' MB, mean ' + Math.round(bytes / Math.max(1, members.length) / 1024) + ' KB');
  return members.length;
}

/* The pieces a server that knows the pair lays over two halves
   (server/pair-preview.mjs): the share of votes cast the same way, 0 to 100,
   in a disc for the middle, "VS" where the two never both voted, and the
   site's name for the top. On white, which is what lies under them there, so
   no transparency is needed. A few hundred bytes each. */
export const BADGE = { size: 180, left: 510, top: 135 };
export const BRAND = { width: 340, height: 48, left: 430, top: 16 };

async function drawBadges(browser, ROOT) {
  const OUT = path.join(ROOT, 'assets/og/c/badge');
  mkdirSync(OUT, { recursive: true });
  const SCRATCH = path.join(ROOT, '.compare-badges.html');
  writeFileSync(SCRATCH, `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="assets/fonts/fonts.css">
<style>
  * { margin: 0; box-sizing: border-box; }
  body { background: #ffffff; font-family: 'IBM Plex Sans', system-ui, sans-serif; }
  #badge { width: ${BADGE.size}px; height: ${BADGE.size}px; display: flex; align-items: center; justify-content: center; }
  .disc { width: 156px; height: 156px; border-radius: 50%; background: #0b3a8f; color: #fff;
          border: 6px solid #ffffff; box-shadow: 0 0 0 2px #dfe4ee;
          display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .disc b { font-size: 50px; line-height: 1; letter-spacing: -.02em; }
  .disc span { font-size: 16px; font-weight: 600; margin-top: 6px; line-height: 1.15; text-align: center; }
  .disc.vs b { font-size: 46px; }
  #brand { width: ${BRAND.width}px; height: ${BRAND.height}px; display: flex; align-items: center; justify-content: center; }
  .pill { display: flex; align-items: center; gap: 10px; padding: 8px 18px; border-radius: 999px;
          border: 1px solid #e2e6ee; white-space: nowrap; }
  .dot { width: 22px; height: 22px; border-radius: 50%; background: #0b3a8f; border: 3px dashed #f6c700; }
  .pill b { font-size: 19px; letter-spacing: .03em; color: #131a24; }
  .pill i { font-style: normal; font-size: 18px; color: #656c7b; }
</style></head><body>
  <div id="badge"><div class="disc" id="disc"></div></div>
  <div id="brand"><div class="pill"><span class="dot"></span><b>EU TRACKER</b><i>· votes compared</i></div></div>
</body></html>`, 'utf8');
  const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
  await page.goto('file://' + SCRATCH, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const badge = page.locator('#badge');
  for (let n = 0; n <= 100; n++) {
    await page.evaluate((n) => {
      const disc = document.getElementById('disc');
      disc.className = 'disc';
      disc.innerHTML = '<b>' + n + '%</b><span>the same<br>vote</span>';
    }, n);
    await badge.screenshot({ path: path.join(OUT, n + '.jpg'), type: 'jpeg', quality: 90 });
  }
  await page.evaluate(() => {
    const disc = document.getElementById('disc');
    disc.className = 'disc vs';
    disc.innerHTML = '<b>VS</b>';
  });
  await badge.screenshot({ path: path.join(OUT, 'vs.jpg'), type: 'jpeg', quality: 90 });
  await page.locator('#brand').screenshot({ path: path.join(OUT, 'brand.jpg'), type: 'jpeg', quality: 90 });
  await page.close();
  rmSync(SCRATCH, { force: true });
}
