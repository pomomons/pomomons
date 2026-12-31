// game.js — all Canvas drawing lives here (per CLAUDE.md)

// Canvas filter for the "dark" variant — a very rare, darkened black/black-grey
// version of any mon (analogous to shiny, but shadowy instead of golden).
const DARK_FILTER = 'brightness(0.28) grayscale(0.9) contrast(1.15)';
const SHINY_FILTER = 'hue-rotate(120deg) saturate(1.6) brightness(1.08)';

// ── Floating mon-name sizing ──────────────────────────────
// Both the companion panel and the encounter arena caption the mon with its
// name floating just above its head, so the caption reads as part of the art
// and has to grow and shrink with the mon. It didn't: every rule set a fixed
// size (16px, re-hardcoded to 8/12/14px per breakpoint) while the canvas it
// labels ranges from 90px to 398px wide. The phone was the worst of it —
// style-v3.css draws the companion at 1.7x there, and the name was pinned
// *smaller* than desktop's.
//
// Callers pass the size the name wants at the mon's current drawn size; this
// backs it off only if the name wouldn't fit the panel.
const NAME_MIN_PX   = 8;    // default floor: the pixel font's readable limit
const NAME_TRACKING = 0.1;  // letter-spacing on both name rules, in em

// ── Variant odds ───────────────────────────────────────────
// Rolled once per wild encounter (EncounterScreen.start). Shiny is rolled
// first and wins outright; dark is only rolled when shiny missed.
// If these change, update the CATCH RARITY table in index.html (the "?"
// popup) and agent_docs/game-mechanics.md — nothing derives that copy from
// these constants, so it has to be kept in step by hand.
const SHINY_RATE = 1 / 500;   // 0.2%
const DARK_RATE  = 1 / 100;   // 1% (0.998% effective, after the shiny roll)
// TESTING ONLY — true makes every wild mon shiny. build.js refuses to build
// while this is non-null; return it to null before shipping.
const TEST_FORCE_SHINY = null;

// The CSS reduced-motion block in style.css can't reach the canvases: the idle
// bob is drawn by rAF here. Read live so changing the OS setting takes effect
// without a reload. 0 = hold still, 1 = bob as normal.
const _reduceMotionMQ = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
function bobAmount() { return _reduceMotionMQ && _reduceMotionMQ.matches ? 0 : 1; }

// Measurement only — nothing is ever drawn on this context.
const _nameMeasureCtx = document.createElement('canvas').getContext('2d');

// Press Start 2P arrives async. measureText before it lands reports the
// fallback font's metrics, and none of the other cache inputs change when
// the real font swaps in — so bump an epoch and let every name re-measure.
let _nameFontEpoch = 0;
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => { _nameFontEpoch++; });
}

// Content-box width. clientWidth still includes padding, hence the subtraction.
function contentWidth(el) {
  if (!el) return 0;
  const cs = getComputedStyle(el);
  return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
}

// Size `el` to `targetPx`, backed off if the name wouldn't fit on one line.
// The long names ("SCORCHPEPPER") need that: at the phone's 1.7x they would
// otherwise wrap onto the mon's face. Two limits, whichever is tighter:
//
//   - el's own box, which is what actually decides where the text wraps;
//   - the content box of `boxEl`, the panel, which is what clips it. On a
//     phone the name's box is widened past the stage (see .companion-name)
//     so a long name isn't shrunk to fit a box narrower than the art it
//     labels — the panel is the real edge there.
//
// Neither depends on font-size, so there's no feedback loop. Whole pixels
// only — Press Start 2P blurs at fractional sizes.
//
// `cache` is a plain object owned by the caller. This runs from the render
// loop, so the measuring is skipped unless an input actually changed.
function sizeMonName(el, targetPx, boxEl, cache, minPx) {
  if (!el || !(targetPx > 0)) return;
  const text = (el.textContent || '').toUpperCase();  // text-transform: uppercase
  const own  = el.clientWidth;
  const key  = _nameFontEpoch + '|' + Math.round(targetPx) + '|' + own + '|' +
               (boxEl ? boxEl.clientWidth : 0) + '|' + text;
  if (cache.key === key) return;
  cache.key = key;

  let size = targetPx;
  const outer = contentWidth(boxEl);
  const avail = outer > 0 ? Math.min(own, outer) : own;
  if (text && avail > 0) {
    _nameMeasureCtx.font = size + 'px ' + getComputedStyle(el).fontFamily;
    const w = _nameMeasureCtx.measureText(text).width + size * NAME_TRACKING * text.length;
    if (w > avail) size *= avail / w;
  }
  el.style.fontSize = Math.max(minPx || NAME_MIN_PX, Math.floor(size)) + 'px';
}

// ── Animation clock ───────────────────────────────────────
// Every timed animation below is written in 60fps frames: the throw arc is 90
// frames, a shake window is 40, the evolution silhouette holds for 120. Those
// numbers only mean what they say while the browser is actually delivering 60
// frames a second — and it isn't always. For a good few seconds after a tab
// that has been hidden a long time is brought back to the front, Chrome spins
// that tab's rendering back up well below full rate, and these sequences used
// to count rAF callbacks, so they stretched out with it. The throw→catch run is
// 463 frames end to end, which turned ~7.7s into something like 20. The sprite
// animations playing right beside it read Date.now() and kept real time, so the
// mismatch read as "the throw is broken" rather than "the page is slow".
//
// frameClock() converts elapsed time into those same frame units, so a phase
// written as 90 frames takes 1.5 seconds whatever the frame rate.
function frameClock(maxStep = 6) {
  const FRAME_MS = 1000 / 60;
  let last = null;
  return {
    // Frames of animation this rAF callback covers. Capped at maxStep: a tab
    // hidden partway through a sequence resumes where it paused rather than
    // teleporting through the rest of it, and no sound cue gets jumped over.
    step(now) {
      const t = typeof now === 'number' ? now : performance.now();
      if (last === null) { last = t; return 1; }  // seed: first frame counts as one
      const frames = (t - last) / FRAME_MS;
      last = t;
      return Math.min(maxStep, Math.max(0, frames));
    },
    reset() { last = null; },
  };
}

// ── Shared sprite renderer ────────────────────────────────
// Used by EncounterScreen (encounter canvas) and Collection (card thumbnails).
const MonSprite = (() => {
  // ── PNG image cache ──────────────────────────────────────
  // Keyed by src path. Images are loaded once and reused.
  const _imgCache = {};

  function getImage(src) {
    if (!_imgCache[src]) {
      const img = new Image();
      img.addEventListener('error', () => scheduleRetry(img, src));
      img.addEventListener('load',  () => { _tries.delete(src); });
      img.src = src;
      _imgCache[src] = img;
    }
    return _imgCache[src];
  }

  // ── Retrying a sprite that failed to load ────────────────
  // A failed Image stays failed: one dropped request used to leave that mon
  // without its art until the page was reloaded. So ask again, on the SAME
  // Image object (everything holds it by reference), waiting longer each
  // time. After the last wait it stops until the connection comes back.
  const RETRY_MS = [1000, 2000, 4000, 8000, 15000, 30000];
  const _tries = new Map();   // src → failures so far
  const isBroken = (img) => img.complete && img.naturalWidth === 0;

  function scheduleRetry(img, src) {
    const n = _tries.get(src) || 0;
    _tries.set(src, n + 1);
    if (n >= RETRY_MS.length) return;
    setTimeout(() => { if (isBroken(img)) img.src = src; }, RETRY_MS[n]);
  }

  window.addEventListener('online', () => {
    for (const src of Object.keys(_imgCache)) {
      if (!isBroken(_imgCache[src])) continue;
      _tries.delete(src);
      _imgCache[src].src = src;
    }
  });

  // ── One canvas per sprite frame ─────────────────────────
  // Sprite sheets stack their frames edge to edge with no gutter, and a frame
  // drawn straight out of the sheet can pick up the row just outside its
  // source rect. imageSmoothingEnabled = false stops the blending, not the
  // sampling, and these sprites are almost never on a whole-number scale:
  // displaySize() rounds to a pixel that is rarely an exact multiple of the
  // frame, and drawSprite's squish multiplies it again every tick.
  //
  // Pitapal is where it shows. It is the only mon whose art fills the last
  // row of frame 1 — the two black feet — so frame 2, the eyes-open frame on
  // screen ~95% of the time, borrows those pixels as faint dark lines across
  // its top edge.
  //
  // Slicing each frame into a canvas of its own removes the possibility
  // rather than compensating for it: a canvas exactly one frame tall has no
  // neighbouring rows to sample. Cached per frame, so it costs one draw per
  // frame per sprite for the life of the page. Keyed by source rect, so
  // sheets laid out on either axis share the cache.
  const _frameCache = new Map();
  function frameCanvas(img, src, sx, sy, sw, sh) {
    const key = `${src}|${sx},${sy},${sw},${sh}`;
    let slice = _frameCache.get(key);
    if (!slice) {
      slice = document.createElement('canvas');
      slice.width  = sw;
      slice.height = sh;
      const sctx = slice.getContext('2d');
      sctx.imageSmoothingEnabled = false;
      sctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      _frameCache.set(key, slice);
    }
    return slice;
  }

  // ── Shiny and dark colours ───────────────────────────────
  // Safari has no canvas `filter`, so on iPhones and iPads shiny and dark mons
  // came out in their everyday colours. Where it is missing, the same steps
  // are done to the pixels instead, once per frame per variant. Returns the
  // picture to draw; call between save() and restore().
  const HAS_FILTER = 'filter' in CanvasRenderingContext2D.prototype;
  const _tintCache = new WeakMap();   // frame canvas -> { filter: canvas }
  const saturateMatrix = v => [
    .213 + .787 * v, .715 - .715 * v, .072 - .072 * v,
    .213 - .213 * v, .715 + .285 * v, .072 - .072 * v,
    .213 - .213 * v, .715 - .715 * v, .072 + .928 * v];
  const hueMatrix = deg => {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return [
      .213 + c * .787 - s * .213, .715 - c * .715 - s * .715, .072 - c * .072 + s * .928,
      .213 - c * .213 + s * .143, .715 + c * .285 + s * .14,  .072 - c * .072 - s * .283,
      .213 - c * .213 - s * .787, .715 - c * .715 + s * .715, .072 + c * .928 + s * .072];
  };
  function tintPixels(d, name, v) {
    const m = name === 'hue-rotate' ? hueMatrix(v)
            : name === 'saturate'   ? saturateMatrix(v)
            : name === 'grayscale'  ? saturateMatrix(1 - v) : null;
    // d is a Uint8ClampedArray, so every write is clamped to 0-255 for us.
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      for (let k = 0; k < 3; k++) {
        d[i + k] = m ? m[k * 3] * r + m[k * 3 + 1] * g + m[k * 3 + 2] * b
          : name === 'contrast' ? (d[i + k] - 127.5) * v + 127.5
          : d[i + k] * v;                                   // brightness
      }
    }
  }
  function tint(ctx, frame, shiny, dark) {
    const filter = dark ? DARK_FILTER : shiny ? SHINY_FILTER : null;
    if (!filter) return frame;
    if (HAS_FILTER) { ctx.filter = filter; return frame; }
    let made = _tintCache.get(frame);
    if (!made) _tintCache.set(frame, made = {});
    if (!made[filter]) {
      const c = document.createElement('canvas');
      c.width  = frame.width;
      c.height = frame.height;
      const cctx = c.getContext('2d');
      cctx.drawImage(frame, 0, 0);
      const px = cctx.getImageData(0, 0, c.width, c.height);
      for (const [, name, v] of filter.matchAll(/([a-z-]+)\(([\d.]+)/g)) tintPixels(px.data, name, +v);
      cctx.putImageData(px, 0, 0);
      made[filter] = c;
    }
    return made[filter];
  }

  // ── Display size from native sprite resolution ─────────────
  // The roster is drawn at 32, 36, 48 and 64 px per frame, and that native
  // resolution IS how each creature's size is encoded — a 32px Bluble is
  // meant to read as half a 64px Guacamonger. Every screen derives its
  // on-screen size from this one rule so that relationship holds
  // everywhere.
  //
  // Two earlier approaches both destroyed it, in opposite directions:
  // a flat display size made every mon identical, and `min(srcW * 3, cap)`
  // flattened only the top end (48px and 64px mons both pinned to the cap)
  // while leaving 32px ones small — which is what made the sizing look
  // arbitrary rather than simply uniform.
  //
  // `boxPx` is the room available for the LARGEST mon in the roster;
  // everything else scales down from there in proportion to its native
  // width. Change NATIVE_MAX only if art larger than 64px is added.
  const NATIVE_MAX = 64;
  // 1 = true proportion (a 32px mon renders at half a 64px one). Lower it to
  // compress the spread if the smallest mons end up reading too small —
  // 0.6 would put 32px at ~66% of 64px instead of 50%. Single knob: every
  // screen sizes its mons through displaySize().
  const SIZE_CURVE = 1;
  // Grid cards (My Mons, Pomodex) flatten the spread instead, the way a
  // Pokédex list does: every mon nearly fills its tile, bigger ones only a
  // little bigger. 32px lands at ~79% of 64px.
  const CARD_SIZE_CURVE = 0.35;
  function displaySize(srcW, boxPx, curve = SIZE_CURVE) {
    return Math.round(boxPx * Math.pow(srcW / NATIVE_MAX, curve));
  }

  // Native per-frame width of a mon's sprite, or null if it isn't loaded yet.
  function nativeFrameW(mon, shiny = false) {
    const src = shiny ? (mon.shinySprite || mon.sprite) : mon.sprite;
    if (!src) return null;
    const img = getImage(src);
    if (!img.complete || img.naturalWidth === 0) return null;
    const frames = mon.spriteFrames || 1;
    return mon.spriteAxis === 'y' ? img.naturalWidth : img.naturalWidth / frames;
  }

  // ── Where the art actually starts inside its frame ─────────
  // Sprite frames are not tightly cropped: most creatures sit low in their
  // frame with transparent rows above them, and how many varies per sprite.
  //
  // Both screens used to hang the floating caption off the sprite BOX top —
  // the top edge of the square the frame is drawn into — which silently
  // assumes every head touches that edge. It does not, so the gap you saw
  // was the intended gap PLUS that sprite's own padding, and ranged from
  // 6.6px on Guacamonger (16 transparent rows) to 43.9px on Marinaro (104).
  // Same code, same intent, wildly different result per mon.
  //
  // This measures the first row of frame 0 that has any opaque pixel and
  // returns it as a fraction of the frame's height, which is also its
  // fraction of the drawn square. Callers add `fraction * size` to the box
  // top to get the real top of the creature.
  //
  // Measured across every frame, taking the HIGHEST art of any of them, so the
  // caption can never be crossed by the art whichever frame is showing.
  //
  // 18 of the 20 sprites have their two frames vertically aligned, so the
  // frame choice changes nothing for them. Marinaro is the exception: its
  // blink frame adds steam wisps 9 source rows above the pot lid, and the
  // blink is drawn for 450ms out of every 3450ms. Measuring only the resting
  // frame gave it the same 10px gap as everything else and then let the steam
  // cross the caption by 12px during each flash — a 13px caption with the
  // steam straight through it. Clearing the tallest frame is the only option
  // that never collides; the cost is that Marinaro's gap to its lid reads
  // wider than the rest while the steam is not drawn.
  //
  // The real fix for that one mon is in its art: if frame 0's steam were
  // dropped, or added to frame 1 as well, its caption would line up with the
  // rest of the roster automatically and nothing here would need changing.
  // Both edges come off one scan, cached per sprite: the caption needs the top
  // and the two stages need the bottom, and neither wants to walk a sprite
  // sheet twice. `bottom` is the row AFTER the lowest opaque one, so it reads
  // as a fraction of the frame the same way `top` does — 1 means the art runs
  // to the bottom edge, 0.9 means a tenth of the frame below it is empty.
  const _artRows = {};
  const FULL_ROWS = { top: 0, bottom: 1 };  // art fills the frame: the pre-measurement default

  function artRowsFor(src, frames = 1, axis = 'x') {
    if (!src) return FULL_ROWS;
    if (src in _artRows) return _artRows[src];

    const img = getImage(src);
    if (!img.complete || img.naturalWidth === 0) return FULL_ROWS;  // measure once loaded

    const srcW = axis === 'y' ? img.naturalWidth  : img.naturalWidth / frames;
    const srcH = axis === 'y' ? img.naturalHeight / frames : img.naturalHeight;
    if (!(srcW > 0) || !(srcH > 0)) return FULL_ROWS;

    let rows = FULL_ROWS;
    try {
      const probe = document.createElement('canvas');
      probe.width = srcW; probe.height = srcH;
      const pctx = probe.getContext('2d', { willReadFrequently: true });
      pctx.imageSmoothingEnabled = false;

      let first = srcH, last = -1;
      for (let f = 0; f < frames; f++) {
        pctx.clearRect(0, 0, srcW, srcH);
        const sx = axis === 'y' ? 0 : f * srcW;
        const sy = axis === 'y' ? f * srcH : 0;
        pctx.drawImage(img, sx, sy, srcW, srcH, 0, 0, srcW, srcH);
        const data = pctx.getImageData(0, 0, srcW, srcH).data;
        for (let y = 0; y < srcH; y++) {
          let opaque = false;
          for (let x = 0; x < srcW; x++) {
            // 16, not 0: a few sprites carry faint anti-aliased fringe rows
            // that are invisible on screen but would read as the art's edge.
            if (data[(y * srcW + x) * 4 + 3] > 16) { opaque = true; break; }
          }
          if (opaque) { if (y < first) first = y; if (y > last) last = y; }
        }
      }
      if (last >= first) rows = { top: first / srcH, bottom: (last + 1) / srcH };
    } catch (e) {
      // getImageData throws on a tainted canvas, which is what happens if the
      // app is opened over file:// rather than served. Cache the failure and
      // fall back to frame-edge behaviour rather than retrying per frame.
      rows = FULL_ROWS;
    }
    _artRows[src] = rows;
    return rows;
  }

  // Takes an already-resolved src plus its sheet layout. CompanionCanvas holds
  // a flattened SPRITE descriptor rather than a mon object, so it calls these
  // directly; the artTopFraction/artBottomFraction wrappers below are for
  // callers that do have a mon.
  function artTopFractionFor(src, frames = 1, axis = 'x') {
    const t = artRowsFor(src, frames, axis).top;
    // 0 for art that already touches the frame top, and for anything that
    // could not be measured — both mean "no padding to correct for".
    return t > 0 && t < 1 ? t : 0;
  }

  function artBottomFractionFor(src, frames = 1, axis = 'x') {
    return artRowsFor(src, frames, axis).bottom;
  }

  function artTopFraction(mon, shiny = false) {
    if (!mon) return 0;
    return artTopFractionFor(
      shiny ? (mon.shinySprite || mon.sprite) : mon.sprite,
      mon.spriteFrames || 1,
      mon.spriteAxis || 'x');
  }

  function artBottomFraction(mon, shiny = false) {
    if (!mon) return 1;
    return artBottomFractionFor(
      shiny ? (mon.shinySprite || mon.sprite) : mon.sprite,
      mon.spriteFrames || 1,
      mon.spriteAxis || 'x');
  }

  // Draw scale that lands a mon at its proportional display size within a
  // box sized for the largest mon. Falls back to desiredScale pre-load.
  function sizeScale(mon, boxPx, desiredScale = 1, shiny = false) {
    const srcW = nativeFrameW(mon, shiny);
    if (srcW === null) return desiredScale;
    return displaySize(srcW, boxPx) / (srcW * 3);
  }

  // Returns the draw scale capped so the sprite fits within maxPx (width or
  // height). Kept for callers that genuinely want "as big as will fit"; for
  // drawing a mon use sizeScale() instead, which preserves the size
  // relationship between mons. Capping is what made a 48px and a 64px mon
  // render identically — both pinned to the cap.
  // Falls back to desiredScale if the image isn't loaded yet.
  function fitScale(mon, maxPx, desiredScale = 1, shiny = false) {
    const src = shiny ? (mon.shinySprite || mon.sprite) : mon.sprite;
    if (!src) return desiredScale;
    const img = getImage(src);
    if (!img.complete || img.naturalWidth === 0) return desiredScale;
    const frames = mon.spriteFrames || 1;
    const srcW   = mon.spriteAxis === 'y' ? img.naturalWidth : img.naturalWidth / frames;
    return Math.min(desiredScale, maxPx / (srcW * 3));
  }

  // Pre-warm the cache for a mon so its image is ready before first draw.
  function preload(mon) {
    if (mon.sprite)      getImage(mon.sprite);
    if (mon.shinySprite) getImage(mon.shinySprite);
  }

  // Preload all sprites for an array of mons (including evolutions).
  // Calls onAllLoaded once every pending image has finished loading. If nothing
  // is loading but some sprites have FAILED, calls it when the next of those
  // comes good (see scheduleRetry); callers redraw and call this again, which
  // picks up whatever is still missing.
  const _awaitingRetry = new Set();   // callbacks already waiting on a retry
  function preloadAll(mons, onAllLoaded) {
    const pending = [];
    const broken  = [];
    // Each sprite once. The Pomodex list names every evolution several times
    // over, and addEventListener ignores a repeat of the same listener, so
    // duplicates made pending.length a count `done` could never reach: the
    // callback never ran and slow sprites stayed blank.
    const seen = new Set();
    function track(src) {
      if (!src || seen.has(src)) return;
      seen.add(src);
      const img = getImage(src);
      if (!img.complete) pending.push(img);
      else if (isBroken(img)) broken.push(img);
    }
    for (const mon of mons) {
      track(mon.sprite);
      track(mon.shinySprite);
      if (mon.evolutions) {
        for (const evo of mon.evolutions) { track(evo.sprite); track(evo.shinySprite); }
      }
    }
    if (!pending.length) {
      if (!broken.length || _awaitingRetry.has(onAllLoaded)) return;
      _awaitingRetry.add(onAllLoaded);
      const onBack = () => {
        for (const img of broken) img.removeEventListener('load', onBack);
        _awaitingRetry.delete(onAllLoaded);
        onAllLoaded();
      };
      for (const img of broken) img.addEventListener('load', onBack);
      return;
    }
    let done = 0;
    const bump = () => { if (++done === pending.length) onAllLoaded(); };
    for (const img of pending) {
      // once:true listeners never stack across repeated preloadAll calls;
      // count errors too so a broken sprite can't stall the callback forever
      img.addEventListener('load',  bump, { once: true });
      img.addEventListener('error', bump, { once: true });
    }
  }

  // ── PNG path: draw image centred at (cx, cy) ────────────
  // frameAxis 'x': frames laid out horizontally (default).
  // frameAxis 'y': frames laid out vertically (top=frame 0, bottom=frame 1…).
  // blinkMode: hold frame 1 (open) for blinkInterval ms, flash frame 0 (blink) for blinkDuration ms.
  function drawPng(ctx, src, cx, cy, {
    scale = 1, xOffset = 0, alpha = 1,
    frames = 1, fps = 8,
    frameAxis = 'x',
    blinkMode = false, blinkInterval = 3000, blinkDuration = 150,
    shiny = false, dark = false,
  } = {}) {
    const img = getImage(src);
    if (!img.complete || img.naturalWidth === 0) return false; // not ready yet

    let frameIndex;
    if (blinkMode && frames === 2) {
      const t = Date.now() % (blinkInterval + blinkDuration);
      frameIndex = t < blinkDuration ? 0 : 1; // 0=blink(top), 1=open(bottom)
    } else {
      frameIndex = frames > 1 ? Math.floor(Date.now() / (1000 / fps)) % frames : 0;
    }

    // Derive source rect — image dimensions tell us true frame size so any
    // export resolution works; destination is always scaled to a square.
    let srcX, srcY, srcW, srcH;
    if (frameAxis === 'y') {
      srcW = img.naturalWidth;
      srcH = img.naturalHeight / frames;
      srcX = 0;
      srcY = frameIndex * srcH;
    } else {
      srcW = img.naturalWidth / frames;
      srcH = img.naturalHeight;
      srcX = frameIndex * srcW;
      srcY = 0;
    }

    // Pixel density = 3 screen px per source px — size grows with sprite canvas.
    const size = srcW * 3 * scale;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false; // keep pixel art crisp when scaled
    ctx.drawImage(
      tint(ctx, frameCanvas(img, src, srcX, srcY, srcW, srcH), shiny, dark), // source: this frame alone
      Math.round(cx - size / 2 + xOffset), Math.round(cy - size / 2), // dest position
      Math.round(size), Math.round(size)                          // dest size
    );
    ctx.restore();
    return true;
  }

  // ── Shiny sparkle — animated twinkling crosses around the mon ──
  // spriteSize: logical px of the sprite (used to place stars relative to edges)
  function drawSparkle(ctx, cx, cy, scale, spriteSize = 48) {
    const hw = spriteSize * scale / 2;
    const t  = Date.now() / 600;
    const stars = [
      { dx:  hw * 0.9,  dy: -hw * 1.15, sz: 2.5 * scale, color: '#fff',    phase: 0   },
      { dx: -hw * 0.85, dy: -hw * 0.65, sz: 2   * scale, color: '#ffe566', phase: 1.3 },
      { dx:  hw * 1.15, dy:  hw * 0.1,  sz: 1.5 * scale, color: '#fff',    phase: 0.7 },
      { dx: -hw * 0.2,  dy: -hw * 1.35, sz: 1.5 * scale, color: '#ffe566', phase: 2.0 },
    ];
    ctx.save();
    for (const s of stars) {
      const pulse = (Math.sin(t * Math.PI * 2 + s.phase * Math.PI) + 1) / 2;
      if (pulse < 0.05) continue;
      ctx.globalAlpha = pulse * 0.95;
      ctx.fillStyle   = s.color;
      const sx = Math.round(cx + s.dx);
      const sy = Math.round(cy + s.dy);
      const w  = Math.max(1, Math.round(s.sz));
      const h  = Math.max(2, Math.round(s.sz * 2.5));
      ctx.fillRect(sx - Math.round(w / 2), sy - Math.round(h / 2), w, h); // vertical bar
      ctx.fillRect(sx - Math.round(h / 2), sy - Math.round(w / 2), h, w); // horizontal bar
    }
    ctx.restore();
  }

  // Draw a mon centred on (cx, cy) into an already-obtained ctx.
  // Uses PNG sprite if mon.sprite (or mon.shinySprite when shiny) is set
  // and the image has loaded; draws nothing otherwise. Never a stand-in: the
  // old block-art creature that used to fill in looked like a different mon
  // (removed 2026-12-15). Callers redraw when the sprite lands (preloadAll).
  function drawOnCtx(ctx, mon, cx, cy, { scale = 1, xOffset = 0, alpha = 1, shiny = false, dark = false } = {}) {
    // Dark variant reuses the normal PNG and darkens it via canvas filter (no separate sprite).
    const spriteSrc = (shiny && !dark) ? (mon.shinySprite || mon.sprite) : mon.sprite;

    if (!spriteSrc) return;
    // Derive display size from actual frame width × pixel density (3 px per sprite px).
    const _img    = getImage(spriteSrc);
    const _frames = mon.spriteFrames || 1;
    const _srcW   = (_img.complete && _img.naturalWidth > 0)
      ? (mon.spriteAxis === 'y' ? _img.naturalWidth : _img.naturalWidth / _frames)
      : 32;
    const pw = _srcW * 3 * scale;

    const drew = drawPng(ctx, spriteSrc, cx, cy, {
      scale, xOffset, alpha, shiny, dark,
      frames:        mon.spriteFrames    || 1,
      fps:           mon.spriteFps       || 8,
      frameAxis:     mon.spriteAxis      || 'x',
      blinkMode:     mon.spriteBlinkMode || false,
      blinkInterval: mon.blinkInterval   || 3000,
      blinkDuration: mon.blinkDuration   || 150,
    });
    if (drew && shiny) drawSparkle(ctx, cx + xOffset, cy, scale, pw);
  }

  // Convenience: clear a canvas and draw a mon centred in it.
  // fit (0–1): the fraction of the canvas the LARGEST mon in the roster
  // fills; every other mon scales down from that in proportion to its
  // native sprite width (see displaySize). This used to size every mon to
  // the same `canvas * fit`, which made a 32px mon and a 64px one identical
  // in the collection grids — the place the flattening was most obvious,
  // since the cards sit side by side. Overrides scale for PNG mons.
  // floor (canvas px, optional): stand the mon on a line that far above the
  // canvas bottom instead of centring it. Its lowest opaque row (the feet,
  // measured by artBottomFraction) lands on the line, whatever transparent
  // padding the sprite has below it. The collection cards use this so every
  // mon stands on its shadow.
  function draw(canvas, mon, { scale = 1, shiny = false, dark = false, fit = null, curve = SIZE_CURVE, floor = null } = {}) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let drawScale = scale;
    let srcW = null;
    const spriteSrc = (shiny && !dark) ? (mon.shinySprite || mon.sprite) : mon.sprite;
    if (spriteSrc) {
      const img = getImage(spriteSrc);
      if (img.complete && img.naturalWidth > 0) {
        const frames = mon.spriteFrames || 1;
        srcW = mon.spriteAxis === 'y' ? img.naturalWidth : img.naturalWidth / frames;
        if (fit !== null) {
          const boxPx = Math.min(canvas.width, canvas.height) * fit;
          drawScale = displaySize(srcW, boxPx, curve) / (srcW * 3);
        }
      }
    }
    let cy = canvas.height / 2;
    if (floor !== null && srcW !== null) {
      const box = srcW * 3 * drawScale;
      cy = canvas.height - floor - box * (artBottomFraction(mon, shiny && !dark) - 0.5);
    }
    drawOnCtx(ctx, mon, canvas.width / 2, cy, { scale: drawScale, shiny, dark });
  }

  return { drawOnCtx, draw, getImage, frameCanvas, tint, preload, preloadAll, fitScale, drawSparkle,
           CARD_SIZE_CURVE,
           artTopFraction, artTopFractionFor,
           artBottomFraction, artBottomFractionFor,
           displaySize, nativeFrameW, sizeScale };
})();

