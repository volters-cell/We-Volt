# The data model

One decision is one JSON file in `data/decisions/`, listed in `data/decisions/index.json`.
Nothing else in the project holds editorial content. If you can write JSON, you can
publish a record; `npm run validate` will tell you what is missing.

## The decision file

```jsonc
{
  "id": "council-2026-hgv-co2-standards",   // matches the filename
  "status": "sample",                       // "sample" or "verified" — see below
  "dataNote": "…",                          // required while status is "sample"
  "body": "council",                        // "parliament" | "council" | "commission"
  "bodyLabel": "Council of the European Union",
  "title": "CO₂ standards for new heavy goods vehicles",
  "subtitle": "Final adoption by qualified majority",
  "date": "2026-05-27",                     // YYYY-MM-DD, the day of the decision
  "voteRule": "qualified-majority",         // qualified-majority | simple-majority | absolute-majority | two-thirds | unanimity | not-a-vote
  "voteRuleLabel": "Qualified majority (55% of states, 65% of population)",
  "procedure": { "reference": "2025/0211(COD)", "url": null },
  "document": "A10-0104/2025",              // the text voted on — see below
  "summary": "Two or three sentences in plain language.",
  "whatItMeans": ["A paragraph of the text, word for word."],
  "whatItMeansFrom": { "reference": "A10-0104/2025", "url": "https://…", "paragraphs": [83] },
  "outcome": { "result": "adopted", "headline": "One sentence a reader can quote." },
  "impactUnit": "EUR per person per year",  // the unit every impact figure uses
  "impactLabel": "Estimated transition cost",
  "sources": [{ "label": "Council voting results", "url": "https://…" }],
  "countries": { "AT": { … }, "BE": { … } }  // all 27, always
}
```

### Its names

`title` is what the site calls the vote, in plain English. It is made from what the
Parliament itself calls it, by `scripts/lib/naming.mjs`, and two more fields stand
beside it only where they say something it does not:

- `officialTitle` — the formal name in full: "Amending Regulation (EU) 2023/956 as
  regards the extension of its scope to downstream goods and anti-circumvention
  measures", where the title is "Carbon Border Adjustment Mechanism: extension of its
  scope to downstream goods".
- `shortTitle` — the Parliament's own short name for the vote, where the title was made
  from it and differs. With it on file, a run that cannot reach the Parliament makes the
  same title again.

The Parliament writes these names in French on the day of the vote and in English within
the week. `scripts/fetch-plenary.mjs` and `scripts/retitle.mjs` ask for them again until
they are in English; nothing is translated here.

### Whether it passed

Most votes of the Parliament are won by whoever has more of the votes cast. Some take
more than half of all the members there are, whether they vote or not: an objection to a
delegated act, rejecting or changing what the Council has agreed at second reading,
changing the draft budget or the Parliament's own rules. On 8 October 2026 an objection
had 291 in favour and 276 against, and failed, because it took 361.

- `voteRule` says which it was, and `votesNeeded` the number, where there is one.
- `outcome.result` is what the Parliament states (`decision_outcome` at the portal), for
  every vote since 15 January 2024. For the older ones it states nothing; there the result
  is worked out from the totals by that rule, and `outcome.headline` ends in "Result
  derived from the totals."

`scripts/lib/majority.mjs` holds the rules, the importer applies them, `npm run validate`
refuses a record that does not follow them, and `node scripts/settle-results.mjs` puts
every record on file right when they change.

### Who tabled it, and who corrected their vote

The Parliament says two things more, the first for many votes since January 2024, the
second since 2019, and each is on the record only where it does:

- `tabledBy` — who put the text or the amendment forward: `["ECR"]`, `["S&D",
  "Greens/EFA"]`, `["ENVI"]` for a committee, `"committee"` for the one responsible,
  `"rapporteur"`, `"Members"` for members in their own name. A name
  `scripts/lib/published.mjs` does not know leaves the list out and is printed in the
  log, because a list with somebody missing would be wrong.
