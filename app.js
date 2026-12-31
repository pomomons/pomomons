// app.js — timer logic and session/screen flow

// NOTE: The level-rewards / missions-map system was removed for launch
// (see git history for LEVEL_REWARDS, renderProgress, updateRewardDot).
// Leveling currently grants nothing beyond the level number itself.

// ── Screen switching ──────────────────────────────────────
const screens = document.querySelectorAll('.screen');

function showScreen(name) {
  screens.forEach(s => s.classList.toggle('active', s.id === `screen-${name}`));
  if (name === 'mymons')   Collection.renderMyMons();
  if (name === 'dex')      Collection.renderDex();
  // Blender is only visible on My Mons
  const blenderZone = document.getElementById('blender-zone');
  if (blenderZone && name !== 'mymons') blenderZone.classList.remove('active');
  // ...and a half-finished tap-to-blend doesn't outlive the screen it started
  // on, or it would fire on whatever card is tapped next time.
  if (name !== 'mymons' && Collection.cancelBlendTap) Collection.cancelBlendTap();
  // The timer screen can only be measured while it's the visible one — a
  // display:none screen has no height to fit against. (See fitTimerScreen.)
  if (name === 'timer') fitTimerScreen();
  // The top-bar links: the one for the open screen is marked current.
  [['btn-go-timer', name === 'timer'], ['btn-go-dex', name === 'dex'], ['btn-go-mymons', name === 'mymons']].forEach(([id, on]) => {
    const tab = document.getElementById(id);
    if (!tab) return;
    if (on) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
  });

}

// ── Timer state ───────────────────────────────────────────
const MODES = {
  focus: 30 * 60,
  short: 5  * 60,
  long:  15 * 60,
};

const MIN_FOCUS = 20, MAX_FOCUS = 90;  // focus sessions: 20–90 min
const MIN_BREAK = 1,  MAX_BREAK = 90;  // breaks: freely adjustable

// Per-mode durations persist across sessions
const clampMins = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
let focusMins = clampMins(parseInt(localStorage.getItem('pm_focus_mins') || '30', 10) || 30, MIN_FOCUS, MAX_FOCUS);
let shortMins = clampMins(parseInt(localStorage.getItem('pm_short_mins') || '5',  10) || 5,  MIN_BREAK, MAX_BREAK);
let longMins  = clampMins(parseInt(localStorage.getItem('pm_long_mins')  || '15', 10) || 15, MIN_BREAK, MAX_BREAK);
// ── TESTING ONLY — short-circuit session durations ────────
// Set to a number of seconds (e.g. 2) to make sessions fire almost
// immediately; null uses the normal minute-based durations.
// Note: while these are set, the ▲▼ steppers are inert — setCurrentModeMins()
// also routes through these helpers. Always return them to null before shipping.
const TEST_FOCUS_SECS = null;
const TEST_BREAK_SECS = null;
const focusSecs = () => TEST_FOCUS_SECS ?? focusMins * 60;
const shortSecs = () => TEST_BREAK_SECS ?? shortMins * 60;
const longSecs  = () => TEST_BREAK_SECS ?? longMins  * 60;

MODES.focus = focusSecs();
MODES.short = shortSecs();
MODES.long  = longSecs();

// ── First-visit catch ─────────────────────────────────────
// A brand-new player's first focus session is 15 seconds, not 20+ minutes.
// GoatCounter's funnel showed 84% of new players leaving before they ever saw
// a catch — the whole point of the app was 20 minutes away from someone who
// had only just clicked a link (see agent_docs/growth-audit-2026-11-29.md).
//
// It is a taste, not a session: it credits no sessions, minutes, history,
// long-break cycle, session-complete event or pal XP — the same reason
// build.js refuses TEST_FOCUS_SECS, a seconds-long run crediting a full
// focusMins corrupts every stat. The catch itself is real and is kept.
//
// "Brand-new" is the same test signup.js's funnel uses: none of the stats a
// played session leaves behind. pm_funnel is deliberately NOT part of it, so a
// visitor who arrived before, left without finishing anything, and came back
// still gets the short one. pm_first_catch_done stops it repeating. The player
// still presses START (no autostart, ever).
const FIRST_CATCH_SECS = 10;
const FIRST_CATCH_KEY  = 'pm_first_catch_done';
let firstCatchTrial = (() => {
  try {
    if (localStorage.getItem(FIRST_CATCH_KEY)) return false;
    // signup.js's four keys, plus a companion or player XP: either means this
    // browser has caught something, whatever the totals say (a save-code
    // restore, or an old save from before the totals existed).
    return !['pm_total_sessions', 'pm_total_catches', 'pm_history', 'pm_caught',
             'pm_active', 'pm_level', 'pm_exp']
      .some(k => localStorage.getItem(k) !== null);
  } catch (e) { return false; }   // no storage: play it the normal way
})();
if (firstCatchTrial) MODES.focus = FIRST_CATCH_SECS;

// `done` = the short session ran to the end. A player who drags the steppers
// to a real length has opted out for this visit only, and is offered it again
// next time — they still haven't seen a catch.
function endFirstCatchTrial(done) {
  firstCatchTrial = false;
  MODES.focus = focusSecs();
  if (done) { try { localStorage.setItem(FIRST_CATCH_KEY, '1'); } catch (e) {} }
}

// ── First-catch guide: the ring ───────────────────────────
// A blinking amber frame around the one button a first-time player should
// press next: START here, then CATCH! and NEXT (game.js). It is a fixed div
// on <body> that follows the button's rect, not a style on the button,
// because every .pxb wrapper carries a clip-path that throws away anything
// drawn outside it (outline, box-shadow, drop-shadow — see style-v3.css), and
// growing the wrapper's padding would shift the layout. A rect of zero (its
// screen hidden) hides the ring, so it never floats over another screen.
// Only ever runs during the first catch, so the per-frame rect read is moot.
const FirstCatchRing = (() => {
  let el = null, target = null, raf = 0;
  function place() {
    raf = 0;
    if (!target) return;
    const r = target.getBoundingClientRect();
    if (!r.width || !r.height) {
      el.style.display = 'none';
    } else {
      el.style.display = '';
      el.style.left   = (r.left - 8) + 'px';
      el.style.top    = (r.top  - 8) + 'px';
      el.style.width  = (r.width  + 16) + 'px';
      el.style.height = (r.height + 16) + 'px';
    }
    raf = requestAnimationFrame(place);
  }
  return {
    // Rings the button's .pxb wrapper when it has one, so the frame clears
    // the cast shadow too rather than cutting through it.
    show(btn) {
      if (!btn) return;
      if (!el) {
        el = document.createElement('div');
        el.className = 'first-catch-ring';
        el.setAttribute('aria-hidden', 'true');
        document.body.appendChild(el);
      }
      target = btn.closest('.pxb') || btn;
      if (!raf) place();
    },
    clear() {
      target = null;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (el) el.style.display = 'none';
    },
    isOn(btn) { return !!target && !!btn && (target === btn || target.contains(btn)); },
  };
})();

function currentModeMins() {
  return currentMode === 'focus' ? focusMins
       : currentMode === 'short' ? shortMins : longMins;
}

// Clamp + persist + apply a new duration for the currently selected mode.
// The ▲▼ steppers and click-to-edit adjust whichever mode is showing.
function setCurrentModeMins(val) {
  if (isNaN(val)) return;
  if (currentMode === 'focus') {
    if (firstCatchTrial) endFirstCatchTrial(false);
    focusMins   = clampMins(val, MIN_FOCUS, MAX_FOCUS);
    MODES.focus = focusSecs();
    localStorage.setItem('pm_focus_mins', focusMins);
  } else if (currentMode === 'short') {
    shortMins   = clampMins(val, MIN_BREAK, MAX_BREAK);
    MODES.short = shortSecs();
    localStorage.setItem('pm_short_mins', shortMins);
  } else {
    longMins    = clampMins(val, MIN_BREAK, MAX_BREAK);
    MODES.long  = longSecs();
    localStorage.setItem('pm_long_mins', longMins);
  }
  setMode(currentMode);
}

let currentMode   = 'focus';
let timeLeft      = MODES.focus;
let running       = false;
let intervalId    = null;
let endTime       = 0;   // wall-clock ms when the current run should finish
// Focus sessions toward the next long break. Kept in localStorage: in memory
// alone, a reload mid-cycle reset it, so a player who refreshed between
// sessions could go 7 sessions without the long break that's due every 4th.
const CYCLE_KEY = 'pm_cycle_sessions';
let sessionsToday = parseInt(localStorage.getItem(CYCLE_KEY) || '0', 10) || 0;

// Background-tab safety net: Chrome throttles setInterval in a hidden tab
// to roughly once a minute, which could make the end-of-session alarm land
// up to a minute late. A dedicated Worker isn't subject to that page-level
// throttling, so it runs alongside the normal interval and just gives
// timerTick() an extra, on-time nudge — timerTick() recomputes remaining
// time from endTime rather than counting down, so an extra call is harmless.
let bgTicker = null;
function getBgTicker() {
  if (bgTicker) return bgTicker;
  try {
    const code = "let iv=null;onmessage=e=>{if(e.data==='start'){if(!iv)iv=setInterval(()=>postMessage(1),1000);}else{clearInterval(iv);iv=null;}};";
    const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    bgTicker = new Worker(url);
    bgTicker.onmessage = () => { if (running) timerTick(); };
  } catch (_) { bgTicker = null; }
  return bgTicker;
}
// Pay the one-time costs before the first START, not during it: the audio
// engine on the first touch (needs a gesture), the ticker worker, the red
// focus background (decoded so it doesn't pop in late) and every mon sprite
// (so the encounter never waits on the network).
(function warmUp() {
  const onFirstTouch = () => { SFX.warm(); };
  window.addEventListener('pointerdown', onFirstTouch, { once: true, capture: true });
  window.addEventListener('keydown',     onFirstTouch, { once: true, capture: true });

  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 800));
  const run = () => {
    getBgTicker();
    TreeSway.start();                         // game.js; the still trees show until then
    try {
      // The red layers for START, then the flat pictures the encounter uses.
      window.__redBgWarm = ['valley-sky-red.webp', 'valley2-trees-red.png', 'glade-clouds-red.png',
        'forest-valley2-red.webp', 'forest-valley2-green.webp'].map(name => {
        const img = new Image();
        img.src = 'assets/backgrounds/' + name;
        if (img.decode) img.decode().catch(() => {});
        return img;                           // keep a reference so it stays decoded
      });
    } catch (_) {}
    try {
      if (typeof MonSprite !== 'undefined' && typeof MONS !== 'undefined') {
        MonSprite.preloadAll(MONS, () => {});
      }
    } catch (_) {}
  };
  window.addEventListener('load', () => idle(run, { timeout: 3000 }));
})();

function startTicker() {
  intervalId = setInterval(timerTick, 1000);
  getBgTicker()?.postMessage('start');
}
function stopTicker() {
  clearInterval(intervalId);
  bgTicker?.postMessage('stop');
}

