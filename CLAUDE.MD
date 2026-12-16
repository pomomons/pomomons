# PomoMons — Gamified Pomodoro Timer

## What This Is
A browser-based Pomodoro timer with a creature-collecting game layer.
After each focus session, a wild "Pomomon" (food-themed pixel creature) 
appears. Players throw a tomato to catch it and build a collection.

## Tech Stack
- Vanilla HTML5, CSS3, JavaScript — no frameworks, no runtime dependencies
- HTML5 Canvas for Pomomon sprite animations
- localStorage for player state (level, EXP, settings)
- IndexedDB for collection data (30 mon forms across 15 base species; shiny/dark variants)
- Installable PWA (manifest.webmanifest + sw.js) — works offline
- Deployed on GitHub Pages by .github/workflows/deploy.yml on every push to main
  (custom domain pomomons.io via CNAME)

## File Structure
- index.html — the app shell
- style.css — base styles; style-v2.css and style-v3.css layer on top (v3 = the current "field console" skin: forest-photo background, amber/green palette, plate frames, CRT scanlines)
- app.js — timer logic and session flow
- game.js — encounter screen, throw animation, catch logic, all canvas drawing
- monsters.js — Pomomon roster data + makeTypeBadges()
- collection.js — Pokédex screen, active mon selector, IndexedDB
- backup.js — save-code encode/decode for cross-device restore
- audio.js — 8-bit sound effects, fully synthesized via Web Audio API (no audio files).
  Includes `SFX.cry(dexNum)`, a per-mon "cry" styled after Game Boy-era
  Pokémon: a small number of templates (here, 3 size/evolution tiers) retuned
  per species rather than one bespoke sound each. The tier comes from
  `getCryTier` (monsters.js) — see agent_docs/monsters.md. Played on wild
  encounter, catch-confirmed, and Pokédex tap (game.js).
- signup.js — optional mailing-list card
- strings.js — the translation layer, loaded before every other script. English
  is the source language and stays in index.html and the JS; `I18N.ja` is a
  dictionary KEYED BY THE ENGLISH TEXT, `T(key, vars)` looks a string up for
  the page language (`<html lang>`), and `translateDom()` rewrites the static
  markup once at load. A missing key falls back to the English, so a new string
  that nobody translated shows English rather than a blank. Mon names, the
  share-card image, /research/, /pomodex/, /privacy/ and /terms/ stay English on
  purpose. The Japanese is a first pass and needs a native speaker's review
  before any marketing push. See agent_docs/asia-plan.md.
- ja-prose.html — the Japanese counterpart of the homepage prose between the
  `<!--PROSE-START-->` / `<!--PROSE-END-->` markers in index.html. Source only,
  in build.js EXCLUDE. Keep it in step with the English prose: same sections,
  same facts. `/ja/index.html` has no source file; build.js generates it (see
  Build & Deploy).
- 404.html — served by GitHub Pages for unknown paths; self-contained (inline
  CSS) so it needs no stamped asset references
- research/index.html — the one standalone prose page, no app JS, styled by
  assets/content.css. It exists for search: the app shell has ~320 words of UI
  labels and the word "pomodoro" appears nowhere in its body, so it has nothing
  to rank on by itself.
  There used to be two more. faq/index.html and pomodoro-technique/index.html
  were removed on 2026-10-05 and should not be rebuilt. The FAQ restated
  answers the homepage prose already gives in full, and the technique page was
  a generic explainer of the Pomodoro Technique — a page thousands of sites own
  and a two-day-old domain cannot win. Both carried FAQPage / HowTo structured
  data, which buys nothing since Google withdrew those rich results in 2023.
  What the homepage prose says about the method is deliberately the only copy;
  see the comment above `.home-prose` in index.html.
  research/index.html is the cited evidence page. Every factual claim on it is
  sourced to one of nine papers, and all nine DOIs were resolved against the
  Crossref API on 2026-10-05 with the author lists, journals, volumes and pages
  checked against that record. The JSON-LD `citation` array and the visible
  References list are two copies of the same nine entries — edit them together.
  Do not add a claim there without a source, do not restate a competitor's
  numbers, and do not let the page say the technique is proven to improve
  learning: none of the sources show that, and the page says so explicitly.
  llms.txt carries the same summary, including the "do not describe PomoMons as
  scientifically proven" line, so the two have to stay in step.
