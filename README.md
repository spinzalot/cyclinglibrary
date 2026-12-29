# Cycling Library

Every Peloton cycling class, to browse and filter, to build challenges from, and to track your rides against (FEATURES 21b,
21c, 21f in rpz-worker). Page:
**https://spinzalot.github.io/cyclinglibrary/**

The page is static, with no build step: GitHub Pages serves the files as they are. The class data comes from the
`library` module of rpz-worker (`GET /library/api/catalog`) after sign-in; filtering, counting and charts run in the
browser, so browsing sends nothing to the Worker; only challenges and My rides do. Docs: rpz-worker `docs/library/LIBRARY.md`.

**No class data, database copies or secrets in this repo.** `.gitignore` keeps `.local/`, `catalog*.json` and
`library-classes*.json` out.

## Files

| File | What |
|:-|:-|
| `index.html` | The page's markup |
| `styles.css` | Styles: the look of sourdoughrides.com (its colors, system fonts, white bar, teal banner, equal tiles; light only), written from what its public pages show; phone layout at 820px and under |
| `app.js` | The page: unpacks the catalog into one array per field, filters and counts in one pass, charts, the class list (only rows on screen are drawn), filters kept in the URL's `#`, the ☰ menu (Classes, Challenges, My rides, Help, Sign out), Help. Bump `PAGE_VERSION` and every `?v=` (index.html, the imports in app.js, designer.js, rides.js, review.js, power.js, power-graph.js, timer.html and timer.js) together on each release; the tests check |
| `review.js` | Zone review, for reviewers only (21e): the PZify rule's draft zones over Peloton's targets, to accept, edit and approve (rpz-worker docs/library/LIBRARY.md section 13) |
| `checks.js` | Zone review's checks (21k): TSS, the instructor's cues, the time limits. The same definitions as rpz-worker's `tools/pzify/follow-cues`, compared by its `page.mjs`: change both together |
| `similar.js` | Zone review's "more like this" (21n): the ride's segments like the one just changed, for `review.js` to offer the same zone |
| `timer.html`, `timer.js` | A class's zone graph and timer (21l; rpz-worker docs/library/TIMER.md): `timer.html?class=<id>`, `#at=<seconds>` starts that far in. A page of its own, so it opens without the catalog; Power Zone and Christian Vande Velde classes show Peloton's own zones (gaps are spin-ups), and only those we have no zones for go on to sourdoughrides.com |
| `zone-graph.js` | The graph as SVG, in the look of sourdoughrides.com's (our own code): the full one, the phone's, and the lists' small one |
| `timer-bookmark.js` | The Library Timer bookmark. **Built: don't edit.** Change `tools/timer-sync.js`, then `sh tools/build-timer-sync.sh`; it also writes `tools/timer-sync-shortcut.txt` for the Apple Shortcut, whose link is `SHORTCUT` in timer.js |
| `designer.js` | Which page shows (Classes, Challenges, My rides); the challenge list and a challenge's progress for every tester; for designers, rules made from the page's filters, classes added or taken out by hand, the live count, save, the unsaved draft (localStorage `cyclingLibraryDraft`) |
| `challenge-rules.js` | What a challenge is and which classes are in it. **A copy of rpz-worker's `scripts/lib/challenge-rules.mjs`: change both together** |
| `progress.js` | A challenge's progress: the score card (👥 not built yet, 📈 what's done, ↻ My rides), the length × type grid ("5/9" tiles, short type names from `SHORT`) and the list for the tile, row, column or corner picked, with the circle that marks a class done by hand |
| `rides.js` | My rides: takes a Library Sync out of the address (`#ls=…`), asks whose Peloton account it is, saves it in parts, reads a workouts file, deletes |
| `power.js` | My power (21g; rpz-worker docs/library/LIBRARY.md section 14): which of my last 5 rides are saved, the ⚡ Graph button, and its popup with the switches, FTP, max heart rate, Copy and Share |
| `power-graph.js` | That graph as SVG: my power over `zone-graph.js`'s graph, heart rate and cadence below; full size and a phone's. The beta's formulas (redditpz `rideStats`, `zonePos`) |
| `tour.js` | iPhone and iPad: the three-page Library Sync set-up tour, and opening Peloton in Safari instead of the Peloton app |
| `csv.js` | A Peloton workouts file matched to the catalog, in the browser (the rules of rpz-worker's `src/rpz/match.ts`) |
| `bookmark.js` | The Library Sync bookmark. **Built: don't edit.** Change `tools/library-sync.js`, then `sh tools/build-library-sync.sh` (fails at 5,000 characters, where Chrome on Android cuts). It also writes `tools/library-sync-shortcut.txt`, the same code for the Apple Shortcut: after a change, paste it into the Shortcut, re-share it and put the new link in `SHORTCUT` (rides.js) |
| `auth.js` | Sign-in (Google or Discord, through rpz-worker; the shared `rpzToken`, so one sign-in covers RPZ Challenges, the Planner and this page) and the browser's copies: the catalog (Cache Storage, under its ETag, revalidated with `If-None-Match`) and each opened challenge (its classes, and apart from them my rides and marks, under the Worker's stamps; `challengeProgress()`) |
| `help.html` | Help topics (ids `h-…`), shown in the in-page Help screen by the ? buttons; also opens on its own |
| `favicon.svg`, `apple-touch-icon.png` | Tab and home-screen icon |
| `tests/` | `make-catalog.mjs` (a made-up catalog in the Worker's shape), `ui.mjs` (Playwright, fake API, desktop and iPhone) |

## Sign-in and access

The same sign-in as RPZ Challenges: Google or Discord proves who you are to `/rpz/api` `signin`, which returns an RPZ
session. Discord sends you back to `https://spinzalot.github.io/cyclinglibrary/`, which must be in the Worker's
`DISCORD_EXTRA_REDIRECT_URIS` and under OAuth2 › Redirects in the Discord app. The Worker lets in only riders in
`library_testers` (403 shows the rider's name and id to send to Jim). Building
challenges is for designers (`library_testers.designer`): the catalog answer says so in `X-Library-Designer`, and the Worker checks
every call.

## The catalog

`{v:1, count, fields, instructors[], types[], langs[], added[], rows[[...]]}`, newest first; `fields` names each
row's columns (`id, title, instructor, aired, durS, types, rpzType, lang, difficulty, pedStart, hasTargets, addedOn,
purged, hasZones, tss`); instructor, lang and addedOn are indexes into their lists, types an array of indexes. Built by rpz-worker's
`scripts/lib/library-rows.mjs` `buildCatalog()`. About 2 MB (650 KB gzipped) for 21k classes.

## Challenges

`GET /library/api/challenges` (list), `GET …/:id`, `POST …` and `PUT …/:id`. A save sends the definition, the ids of the
classes it gives and the catalog's ETag; the Worker refuses it when the class data or the challenge has changed since.
The weekly refresh works the rules out again. Format, routes and limits: rpz-worker `docs/library/LIBRARY.md` section 9.

## Rides

`GET`, `POST` and `DELETE /library/api/rides`, `PUT` and `POST /library/api/power`, `GET /library/api/power/:workoutId`, `PUT` and `DELETE /library/api/marks/:classId`, and `GET /library/api/challenges/:id/progress`: rpz-worker
`docs/library/LIBRARY.md` sections 10 and 14. A change to what's kept or who can see it updates help.html's "Your data".

## Tests

```
node tests/ui.mjs          # Playwright: made-up 20,000-class catalog, fake Worker; desktop, iPhone 13 and iPhone SE
node tests/timer.mjs       # the timer page, its #at= and the Library Timer bookmark (fake Worker, fake Peloton, a clock the test moves)
node tests/checks.mjs      # Zone review's checks and similar segments, no browser
node tests/ui.mjs desktop  # one part only (desktop | phone | review | zones | power), so they can run side by side
```

No download or class data needed. It uses the pre-installed Playwright (`npm i --no-save playwright` and
`npx playwright install chromium` elsewhere). Screenshots go to `tests/screenshots/` (git-ignored).

To try the page locally, serve the folder (`python3 -m http.server`); sign-in only works on
https://spinzalot.github.io (Google, Discord and the Worker accept only that address).

## GitHub Pages

Settings → Pages → Build and deployment → Source: **Deploy from a branch**, Branch: **main**, folder **/ (root)** →
Save. `.nojekyll` makes Pages serve the files as they are. Pages needs the repo to be **public** on a free GitHub plan.