// ── DOM refs ──────────────────────────────────────────────
const elMinutes = document.getElementById('timer-minutes');
const elSeconds = document.getElementById('timer-seconds');
const elColon   = document.querySelector('.timer-colon');
const btnStart     = document.getElementById('btn-start');
const btnReset     = document.getElementById('btn-reset');
const btnMode      = document.getElementById('btn-mode');
const modeDropdown = document.getElementById('mode-dropdown');

const MODE_LABELS = { focus: T('FOCUS SESSION'), short: T('SHORT BREAK'), long: T('LONG BREAK') };

// On a phone the mode button shares a row with RESET and START, and
// "FOCUS SESSION" is by far the longest of the three labels — it crowds that
// row for no gain, since the mode is already obvious from the screen. Below
// the 479px breakpoint the rest of the phone layout uses, focus goes by its
// short name. The breaks are short enough already and keep their full names.
const MODE_LABELS_NARROW = { ...MODE_LABELS, focus: T('FOCUS') };
const narrowLabels = window.matchMedia('(max-width: 479px), (max-height: 520px) and (orientation: landscape)');
const modeLabel = mode => (mode === 'focus' && firstCatchTrial) ? T('FIRST CATCH')
  : (narrowLabels.matches ? MODE_LABELS_NARROW : MODE_LABELS)[mode];

// Rotating a phone or resizing a desktop window across the breakpoint has to
// move the label without going through setMode(), which would reset a running
// clock. Touches text only: the button keeps its two-span markup and the
// dropdown keeps its ticked row.
function syncModeLabels() {
  const label = btnMode.querySelector('.mode-label');
  if (label) label.textContent = modeLabel(currentMode);
  document.querySelectorAll('#mode-dropdown .mode-option').forEach(o => {
    const m = o.dataset.mode;
    if (m in MODES) o.textContent = modeLabel(m);
  });
}
narrowLabels.addEventListener('change', syncModeLabels);

// ── Session-end signal that outlasts the alarm ────────────
// SFX.play('sessionEnd') is gone the instant it finishes, so someone who
// stepped away, muted the tab, or had the volume down comes back to no sign
// anything happened. These three things fix that: a desktop notification, a
// tab title that stays changed until you act.

// Parked on the tab title by onSessionEnd(); renderTime() shows it whenever
// the timer is stopped, in place of the base title, until the next timer
// starts or the player picks a mode by hand.
let titleOverride = null;

// The full <title> from index.html — a keyword-rich string that search
// engines read. renderTime() used to reset the idle tab title to a bare
// 'PomoMons', which overwrote that for crawlers (they render JS). Restore
// the real thing instead; the running / break states are unchanged.
const BASE_TITLE = document.title;

// Three answers here, not two: '1' wants notifications, '0' has turned them
// off by hand, and no key at all means the player has never been asked. That
// third state is what lets START raise the browser's permission prompt — and
// only then. Collapsing it into "on unless turned off" made an unticked box
// mean two different things, since the box also reads unticked whenever the
// permission is simply missing: a player who had never touched the row, or
// who had deliberately unticked it, would still get the prompt on the next
// START and notifications back on behind their back. Once an answer is on
// record the checkbox is the only thing that can change it.
const NOTIFY_KEY = 'pm_notify';
function notifyChoice()    { return localStorage.getItem(NOTIFY_KEY); }
function notifyEnabled()   { return notifyChoice() !== '0'; }
function notifyUndecided() { return notifyChoice() === null; }

const Notify = {
  supported: 'Notification' in window,
  icon: 'assets/sprites/Tomato/Tomato.png',
  get permission() { return this.supported ? Notification.permission : 'denied'; },

  // Permission used to be requested here, the first time a session ended.
  // That request never landed: Chrome only shows the prompt during a genuine
  // click and never for a backgrounded tab, which is exactly where a
  // finishing timer leaves the player — so the permission sat unanswered and
  // fire() bailed out, silently, every session. The ask now hangs off START
  // and the settings toggle, both of which are real clicks on a focused tab,
  // and fire() only ever acts on an answer that already exists.
  async request() {
    if (!this.supported || Notification.permission !== 'default') return this.permission;
    try { await Notification.requestPermission(); } catch (_) { /* legacy callback API */ }
    return this.permission;
  },

  fire(title, body) {
    if (!this.supported || !notifyEnabled()) return;
    if (Notification.permission !== 'granted') return;
    try {
      const n = new Notification(title, { body, icon: this.icon, tag: 'pomomons-session' });
      n.onclick = () => { window.focus(); n.close(); };
    } catch (_) { /* some browsers require a service worker and throw here */ }
  },
};

// ── Background state ──────────────────────────────────────
// Only two visual states: red (running focus) or teal (everything else)
function updateBackground() {
  const focusing = running && currentMode === 'focus';
  document.body.classList.toggle('run-focus', focusing);
  // The collection is off limits while the focus clock runs; pausing, resetting
  // or finishing opens it again. TIMER stays usable so nobody can get stuck.
  ['btn-go-dex', 'btn-go-mymons'].forEach(id => {
    const tab = document.getElementById(id);
    if (tab) tab.disabled = focusing;
  });
}

function renderTime() {
  const m = Math.floor(timeLeft / 60);
  const s = timeLeft % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  elMinutes.textContent = mm;
  elSeconds.textContent = ss;
  // A running clock names the mode it is counting down, so a glance at the
  // tab strip says whether the player is meant to be working or resting.
  const runningName = currentMode === 'focus' ? 'PomoMons' : T('Break Time');
  document.title = running       ? `${mm}:${ss} — ${runningName}`
                 : titleOverride ? titleOverride
                 :                 BASE_TITLE;
}

// ── Stats scope: all-time totals vs. today only ────────────
// Each stat is written twice — a lifetime total (pm_total_*) and a per-day
// bucket (pm_today_*) stamped with the local date it belongs to. The bucket is
// zeroed lazily on the first read or write after the date rolls over, so there
// is no midnight timer to keep alive: simply opening the app the next day (or
// finishing a session past midnight) is enough to start the new day at zero.
const STAT_KINDS = ['sessions', 'minutes', 'catches'];

// Local date, not UTC — "today" has to mean the player's today.
function todayStamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ── Day-by-day history ─────────────────────────────────────
// pm_total_* is a running lifetime figure and pm_today_* is wiped every
// midnight, so neither can answer "how did last Tuesday go?". This third
// store keeps one small record per day that a session was actually finished:
//   { "2026-09-11": { s: 4, m: 100, c: 3 }, ... }
// Short field names because the whole object rides inside the save code.
// Days with nothing on them are never written, so a player who takes a week
// off costs nothing, and the store is pruned to the last HISTORY_DAYS days.
const HISTORY_KEY  = 'pm_history';
const HISTORY_DAYS = 400;
const HISTORY_FIELD = { sessions: 's', minutes: 'm', catches: 'c' };

function readHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '{}');
    return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  } catch (e) {
    // A corrupt blob must never take the timer down with it — start fresh.
    return {};
  }
}

function writeHistory(hist) {
  // Keys are YYYY-MM-DD, so a plain string sort is a date sort.
  const days = Object.keys(hist).sort();
  if (days.length > HISTORY_DAYS) {
    for (const d of days.slice(0, days.length - HISTORY_DAYS)) delete hist[d];
  }
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(hist)); } catch (e) {}
}

function addHistory(stamp, kind, delta) {
  const field = HISTORY_FIELD[kind];
  if (!field || !delta) return;
  const hist = readHistory();
  const day = hist[stamp] || (hist[stamp] = { s: 0, m: 0, c: 0 });
  day[field] = (parseInt(day[field], 10) || 0) + delta;
  writeHistory(hist);
}

// Called just before the daily bucket is zeroed. Anyone who was already
// playing before history existed has a part-finished day sitting in
// pm_today_*, and history only saw whatever happened after the update landed.
// pm_today_* is the complete figure for that day, so keep whichever is
// larger per field — that recovers the earlier part of the day without ever
// counting the later part twice.
function archiveDayIntoHistory(stamp) {
  if (!stamp) return;
  const read = k => parseInt(localStorage.getItem('pm_today_' + k) || '0', 10) || 0;
  const s = read('sessions'), m = read('minutes'), c = read('catches');
  if (!s && !m && !c) return;
  const hist = readHistory();
  const prev = hist[stamp] || { s: 0, m: 0, c: 0 };
  hist[stamp] = {
    s: Math.max(s, parseInt(prev.s, 10) || 0),
    m: Math.max(m, parseInt(prev.m, 10) || 0),
    c: Math.max(c, parseInt(prev.c, 10) || 0),
  };
  writeHistory(hist);
}

function rollDayIfNeeded() {
  const stamp = todayStamp();
  if (localStorage.getItem('pm_today_date') === stamp) return;
  archiveDayIntoHistory(localStorage.getItem('pm_today_date'));
  localStorage.setItem('pm_today_date', stamp);
  STAT_KINDS.forEach(k => localStorage.setItem('pm_today_' + k, '0'));
}

// The single entry point for changing a stat, so the lifetime total, today's
// bucket and the day-by-day history can never drift apart.
function addStat(kind, delta) {
  rollDayIfNeeded();
  for (const key of ['pm_total_' + kind, 'pm_today_' + kind]) {
    localStorage.setItem(key, parseInt(localStorage.getItem(key) || '0', 10) + delta);
  }
  addHistory(todayStamp(), kind, delta);
}

// Which set the strip is showing. Defaults to 'total' — the behaviour the
// strip has always had — so nothing changes for an existing player until they
// press the button. Each press steps to the next period in STATS_SCOPES.
const STATS_SCOPES = ['today', 'week', 'month', 'total'];
const STATS_SCOPE_LABEL = { today: 'TODAY', week: 'THIS WEEK', month: 'THIS MONTH', total: 'ALL TIME' };
let statsScope = STATS_SCOPES.includes(localStorage.getItem('pm_stats_scope'))
  ? localStorage.getItem('pm_stats_scope') : 'total';