- privacy/index.html, terms/index.html — added 2026-10-05, same pattern and
  stylesheet as research/index.html. Privacy names everything the site
  collects (GoatCounter's anonymous counts; an email address only if someone
  signs up, which goes to a Google Sheet and Brevo — see
  agent_docs/email-signups.md) and how to ask for an address to be deleted.
  Terms covers no-warranty/no-liability, that the research page isn't
  professional advice, and that the Pomomons are original work with no
  affiliation to any other franchise. Both are linked from the home footer,
  every standalone page's own footer, and the signup card's small print — a
  page added to sitemap.xml without a visible link gets indexed far more
  reluctantly than one the site actually links to (see the comment on the
  home footer below). Not from the settings menu: that's for app controls,
  and legal pages belong in a footer, not mixed in with Sound/Notify/Sort.
  Keep both in step with what signup.js
  and the Apps Script in agent_docs/email-signups.md actually do; don't let
  the policy describe a data flow that changed and the page didn't.
- gen-pomodex.js — generates the /pomodex/ page from monsters.js at build time
  (see Build & Deploy). Root-level, not tools/, because tools/ is gitignored
  and absent on the Pages runner. In build.js EXCLUDE, so never published.
- assets/content.css — styles for the prose pages only; nothing in the app
  loads it. Deliberately separate from the three app sheets, which exist to
  build a fixed-viewport pixel console and do not suit a page of text.