// ── Companion idle animation ───────────────────────────────
const CompanionCanvas = (() => {
  const CANVAS_SIZE = 200; // logical px (canvas element attribute)
  // Room a 64px mon fills on this stage; every smaller mon scales down from
  // it in proportion (see MonSprite.displaySize). 176 is the ceiling here:
  // the stage bottom-anchors at GROUND_Y 192 with a 16px top margin, so
  // anything larger stops touching the ground and starts sinking through it.
  const MON_BOX = 176;

  // Height of the idle bob, in canvas units. Named because the bob and the
  // squash riding on it both have to key off the same number, or the two drift
  // out of phase and the mon flattens somewhere other than the bottom of its
  // travel.
  const BOB_PX = 6;

  // How much the mon squashes at the bottom of the bob and stretches at the
  // top, as a fraction. Deliberately small: enough that the mon reads as
  // something soft that settles, not so much that a 32px sprite visibly
  // shears. The original version of this effect was several times stronger
  // and read as the mon being inflated; 0.025 was still a touch much, so it
  // is halved again from there.
  const SQUISH = 0.0125;

  const SPRITE = {
    noMon:      true,    // true until setMon() is called; suppresses all drawing
    spriteSrc:     null,   // set by setMon() when mon has a PNG sprite
    shiny:         false,
    dark:          false, // very rare darkened variant
    frames:        1,     // sprite sheet frame count
    fps:           8,     // animation speed (uniform cycling)
    frameAxis:     'x',   // 'x' = horizontal sheet, 'y' = vertical sheet
    blinkMode:     false, // hold frame 1 (open), briefly flash frame 0 (blink)
    blinkInterval: 3000,  // ms eyes stay open
    blinkDuration: 150,   // ms blink lasts
  };

  const clock = frameClock();

  // Bob animation state
  const state = {
    y:         0,      // current vertical offset
    vy:        0,      // velocity
    squishY:   1,      // vertical scale for squash/stretch
    squishX:   1,      // horizontal scale
    frame:     0,      // bob clock, in 60fps frames (see frameClock)
  };

  let canvas, ctx, rafId, nameEl, areaEl;

  // Blank space kept clear above the mon, in canvas units, so the LV badge,
  // the XP bar and the floating name have somewhere to live. drawSprite() caps
  // the mon's drawn size against it.
  //
  // MEASURED, not tuned per breakpoint. The furniture above the mon is a fixed
  // pixel height (a badge, a bar, one or two lines of caption) while the canvas
  // it has to clear is drawn at anything from 148px to 269px, so the same
  // reserve is worth a different amount of room at every size — and the caption
  // wraps to a second line at narrow widths, which moves the target again. Hand
  // numbers held for the viewport they were measured at and failed either side
  // of it; asking the DOM where the badge and bar actually ended up is right
  // everywhere by construction.
  //
  // The guard rails only count when they genuinely sit over the mon's column.
  // On desktop the readout is off to the panel's left and the mon has the whole
  // top of the stage to itself — the overlap test comes back false there, the
  // measurement contributes nothing, and the reserve stays at the 16 the CSS
  // sets, which is exactly the sizing this canvas has always had.
  //
  // Cached because drawSprite() runs every frame and getBoundingClientRect
  // forces layout — refreshed only when something that feeds it can change.
  const GROUND_Y   = 192;  // all mons bottom-anchor here (canvas units)
  // Floor on the mon's own size (canvas units) so a tall stack of furniture on
  // a small phone can't shrink it away to nothing. 64 is a quarter of the
  // canvas height; below that the art stops reading as a creature.
  const MIN_MON_SIZE = 64;
  let _topReserve = 16;
  function readTopReserve() {
    if (!canvas) return;
    const v = parseFloat(getComputedStyle(canvas).getPropertyValue('--mon-top-reserve'));
    let units = Number.isFinite(v) ? v : 16;

    const cRect = canvas.getBoundingClientRect();
    if (cRect.height > 0 && nameEl) {
      // Room for the caption, unconditionally — not only when the LV badge
      // and XP bar sit over the stage. Without this the largest mons hit the
      // size cap (GROUND_Y - 16 = 176) with their heads so close to the top
      // of the canvas that the caption's computed position went ABOVE it and
      // was clamped to the canvas top, collapsing the gap to ~7px while
      // every smaller mon got ~11px. Mirrors the GAP formula in layoutName().
      // Only mons that would actually overrun are affected; everything under
      // the cap keeps its proportional size.
      const capPx = nameEl.offsetHeight + Math.max(8, cRect.height * 0.06);
      units = Math.max(units, capPx / cRect.height * CANVAS_SIZE);

      let lowest = 0;
      for (const g of [document.getElementById('btn-companion-level'),
                       document.querySelector('.companion-meta .xp-frame')]) {
        if (!g) continue;
        const r = g.getBoundingClientRect();
        if (r.right > cRect.left + 8 && r.left < cRect.right - 8) lowest = Math.max(lowest, r.bottom);
      }
      if (lowest > 0) {
        // Room for the lowest guard rail, the caption under it, and a little air.
        const needPx = (lowest - cRect.top) + nameEl.offsetHeight + 12;
        units = Math.max(units, needPx / cRect.height * CANVAS_SIZE);
      }
    }
    _topReserve = Math.min(units, GROUND_Y - MIN_MON_SIZE);
    _lastNameH  = nameEl ? nameEl.offsetHeight : 0;
  }
  // A longer name wraps to a second line and needs another line's worth of
  // room, so the caption's own height is an input to the reserve. tick()
  // watches it rather than re-measuring everything every frame.
  let _lastNameH = 0;

  // Name size relative to the drawn mon. Ratio is the desktop pairing this
  // layout has always used: a 224px canvas captioned at 16px.
  const NAME_PER_CANVAS = 16 / 224;
  const nameFit = {};

  // ── Caption placement ──────────────────────────────────
  // Where the floating name sits, and how big it is, depends on the canvas
  // box, the LV badge and XP bar boxes, the caption's own height and the
  // sprite's head position. All of that is measured off the DOM — and none
  // of it changes from one frame to the next.
  //
  // tick() used to re-derive the lot 60 times a second: eight-odd layout
  // reads, a write to .top, then another read straight after it. Reading a
  // geometry property after writing a layout-affecting one forces the browser
  // to recompute layout synchronously, so the whole measure-move-measure
  // sequence ran, uninterruptible, on every frame for the length of a
  // session. Now it runs when an input actually changes and tick() is left
  // with the transform, which the compositor handles without layout at all.
  //
  // Invalidated by: init, setMon, clearMon, a resize, the pixel font landing,
  // and — caught by the cheap comparisons in tick(), none of which touch
  // layout — a new caption string, a new head position, or app.js showing or
  // hiding .companion-meta.
  let _nameDirty      = true;
  let _namePlaceholder = false;
  let _lastNameText   = null;
  let _lastHeadY      = null;
  let _lastMetaVis    = null;
  let metaEl          = null;

  function invalidateName() { _nameDirty = true; }

  function layoutName() {
    if (!nameEl || !canvas) return;

    // A display:none screen has no layout: every box measures 0, every rect
    // is zeroes. Computing here would derive a position from nothing — it
    // lands at top:0 — and then cache it, and because none of the inputs
    // tick() watches change on the way back, it would never be recomputed.
    //
    // That is exactly what happened: equipping a companion happens FROM the
    // My Mons screen, so the timer screen is hidden at the moment setMon()
    // invalidates the caption. Returning to the timer showed the name pinned
    // to the top of the stage. Before this function existed the same work ran
    // every frame, so it healed itself on the first visible frame and the bug
    // could not exist.
    //
    // Deliberately does NOT clear _nameDirty: staying dirty is what makes
    // tick() retry on a frame where the canvas actually has a box.
    if (!(canvas.offsetHeight > 0) || !(canvas.offsetWidth > 0)) return;

    _nameDirty = false;

    // ── Size the caption BEFORE measuring it ──
    // sizeMonName sets the font size, which decides the caption's height —
    // and that height is an input to its own position, since the caption's
    // BOTTOM is what sits GAP above the mon. Sizing afterwards, as this used
    // to, computed the position from the PREVIOUS caption's height and landed
    // 3px out. It corrected only if some later invalidation happened to fire,
    // and whether one did depended on how you got here: switching mons with
    // the timer on screen got a second pass and looked right, equipping from
    // My Mons got a single pass and stayed wrong. Sizing first makes it
    // single-pass and identical on every path.
    //
    // No feedback loop: sizeMonName's inputs are the canvas and panel widths
    // and the text, none of which this function touches.
    // --mon-name-scale lets the phone tier take the caption down a step
    // without changing the desktop ratio. Read here rather than in the render
    // loop: this function only runs when something already invalidated the
    // caption, so it costs one style read per change, not one per frame.
    const nameScale = parseFloat(
      getComputedStyle(areaEl).getPropertyValue('--mon-name-scale')) || 1;
    sizeMonName(nameEl, canvas.offsetWidth * NAME_PER_CANVAS * nameScale,
                areaEl, nameFit);
    const capH = nameEl.offsetHeight;
    // A caption that changed height changes the room left for the mon.
    if (capH !== _lastNameH) readTopReserve();

    // Measured against the canvas's own box rather than the stage's.
    // The two coincide everywhere except on a phone, where style-v3.css
    // draws the canvas larger than the stage it sits in (and offset above
    // it) so the mon can be bigger without the panel growing — a stage
    // percentage there would put the name somewhere on the mon's face.
    //
    // The caption's BOTTOM sits GAP above the sprite-box top, so the space
    // you actually see between the text and the mon is what GAP says it is.
    // This used to place the caption's top at a flat 14% of the canvas above
    // the mon, which quietly assumed the caption was small relative to the
    // canvas. On a short phone the canvas is 148px, 14% of it is 21px, and
    // the caption is 15px tall — leaving 6px, then nothing, then a negative
    // gap as soon as anything shifted. GAP is mostly proportional so the
    // desktop spacing is unchanged, with a floor for the small canvases.
    //
    // It's also floored so it can't ride up into the LV pill / XP bar — but
    // only when those actually sit over the sprite column. On desktop
    // .companion-meta is pushed right out to the panel's left, clear of
    // the mon, so a big mon's head has the whole top of the stage free
    // and the caption should use it instead of being pinned onto the
    // mon's forehead. Reserving the row's full height unconditionally
    // (the old rule) is what made medium/large companions look cramped.
    // Measure the real overlap of the two guard rails — the LV badge and
    // the XP bar — against the canvas, and only floor when they cross it
    // (which they do on a phone, where the row is drawn over the stage).
    const headFrac = (state.headY || 96) / CANVAS_SIZE;
    const GAP = Math.max(8, canvas.offsetHeight * 0.06);
    if (!metaEl) metaEl = document.querySelector('.companion-meta');
    const metaShown = metaEl && getComputedStyle(metaEl).visibility !== 'hidden';
    let topPx = canvas.offsetTop + headFrac * canvas.offsetHeight
                - capH - GAP;
    if (metaShown) {
      const parentTop = nameEl.offsetParent
        ? nameEl.offsetParent.getBoundingClientRect().top : 0;
      const cRect = canvas.getBoundingClientRect();
      for (const g of [document.getElementById('btn-companion-level'),
                       metaEl.querySelector('.xp-frame')]) {
        if (!g) continue;
        const r = g.getBoundingClientRect();
        if (r.right > cRect.left + 8 && r.left < cRect.right - 8) {
          topPx = Math.max(topPx, r.bottom - parentTop + 4);
        }
      }
    }
    // Upper bound is the canvas's own top edge, not the stage's. On a phone
    // the canvas is drawn taller than the stage and offset above it, so a
    // big mon's head genuinely starts above the stage — clamping to the
    // stage (the old `Math.max(2, ...)`) shoved the caption back down onto
    // that head. It resolves to 0 wherever canvas and stage coincide, which
    // is everywhere except the phone tiers. The LV/XP floor below is what
    // stops the caption riding up into the readout.
    nameEl.style.top = `${Math.max(canvas.offsetTop, topPx)}px`;

    _lastNameText = nameEl.textContent;
    _lastHeadY    = state.headY;
    _lastMetaVis  = metaEl ? metaEl.style.visibility : null;
  }

  // ── draw the companion sprite ───────────────────────────
  // Bob + squish via canvas transforms. Draws nothing until the PNG is in;
  // the tick redraws every frame, so it appears the moment it lands.
  // Origin (0,0) = top-left of canvas.
  function drawSprite(bobY, sqX, sqY) {
    const cx = CANVAS_SIZE / 2;
    // GROUND_Y (module scope) is the line all mons bottom-anchor to, whatever
    // their display size — readTopReserve() measures against the same line.

    if (SPRITE.spriteSrc) {
      const img = MonSprite.getImage(SPRITE.spriteSrc);
      if (img.complete && img.naturalWidth > 0) {
        let frameIndex;
        if (SPRITE.blinkMode && SPRITE.frames === 2) {
          const t = Date.now() % (SPRITE.blinkInterval + SPRITE.blinkDuration);
          frameIndex = t < SPRITE.blinkDuration ? 0 : 1;
        } else {
          frameIndex = SPRITE.frames > 1
            ? Math.floor(Date.now() / (1000 / SPRITE.fps)) % SPRITE.frames
            : 0;
        }
        let srcX, srcY, srcW, srcH;
        if (SPRITE.frameAxis === 'y') {
          srcW = img.naturalWidth;
          srcH = img.naturalHeight / SPRITE.frames;
          srcX = 0;
          srcY = frameIndex * srcH;
        } else {
          srcW = img.naturalWidth / SPRITE.frames;
          srcH = img.naturalHeight;
          srcX = frameIndex * srcW;
          srcY = 0;
        }
        // Proportional to the sprite's native resolution (see displaySize):
        // MON_BOX is the room for a 64px mon, so 48px -> 132, 36px -> 99 and
        // 32px -> 88. This used to be a flat 160 for every mon, which made
        // a 32px starter exactly as large as a 64px final evolution.
        // Clamped so the sprite box's top can never rise above the reserved
        // band at the top of the canvas. Mons bottom-anchor at GROUND_Y, so
        // the top is GROUND_Y - size, and the largest size that respects a
        // reserve of R is GROUND_Y - R.
        //
        // On desktop R is 16, which yields exactly MON_BOX (176) — the value
        // the old clamp already implied, so nothing there changes. On a phone
        // readTopReserve() measures it much higher: the panel there also has to
        // hold the LV badge, the XP bar and the mon's name, and a 176-unit mon
        // left no room for any of them — the caption ended up printed across a
        // big mon's chest and the badge sat over its head. Only the mons that
        // would actually overrun are affected; everything smaller than the cap
        // keeps its proportional size.
        const size = Math.min(MonSprite.displaySize(srcW, MON_BOX),
                              GROUND_Y - _topReserve);
        // GROUND_Y is where the mon's FEET go, not where its frame ends. The
        // frame used to be what was bottom-anchored, which quietly handed each
        // mon a different standing height: a sprite with empty rows under the
        // art floated by exactly that much, from 0 units for Pitapal (art to
        // the frame edge) to 22 for Chillcone. Anchoring the measured art
        // bottom puts every mon's feet on one line, and leaves the sprites
        // that already fill their frame exactly where they were.
        const artBottom = MonSprite.artBottomFractionFor(
          SPRITE.spriteSrc, SPRITE.frames, SPRITE.frameAxis);
        const cy   = GROUND_Y + size / 2 - artBottom * size;
        // The real top of the creature, not the top of its frame: sprites are
        // not tightly cropped, so the box top is the art top PLUS however
        // many transparent rows that particular sprite happens to carry. That
        // padding was being added to the caption's gap, which is why the gap
        // ranged from 7px to 44px across the roster instead of being one
        // distance. artTopFraction() measures it; see its own note.
        const artTop = MonSprite.artTopFractionFor(
          SPRITE.spriteSrc, SPRITE.frames, SPRITE.frameAxis);
        state.headY = cy - size / 2 + artTop * size;
        // Sprite with bob + squish, slicing the correct frame
        ctx.save();
        ctx.translate(cx, cy + bobY);
        ctx.scale(sqX, sqY);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(MonSprite.tint(ctx, MonSprite.frameCanvas(img, SPRITE.spriteSrc, srcX, srcY, srcW, srcH),
                                     SPRITE.shiny, SPRITE.dark),
                      Math.round(-size / 2), Math.round(-size / 2), size, size);
        ctx.restore();
        if (SPRITE.shiny && !SPRITE.dark) MonSprite.drawSparkle(ctx, cx, cy + bobY, 1, size);
        return;
      }
    }

  }

  // ── animation tick ─────────────────────────────────────
  function tick(now) {
    state.frame += clock.step(now);

    // --- Sinusoidal bob (matches the encounter/catch screen), with a light
    // squash and stretch riding on it: widest and flattest at the bottom of
    // the travel, tallest and narrowest at the top. b runs +1 (low) to -1
    // (high), so both scales key off the same number the bob does and can
    // never drift out of phase with it. ---
    const b = Math.sin(state.frame / 22) * bobAmount();
    state.y = b * BOB_PX;
    state.squishY = 1 - SQUISH * b;
    state.squishX = 1 + SQUISH * b;

    // Name floats just above the mon's head (tracks sprite size) and bobs in
    // sync. Only the bob is per-frame work now — see layoutName().
    if (nameEl) {
      if (SPRITE.noMon) {
        // Empty state: there is no head to track, and state.headY holds a stale
        // fallback that lands the text on top of the "?" placeholder. Clear the
        // inline styles so the stylesheet (.companion-name.is-prompt) places it.
        // Once, not every frame: these are writes, and a write to .top dirties
        // layout even when it sets the same empty string back.
        if (!_namePlaceholder) {
          nameEl.style.top = '';
          nameEl.style.transform = '';
          nameEl.style.fontSize = '';
          nameFit.key = null;
          _namePlaceholder = true;
          _lastNameText = null;
        }
      } else {
        _namePlaceholder = false;
        if (_nameDirty
            || nameEl.textContent !== _lastNameText
            || state.headY !== _lastHeadY
            || (metaEl && metaEl.style.visibility !== _lastMetaVis)) {
          layoutName();
        }
        // The one thing that genuinely changes every frame. transform is
        // composited, so this does not invalidate layout.
        nameEl.style.transform = `translateY(${state.y.toFixed(1)}px)`;
      }
    }

    // --- Draw ---
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    if (SPRITE.noMon) { drawPlaceholderRotation(state.y); rafId = requestAnimationFrame(tick); return; }
    drawSprite(state.y, state.squishX, state.squishY);

    rafId = requestAnimationFrame(tick);
  }

  // ── Empty-state placeholder — no mon caught yet, so there's nothing to
  // draw for real. Instead of a static "?", cycle through every Pomomon's
  // silhouette — every entry in MONS *plus* every evolution stage, even the
  // ones that can't be caught yet — as a "who's out there" teaser. It
  // quick-fades from one to the next, bottom-anchored at the same GROUND_Y
  // real mons use so the rotation doesn't jump around vertically. ──
  // Halved from 700/150 to run the rotation at double speed. Both numbers
  // move together so the crossfade stays the same share of each species'
  // turn — halving only the hold would leave the fade covering 43% of it and
  // the teaser would read as a blur rather than a cycle.
  const SILHOUETTE_SHOW_MS = 550; // how long each species holds before swapping
  const SILHOUETTE_FADE_MS = 110;  // crossfade duration at the start of each swap

  let silhouettePool  = null; // lazy-built: MONS filtered to sprite-bearing entries
  let silhouetteIndex = -1;
  // The outgoing species itself, not its index: the pool is reshuffled between
  // passes, so an index kept across one would point at a different mon and the
  // crossfade would fade out something that was never on screen.
  let silhouettePrevMon = null;
  let silhouetteSwitchAt    = 0;
  let silhouetteFadeStartAt = 0;

  function ensureSilhouettePool() {
    if (silhouettePool && silhouettePool.length) return;
    if (typeof MONS === 'undefined') { silhouettePool = []; return; } // not loaded yet
    // Flatten the roster: each base mon, then each of its evolution stages
    // merged onto the base so every stage carries its own sprite fields.
    // Evolutions that aren't catchable yet are still previewed here.
    silhouettePool = [];
    for (const m of MONS) {
      if (m.sprite) silhouettePool.push(m);
      for (const evo of (m.evolutions || [])) {
        const stage = { ...m, ...evo };
        if (stage.sprite) silhouettePool.push(stage);
      }
    }
    shuffleSilhouettes();
    MonSprite.preloadAll(silhouettePool, () => {});
  }

  // Roster order walked the dex 1, 2, 3... and, worse, put each mon directly
  // next to its own evolutions — the teaser read as a list being recited
  // rather than a glimpse of what's out there. Fisher-Yates, reshuffled at the
  // end of every pass so the sequence doesn't visibly repeat either (a pass is
  // only ~10s at 350ms a species).
  function shuffleSilhouettes(avoid) {
    for (let i = silhouettePool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = silhouettePool[i]; silhouettePool[i] = silhouettePool[j]; silhouettePool[j] = t;
    }
    // A reshuffle can deal the species that's still on screen back into first
    // place, which would read as the rotation having stalled. Swap it away.
    if (avoid && silhouettePool.length > 1 && silhouettePool[0] === avoid) {
      const j = 1 + Math.floor(Math.random() * (silhouettePool.length - 1));
      const t = silhouettePool[0]; silhouettePool[0] = silhouettePool[j]; silhouettePool[j] = t;
    }
  }

  // Draws one species as a flat silhouette traced from the sprite's alpha
  // shape. The drawImage's own colours don't matter here — 'source-in'
  // repaints only the pixels it just covered, i.e. exactly the sprite's
  // outline, with SILHOUETTE_COLOR. `alpha` drives the brief crossfade
  // between one species and the next.
  //
  // Colour and translucency mirror the Pomodex's uncaught tiles, which are
  // drawn normally and then given `brightness(0) opacity(.18)` in CSS
  // (buildDexCard, collection.js): pure black, 18% alpha. Keep the two in
  // step — they are the same idea in two places, and a player sees both.
  // There used to be a second copy of the sprite behind this one, offset 3px
  // and filled at 35% black, as a drop shadow. At full opacity that read as
  // depth; behind an 18% silhouette it would have been twice as dark as the
  // shape casting it, so it's gone rather than scaled down to nothing.
  const SILHOUETTE_COLOR = '#000';
  const SILHOUETTE_ALPHA = 0.18;
  function drawSilhouette(mon, bobY, alpha) {
    if (!mon || alpha <= 0) return;
    const img = MonSprite.getImage(mon.sprite);
    if (!img.complete || img.naturalWidth === 0) return; // still loading — skip this frame

    const frames = mon.spriteFrames || 1;
    const axis   = mon.spriteAxis || 'x';
    const frameIdx = frames > 1 ? frames - 1 : 0; // last frame = eyes-open on blink sheets
    let srcW, srcH, srcX, srcY;
    if (axis === 'y') {
      srcW = img.naturalWidth;
      srcH = img.naturalHeight / frames;
      srcX = 0; srcY = frameIdx * srcH;
    } else {
      srcW = img.naturalWidth / frames;
      srcH = img.naturalHeight;
      srcX = frameIdx * srcW; srcY = 0;
    }

    const GROUND_Y = 192; // matches drawSprite()'s real-mon anchor
    const cx   = CANVAS_SIZE / 2;
    const size = MonSprite.displaySize(srcW, MON_BOX); // same rule as drawSprite()
    const cy   = Math.max(size / 2 + 16, GROUND_Y - size / 2);
    const dx = Math.round(-size / 2), dy = Math.round(-size / 2);

    ctx.save();
    ctx.translate(cx, cy + bobY);
    ctx.imageSmoothingEnabled = false;

    // Stamp the shape at full opacity, then let the black fill carry the
    // alpha. 'source-in' multiplies source alpha by destination alpha, so
    // fading the fill alone gives exactly `alpha x SILHOUETTE_ALPHA` — fading
    // both layers (which is what setting globalAlpha before the drawImage
    // did) would square the crossfade instead.
    ctx.globalAlpha = 1;
    ctx.drawImage(MonSprite.frameCanvas(img, mon.sprite, srcX, srcY, srcW, srcH), dx, dy, size, size);
    ctx.globalCompositeOperation = 'source-in';
    ctx.globalAlpha = alpha * SILHOUETTE_ALPHA;
    ctx.fillStyle = SILHOUETTE_COLOR;
    ctx.fillRect(dx - 4, dy - 4, size + 8, size + 8);

    ctx.restore();
  }

  function drawPlaceholderRotation(bobY) {
    ensureSilhouettePool();
    if (!silhouettePool.length) return; // MONS not loaded yet — nothing to show

    const now = Date.now();
    if (now >= silhouetteSwitchAt) {
      silhouettePrevMon = silhouettePool[silhouetteIndex] || null;
      if (silhouetteIndex + 1 >= silhouettePool.length) {
        shuffleSilhouettes(silhouettePrevMon);   // new order for the next pass
        silhouetteIndex = 0;
      } else {
        silhouetteIndex++;
      }
      silhouetteSwitchAt    = now + SILHOUETTE_SHOW_MS;
      silhouetteFadeStartAt = now;
    }
    const fadeT = Math.min(1, (now - silhouetteFadeStartAt) / SILHOUETTE_FADE_MS);
    if (fadeT < 1 && silhouettePrevMon) {
      drawSilhouette(silhouettePrevMon, bobY, 1 - fadeT);
    }
    drawSilhouette(silhouettePool[silhouetteIndex], bobY, fadeT);
  }

  // ── public API ─────────────────────────────────────────
  // Re-skin the companion with a caught mon's colours/sprite (called by collection.js).
  function setMon(mon) {
    SPRITE.noMon      = false;
    SPRITE.shiny      = mon.shiny || false;
    SPRITE.dark       = mon.dark  || false;
    SPRITE.spriteSrc  = (mon.shiny && !mon.dark) ? (mon.shinySprite || mon.sprite || null)
                                                 : (mon.sprite || null);
    SPRITE.frames        = mon.spriteFrames    || 1;
    SPRITE.fps           = mon.spriteFps       || 8;
    SPRITE.frameAxis     = mon.spriteAxis      || 'x';
    SPRITE.blinkMode     = mon.spriteBlinkMode || false;
    SPRITE.blinkInterval = mon.blinkInterval   || 3000;
    SPRITE.blinkDuration = mon.blinkDuration   || 150;
    if (SPRITE.spriteSrc) MonSprite.preload(mon);
    // New mon, new caption: "COCOKID" and "GUACAMONGER" don't need the same
    // amount of room above the sprite, and the reserve is measured off it.
    readTopReserve();
    invalidateName();
  }

  function init(canvasEl) {
    canvas = canvasEl;
    ctx    = canvas.getContext('2d');
    nameEl = document.getElementById('companion-name');
    areaEl = canvas.closest('.companion-area');

    // HiDPI / retina support: scale the drawing buffer by devicePixelRatio
    // so sprites stay crisp on high-density screens. CSS size stays at 160px
    // (set via HTML attribute or stylesheet); we only grow the buffer here.
    const dpr = window.devicePixelRatio || 1;
    if (dpr !== 1) {
      canvas.width  = CANVAS_SIZE * dpr;
      canvas.height = CANVAS_SIZE * dpr;
      ctx.scale(dpr, dpr);
    }

    metaEl = document.querySelector('.companion-meta');

    // The timer's digits are drawn on the same pixel grid as the mon (see
    // the PomoDigits @font-face in style.css): publish how big one sprite
    // pixel is on screen. MON_BOX is the room a 64px mon gets, so every mon,
    // whatever its native size, draws one sprite pixel at MON_BOX/64 canvas
    // units. Skipped while the timer screen is hidden (width 0), so the
    // clock keeps its last size rather than collapsing.
    const publishSpritePx = () => {
      const w = canvas.getBoundingClientRect().width;
      if (!w) return;
      const px = w / CANVAS_SIZE * MonSprite.displaySize(64, MON_BOX) / 64;
      const root = document.documentElement.style;
      root.setProperty('--sprite-px', px.toFixed(3) + 'px');
      // --px: the same size snapped to whole device pixels, for the outlines
      // and corner steps in style-v3.css (a fractional edge renders blurred).
      const dpr = window.devicePixelRatio || 1;
      root.setProperty('--px', (Math.max(1, Math.round(px * dpr)) / dpr).toFixed(3) + 'px');
      // --ring-px: one square of the 17-square level ring, so the ring comes
      // out the size of the "?" button in the opposite corner. At --px it was
      // tiny on short windows and oversized on phones. 2px floor keeps the
      // number readable.
      const help = document.querySelector('.help-shadow');
      const ringPx = Math.max(2, Math.round((help ? help.offsetHeight : 51) / 17 * dpr) / dpr);
      root.setProperty('--ring-px', ringPx.toFixed(3) + 'px');
    };
    publishSpritePx();
    window.addEventListener('resize', publishSpritePx);
    if (window.ResizeObserver) new ResizeObserver(publishSpritePx).observe(canvas);

    readTopReserve();
    // The reserve comes from a media query, so it changes on rotate/resize —
    // and so does every box the caption is positioned against.
    window.addEventListener('resize', () => { readTopReserve(); invalidateName(); });
    // ...and the pixel font landing re-flows the badge and bar the reserve is
    // sized around, same reason sizeMonName has a font epoch.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { readTopReserve(); invalidateName(); });
    }

    tick();
  }

  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    clock.reset();   // next start() measures from its own first frame
  }

  // Reset to the empty state (draws the "?" placeholder). Called when there is
  // no active companion so a previously-shown mon isn't left on the canvas.
  function clearMon() {
    SPRITE.noMon     = true;
    SPRITE.spriteSrc = null;
    invalidateName();
  }

  return { init, stop, setMon, clearMon };
})();