// First day of the week or month that contains today, as a YYYY-MM-DD stamp.
// Weeks start on Monday.
function periodStartStamp(scope) {
  const d = new Date();
  if (scope === 'week') d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  else d.setDate(1);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// This week / this month come from the day-by-day history. Today is also live
// in pm_today_*, which can be ahead of history for a player whose day began
// before history existed (see archiveDayIntoHistory), so take the larger.
function periodStat(scope, kind) {
  const num = v => parseInt(v, 10) || 0;
  const field = HISTORY_FIELD[kind];
  const hist = readHistory();
  const today = todayStamp(), start = periodStartStamp(scope);
  let sum = 0;
  for (const stamp of Object.keys(hist)) {
    if (stamp >= start && stamp < today) sum += num(hist[stamp][field]);
  }
  return sum + Math.max(num(hist[today] && hist[today][field]),
                        num(localStorage.getItem('pm_today_' + kind)));
}

function renderStats() {
  rollDayIfNeeded();
  const read = kind =>
    statsScope === 'today' ? parseInt(localStorage.getItem('pm_today_' + kind) || '0', 10)
    : statsScope === 'total' ? parseInt(localStorage.getItem('pm_total_' + kind) || '0', 10)
    : periodStat(statsScope, kind);
  const el = id => document.getElementById(id);
  // No SESSIONS tile any more — it tracked almost exactly with CATCHES, since
  // all but a missed throw ends in a catch. The number is still recorded: the
  // History modal breaks it out per day, and the long-break cadence counts it.
  if (el('stat-minutes'))  el('stat-minutes').textContent  = read('minutes');
  if (el('stat-catches'))  el('stat-catches').textContent  = read('catches');
  const scopeBtn = el('btn-stats-scope');
  if (scopeBtn) {
    // Only the visible span — the button also holds hidden width-setting
    // twins, one per label, so the box fits the longest in either language.
    const label = s => T(STATS_SCOPE_LABEL[s]) + ':';
    el('stats-scope-val').textContent = label(statsScope);
    const ghosts = scopeBtn.querySelector('.stat-scope-ghosts');
    if (ghosts && !ghosts.childElementCount) {
      STATS_SCOPES.forEach(s => {
        const g = document.createElement('span');
        g.className = 'stat-scope-ghost';
        g.textContent = label(s);
        ghosts.appendChild(g);
      });
    }
    const next = STATS_SCOPES[(STATS_SCOPES.indexOf(statsScope) + 1) % STATS_SCOPES.length];
    const vars = { now: T(STATS_SCOPE_LABEL[statsScope]), next: T(STATS_SCOPE_LABEL[next]) };
    // Tells a screen reader which set is showing, and what pressing it does.
    scopeBtn.setAttribute('aria-label', T('Showing stats for {now} — switch to {next}', vars));
    scopeBtn.title = T('Showing {now} — tap for {next}', vars);
  }
}

function updateButtonStates() {
  const isIdle = !running && timeLeft === MODES[currentMode];
  // Icon in its own span so the button can flex-centre it against the label
  // with a controlled gap — the ▶ / ⏸ glyphs fall back to a non-pixel font
  // and their wide advance threw the plain "▶ START" string off-centre.
  btnStart.innerHTML = running
    ? '<span class="btn-ico btn-ico--pause">⏸</span>' + T('PAUSE')
    : '<span class="btn-ico">▶</span>' + T('START');
  btnStart.classList.toggle('btn-timer-start', !running);
  btnStart.classList.toggle('btn-timer-pause', running);
  btnReset.disabled = isIdle;
  refreshFirstCatchGuide();
}

// The timer-screen half of the first-catch guide: the caption over the empty
// companion box and the ring on START. updateButtonStates calls it, which is
// every place the clock starts, pauses, resets or changes mode. The encounter
// half (CATCH!, NEXT, the note on the info card) lives in game.js.
function refreshFirstCatchGuide() {
  const ringStart = firstCatchTrial && !running && currentMode === 'focus';
  if (ringStart) FirstCatchRing.show(btnStart);
  // Only take down a ring this screen put up — game.js owns the others.
  else if (FirstCatchRing.isOn(btnStart)) FirstCatchRing.clear();
  // The caption only ever shows in the empty companion box, so with a
  // companion there is nothing to touch (and updateCompanionDisplay is not
  // cheap enough to run on every button-state change).
  let hasPal = false;
  try { hasPal = !!localStorage.getItem('pm_active'); } catch (e) {}
  const nameEl = document.getElementById('companion-name');
  if (!hasPal && nameEl) {
    const hint = firstCatchHint();
    if (nameEl.textContent !== hint) nameEl.textContent = hint;
    nameEl.classList.toggle('is-prompt', !!hint);
  }
}

function firstCatchHint() {
  if (!firstCatchTrial) return '';
  return (running && currentMode === 'focus')
    ? T('STAY FOCUSED... A WILD MON IS COMING')
    : T('CATCH YOUR STARTER MON');
}

function setMode(mode) {
  // Guard, not decoration. Everything downstream trusts `mode` to be one of
  // the three keys: MODES[undefined] is undefined, timeLeft becomes NaN, and
  // the clock reads "NaN:NaN" until the page is reloaded. That happened for
  // real — the My Mons sort menu reuses .mode-option for its styling, and the
  // global listener below bound itself to those buttons too, so choosing a
  // sort order called setMode(undefined) and broke the timer on the screen
  // behind it. The listener is scoped now; this makes the failure
  // unreachable by any future caller as well.
  if (!(mode in MODES)) return;
  currentMode = mode;
  timeLeft    = MODES[mode];
  running     = false;
  stopTicker();
  elColon.style.animationPlayState = 'paused';
  elColon.style.opacity = '1';
  document.body.dataset.mode = mode;
  // Label and caret are separate spans so the caret can be pinned to the
  // button's right edge while the label stays centred. modeLabel() only ever
  // returns a fixed constant, so nothing user-supplied goes through innerHTML.
  btnMode.innerHTML =
    `<span class="mode-label">${modeLabel(mode)}</span><span class="mode-caret">▼</span>`;
  // Scoped to the timer's dropdown: .mode-option is also the My Mons sort
  // menu's styling, and an unscoped query would clear that menu's own
  // highlight every time the timer mode changed.
  document.querySelectorAll('#mode-dropdown .mode-option').forEach(o => {
    o.classList.toggle('active', o.dataset.mode === mode);
  });
  updateBackground();
  renderTime();
  updateButtonStates();
}

function timerTick() {
  const remaining = Math.max(0, Math.round((endTime - Date.now()) / 1000));
  if (remaining !== timeLeft) {
    timeLeft = remaining;
    renderTime();
  }
  if (timeLeft <= 0) onSessionEnd();
}

function startTimer() {
  if (running) return;
  titleOverride = null;
  running = true;
  endTime = Date.now() + timeLeft * 1000;
  elColon.style.animationPlayState = 'running';
  updateBackground();
  updateButtonStates();
  renderTime();
  startTicker();
  // Sound last, and after the next paint: the button and background should
  // change first, and nothing audio-related (context creation, resume) is
  // allowed to hold that up.
  requestAnimationFrame(() => setTimeout(() => SFX.play('start'), 0));
}

function pauseTimer() {
  if (!running) return;
  timeLeft = Math.max(0, Math.round((endTime - Date.now()) / 1000));
  running = false;
  stopTicker();
  elColon.style.animationPlayState = 'paused';
  elColon.style.opacity = '1';
  renderTime();
  updateBackground();
  updateButtonStates();
}

function resetTimer() {
  stopTicker();
  titleOverride = null;
  running = false;
  timeLeft = MODES[currentMode];
  elColon.style.animationPlayState = 'paused';
  elColon.style.opacity = '1';
  updateBackground();
  renderTime();
  updateButtonStates();
}

function onSessionEnd() {
  stopTicker();
  running = false;
  SFX.play('sessionEnd');
  elColon.style.animationPlayState = 'paused';
  elColon.style.opacity = '1';
  updateBackground();
  updateButtonStates();

  if (currentMode === 'focus' && firstCatchTrial) {
    // Marked done before the encounter opens: a reload mid-encounter re-opens
    // the mon from pm_pending_encounter and must not offer the 10s again.
    endFirstCatchTrial(true);
    syncModeLabels();
    refreshFirstCatchGuide();   // takes the ring off START, clears the caption
    NextSession.suggested = 'focus';
    CompanionCanvas.stop();
    // focusMins rides along for the note on the info card ("every N-minute
    // session..."), which game.js writes and has no other way to know.
    EncounterScreen.start(afterEncounter('focus', { firstCatch: true }),
      { meta: { nextMode: 'focus', firstCatch: true, focusMins } });
    return;
  }

  if (currentMode === 'focus') {
    sessionsToday++;
    try { localStorage.setItem(CYCLE_KEY, String(sessionsToday % 4)); } catch (e) {}
    // Every 4th session → long break; otherwise → short break
    const nextMode = sessionsToday % 4 === 0 ? 'long' : 'short';
    NextSession.suggested = nextMode;
    // Signal that survives the alarm: title stays changed until the break is
    // started (or a mode is picked by hand); notification reaches a stepped-
    // away player. setMode(nextMode) below never touches titleOverride.
    titleOverride = T('Break time! — PomoMons');
    Notify.fire(T('Focus session complete'), T('Nice work — time for a break. A wild Pomomon showed up.'));
    // Update persistent stats (lifetime + today, see addStat)
    addStat('sessions', 1);
    addStat('minutes',  focusMins);
    // Pageviews alone can't tell a finished session from a tab left open.
    if (typeof Signup !== 'undefined') {
      Signup.event('session-complete');
      Signup.funnelStep('session', 'first-session');
    }
    renderStats();
    CompanionCanvas.stop();
    EncounterScreen.start(afterEncounter(nextMode), { meta: { nextMode } });
    return;
  }

  // Break ended — go back to a focus session, cued up at its full duration and
  // waiting to be started. The break's own duration used to be reloaded here
  // and the mode left where it was, so the next thing the player saw was
  // another break: they had to reach for the mode dropdown every cycle to get
  // back to work. setMode() moves the label, the dropdown's ticked row, the
  // clock and the buttons together, and leaves it stopped: the player starts
  // the next focus session themselves.
  titleOverride = T('Back to work! — PomoMons');
  Notify.fire(T('Break over'), T('Back to it — start your next focus session.'));
  setMode('focus');
}

// What happens once a wild encounter is over: pal XP, any evolution, then the
// next session. A function of its own so a pending encounter re-opened after a
// reload (see the bottom of this file) finishes exactly like a live one.
function afterEncounter(nextMode, opts) {
  const firstCatch = !!(opts && opts.firstCatch);
  return () => {
    // Award pal XP after encounter resolves; trigger evolution screen if needed.
    // Not for the 10-second first catch: pal XP is the reward for a session,
    // and that wasn't one (the catch it gave is the reward).
    const activeId = parseInt(localStorage.getItem('pm_active') || '0', 10);
    const palResult = (activeId && !firstCatch) ? savePalExp(activeId, 35) : null;

    // Once the encounter (and any evolution) has played out, apply whatever
    // the player chose on the info card — or, if they never saw it, the
    // break that was due.
    const backOnTimer = () => {
      CompanionCanvas.init(document.getElementById('companion-canvas'));
      applyNextSession(nextMode);
    };

    // Collection resolves "the active companion" from pm_active_rec_key
    // itself, which is why there is no record key to pass from here.
    const declineHandler = (atLevel) => {
      const p = (typeof Collection !== 'undefined' && Collection.declineEvolution)
        ? Collection.declineEvolution(null, atLevel) : Promise.resolve();
      // The companion box is rebuilt from the mirror, which
      // declineEvolution has already written by the time this returns.
      return Promise.resolve(p).then(() => updateCompanionDisplay());
    };

    if (palResult && palResult.evolved && typeof EvolutionScreen !== 'undefined') {
      EvolutionScreen.start(palResult, backOnTimer, declineHandler);
    } else if (palResult && palResult.reoffer && typeof EvolutionScreen !== 'undefined') {
      // A previously declined evolution, offered again now that the pal is
      // EVOLUTION_REPROMPT_LEVELS further past its threshold. Same screen,
      // same STOP option — declining again just leaves it declined for the
      // next re-offer. Taking it this time is the one outcome the normal
      // `evolved` path never has to handle: getMonStage already skips
      // declined stages forever, so accepting has to erase this one from
      // the record or the pal would still read as refused on the very next
      // screen that draws it.
      const atLevel = palResult.reoffer.toMon && palResult.reoffer.toMon.atLevel;
      EvolutionScreen.start(palResult.reoffer, (wasStopped) => {
        if (wasStopped) { backOnTimer(); return; }
        const p = (typeof Collection !== 'undefined' && Collection.acceptEvolution)
          ? Collection.acceptEvolution(null, atLevel) : Promise.resolve();
        Promise.resolve(p).then(() => { updateCompanionDisplay(); backOnTimer(); });
      }, declineHandler);
    } else {
      backOnTimer();
    }
  };
}

// ── Mode dropdown ─────────────────────────────────────────
function positionModeDropdown() {
  const r = btnMode.getBoundingClientRect();
  modeDropdown.style.top  = (r.bottom + 6) + 'px';
  modeDropdown.style.left = r.left + 'px';
  modeDropdown.style.width = r.width + 'px';
}

btnMode.addEventListener('click', e => {
  e.stopPropagation();
  const opening = modeDropdown.hidden;
  if (opening) positionModeDropdown();
  modeDropdown.hidden = !opening;
});

// Scoped to #mode-dropdown. Unscoped, this bound the timer's mode change to
// every .mode-option on the page, including the four in the My Mons sort
// menu, which carry data-sort and no data-mode.
document.querySelectorAll('#mode-dropdown .mode-option').forEach(opt => {
  opt.addEventListener('click', () => {
    titleOverride = null;
    setMode(opt.dataset.mode);
    modeDropdown.hidden = true;
  });
});

document.addEventListener('click', () => { modeDropdown.hidden = true; });

// ── Settings menu ─────────────────────────────────────────
// Same fixed-position-under-the-button pattern as the mode dropdown, but
// right-aligned to the gear since it sits at the header's right edge.
const btnSettings  = document.getElementById('btn-settings');
const settingsMenu = document.getElementById('settings-menu');

function positionSettingsMenu() {
  const r = btnSettings.getBoundingClientRect();
  settingsMenu.style.top   = (r.bottom + 6) + 'px';
  settingsMenu.style.left  = 'auto';
  settingsMenu.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
}

function closeSettingsMenu() {
  if (settingsMenu.hidden) return;
  settingsMenu.hidden = true;
  btnSettings.setAttribute('aria-expanded', 'false');
}

if (btnSettings && settingsMenu) {
  btnSettings.addEventListener('click', e => {
    e.stopPropagation();
    modeDropdown.hidden = true;
    const opening = settingsMenu.hidden;
    if (opening) { positionSettingsMenu(); syncNotifyUI(); }
    settingsMenu.hidden = !opening;
    btnSettings.setAttribute('aria-expanded', String(opening));
  });
  // Clicks inside the menu (sound toggle, Discord link) keep it open; the
  // signup button opens its own modal, so let that one close the menu.
  settingsMenu.addEventListener('click', e => {
    // Rows that open a modal of their own get out of the way first; the rest
    // (sound toggle, notifications, the Discord link) leave the menu up.
    if (e.target.closest('#btn-signup, #btn-history')) closeSettingsMenu();
    else e.stopPropagation();
  });
  window.addEventListener('resize', () => { if (!settingsMenu.hidden) positionSettingsMenu(); });
  document.addEventListener('click', closeSettingsMenu);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSettingsMenu(); });
}