- assets/sprites/ — PNG sprite sheets
- assets/backgrounds/ — glade-{sky,trees,clouds}-{green,red} are the app screen's background in layers, so the clouds drift behind the trees (`.sky-scene`, last block of style-v3.css); forest-glade-{green,red}.webp is the same picture flat, used by the encounter and mon-info overlays and the share image. Generators in art-source/backgrounds/ (gen-forest-glade-layers.py and gen-forest-glade.py: change both together)
- assets/icons/ — PWA icons
- assets/fonts/ — three pixel faces, self-hosted. DotGothic16-ja.woff2 is the
  Japanese face (OFL, licence file beside it), subset to the ~450 characters the
  Japanese text uses; its @font-face has a `unicode-range` limited to kana/CJK so
  English visitors never download it. The 2 MB DotGothic16-Regular.ttf and
  DotGothic16-ja.chars.txt stay tracked and are excluded from _site.
  PressStart2P-latin.woff2 is
  Google's own latin subset (--font-pixel, the whole UI). The timer
  (--font-timer) uses PomoDigits-L.woff2 / PomoDigits-S.woff2, drawn for this
  app by tools/make-timer-font.py (python + fonttools) so one font pixel is one
  sprite pixel: game.js publishes `--sprite-px` from the companion canvas's
  real size and `.timer-time` is `font-size: calc(var(--sprite-px) * 28)`. L
  (23px-tall digits, about the old font's size) on laptops/desktops, S (13px) on phones and short
  landscape (last block of style-v3.css). The font-size ladder on
  .timer-display no longer sizes the digits. The old PressStart2P-SMBTLL files
  are unused here but still tracked.
- Chrome on the sprite grid: game.js also publishes `--px`, the sprite pixel
  snapped to whole device pixels. Every corner step (--pixel-clip*), panel
  outline/rail, button ring and cast shadow, and bevel edge in style-v3.css is
  var(--px) or calc(var(--px) * n). Write new edges that way, never as fixed
  px. (It is only set while the timer screen's canvas has a size; before that
  the 2px fallback in style-v3.css :root applies.)

## Reference Docs (read before working on related features)
- agent_docs/game-mechanics.md — EXP/leveling, catch rules, shiny odds
- agent_docs/monsters.md — full Pomomon roster, rarity tiers
- agent_docs/ui-layout.md — screen layouts, animation states
- agent_docs/email-signups.md — mailing-list backup flow, Brevo/Apps Script setup

## Build & Deploy
Source at the repo root is what you edit, comments and all. `node build.js`
minifies it into `_site/`, and only `_site/` is published — so agent_docs/,
CLAUDE.md and README.md are no longer served publicly. The comments were 64% of
the download before this existed (style-v3.css alone shipped 42KB to deliver 8KB
of CSS).

- `TEST_FOCUS_SECS` / `TEST_BREAK_SECS` in app.js short-circuit session
  durations for local testing. build.js REFUSES to build while either is
  non-null, because every push to main deploys automatically and a 3-second
  focus session still credits a full focusMins to sessions, minutes and the
  day-by-day history. Set them, test, set them back to null before committing
  app.js. If a push slips through, the build fails and the previous deploy
  keeps serving.
- Never edit `_site/` — it is regenerated and gitignored.
- **/ja/ is the app itself in Japanese, generated by build.js** from the stamped
  index.html: `<html lang="ja">`, Japanese head tags, the prose swapped in from
  ja-prose.html, and a `<base href="/">` so every relative path (HTML, the JS
  image loads, the service worker registration) still resolves from the site
  root. Same origin as /, so a player's localStorage and IndexedDB collection
  are shared between the two. index.html carries the reciprocal `hreflang`
  links and a language link in the footer; build.js turns that link into
  "English" on /ja/. Don't add `hreflang` for a language whose page doesn't
  exist.
- **After ANY change to a Japanese string** (strings.js `ja`, ja-prose.html) run
  `node tools/subset-ja-font.js` and commit the regenerated
  DotGothic16-ja.woff2 and .chars.txt. build.js FAILS if the text uses a
  character the committed font lacks, because a missing glyph does not error:
  it silently falls back to a system face.
- **New visible text** goes through `T('ENGLISH TEXT')` in JS, or is plain text
  in index.html with a key in `I18N.ja`. Where a bare string such as "." could
  never be a safe key, put `data-i18n="key"` on its element. Text built with
  `toUpperCase()` on a template can't be looked up; give `T` the whole sentence
  with `{name}` placeholders instead.
- DotGothic16 draws on a 16px grid, so Japanese needs bigger font-sizes than
  Press Start 2P's 8px grid. The `html:lang(ja)` block at the end of
  style-v3.css raises only the sizes found too small; it never applies to
  English. A new small-text element needs a rule there.
- **The /pomodex/ page has no source file.** `gen-pomodex.js` derives it from
  the roster in monsters.js and build.js writes it straight into
  `_site/pomodex/index.html`. Add a mon and the public page updates itself on
  the next build; there is nothing to remember to regenerate. This is on
  purpose: llms.txt and the JSON-LD `featureList` both advertised "20 forms
  across 12 base species" for weeks after the roster reached 30 across 16, and
  an AI assistant was found quoting the stale figure back verbatim. If you add
  a roster field the page should show, edit gen-pomodex.js. It asserts the
  Pomodex numbering has no holes and that every sprite sheet is a vertical
  stack of square frames, and throws (failing the build) if not.
- `sitemap.xml` `<lastmod>` is stamped by build.js from HEAD's commit date —
  never type a date in by hand. build.js also asserts every `<loc>` resolves to
  a page in `_site/`, so add the page before adding the URL.
- When adding a standalone page, add it to `sitemap.xml`, link to it from the
  home footer (`.home-foot` in index.html) and from `.site-foot` on every
  other standalone page, and add it to the `PAGES` list in
  `tools/check-content-pages.js`. A page reachable only from the sitemap gets
  indexed far more reluctantly than one the site actually links to. The
  settings menu used to carry these links too, removed 2026-10-05 at the
  owner's request: it's for app controls (sound, notifications, sort order),
  not site navigation. Don't put a new standalone page back in there.
- Never minify a source file in place.
- build.js stamps `?v=<content hash>` onto every stylesheet and script
  reference in index.html and sw.js, and stamps CACHE_VERSION from those
  hashes. Do NOT bump CACHE_VERSION by hand and do not add query strings
  yourself. This exists because the service worker serves the page
  network-first but assets stale-while-revalidate, so a returning visitor's
  first load used to pair the new index.html with the previous stylesheet —
  which shipped a broken font once. Fonts are deliberately unstamped: the
  preload URL and the @font-face url() must match or each face downloads
  twice.
- `node tools/check-cross-screen.js [_site]` drives each screen's controls and
  asserts the other screens' state is untouched. The app is one page with a
  pile of global `querySelectorAll` calls, so a class reused for its looks
  silently becomes a shared behaviour — scope any selector that binds
  behaviour to the container that owns it (`#mode-dropdown .mode-option`, not
  `.mode-option`). Run it whenever you add a control that borrows another
  component's classes.
- `node tools/check-mymons-sort.js [_site]` seeds an awkward collection
  through Collection.importRecords and drives the real sort control, asserting
  each order, that the choice persists, and that ties are stable. It also
  checks the rendered card count still matches the seed — renderMyMons drops
  any record whose species id is missing from MONS, silently, and the roster
  skips id 2.
- `node tools/check-animation-rate.js [_site]` replaces rAF with a virtual clock
  it can run at 60/30/15fps, plays a real encounter through to the catch and a
  real evolution through to its dismiss button, and asserts both take the same
  amount of TIME at every rate. The timed sequences in game.js are written in
  60fps frames (throw arc 90, shake window 40) and advance off `clock.step(now)`
  from frameClock() — never one frame per rAF callback, which is what made the
  catch run 30s instead of 7.7s on a tab coming back from a long spell hidden.
  Run it if you add or retime a phase. Sound cues are counted too: a cue has to
  fire on the tick that *crosses* its mark, since a time-based clock lands on
  14.7 and 15.3 and never on 15.
- `node tools/check-spawn-levels.js [_site]` samples the real roster at seven
  player levels and asserts the wild-spawn rules: every form can appear, an
  evolution only once the player is within `SPAWN_LEVEL_GRACE` (2) of the level
  it evolves at, base forms are never crowded out, and — the quiet one — that
  every spawn's level sits inside the band that produces the form on screen. A
  caught record stores only a species id and a level, and `getMonStage` derives
  the form from the level, so an unclamped level 50 wild Tomotot is filed as a
  level 50 Tomotot and renders as Strangletti. Nothing errors; the player just
  catches one mon and is given another. Run it after touching `getRandomMon`,
  `spawnableForms`, the level maths in `game.js` `start()`, or any
  `evolutions[].atLevel`.
- `node tools/check-encounter-labels.js [_site]` drives a real encounter for
  all 30 forms x plain/shiny/dark x three viewports and asserts the floating
  mon name clears the topbar, the headline and both edges of the stage. The
  name is positioned off the top of the sprite's ART, so its height is a
  property of each species, not of the layout — which is how the SHINY/DARK
  label shipped overlapping it on the five tallest forms. Wait on
  `#encounter-mon-name` reaching `opacity: 1` before measuring: that is the
  signal `positionMonName()` has run, and anything earlier reads the CSS
  default `top: 26%`, which is not where the caption ever renders. Run it after
  touching the encounter topbar, the caption, or any sprite's art bounds.
- `node tools/check-evolution-stop.js [_site]` covers the STOP button on the
  evolution screen. A record stores a species id and a level and `getMonStage`
  derives the form, so a refused evolution is stored as the threshold it was
  stopped at (`evoDeclined`, mirrored to `pm_active_evo_declined` for the
  companion) and EVERY reader has to pass it through — My Mons, the mon detail
  card, `getCaughtNames`, the companion box. Miss one and that screen silently
  shows the form the player refused. Run it if you add a screen that renders a
  pal's form.
- `node tools/check-evolution-reoffer.js [_site]` covers the re-offer: a
  decline isn't permanent, and every `EVOLUTION_REPROMPT_LEVELS` (5) levels
  past the threshold it was stopped at, `pendingDeclinedEvolution`
  (monsters.js) flags it again and `savePalExp`/`applySmootie` re-open the
  evolution screen. Asserts the quiet levels in between open nothing, the
  screen re-opens exactly on the +5 boundary with STOP still live, accepting
  clears `evoDeclined` (via `Collection.acceptEvolution`) and survives a
  reload, and declining again just re-arms the next +5 boundary. Run it if you
  touch `pendingDeclinedEvolution`, the reoffer branches in `savePalExp` or
  `applySmootie`, or `EvolutionScreen`'s dismiss/STOP wiring.
- `node tools/check-first-catch.js [_site]` covers the 10-second first catch
  (app.js "First-visit catch", added 2026-11-29): a brand-new player's first
  focus session is 10s, labelled FIRST CATCH, so they see a catch before being
  asked for 20+ minutes. It credits no sessions, minutes, history, cycle,
  session-complete or pal XP; the catch itself is kept. Asserts all of that,
  that the clock is back to normal after it and after a reload, that a
  returning player never sees it, and that the steppers opt out for one visit
  only. It also covers the guide that walks them through it: a caption in
  the empty companion box, a blinking ring (`FirstCatchRing`, app.js — a
  fixed div tracking the button, because .pxb's clip-path eats any outline)
  on START, then CATCH! and NEXT. Run it if you touch onSessionEnd,
  afterEncounter, modeLabel, the steppers, what counts as a "new player", or
  the encounter / info-card buttons.
- `node tools/check-content-pages.js [_site]` renders 404.html and each prose
  page at three widths and asserts: no sideways scroll, no console errors or
  failed requests, one h1, a title/description/canonical, every same-origin
  link resolves to a real file, every JSON-LD block parses, each Pomodex sprite
  actually decodes, and — on any page carrying FAQPage schema — that every
  question in it appears verbatim as a visible h2. No page ships that schema
  since /faq/ was removed, but the check is kept: it costs nothing and the
  schema and the prose are two copies of the same text that drift apart
  silently.
- `node tools/check-accessibility.js [_site]` (added 2026-10-05, needs
  `npm install --no-save axe-core` in tools/ first — not in tools/package.json
  because tools/ is a dev scratch dir with no lockfile discipline) runs
  axe-core's WCAG ruleset against every standalone page plus the app's main
  interactive states (settings menu, mode dropdown, signup card, history
  modal, My Mons and Pomodex screens). Fails on serious/critical findings
  only; moderate/minor print but don't block. One moderate finding is left
  unfixed on purpose: the anchored dropdown/modal menus sit outside
  `<main>`/`<header>`/`<footer>` by design (they're positioned by JS, not in
  document flow where they're declared) and axe's `region` rule wants all
  content inside a landmark regardless. They already carry
  `role="menu"`/`role="dialog"` + `aria-label`, which is what assistive tech
  actually needs; landmark-wrapping a transient popup isn't standard practice
  and isn't worth the structural change. Run this after touching the settings
  menu, any dropdown/modal, or a shared color token in style-v3.css or
  assets/content.css — the contrast checks catch what eyeballing a screenshot
  doesn't.
- `node tools/check-ja-ui.js [_site]` covers /ja/: lang, title and canonical,
  reciprocal hreflang, a real encounter and catch in both languages, that the
  Japanese font loads on /ja/ and is never requested by /, no console errors,
  and, across eight views at desktop and phone width, no Japanese text under
  10px and no untranslated English sentences. Run it after touching strings.js,
  ja-prose.html, the `html:lang(ja)` CSS, or any visible string.
- `node tools/check-sw-shell.js [_site]` proves a visit to a content page
  cannot replace the cached offline app shell. `networkFirstPage` used to run
  `cache.put('index.html', ...)` on EVERY navigation, which was harmless on a
  one-page site and wrong the moment /research/ existed: one visit stored that
  page as the shell, and the next offline launch opened it with no timer. Note it
  serves `no-store` where check-sw-upgrade.js serves `max-age=600` — with a
  live HTTP cache an offline navigation is answered from it, the service
  worker's fallback never runs, and the test passes no matter what sw.js does.
  It did exactly that while the bug was still present.
- `node tools/check-sw-upgrade.js [ref]` is the regression test for that:
  it serves a previous deploy, lets the service worker cache it, swaps in the
  new build, reloads once, and asserts the fonts survived. Run it after any
  change to sw.js, the @font-face rules, or how index.html references assets.
- `node tools/check-build.js` loads the source and built trees side by side in
  Playwright and diffs every element's geometry and computed styles across
  eight screen states (three with a companion seeded, since an empty
  collection skips the whole companion branch), plus asserts the 61 cross-file
  globals survived mangling. Known: it reports 3 whitespace-only text differences
  per state ("See every mon and its evolution level" and two journal names on the
  homepage), which come from the HTML minifier collapsing line breaks. Run it before pushing anything that changes CSS
  or JS structure.
- `node tools/check-fonts.js` proves both faces actually load and are applied
  rather than silently falling back to Courier New, and that the timer subset's
  glyph advances still match the original TTF exactly.
- `node tools/measure-companion.js` diffs the floating caption's placement
  against HEAD across five viewports, then reports the animation loop's layout
  cost. The caption's position is cached and recomputed only on invalidation
  (see layoutName() in game.js) — if you add a new input to its placement, mark
  it dirty there or it will not update.
- Terser runs with `mangle.toplevel: false` on purpose: the files talk to each
  other through globals with no module system, so renaming top-level names
  would break them silently. If you add a new cross-file global, add it to the
  API list in tools/check-build.js.

## The homepage is two things stacked
`index.html` is the app **and** a page of prose below it. The split matters:

- `.app-viewport` (`#top`) wraps the header, the three screens, every overlay
  and the stats strip, and has a **hard `height: 100dvh`**. That is what keeps
  the app exactly one screen tall; `min-height` alone let it measure 814px
  against an 807px viewport and pushed the prose down by the difference. The
  base sheet's `body { height: 100% }` used to do this job.
- The forest photo, the scanlines and the vignette moved from `<body>` onto
  `.app-viewport`. They had to: `--bg-pos` is `center calc(50% - 7vh)` and that
  50% resolves against whatever box paints it, so on a now-taller body the app
  would open on a different crop. The two fixed overlays would also have lain
  across the prose — the vignette is 52% black at the edges. `body::after` from
  the base sheet is switched off in style-v3.css for the same reason.
- `.stats-strip` is `position: absolute`, not fixed, so it scrolls away with
  the app instead of floating over the text.
- `updateStatsReserve()` measures against `.app-viewport`, not
  `window.innerHeight`. Those agreed while the page was one screen tall; now a
  resize fired while the reader is down in the prose would read a strip that is
  above the viewport and reserve space the timer screen does not have.
- `.home-prose` and its footer live **outside** `.app-viewport`. Anything added
  inside it takes height from the timer, because `fitTimerScreen()` scales the
  screen's contents down from `scrollHeight`.
- Prose styles are scoped under `.home-prose`. Note `.home-prose a` is 0-1-1,
  so a single-class rule like `.prose-cta-link` loses to it — that shipped the
  CTA as gold text on a gold slab until a screenshot caught it. Scope new
  element styles under `.home-prose` too.
- `node tools/_diff-head.js` renders the app against HEAD at four viewports and
  diffs every element's geometry. Run it after any layout change here. **Use a
  fresh browser context per version** — it originally shared one, and the
  service worker served HEAD's cached CSS to the new HTML, inventing 147
  differences that existed only in the test.

## Key Rules
- No external libraries in the shipped app unless explicitly approved
  (build-time devDependencies in package.json are separate and already approved)
- All Canvas drawing lives in game.js only
- Desktop-first web layout — no max-width cap on body; stats strip spans full viewport width; main content column uses max-width: 680px centred

## Workflow Rules
- After completing each set of edits and you are ready for the user's next instructions, run the following via Bash to play an audible notification: `powershell -c "[console]::beep(900,200); Start-Sleep -Milliseconds 80; [console]::beep(1200,300)"`