// ── Encounter screen ───────────────────────────────────────
const EncounterScreen = (() => {
  const SIZE      = 480;          // logical canvas width (wider to fit ground sprite)
  const H         = 380;          // logical canvas height — tall for long throw arc
  const MON_SCALE = 1.5;          // wild mon drawn at 1.5× base size
  // Room a 64px mon would get; smaller sprites scale down from it in
  // proportion to their native width. Wild spawns come from getRandomMon(),
  // which only ever returns first-stage mons (32/36/48px) — so this is set
  // so that a 48px mon, the largest that can actually appear, lands on 184,
  // exactly where it sat under the old hard cap. Only the smaller classes
  // move, and they move down to where they belong rather than everything
  // being pinned to one size.
  const MON_BOX   = 245;
  const MON_CY    = H * 0.5;      // fallback centre-Y, used until the sprite has loaded
  // Where a mon's FEET stand on the platform. Measured off the platform art
  // rather than picked: Ground2.png is drawn into y 153-383 here, and row 27
  // of its 60 — 45% down the file — is the oval's widest row, the depth that
  // reads as the middle of the ground rather than its back lip or the front
  // edge. 153 + 0.45 x 230 = 256.5, rounded to 257. Re-derive this the same
  // way if the ground art's standing line ever moves; it was 263 for
  // Ground1.png, whose widest row sat 48% down a 96-row file.
  //
  // Mons used to be centred on MON_CY instead, which is not a standing line at
  // all: the frame is centred there, so where the feet ended up depended on
  // how big the mon was. A 32px mon stood at 248 and a 64px one at 305, 42
  // units further down and half off the front of the platform, which is why
  // the big mons read as sitting lower than everything else.
  const ENC_GROUND_Y = 257;
  const BOB_PX    = 6;            // idle bob height — as on the companion canvas
  const SQUISH    = 0.0125;       // squash at the bottom of the bob, stretch at the top
  const THROW_Y_SHIFT = -30;                          // shift whole throw animation up

  // The thrown tomato is drawn at the same size per art pixel as the mons and
  // the ground (MON_BOX / 64 — a 64px mon fills MON_BOX). Tomato.png is 32px
  // but drawn in 2x2 blocks, so drawing it at 44 units gave it pixels ~1.4x
  // finer than everything around it. Tomato16.png is that art at its true
  // 16x16, and TOMATO_R follows from it. (Tomato.png stays for the logo.)
  const TOMATO_ART_PX = 16;
  const TOMATO_R  = TOMATO_ART_PX * (MON_BOX / 64) / 2;
  // Where the tomato comes to rest (its centre), in canvas units. Was 270;
  // tried ENC_GROUND_Y - TOMATO_R (~226, resting where the mon's feet stood)
  // and it read as too high. 262 is the old spot nudged up a little.
  const GROUND_Y  = 262;
  const _tomatoImg = new Image();
  _tomatoImg.src = 'assets/sprites/Tomato/Tomato16.png';

  const _groundImg = new Image();
  _groundImg.src = 'assets/sprites/Ground/Ground2.png';

  // Warmed for the SHARE card's backdrop (buildShareCanvas, below) — same
  // forest art as the page background, red variant to match a focus-session
  // catch. Loaded now rather than at share time: canvas.toDataURL() has to
  // run synchronously off the click (see shareCatch's comment), and by the
  // time a player reaches SHARE the throw+catch animation has taken several
  // seconds, plenty for these to finish loading.
  const _shareBg = {};
  function getShareBg(kind) {
    if (!_shareBg[kind]) {
      const img = new Image();
      img.src = kind === 'focus' ? 'assets/backgrounds/forest-valley2-red.webp' : 'assets/backgrounds/forest-valley2-green.webp';
      _shareBg[kind] = img;
    }
    return _shareBg[kind];
  }
  getShareBg('default'); getShareBg('focus');

  // Draw one square "pixel" block, snapped to whole screen pixels — same
  // convention as MonSprite's sparkle FX. Used instead of ctx.arc()/stroke()
  // for the catch-effect bursts below so they read as chunky 8-bit particles
  // rather than smooth anti-aliased vector shapes.
  function block(color, x, y, w, h) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  // A ring of square blocks around (cx, cy) — the pixel-art stand-in for a
  // stroked/filled circle.
  function blockRing(color, cx, cy, radius, blockSize, count, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const bx = cx + Math.cos(angle) * radius;
      const by = cy + Math.sin(angle) * radius;
      block(color, bx - blockSize / 2, by - blockSize / 2, blockSize, blockSize);
    }
    ctx.restore();
  }

  // DOM refs (resolved on first start() call)
  let overlay, canvas, ctx,
      elMsg, elMsgText, elSub, elRarity, elTags, elLevel, elControls, elMonName,
      elShareMsg, elMonNameText, elNameTomato, elDexProg, elDexCount,
      btnThrow, btnFlee, btnCatchNext, btnCatchDex, btnCatchShare;

  // Total number of Pomodex entries (base mons + every evolution stage) —
  // mirrors renderDex() in collection.js. This is the denominator shown as
  // "N / TOTAL" on the catch screen.
  function dexEntryTotal() {
    if (typeof MONS === 'undefined') return 0;
    let n = 0;
    for (const mon of MONS) {
      n++;
      if (mon.evolutions) n += mon.evolutions.length;
    }
    return n;
  }

  let rafId    = null;
  let onDone   = null;

  // While a wild mon waits to be caught, it cries again every 30s so a player
  // who walked away from the tab gets nudged back. A real timer, not the rAF
  // tick: rAF doesn't run in a hidden tab, which is exactly when the nudge
  // matters. Gated on 'appearing' as well as 'idle' for the same reason — a
  // spawn in a hidden tab never ticks past 'appearing' until it's looked at.
  // It carries on after a catch too, until NEXT or INFO moves the player on:
  // the next session doesn't start until they do, so a player who threw and
  // walked off would otherwise sit on the congratulations screen forever.
  const REMINDER_CRY_MS = 30000;
  const REMINDER_PHASES = ['appearing', 'idle', 'postcatch'];
  let reminderTimer = null;
  function stopReminderCry() {
    if (reminderTimer) { clearInterval(reminderTimer); reminderTimer = null; }
  }
  function startReminderCry() {
    stopReminderCry();
    reminderTimer = setInterval(() => {
      if (!REMINDER_PHASES.includes(st.phase)) return stopReminderCry();
      SFX.cry(st.mon.dexNum);
    }, REMINDER_CRY_MS);
  }

  // The throw-to-catch sequence keeps running in a hidden tab. rAF doesn't
  // fire there at all, and frameClock() caps each step so a sequence resumes
  // where it paused — so without this, a player who threw and switched tabs
  // came back to the tomato still in mid-air. While hidden, a plain timer
  // feeds advance() the real elapsed time instead (Chrome throttles it to
  // about once a second, which is plenty for a ~7.7s sequence). It sub-steps
  // in rAF-sized slices so every phase handover and sound cue still happens,
  // in order — the fanfare and cry at the end are the player's signal that
  // the catch landed.
  const IN_FLIGHT = ['throwing', 'absorbing', 'falling', 'landing', 'shaking', 'locked'];
  const BG_STEP_MS = 250;
  let bgTimer = null, bgLast = 0;
  function stopBgDriver() {
    if (bgTimer) { clearInterval(bgTimer); bgTimer = null; }
  }
  function startBgDriver() {
    stopBgDriver();
    bgLast = performance.now();
    bgTimer = setInterval(() => {
      if (!IN_FLIGHT.includes(st.phase)) return stopBgDriver();
      const now = performance.now();
      let frames = (now - bgLast) / (1000 / 60);
      bgLast = now;
      while (frames > 0 && IN_FLIGHT.includes(st.phase)) {
        const step = Math.min(6, frames);
        advance(step);
        frames -= step;
      }
    }, BG_STEP_MS);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (overlay && overlay.classList.contains('active') && IN_FLIGHT.includes(st.phase)) startBgDriver();
    } else {
      stopBgDriver();
      // The pending rAF picks up from here. Without the reset its first step
      // would measure from the last frame drawn before the tab was hidden.
      clock.reset();
    }
  });

  // As in CompanionCanvas, but off this canvas's own reference size: the
  // encounter mon sits in a 480x380 box, captioned at 16px when the stage
  // is at its full 480px. Short-screen tiers cap the stage at 380/300/227px
  // and the canvas scales with it, so the caption now scales too.
  const NAME_PER_CANVAS = 16 / SIZE;
  const nameFit = {};

  const clock = frameClock();

  // State machine
  const st = {
    phase:        'idle',  // appearing|idle|throwing|shaking|result|done
    mon:          null,
    caught:       false,
    frame:        0,       // phase clock in 60fps frames, reset each phase
    step:         1,       // frames this tick covers (see frameClock)
    dpr:          1,
    monY:         0,       // current bob offset (idle phase)
    monBob:       0,       // bob clock, also in 60fps frames
    throwStartX:  SIZE * 0.82, // throw origin in canvas coords (set on throw)
    throwStartY:  H + 20,      // overwritten with button position on throw
  };

  // ── draw a wild mon sprite centred at (cx, cy) ────────────
  function drawMon(cx, cy, { scale = MON_SCALE, xOffset = 0, alpha = 1 } = {}) {
    const shiny = (st.mon.shiny && !st.mon.dark) || false;
    // Proportional to native resolution — MON_BOX is the room a 64px mon
    // gets, everything else scales down from it. This was
    // `fitScale(mon, 184, ...)`, a hard cap: at MON_SCALE 1.5 a 48px and a
    // 64px mon both landed on exactly 184 while a 32px one sat at 144, so
    // the top three size classes were nearly indistinguishable.
    const srcW = MonSprite.nativeFrameW(st.mon, shiny);
    const base = srcW === null ? MON_SCALE
                               : MonSprite.displaySize(srcW, MON_BOX) / (srcW * 3);
    // `scale` still rides along so the catch animation can shrink the mon.
    const s = base * (scale / MON_SCALE);
    MonSprite.drawOnCtx(ctx, st.mon, cx, cy, { scale: s, xOffset, alpha, shiny: st.mon.shiny || false, dark: st.mon.dark || false });
    // Track the drawn sprite size so the floating name can sit above the mon's head
    const img = MonSprite.getImage(shiny ? (st.mon.shinySprite || st.mon.sprite) : st.mon.sprite);
    if (img && img.complete && img.naturalWidth) {
      const srcW = st.mon.spriteAxis === 'y' ? img.naturalWidth : img.naturalWidth / (st.mon.spriteFrames || 1);
      st.monSize = srcW * 3 * s;
    }
  }

  // The bobbing wild mon. Shares its numbers with the companion canvas so a
  // mon behaves the same on the two screens it idles on: a very slight squash
  // and stretch about its own centre, keyed off the bob.
  function drawIdleMon(cx, bobY) {
    // drawOnCtx only takes one uniform scale, so the squash is applied as a
    // transform about the mon's centre around the call rather than passed in.
    // Clamped because the entrance slide reuses this with an offset far larger
    // than a bob — the mon should read as stretched on the way down, not drawn
    // as a sliver.
    const b  = Math.max(-1, Math.min(1, bobY / BOB_PX));
    const cy = monRestY() + bobY;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1 + SQUISH * b, 1 - SQUISH * b);
    ctx.translate(-cx, -cy);
    drawMon(cx, cy);
    ctx.restore();
  }

  // Drawn size of the wild mon at its resting scale — the same number drawMon
  // arrives at, but available before it draws. null until the sprite has
  // loaded and its native frame width is known.
  function monDrawSize(shiny) {
    const srcW = MonSprite.nativeFrameW(st.mon, shiny);
    return srcW === null ? null : MonSprite.displaySize(srcW, MON_BOX);
  }

  // Centre-Y that lands the current mon's feet on ENC_GROUND_Y. This is the
  // encounter screen's half of the fix that also went into the companion
  // canvas: both screens now place a mon by the bottom of its ART, so the same
  // creature stands the same way relative to the ground on both. Falls back to
  // the old fixed centre while the sprite is still loading, which is the one
  // moment no size is known.
  function monRestY() {
    const shiny = (st.mon && st.mon.shiny && !st.mon.dark) || false;
    const size  = st.mon ? monDrawSize(shiny) : null;
    if (!size) return MON_CY;
    return ENC_GROUND_Y + size / 2 - MonSprite.artBottomFraction(st.mon, shiny) * size;
  }

  // Place the floating name just above the mon's head, tracking its drawn size + bob.
  // Stays hidden until the sprite size is known so it doesn't flash at a stale spot.
  function positionMonName() {
    if (!elMonName) return;
    if (!st.monSize) { elMonName.style.opacity = '0'; return; }
    // Top of the art, not of the frame — see MonSprite.artTopFraction. The
    // encounter screen carried the identical bug: a mon with a lot of
    // transparent rows above it got its name parked well clear of its head.
    const artTop = st.mon
      ? MonSprite.artTopFraction(st.mon, st.mon.shiny && !st.mon.dark) : 0;
    const boxTop = (monRestY() - st.monSize / 2 + artTop * st.monSize) / H;
    // 9% of the canvas above that box, up from 7, so a big mon's head keeps a
    // bit of air between it and the caption. In px off the canvas rather than
    // a % of the stage: the stage also holds the LV/type row above the canvas,
    // so its height is no longer the canvas's.
    elMonName.style.top = (canvas.offsetTop + (boxTop - 0.09) * canvas.offsetHeight) + 'px';
    // Floored at 12px rather than the default 8. The arena's other copy
    // (.encounter-sub is 13px on a phone) doesn't shrink with the canvas,
    // so a pure ratio would leave the mon's own name the smallest text on
    // the screen it headlines.
    sizeMonName(elMonName, canvas.offsetWidth * NAME_PER_CANVAS,
                canvas.closest('.encounter-arena'), nameFit, 12);
    elMonName.style.transform = `translateY(${st.monY.toFixed(1)}px)`;
    elMonName.style.opacity = '1';
  }

  // ── tomato renderer — draws PNG centred at origin, r controls display size ──
  function drawTomatoPixelArt(r) {
    const size = r * 2;
    if (_tomatoImg.complete && _tomatoImg.naturalWidth > 0) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(_tomatoImg, -size / 2, -size / 2, size, size);
    } else {
      // Fallback: plain red circle until image loads
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = '#e74c3c';
      ctx.fill();
    }
  }

  // ── draw the tomato projectile ────────────────────────────
  // t: 0→1 progress. Tomato launches from player side (bottom-right)
  // in a high parabolic arc toward the monster, like a Pokéball throw.
  function drawTomato(t) {
    const startX = st.throwStartX;
    const startY = st.throwStartY;  // button position in canvas coords
    const endX   = SIZE / 2;
    const endY   = monRestY() + THROW_Y_SHIFT;
    // Arc height: peak sits at y=44 so the stem (TOMATO_R above centre) stays inside the canvas.
    const arcH   = (startY + endY) / 2 - 44;

    const x = startX + (endX - startX) * t;
    const y = startY + (endY - startY) * t - arcH * Math.sin(Math.PI * t);

    if (y > H + 4) return;

    const r     = TOMATO_R;
    const angle = Math.PI * 4 * t; // 2 full forward rotations

    // Motion trail — 3 ghost echoes fading behind the ball
    for (let i = 3; i >= 1; i--) {
      const tp = Math.max(0, t - i * 0.036);
      const tx = startX + (endX - startX) * tp;
      const ty = startY + (endY - startY) * tp - arcH * Math.sin(Math.PI * tp);
      if (ty > H) continue;
      ctx.save();
      ctx.globalAlpha = 0.18 * (4 - i) / 3;
      ctx.beginPath();
      ctx.arc(Math.round(tx), Math.round(ty), Math.round(r * 0.72), 0, Math.PI * 2);
      ctx.fillStyle = '#e74c3c';
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));
    ctx.rotate(angle);
    drawTomatoPixelArt(r);
    ctx.restore();
  }

  // ── draw tomato sitting still for shaking / result phases ─
  function drawTomatoBall(x, y, wobble) {
    const r = TOMATO_R;
    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));
    ctx.rotate(wobble);
    drawTomatoPixelArt(r);
    ctx.restore();
  }

  // ── ground sprite platform ───────────────────────────────────
  function drawPlatform() {
    if (!_groundImg.complete || !_groundImg.naturalWidth) return;
    const w  = 460;
    const h  = 230;
    const cx = SIZE / 2;
    const cy = MON_CY + 78;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(_groundImg, cx - w / 2, cy - h / 2, w, h);
    ctx.restore();
  }

  // ── phase draw dispatcher ─────────────────────────────────
  function draw() {
    ctx.clearRect(0, 0, SIZE, H);
    drawPlatform();
    const cx = SIZE / 2;
    const f  = st.frame;

    if (st.phase === 'appearing') {
      // Slide in from above; cubic ease-out over 30 frames
      const t    = Math.min(1, f / 30);
      const ease = 1 - Math.pow(1 - t, 3);
      drawIdleMon(cx, -monRestY() * (1 - ease));

    } else if (st.phase === 'idle') {
      st.monBob += st.step;
      st.monY = Math.sin(st.monBob / 22) * BOB_PX * bobAmount();
      drawIdleMon(cx, st.monY);
      positionMonName();

    } else if (st.phase === 'throwing') {
      // Mon stays fully visible throughout the throw arc
      drawIdleMon(cx, st.monY);
      if (f / 90 < 1) drawTomato(f / 90);

    } else if (st.phase === 'absorbing') {
      // Expanding white impact ring — a burst of square pixels, not a smooth stroke
      if (f < 12) {
        const rt = f / 12;
        blockRing('#fff', cx, monRestY(), 8 + rt * 50, 6, 12, (1 - rt) * 0.85);
      }
      // Mon shrinks rapidly into the tomato (easeIn scale-down)
      const absT  = Math.min(1, f / 35);
      const monSc = MON_SCALE * Math.max(0, 1 - absT * absT);
      if (monSc > 0.05) drawMon(cx, monRestY(), { scale: monSc });
      // Tomato sits at impact point on top
      drawTomatoBall(cx, monRestY(), 0);

    } else if (st.phase === 'falling') {
      // Tomato drops with gravity ease-in from the mon's height to GROUND_Y
      const fallT = Math.min(1, f / 12);
      const restY = monRestY();
      const y     = restY + (GROUND_Y - restY) * fallT * fallT;
      drawTomatoBall(cx, y, 0);

    } else if (st.phase === 'landing') {
      // Two bounces with squish on each ground contact
      let y = GROUND_Y, sx = 1, sy = 1;
      if (f <= 3) {                          // initial impact squish
        const d = Math.exp(-(f / 3) * 5);
        sx = 1 + 0.30 * d;  sy = 1 - 0.22 * d;
      } else if (f <= 14) {                  // bounce 1 arc (45px high, 11f)
        const bt = (f - 3) / 11;
        y = GROUND_Y - 45 * 4 * bt * (1 - bt);
      } else if (f <= 17) {                  // bounce 1 landing squish
        const d = Math.exp(-((f - 14) / 3) * 5);
        sx = 1 + 0.18 * d;  sy = 1 - 0.14 * d;
      } else if (f <= 25) {                  // bounce 2 arc (22px high, 8f)
        const bt = (f - 17) / 8;
        y = GROUND_Y - 22 * 4 * bt * (1 - bt);
      } else if (f <= 28) {                  // bounce 2 landing squish
        const d = Math.exp(-((f - 25) / 3) * 5);
        sx = 1 + 0.10 * d;  sy = 1 - 0.08 * d;
      }                                      // f>28: ball rests still
      ctx.save();
      ctx.translate(cx, y);
      ctx.scale(sx, sy);
      drawTomatoPixelArt(TOMATO_R);
      ctx.restore();

    } else if (st.phase === 'shaking') {
      // 3 distinct shakes separated by pauses (40f shake, 20f pause each)
      const windows = [[0, 39], [60, 99], [120, 159]];
      let wobble = 0;
      for (const [s, e] of windows) {
        if (f >= s && f <= e) {
          const lt = (f - s) / (e - s);
          wobble = Math.sin(lt * Math.PI * 2) * 0.38;
          break;
        }
      }
      drawTomatoBall(cx, GROUND_Y, wobble);

    } else if (st.phase === 'locked') {
      // Shimmer effect tied to the click — window frames 22–58, click fires at 25.
      // A pixel-dust burst (two block rings) stands in for the old smooth
      // glow + thin rotating ray lines, so the catch confirmation reads as
      // 8-bit particles rather than a vector glow.
      if (f >= 22 && f <= 58) {
        const t = (f - 22) / 36;
        const shimAlpha = Math.sin(t * Math.PI);
        blockRing('#fff', cx, GROUND_Y, 14 + t * 16, 5, 10, shimAlpha * 0.55);
      }
      drawTomatoBall(cx, GROUND_Y, 0);
      if (f >= 22 && f <= 58) {
        const t = (f - 22) / 36;
        const shimAlpha = Math.sin(t * Math.PI);
        blockRing('#ffe082', cx, GROUND_Y, 26 + t * 24, 6, 8, shimAlpha * 0.90);
      }

    } else if (st.phase === 'result') {
      // Escape path only (catch always succeeds currently)
      const t   = Math.min(1, f / 40);
      const cy2 = monRestY() - t * SIZE * 0.55;
      const cx2 = cx + t * SIZE * 0.4;
      drawMon(cx2, cy2, { alpha: 1 - t * t });

    } else if (st.phase === 'postcatch') {
      // Mon bobs happily on the encounter canvas while the congrats text is shown
      st.monBob += st.step;
      st.monY = Math.sin(st.monBob / 22) * BOB_PX * bobAmount();
      drawIdleMon(cx, st.monY);
      positionMonName();
    }
    // 'done' phase: canvas is blank
  }

  // ── rAF tick ──────────────────────────────────────────────
  function tick(now) {
    if (advance(clock.step(now))) rafId = requestAnimationFrame(tick);
  }

  // One step of the state machine, `step` frames long. Returns false once the
  // encounter has closed. Driven by tick() normally and by the background
  // driver above while the tab is hidden.
  function advance(step) {
    const prev = st.frame;
    st.step = step;
    st.frame += st.step;
    draw();

    // Sound cues fire on the tick that carries the phase clock past their mark.
    // They used to test st.frame === mark, which only ever matched because the
    // counter moved in whole steps of 1; st.frame is a time-based clock now, so
    // it lands on 14.7 and 15.3 and never on 15.
    const crossed = at => prev < at && st.frame >= at;

    // Phase transitions. Each one carries the leftover frames into the next
    // phase (-= rather than = 0) so a sequence of six phases can't shed up to
    // a tick's worth of time at every handover.
    if (st.phase === 'appearing' && st.frame >= 30) {
      st.phase = 'idle';
      st.frame -= 30;
      enableButtons(true);
    } else if (st.phase === 'throwing' && st.frame >= 90) {
      st.caught = true;
      st.phase  = 'absorbing';
      st.frame -= 90;
    } else if (st.phase === 'absorbing' && st.frame >= 35) {
      st.phase = 'falling';
      st.frame -= 35;
    } else if (st.phase === 'falling' && st.frame >= 12) {
      st.phase = 'landing';
      st.frame -= 12;
      SFX.play('bounce');                   // initial landing bounce
    } else if (st.phase === 'landing') {
      if (crossed(15)) SFX.play('bounce');  // bounce 1 hits ground
      if (crossed(26)) SFX.play('bounce');  // bounce 2 hits ground
      if (st.frame >= 45) {
        st.phase = 'shaking';
        st.frame -= 45;
        SFX.play('shake');                  // shake window 1 opens on entry
      }
    } else if (st.phase === 'shaking') {
      // Windows 2 and 3 open at 60 and 120 (window 1 fires on entry, above).
      if (crossed(60) || crossed(120)) SFX.play('shake');
      if (st.frame >= 161) {
        saveCaught();
        if (typeof saveExp === 'function') saveExp(35);
        st.phase = 'locked';
        st.frame -= 161;
      }
    } else if (st.phase === 'locked') {
      if (crossed(25)) SFX.play('click');   // delayed click with shimmer
      if (st.frame >= 120) {
        st.phase = 'postcatch';
        st.frame = 0;
        st.monBob = 0;

        SFX.play('fanfare');
        SFX.cry(st.mon.dexNum, { after: true });
        startReminderCry();

        // Update encounter overlay to show congratulations
        elMsgText.textContent = T('CONGRATULATIONS!');
        elSub.textContent = T('{name} WAS CAUGHT!', { name: st.mon.name }) + (st.mon.shiny ? T(' \u2728 SHINY!') : '');
        elSub.style.color = '#fff';
        if (st.saveFailed) {
          elSub.textContent = T("{name} COULDN'T BE SAVED. PRIVATE BROWSING CAN BLOCK SAVING.", { name: st.mon.name });
          elSub.style.color = '#ffb4a8';
        }

        // Swap buttons: hide throw/flee, show NEXT/INFO/SHARE
        btnThrow.hidden      = true;
        btnFlee.hidden       = true;
        btnCatchNext.hidden  = false;
        btnCatchDex.hidden   = false;
        btnCatchShare.hidden = false;
        elControls.classList.add('postcatch');
        elControls.style.opacity = '1';
        if (st.firstCatch && !st.saveFailed && typeof FirstCatchRing !== 'undefined') {
          FirstCatchRing.show(btnCatchNext);
        }

        showDexProgress();
      }
    } else if (st.phase === 'result' && st.frame >= 40) {
      st.phase = 'done';
      close();
      return false;
    }

    return true;
  }

  // ── UI helpers ────────────────────────────────────────────
  function enableButtons(on) {
    btnThrow.disabled = !on;
    btnFlee.disabled  = !on;
    elControls.style.opacity = on ? '1' : '0.4';
    // First catch: ring CATCH! once it can actually be pressed (FirstCatchRing
    // is app.js's; see the first-catch guide there).
    if (st.firstCatch && typeof FirstCatchRing !== 'undefined') {
      if (on) FirstCatchRing.show(btnThrow); else FirstCatchRing.clear();
    }
  }

  // Fill in the tomato marker beside the mon's name. It starts as a blacked-
  // out silhouette for a species the player doesn't own yet (see start()), so
  // filling it is the marker's whole job: this one is yours now. Called on the
  // same beat as the Pomodex tick below, never on catch itself, so the two
  // read as one event instead of two.
  function fillNameTomato() {
    if (!elNameTomato) return;
    elNameTomato.classList.remove('is-silhouette');
    elNameTomato.classList.remove('is-pop');
    void elNameTomato.offsetWidth;      // restart the CSS pop animation
    elNameTomato.classList.add('is-pop');
  }

  // Reveal the Pomodex progress line on the catch screen and, when this was
  // a brand-new entry, tick the count up by one (N / TOTAL → N+1 / TOTAL)
  // with a blip. dexBefore/dexAfter are filled in asynchronously by start()
  // and saveCaught(); fall back to a +1 estimate if either didn't land.
  function showDexProgress() {
    let before = st.dexBefore;
    let after  = st.dexAfter;
    if (typeof after  !== 'number') after  = (typeof before === 'number') ? before + 1 : null;
    if (typeof before !== 'number') before = (typeof after  === 'number') ? Math.max(0, after - 1) : null;

    const total = (elDexProg && elDexCount) ? dexEntryTotal() : 0;

    // Nothing to tick: the line is missing from the page, the roster size is
    // unknown, or the before/after numbers never landed. Fill the tomato on
    // its own rather than bailing — a mon the player just caught must never
    // be left sitting behind a silhouette.
    if (!total || typeof after !== 'number') {
      fillNameTomato();
      return;
    }

    // Duplicate catch — no new entry. Show the current tally without a tick.
    // The marker was already full from the start of the encounter, so this
    // only replays the pop.
    if (after <= before) {
      elDexCount.textContent = `${after} / ${total}`;
      elDexProg.hidden = false;
      fillNameTomato();
      return;
    }

    // New entry: show the pre-catch number, then bump it after a beat.
    elDexCount.textContent = `${before} / ${total}`;
    elDexProg.hidden = false;
    setTimeout(() => {
      elDexCount.textContent = `${after} / ${total}`;
      elDexCount.classList.remove('is-tick');
      void elDexCount.offsetWidth;      // restart the CSS pop animation
      elDexCount.classList.add('is-tick');
      fillNameTomato();
      SFX.play('dexTick');
    }, 650);
  }

  function saveCaught() {
    // Use the level shown to the player at encounter start
    const initLevel = st.monLevel || 1;

    const record = { id: st.mon.id, name: st.mon.name,
                     shiny: st.mon.shiny || false, dark: st.mon.dark || false,
                     caughtAt: Date.now(),
                     palLevel: initLevel };

    // Kept so the INFO button can open this exact record's detail card.
    // addCaught also stamps gender/nature onto the same object.
    st.caughtRec = record;

    const p = pending();
    if (p) { p.resolved = true; writePending(p); }

    if (typeof Collection !== 'undefined') {
      st.saveFailed = false;
      st.caughtKey = Collection.addCaught(record)
        .then(key => { record._key = key; return key; })
        .catch(() => {
          // Storage refused the write (some private-browsing modes, a full
          // disk). Say so on the catch screen rather than celebrating a mon
          // that won't be in the collection.
          st.saveFailed = true;
          return null;
        });
      // Re-read the unique-entry count once the record is stored, so the
      // catch screen can animate dexBefore → dexAfter. Runs in parallel with
      // the shake/lock frames, so it's ready by the postcatch reveal.
      if (typeof Collection.getCaughtNames === 'function') {
        st.caughtKey
          .then(() => Collection.getCaughtNames())
          .then(names => { st.dexAfter = names.size; })
          .catch(() => { st.dexAfter = null; });
      }
    } else {                         // fallback (IndexedDB unavailable)
      const list = JSON.parse(localStorage.getItem('pm_caught') || '[]');
      list.push(record);
      localStorage.setItem('pm_caught', JSON.stringify(list));
      record._key  = list.length - 1;
      st.caughtKey = Promise.resolve(record._key);
    }
  }


  // ── JS-driven full-screen flash transition ────────────────
  // Two white flashes → dark hold → reveal → fade out.
  // Calls onReveal() when the encounter screen should appear.
  function runFlashTransition(onReveal) {
    const el = document.getElementById('encounter-flash');
    if (!el) { onReveal(); return; }

    // Start transparent black
    el.style.transition = 'none';
    el.style.background = '#000';
    el.style.opacity    = '0';

    // Fade to black
    setTimeout(() => { el.style.transition = 'opacity 450ms ease'; el.style.opacity = '0.95'; }, 16);

    // Reveal encounter screen beneath the darkness
    setTimeout(onReveal, 580);

    // Lift the darkness
    setTimeout(() => { el.style.transition = 'opacity 550ms ease'; el.style.opacity = '0'; }, 700);
  }

  // ── pending encounter (survives a reload) ─────────────────
  // The session is credited the moment it ends, but the mon only exists in
  // memory until it is caught — so closing or reloading the page on this
  // screen (or a phone discarding the background tab) used to lose it with no
  // way back. The wild mon is written down when it appears and erased when the
  // encounter finishes; app.js re-opens it on the next load. `resolved` flips the
  // moment the record is saved, so a reload after that point finishes the
  // encounter (pal XP, next session) instead of offering the mon a second time.
  // Running away sets the same flag (`resolved`), for the same reason.
  const PENDING_KEY = 'pm_pending_encounter';
  function pending() {
    try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); }
    catch (e) { return null; }
  }
  function writePending(p) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(p)); } catch (e) {}
  }
  function clearPending() {
    try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
  }

  // ── public API ────────────────────────────────────────────
  // opts.meta   — stored with the pending encounter and handed back by
  //               pending() (app.js keeps the break that was due in it).
  // opts.resume — a pending() record: re-open that exact mon at that level
  //               instead of rolling a new one.
  function start(doneCb, opts = {}) {
    // Resolve DOM refs once
    if (!overlay) {
      overlay     = document.getElementById('encounter-overlay');
      canvas      = document.getElementById('encounter-canvas');
      ctx         = canvas.getContext('2d');
      elMsg       = document.getElementById('encounter-msg');
      elSub       = document.getElementById('encounter-sub');
      elRarity    = document.getElementById('encounter-rarity');
      // The headline holds the rarity banner as a child, so the sentence gets
      // its own span. Writing elMsg.textContent, which is what this used to
      // do, would delete the banner along with the old sentence.
      elMsgText   = document.getElementById('encounter-msg-text');
      elTags      = document.getElementById('encounter-tags');
      elLevel     = document.getElementById('encounter-level');
      elControls  = document.getElementById('encounter-controls');
      elMonName   = document.getElementById('encounter-mon-name');
      elMonNameText = document.getElementById('encounter-mon-name-text');
      elNameTomato  = document.getElementById('encounter-name-tomato');
      elShareMsg  = document.getElementById('encounter-share-msg');
      elDexProg   = document.getElementById('encounter-dex-progress');
      elDexCount  = document.getElementById('encounter-dex-count');
      btnThrow    = document.getElementById('btn-throw');
      btnFlee     = document.getElementById('btn-flee');
      btnCatchNext = document.getElementById('btn-catch-next');
      btnCatchDex = document.getElementById('btn-catch-dex');
      btnCatchShare = document.getElementById('btn-catch-share');

      // HiDPI
      st.dpr = window.devicePixelRatio || 1;
      if (st.dpr !== 1) {
        canvas.width  = SIZE * st.dpr;
        canvas.height = H    * st.dpr;
        ctx.scale(st.dpr, st.dpr);
      }

      btnThrow.addEventListener('click', throw_);
      btnFlee.addEventListener('click',  flee);
      btnCatchNext.addEventListener('click', openMonInfo);
      btnCatchDex.addEventListener('click', openCaughtInfo);
      btnCatchShare.addEventListener('click', shareCatch);
    }

    // Every way an encounter ends (flee, NEXT, POMODEX) goes through onDone,
    // so this is the one place the pending record is erased.
    onDone = () => {
      clearPending();
      if (typeof FirstCatchRing !== 'undefined') FirstCatchRing.clear();
      if (typeof doneCb === 'function') doneCb();
    };

    // The player's 10-second first catch (app.js). Read from meta rather than
    // passed separately so a reload mid-encounter, which re-opens the mon from
    // the pending record, still gets the guide.
    st.firstCatch = !!(opts.meta && opts.meta.firstCatch);

    const resume = opts.resume && opts.resume.mon ? opts.resume : null;

    // Pick a random mon — clone it so shiny/dark rolls never mutate the shared
    // MONS roster. The player's level decides which evolutions are in the
    // pool at all (see spawnableForms), so it has to be read before the pick
    // rather than after it, as it used to be.
    const playerLevel = parseInt(localStorage.getItem('pm_level') || '1', 10) || 1;
    let mon;
    if (resume) {
      mon = { ...resume.mon };
    } else {
      mon = { ...getRandomMon(playerLevel) };
      mon.shiny = TEST_FORCE_SHINY || Math.random() < SHINY_RATE;
      // Dark variant — rare darkened version of any mon. Shiny takes priority:
      // dark only applies when the mon did NOT roll shiny, so the dark rate you
      // actually see is DARK_RATE x (1 - SHINY_RATE) — 0.998% rather than a flat
      // 1%. The difference is a rounding artifact at these odds; the ? popup
      // quotes the effective numbers.
      mon.dark  = !mon.shiny && Math.random() < DARK_RATE;
    }
    st.mon      = mon;
    MonSprite.preload(mon); // start loading PNG early so it's ready by first draw
    st.phase    = 'appearing';
    st.frame    = 0;
    st.step     = 1;
    st.monBob   = 0;
    clock.reset();   // drop the previous encounter's timestamp
    st.monY     = 0;
    st.monSize  = 0;   // recomputed once the sprite image is ready
    st.caught   = false;
    st.caughtRec = null;
    st.caughtKey = null;
    st.saveFailed = false;

    // Compute wild mon level (player level ±2) once at encounter start, then
    // clamp it into the band that actually produces the form on screen.
    //
    // That clamp is load-bearing rather than cosmetic. A caught record stores
    // a species id and a level, and getMonStage derives the form from the
    // level — so a level 50 wild Tomotot would be filed as a level 50 Tomotot
    // and immediately render as Strangletti, the thing it evolves into. The
    // clamp is what lets a high-level player still catch a base form and have
    // it stay a base form. It cuts the other way too: meeting a Marinaro at
    // player level 14 pulls the roll up to 16, the level that makes it one.
    if (resume && resume.level > 0) {
      st.monLevel = resume.level;   // the level the player already saw
    } else {
      const offset  = Math.floor(Math.random() * 5) - 2;
      const rolled  = playerLevel + offset;
      const loLevel = mon.loLevel || 1;
      const hiLevel = mon.hiLevel || 100;
      st.monLevel   = Math.max(loLevel, Math.min(hiLevel, rolled));
    }
    writePending({ mon, level: st.monLevel, meta: opts.meta || null, resolved: false });

    // Populate UI
    elMsgText.textContent = T('A WILD MON APPEARED!');
    if (elMonName) {
      if (elMonNameText) elMonNameText.textContent = mon.name;
      else elMonName.textContent = mon.name;
      elMonName.style.opacity = '0';
    }
    // Tomato marker in front of the name: full icon if this species is already
    // in the collection, silhouette if not. Default to silhouette until the
    // async caught-names read below confirms ownership. .is-pop is last
    // encounter's fill blip — clear it here so it can be replayed.
    if (elNameTomato) {
      elNameTomato.classList.add('is-silhouette');
      elNameTomato.classList.remove('is-pop');
    }
    // First catch: say what the gold button does. elSub is empty until the
    // catch anyway, and holds its line height either way, so nothing moves.
    elSub.textContent = st.firstCatch ? T('PRESS CATCH! TO THROW YOUR TOMATO') : '';
    elSub.style.color = '';
    const isShiny = mon.shiny || false;
    const isDark  = mon.dark  || false;
    // The banner is display:block, so an empty-but-present span would still
    // take a line and push the stage down on ordinary encounters.
    elRarity.hidden = !fillRarityLabels(elRarity, mon, { shiny: isShiny, dark: isDark });
    if (elTags) {
      elTags.innerHTML = '';
      // Show only the mon's normal type badge(s) — shiny/dark status is shown in the rarity slot.
      // { frame: true } gives each one the LV badge's outline, to match the
      // LV badge sitting opposite it in the same topbar.
      if (typeof makeTypeBadges === 'function' && mon.type) {
        elTags.appendChild(makeTypeBadges(mon.type, { frame: true }));
      }
    }
    if (elLevel) { elLevel.textContent = T('LV {n}', { n: st.monLevel }); elLevel.style.display = ''; }

    // Reset button state for repeat encounters
    btnThrow.hidden      = false;
    btnFlee.hidden       = false;
    btnCatchNext.hidden  = true;
    btnCatchDex.hidden   = true;
    btnCatchShare.hidden = true;
    elControls.classList.remove('postcatch');
    if (elShareMsg) { elShareMsg.textContent = ''; elShareMsg.classList.remove('is-shown', 'is-bad'); }

    // Pomodex progress — hidden until this catch is confirmed. Capture how
    // many unique entries the player has right now so the catch screen can
    // tick it up afterwards.
    if (elDexProg) {
      elDexProg.hidden = true;
      if (elDexCount) elDexCount.classList.remove('is-tick');
    }
    st.dexBefore = null;
    st.dexAfter  = null;
    if (typeof Collection !== 'undefined' && typeof Collection.getCaughtNames === 'function') {
      Collection.getCaughtNames()
        .then(names => {
          st.dexBefore = names.size;
          // Fill in the tomato marker now that we know if this species is owned.
          if (elNameTomato) elNameTomato.classList.toggle('is-silhouette', !names.has(mon.name));
        })
        .catch(() => { st.dexBefore = null; });
    }

    enableButtons(false); // disabled until 'idle' phase

    // Shiny / dark wild mons get their own reveal sting instead of the plain
    // two-hit announcement — a bright rising sparkle for shiny, a low ominous
    // stab for dark.
    //
    // Those two wait for the session-end chime to ring out first ({ after }).
    // An encounter always follows a finished focus session, so the chime's
    // four drawn-out notes are still sounding when this fires, and the sting —
    // the whole point of a rare spawn — was buried underneath them. The plain
    // announcement is a short blunt double-blip that cuts through fine, so it
    // stays immediate and keeps the encounter feeling instant.
    if (isShiny || isDark) SFX.play(isShiny ? 'shinyAppear' : 'darkAppear', { after: true });
    else                   SFX.play('encounter');
    // Always after, even for a plain encounter: that one fires immediately
    // (so it still cuts through the tail of the session-end chime, see
    // above), but the cry should land once the chime has actually finished
    // rather than overlapping it.
    SFX.cry(mon.dexNum, { after: true });
    startReminderCry();

    // Flash transition, then reveal the encounter overlay.
    runFlashTransition(() => {
      overlay.classList.add('active');
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(tick);
    });
  }

  function throw_() {
    if (st.phase !== 'idle') return;
    stopReminderCry();
    SFX.play('throw');
    enableButtons(false);
    if (st.firstCatch) elSub.textContent = '';

    // Measure where the throw button sits relative to the canvas so the
    // tomato arc can originate from that screen position.
    const cr = canvas.getBoundingClientRect();
    const br = btnThrow.getBoundingClientRect();
    st.throwStartX = (br.left + br.width  / 2 - cr.left) * (SIZE / cr.width);
    st.throwStartY = (br.top  + br.height / 2 - cr.top)  * (H    / cr.height) + THROW_Y_SHIFT;

    st.phase = 'throwing';
    st.frame = 0;
  }

  function flee() {
    if (st.phase !== 'idle') return;
    stopReminderCry();
    const p = pending();
    if (p) { p.resolved = true; writePending(p); }
    if (typeof saveExp === 'function') saveExp(7);
    elSub.textContent = T('YOU FLED SAFELY.');
    if (typeof FirstCatchRing !== 'undefined') FirstCatchRing.clear();
    close();
  }

  // Hold the outgoing overlay until the incoming card has finished animating
  // in, then drop it. Both cards enter on the mon-info-appear keyframes, which
  // start at opacity 0 — so whatever sits behind them is visible through the
  // whole 300-350ms fade, not just for the frame the class changes on. Raising
  // the card first and dropping this overlay immediately still played that
  // fade over the timer screen. Waiting for animationend means it plays over
  // the encounter overlay instead, and reads as a crossfade.
  //
  // animationend bubbles, so the listener has to ignore animations finishing
  // on the card's own children. The timeout is the backstop for when no
  // animation runs at all — prefers-reduced-motion, or a browser that never
  // fires the event — where waiting forever would strand the overlay up.
  function afterCardAppears(el) {
    return new Promise(resolve => {
      if (!el) return resolve();
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        el.removeEventListener('animationend', onEnd);
        clearTimeout(timer);
        resolve();
      };
      const onEnd = e => { if (e.target === el) finish(); };
      el.addEventListener('animationend', onEnd);
      const timer = setTimeout(finish, 600);
    });
  }

  // Build a branded card for SHARE rather than a bare grab of the live
  // encounter canvas (which is transparent apart from the mon + platform —
  // no name, no level, no PomoMons branding, so it read as a random cutout
  // sprite once posted anywhere). Same forest backdrop as the rest of the
  // app, the mon on its usual ground platform, its name/level/variant, and
  // a footer. Pure canvas drawing, no DOM — every image it touches
  // (backgrounds, ground, mon sprite) is already loaded by postcatch time,
  // so this runs synchronously (required — see shareCatch's own comment).
  function buildShareCanvas() {
    const mon = st.mon;
    const W = 900, H2 = 1125;
    const sc = document.createElement('canvas');
    sc.width = W; sc.height = H2;
    const c = sc.getContext('2d');

    const isFocus = document.body.classList.contains('run-focus');
    const bg = getShareBg(isFocus ? 'focus' : 'default');
    if (bg.complete && bg.naturalWidth) {
      const s  = Math.max(W / bg.naturalWidth, H2 / bg.naturalHeight);
      const dw = bg.naturalWidth * s, dh = bg.naturalHeight * s;
      c.drawImage(bg, (W - dw) / 2, (H2 - dh) / 2, dw, dh);
    } else {
      c.fillStyle = isFocus ? '#af4d4d' : '#228674';
      c.fillRect(0, 0, W, H2);
    }

    // Darken top/bottom a touch so white text stays legible over sky or trees.
    const grad = c.createLinearGradient(0, 0, 0, H2);
    grad.addColorStop(0,    'rgba(0,0,0,.5)');
    grad.addColorStop(0.2,  'rgba(0,0,0,.05)');
    grad.addColorStop(0.78, 'rgba(0,0,0,.05)');
    grad.addColorStop(1,    'rgba(0,0,0,.6)');
    c.fillStyle = grad;
    c.fillRect(0, 0, W, H2);

    const FONT = '"Press Start 2P", monospace';
    const shadow = (on) => {
      c.shadowColor = 'rgba(0,0,0,.55)';
      c.shadowOffsetX = on ? 3 : 0;
      c.shadowOffsetY = on ? 3 : 0;
    };

    // Wordmark — tomato + POMO (white) + MONS (gold), same split as the
    // in-page header.
    c.textBaseline = 'alphabetic';
    c.font = `40px ${FONT}`;
    const wPomo = c.measureText('\u{1F345} POMO').width;
    let x = W / 2 - (wPomo + c.measureText('MONS').width) / 2;
    shadow(true);
    c.textAlign = 'left';
    c.fillStyle = '#fff';
    c.fillText('\u{1F345} POMO', x, 100);
    x += wPomo;
    c.fillStyle = '#ffd600';
    c.fillText('MONS', x, 100);

    // Badges — LV always, RARE/SHINY/DARK when they apply. Sized/paired as a
    // centred group, same trick as the wordmark above.
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `16px ${FONT}`;
    shadow(false);
    const badges = [{ text: `LV ${st.monLevel || 1}`, bg: '#ffd600', fg: '#1a0a00' }];
    if (mon.rare)       badges.push({ text: 'RARE',  bg: '#d980fa', fg: '#2e0a3d' });
    if (mon.dark)       badges.push({ text: 'DARK',  bg: '#141414', fg: '#fff'    });
    else if (mon.shiny) badges.push({ text: 'SHINY', bg: '#f1c40f', fg: '#5c4400' });
    const gap = 14, padX = 18, pillH = 40;
    const widths = badges.map(b => c.measureText(b.text).width + padX * 2);
    let bx = W / 2 - (widths.reduce((a, b) => a + b, 0) + gap * (badges.length - 1)) / 2;
    const badgeY = 160;
    badges.forEach((b, i) => {
      const w = widths[i];
      c.fillStyle = b.bg;
      c.beginPath();
      c.roundRect(bx, badgeY - pillH / 2, w, pillH, 8);
      c.fill();
      c.fillStyle = b.fg;
      c.fillText(b.text, bx + w / 2, badgeY + 1);
      bx += w + gap;
    });

    // Mon name
    c.textBaseline = 'alphabetic';
    c.font = `30px ${FONT}`;
    c.fillStyle = '#fff';
    shadow(true);
    c.fillText(mon.name.toUpperCase(), W / 2, 235);

    // Ground platform + mon, same art as the encounter screen itself.
    shadow(false);
    const stageCX = W / 2, stageCY = 640;
    let standY = stageCY; // falls back to the old fixed spot if the ground art isn't ready
    if (_groundImg.complete && _groundImg.naturalWidth) {
      const pw = W * 0.82, ph = pw * (230 / 460);
      c.imageSmoothingEnabled = false;
      const groundTop = stageCY + 55 - ph / 2;
      c.drawImage(_groundImg, stageCX - pw / 2, groundTop, pw, ph);
      // The oval's widest row — the depth that reads as the middle of the
      // platform rather than its back lip or front edge — sits 45% down
      // Ground2.png's own art. Same derivation as ENC_GROUND_Y above, same
      // source art, so the same fraction applies here.
      standY = groundTop + ph * 0.45;
    }
    const shiny = (mon.shiny && !mon.dark) || false;
    const scale = MonSprite.sizeScale(mon, 460, 2.2, shiny);
    // Bottom-anchor on the mon's actual ART, not the centre of its sprite box.
    // Sheets carry wildly different amounts of transparent padding per
    // species (see artBottomFraction), so centring every mon on one fixed
    // point left tall/padded forms — Strangletti, Guacamonger, Cocokong,
    // Portobellord, Pikeapple, Idabro — with their feet buried in the
    // treeline below the platform instead of standing on it. Mirrors
    // EncounterScreen's monRestY(), the fix already applied there.
    const srcW = MonSprite.nativeFrameW(mon, shiny);
    const monSize = srcW !== null ? MonSprite.displaySize(srcW, 460) : null;
    const monY = monSize
      ? standY + monSize / 2 - MonSprite.artBottomFraction(mon, shiny) * monSize
      : stageCY;
    MonSprite.drawOnCtx(c, mon, stageCX, monY, { scale, shiny: mon.shiny || false, dark: mon.dark || false });

    // Caption + footer
    c.textBaseline = 'alphabetic';
    c.font = `20px ${FONT}`;
    c.fillStyle = '#ffd600';
    shadow(true);
    c.fillText('WAS CAUGHT!', W / 2, 985);
    shadow(false);
    c.font = `13px ${FONT}`;
    c.fillStyle = 'rgba(255,255,255,.85)';
    c.fillText('pomomons.io', W / 2, 1065);

    return sc;
  }

  // Share the catch. On mobile / anything with a native share sheet this
  // hands off to navigator.share (the only path that actually lists Discord's
  // app, iMessage, etc.). On desktop there's no sheet, so instead of a blind
  // clipboard copy we open a preview modal showing the branded card, and the
  // player copies or saves it from there — each modal button being its own
  // fresh user gesture, which is what clipboard.write() needs. Doesn't touch
  // the encounter overlay: NEXT/INFO stay available afterwards either way.
  async function shareCatch() {
    const mon     = st.mon;
    const variant = mon.shiny ? 'shiny ' : mon.dark ? 'dark ' : '';
    const text    = `I just caught a ${variant}${mon.name} on PomoMons! \u{1F345}`;
    const url     = 'https://pomomons.io';

    // Desktop: preview modal instead of a silent copy.
    if (!navigator.share && openSharePreview(text, url)) return;

    // Built synchronously (toDataURL + atob) rather than the async
    // canvas.toBlob — share() requires a live user gesture, and awaiting
    // toBlob() first was long enough in testing to lose it: share() then
    // rejected silently (not AbortError) and SHARE quietly did nothing.
    let blob = null;
    try {
      const dataUrl = buildShareCanvas().toDataURL('image/png');
      const base64  = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const binary  = atob(base64);
      const bytes   = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      blob = new Blob([bytes], { type: 'image/png' });
    } catch (_) { /* snapshot is a nice-to-have, not required to share */ }
    const file = blob ? new File([blob], 'pomomon-catch.png', { type: 'image/png' }) : null;

    if (navigator.share) {
      const withFile = file && navigator.canShare && navigator.canShare({ files: [file] });
      try {
        await navigator.share(withFile ? { text, url, files: [file] } : { text, url });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // user backed out of the sheet
      }
    }

    // Share sheet missing (openSharePreview couldn't find its markup) or it
    // errored: last-resort plain clipboard copy.
    await copyShareToClipboard(blob, text, url, elShareMsg);
  }

  // Copy the caption + card image to the clipboard. Image + text together
  // when the API supports it (Chrome/Edge) so pasting into Discord brings
  // both; plain text otherwise, and also if the image attempt is what fails.
  // Raced against a 2s timeout: with no live gesture, clipboard calls don't
  // reject — they hang forever — and an honest failure beats a dead button.
  async function copyShareToClipboard(blob, text, url, msgEl) {
    const withTimeout = p => Promise.race([
      p, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
    ]);
    const ok = () => say(msgEl, T('Copied! Paste it in Discord or anywhere.'));
    // Image first, alone: it's the most widely supported shape (Chrome, Edge,
    // Safari, Firefox) and mixing text/plain in is what some browsers refuse.
    // Then image + text, then text only. The old code fell straight from the
    // combined attempt to text-only and still said "Copied!", so a player whose
    // image copy failed got a caption on the clipboard and no picture.
    if (blob && typeof ClipboardItem !== 'undefined' && navigator.clipboard && navigator.clipboard.write) {
      const attempts = [
        { 'image/png': blob },
        { 'image/png': blob, 'text/plain': new Blob([`${text} ${url}`], { type: 'text/plain' }) },
      ];
      for (const items of attempts) {
        try {
          await withTimeout(navigator.clipboard.write([new ClipboardItem(items)]));
          return ok();
        } catch (_) { /* try the next shape */ }
      }
    }
    try {
      await withTimeout(navigator.clipboard.writeText(`${text} ${url}`));
      // Be honest: only the caption made it, not the picture.
      say(msgEl, blob
        ? T("Copied the text, but the image wouldn't copy. Use SAVE instead.")
        : T('Copied! Paste it in Discord or anywhere.'));
    } catch (__) {
      say(msgEl, T("Couldn't copy — try again?"), true);
    }
  }

  // Turn a canvas into a PNG Blob synchronously (toDataURL + atob), so the
  // caller keeps the click's user gesture for clipboard.write().
  function canvasToPngBlob(cv) {
    try {
      const dataUrl = cv.toDataURL('image/png');
      const base64  = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const binary  = atob(base64);
      const bytes   = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: 'image/png' });
    } catch (_) { return null; }
  }

  // Desktop-only preview modal. Drops the freshly built catch card into
  // #share-preview-frame and shows it with COPY / SAVE / CLOSE. Returns
  // false (so shareCatch can fall back) if the markup isn't present.
  let _sharePrevWired = false;
  let _sharePrev = { text: '', url: '' };
  function openSharePreview(text, url) {
    const modal = document.getElementById('share-preview');
    const frame = document.getElementById('share-preview-frame');
    const msgEl = document.getElementById('share-preview-msg');
    if (!modal || !frame) return false;

    _sharePrev = { text, url };
    frame.replaceChildren(buildShareCanvas());
    if (msgEl) { msgEl.textContent = ''; msgEl.classList.remove('is-bad', 'is-shown'); }

    if (!_sharePrevWired) {
      _sharePrevWired = true;
      const close = () => {
        modal.classList.remove('active');
        modal.setAttribute('aria-hidden', 'true');
      };
      document.getElementById('btn-share-close')?.addEventListener('click', close);
      modal.addEventListener('click', e => { if (e.target === modal) close(); });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && modal.classList.contains('active')) close();
      });
      document.getElementById('btn-share-copy')?.addEventListener('click', () => {
        const cv = frame.querySelector('canvas');
        copyShareToClipboard(cv && canvasToPngBlob(cv), _sharePrev.text, _sharePrev.url, msgEl);
      });
      document.getElementById('btn-share-save')?.addEventListener('click', () => {
        const cv = frame.querySelector('canvas');
        if (!cv) return;
        const a = document.createElement('a');
        a.href = cv.toDataURL('image/png');
        a.download = 'pomomon-catch.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        say(msgEl, T('Saved to your downloads.'));
      });
    }

    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    return true;
  }

  function say(el, text, bad) {
    if (!el) return;
    clearTimeout(el._hideTimer);
    el.textContent = text;
    el.classList.toggle('is-bad', !!bad);
    el.classList.add('is-shown');
    el._hideTimer = setTimeout(() => el.classList.remove('is-shown'), 3500);
  }

  // Raise the info card BEFORE dropping the encounter overlay, not after. Its
  // start() awaits an IndexedDB read (the caught-names set for the evolution
  // chain) before it shows anything, so hiding the encounter overlay up front
  // left nothing covering the timer screen for those frames too. The info card
  // is z-index 170 against the encounter overlay's 100, so it covers it from
  // the moment it appears.
  async function openMonInfo() {
    stopReminderCry();
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (typeof FirstCatchRing !== 'undefined') FirstCatchRing.clear();
    try {
      await MonInfoScreen.start(st.mon, onDone, { chooseNext: true });
      await afterCardAppears(document.getElementById('mon-info-overlay'));
    } finally {
      // finally, so a failed lookup can't strand the player on the encounter
      // overlay with a dead NEXT button.
      overlay.classList.remove('active');
    }
  }

  // Skip the mon-info card and open the caught mon's own detail card —
  // the same card My Mons opens. Falls back to the collection screen if the
  // record couldn't be resolved.
  //
  // Its BACK button leads to the post-catch card, not the timer: INFO is a
  // detour off the same flow NEXT runs, so the player still gets the evolution
  // chain and the choice of what to do next. That also means onDone is handed
  // over rather than fired here — it awards the pal's XP and starts the next
  // session, so it has to run exactly once, and the post-catch card owns it
  // from the moment the detail card opens.
  async function openCaughtInfo() {
    stopReminderCry();
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    // The encounter overlay stays up under the detail card, so a ring left on
    // NEXT would float over it.
    if (typeof FirstCatchRing !== 'undefined') FirstCatchRing.clear();

    // Same ordering as openMonInfo above: resolve everything this needs while
    // the encounter overlay is still up, open the destination, and only then
    // take the overlay down. Tearing it down first (and running onDone, which
    // puts the timer screen back) meant the wait on st.caughtKey was spent
    // looking at the timer screen.
    await st.caughtKey;   // the record needs its real key before equip/rename work
    const rec  = st.caughtRec;
    const base = rec && typeof MONS !== 'undefined' ? MONS.find(m => m.id === rec.id) : null;

    const toDetail = !!(base && typeof Collection !== 'undefined' && Collection.openMonDetail);

    if (toDetail) {
      Collection.openMonDetail(base, rec, {
        // Raised while the detail card is still up (both overlays are z-index
        // 170, and this one is earlier in the DOM, so it sits behind until the
        // detail card comes down) — the player never sees the timer flash past.
        onClose: async () => {
          await MonInfoScreen.start(st.mon, onDone, { chooseNext: true });
          await afterCardAppears(document.getElementById('mon-info-overlay'));
        },
      });
      // Same 0.3s opacity-0 entry as the info card — hold this overlay behind
      // it until it lands. The My Mons fallback below is a screen, not an
      // overlay, and has no entry animation to wait on.
      await afterCardAppears(document.getElementById('mon-detail-overlay'));
    } else if (typeof showScreen === 'function') {
      showScreen('mymons');
    }

    overlay.classList.remove('active');
    // Only the fallback ends the encounter here; see the note above.
    if (!toDetail && typeof onDone === 'function') onDone();
  }

  function close() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    // Short delay so the player can read the result text
    setTimeout(() => {
      overlay.classList.remove('active');
      if (typeof onDone === 'function') onDone();
    }, st.phase === 'done' ? 0 : 1400);
  }

  return { start, pending, clearPending };
})();