// ── Day-by-day history modal ──────────────────────────────
// Lists one row per day that had a finished session on it, newest first,
// from the pm_history store above. Rows carry a bar scaled to the busiest
// day's minutes, so the shape of a week reads at a glance without a chart.
const MONTH_ABBR = ['JAN','FEB','MAR','APR','MAY','JUN',
                    'JUL','AUG','SEP','OCT','NOV','DEC'];
const DAY_ABBR   = ['SUN','MON','TUE','WED','THU','FRI','SAT'];

// "2026-09-11" -> a local Date. Passing the string to new Date() would read it
// as UTC and land on the wrong day for anyone west of Greenwich.
function stampToDate(stamp) {
  const [y, m, d] = stamp.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function dayLabel(stamp) {
  const today = todayStamp();
  if (stamp === today) return T('TODAY');
  const yest = new Date(stampToDate(today).getTime() - 86400000);
  const p = n => String(n).padStart(2, '0');
  const yestStamp =
    `${yest.getFullYear()}-${p(yest.getMonth() + 1)}-${p(yest.getDate())}`;
  if (stamp === yestStamp) return T('YESTERDAY');
  const d = stampToDate(stamp);
  if (LANG === 'ja') return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]})`;
  return `${DAY_ABBR[d.getDay()]} ${d.getDate()} ${MONTH_ABBR[d.getMonth()]}`;
}

function renderHistory() {
  rollDayIfNeeded();
  const list  = document.getElementById('history-list');
  const empty = document.getElementById('history-empty');
  const foot  = document.getElementById('history-foot');
  if (!list) return;

  const hist = readHistory();
  // Today is live in pm_today_* and only reaches pm_history once a session
  // lands, so overlay it here — otherwise today is missing from its own list.
  const num = v => parseInt(v, 10) || 0;
  const today = todayStamp();
  const liveToday = {
    s: num(localStorage.getItem('pm_today_sessions')),
    m: num(localStorage.getItem('pm_today_minutes')),
    c: num(localStorage.getItem('pm_today_catches')),
  };
  if (liveToday.s || liveToday.m || liveToday.c) hist[today] = liveToday;

  const stamps = Object.keys(hist).sort().reverse();
  list.innerHTML = '';
  empty.hidden = stamps.length > 0;
  foot.hidden  = stamps.length === 0;
  if (!stamps.length) return;

  const maxMins = Math.max(1, ...stamps.map(d => num(hist[d].m)));
  let tS = 0, tM = 0, tC = 0;

  for (const stamp of stamps) {
    const s = num(hist[stamp].s), m = num(hist[stamp].m), c = num(hist[stamp].c);
    tS += s; tM += m; tC += c;
    const row = document.createElement('div');
    row.className = 'history-row';
    if (stamp === today) row.classList.add('is-today');
    row.setAttribute('role', 'row');
    row.style.setProperty('--bar', (m / maxMins * 100) + '%');
    const cell = (text, cls) => {
      const el = document.createElement('span');
      if (cls) el.className = cls;
      el.setAttribute('role', 'cell');
      el.textContent = text;
      return el;
    };
    row.append(cell(dayLabel(stamp), 'history-day'), cell(s), cell(m), cell(c));
    list.appendChild(row);
  }

  document.getElementById('history-total-sessions').textContent = tS;
  document.getElementById('history-total-minutes').textContent  = tM;
  document.getElementById('history-total-catches').textContent  = tC;
}

const historyModal = document.getElementById('history-modal');

function openHistory() {
  if (!historyModal) return;
  renderHistory();
  historyModal.classList.add('active');
  historyModal.setAttribute('aria-hidden', 'false');
  document.getElementById('btn-history-close')?.focus();
}

function closeHistory() {
  if (!historyModal) return;
  historyModal.classList.remove('active');
  historyModal.setAttribute('aria-hidden', 'true');
}

document.getElementById('btn-history')?.addEventListener('click', () => {
  SFX.play('click');
  openHistory();
});
document.getElementById('btn-history-close')?.addEventListener('click', () => {
  SFX.play('click');
  closeHistory();
});
// Click the scrim to dismiss, same as tapping CLOSE.
historyModal?.addEventListener('click', e => { if (e.target === historyModal) closeHistory(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && historyModal?.classList.contains('active')) closeHistory();
});

// ── Controls ──────────────────────────────────────────────
btnStart.addEventListener('click', () => {
  // The one dependable moment to ask for notification permission: a real
  // click, on a focused tab, before the player has walked away. Asked once
  // and once only — whatever the browser answers is recorded as the player's
  // choice, so START never raises it again and the checkbox takes over from
  // here. Nothing waits on the answer; the timer starts either way.
  // Not on the 10-second first catch: a permission prompt is the last thing a
  // first-time visitor should meet, and they'll be watching the clock anyway.
  // The next real START asks.
  if (notifyUndecided() && !firstCatchTrial) {
    Notify.request().then(result => {
      localStorage.setItem(NOTIFY_KEY, result === 'granted' ? '1' : '0');
      syncNotifyUI();
    });
  }
  running ? pauseTimer() : startTimer();
});
btnReset.addEventListener('click', resetTimer);

// ── Notifications toggle ──────────────────────────────────
// aria-checked is a mirror of the browser, not a setting of our own: checked
// means a notification will genuinely appear when a timer ends. Only the
// browser can grant that, and once a player has blocked it nothing on the
// page may ask again — so a tick that fails to take opens the help card
// naming the switch to reach for, and the box goes back to unchecked rather
// than sitting there claiming something untrue. Turning it off is the one
// direction that is ours to honour: the browser keeps its permission and
// pm_notify remembers that we should stop using it.
//
// This is a <button role="menuitemcheckbox">, not a native checkbox input —
// see the comment on .toggle-box in style-v3.css for why.
const notifyToggle = document.getElementById('toggle-notify');
const notifyModal  = document.getElementById('notify-modal');
const notifyIntro  = document.getElementById('notify-intro');
const notifySteps  = document.getElementById('notify-steps');

function syncNotifyUI() {
  if (!notifyToggle) return;
  notifyToggle.disabled = !Notify.supported;
  const on = Notify.supported && notifyEnabled() && Notify.permission === 'granted';
  notifyToggle.setAttribute('aria-checked', String(on));
  // Permission arriving while the card is up means the player has just fixed
  // it in the browser and does not need telling how any more.
  if (Notify.permission === 'granted') closeNotifyHelp();
}

// Two ways a tick fails, and they need different instructions. 'denied' is a
// decision already made, undoable only in the browser's own site settings.
// Anything else means the browser never put the question on screen — Chrome
// parks unprompted requests behind a small address-bar icon — so the answer
// is still available, just hidden.
function openNotifyHelp(state) {
  if (!notifyModal) return;
  const denied = state === 'denied';

  // Nothing to say in the blocked case — the title and the steps carry it.
  // The quiet-prompt case still needs a word, because the steps alone do not
  // explain why no prompt ever appeared.
  notifyIntro.textContent = denied ? '' : T('Your browser hid the request.');
  notifyIntro.hidden = denied;

  const steps = denied
    ? [T('Click the icon left of the web address.'),
       T('Set Notifications to Allow.'),
       T('Reload the page.')]
    : [T('Click the bell in the address bar.'),
       T('Choose Allow.')];

  notifySteps.replaceChildren(...steps.map(text => {
    const li = document.createElement('li');
    li.textContent = text;
    return li;
  }));

  closeSettingsMenu();
  notifyModal.classList.add('active');
  notifyModal.setAttribute('aria-hidden', 'false');
  document.getElementById('btn-notify-close')?.focus();
}

function closeNotifyHelp() {
  if (!notifyModal || !notifyModal.classList.contains('active')) return;
  notifyModal.classList.remove('active');
  notifyModal.setAttribute('aria-hidden', 'true');
}

document.getElementById('btn-notify-close')?.addEventListener('click', closeNotifyHelp);
notifyModal?.addEventListener('click', e => { if (e.target === notifyModal) closeNotifyHelp(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && notifyModal?.classList.contains('active')) closeNotifyHelp();
});

if (notifyToggle) {
  // A <button> gives Space/Enter and native disabled-state handling for
  // free, same as #btn-audio — no separate keydown wiring needed.
  notifyToggle.addEventListener('click', async () => {
    SFX.play('click');
    const next = notifyToggle.getAttribute('aria-checked') !== 'true';
    localStorage.setItem(NOTIFY_KEY, next ? '1' : '0');
    if (next) {
      const result = await Notify.request();
      if (result !== 'granted') openNotifyHelp(result);
    }
    syncNotifyUI();
  });
  syncNotifyUI();
}

// Fires when the permission is changed in the browser's own site settings,
// which is the only place a blocked one can be undone. Without it the box
// would go on showing the old answer until the next reload — and the help
// card would stay up after the player had already done what it asked.
try {
  navigator.permissions?.query({ name: 'notifications' })
    .then(status => { status.onchange = syncNotifyUI; })
    .catch(() => { /* Safari rejects rather than answering for this one */ });
} catch (_) { /* older browsers throw on an unknown permission name */ }

// ── Player state (localStorage) ───────────────────────────
// Cost keeps climbing up to level 36 — the highest `atLevel` any evolution
// uses, so every species has finished unlocking into the spawn pool by then
// (see spawnableForms in monsters.js). Past it nothing new happens, so the
// cost stops climbing too: uncapped, level 100 would cost 5,000+ sessions.
const PLAYER_LEVEL_SCALING_CAP = 36;
function expThreshold(level) {
  // Linear curve: 80, 115, 150, ... — keeps every reward level reachable.
  const scaled = Math.min(level, PLAYER_LEVEL_SCALING_CAP);
  return 80 + 35 * (scaled - 1);
}

function loadPlayerState() {
  const level  = parseInt(localStorage.getItem('pm_level') || '1', 10);
  const exp    = parseInt(localStorage.getItem('pm_exp')   || '0', 10);
  const expMax = expThreshold(level);
  document.getElementById('player-level').textContent = level;
  document.getElementById('exp-bar').style.width = `${Math.min(100, (exp / expMax) * 100)}%`;
  const elXpCur = document.getElementById('xp-current');
  const elXpMax = document.getElementById('xp-max');
  if (elXpCur) elXpCur.textContent = exp;
  if (elXpMax) elXpMax.textContent = expMax;
  // companion-level is set by updateCompanionDisplay(), not here
}

// ── Pal (companion) level system ──────────────────────────
// Round an XP cost to a readable step that grows with its magnitude, so the
// player sees 1,600 rather than 1,637.
function roundNiceXp(n) {
  if (n < 100)    return Math.round(n / 5) * 5;
  if (n < 500)    return Math.round(n / 10) * 10;
  if (n < 2000)   return Math.round(n / 50) * 50;
  if (n < 10000)  return Math.round(n / 100) * 100;
  if (n < 100000) return Math.round(n / 1000) * 1000;
  return Math.round(n / 10000) * 10000;
}

// Growth is 1.10x per level, capped at level 36 — the highest `atLevel` any
// evolution uses. The original 1.3x (uncapped) compounded so hard that the
// level-36 evolution cost 291,836 XP on its own; even 1.10x uncapped made
// level 100 cost 107,000+ XP (tens of years of focusing) for a level with no
// evolution to reach. Past 36 the cost just holds at the level-36 rate.
// At 1.10x and 35 XP/session: evolution at lv20 ~45 sessions, lv36 ~233.
const PAL_LEVEL_SCALING_CAP = 36;
function palExpThreshold(level) {
  const scaled = Math.min(level, PAL_LEVEL_SCALING_CAP);
  return roundNiceXp(30 * Math.pow(1.10, scaled - 1));
}

// The active companion's refused evolution levels. Collection owns the stored
// form; this is the one place app.js reads it, and it tolerates Collection not
// being loaded the same way every other cross-file call here does.
function activeEvoDeclined() {
  if (typeof Collection !== 'undefined' && Collection.activeDeclinedLevels) {
    return Collection.activeDeclinedLevels();
  }
  return [];
}

function getPalState() {
  const level = parseInt(localStorage.getItem('pm_active_pal_level') || '1', 10);
  const exp   = parseInt(localStorage.getItem('pm_active_pal_exp')   || '0', 10);
  return { level, exp };
}

// Award XP to the active companion's record. Returns an object describing
// any level-up or evolution that occurred, or null if no active companion.
function savePalExp(speciesId, delta) {
  if (!speciesId || typeof MONS === 'undefined') return null;
  const mon = MONS.find(m => m.id === speciesId);
  if (!mon) return null;

  const PAL_MAX = 100;
  let { level, exp } = getPalState();

  // MONS holds the species, which knows nothing about this particular pal
  // being shiny or dark — those flags live on the caught record and are
  // mirrored into localStorage when a companion is set. Stamp them onto both
  // stages so the evolution animation draws the right variant; without this a
  // shiny pal evolves on screen as its plain self.
  const variant = {
    shiny: localStorage.getItem('pm_active_shiny') === '1',
    dark:  localStorage.getItem('pm_active_dark')  === '1',
  };
  // Evolutions this pal was stopped at. Same shape as the variant flags above
  // and for the same reason: they belong to the individual record, and the
  // timer screen reads the mirror of it rather than IDB.
  const declined = activeEvoDeclined();
  const stageAt = (lv) => ({
    ...(typeof getMonStage === 'function' ? getMonStage(mon, lv, declined) : mon),
    ...variant,
  });

  const fromMon = stageAt(level);
  const startLevel = level;

  exp += delta;
  let leveled = false;
  while (exp >= palExpThreshold(level) && level < PAL_MAX) {
    exp -= palExpThreshold(level);
    level++;
    leveled = true;
  }
  if (level >= PAL_MAX) exp = 0;

  localStorage.setItem('pm_active_pal_level', level);
  localStorage.setItem('pm_active_pal_exp',   exp);

  // On level-up, persist the new level to the IDB record
  if (leveled && typeof Collection !== 'undefined' && Collection.updateActivePalLevel) {
    Collection.updateActivePalLevel(level);
  }

  const toMon  = stageAt(level);
  const evolved = fromMon.name !== toMon.name;

  // getMonStage skips a declined evolution forever once it's recorded — this
  // is the one place that gives it a second chance. Only relevant when
  // nothing evolved above: a stage that just unlocked for the first time goes
  // through the normal `evolved` path instead, declined or not.
  let reoffer = null;
  if (!evolved && leveled && typeof pendingDeclinedEvolution === 'function') {
    const pending = pendingDeclinedEvolution(mon, level, declined);
    if (pending) {
      const atLevel = pending.atLevel;
      const before = Math.floor((startLevel - atLevel) / EVOLUTION_REPROMPT_LEVELS);
      const after  = Math.floor((level      - atLevel) / EVOLUTION_REPROMPT_LEVELS);
      // Crossing a multiple of EVOLUTION_REPROMPT_LEVELS past the threshold —
      // 16 -> 21 -> 26, not just "5+ levels have passed" — so a pal that was
      // already 8 levels overdue when it was first declined isn't re-asked on
      // its very next level-up.
      if (after > before) {
        const accepted = {
          ...getMonStage(mon, level, declined.filter(l => l !== atLevel)),
          ...variant,
        };
        reoffer = { fromMon: toMon, toMon: accepted };
      }
    }
  }

  updateCompanionDisplay();
  return { leveled, evolved, reoffer, fromMon, toMon, newLevel: level };
}

// The companion's level ring: a 17x17 pixel-art circle, one SVG square per
// sprite pixel, filling clockwise from the top with XP toward the next level.
// Colours are classes (style-v3.css) so focus mode can recolour them.
function drawLevelRing(frac) {
  const svg = document.getElementById('companion-ring-art');
  if (!svg) return;
  const C = 8;
  let cells = '';
  for (let y = 0; y < 17; y++) {
    for (let x = 0; x < 17; x++) {
      const d = Math.hypot(x - C, y - C);
      if (d > 8.4) continue;
      let turn = Math.atan2(x - C, C - y) / (2 * Math.PI);
      if (turn < 0) turn += 1;
      let cls = 'ring-line';
      if (d <= 4.6) cls = 'ring-face';
      else if (d > 5.4 && d <= 7.4) {
        cls = turn >= frac ? 'ring-track'
            : d > 6.5 && y < C ? 'ring-lit' : 'ring-fill';
      }
      cells += `<rect class="${cls}" x="${x}" y="${y}" width="1" height="1"/>`;
    }
  }
  svg.innerHTML = cells;
}

// Refresh the companion area (name, pal level, canvas colours) from localStorage.
// Called after any change to the active companion or its pal level.
function updateCompanionDisplay() {
  const activeId = parseInt(localStorage.getItem('pm_active') || '0', 10);
  if (!activeId || typeof MONS === 'undefined') {
    const nameEl = document.getElementById('companion-name');
    const metaEl = document.querySelector('.companion-meta');
    if (nameEl) {
      // No companion yet: the rotating silhouette teaser stands on its own,
      // no caption (the "how to catch" explainer lives in the ? popup) —
      // except during the 10-second first catch, when it says what is about
      // to happen. Same .is-prompt slot and placement the empty state was
      // already styled for.
      const hint = firstCatchHint();
      nameEl.textContent = hint;
      nameEl.classList.toggle('is-prompt', !!hint);
    }
    if (metaEl) metaEl.style.visibility = 'hidden';
    if (typeof CompanionCanvas !== 'undefined') CompanionCanvas.clearMon();
    return;
  }
  const nameElActive = document.getElementById('companion-name');
  if (nameElActive) nameElActive.classList.remove('is-prompt');
  const mon = MONS.find(m => m.id === activeId);
  if (!mon) return;
  document.querySelector('.companion-meta').style.visibility = '';
  const level = parseInt(localStorage.getItem('pm_active_pal_level') || '1', 10);
  const shiny = localStorage.getItem('pm_active_shiny') === '1';
  const dark  = localStorage.getItem('pm_active_dark') === '1';
  const stage = typeof getMonStage === 'function'
    ? getMonStage(mon, level, activeEvoDeclined()) : mon;
  const nameEl = document.getElementById('companion-name');
  const lvlEl  = document.getElementById('companion-level');
  if (nameEl) nameEl.textContent = stage.name;
  if (lvlEl)  lvlEl.textContent  = level;

  // XP toward the next pal level — mirrors the player's readout in the stats
  // strip. savePalExp() calls back here, so the numbers update on every gain.
  const exp    = parseInt(localStorage.getItem('pm_active_pal_exp') || '0', 10);
  const needed = palExpThreshold(level);
  const curEl  = document.getElementById('companion-xp-cur');
  const maxEl  = document.getElementById('companion-xp-max');
  if (curEl) curEl.textContent = exp;
  if (maxEl) maxEl.textContent = needed;
  const maxed = level >= 100;   // PAL_MAX in savePalExp(): nothing left to earn
  drawLevelRing(maxed ? 1 : Math.min(1, exp / needed));
  const ringBtn = document.getElementById('btn-companion-level');
  if (ringBtn) {
    // The ring shows a bare number, so the tooltip and label spell it out.
    const readout = `LV ${level} · ${maxed ? T('MAX LEVEL') : `${exp} / ${needed} XP`}`;
    ringBtn.title = readout;
    ringBtn.setAttribute('aria-label', `${T('View companion details')}, ${readout}`);
    ringBtn.classList.toggle('is-long', level > 99);
  }

  if (typeof CompanionCanvas !== 'undefined') CompanionCanvas.setMon({ ...stage, shiny, dark });
}

function saveExp(delta) {
  let level = parseInt(localStorage.getItem('pm_level') || '1', 10);
  let exp   = parseInt(localStorage.getItem('pm_exp')   || '0', 10);
  exp += delta;

  let levelled = false;
  while (exp >= expThreshold(level)) {
    exp -= expThreshold(level);
    level++;
    levelled = true;
  }

  localStorage.setItem('pm_level', level);
  localStorage.setItem('pm_exp',   exp);
  loadPlayerState();

  if (levelled) showLevelUpBanner(level);
}

function showLevelUpBanner(level) {
  SFX.play('levelUp');
  const banner = document.createElement('div');
  banner.className = 'level-up-banner';
  banner.textContent = T('LEVEL UP! LV {n}', { n: level });
  document.body.appendChild(banner);
  setTimeout(() => banner.remove(), 2200);
}

// ── Boot ──────────────────────────────────────────────────
// Ask the browser to protect our storage (IndexedDB collection + localStorage)
// from automatic eviction under disk pressure. Best-effort; safe to ignore failure.
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

loadPlayerState();
renderStats();
document.body.dataset.mode = currentMode;
// REMOVED 2026-10-01: a one-time cleanup used to run here. Earlier builds
// auto-seeded the whole roster into IndexedDB on every load, so this wiped the
// collection once and recorded that it had done so in a localStorage flag
// (pm_seed_purged).
//
// Why it had to go: the flag lived in localStorage but the data it guarded
// lived in IndexedDB, and those can be cleared independently. A missing flag
// was indistinguishable from "never cleaned up", so losing localStorage alone
// escalated to losing the entire collection on the next load. The migration
// finished months ago, so the only effect it could still have was destroying
// a real player's mons. Do not reinstate it. Any future migration must key
// its "already ran" marker off the same storage as the data it touches.
Collection.init();

// Navigation
document.getElementById('btn-go-mymons').addEventListener('click', () => showScreen('mymons'));
document.getElementById('btn-go-timer')?.addEventListener('click', () => showScreen('timer'));
document.getElementById('btn-go-dex')?.addEventListener('click', () => showScreen('dex'));
document.getElementById('btn-companion-level')?.addEventListener('click', () => {
  if (typeof Collection !== 'undefined') Collection.openActiveMonDetail();
});

// Clicking the companion itself opens the same detail card as its LV badge.
// Hit-tested against the canvas's own pixels (the ground is a separate <img>,
// so anything opaque here is the mon or its sparkles) rather than the whole
// 200x200 box, which is mostly empty sky. A few px of slack so a click on a
// thin edge or a gap between limbs still counts. The LV button stays the
// keyboard route; this is a pointer shortcut.
(() => {
  const cv = document.getElementById('companion-canvas');
  if (!cv) return;
  const SLACK = 6;   // css px
  const onSprite = (e) => {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const sx = cv.width / r.width, sy = cv.height / r.height;
    const x = Math.round((e.clientX - r.left) * sx), y = Math.round((e.clientY - r.top) * sy);
    const pad = Math.round(SLACK * sx);
    const x0 = Math.max(0, x - pad), y0 = Math.max(0, y - pad);
    const w = Math.min(cv.width, x + pad + 1) - x0, h = Math.min(cv.height, y + pad + 1) - y0;
    if (w <= 0 || h <= 0) return false;
    try {
      const d = cv.getContext('2d').getImageData(x0, y0, w, h).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 40) return true;
    } catch (err) {}
    return false;
  };
  cv.addEventListener('click', (e) => {
    if (onSprite(e) && typeof Collection !== 'undefined') Collection.openActiveMonDetail();
  });
  cv.addEventListener('mousemove', (e) => { cv.style.cursor = onSprite(e) ? 'pointer' : ''; });
  cv.addEventListener('mouseleave', () => { cv.style.cursor = ''; });
})();
document.getElementById('btn-back-mymons')?.addEventListener('click',  () => showScreen('timer'));
document.getElementById('btn-back-dex')?.addEventListener('click',     () => showScreen('timer'));
document.getElementById('btn-to-dex')?.addEventListener('click',    () => showScreen('dex'));
document.getElementById('btn-to-mymons')?.addEventListener('click', () => showScreen('mymons'));
// The already-active tab in each collection header (gold) still looks and
// clicks like a button — wire it to re-assert its own screen so a click is a
// harmless no-op instead of doing nothing at all.
document.getElementById('btn-tab-mymons')?.addEventListener('click', () => showScreen('mymons'));
document.getElementById('btn-tab-dex')?.addEventListener('click',    () => showScreen('dex'));

// Stats strip: step the tiles through today / this week / this month / all time.
document.getElementById('btn-stats-scope')?.addEventListener('click', () => {
  statsScope = STATS_SCOPES[(STATS_SCOPES.indexOf(statsScope) + 1) % STATS_SCOPES.length];
  localStorage.setItem('pm_stats_scope', statsScope);
  SFX.play('click');
  renderStats();
});

// Sync timer when tab becomes visible again after being hidden
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && running) {
    timeLeft = Math.max(0, Math.round((endTime - Date.now()) / 1000));
    renderTime();
    if (timeLeft <= 0) onSessionEnd();
  }
});

// ── Resume the clock after the page is closed ─────────────
// Saves the mode and the seconds left whenever the page is hidden or closed,
// and puts them back — paused — on the next visit. Paused on purpose: the
// clock does not run while the page is closed, so closing mid-focus can't be
// used to bank a session, and the player presses START to carry on. A clock
// at its full length has nothing to resume, so that clears the entry.
const TIMER_SAVE_KEY = 'pm_timer_resume';
function saveTimerState() {
  try {
    const left = running ? Math.max(0, Math.round((endTime - Date.now()) / 1000)) : timeLeft;
    if (left <= 0 || left >= MODES[currentMode]) localStorage.removeItem(TIMER_SAVE_KEY);
    else localStorage.setItem(TIMER_SAVE_KEY, JSON.stringify({ mode: currentMode, left }));
  } catch (e) {}
}
function restoreTimerState() {
  try {
    const s = JSON.parse(localStorage.getItem(TIMER_SAVE_KEY) || 'null');
    if (!s || !(s.mode in MODES)) return;
    const left = Math.round(s.left);
    // Durations may have been changed since; never restore more than a full run.
    if (!(left > 0) || left >= MODES[s.mode]) return;
    setMode(s.mode);
    timeLeft = left;
    renderTime();
    updateButtonStates();
  } catch (e) {}
}
window.addEventListener('pagehide', saveTimerState);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveTimerState(); });
restoreTimerState();

// Spawn-rate info modal
const spawnInfo = document.getElementById('spawn-info');
document.getElementById('btn-spawn-help')?.addEventListener('click', () => {
  // Fill in the "how it works" line with the player's actual focus length.
  const intro = document.getElementById('spawn-info-intro');
  if (intro) intro.textContent = firstCatchTrial
    ? T('YOUR FIRST FOCUS SESSION IS JUST 10 SECONDS. FINISH IT AND A WILD POMOMON APPEARS.')
    : T('COMPLETE A {n}-MINUTE FOCUS SESSION AND A WILD POMOMON APPEARS.', { n: focusMins });
  spawnInfo?.classList.add('active');
});
document.getElementById('btn-spawn-info-close')?.addEventListener('click', () => spawnInfo?.classList.remove('active'));
spawnInfo?.addEventListener('click', e => { if (e.target === spawnInfo) spawnInfo.classList.remove('active'); });

// ── What the player does after a catch ────────────────────
// The three choices live on the mon info card (MonInfoScreen in game.js) —
// the card that already stands between the catch and the timer — rather than
// in a popup of their own.
//
// The 4-session rhythm is still worked out here, but only as `suggested`: it
// decides which of the three buttons wears the gold slab. The player picks,
// the card records it in `pending`, and backOnTimer applies it once the
// encounter (and any evolution scene) is fully done — so the clock never
// starts under a cinematic.
const NextSession = {
  suggested: 'short',  // which button the card highlights
  pending:   null,     // what the player actually pressed, if anything
  choose(mode) { NextSession.pending = mode; },
};

// Apply the choice and start the clock. An explicit pick always starts
// running — the buttons read START, and the player just chose on purpose.
// With no pick (they ran away from the encounter, so the card never appeared)
// load the due break and leave it stopped for the player to start.
function applyNextSession(fallbackMode) {
  const picked = NextSession.pending;
  NextSession.pending = null;
  setMode(picked || fallbackMode);
  if (picked) startTimer();
  // The mailing-list card waits until now — after the celebration, after the
  // choice — so it never lands mid-flow. Signup decides whether it's earned
  // and whether it has been asked too often already.
  if (typeof Signup !== 'undefined') Signup.maybePrompt();
}

// Audio toggle — lives in the settings menu now; icon swaps waves↔X and the
// row label reads the current state.
// Two rows: game sounds (#btn-audio) and timer sounds (#btn-audio-timer).
const AUDIO_ROWS = {
  game:  { btn: 'btn-audio',       suffix: '',       name: 'Game sounds' },
  timer: { btn: 'btn-audio-timer', suffix: '-timer', name: 'Timer sounds' },
};
function renderAudioIcon(kind, muted) {
  const row = AUDIO_ROWS[kind];
  document.getElementById('audio-waves' + row.suffix).style.display = muted ? 'none' : '';
  document.getElementById('audio-mute'  + row.suffix).style.display = muted ? ''     : 'none';
  const label = document.getElementById('audio-label' + row.suffix);
  if (label) label.textContent = T(`${row.name} ${muted ? 'off' : 'on'}`);
  document.getElementById(row.btn).setAttribute('aria-checked', String(!muted));
}
for (const kind of Object.keys(AUDIO_ROWS)) {
  document.getElementById(AUDIO_ROWS[kind].btn)
    .addEventListener('click', () => renderAudioIcon(kind, SFX.toggle(kind)));
  renderAudioIcon(kind, SFX.isMuted(kind)); // restore persisted state on load
}

// Time adjust — applies to whichever mode is currently selected
document.getElementById('btn-time-minus').addEventListener('click', () => {
  if (running) return;
  setCurrentModeMins(currentModeMins() - 1);
});

document.getElementById('btn-time-plus').addEventListener('click', () => {
  if (running) return;
  setCurrentModeMins(currentModeMins() + 1);
});

// Click-to-edit timer minutes (edits the currently selected mode)
elMinutes.addEventListener('click', () => {
  if (running) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = currentModeMins();
  input.maxLength = 2;
  input.className = 'timer-edit-input';
  elMinutes.textContent = '';
  elMinutes.appendChild(input);
  input.focus();
  input.select();

  function commit() {
    const val = parseInt(input.value, 10);
    if (!isNaN(val)) setCurrentModeMins(val);
    elMinutes.textContent = String(currentModeMins()).padStart(2, '0');
  }

  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { input.blur(); }
    if (e.key === 'Escape') {
      input.removeEventListener('blur', commit);
      elMinutes.textContent = String(currentModeMins()).padStart(2, '0');
    }
  });
});

// Restore active companion (name, pal level, evolved sprite colours)
updateCompanionDisplay();

renderTime();
updateBackground();
updateButtonStates();
elColon.style.animationPlayState = 'paused';
elColon.style.opacity = '1';
CompanionCanvas.init(document.getElementById('companion-canvas'));

// ── Phone sizing ──────────────────────────────────────────
// Numbers the phone layouts at the end of style-v3.css need and CSS can't
// work out. Phones used to be fitted by shrinking the whole timer screen
// (below), buttons and all; now the buttons keep their size and only the mon
// and the sideways clock follow the room that is left. The media queries
// match the ones in the stylesheet.
const uprightPhone  = window.matchMedia('(max-width: 479px)');
const portraitSmall = window.matchMedia('(max-width: 820px) and (orientation: portrait)');
const sidewaysPhone = window.matchMedia('(max-height: 520px) and (orientation: landscape)');

function setRootPx(name, px) {
  const root = document.documentElement.style, v = px + 'px';
  if (root.getPropertyValue(name) !== v) root.setProperty(name, v);
}
function innerBox(el) {
  const c = getComputedStyle(el);
  return { w: el.clientWidth  - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight),
           h: el.clientHeight - parseFloat(c.paddingTop)  - parseFloat(c.paddingBottom) };
}

function sizePhoneTimer() {
  if (!uprightPhone.matches && !sidewaysPhone.matches) return;
  const area = document.querySelector('#screen-timer .companion-area');
  if (!area || !area.clientHeight) return;
  // Measured with a small stage, so the last size can't prop the box open.
  // Platform and mon together are 1.223 stages tall and 1.4283 wide.
  setRootPx('--S', 40);
  const a = innerBox(area), floor = a.h < 170 ? 5 : 10;
  const S = Math.max(60, Math.floor(Math.min((a.h - floor - 2) / 1.223, (a.w - 6) / 1.4283, 270)));
  // Spare height on tall phones: a third of it goes under the platform.
  const spare = uprightPhone.matches ? Math.max(0, a.h - floor - S * 1.3 - 24) : 0;
  setRootPx('--floor', Math.round(floor + spare * .33));
  setRootPx('--S', S);
  if (!sidewaysPhone.matches) return;
  // Clock digits: whole device pixels per font pixel, as many as fit.
  const row = innerBox(document.querySelector('#screen-timer .timer-display'));
  const dpr = window.devicePixelRatio || 1;
  let buttons = 0;
  document.querySelectorAll('#screen-timer .time-adjust > *').forEach(b => { buttons += b.offsetWidth; });
  setRootPx('--CF', 28);
  const wide = Math.max(document.querySelector('.timer-time').scrollWidth, 58);
  const room = Math.min((row.w - buttons - 16) / wide, (row.h - 6) / 15);
  setRootPx('--CF', Math.max(28, Math.floor(room * dpr) / dpr * 28));
}

// Wild mon: the picture is as big as the space between the words allows.
function sizePhoneWild() {
  if (!document.getElementById('encounter-overlay').classList.contains('active')) return;
  if (!portraitSmall.matches && !sidewaysPhone.matches) return;
  const arena = document.querySelector('.encounter-arena');
  const stage = document.querySelector('.encounter-stage');
  const a = innerBox(arena);
  if (sidewaysPhone.matches) {
    setRootPx('--ctlh', document.querySelector('.encounter-controls-wrap').offsetHeight - 4);
    setRootPx('--EW', Math.floor(Math.min(a.w * .54, a.h * 480 / 380)));
    return;
  }
  const gap = parseFloat(getComputedStyle(arena).rowGap) || 0;
  let used = 0;
  for (const c of arena.children) if (c !== stage && c.offsetHeight) used += c.offsetHeight + gap;
  const bar = document.querySelector('.encounter-topbar');
  const h = a.h - Math.max(used, 60) - bar.offsetHeight - 8;
  const width = Math.floor(Math.max(150, Math.min(window.innerWidth * 1.12, h * 480 / 380, 600)));
  setRootPx('--EW', width);
  // Level and type sit right under the headline, inside the side margins.
  setRootPx('--TW', Math.min(width, a.w));
  setRootPx('--TY', 0);
  const msg = document.querySelector('.encounter-msg').getBoundingClientRect();
  setRootPx('--TY', Math.round(msg.bottom + 8 - bar.getBoundingClientRect().top));
}

// The card after a catch (and from the Pomodex): the mon takes what's left.
function sizePhoneInfo() {
  const card = document.getElementById('mon-info-overlay');
  if (!card.classList.contains('active')) return;
  if (sidewaysPhone.matches) {
    const r = innerBox(card);
    let words = 0, buttons = 0;
    for (const k of ['dexnum', 'type', 'name']) words += document.getElementById('mon-info-' + k).offsetHeight + 4;
    for (const c of [...card.children].slice(-2)) buttons = Math.max(buttons, c.offsetHeight);
    setRootPx('--IW', Math.floor(Math.min(r.w * .42, 280, r.h - words)));
    // Evolution pictures: what the buttons leave, then smaller until the whole
    // line sits on one row beside the mon.
    const line = card.querySelector('.mon-info-evo-chain');
    let en = Math.floor(Math.max(30, Math.min(84, r.h - buttons - 62)));
    setRootPx('--EN', en);
    while (line && en > 30 && line.scrollWidth > line.clientWidth) setRootPx('--EN', en -= 4);
  } else if (portraitSmall.matches) {
    setRootPx('--IW', 60);
    const kids = [...card.children].filter(c => c.offsetHeight);
    const used = kids.reduce((n, c) => n + c.offsetHeight, 0) + 8 * (kids.length + 1) - 60 + 5;
    setRootPx('--IW', Math.floor(Math.max(96, Math.min(420, window.innerWidth * .74, innerBox(card).h - used))));
  }
}

const sizePhoneOverlays = () => { sizePhoneWild(); sizePhoneInfo(); };
window.addEventListener('resize', sizePhoneOverlays);
{
  // Re-measure when either overlay opens or its words and buttons change.
  const seen = new MutationObserver(() => requestAnimationFrame(sizePhoneOverlays));
  for (const id of ['encounter-overlay', 'mon-info-overlay'])
    seen.observe(document.getElementById(id), { attributes: true, attributeFilter: ['class'] });
  for (const id of ['encounter-controls', 'encounter-sub', 'encounter-dex-progress', 'encounter-msg'])
    seen.observe(document.getElementById(id), { attributes: true, childList: true, subtree: true, attributeFilter: ['hidden'] });

  // "FIRST CATCH" is longer than "FOCUS": let the stylesheet know.
  const long = () => {
    const l = btnMode.querySelector('.mode-label');
    btnMode.toggleAttribute('data-long', !!l && l.textContent.length > 8);
  };
  new MutationObserver(long).observe(btnMode, { childList: true, subtree: true, characterData: true });
  long();

  // Menus open under their button, or above it when that is where the room
  // is. --menu-top lets the stylesheet stop them at the edge of the screen.
  const MENUS = { 'settings-menu': 'btn-settings', 'mode-dropdown': 'btn-mode', 'mymons-sort-menu': 'btn-mymons-sort' };
  const placeMenus = () => {
    for (const id in MENUS) {
      const m = document.getElementById(id);
      if (m.hidden) continue;
      const b = document.getElementById(MENUS[id]).getBoundingClientRect();
      const below = window.innerHeight - b.bottom - 14, need = m.scrollHeight + 6;
      const top = need > below && b.top > below ? Math.max(8, b.top - need - 6) : b.bottom + 6;
      m.style.top = top + 'px';
      m.style.setProperty('--menu-top', top + 'px');
    }
  };
  for (const id in MENUS)
    new MutationObserver(placeMenus).observe(document.getElementById(id), { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('resize', placeMenus);
}

// ── Timer screen fit ──────────────────────────────────────
// The two panels hold their natural height on purpose (see the "neither one
// flexes" comment in style-v3.css: letting them shrink clipped the timer
// panel's bottom border and the grass platform), so anything that doesn't
// fit became a scroll in the middle of the screen — with the scrollbar
// hidden, which is what made it feel like the middle was drifting on its own
// while the logo and the strip stayed put.
//
// The fluid tier in style-v3.css already trims spacing to claw that back,
// but it was tuned to *just* fit: at 807px tall the screen clears its box by
// about a pixel, and it still overflows between 941-949px, around 765-790px,
// and everywhere under ~710px. These two steps close the gap for good.
const timerScreen = document.getElementById('screen-timer');
// The one-screen-tall wrapper holding the whole app. The prose section sits
// outside it, so this — not the window — is what the app's layout measures
// itself against once the page can scroll. See updateStatsReserve.
const appViewport = document.getElementById('top');
const statsStrip  = document.querySelector('.stats-strip');

// Step 1 — reserve the room the strip actually takes, not the worst case.
// --stats-h has to cover the strip wrapped to two rows, so on a desktop
// window it holds back ~150px above an 80px strip. Both parts of the real
// figure have to be measured: the height is content-driven (the tiles wrap
// under 820px wide) and the strip floats clear of the bottom bezel rather
// than sitting on the viewport edge.
//
// Keeps the largest figure seen at this window size. The strip's borders are
// drawn in sprite pixels (--px), which follow the size of the companion box, so
// a bigger fit made the strip taller, which made the fit smaller, which made
// the strip shorter again: at some sizes the two chased each other and the
// screen could stop on the one that didn't fit.
let reserveMax = 0, reserveFor = '';
function updateStatsReserve() {
  if (!statsStrip) return;
  const r = statsStrip.getBoundingClientRect();
  if (!r.height) return;                       // hidden / not laid out yet
  // Measured against the app's own screen, not the window. These agreed while
  // the page was exactly one viewport tall; now that it scrolls, running this
  // from a resize while the reader is down in the prose would read a strip
  // that is somewhere above the viewport, make gapBelow huge, and reserve a
  // space the timer screen does not have. Clamped at 0 for the same reason.
  const frame = appViewport ? appViewport.getBoundingClientRect() : null;
  const base  = frame ? frame.bottom : window.innerHeight;
  const gapBelow = Math.max(0, base - r.bottom);
  const size = window.innerWidth + 'x' + window.innerHeight;
  if (size !== reserveFor) { reserveFor = size; reserveMax = 0; }
  reserveMax = Math.max(reserveMax, Math.ceil(r.height + gapBelow + 8));
  document.documentElement.style.setProperty('--stats-reserve', reserveMax + 'px');
}

// Step 2 — if the panels still don't fit, scale the whole screen down by
// exactly the shortfall. zoom, unlike transform: scale, is part of layout:
// the screen's own box shrinks with its contents, so nothing is left half
// scrolled and the strip and logo stay exactly where they are.
//
// `settling` is the call made because the strip changed height, which the last
// fit may itself have caused (see updateStatsReserve). That call may only
// shrink the screen, never grow it back, so the two can't flicker forever.
let lastFit = 1;
function fitTimerScreen(settling) {
  updateStatsReserve();
  if (!timerScreen || !timerScreen.classList.contains('active')) return;
  sizePhoneTimer();

  timerScreen.style.setProperty('--timer-fit', '1');

  // Settle rather than solve in one shot. clientHeight and scrollHeight are
  // both rounded to whole pixels, and zooming re-runs the layout underneath
  // the numbers the ratio was derived from, so a single pass can land a
  // pixel or two short. The room kept for the stats strip doesn't shrink with
  // the zoom either (#screen-timer's padding-bottom), so each pass only closes
  // part of the gap; twelve covers the shortest windows. The
  // 2px tolerance keeps an exact fit from triggering a pointless 0.998.
  let fit = 1;
  for (let pass = 0; pass < 12; pass++) {
    const available = timerScreen.clientHeight;  // reading this forces reflow
    const needed    = timerScreen.scrollHeight;
    if (!(available > 0) || needed <= available + 2) break;
    fit *= (available - 2) / needed;
    timerScreen.style.setProperty('--timer-fit', fit);
  }
  if (settling === true && fit > lastFit) {
    fit = lastFit;
    timerScreen.style.setProperty('--timer-fit', fit);
  }
  lastFit = fit;
}

window.addEventListener('resize', () => fitTimerScreen());
// The pixel font lands after first paint and every panel is sized in it.
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { reserveFor = ''; fitTimerScreen(); });
// The strip changes height on its own — the tiles wrap, and the LV badge and
// XP numbers grow a digit as the player levels.
if (window.ResizeObserver && statsStrip) new ResizeObserver(() => fitTimerScreen(true)).observe(statsStrip);

// Phone layout lays the LV badge over the left end of the XP bar (style-v3.css).
// The bar's fill has to start where the badge ends, so publish the badge's
// width as --lv-w and let the CSS pad the track by it. Re-measured whenever the
// badge resizes (level digits changing, fonts loading).
const lvFrameEl = document.querySelector('.stats-strip .lv-frame');
if (window.ResizeObserver && statsStrip && lvFrameEl) {
  new ResizeObserver(() => {
    statsStrip.style.setProperty('--lv-w', lvFrameEl.offsetWidth + 'px');
  }).observe(lvFrameEl);
}

fitTimerScreen();

// The markup ships the desktop labels; correct them once on load in case the
// page opened on a phone.
syncModeLabels();

// The homepage prose and footer links (Pomodex, research, privacy...) open in a
// new tab (target="_blank" in index.html), so following one never leaves this
// page or stops a running session. There used to be a "leave anyway?" confirm
// on the footer links for that reason; it went when they stopped navigating
// away.

// A wild mon left on screen when the page was closed or reloaded. The session
// was already credited when it ended, so this only brings the mon back (or, if
// it had already been caught or fled from, runs the rest of the encounter: pal
// XP, any evolution, the next session). See the pending-encounter note in
// game.js's EncounterScreen.
(() => {
  const p = EncounterScreen.pending();
  if (!p) return;
  const nextMode = (p.meta && p.meta.nextMode in MODES) ? p.meta.nextMode : 'short';
  const aeOpts = { firstCatch: !!(p.meta && p.meta.firstCatch) };
  NextSession.suggested = nextMode;
  if (p.resolved || !p.mon) {
    EncounterScreen.clearPending();
    afterEncounter(nextMode, aeOpts)();
    return;
  }
  CompanionCanvas.stop();
  EncounterScreen.start(afterEncounter(nextMode, aeOpts), { resume: p, meta: p.meta });
})();

// ── Even see-through boxes (ui-lab point 01, owner's pick 2026-12-11) ──
// Each framed box is a stack of see-through layers (outline > rail > fill).
// Where layers overlap their alphas add up, so a box was more solid in the
// middle than at its edge, and no colour tweak can fix that. So behind each
// real box goes a SOLID copy of its layer stack: empty elements with the
// same tags and classes, so every CSS rule (clips, paddings, red/green
// colours, phone sizes) applies to them unchanged, with each layer's colour
// forced to full strength. The copy sits in one .glass-back container and
// CSS fades that container as one picture (--glass-panel / --glass-inner in
// style-v3.css), so outline, rail and fill go see-through by the same amount.
// The real layers' own fills are hidden (.glass-src); their contents stay on
// top at full strength. Copies size themselves by layout, so they follow
// resizes; they're rebuilt when the colours can change (body class: red/
// green; a button's disabled state) and on resize (paddings change per
// breakpoint).
(() => {
  const CHAINS = [
    { kind: 'panel', root: '#screen-timer .companion-wrap', layers: ['.panel-rail', '.companion-area'] },
    { kind: 'panel', root: '#screen-timer .combined-timer-wrap', layers: ['.panel-rail', '.panel-plate'] },
    { kind: 'panel', root: '.stats-strip', layers: ['.panel-rail', '.panel-plate'] },
    { kind: 'inner', root: '#screen-timer .btn-shadow', layers: ['.pxb', 'button'] },
    { kind: 'inner', root: '.stats-strip .stat-frame', layers: ['.stat-item'] },
  ];
  const MARKS = ['glass-src', 'glass-root'];
  const backs = [];
  const setImp = (el, props) => { for (const k in props) el.style.setProperty(k, props[k], 'important'); };

  function stackOf(chain, root) {
    const reals = [root];
    for (const sel of chain.layers) {
      const next = [...reals[reals.length - 1].children]
        .find(c => c.matches(sel) && !c.classList.contains('glass-back'));
      if (!next) break;
      reals.push(next);
    }
    return reals;
  }

  function buildOne(chain, reals) {
    const root = reals[0];
    if (!root.getClientRects().length) return;          // hidden on this screen size
    const back = document.createElement('div');
    back.className = 'glass-back';
    back.dataset.kind = chain.kind;
    back.setAttribute('aria-hidden', 'true');
    back.inert = true;
    let parent = back;
    const copies = reals.map((real, i) => {
      const c = document.createElement(real.tagName);
      c.className = real.className;
      c.classList.remove(...MARKS);
      setImp(c, {
        margin: '0', transition: 'none', animation: 'none', opacity: '1', transform: 'none', filter: 'none',
        'min-width': '0', 'min-height': '0', 'max-width': 'none', 'max-height': 'none',
        width: 'auto', height: 'auto', 'box-sizing': 'border-box', 'pointer-events': 'none',
        display: 'flex', 'flex-direction': 'row', 'align-items': 'stretch', 'justify-content': 'flex-start',
        position: i ? 'relative' : 'absolute', inset: i ? 'auto' : '0', flex: i ? '1 1 auto' : 'none',
      });
      parent.append(c);
      parent = c;
      return c;
    });
    root.append(back);   // last child, so no :first-child rule shifts
    // Fresh elements have no previous style, so these are the settled colours
    // for the current state, never a value halfway through a transition.
    let paints = false;
    for (const c of copies) {
      const cs = getComputedStyle(c);
      const m = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
      if (m) {
        const [r, g, b, a = '1'] = m[1].split(/[\s,/]+/).filter(Boolean);
        if (parseFloat(a) > 0) { setImp(c, { 'background-color': `rgb(${r}, ${g}, ${b})` }); paints = true; }
      }
      if (cs.backgroundImage !== 'none') paints = true;
    }
    if (!paints) { back.remove(); return; }
    if (getComputedStyle(root).position === 'static') root.style.position = 'relative';
    root.classList.add('glass-root');
    reals.forEach(r => r.classList.add('glass-src'));
    backs.push(back);
  }

  // Where the mon panel and the clock panel meet (style-v3.css "one console"),
  // each faded copy paints its share of the seam's pixel row, and two partial
  // see-through paints come out lighter than one full one: a faint line.
  // Nudging both panels down by the fraction puts the seam on a whole pixel.
  // (Growing the mon panel instead doesn't work: on phones its height is capped.)
  function snapSeam() {
    const wrap = document.querySelector('#screen-timer .companion-wrap');
    const below = document.querySelector('#screen-timer .combined-timer-wrap');
    if (!wrap || !below) return;
    wrap.style.top = below.style.top = '';
    const bottom = wrap.getBoundingClientRect().bottom * devicePixelRatio;
    if (Math.abs(bottom - below.getBoundingClientRect().top * devicePixelRatio) > 0.01) return;  // not joined
    const nudge = (Math.ceil(bottom - 0.001) - bottom) / devicePixelRatio;
    if (nudge > 0.001) {
      for (const el of [wrap, below]) {
        if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
        el.style.top = nudge + 'px';
      }
    }
  }

  function build() {
    snapSeam();
    backs.splice(0).forEach(b => b.remove());
    document.querySelectorAll('.glass-src, .glass-root').forEach(el => el.classList.remove(...MARKS));
    for (const chain of CHAINS)
      for (const root of document.querySelectorAll(chain.root)) buildOne(chain, stackOf(chain, root));
  }

  let queued = false;
  const rebuild = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; build(); });
  };
  let lastBodyClass = document.body.className;
  new MutationObserver(() => {
    if (document.body.className === lastBodyClass) return;
    lastBodyClass = document.body.className;
    rebuild();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(rebuild).observe(document.getElementById('screen-timer'),
    { attributes: true, subtree: true, attributeFilter: ['disabled', 'aria-disabled'] });
  window.addEventListener('resize', rebuild);
  // The panels settle after load (fonts, the sprite scale), and the screen
  // centres them, so a size change in either one, or in the screen, moves the
  // seam. Re-snap on each. (Snapping only sets top, which changes no size.)
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => { if (!queued) snapSeam(); });
    document.querySelectorAll('#screen-timer, #screen-timer .companion-wrap, #screen-timer .combined-timer-wrap')
      .forEach(el => ro.observe(el));
  }
  // Fonts, images and transitions (the panels ease into place after load)
  // can MOVE the panels without resizing them. snapSeam is two rect reads.
  window.addEventListener('load', rebuild);
  const settle = e => { if (e.target.closest && e.target.closest('#screen-timer, .app-header')) snapSeam(); };
  document.addEventListener('transitionend', settle);
  document.addEventListener('animationend', settle);
  if (document.fonts) document.fonts.ready.then(rebuild);
  build();
})();
