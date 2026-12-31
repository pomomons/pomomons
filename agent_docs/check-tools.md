# Verification scripts (tools/)

Moved out of CLAUDE.md on 2026-12-08 to keep the always-loaded file small; text unchanged. Each takes an optional `_site` (or ref) argument.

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
- `node tools/check-tree-sway.js` covers the swaying trees (TreeSway in game.js)
  on the built site: they line up with the still picture, stop when covered or
  scrolled away, and give way to the still trees under reduced motion, without
  WebGL 2, or when a file is missing.