// ── Evolution Screen ───────────────────────────────────────
// Full-screen cinematic triggered when the active companion levels past
// an evolution threshold. All sprite drawing uses MonSprite.drawOnCtx.
const EvolutionScreen = (() => {
  const SIZE = 200;

  let overlay, canvas, ctx, elMsg, elSub, elHint, btnDismiss, btnStop,
      wrapDismiss, wrapStop;
  let rafId = null, onDone = null, onCancel = null, autoDismissTimer = null;
  let cancelPending = null;   // in-flight decline write; dismiss waits on it

  const clock = frameClock();

  const st = {
    phase:    'idle',  // blackin|text1|silhouette|flash|reveal|stopped|done
    frame:    0,       // phase clock in 60fps frames
    bobFrame: 0,
    fromMon:  null,   // base stage (before evolution)
    toMon:    null,   // new stage (after evolution)
    atLevel:  null,   // the evolution's own threshold — what a STOP records
    dpr:      1,
  };

  // STOP is offered up to the reveal and no further. Once the new form is on
  // screen with its name under it, taking it away again would read as the game
  // changing its mind rather than the player stopping something.
  const STOPPABLE = { blackin: 1, text1: 1, silhouette: 1, flash: 1 };

  // Frames into 'flash' at which the silhouette swaps, gaps shrinking from 8
  // frames to 2 — 16 swaps, ending on the old form, filling the same 64 frames
  // the old fixed 4-frame strobe did.
  const FLASH_SWAPS = [8, 7, 6, 6, 5, 5, 4, 4, 3, 3, 3, 2, 2, 2, 2, 2]
    .reduce((acc, gap) => (acc.push((acc[acc.length - 1] || 0) + gap), acc), []);

  // Shiny and dark are recoloured with a canvas filter over the same PNG, and
  // that filter is only applied when drawOnCtx is told about it. Neither draw
  // below used to pass the flags, so a shiny or dark mon evolved as its plain
  // self — both the before and the after. The flags ride on the mon object
  // here, the way CatchScreen, MonInfoScreen and the companion canvas all read
  // them, so a caller only has to hand over a mon that knows what it is.
  //
  // During the fade-in the shiny sparkle comes up at full strength, because
  // drawOnCtx paints it outside the alpha it gives the sprite. Left as is: it
  // lasts a second and reads as part of the build-up.
  function variantOf(mon) {
    return { shiny: !!(mon && mon.shiny), dark: !!(mon && mon.dark) };
  }

  // Draw mon as a pure-white silhouette
  function drawSilhouette(mon, alpha, scale, bobY) {
    const white = { ...mon, color: '#ffffff', accent: '#ffffff' };
    MonSprite.drawOnCtx(ctx, white, SIZE / 2, SIZE / 2 + (bobY || 0),
      { scale: scale || 1, alpha: alpha !== undefined ? alpha : 1, ...variantOf(mon) });
  }

  // Draw mon in full colour
  function drawColored(mon, bobY) {
    MonSprite.drawOnCtx(ctx, mon, SIZE / 2, SIZE / 2 + (bobY || 0),
      { scale: 1, ...variantOf(mon) });
  }

  // Same clock as the encounter screen, for the same reason: this runs straight
  // after a catch, inside the very window where a just-woken tab is still short
  // of 60fps. Cues that used to test `f === 1` now fire on the handover into
  // their phase, since a time-based clock steps over any exact value.
  function tick(now) {
    const prev = st.frame;
    const step = clock.step(now);
    st.frame    += step;
    st.bobFrame += step;
    const f = st.frame;
    const crossed = at => prev < at && f >= at;
    ctx.clearRect(0, 0, SIZE, SIZE);

    if (st.phase === 'blackin') {
      // Silhouette of old mon fades in over 60 frames
      drawSilhouette(st.fromMon, Math.min(1, f / 60));
      if (f >= 60) {
        st.phase = 'text1';
        st.frame -= 60;
        elMsg.textContent = T('WHAT? {name} IS EVOLVING!', { name: st.fromMon.name.toUpperCase() });
        elMsg.style.opacity = '1';
        SFX.startLoop();
      }

    } else if (st.phase === 'text1') {
      drawSilhouette(st.fromMon, 1);
      if (f >= 40) { st.phase = 'silhouette'; st.frame -= 40; }

    } else if (st.phase === 'silhouette') {
      // Silhouette bobs gently for ~2 s
      const bobY = Math.sin(st.bobFrame / 22) * 8;
      drawSilhouette(st.fromMon, 1, 1, bobY);
      if (f >= 120) {
        st.phase = 'flash';
        st.frame -= 120;
        elMsg.style.opacity = '0';
        SFX.play('evoCharge');
      }

    } else if (st.phase === 'flash') {
      // Alternate old / new silhouette, faster and faster, the way Gen 1/2
      // Pokémon do it (see FLASH_SWAPS).
      let swaps = 0;
      while (swaps < FLASH_SWAPS.length && f >= FLASH_SWAPS[swaps]) swaps++;
      drawSilhouette(swaps % 2 === 1 ? st.toMon : st.fromMon, 1);
      // Last chance to stop it goes with the handover into 'reveal' — the same
      // place every other phase change does its UI work, so it can't be missed
      // by a clock that steps over an exact frame number.
      if (f >= 64) {
        st.phase = 'reveal'; st.frame -= 64; hideStop();
        // The tune cuts on the change, the sparkle plays into the silence,
        // and the new form's cry waits for it to finish.
        SFX.stopLoop();
        SFX.play('evoSparkle');
        SFX.cry(st.toMon.dexNum, { after: true });
      }

    } else if (st.phase === 'reveal') {
      const bobY = Math.sin(st.bobFrame / 22) * 8;
      if (f <= 18) {
        // Brief strobe: silhouette ↔ colour
        if (Math.floor(f / 3) % 2 === 0) drawColored(st.toMon, bobY);
        else drawSilhouette(st.toMon, 1, 1, bobY);
      } else {
        drawColored(st.toMon, bobY);
        if (crossed(19)) {
          elMsg.textContent =
            T('{from} EVOLVED INTO {to}!', { from: st.fromMon.name.toUpperCase(), to: st.toMon.name.toUpperCase() });
          elMsg.style.opacity = '1';
          elSub.textContent  = T('CONGRATULATIONS!');
          elSub.style.opacity = '1';
        }
      }
      if (f >= 120) {
        st.phase = 'done';
        st.frame -= 120;
        SFX.play('evoFanfare');
        showDismiss(T('AWESOME!'));
        autoDismissTimer = setTimeout(dismiss, 4000);
      }

    } else if (st.phase === 'done') {
      drawColored(st.toMon, Math.sin(st.bobFrame / 22) * 8);

    } else if (st.phase === 'stopped') {
      // The pal that is staying as it is, in full colour and still bobbing —
      // the point being that nothing bad happened to it.
      drawColored(st.fromMon, Math.sin(st.bobFrame / 22) * 8);
    }

    rafId = requestAnimationFrame(tick);
  }

  // Hiding the WRAPPER, not the button. .pxb paints the button's frame with
  // its own background showing through its padding, so a transparent button
  // inside a visible wrapper leaves the frame drawn — and because the two
  // wrappers are stacked in one grid cell, that frame lands across the button
  // underneath and eats the clicks meant for it.
  function hideStop() {
    if (wrapStop) wrapStop.hidden = true;
    if (btnStop)  btnStop.style.pointerEvents = 'none';
    if (elHint)   elHint.hidden = true;
  }

  function showDismiss(label) {
    btnDismiss.textContent         = label;
    btnDismiss.style.pointerEvents = 'auto';
    if (wrapDismiss) wrapDismiss.hidden = false;
  }

  // Stops the evolution. The pal keeps the level it just earned and stays in
  // the form it is in; the refusal is persisted by the caller's onCancel, which
  // is handed the evolution's own threshold level.
  //
  // Guarded on the phase rather than on the button's own state: pointer-events
  // is a style, and a double-tap or a stray keyboard activation can land after
  // the reveal has begun. Stopping then would undo an evolution the player has
  // already been shown and congratulated for.
  function stop() {
    if (!STOPPABLE[st.phase]) return;
    if (autoDismissTimer) { clearTimeout(autoDismissTimer); autoDismissTimer = null; }

    st.phase = 'stopped';
    st.frame = 0;
    hideStop();

    elMsg.textContent   = T('{name} STOPPED EVOLVING!', { name: st.fromMon.name.toUpperCase() });
    elMsg.style.opacity = '1';
    elSub.textContent   = T('IT STAYS A {name}.', { name: st.fromMon.name.toUpperCase() });
    elSub.style.opacity = '1';
    // As in the originals: the tune cuts and the old form cries — no jingle.
    SFX.stopLoop();
    SFX.play('evoPowerDown');
    SFX.cry(st.fromMon.dexNum, { after: true });

    // Fired here, not in dismiss(): dismiss() can be reached by the 4s
    // auto-timer, and the write has to be in flight before onDone re-renders
    // any screen that derives the form from the level.
    cancelPending = typeof onCancel === 'function'
      ? Promise.resolve(onCancel(st.atLevel)).catch(() => {})
      : null;

    showDismiss(T('OK'));
    autoDismissTimer = setTimeout(dismiss, 4000);
  }

  // The overlay covers My Mons, and the 4s auto-timer can close it under a
  // click the player aimed at AWESOME/OK — which then lands on the mon card
  // beneath and opens its detail screen. Eat clicks briefly after closing.
  // Capture phase on document runs before every card's own handler; the click
  // that triggered dismiss() is already past capture, so it is unaffected.
  function swallowClicks(ms) {
    const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
    document.addEventListener('click', eat, true);
    setTimeout(() => document.removeEventListener('click', eat, true), ms);
  }

  function dismiss() {
    if (autoDismissTimer) { clearTimeout(autoDismissTimer); autoDismissTimer = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    hideStop();
    SFX.stopLoop();
    overlay.classList.remove('active');
    swallowClicks(500);
    // Told apart by phase, the same way stop() itself is guarded: 'stopped'
    // only ever gets there through stop(). A caller that re-offers a declined
    // evolution needs to know which of the two happened — accepting has to
    // undo the decline, and only when the player didn't just repeat it.
    const wasStopped = st.phase === 'stopped';
    const finish = () => { if (typeof onDone === 'function') onDone(wasStopped); };
    // onDone re-renders My Mons and the companion box, both of which read the
    // record. Waiting on the decline write means they can't repaint the form
    // the player just refused. The localStorage mirror is synchronous, so only
    // the IDB write is ever actually outstanding.
    if (cancelPending) { const p = cancelPending; cancelPending = null; p.then(finish); }
    else finish();
  }

  // params: { fromMon, toMon, atLevel }   doneCb: called after dismiss
  // cancelCb: called with the evolution's threshold level if the player stops
  // it. May return a promise; dismiss waits on it before doneCb runs. Omit it
  // and the STOP button is not offered — a caller that cannot persist the
  // refusal must not show a button that silently does nothing.
  function start(params, doneCb, cancelCb) {
    if (!overlay) {
      overlay    = document.getElementById('evolution-overlay');
      canvas     = document.getElementById('evolution-canvas');
      ctx        = canvas.getContext('2d');
      elMsg      = document.getElementById('evolution-msg');
      elSub      = document.getElementById('evolution-sub');
      elHint     = document.getElementById('evolution-hint');
      btnDismiss = document.getElementById('btn-evo-dismiss');
      btnStop    = document.getElementById('btn-evo-stop');
      wrapDismiss = document.getElementById('evo-dismiss-wrap');
      wrapStop    = document.getElementById('evo-stop-wrap');

      st.dpr = window.devicePixelRatio || 1;
      if (st.dpr !== 1) {
        canvas.width  = SIZE * st.dpr;
        canvas.height = SIZE * st.dpr;
        // Buffer size IS layout size without a CSS size — see the note on
        // MonDetailCanvas.start(). The stylesheet pins this too; both are here
        // so editing one can't silently undo the other.
        canvas.style.width  = SIZE + 'px';
        canvas.style.height = SIZE + 'px';
        ctx.scale(st.dpr, st.dpr);
      }

      btnDismiss.addEventListener('click', dismiss);
      if (btnStop) btnStop.addEventListener('click', stop);
    }

    onDone        = doneCb;
    onCancel      = typeof cancelCb === 'function' ? cancelCb : null;
    cancelPending = null;
    st.fromMon    = params.fromMon;
    st.toMon      = params.toMon;
    // The threshold this evolution starts at, which is what a refusal records.
    // getMonStage returns the base spread with the evolution's fields over it,
    // so toMon carries its own atLevel; params.atLevel is there for a caller
    // that builds the stages some other way.
    st.atLevel    = params.atLevel || (params.toMon && params.toMon.atLevel) || null;
    st.phase      = 'blackin';
    st.frame      = 0;
    st.bobFrame   = 0;
    clock.reset();
    autoDismissTimer = null;

    elMsg.textContent  = '';
    elMsg.style.opacity = '0';
    elSub.textContent  = '';
    elSub.style.opacity = '0';
    btnDismiss.textContent         = T('AWESOME!');
    btnDismiss.style.pointerEvents = 'none';
    if (wrapDismiss) wrapDismiss.hidden = true;

    // No threshold to record means no way to make a refusal stick, so the
    // button stays down rather than lying about what it does.
    const canStop = !!(onCancel && st.atLevel);
    if (wrapStop) wrapStop.hidden = !canStop;
    if (btnStop)  btnStop.style.pointerEvents = canStop ? 'auto' : 'none';
    if (elHint)   elHint.hidden = !canStop;

    overlay.classList.add('active');
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);

    // Both wait their turn: a smoothie plays levelUp just before opening this.
    SFX.play('evoTink', { after: true });
    SFX.cry(st.fromMon.dexNum, { after: true });
  }

  return { start };
})();

