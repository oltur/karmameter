# Handoff — karmameter.net

Written for a future assistant session with no prior context. It covers the
work done after `42d51be` (the deploy pipeline) through `1a0c045`, and leans
deliberately toward **what you cannot learn from the code or git log**: the
traps, the external configuration, and the things that were got wrong first.

`NOTES.md` covers the earlier prod-sync work (reconstructing `src/`, the
MongoDB driver upgrade, the restify patch). Read that for anything about how
the repo came to match production. This file does not repeat it.

---

## 1. What this is

A small React 16 + restify + MongoDB Atlas map app. Signed-in users see places
around them, colour-coded by rating, and vote them up or down. Invite-only,
roughly two real users.

| | |
|---|---|
| Live site | https://karmameter.net |
| Branch | `prod-sync-2026-11-12` — **this is what is deployed**, not `master` |
| Deploy | `./scripts/deploy-production.sh` |
| E2E tests | `npm run test:e2e` (34 tests, see §6) |

`master` is stale and was never merged. Work continues on the branch.

---

## 2. Things that will bite you

Ordered by how much time each one cost. Most were discovered the hard way.

### material-ui 0.x `Menu` steals focus

`Menu.componentWillReceiveProps` resets `focusIndex` to `0` on **every** prop
change, then `MenuItem.componentDidUpdate` → `applyFocusState()` →
`buttonEl.focus()`. Every keystroke in the address field re-rendered HomePage,
re-rendered the Menu, and focus jumped to the first row — exactly one character
per click, forever.

Fixed with `disableAutoFocus` on the Menu. `autoWidth={false}` is load-bearing
too: Menu otherwise measures its children and writes an inline px width that
fights the CSS. **Both props are required, neither is cosmetic.**

### material-ui 0.x `Dialog` is never really closed

`Dialog.js:493` hands its `RenderToLayer` a **hardcoded `open: true`**,
regardless of the Dialog's own `open` prop. A mounted-but-closed Dialog keeps a
`<div>` on `document.body` and re-renders its whole subtree through
`unstable_renderSubtreeIntoContainer` on every parent render. Mount Dialogs
**only while open** (`{open ? <Dialog/> : null}`).

I initially blamed this for the focus bug and shipped that fix without testing.
It was not the cause. The Menu was. Don't repeat that.

### Google Maps APIs — four separate wrong assumptions

Each of these was assumed from a similar-looking API and was wrong. **Check the
reference before writing Maps code.**

1. `Marker3DElement` has **no `glyph` property** — that is
   `AdvancedMarkerElement`'s API. Custom visuals go in the **default slot**: an
   `<img>` wrapped in a `<template>` child.
2. `PopoverElement`'s body is the **unnamed** default slot. Writing
   `slot="default"` — which the docs' phrase "default slot" invites — matches
   no slot and renders an empty bubble. It also has **no `shadowRoot` and
   measures 0×0** (the renderer draws it), so `assignedSlot` and
   `getBoundingClientRect` both look broken even when it works. Only looking at
   it tells you the truth.
3. `mode` validates against `MapMode` **constant names** — `'HYBRID'`, not
   `'hybrid'`. Lowercase throws `InvalidValueError` and silently leaves the
   element on its default, `ROADMAP`, so "Photorealistic 3D" renders a tilted
   street map.
4. **Tilt is clamped, not blocked.** Maps stores the *requested* tilt and
   clamps what it renders by zoom: full 45 from z14, 41.25 at z13, 37.5 at z12,
   floor of 30 below ~z10, and it returns to 45 on zoom-in with no re-set. A
   single `setTilt(45)` is all that is needed — an earlier zoom-threshold state
   machine was deleted as pointless (−39 lines).

### `MAP_ID` is load-bearing

`AdvancedMarkerElement` only renders on a map built with a Map ID. Blanking
`MAP_ID` in `Map.jsx` makes **every marker silently vanish** with no error. It
also enables the vector renderer that 3D buildings need. There is a console
warning on the empty path, but no exception.

### The `users` collection has two row shapes

Rows this app creates use the address as `_id`. Rows left over from the
original app (production has one from 2020) have an **ObjectID `_id`** and
carry the address only in `email`. Keying lookups on `_id` made those rows
invisible — unfindable, unreadable, undeletable, answering "No such account."

**All user lookups key on `email`.** Keep it that way.

### `docs/` is a build target, not source

webpack hardcodes `docs/` as its output dir (`settings.js`, `PUBLIC_PATH`), and
the committed contents are a separate legacy GitHub-Pages build. **Every build
dirties it.** Always follow a build with:

```sh
git checkout -- docs/ && git clean -fd docs/
```