- `corrections` — `[[72779, 2]]`: a member who told the Parliament afterwards that they
  had meant to abstain. Members can do so until noon on the Friday of the second week
  after the part-session. The Parliament publishes it "for information only", with "no
  effect on the result of the vote", so `ballots` stay as they were cast and the site
  shows both.

### The text, and what it asks for

`document` is the text that was put to the vote: the first filing number in the
roll-call's own label. Never the one the agenda item lists, because that lists every
group's motion on the subject. `scripts/lib/voted-text.mjs` holds the rule.

`whatItMeans` is up to three paragraphs of that text and no other, quoted whole without
their number, and `whatItMeansFrom` says where they stand in it. `scripts/fetch-summaries.mjs`
reads them, by the rule in `scripts/lib/operative.mjs`: what asks for something before what
takes a position, the shortest first, and nothing from the opinions of other committees
that a report carries in its back. `npm run validate` refuses a quote from another text.

`status` is the honesty switch. `sample` puts a banner across the page and a chip on
every figure; `verified` removes them. There is no third state: a record is either
sourced or it is labelled.

## A country entry

```jsonc
"PL": {
  "position": "against",              // for | against | abstain | absent | not-applicable
  "representative": "Minister of Infrastructure",   // Council files: who cast the vote

  "mepGroups": [                      // Parliament files: the delegation by group
    { "group": "EPP", "seats": 22, "for": 7, "against": 9, "abstain": 5, "absent": 1 }
  ],

  "meps": [                           // Parliament files: the roll-call itself
    { "name": "…", "party": "…", "group": "EPP", "vote": "for", "id": 12345 }
  ],

  "impact": {
    "value": -19.6,                   // negative = cost to this member state
    "note": "What the number measures, in one sentence.",   // required with a value
    "source": { "label": "…", "url": "https://…" },
    "sample": true                    // drop this once the figure is sourced
  },

  "note": "Anything a reader needs that the fields above cannot hold."
}
```

### How the app reads it

- **Position on the map.** Council and Commission files use `position` directly. For
  Parliament files the delegation's position is derived from its own votes: the
  largest of for/against/abstain wins, and when the top two are within 15 points of
  each other the country is drawn hatched and labelled *delegation split*. A 43–38
  delegation is a different story from a unanimous one, and the map should say so.
- **MEP numbers.** If `meps` is present it is counted directly; otherwise `mepGroups`
  is summed. Both must add up to the member state's seat count — the validator checks
  it against `data/reference/member-states.json`.
- **Council arithmetic.** The qualified majority is computed live from the positions
  and the population table: 55% of member states (15 of 27) and 65% of the population.
  Abstentions count against, because in the Council they do. A blocking minority needs
  at least four member states holding more than 35% of the population; the outcome box
  says whether one formed and by how much it missed.
- **Impact.** The whole cost layer is optional and data-driven: if no country in a
  decision carries an `impact.value`, the map tab, the panel card and the table column
  are all absent, and they reappear as soon as one does. Values are bucketed into three
  steps either side of zero, scaled to the decision's own range, so a file measured in
  cents per head reads as clearly as one in tens of euros. Missing values are drawn as
  *no measurable effect*, never as zero cost. None of the bundled sample records carry
  cost figures — an unsourced number is worse than a blank.

## Following one member

`data/meps/` is the same ballots seen from the other end. `index.json` lists every
member for search; `<member-id>.json` holds one member's whole record:

```jsonc
{
  "id": 197490,
  "name": "…", "country": "MT", "group": "EPP", "party": null,
  "since": "2024-07-17", "until": "2026-12-17",   // days of the first and the last vote
  "totals": { "for": 398, "against": 75, "abstain": 5, "absent": 136 },
  "votes": [[195775, 3], [195774, 0]],     // [vote id, position], newest first
  "apart": [[195701, 1]]                   // cast differently from most of their group: [vote id, what most of it did]
}
```

`groups`, `parties` and `former` stand here as in the directory below, where a member has
them. `votes` in `index.json` is a number: the votes they cast. `absent` counts only the
votes for which the Parliament names who was missing, which it does not for most, so it is
no measure of attendance and the page says so.

An entry with a third number, `[198194, 1, 2]`, is a vote the member corrected: cast
against, meant as an abstention.