// ── Catch Screen ───────────────────────────────────────────
// Full-screen congratulations overlay shown after a successful catch.
// Displays the mon sprite (bobbing), a "GOTCHA!" headline, and a fanfare.
const CatchScreen = (() => {
  const SIZE = 200;

  let overlay, canvas, ctx, elName, elShiny, btnContinue;
  let rafId = null, onDone = null, autoDismissTimer = null;

  const clock = frameClock();
  const st = { frame: 0, mon: null, dpr: 1 };

  function tick(now) {
    st.frame += clock.step(now);
    ctx.clearRect(0, 0, SIZE, SIZE);
    const bobY  = Math.sin(st.frame / 22) * 6;
    const scale = MonSprite.sizeScale(st.mon, SIZE * 0.92, 1.5, (st.mon.shiny && !st.mon.dark) || false);
    MonSprite.drawOnCtx(ctx, st.mon, SIZE / 2, SIZE / 2 + bobY,
      { scale, shiny: st.mon.shiny || false, dark: st.mon.dark || false });
    rafId = requestAnimationFrame(tick);
  }

  function dismiss() {
    if (autoDismissTimer) { clearTimeout(autoDismissTimer); autoDismissTimer = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    overlay.classList.remove('active');
    if (typeof onDone === 'function') onDone();
  }

  function start(mon, doneCb) {
    if (!overlay) {
      overlay     = document.getElementById('catch-overlay');
      canvas      = document.getElementById('catch-canvas');
      ctx         = canvas.getContext('2d');
      elName      = document.getElementById('catch-name');
      elShiny     = document.getElementById('catch-shiny');
      btnContinue = document.getElementById('btn-catch-continue');

      st.dpr = window.devicePixelRatio || 1;
      if (st.dpr !== 1) {
        canvas.width  = SIZE * st.dpr;
        canvas.height = SIZE * st.dpr;
        // Buffer size IS layout size without a CSS size — see the note on
        // MonDetailCanvas.start(). The stylesheet pins this too; both are here
        // so editing one can't silently undo the other.
        canvas.style.width  = SIZE + 'px';
        canvas.style.height = SIZE + 'px';
        ctx.scale(st.dpr, st.dpr);
      }

      btnContinue.addEventListener('click', dismiss);
    }

    onDone    = doneCb;
    st.mon    = mon;
    st.frame  = 0;

    elName.textContent  = mon.name.toUpperCase();
    elShiny.textContent = mon.dark ? T('🖤 DARK!') : mon.shiny ? T('✨ SHINY!') : '';

    overlay.classList.add('active');
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);

    SFX.play('fanfare');
    autoDismissTimer = setTimeout(dismiss, 6000);
  }

  return { start };
})();

