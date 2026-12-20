# Link previews for two MEPs compared

A small program that lets a shared comparison preview as **both** members:
their two photos, names, parties and countries, and how often they voted the
same way.

![Anna STROLENBERG and Damian BOESELAGER, 99% the same vote](../docs/pair-preview.jpg)

## Why the site cannot do this on its own

A comparison is shared as `https://we-volt.eu/c/<first>/?with=<second>`.
WhatsApp, X, Bluesky, LinkedIn and the rest build a preview by fetching that
address and reading the page's `og:title` and `og:image`. A file server
answers it with `c/<first>/index.html` whatever follows the `?`, so without
this program the preview shows the first member only, beside an empty place
for "another MEP". 582,706 pairs of members sat in the Parliament together:
far too many to draw in advance.

## What it answers

| Address | Answer |
|---|---|
| `/c/<a>/?with=<b>` | the page, with both names and the share in its preview text |
| `/c/<a>/<b>.jpg` | the 1200×630 picture: each member's half of their own card, side by side, with the share in a disc between them |
| anything else under `/c/` | the page already built on disk, unchanged, or the site's 404 page |

It reads only files of the built site under `SITE_DIR`:
`data/meps/<id>.json`, `data/reference/member-states.json`, `index.html`,
`assets/js/compare.js` (the same arithmetic as the page) and `assets/og/c/`
(drawn at publish time by `scripts/build-og-cards.mjs`). Member ids must be
digits, so a request cannot reach a file outside those folders. GET and HEAD
only. It writes nothing.

## Running it

Node 18 or later, and one dependency in plain JavaScript (jpeg-js, BSD-3-Clause):

```sh
cd server
npm ci --omit=dev
SITE_DIR=/usr/share/nginx/html PORT=8090 HOST=127.0.0.1 node pair-preview.mjs
```

`SITE_DIR` is the folder the web server serves, after the publish build (the
same one with `v/`, `c/` and `assets/og/` in it). It picks up a new publish
by itself: every file is re-read when it changes.

A new picture takes about 0.1 to 0.4 seconds of one CPU; the last 300 are
kept and come back in a few milliseconds. Memory stays around 150 MB.

## The web server

Send `/c/` to it, and fall back to the files if it is not running, so the
site never breaks because of it. For nginx:

```nginx
location /c/ {
    proxy_pass http://127.0.0.1:8090;
    proxy_intercept_errors on;
    error_page 502 503 504 = @c_files;
    # Optional: a cap per visitor on new pictures.
    # limit_req zone=pair burst=20 nodelay;   # with: limit_req_zone $binary_remote_addr zone=pair:1m rate=5r/s;
}
location @c_files {
    try_files $uri $uri/ =404;
}
```

## Checking it

With the previews built (`node scripts/build-og-cards.mjs && node
scripts/build-vote-pages.mjs` at the repository root):

```sh
cd server && npm ci && npm test
```

Then, live: `curl -s 'https://we-volt.eu/c/256990/?with=197439' | grep og:title`
should name both members, where it named one before.