`apart` is counted, not published by anybody. *Most* is more than half of the members of
the group who voted, an abstention being a vote of its own, and the group is the one they
sat with that day (`scripts/lib/group-lines.mjs`). Where a group split with no such
majority there is nothing to differ from, and nothing is counted for the non-attached, who
are no group, or for a vote the member corrected afterwards.

Built by `node scripts/build-members.mjs` after any import, never by hand. A reader
following one MEP would otherwise have to download every vote file to answer a question
about one person; this way it is a few kilobytes.

## Reference data

`data/reference/meps.json` is the directory every ballot points into: one entry per
member who has sat since July 2019, by the Parliament's number for them. It gives the
group and the party they have now, or had last. The members who changed carry where
they were before, each place with the day it began:

```jsonc
"28266": {
  "name": "Sophia IN 'T VELD", "country": "NL", "group": "Renew", "party": "Volt", "former": true,
  "parties": [["2019-07-15", "Democraten 66"], ["2023-06-16", "Independent"], ["2024-05-15", "Volt"]]
}
```

`groups` has the same shape. A vote is shown with the group and the party each member
had on its day (`placeOn` in `assets/js/data.js`), so a vote of 2020 lists the Identity
and Democracy group, which ended in July 2024, and nobody in the groups founded that
month. `scripts/fetch-profiles.mjs` reads both from each member's own record at the
Parliament.

`data/reference/member-states.json` holds the seat counts (720 across 27 states, from
the European Council decision on the Parliament's composition), populations used for
the Council arithmetic, capitals and accession years. Council population figures are
fixed annually — refresh this file each year and note the source in its `metadata`.

Each member state also carries its memberships, which the country panel shows as
chips and which the map can isolate:

```jsonc
"memberships": {
  "euro":     { "member": true,  "since": 2026 },
  "schengen": { "member": true,  "since": 2025, "note": "Air and sea borders opened in 2024, land borders in 2025." },
  "nato":     { "member": false, "note": "Neutrality written into constitutional law since 1955." }
}
```

`since` is the year the thing actually took effect — for Schengen, the year internal
border controls came down, not the year the agreement was signed. A country outside a
bloc carries a `note` saying why, because "outside Schengen" means something very
different for Ireland than it does for Cyprus. Update this file when a member state
joins; `metadata.membershipsAsOf` records what year it was last checked.

`data/eu-countries.geo.json` is built from public-domain boundaries by
`scripts/build_map_data.py`. It holds two kinds of feature, told apart by
`properties.member`:

- **`member: true`** — the 27 member states. Interactive, labelled, coloured by the
  layer.
- **`member: false`** — the neighbours: the UK, Norway, Iceland, Switzerland, Ukraine,
  Belarus, the Western Balkans, Türkiye, Moldova and Kaliningrad. Drawn in grey behind
  everything, unlabelled, and invisible to the pointer, the keyboard and the screen
  reader. The view is fitted to the member states alone, so neighbours run off the
  edge and the viewBox crops them — a country cut off at the frame looks right where a
  country missing entirely looks broken.

The file is around 80 KB, small enough to ship without a tile server and detailed
enough to recognise your own coastline.

```bash
python3 scripts/build_map_data.py path/to/europe.geojson data/eu-countries.geo.json
```

The outermost regions — the Azores, Madeira, the Canaries, the French overseas
departments — fall outside the window and are not drawn. They are part of their member
states and of the Union; giving them an inset is on the roadmap.

## Adding a decision

1. Import a Parliament roll-call, or start from an empty file for a Council or
   Commission act:
   ```bash
   node scripts/fetch-plenary.mjs --date <YYYY-MM-DD>
   ```
   See [AUTOMATION.md](AUTOMATION.md) for the sources and the schedule.
2. Write `summary`, `whatItMeans` and `outcome.headline` — plain language, no jargon
   that a reader would have to look up.
3. Add impact figures with their sources, or leave them out. An unsourced number is
   worse than a blank.
4. Run `node scripts/build-index.mjs` to put it in the feed.
5. Run `npm test`. Green means it is publishable.