// ── Mon Info Screen ────────────────────────────────────────
// Shown after every successful catch. Displays the caught mon's animated
// sprite and full evolution chain so the player can learn about their new pal.
const MonInfoScreen = (() => {
  // The post-catch footer's buttons, by the mode each one selects. app.js
  // owns NextSession (which mode is suggested, and what the player picked).
  const NEXT_BTN_IDS   = { focus: 'btn-next-focus', short: 'btn-next-short', long: 'btn-next-long' };
  const CANVAS_SIZE    = 200;   // main sprite canvas logical size
  const EVO_NODE_SIZE  = 64;    // mini evo-chain canvas logical size

  let overlay, canvas, ctx, elName, elRarity, elChain, btnDone, nextWrap;
  let rafId  = null;
  let onDone = null;

  const clock = frameClock();
  const st = { frame: 0, mon: null, dpr: 1 };

  // ── Main sprite animation (bobbing) ────────────────────
  function tick(now) {
    st.frame += clock.step(now);
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    const bobY  = Math.sin(st.frame / 22) * 6;
    const scale = MonSprite.sizeScale(st.mon, CANVAS_SIZE * 0.92, 1.5, (st.mon.shiny && !st.mon.dark) || false);
    MonSprite.drawOnCtx(ctx, st.mon, CANVAS_SIZE / 2, CANVAS_SIZE / 2 + bobY,
      { scale, shiny: st.mon.shiny || false, dark: st.mon.dark || false });
    rafId = requestAnimationFrame(tick);
  }

  // ── Build the evolution chain as DOM nodes ──────────────
  function buildEvoChain(mon, ownedNames) {
    const shownMon = st.mon;
    elChain.innerHTML = '';

    const dpr = st.dpr;

    function makeNode(monData, labelText, isBase) {
      const owned = !ownedNames || ownedNames.has(monData.name);
      const node = document.createElement('div');
      node.className = 'evo-node' + (isBase ? ' base' : '');

      const c = document.createElement('canvas');
      c.width  = EVO_NODE_SIZE * dpr;
      c.height = EVO_NODE_SIZE * dpr;
      c.style.width  = EVO_NODE_SIZE + 'px';
      c.style.height = EVO_NODE_SIZE + 'px';
      if (!owned) c.style.filter = 'brightness(0) opacity(0.55)';
      const miniCtx = c.getContext('2d');
      if (dpr !== 1) miniCtx.scale(dpr, dpr);
      const s = MonSprite.sizeScale(monData, EVO_NODE_SIZE * 0.88, 0.9, false);
      MonSprite.drawOnCtx(miniCtx, monData,
        EVO_NODE_SIZE / 2, EVO_NODE_SIZE / 2,
        { scale: s, shiny: mon.shiny || false, dark: mon.dark || false });
      node.appendChild(c);

      const nameEl = document.createElement('p');
      nameEl.className   = 'evo-node-name';
      nameEl.textContent = owned ? monData.name.toUpperCase() : '???';
      if (!owned) nameEl.style.opacity = '0.5';
      node.appendChild(nameEl);

      const lblEl = document.createElement('p');
      lblEl.className   = 'evo-node-label' + (isBase ? ' base-label' : '');
      lblEl.textContent = labelText;
      node.appendChild(lblEl);

      return node;
    }

    function makeArrow() {
      const span = document.createElement('span');
      span.className        = 'evo-arrow';
      span.textContent      = '→';
      span.setAttribute('aria-hidden', 'true');
      return span;
    }

    // Find the true base species by name, regardless of what mon.evolutions
    // says. A Pomodex evolution tile (collection.js's allDexEntries) is built
    // as `{ ...baseMon, ...evo }`, which inherits baseMon's own evolutions
    // array since the evo record doesn't carry one of its own — so an evolved
    // form like Vileplum arrives here still holding a non-empty `evolutions`
    // (pointing at itself). Checking emptiness first used to skip this lookup
    // for exactly that case and render the evolved form as its own "BASE".
    let rootMon = mon;
    if (typeof MONS !== 'undefined') {
      const parent = MONS.find(m => m.evolutions && m.evolutions.some(e => e.name === mon.name));
      if (parent) rootMon = parent;
    }

    // If any chain sprites weren't loaded yet, redraw once they finish — unless
    // the card has moved on to another mon by then.
    const chainMons = [rootMon, ...(rootMon.evolutions || []).map(e => ({ ...rootMon, ...e }))];
    MonSprite.preloadAll(chainMons, () => { if (st.mon === shownMon) buildEvoChain(mon, ownedNames); });

    if (!rootMon.evolutions || rootMon.evolutions.length === 0) {
      elChain.appendChild(makeNode(rootMon, T('FINAL FORM'), true));
      return;
    }

    elChain.appendChild(makeNode(rootMon, T('BASE'), true));

    for (const evo of rootMon.evolutions) {
      elChain.appendChild(makeArrow());
      const evoMon = { ...rootMon, ...evo };
      elChain.appendChild(makeNode(evoMon, T('LV {n}', { n: evo.atLevel }), false));
    }
  }

  // ── dismiss ─────────────────────────────────────────────
  function dismiss() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    overlay.classList.remove('active');
    if (typeof onDone === 'function') onDone();
  }

  // ── public API ───────────────────────────────────────────
  async function start(mon, doneCb, opts) {
    if (!overlay) {
      overlay  = document.getElementById('mon-info-overlay');
      canvas   = document.getElementById('mon-info-canvas');
      ctx      = canvas.getContext('2d');
      elName   = document.getElementById('mon-info-name');
      elRarity = document.getElementById('mon-info-rarity');
      elChain  = document.getElementById('mon-info-evo-chain');
      btnDone  = document.getElementById('btn-mon-info-done');
      nextWrap = document.getElementById('mon-info-next');

      st.dpr = window.devicePixelRatio || 1;
      if (st.dpr !== 1) {
        canvas.width  = CANVAS_SIZE * st.dpr;
        canvas.height = CANVAS_SIZE * st.dpr;
        // Buffer size IS layout size without a CSS size — see the note on
        // MonDetailCanvas.start(). The stylesheet pins this too; both are here
        // so editing one can't silently undo the other.
        canvas.style.width  = CANVAS_SIZE + 'px';
        canvas.style.height = CANVAS_SIZE + 'px';
        ctx.scale(st.dpr, st.dpr);
      }

      btnDone.addEventListener('click', dismiss);
      // The post-catch footer. Each button records the choice and then closes
      // the card exactly as GOT IT! does — app.js applies it once the whole
      // encounter (and any evolution scene) has finished, so nothing here has
      // to know what still has to play out.
      for (const mode of Object.keys(NEXT_BTN_IDS)) {
        const btn = document.getElementById(NEXT_BTN_IDS[mode]);
        if (!btn) continue;
        btn.addEventListener('click', () => {
          if (typeof NextSession !== 'undefined') NextSession.choose(mode);
          dismiss();
        });
      }
    }

    onDone   = doneCb;
    st.mon   = mon;
    st.frame = 0;

    // Which footer this card wears. Opened from the Dex it is just a card to
    // look at, so it keeps GOT IT!; opened after a catch it is the last thing
    // before the timer, so it asks what to do next instead.
    const chooseNext = !!(opts && opts.chooseNext) && typeof NextSession !== 'undefined';
    // Only play the cry here when this card was opened from the Pokédex —
    // the post-catch flow (chooseNext) already played it at the fanfare
    // moment in EncounterScreen, and playing it twice in the same flow would
    // just be noise on top of noise.
    if (!chooseNext) SFX.cry(mon.dexNum);
    // Hide the BUTTON, not its .pxb wrapper: .pxb sets display:flex, which
    // outranks the browser's own [hidden] rule, so a hidden wrapper still
    // renders. `.pxb:has(button[hidden])` (style.css) collapses the frame once
    // the button inside it is hidden — the idiom the rest of the app uses.
    if (btnDone)  btnDone.hidden  = chooseNext;
    if (nextWrap) nextWrap.hidden = !chooseNext;
    if (chooseNext) {
      for (const m of Object.keys(NEXT_BTN_IDS)) {
        const btn = document.getElementById(NEXT_BTN_IDS[m]);
        if (!btn) continue;
        // Swapping the real classes rather than inventing a new one — every V3
        // rule for the gold slab and the dark slab (fill, ring, clip-path, the
        // .pxb:has() ring selectors) then applies with nothing to keep in step.
        //
        // CONTINUE FOCUSING wears the gold slab whether or not it is the
        // suggested mode. It and the due break are the two answers the player
        // is actually weighing; the third is the odd one out, and leaving the
        // "keep working" option in dark grey read as the discouraged choice.
        const gold = m === NextSession.suggested || m === 'focus';
        btn.classList.toggle('btn-primary',    gold);
        btn.classList.toggle('btn-timer-dark', !gold);
      }
    }

    const shiny = mon.shiny || false;
    const dark  = mon.dark  || false;
    elName.textContent   = mon.name.toUpperCase();
    fillRarityLabels(elRarity, mon, { shiny, dark });
    const elDexNum = document.getElementById('mon-info-dexnum');
    if (elDexNum) elDexNum.textContent = mon.dexNum ? `#${String(mon.dexNum).padStart(3, '0')}` : '';
    const elType = document.getElementById('mon-info-type');
    if (elType && typeof makeTypeBadges === 'function') {
      elType.innerHTML = '';
      elType.appendChild(makeTypeBadges(mon.type));
    }

    let ownedNames = null;
    if (typeof Collection !== 'undefined' && typeof Collection.getCaughtNames === 'function') {
      ownedNames = await Collection.getCaughtNames();
    }
    buildEvoChain(mon, ownedNames);

    overlay.classList.add('active');
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  }

  return { start };
})();


