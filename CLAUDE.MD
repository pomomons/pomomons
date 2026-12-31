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
- research/index.html, privacy/index.html, terms/index.html — the standalone
  prose pages (styled by assets/content.css). **Read agent_docs/content-pages.md
  before editing any of them**: research claims must each be sourced to one of
  its nine papers (JSON-LD `citation` and the visible References are two copies,
  edit together; never say the technique is proven); privacy/terms must match
  what signup.js actually does. /faq/ and /pomodoro-technique/ were removed on
  purpose — do not rebuild them.
- gen-pomodex.js — generates the /pomodex/ page from monsters.js at build time
  (see Build & Deploy). Root-level, not tools/, because tools/ is gitignored
  and absent on the Pages runner. In build.js EXCLUDE, so never published.
- assets/content.css — styles for the prose pages only; nothing in the app
  loads it. Deliberately separate from the three app sheets, which exist to
  build a fixed-viewport pixel console and do not suit a page of text.
- assets/sprites/ — PNG sprite sheets
- assets/backgrounds/ — valley-sky-{green,red}, valley2-trees-{green,red} and glade-clouds-{green,red} are the app screen's background in layers, so the clouds drift behind the trees (`.sky-scene`, last block of style-v3.css); forest-valley2-{green,red}.webp is the same picture flat, used by the encounter and mon-info overlays and the share image. Generators in art-source/backgrounds/ (gen-forest-valley-layers.py and gen-forest-valley.py: change both together. Give a replacement background a NEW filename, or the service worker can pair a cached old image with the new CSS)
  valley-tree-sprites.{png,json} (gen-valley-tree-sprites.py, same seed) is every
  tree as its own piece, bent by `TreeSway` in game.js for the rolling-breeze
  sway; .sky-trees is the still fallback. Redraw the trees and all three
  generators must run.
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
- agent_docs/check-tools.md — what each tools/check-*.js script asserts and why
- agent_docs/content-pages.md — research/privacy/terms rules
- agent_docs/homepage-structure.md — app + prose split, viewport height rules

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
- **Verification scripts** live in tools/ (`node tools/check-*.js [_site]`).
  Full descriptions are in agent_docs/check-tools.md — read the entry before
  running one. Which to run after touching what:
  - check-build — any CSS/JS structure change, before pushing (3 whitespace-only diffs per state are known)
  - check-cross-screen — a control that borrows another component's classes
  - check-mymons-sort — My Mons sort
  - check-animation-rate — adding or retiming an encounter/evolution phase (timing runs off `clock.step(now)`, never per rAF)
  - check-spawn-levels — getRandomMon, spawnableForms, game.js start() level maths, evolutions[].atLevel
  - check-encounter-labels — encounter topbar, the floating caption, sprite art bounds
  - check-evolution-stop / check-evolution-reoffer — any screen rendering a pal's form; evoDeclined, re-offer logic
  - check-first-catch — onSessionEnd, afterEncounter, modeLabel, steppers, new-player logic, encounter/info-card buttons
  - check-content-pages — 404 and prose pages; check-accessibility — menus, modals, colour tokens
  - check-tree-sway — TreeSway, .sky-* CSS, the valley background files
  - check-ja-ui — strings.js, ja-prose.html, `html:lang(ja)` CSS, any visible string
  - check-sw-shell / check-sw-upgrade — sw.js, @font-face, asset references in index.html
  - check-fonts — font files; measure-companion — companion caption placement (mark layoutName() dirty for new inputs)
- Terser runs with `mangle.toplevel: false` on purpose: the files talk to each
  other through globals with no module system, so renaming top-level names
  would break them silently. If you add a new cross-file global, add it to the
  API list in tools/check-build.js.

## The homepage is two things stacked
`index.html` is the app (`.app-viewport`, hard `height: 100dvh`) **and** a page
of prose below it (`.home-prose`, outside `.app-viewport`). Anything added
inside `.app-viewport` takes height from the timer. **Read
agent_docs/homepage-structure.md before any layout change there**, and run
`node tools/_diff-head.js` afterwards.

## Key Rules
- No external libraries in the shipped app unless explicitly approved
  (build-time devDependencies in package.json are separate and already approved)
- All Canvas drawing lives in game.js only
- Desktop-first web layout — no max-width cap on body; stats strip spans full viewport width; main content column uses max-width: 680px centred