`scripts/deploy-production.sh` and `e2e/run.sh` both do this already.

---

## 3. Access control (added late, read this before touching the API)

Before this work the allow-list was a **const in the frontend bundle**. It
decided what the UI drew and nothing else — every API route was reachable by
anyone, including `DELETE /places`, which empties the collection.

Now:

- `users` collection: `{_id, email, isAdmin, addedBy, addedAt}`, seeded with
  `olturua@gmail.com` and `banderhelen@gmail.com` as admins via `$setOnInsert`
  (an admin's later edit survives restarts; the two are re-created if deleted,
  so **permanent lock-out is impossible**).
- Bearer token verified against Google's userinfo endpoint, then looked up in
  `users`. Verified tokens cached 5 minutes.
- `requireUser` guards `/places` (all verbs), `/nearbySearch`, `/elevation`.
  `requireAdmin` guards both `DELETE` routes and all of `/users`.
- Three lock-out guards: no self-demote, no self-remove, last admin protected.
- `USERINFO_URL` env var overrides the identity endpoint. It exists so the
  rules can be tested without Google, and **defaults to Google**.

**`/places/photo` is deliberately unguarded** — an `<img>` tag cannot send an
`Authorization` header. It needs a valid photo reference obtained from an
authed route, and results are disk-cached.

The session token lives in `localStorage` and is re-validated against `/me` on
every load. That is a deliberate trade (tokens expire in ~1h; the alternative
is re-authenticating on every refresh, which was reported as broken). It is
also why the marker preview HTML is now fully escaped — it is built as raw HTML
and interpolates place names that come from Google or are typed by users.

---

## 4. Cost control (the app spends real money)

Three fixes, all still worth understanding before changing `/nearbySearch`:

1. **`docs.length < LIMIT - 5`** (fewer than 15 stored places) triggers the
   Google fallback — a condition a genuinely sparse area can *never* satisfy.
   Rural locations re-bought a Nearby Search **plus up to 20 Place Details
   calls on every page load, slider move and category change**, forever. The
   `nearby_cache` collection now records that an area was searched (7-day TTL,
   ~110m grid, a cached wider radius satisfies a narrower request). **It caches
   the empty result too** — that is the whole point.
2. `getPlaceDetailsAndCreatePlaceIfNotExists` fetched Place Details and *then*
   checked whether the place already existed, discarding what it paid for. It
   checks the local collection first now.
3. Place photos are cached on disk (`api/.photo-cache/`, 30-day TTL, sha1 of
   reference+width). Failed fetches are never cached.

Failed Google calls are never recorded as "searched", and every cache path
falls through to the previous behaviour on error.

Also: the Maps library is **not loaded until after sign-in**, so a signed-out
visitor pulls zero Maps resources. An e2e test guards this.

---

## 5. Deploying

```sh
./scripts/deploy-production.sh
```

Builds, backs up both server dirs to `/root/backups/`, ships, `npm install`
(patch-package reapplies the restify fix), `pm2 restart index`, verifies.

**SSH must use the origin IP, not the hostname.** `turevskiy.com` resolves to
Cloudflare, whose proxy forwards 80/443 but **not port 22** — deploying by name
fails with "No route to host" while the site stays perfectly reachable.

- Origin: `root@80.255.2.242` (overridable via `KARMA_DEPLOY_HOST`)
- Verified as the same machine: all three SSH host-key fingerprints match the
  ones `known_hosts` holds for `turevskiy.com`.
- **`turevskiy.kharkiv.ua` (77.42.56.156) also has port 22 open and is a
  DIFFERENT machine** — its host keys share nothing. Deploying there would push
  the site onto an unrelated server.

The post-deploy health check expects **401** from `/places` and `/nearbySearch`.
An unauthenticated 200 means the guards broke.

`api/.env` (Mongo URI + Maps key) is **not in the repo**. Pull it when you need
to run the API locally:

```sh
scp root@80.255.2.242:/var/www/html/karmameter.net.api/.env api/.env
```

Delete it afterwards. A Node deprecation warning echoes the Mongo URI into
stdout, so scrub logs too. `api/index.js` loads it with `raise:false`, so pure
environment configuration works without a file.

---

## 6. Tests

```sh
npm run test:e2e          # 34 Playwright tests, ~8s
```

`e2e/run.sh` stands up the whole stack: throwaway MongoDB, the real API, a
stubbed identity provider, and the **real production bundle** served behind an
`/api` proxy. Nothing touches the live site or its database. Playwright lives
in `e2e/` with its own `package.json` so its modern dependency tree never has
to resolve against this project's pinned webpack-3-era one.

Only two stubs, both unavoidable:

- **Identity** — you cannot drive Google's consent popup from a test. The stub
  answers a bearer token with that token as the email, so "sign in as X" is
  `Authorization: Bearer x@example.com`. Everything downstream is real.
- **`google.maps`** — every map construction is a **billable** Dynamic Maps
  load, so a suite driving the real API would cost money per run. The stub
  records requests (tilt, centre, markers) on `window.__mapsStub` so tests
  assert behaviour, not pixels.

Tests sign in via `window.HomePage.handleOauthToken({access_token: email})` —
the same function Google's callback invokes.

**The Maps stub is a real limitation.** The tilt assertions prove the app
*asks* for 45°; they cannot prove the live renderer honours it.

There is also an unused `npm test` (tape) from the original boilerplate with no
tests behind it.

---

## 7. State and open items

Everything described here is **deployed and verified in production**.

Resolved in the 2026-12-20 session (through `aab03b2`):

- **`master` was merged.** It had no unique commits (a clean fast-forward from
  `prod-sync-2026-11-12`) and is now pushed and in sync with it. Future work
  should keep doing this after each deploy, or explicitly decide not to.
- **`DELETE /places/:id` fixed.** It was comparing a string `place_id` against
  Mongo's `_id` ObjectId and silently deleting nothing; now matches `place_id`,
  like every other place-identifying route. Covered by a new regression test
  in `e2e/tests/api-auth.spec.js` ("place deletion").
- **Photo cache TTL comment corrected, not just re-stamped.** The claim that
  Google's terms "allow temporary caching... for a limited period" doesn't
  hold up — Section 5.4 of the current Maps Platform Service Specific Terms
  only names lat/lng (30-day cache) and place_id (indefinite) for the Places
  API, and is silent on photos; Google's own Place Photos docs separately say
  you cannot cache a `photo_reference`, citing that same silent section. The
  30-day disk cache of downloaded image bytes (never the reference itself) is
  being kept as an accepted risk for this low-traffic app — re-examine if
  usage grows or the TTL is ever raised.
- **`react-hot-loader` and `react-loader-advanced` removed.** Both were long
  unmaintained. `react-hot-loader` was dev-only and never reached the prod
  bundle; removed outright. `react-loader-advanced` was the production
  loading overlay — replaced with `src/components/ui/LoadingOverlay`, a small
  component using the library's exact default styles (this app only ever
  shows one loader, so the library's multi-loader stack/priority machinery
  was dead weight). Verified visually in a browser, not just by a clean build.

Explicitly **not** attempted, and not recommended without a staging
environment first — see the full discussion this session:

- **`material-ui` 0.x, `react-router` v4, and the webpack 3/babel 6 build
  pipeline** are untouched. Upgrading them is a full-app rewrite (every
  Menu/Dialog usage, including the focus/Dialog-mount workarounds in §2,
  targets 0.x-specific bugs that don't exist in later versions) with real
  regression risk and — per this session's dependency-deprecation finding —
  no production benefit, since none of these warnings reach the live bundle.
  Do this only with a staging environment in place to catch regressions.

Still open:

- **`v=beta` is on production.** Required for the `maps3d` library behind
  Photorealistic 3D. It is Google's beta channel, not `weekly`. Dropping the
  Photorealistic option would allow reverting to stable. Explicitly decided
  this session to keep Photorealistic 3D and accept the beta-channel
  dependency.
- **No staging environment.** Everything is tested locally then deployed
  straight to production. Declined this session; revisit before attempting
  the dependency upgrades above.

### External configuration (not in any config file)

| What | Value / where |
|---|---|
| Vector Map ID | `31cb9021a132e7b13954ff29` — `MAP_ID` in `Map.jsx` |
| OAuth client ID | `1048915032471-9q645...` — `HomePage.jsx`. Client secret must **never** appear in frontend code |
| Maps API key | HTTP-referrer restricted to karmameter.net |
| Map Tiles API | Enabled — required for Photorealistic 3D |
| Authorized JS origins | includes `http://localhost:3823` for local testing |

---

## 8. Working style that paid off here

- **Check the reference before writing Maps code.** Four separate bugs in this
  codebase came from assuming an API matched a similar one. Each was
  unambiguous once the docs were actually read.
- **A clean build is not verification.** The focus bug, the empty popover and
  the invisible markers all compiled perfectly. Several fixes were reported as
  working before being observed working; at least one was simply wrong.
- **Browser automation here is flaky** — the Chrome extension intermittently
  freezes on script injection. It usually recovers; `javascript_tool` against
  `window.HomePage` is the most reliable way to inspect state.
- When something "doesn't work", **check what is already in the data** before
  assuming the code is wrong. The undeletable account was a 2020 row with a
  different shape, and `addedBy=undefined` was the visible hint.