// ── MonDetailCanvas ─────────────────────────────────────────
// Small, reusable animated sprite for the individual-mon detail card.
// Bobs the passed mon on the given canvas (same idle motion as everywhere
// else). Collection.js owns the card's DOM/data; canvas drawing stays here.
const MonDetailCanvas = (() => {
  const SIZE = 200; // logical px (matches #mon-detail-canvas width/height)

  let canvas = null, ctx = null, rafId = null, mon = null, frame = 0, scaled = false;
  const clock = frameClock();

  function tick(now) {
    frame += clock.step(now);
    ctx.clearRect(0, 0, SIZE, SIZE);
    const bobY  = Math.sin(frame / 22) * 6;
    const scale = MonSprite.sizeScale(mon, SIZE * 0.92, 1.5, (mon.shiny && !mon.dark) || false);
    MonSprite.drawOnCtx(ctx, mon, SIZE / 2, SIZE / 2 + bobY,
      { scale, shiny: mon.shiny || false, dark: mon.dark || false });
    rafId = requestAnimationFrame(tick);
  }

  function start(canvasEl, monData) {
    canvas = canvasEl;
    ctx    = canvas.getContext('2d');
    if (!scaled) {
      const dpr = window.devicePixelRatio || 1;
      if (dpr !== 1) {
        canvas.width  = SIZE * dpr;
        canvas.height = SIZE * dpr;
        // The buffer is the LAYOUT size unless a CSS size says otherwise, so
        // this half is not optional — without it the card on a dpr-3 phone
        // laid the canvas out at 600px. style.css pins it too; both are here
        // because either one alone silently breaks if the other is edited.
        canvas.style.width  = SIZE + 'px';
        canvas.style.height = SIZE + 'px';
        ctx.scale(dpr, dpr);
      }
      scaled = true;
    }
    mon   = monData;
    frame = 0;
    if (typeof MonSprite !== 'undefined') MonSprite.preloadAll([mon], () => {});
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  }

  function stop() { if (rafId) { cancelAnimationFrame(rafId); rafId = null; } clock.reset(); }

  return { start, stop };
})();


// ── TreeSway ────────────────────────────────────────────────
// The forest behind the app sways in a rolling breeze (owner's pick,
// 2026-12-30, from six options). Every tree is its own sprite, bent on a WebGL
// canvas laid exactly over .sky-trees; mountains and undergrowth stay still.
//
// The look the owner asked for: the blocks stay blocks, and nothing steps a
// whole block at a time. So each row of blocks slides sideways as one and each
// column rides up and down as one, by any fraction of a pixel, and only the
// last screen pixel of a block's edge is blended.
//
// .sky-trees is the fallback. It stays on screen until the first frame is
// drawn, and comes back for reduced motion, no WebGL 2, or a lost context.
// The sprites come from art-source/backgrounds/gen-valley-tree-sprites.py; if
// the trees are ever redrawn, regenerate them with the layers.
const TreeSway = (() => {
  const TAU = Math.PI * 2, ART_W = 512, MIN_FRAME_MS = 12;
  // stiff: how closely a trunk follows the wind. damp: 1 = no wobble.
  // trunk/tip: share of the lean taken by the whole trunk and by the top.
  // bough: how far the branches ride up and down.
  const STIFF = 1.9, DAMP = 0.42, TRUNK = 0.8, TIP = 0.45, BOUGH = 0.75;
  const REACH = [300, 330, 370, 420, 470];   // blocks between gusts, back row to front
  const mix = (a, b, t) => a + (b - a) * t;
  const seed = i => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  const VS = `#version 300 es
layout(location=0) in vec4 aAt; layout(location=1) in vec4 aPos; layout(location=2) in vec4 aTree;
layout(location=3) in vec4 g0; layout(location=4) in vec4 g1; layout(location=5) in vec4 r0; layout(location=6) in vec4 r1;
layout(location=7) in vec4 aDyn; layout(location=8) in float aWind;
uniform vec2 uRes; uniform vec3 uCam; uniform float uRed;
out vec2 p; flat out vec4 at, pos, tree, dyn; flat out vec3 ca, cb; flat out float wind;
void main(){
  vec2 c = vec2(gl_VertexID&1, gl_VertexID>>1), q;
  if (aTree.w == 0.) q = vec2(512.*c.x, mix(aPos.y-1., aPos.z, c.y));
  else {
    float y = mix(aTree.y-4., aPos.z, c.y), h = clamp((aTree.z-y)/(aTree.z-aTree.y), 0., 1.);
    float wide = aTree.w*(1.03*pow(1.-h,.85)+.24) + 4. + abs(aDyn.x)*.3 + abs(aDyn.y)*.5;
    q = vec2(aTree.x + aDyn.x*h*h + aDyn.y*h*h*h*h + (c.x*2.-1.)*wide, y);
  }
  p = q; at = aAt; pos = aPos; tree = aTree; dyn = aDyn; wind = aWind;
  ca = mix(g0.rgb, r0.rgb, uRed); cb = mix(g1.rgb, r1.rgb, uRed);
  vec2 s = (q*uCam.x + uCam.yz)/uRes*2. - 1.; gl_Position = vec4(s.x, -s.y, 0., 1.);
}`;
  const FS = `#version 300 es
precision highp float;
in vec2 p; flat in vec4 at, pos, tree, dyn; flat in vec3 ca, cb; flat in float wind;
uniform sampler2D uTex; uniform vec2 uSheet; uniform vec3 uCam, uFar; out vec4 o;
void main(){
  vec2 s = p - pos.xy; vec3 a = ca, b = cb;
  if (tree.w == 0.) {                                   // a still piece
    s = vec2(clamp(s.x, .5, at.z-.5), min(s.y, at.w-.5));
    float f = max(0., 1.-abs(floor(p.x)-256.)/200.); a = mix(a, uFar, f*f*pos.w); b = pos.w > 0. ? a : b;
  } else {
    float H = tree.z - tree.y, h = clamp((tree.z-p.y)/H, 0., 1.05), h2 = h*h;
    float u = floor(p.x - dyn.x*h2 - dyn.y*h2*h2) + .5 - tree.x, r = min(abs(u)/tree.w, 1.3);
    float tilt = (2.*dyn.x*h + 4.*dyn.y*h2*h)/H;        // branches turn with the trunk
    float ride = dyn.z*pow(r,1.3)*sin(dyn.w - r*1.5 + h*8. + (u < 0. ? 1.9 : 0.));  // and ride the wind
    float y = p.y - u*tilt + ride;
    h = clamp((tree.z - floor(y) - .5)/H, 0., 1.05); h2 = h*h;   // one lean per row of blocks
    s = vec2(p.x - dyn.x*h2 - dyn.y*h2*h2, y) - pos.xy;
    b *= 1. + wind*(.12+.3*sin(dyn.w*.7 + h*5. + r));   // lit boughs catch the light
  }
  vec2 e = floor(s+.5), q = e + clamp((s-e)*uCam.x, -.5, .5);
  q = clamp(q, vec2(-.5), at.zw+.5);
  if (tree.w == 0.) q.y = min(q.y, at.w-.5);
  vec2 t = texture(uTex, (at.xy+q)/uSheet).rg;
  o = vec4(a*(t.r-t.g) + b*t.g, t.r);
}`;

  let scene, art, canvas, gl, U, pieces, trees, sheet, dyn;
  let rafId = null, last = 0, T = 40, wake = 0, stale = true, visible = true, broken = false;
  let cam = null;

  function parse(rows) {
    pieces = rows.map((r, i) => {
      const [kind, ax, ay, w, h, x, y, end, q, top, base, reach, row, ...colours] = r;
      const piece = { at: [ax, ay, w, h], colours };
      if (!kind) return { ...piece, pos: [x, y, end, q], tree: [0, 0, 0, 0] };
      const H = base - top, s = seed(i);
      return { ...piece, pos: [x, y, end, 0], tree: [q, top, base, reach], t: {
        i, cx: q, row, s,
        f: 0.165 * Math.pow(230 / H, 0.42),       // tall trees are slow
        amp: 1.45 * Math.pow(H / 230, 0.6),       // tip travel, in blocks
        lift: mix(0.42, 1, Math.min(1, H / 200)),
        ride: 0.15 + 0.05 * s + 0.09 * (1 - Math.min(1, H / 200)),
        x: 0, v: 0, y: 0, u: 0, up: 0, wind: 0 } };
    });
    trees = pieces.filter(p => p.t).map(p => p.t);
    dyn = new Float32Array(pieces.length * 5);
  }

  function setup() {
    const prog = gl.createProgram();
    for (const [kind, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);
    U = {};
    for (const n of ['uRes', 'uCam', 'uRed', 'uSheet', 'uFar']) U[n] = gl.getUniformLocation(prog, n);

    const fixed = new Float32Array(pieces.length * 12), rgb = new Uint8Array(pieces.length * 16);
    pieces.forEach((p, i) => {
      fixed.set([...p.at, ...p.pos, ...p.tree], i * 12);
      p.colours.forEach((hex, j) => {
        const n = parseInt(hex, 16);
        rgb.set([n >> 16, n >> 8 & 255, n & 255, 255], i * 16 + j * 4);
      });
    });
    const buffer = data => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); };
    const attr = (loc, n, type, norm, stride, off) => {
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, type, norm, stride, off); gl.vertexAttribDivisor(loc, 1);
    };
    buffer(fixed); for (let i = 0; i < 3; i++) attr(i, 4, gl.FLOAT, false, 48, i * 16);
    buffer(rgb);   for (let i = 0; i < 4; i++) attr(3 + i, 4, gl.UNSIGNED_BYTE, true, 16, i * 4);
    buffer(dyn);   attr(7, 4, gl.FLOAT, false, 20, 0); attr(8, 1, gl.FLOAT, false, 20, 16);  // stays bound: draw() refills it

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.uniform2f(U.uSheet, sheet.naturalWidth, sheet.naturalHeight);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  }

  // Sit exactly where .sky-art puts the still picture, in device pixels.
  function measure() {
    const s = scene.getBoundingClientRect(), a = art.getBoundingClientRect();
    if (!s.width || !s.height) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(s.width * dpr), h = Math.round(s.height * dpr);
    if (canvas.width !== w)  canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    cam = { w, h, block: a.width / ART_W * dpr,
            x: Math.round((a.left - s.left) * dpr), y: Math.round((a.top - s.top) * dpr) };
    stale = false;
    return true;
  }

  // The wind pushes each tree through its own spring, so it lags, overshoots a
  // little and settles. The top (y) trails the trunk (x).
  function blow(dt) {
    T += dt;
    const n = Math.max(1, Math.ceil(dt * 120)), d = dt / n;
    for (const t of trees) {
      const wave = Math.pow(0.5 + 0.5 * Math.sin(TAU * (T * 0.115 - (t.cx - 256) / REACH[t.row] - t.row * 0.02)), 1.5)
                 * (0.8 + 0.2 * Math.sin(T * 0.21 + 1));
      const w = TAU * t.f;
      const own = Math.sin(w * T + t.cx * 0.014 + t.s * 2.2) * (0.7 + 0.3 * Math.sin(w * 0.31 * T + t.s * 40));
      const want = -0.45 + 2.1 * wave + 0.15 * own, w1 = w * STIFF, w2 = w1 * 1.7;
      for (let i = 0; i < n; i++) {
        t.v += (w1 * w1 * (want - t.x) - 2 * DAMP * w1 * t.v) * d; t.x += t.v * d;
        t.u += (w2 * w2 * (t.x - t.y) - 1.1 * w2 * t.u) * d;       t.y += t.u * d;
      }
      t.up   += (BOUGH * (0.45 + 0.75 * wave) - t.up) * Math.min(1, dt * 1.6);
      t.wind += (wave - t.wind) * Math.min(1, dt * 4);
    }
  }

  function draw() {
    const k = wake * wake * (3 - 2 * wake);     // the breeze gets up over the first seconds
    for (const t of trees) {
      const o = t.i * 5;
      dyn[o]     = k * t.amp * TRUNK * t.x;
      dyn[o + 1] = k * t.amp * (TIP * t.y + 0.35 * (t.y - t.x) * TRUNK);
      dyn[o + 2] = k * t.lift * t.up * 1.05;
      dyn[o + 3] = t.s * TAU + T * TAU * t.ride;
      dyn[o + 4] = k * t.wind;
    }
    const red = document.body.classList.contains('run-focus');
    gl.viewport(0, 0, cam.w, cam.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(U.uRed, red ? 1 : 0);
    if (red) gl.uniform3f(U.uFar, 138 / 255, 34 / 255, 29 / 255);   // the near mountains' colour,
    else     gl.uniform3f(U.uFar, 54 / 255, 95 / 255, 51 / 255);    // which hazes the middle trees
    gl.uniform2f(U.uRes, cam.w, cam.h);
    gl.uniform3f(U.uCam, cam.block, cam.x, cam.y);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, dyn);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pieces.length);
  }

  // The encounter and evolution screens cover the forest with their own picture.
  const covered = () => ['encounter-overlay', 'evolution-overlay'].some(id => {
    const el = document.getElementById(id);
    return el && el.classList.contains('active');
  });

  function tick(now) {
    rafId = requestAnimationFrame(tick);
    if (bobAmount() === 0) { update(); return; }  // the change event alone proved unreliable
    const ms = now - last;
    if (ms < MIN_FRAME_MS && !stale) return;    // a 120Hz+ screen gains nothing here but battery drain
    last = now;
    if (covered()) return;
    if (stale && !measure()) return;
    const dt = Math.min(0.05, Math.max(0, ms / 1000));
    wake = Math.min(1, wake + dt / 4);
    blow(dt);
    draw();
    scene.classList.add('is-swaying');          // now the still trees can go
  }

  // Runs only while someone could see it. rAF already stops in a hidden tab.
  function update() {
    if (!gl) return;
    const still = bobAmount() === 0 || broken;
    if (still) scene.classList.remove('is-swaying');
    const run = !still && visible;
    if (run && rafId === null) { last = performance.now(); stale = true; rafId = requestAnimationFrame(tick); }
    if (!run && rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  }

  async function start() {
    scene = document.querySelector('.sky-scene');
    art   = scene && scene.querySelector('.sky-art');
    if (!art || gl) return;
    try {
      const img = new Image();
      img.src = 'assets/backgrounds/valley-tree-sprites.png';
      const [rows] = await Promise.all([
        fetch('assets/backgrounds/valley-tree-sprites.json').then(r => { if (!r.ok) throw Error(r.status); return r.json(); }),
        img.decode(),
      ]);
      sheet = img;
      parse(rows);
      canvas = document.createElement('canvas');
      canvas.className = 'sky-sway';
      const ctx = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true });
      if (!ctx) return;
      gl = ctx;
      if (!setup()) { gl = null; return; }
    } catch (_) { gl = null; return; }          // the still trees are already there
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); broken = true; update(); });
    canvas.addEventListener('webglcontextrestored', () => { broken = !setup(); update(); });
    scene.appendChild(canvas);
    new ResizeObserver(() => { stale = true; }).observe(scene);
    window.addEventListener('resize', () => { stale = true; });
    new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; update(); }).observe(scene);
    if (_reduceMotionMQ && _reduceMotionMQ.addEventListener) _reduceMotionMQ.addEventListener('change', update);
    update();
  }

  return { start };
})();
