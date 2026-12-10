// collection.js — IndexedDB-backed Pokédex and collection screen

const Collection = (() => {
  const DB_NAME    = 'pomomons_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'caught';
  const SEEN_KEY   = 'pm_dex_seen';   // names ever owned; survives blending
  // Backing size of the sprite canvas on My Mons / Pomodex cards. CSS
  // (.mon-card canvas) sets the on-screen size; this just has to be at least
  // that big so the sprite is drawn up, never squashed down.
  const CARD_CANVAS_PX = 128;
  // Feet line in the card canvas, px above its bottom edge (MonSprite.draw
  // floor). The shadow under it is pulled up to meet the feet in CSS.
  const CARD_FLOOR_PX  = 2;

  let db                 = null;
  let blenderReady       = false;   // event listeners attached once
  let pendingBlend       = null;    // { key, monId, displayName, rarity }
  let isDraggingSmoothie = false;   // flag readable by card dragover handlers

  // ── Tap-to-blend (touch) ────────────────────────────────────
  // Blending is built on HTML5 drag-and-drop, which phones don't fire for
  // touch, so the toolbar used to be hidden outright below 480px. The same
  // two moves work as two taps instead: arm BLEND (or SMOOTHIES), then tap
  // the mon. `tapArmed` is null when nothing is waiting, otherwise the mode
  // the next card tap should be read as.
  //
  // Module state, not a DOM class, because renderMyMons() rebuilds every card
  // (MonSprite.preloadAll re-renders once sprites land) and anything parked on
  // a card would be thrown away mid-flow.
  let tapArmed = null;              // null | 'blend' | 'smoothie'
  let tapHints = null;              // the pointer-device hint strings, saved on first use
  // Matches the breakpoint style.css uses to switch the toolbar to its tap
  // layout, so the wiring and the wording can never disagree about which
  // input a given width is getting.
  const tapMQ = window.matchMedia('(max-width: 479px)');

  // Mon-detail card state (individual caught mon)
  let detailReady = false;          // detail overlay listeners attached once
  let detailMon   = null;           // base mon of the record being viewed
  let detailRec   = null;           // the IDB record ({ _key, ... }) being viewed
  // Optional one-shot handler for this card's BACK button, set per open().
  // Post-catch, BACK belongs to the encounter flow rather than the timer.
  let detailOnClose = null;
  // The post-catch card cries every 30s while open, like the encounter and
  // post-catch screens (REMINDER_CRY_MS in game.js). detailCryDex is the dex number of the
  // form on screen, set by renderDetail so an evolved form cries as itself.
  const DETAIL_CRY_MS = 30000;
  let detailCryTimer = null;
  let detailCryDex   = null;
  function stopDetailCry() {
    if (detailCryTimer) { clearInterval(detailCryTimer); detailCryTimer = null; }
  }
  function startDetailCry() {
    stopDetailCry();
    detailCryTimer = setInterval(() => {
      const ov = document.getElementById('mon-detail-overlay');
      if (!ov || !ov.classList.contains('active')) return stopDetailCry();
      if (detailCryDex != null && typeof SFX !== 'undefined') SFX.cry(detailCryDex);
    }, DETAIL_CRY_MS);
  }

  // ── TESTING ONLY — demo fill for recording video ─────────────
  // A number turns it on: opening the Pomodex then reveals up to that many
  // uncaught entries, in random order, one every TEST_DEMO_FILL_MS. Drawn
  // only — never written to IndexedDB, never counted in stats — so a reload
  // puts the real Pomodex back. build.js refuses to build while non-null.
  const TEST_DEMO_FILL    = null;
  const TEST_DEMO_FILL_MS = 300;
  const demoSeen = new Set();       // entry names revealed by the demo so far
  let demoTimer  = null;

  function startDemoFill(grid, entries, ownedNames, count, total) {
    if (demoTimer) return;
    demoTimer = setInterval(() => {
      const left = entries
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => !ownedNames.has(e.name) && !demoSeen.has(e.name));
      if (!left.length || demoSeen.size >= TEST_DEMO_FILL ||
          !document.getElementById('screen-dex')?.classList.contains('active')) {
        clearInterval(demoTimer); demoTimer = null; return;
      }
      // Reveal only what is on screen, in random order; once that is all
      // filled, glide down a row. Jumping the scroll to each random pick
      // looked frantic on camera. Index lookup, not a held reference: renderDex
      // rebuilds the grid when sprites load, and entry order is fixed by dexNum.
      let scroller = grid;
      while (scroller && scroller !== document.body &&
             !(scroller.scrollHeight > scroller.clientHeight &&
               /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      const view = scroller && scroller !== document.body
        ? scroller.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      const onScreen = left.filter(({ i }) => {
        const r = grid.children[i]?.getBoundingClientRect();
        return r && r.top >= view.top - 2 && r.bottom <= view.bottom + 2;
      });
      if (!onScreen.length) {
        const row = grid.children[left[0].i];
        if (scroller && scroller !== document.body && row) {
          scroller.scrollBy({ top: row.getBoundingClientRect().height + 8, behavior: 'smooth' });
        }
        return;
      }
      const { e, i } = onScreen[Math.floor(Math.random() * onScreen.length)];
      demoSeen.add(e.name);
      const card = buildDexCard(e, true);
      grid.children[i].replaceWith(card);
      card.animate([{ transform: 'scale(0.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
                   { duration: 180, easing: 'steps(3, end)' });
      if (count) count.textContent = `${ownedNames.size + demoSeen.size} / ${total}`;
    }, TEST_DEMO_FILL_MS);
  }

  // ── IndexedDB setup ─────────────────────────────────────────
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = e => {
        const database = e.target.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { autoIncrement: true });
          store.createIndex('by_id', 'id', { unique: false });
        }
      };

      req.onsuccess = e => resolve(e.target.result);
      req.onerror   = e => reject(e.target.error);
    });
  }

  // ── Migrate localStorage → IndexedDB ─────────────────────────
  async function migrate() {
    const raw = localStorage.getItem('pm_caught');
    if (!raw) return;

    let records;
    try { records = JSON.parse(raw); } catch { return; }
    if (!Array.isArray(records) || records.length === 0) return;

    await new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const rec of records) store.add(rec);
      tx.oncomplete = () => {
        localStorage.removeItem('pm_caught');
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  }

  // ── Public: init ─────────────────────────────────────────────
  // Resolves once init() has finished opening the DB (or given up). app.js
  // calls init() without awaiting it, and a resumed encounter starts in the
  // same tick at load — so readers that run that early used to see db === null
  // and get an empty set, which put an owned mon behind a silhouette on the
  // catch screen. They await this instead.
  let markReady;
  const ready = new Promise(r => { markReady = r; });

  async function init() {
    if (typeof indexedDB === 'undefined') {
      console.warn('Collection: IndexedDB unavailable');
      markReady();
      return;
    }
    try {
      db = await openDB();
      await migrate();
    } catch (err) {
      console.warn('Collection: failed to open DB', err);
    }
    markReady();

    // Blender confirm modal — bind once
    document.getElementById('btn-blend-yes')?.addEventListener('click', async () => {
      if (!pendingBlend) return;
      const { key, monId, displayName, rarity } = pendingBlend;
      pendingBlend = null;
      document.getElementById('blender-confirm').classList.remove('active');

      try {
        await getCaughtNames();   // bank the Pomodex entry before the record goes
        await deleteRecord(key);
        addSmoothieItem(displayName, rarity);
        renderSmoothieCount();
        SFX.play('blend');
        showBlendResult();

        // Clear active companion if the blended record was active, or no species records remain
        const activeRecKey = parseInt(localStorage.getItem('pm_active_rec_key') || '0', 10);
        const remaining    = await getAllCaughtWithKeys();
        const activeId     = parseInt(localStorage.getItem('pm_active') || '0', 10);
        if (activeRecKey === key || (activeId === monId && !remaining.some(r => r.id === monId))) {
          localStorage.removeItem('pm_active');
          localStorage.removeItem('pm_active_rec_key');
          localStorage.removeItem('pm_active_pal_level');
          localStorage.removeItem('pm_active_pal_exp');
          localStorage.removeItem('pm_active_shiny');
          localStorage.removeItem('pm_active_dark');
          localStorage.removeItem('pm_active_evo_declined');
          if (typeof updateCompanionDisplay === 'function') updateCompanionDisplay();
        }

        renderMyMons();
      } catch (err) {
        console.warn('Blend failed', err);
      }
    });

    document.getElementById('btn-blend-no')?.addEventListener('click', () => {
      pendingBlend = null;
      document.getElementById('blender-confirm').classList.remove('active');
    });
  }

  // Catches feed the stats strip, which tracks a lifetime total and a
  // per-day bucket side by side. app.js owns that pairing (addStat); this
  // falls back to the lifetime total alone if it somehow isn't loaded, the
  // same defensive shape the renderStats calls below use.
  // The events sit above the early return: they used to come after it, so
  // mon-caught only fired on the fallback path and never reached GoatCounter.
  function bumpCatchCount() {
    if (typeof Signup !== 'undefined') {
      Signup.event('mon-caught');
      Signup.funnelStep('catch', 'first-catch');
    }
    if (typeof addStat === 'function') { addStat('catches', 1); return; }
    const prev = parseInt(localStorage.getItem('pm_total_catches') || '0', 10);
    localStorage.setItem('pm_total_catches', prev + 1);
  }

  // ── Public: addCaught ────────────────────────────────────────
  async function addCaught(record) {
    // Stamp per-individual traits once, at catch time (stable forever after).
    if (record.gender == null   && typeof randomGender === 'function') record.gender = randomGender();
    if (record.nature == null   && typeof randomNature === 'function') record.nature = randomNature();
    if (record.heldItem === undefined) record.heldItem = null;   // no items yet
    if (record.nickname === undefined) record.nickname = null;

    // If the player has no active companion yet, this catch becomes it. Not if
    // they took their companion off on purpose (pm_active_none): that choice
    // has to outlast the next catch, or UNEQUIP would undo itself.
    const isFirstCatch = !localStorage.getItem('pm_active')
                      && !localStorage.getItem('pm_active_none');

    // A dark or shiny is a rare pull — flag the backup prompt to offer itself
    // at the next calm moment, regardless of how many catches/sessions in.
    if ((record.shiny || record.dark) &&
        typeof Signup !== 'undefined' && Signup.noteRareCatch) {
      Signup.noteRareCatch();
    }

    if (!db) {
      const list = JSON.parse(localStorage.getItem('pm_caught') || '[]');
      list.push(record);
      localStorage.setItem('pm_caught', JSON.stringify(list));
      bumpCatchCount();
      if (isFirstCatch) {
        const mon = MONS.find(m => m.id === record.id);
        if (mon) await setActiveCompanion(mon, { _key: list.length - 1, ...record });
      }
      if (typeof renderStats === 'function') renderStats();
      return list.length - 1;
    }

    const newKey = await new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req   = store.add(record);
      tx.oncomplete = () => resolve(req.result);
      tx.onerror    = () => reject(tx.error);
    });

    bumpCatchCount();
    getCaughtNames().catch(() => {});   // bank the Pomodex entry right away

    // First catch → auto-equip it as the companion on the main screen.
    if (isFirstCatch) {
      const mon = MONS.find(m => m.id === record.id);
      if (mon) await setActiveCompanion(mon, { _key: newKey, ...record });
    }

    if (typeof renderStats === 'function') renderStats();

    // Refresh grid immediately if a collection screen is visible
    if (document.getElementById('screen-mymons')?.classList.contains('active')) renderMyMons();
    if (document.getElementById('screen-dex')?.classList.contains('active'))    renderDex();

    // Returned so callers (e.g. the catch screen's INFO button) can open the
    // detail card for this exact record.
    return newKey;
  }

  // ── Internal: getAllCaught ───────────────────────────────────
  function getAllCaught() {
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req   = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }

  // ── Internal: countCaught — how many records, without reading them ──
  // renderDex needs the My Mons tally for the tab label but has no reason to
  // pull every record across to get it, so it asks the store to count.
  function countCaught() {
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req   = store.count();
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }

  // ── Internal: setMyMonsTabCount — the tally inside the MY MONS tab ──
  // The number used to sit in the header's end slot beside the sort control,
  // where it read as a caption for the row rather than a count of the thing
  // the tab opens. It now rides inside the tab label itself — "MY MONS (14)"
  // — which means there are two of them: the tab appears on both collection
  // screens and both have to agree, so every caller goes through here.
  function setMyMonsTabCount(n) {
    const txt = `(${n})`;
    for (const id of ['mymons-tab-count', 'mymons-tab-count-dex']) {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    }
  }

  // ── Internal: getAllCaughtWithKeys — records include their IDB primary key
  function getAllCaughtWithKeys() {
    return new Promise((resolve, reject) => {
      const results = [];
      const tx      = db.transaction(STORE_NAME, 'readonly');
      const store   = tx.objectStore(STORE_NAME);
      store.openCursor().onsuccess = e => {
        const cursor = e.target.result;
        if (cursor) {
          results.push({ _key: cursor.primaryKey, ...cursor.value });
          cursor.continue();
        } else {
          resolve(results);
        }
      };
      tx.onerror = () => reject(tx.error);
    });
  }

  // ── Internal: deleteRecord — removes one IDB record by its primary key
  function deleteRecord(key) {
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(key);
      tx.oncomplete = resolve;
      tx.onerror    = () => reject(tx.error);
    });
  }

  // ── Internal: updateRecord — patches one IDB record by its primary key
  function updateRecord(key, updates) {
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req   = store.get(key);
      req.onsuccess = () => {
        if (!req.result) { resolve(); return; }
        const updated = Object.assign({}, req.result, updates);
        store.put(updated, key);
        tx.oncomplete = resolve;
      };
      tx.onerror = () => reject(tx.error);
    });
  }

  // ── Public: updateActivePalLevel — syncs level (and current exp) to IDB
  function updateActivePalLevel(newLevel) {
    const keyStr = localStorage.getItem('pm_active_rec_key');
    if (!keyStr || !db) return Promise.resolve();
    const key = parseInt(keyStr, 10);
    if (!key) return Promise.resolve();
    localStorage.setItem('pm_active_pal_level', newLevel);
    const exp = parseInt(localStorage.getItem('pm_active_pal_exp') || '0', 10);
    return updateRecord(key, { palLevel: newLevel, palExp: exp });
  }

  // ── Evolutions the player stopped ────────────────────────────
  // A record stores a species id and a level; getMonStage derives the form from
  // the level. So "this pal is not evolving" cannot be stored by holding its
  // level back — it has earned the level — and is stored as the set of
  // evolution thresholds it was stopped at instead. Every read of a record's
  // form has to pass these through, or the next screen to draw that pal
  // evolves it anyway.
  function declinedOf(rec) {
    return Array.isArray(rec && rec.evoDeclined) ? rec.evoDeclined : [];
  }

  // ── Public: declineEvolution — records a STOP from the evolution screen
  // recKey may be null, meaning "the active companion", which is the path the
  // timer takes: app.js knows the companion's level but not its record key.
  // Returns a promise so the evolution screen can hold its dismiss until the
  // write lands — otherwise the re-render it triggers can still read the old
  // record and show the form the player just refused.
  function declineEvolution(recKey, atLevel) {
    if (!atLevel) return Promise.resolve();

    const activeKey = parseInt(localStorage.getItem('pm_active_rec_key') || '0', 10) || null;
    const key = recKey != null ? recKey : activeKey;

    // The companion box and the timer screen read this mirror, not IDB, and
    // they repaint synchronously — so write it first and the refusal is
    // already in effect by the time anything looks.
    if (key != null && key === activeKey) {
      const cur = activeDeclinedLevels();
      if (!cur.includes(atLevel)) {
        cur.push(atLevel);
        localStorage.setItem('pm_active_evo_declined', JSON.stringify(cur));
      }
    }

    if (!db || key == null) return Promise.resolve();
    // Read-modify-write inside ONE transaction. Doing it as a read followed by
    // updateRecord would reopen the store between the two halves, and the list
    // being appended to is the thing being read — so a second decline landing
    // in that gap would overwrite the first rather than join it.
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req   = store.get(key);
      req.onsuccess = () => {
        const rec = req.result;
        if (!rec) { resolve(); return; }
        const list = declinedOf(rec);
        if (list.includes(atLevel)) { resolve(); return; }
        store.put(Object.assign({}, rec, { evoDeclined: list.concat(atLevel) }), key);
        tx.oncomplete = resolve;
      };
      tx.onerror = () => reject(tx.error);
    }).catch(() => {});
  }

  // The active companion's declines, mirrored out of its record into
  // localStorage by setActiveCompanion. Shared with app.js through the module's
  // public surface so there is one parser for the stored JSON.
  function activeDeclinedLevels() {
    try {
      const v = JSON.parse(localStorage.getItem('pm_active_evo_declined') || '[]');
      return Array.isArray(v) ? v.filter((n) => Number.isInteger(n)) : [];
    } catch (e) { return []; }
  }

  // ── Public: acceptEvolution — the reverse of declineEvolution
  // A previously declined evolution is re-offered every EVOLUTION_REPROMPT_LEVELS
  // levels (see pendingDeclinedEvolution in monsters.js). Taking the re-offer —
  // dismissing the evolution screen without hitting STOP — has to remove the
  // threshold from evoDeclined, or the form stays stuck at its old stage even
  // though the player just watched it evolve. Mirrors declineEvolution's shape
  // exactly, just subtracting from the list instead of adding to it.
  function acceptEvolution(recKey, atLevel) {
    if (!atLevel) return Promise.resolve();

    const activeKey = parseInt(localStorage.getItem('pm_active_rec_key') || '0', 10) || null;
    const key = recKey != null ? recKey : activeKey;

    if (key != null && key === activeKey) {
      const cur = activeDeclinedLevels().filter(lv => lv !== atLevel);
      localStorage.setItem('pm_active_evo_declined', JSON.stringify(cur));
    }

    if (!db || key == null) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req   = store.get(key);
      req.onsuccess = () => {
        const rec = req.result;
        if (!rec) { resolve(); return; }
        const list = declinedOf(rec).filter(lv => lv !== atLevel);
        store.put(Object.assign({}, rec, { evoDeclined: list }), key);
        tx.oncomplete = resolve;
      };
      tx.onerror = () => reject(tx.error);
    }).catch(() => {});
  }

  // ── Internal: addSmoothieItem — persists a smoothie to pm_items
  function addSmoothieItem(monName, rarity) {
    const items = JSON.parse(localStorage.getItem('pm_items') || '[]');
    items.push({ type: 'smoothie', name: monName + ' SMOOTHIE', rarity, blendedAt: Date.now() });
    localStorage.setItem('pm_items', JSON.stringify(items));
  }

  // ── Internal: showBlendConfirm — populates and reveals the confirm modal
  function showBlendConfirm(data) {
    pendingBlend = data;
    const overlay = document.getElementById('blender-confirm');
    const nameEl  = document.getElementById('blend-name');
    if (!overlay || !nameEl) return;
    nameEl.textContent = data.displayName;
    overlay.classList.add('active');
  }

  // ── Internal: showBlendResult — brief gold flash message after blending
  function showBlendResult() {
    const msg = document.createElement('div');
    msg.className = 'blend-result-flash';
    const icon = document.createElement('img');
    icon.src = 'assets/sprites/Smoothie/Smoothie.png';
    icon.className = 'blend-result-icon';
    msg.appendChild(icon);
    msg.appendChild(document.createTextNode(' SMOOTHIE OBTAINED!'));
    document.body.appendChild(msg);
    setTimeout(() => msg.remove(), 2700);
  }

  // ── Internal: smoothieCount — how many smoothies are in the bag
  function smoothieCount() {
    try {
      return JSON.parse(localStorage.getItem('pm_items') || '[]')
        .filter(i => i.type === 'smoothie').length;
    } catch { return 0; }
  }

  // ── Internal: setTapArmed — arm/disarm the two-tap blend flow ─
  // Ignores requests to arm on a pointer device: there the toolbar is a drop
  // target, and arming would quietly change what a card click does.
  function setTapArmed(mode) {
    if (mode && !tapMQ.matches) return;
    tapArmed = mode || null;
    applyTapUI();
  }

  // ── Internal: applyTapUI — reflect tapArmed into the DOM ─────
  // Called after every arm/disarm AND from setupBlender, since renderMyMons
  // runs more than once per visit and the armed state has to survive that.
  function applyTapUI() {
    const drop = document.getElementById('blender-drop');
    const box  = document.getElementById('smoothie-box');
    const grid = document.getElementById('mymons-grid');
    if (!drop || !box) return;

    if (!tapHints) {
      tapHints = {
        blend:    drop.querySelector('.blender-hint').textContent,
        smoothie: box.querySelector('.smoothie-hint').textContent,
      };
    }

    drop.classList.toggle('armed', tapArmed === 'blend');
    box.classList.toggle('armed',  tapArmed === 'smoothie');
    // Cards read as pickable only while something is armed.
    if (grid) grid.classList.toggle('picking', !!tapArmed);

    // The instructions have to match the input the player actually has. On a
    // pointer device they go back to the drag wording verbatim.
    // Kept short on purpose: the text column beside the icon is ~110px wide
    // on a 390px phone, and a long string wraps to five lines and doubles the
    // height of a bar that sits in a sticky header.
    const ARMED = T('PICK A MON · TAP TO CANCEL');
    drop.querySelector('.blender-hint').textContent =
      !tapMQ.matches ? tapHints.blend
      : tapArmed === 'blend' ? ARMED : T('TAP, THEN PICK A MON');
    box.querySelector('.smoothie-hint').textContent =
      !tapMQ.matches ? tapHints.smoothie
      : tapArmed === 'smoothie' ? ARMED : T('TAP, THEN PICK A MON');
  }

  // ── Public: cancelBlendTap — drop any armed state ────────────
  // app.js calls this when the player leaves My Mons, so the flow can't be
  // left half-finished and fire on a card tapped minutes later.
  function cancelBlendTap() { setTapArmed(null); }

  // ── Internal: renderSmoothieCount — updates the smoothie tally box
  function renderSmoothieCount() {
    const countEl = document.getElementById('smoothie-count');
    const box     = document.getElementById('smoothie-box');
    if (!countEl) return;
    const count = smoothieCount();
    countEl.textContent = count;
    if (box) box.setAttribute('draggable', count > 0 ? 'true' : 'false');
    // Spending the last one leaves nothing to give, so it can't stay armed.
    if (count === 0 && tapArmed === 'smoothie') setTapArmed(null);
  }

  // ── Internal: applySmootie — consumes 1 smoothie, grants +1 pal level to a specific record
  async function applySmootie(mon, rec) {
    const items = JSON.parse(localStorage.getItem('pm_items') || '[]');
    const idx   = items.findIndex(i => i.type === 'smoothie');
    if (idx === -1) return;

    const PAL_MAX  = 100;
    const oldLevel = rec.palLevel || 1;
    if (oldLevel >= PAL_MAX) return;

    const newLevel = oldLevel + 1;

    // Update the IDB record directly
    if (db && rec._key !== undefined) {
      await updateRecord(rec._key, { palLevel: newLevel }).catch(() => {});
    }

    // Sync cache if this record is the active companion
    const activeKeyStr = localStorage.getItem('pm_active_rec_key');
    if (activeKeyStr && parseInt(activeKeyStr, 10) === rec._key) {
      localStorage.setItem('pm_active_pal_level', newLevel);
    }

    items.splice(idx, 1);
    localStorage.setItem('pm_items', JSON.stringify(items));

    renderSmoothieCount();
    SFX.play('levelUp');

    if (typeof updateCompanionDisplay === 'function') updateCompanionDisplay();

    // Same reasoning as savePalExp in app.js: getMonStage returns the species
    // stage, which carries no shiny/dark flag. Take those from the record
    // being levelled so the evolution animation draws this mon, not a plain
    // one of its kind.
    const variant = { shiny: !!rec.shiny, dark: !!rec.dark };
    const declined = declinedOf(rec);
    const stageAt = (lv) => ({
      ...(typeof getMonStage === 'function' ? getMonStage(mon, lv, declined) : mon),
      ...variant,
    });
    const fromMon = stageAt(oldLevel);
    const toMon   = stageAt(newLevel);
    const evolved = fromMon.name !== toMon.name;

    // Same re-offer as savePalExp in app.js, and for the same reason: a
    // declined evolution is skipped forever otherwise. +1 level per smoothie
    // makes the boundary check simpler here — there is only ever one level to
    // have crossed.
    let pendingAtLevel = null;
    if (!evolved && typeof pendingDeclinedEvolution === 'function') {
      const pending = pendingDeclinedEvolution(mon, newLevel, declined);
      if (pending &&
          Math.floor((newLevel - pending.atLevel) / EVOLUTION_REPROMPT_LEVELS) >
          Math.floor((oldLevel - pending.atLevel) / EVOLUTION_REPROMPT_LEVELS)) {
        pendingAtLevel = pending.atLevel;
      }
    }

    if (evolved && typeof EvolutionScreen !== 'undefined') {
      // This path knows exactly which record is levelling, so it hands the key
      // over rather than letting declineEvolution fall back to the active
      // companion — a smoothie can be fed to any pal, not just that one.
      EvolutionScreen.start(
        { evolved, fromMon, toMon, newLevel }, () => renderMyMons(),
        (atLevel) => declineEvolution(rec._key, atLevel));
    } else if (pendingAtLevel && typeof EvolutionScreen !== 'undefined') {
      const accepted = {
        ...getMonStage(mon, newLevel, declined.filter(lv => lv !== pendingAtLevel)),
        ...variant,
      };
      EvolutionScreen.start(
        { fromMon: toMon, toMon: accepted },
        (wasStopped) => {
          if (wasStopped) { renderMyMons(); return; }
          Promise.resolve(acceptEvolution(rec._key, pendingAtLevel)).then(() => renderMyMons());
        },
        (atLevel) => declineEvolution(rec._key, atLevel));
    } else {
      renderMyMons();
    }
  }

  // ── Internal: setupBlender — shows/hides zone, wires drop events once
  function setupBlender() {
    const zone = document.getElementById('blender-zone');
    const drop = document.getElementById('blender-drop');
    if (!zone || !drop) return;

    zone.classList.add('active');

    // Re-assert the armed state and the wording: renderMyMons() calls through
    // here on every pass, including the re-render once sprites finish loading.
    applyTapUI();

    // Pin the top of the zone to just below the app header; bottom is fixed in CSS
    const appHeader = document.querySelector('.app-header');
    if (appHeader) {
      zone.style.top = (appHeader.getBoundingClientRect().bottom + 8) + 'px';
    }

    renderSmoothieCount();

    if (blenderReady) return;
    blenderReady = true;

    // Blender drop zone — accepts dragged mon cards
    drop.addEventListener('dragover', e => {
      e.preventDefault();
      drop.classList.add('drag-over');
    });

    drop.addEventListener('dragleave', () => drop.classList.remove('drag-over'));

    drop.addEventListener('drop', e => {
      e.preventDefault();
      drop.classList.remove('drag-over');
      try {
        const data = JSON.parse(e.dataTransfer.getData('text/plain'));
        if (data && data.key !== undefined) showBlendConfirm(data);
      } catch { /* ignore malformed data */ }
    });

    // Smoothie box — drag source for feeding mons
    const smoothieBox = document.getElementById('smoothie-box');
    if (smoothieBox) {
      smoothieBox.addEventListener('dragstart', e => {
        isDraggingSmoothie = true;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'smoothie' }));
        // Custom drag image: just the icon, no count, so players don't think
        // they're giving away all their smoothies at once.
        const ghost = document.createElement('img');
        ghost.src = 'assets/sprites/Smoothie/Smoothie.png';
        ghost.style.cssText = 'position:fixed;top:-200px;width:40px;height:40px;image-rendering:pixelated;';
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 20, 20);
        setTimeout(() => ghost.remove(), 0);
      });
      smoothieBox.addEventListener('dragend', () => {
        isDraggingSmoothie = false;
      });
    }

    // ── Tap-to-blend, the touch path ──
    // A second tap on the armed card cancels, so the flow is always escapable
    // without a dedicated cancel button competing for room on a phone.
    drop.addEventListener('click', () => {
      if (!tapMQ.matches) return;
      setTapArmed(tapArmed === 'blend' ? null : 'blend');
      SFX.play('select');
    });

    if (smoothieBox) {
      smoothieBox.addEventListener('click', () => {
        if (!tapMQ.matches) return;
        // Nothing to spend: arming would promise something the next tap
        // couldn't deliver.
        if (smoothieCount() === 0 && tapArmed !== 'smoothie') return;
        setTapArmed(tapArmed === 'smoothie' ? null : 'smoothie');
        SFX.play('select');
      });
    }

    // Rotating a phone into landscape crosses the breakpoint and puts the
    // toolbar back on the drag path, where an armed state means nothing.
    tapMQ.addEventListener('change', () => setTapArmed(null));
  }

  // Find the record a My Mons card stands for. Those cards are per-SPECIES —
  // one tile however many of that mon you own — so they have no single record
  // to hand over. Pick the one the tile is actually drawing: its rare variant
  // if you own one (the tile draws the shiny sprite whenever hasShiny is set),
  // then the highest pal level within that group.
  async function bestRecordFor(monId) {
    let all;
    if (db) {
      all = await getAllCaughtWithKeys();
    } else {
      all = JSON.parse(localStorage.getItem('pm_caught') || '[]')
        .map((r, i) => ({ _key: i, ...r }));
    }
    const mine = all.filter(r => r.id === monId);
    if (!mine.length) return null;
    const rare = r => (r.shiny || r.dark ? 1 : 0);
    mine.sort((a, b) => (rare(b) - rare(a)) || ((b.palLevel || 1) - (a.palLevel || 1)));
    return mine[0];
  }

  // ── Internal: setActiveCompanion ────────────────────────────
  async function setActiveCompanion(mon, rec = null) {
    SFX.play('select');

    // A My Mons card click arrives with no record. Resolving one here is not
    // optional: the block below only writes pm_active_shiny / pm_active_dark /
    // the pal level when it HAS a record, so without this the new companion
    // silently inherited the previous one's flags. That is what left a shiny
    // pal drawn — and evolving — as a plain one.
    if (!rec) rec = await bestRecordFor(mon.id).catch(() => null);

    // Persist the current active companion's level+exp back to its IDB record before switching
    const oldKeyStr = localStorage.getItem('pm_active_rec_key');
    if (oldKeyStr && db) {
      const oldKey   = parseInt(oldKeyStr, 10);
      const oldLevel = parseInt(localStorage.getItem('pm_active_pal_level') || '1', 10);
      const oldExp   = parseInt(localStorage.getItem('pm_active_pal_exp')   || '0', 10);
      if (oldKey) updateRecord(oldKey, { palLevel: oldLevel, palExp: oldExp }).catch(() => {});
    }

    localStorage.setItem('pm_active', mon.id);
    localStorage.removeItem('pm_active_none');

    if (rec) {
      localStorage.setItem('pm_active_rec_key',   rec._key);
      localStorage.setItem('pm_active_pal_level', rec.palLevel || 1);
      localStorage.setItem('pm_active_pal_exp',   rec.palExp   || 0);
      localStorage.setItem('pm_active_shiny',     rec.shiny ? '1' : '0');
      localStorage.setItem('pm_active_dark',      rec.dark  ? '1' : '0');
      // Same reasoning as the variant flags: the evolutions this particular pal
      // was stopped at live on its record, and the timer screen reads the
      // mirror rather than IDB. Without this the new companion inherits the
      // previous one's refusals and renders as the wrong form.
      localStorage.setItem('pm_active_evo_declined',
        JSON.stringify(declinedOf(rec)));
    } else {
      // Lookup failed (no record, or the store threw). Clear the variant
      // rather than let the outgoing companion's flags stick to this one.
      localStorage.setItem('pm_active_shiny', '0');
      localStorage.setItem('pm_active_dark',  '0');
      localStorage.removeItem('pm_active_evo_declined');
    }

    // updateCompanionDisplay is defined in app.js (loads after collection.js)
    if (typeof updateCompanionDisplay === 'function') {
      updateCompanionDisplay();
    } else {
      document.getElementById('companion-name').textContent = mon.name;
      CompanionCanvas.setMon(mon);
    }
    if (document.getElementById('screen-dex')?.classList.contains('active'))    renderDex();
    if (document.getElementById('screen-mymons')?.classList.contains('active')) renderMyMons();
  }

  // ── Internal: unequipCompanion ──────────────────────────────
  // Leaves the player with no companion at all, rather than swapping to
  // another. Everything setActiveCompanion writes is cleared, the pal's level
  // and exp are saved back to its record first (it keeps them for next time),
  // and pm_active_none records that this was a choice, so the next catch does
  // not quietly equip itself.
  async function unequipCompanion() {
    SFX.play('select');

    const oldKeyStr = localStorage.getItem('pm_active_rec_key');
    if (oldKeyStr && db) {
      const oldKey   = parseInt(oldKeyStr, 10);
      const oldLevel = parseInt(localStorage.getItem('pm_active_pal_level') || '1', 10);
      const oldExp   = parseInt(localStorage.getItem('pm_active_pal_exp')   || '0', 10);
      if (oldKey) await updateRecord(oldKey, { palLevel: oldLevel, palExp: oldExp }).catch(() => {});
    }

    for (const k of ['pm_active', 'pm_active_rec_key', 'pm_active_pal_level',
                     'pm_active_pal_exp', 'pm_active_shiny', 'pm_active_dark',
                     'pm_active_evo_declined']) {
      localStorage.removeItem(k);
    }
    localStorage.setItem('pm_active_none', '1');

    if (typeof updateCompanionDisplay === 'function') updateCompanionDisplay();
    if (document.getElementById('screen-dex')?.classList.contains('active'))    renderDex();
    if (document.getElementById('screen-mymons')?.classList.contains('active')) renderMyMons();
  }

  // ── Internal: the small stepped pixel shadow each card mon stands on ──
  // 24x4 art px as SVG rects (canvas drawing lives in game.js). Replaces the
  // box each card used to have. Built once, cloned per card.
  let shadowTpl = null;
  function shadowEl() {
    if (!shadowTpl) {
      const SVG = 'http://www.w3.org/2000/svg';
      shadowTpl = document.createElementNS(SVG, 'svg');
      shadowTpl.setAttribute('class', 'mon-card-shadow');
      shadowTpl.setAttribute('viewBox', '0 0 24 4');
      shadowTpl.setAttribute('shape-rendering', 'crispEdges');
      shadowTpl.setAttribute('aria-hidden', 'true');
      for (const [x, y, w] of [[6, 0, 12], [2, 1, 20], [2, 2, 20], [6, 3, 12]]) {
        const r = document.createElementNS(SVG, 'rect');
        r.setAttribute('x', x); r.setAttribute('y', y);
        r.setAttribute('width', w); r.setAttribute('height', 1);
        shadowTpl.appendChild(r);
      }
    }
    return shadowTpl.cloneNode(true);
  }

  // ── Internal: buildCard ──────────────────────────────────────
  // catchData: null (unseen) | { count, hasShiny }
  function buildCard(mon, catchData, activeId) {
    const card = document.createElement('div');
    card.className = 'mon-card';
    if (!catchData)          card.classList.add('unseen');
    if (catchData?.hasShiny) card.classList.add('shiny');
    if (catchData && mon.id === activeId) card.classList.add('active-companion');

    // Active indicator star
    if (catchData && mon.id === activeId) {
      const star = document.createElement('span');
      star.className   = 'mon-card-active-indicator';
      star.textContent = '\u2605';
      card.appendChild(star);
    }

    // Resolve current evolution stage for caught mons
    let displayMon = mon;
    let palLevel   = 1;
    if (catchData) {
      palLevel   = catchData.maxPalLevel || 1;
      displayMon = typeof getMonStage === 'function' ? getMonStage(mon, palLevel) : mon;
    }

    // Canvas thumbnail
    const canvas  = document.createElement('canvas');
    canvas.width  = CARD_CANVAS_PX;
    canvas.height = CARD_CANVAS_PX;
    MonSprite.draw(canvas, displayMon, { fit: 0.85, curve: MonSprite.CARD_SIZE_CURVE, shiny: catchData?.hasShiny || false, floor: CARD_FLOOR_PX });
    card.appendChild(canvas);
    card.appendChild(shadowEl());

    // Dex number
    const dexEl = document.createElement('p');
    dexEl.className   = 'mon-card-dexnum';
    dexEl.textContent = catchData && displayMon.dexNum
      ? `#${String(displayMon.dexNum).padStart(3, '0')}`
      : '#???';
    card.appendChild(dexEl);

    // Name
    const nameEl = document.createElement('p');
    nameEl.className   = 'mon-card-name';
    nameEl.textContent = catchData ? displayMon.name : '???';
    card.appendChild(nameEl);

    // Pal level (caught mons only) — rarity tiers removed
    if (catchData) {
      const lvlEl = document.createElement('p');
      lvlEl.className   = 'mon-card-pallvl';
      lvlEl.textContent = T('LV {n}', { n: palLevel });
      card.appendChild(lvlEl);

    }

    // Count badge (only when caught more than once)
    if (catchData?.count > 1) {
      const badge = document.createElement('span');
      badge.className   = 'mon-card-count';
      badge.textContent = `\u00d7${catchData.count}`;
      card.appendChild(badge);
    }

    // Click to set as active companion
    if (catchData) {
      card.addEventListener('click', () => setActiveCompanion(mon));
    }

    return card;
  }

  // ── Internal: buildDexCard — dex tile (owned = full sprite, unowned = silhouette) ──
  function buildDexCard(mon, owned) {
    const card = document.createElement('div');
    card.className = 'mon-card';
    if (!owned) card.classList.add('unseen');

    const canvas  = document.createElement('canvas');
    canvas.width  = CARD_CANVAS_PX;
    canvas.height = CARD_CANVAS_PX;
    MonSprite.draw(canvas, mon, { fit: 0.85, curve: MonSprite.CARD_SIZE_CURVE, shiny: false, floor: CARD_FLOOR_PX });
    if (!owned) canvas.style.filter = 'brightness(0) opacity(.18)';
    card.appendChild(canvas);
    card.appendChild(shadowEl());

    const dexEl = document.createElement('p');
    dexEl.className   = 'mon-card-dexnum';
    dexEl.textContent = mon.dexNum ? `#${String(mon.dexNum).padStart(3, '0')}` : '#???';
    card.appendChild(dexEl);

    const nameEl = document.createElement('p');
    nameEl.className   = 'mon-card-name';
    nameEl.textContent = owned ? mon.name : '???';
    card.appendChild(nameEl);

    // No type badge on the grid tile (owner's call, 2026-12-09): the species
    // page, one tap away, names the taste.

    // Caught entries open the species page (picture, type, rarity, evolution
    // path) — the same screen shown right after a catch. Not the individual
    // detail card: a dex entry is a species, so it has no nickname/gender/
    // caught date, and there may be several caught records behind one entry.
    // Uncaught tiles stay inert; .mon-card.unseen already shows no pointer.
    if (owned && typeof MonInfoScreen !== 'undefined') {
      card.addEventListener('click', () => MonInfoScreen.start(mon, () => {}));
    }

    return card;
  }

  // ── Public: renderDex — one tile per dex entry (base + evolutions), sorted by dexNum ─────
  async function renderDex() {
    // Build flat list of every dex entry
    const allDexEntries = [];
    if (typeof MONS !== 'undefined') {
      for (const mon of MONS) {
        allDexEntries.push(mon);
        if (mon.evolutions) {
          for (const evo of mon.evolutions) {
            allDexEntries.push({ ...mon, ...evo, id: mon.id, rarity: mon.rarity });
          }
        }
      }
    }
    allDexEntries.sort((a, b) => (a.dexNum || 999) - (b.dexNum || 999));

    const TOTAL_DEX = allDexEntries.length;
    const grid  = document.getElementById('dex-grid');
    const count = document.getElementById('dex-count');

    if (!db) {
      setMyMonsTabCount(0);
      if (count) count.textContent = `0 / ${TOTAL_DEX}`;
      if (grid)  grid.innerHTML    = '<p class="empty-state">' + T('Collection unavailable (storage not supported).') + '</p>';
      return;
    }

    let ownedNames;
    try {
      ownedNames = await getCaughtNames();
    } catch (err) {
      if (grid) grid.innerHTML = '<p class="empty-state">' + T('Could not load collection.') + '</p>';
      return;
    }

    if (count) count.textContent = `${ownedNames.size + demoSeen.size} / ${TOTAL_DEX}`;

    // This screen carries a MY MONS tab too, and a player can reach it without
    // ever opening My Mons this session, so its tally is filled in from here
    // rather than left reading whatever renderMyMons last wrote.
    try { setMyMonsTabCount(await countCaught()); } catch (_) { /* leave as-is */ }

    grid.innerHTML = '';
    const fragment = document.createDocumentFragment();
    for (const entry of allDexEntries) {
      fragment.appendChild(buildDexCard(entry,
        ownedNames.has(entry.name) || demoSeen.has(entry.name)));
    }
    grid.appendChild(fragment);
    if (TEST_DEMO_FILL) startDemoFill(grid, allDexEntries, ownedNames, count, TOTAL_DEX);

    if (typeof MonSprite !== 'undefined') {
      MonSprite.preloadAll(allDexEntries, renderDex);
    }
  }

  // ── Internal: buildIndividualCard — one record per catch ─────
  function buildIndividualCard(mon, rec, activeRecKey) {
    const palLevel  = rec.palLevel || 1;
    const stageMon  = typeof getMonStage === 'function'
      ? getMonStage(mon, palLevel, declinedOf(rec)) : mon;
    const isActive  = rec._key === activeRecKey;

    const card = document.createElement('div');
    card.className = 'mon-card';
    if (rec.shiny) card.classList.add('shiny');
    if (rec.dark)  card.classList.add('dark');
    if (isActive)  card.classList.add('active-companion');

    if (isActive) {
      const star = document.createElement('span');
      star.className   = 'mon-card-active-indicator';
      star.textContent = '\u2605';
      card.appendChild(star);
    }

    const canvas  = document.createElement('canvas');
    canvas.width  = CARD_CANVAS_PX;
    canvas.height = CARD_CANVAS_PX;
    MonSprite.draw(canvas, stageMon, { fit: 0.85, curve: MonSprite.CARD_SIZE_CURVE, shiny: rec.shiny || false, dark: rec.dark || false, floor: CARD_FLOOR_PX });
    card.appendChild(canvas);
    card.appendChild(shadowEl());

    const nameEl = document.createElement('p');
    nameEl.className   = 'mon-card-name';
    nameEl.textContent = rec.nickname || stageMon.name;
    card.appendChild(nameEl);

    const lvlEl = document.createElement('p');
    lvlEl.className   = 'mon-card-pallvl';
    lvlEl.textContent = T('LV {n}', { n: palLevel });
    card.appendChild(lvlEl);

    // Only rare species and shiny/dark variants get a rarity label. It goes
    // UNDER the level (owner's call, 2026-12-09) so every card's name and
    // level stay on the same lines across a row.
    const rarityEl = document.createElement('p');
    rarityEl.className = 'mon-card-rarity';
    if (fillRarityLabels(rarityEl, stageMon, { shiny: rec.shiny, dark: rec.dark })) {
      card.appendChild(rarityEl);
    }

    // No type badge on the grid card (owner's call, 2026-12-09); the detail
    // card, one tap away, names the taste.

    // Drag source — for blending
    card.setAttribute('draggable', 'true');
    card.addEventListener('dragstart', e => {
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', JSON.stringify({
        key: rec._key,
        monId: mon.id,
        displayName: stageMon.name,
        rarity: mon.rarity,
      }));
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));

    // Drop target — for smoothie feeding
    card.addEventListener('dragover', e => {
      if (!isDraggingSmoothie) return;
      e.preventDefault();
      card.classList.add('smoothie-hover');
    });
    card.addEventListener('dragleave', () => card.classList.remove('smoothie-hover'));
    card.addEventListener('drop', e => {
      card.classList.remove('smoothie-hover');
      try {
        const data = JSON.parse(e.dataTransfer.getData('text/plain'));
        if (data?.type === 'smoothie') {
          e.preventDefault();
          applySmootie(mon, rec);
        }
      } catch { /* ignore */ }
    });

    card.addEventListener('click', () => {
      // An armed toolbar claims this tap; the detail card is what a plain tap
      // still does. Disarm FIRST either way, so a mis-tap can't leave the
      // flow live behind the confirm dialog.
      if (tapArmed === 'blend') {
        setTapArmed(null);
        // Same payload the dragstart handler above puts on the dataTransfer,
        // so both routes hand showBlendConfirm an identical object.
        showBlendConfirm({
          key: rec._key,
          monId: mon.id,
          displayName: stageMon.name,
          rarity: mon.rarity,
        });
        return;
      }
      if (tapArmed === 'smoothie') {
        setTapArmed(null);
        applySmootie(mon, rec);
        return;
      }
      openMonDetail(mon, rec);
    });
    return card;
  }

  // ── Internal: openMonDetail — the individual mon's detail card ─
  // opts.onClose: called when BACK is pressed, and awaited BEFORE this card
  // is taken down, so whatever replaces it is already up. Cleared on every
  // open, so a card opened from My Mons never inherits the catch flow's.
  async function openMonDetail(mon, rec, opts) {
    const overlay = document.getElementById('mon-detail-overlay');
    if (!overlay) return;

    detailOnClose = opts && typeof opts.onClose === 'function' ? opts.onClose : null;

    // Backfill traits for records caught before these fields existed, then
    // persist so a mon's gender/nature never changes between views.
    const patch = {};
    if (rec.gender == null && typeof randomGender === 'function') { rec.gender = randomGender(); patch.gender = rec.gender; }
    if (rec.nature == null && typeof randomNature === 'function') { rec.nature = randomNature(); patch.nature = rec.nature; }
    if (rec.heldItem === undefined) rec.heldItem = null;
    if (rec.nickname === undefined) rec.nickname = null;
    if (Object.keys(patch).length && db && rec._key !== undefined) {
      updateRecord(rec._key, patch).catch(() => {});
    }

    detailMon = mon;
    detailRec = rec;

    // Wire the overlay's buttons exactly once; they read detailMon/detailRec.
    if (!detailReady) {
      detailReady = true;
      const renameRow = document.getElementById('mon-detail-rename-row');
      const input     = document.getElementById('mon-detail-nickname-input');

      const closeRename = () => { renameRow.hidden = true; };
      const saveRename  = async () => {
        const val = input.value.trim();
        detailRec.nickname = val || null;
        if (db && detailRec._key !== undefined) {
          await updateRecord(detailRec._key, { nickname: detailRec.nickname }).catch(() => {});
        }
        closeRename();
        renderDetail();
        renderMyMons();
      };

      document.getElementById('btn-mon-detail-back').addEventListener('click', async () => {
        MonDetailCanvas.stop();
        stopDetailCry();
        // Read and clear first: a second click while the next card is still
        // opening must not run it twice.
        const after = detailOnClose;
        detailOnClose = null;
        try {
          if (after) await after();
        } finally {
          // finally, so a failed handoff can't strand the player on a card
          // whose BACK button now does nothing.
          overlay.classList.remove('active');
        }
      });
      document.getElementById('btn-mon-detail-rename').addEventListener('click', () => {
        input.value = detailRec.nickname || '';
        renameRow.hidden = false;
        input.focus();
        input.select();
      });
      document.getElementById('btn-mon-detail-save').addEventListener('click', saveRename);
      document.getElementById('btn-mon-detail-cancel').addEventListener('click', closeRename);
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter')  { e.preventDefault(); saveRename(); }
        if (e.key === 'Escape') { e.preventDefault(); closeRename(); }
      });
      document.getElementById('btn-mon-detail-equip').addEventListener('click', async () => {
        // The same button toggles: equipping the pal that is already equipped
        // takes it off, leaving no companion.
        if (isEquipped(detailRec)) await unequipCompanion();
        else await setActiveCompanion(detailMon, detailRec);
        updateEquipButton();
      });
    }

    document.getElementById('mon-detail-rename-row').hidden = true;
    renderDetail();
    overlay.classList.add('active');
    // Only the card the catch flow opens (the one handed an onClose) cries.
    // My Mons and the LV badge open the same card silently.
    if (detailOnClose) startDetailCry(); else stopDetailCry();
  }

  // ── Public: openActiveMonDetail — open the equipped companion's own
  // detail card (e.g. from clicking its LV badge on the timer screen).
  // Looks the record up by pm_active_rec_key rather than trusting any
  // cached copy, since XP/level change constantly while it's active.
  async function openActiveMonDetail() {
    const keyStr = localStorage.getItem('pm_active_rec_key');
    const key    = keyStr ? parseInt(keyStr, 10) : null;
    if (!key || !db || typeof MONS === 'undefined') return;

    const all = await getAllCaughtWithKeys();
    const rec = all.find(r => r._key === key);
    if (!rec) return;

    const mon = MONS.find(m => m.id === rec.id);
    if (!mon) return;

    openMonDetail(mon, rec);
  }

  // ── Internal: renderDetail — fill the detail card from detailRec ─
  function renderDetail() {
    const rec      = detailRec;
    const mon      = detailMon;
    const palLevel = rec.palLevel || 1;
    const stageMon = typeof getMonStage === 'function'
      ? getMonStage(mon, palLevel, declinedOf(rec)) : mon;

    const dark  = !!rec.dark;
    const shiny = !!rec.shiny;

    // Header: dex # + variant label
    const dexEl = document.getElementById('mon-detail-dexnum');
    dexEl.textContent = stageMon.dexNum ? `#${String(stageMon.dexNum).padStart(3, '0')}` : '';
    const rarEl = document.getElementById('mon-detail-rarity');
    fillRarityLabels(rarEl, stageMon, { shiny, dark });

    // Name: nickname takes the headline, species shown beneath when nicknamed
    const nameEl    = document.getElementById('mon-detail-name');
    const speciesEl = document.getElementById('mon-detail-species');
    if (rec.nickname) {
      nameEl.textContent    = rec.nickname;
      speciesEl.textContent = stageMon.name.toUpperCase();
      speciesEl.hidden      = false;
    } else {
      nameEl.textContent    = stageMon.name.toUpperCase();
      speciesEl.textContent = '';
      speciesEl.hidden      = true;
    }

    // Stat rows
    document.getElementById('mds-species').textContent = stageMon.name.toUpperCase();
    document.getElementById('mds-level').textContent   = T('LV {n}', { n: palLevel });

    // How close this mon is to its next level — same idea as the EXP bar
    // under a Pokémon's level on its summary screen: current/needed XP as
    // both a number and a fill bar. PAL_MAX mirrors app.js's savePalExp().
    const PAL_MAX  = 100;
    const xpTextEl = document.getElementById('mds-xp-text');
    const xpBarEl  = document.getElementById('mds-xp-bar');
    if (xpTextEl && xpBarEl) {
      // The active companion's record only gets its palExp persisted to IDB
      // on level-up (see updateActivePalLevel) — mid-level it's stale, so
      // read the live numbers from localStorage for that one mon instead.
      const activeKey = parseInt(localStorage.getItem('pm_active_rec_key') || '0', 10) || null;
      const isActive  = rec._key !== undefined && rec._key === activeKey;
      const exp = isActive
        ? parseInt(localStorage.getItem('pm_active_pal_exp') || '0', 10)
        : (rec.palExp || 0);

      if (palLevel >= PAL_MAX) {
        xpTextEl.textContent = T('MAX LEVEL');
        xpBarEl.style.width  = '100%';
      } else {
        const needed = typeof palExpThreshold === 'function' ? palExpThreshold(palLevel) : 1;
        xpTextEl.textContent = `${exp} / ${needed} XP`;
        xpBarEl.style.width  = Math.max(0, Math.min(100, (exp / needed) * 100)) + '%';
      }
    }

    // Type badges live in their own stat row
    const typeEl = document.getElementById('mds-type');
    if (typeEl && typeof makeTypeBadges === 'function') {
      typeEl.innerHTML = '';
      if (stageMon.type) typeEl.appendChild(makeTypeBadges(stageMon.type));
      else typeEl.textContent = '—';
    }

    const g = rec.gender === 'F'
      ? { sym: '♀', label: T('FEMALE'), cls: 'female' }
      : { sym: '♂', label: T('MALE'),   cls: 'male'   };
    const genEl = document.getElementById('mds-gender');
    genEl.className = `mds-v ${g.cls}`;
    genEl.innerHTML = '';
    const sym = document.createElement('span');
    sym.className   = 'gsym';
    sym.textContent = g.sym;
    genEl.appendChild(sym);
    genEl.appendChild(document.createTextNode(' ' + g.label));

    const natEl = document.getElementById('mds-nature');
    natEl.innerHTML = '';
    const natName = document.createElement('span');
    natName.textContent = (rec.nature || 'UNKNOWN').toUpperCase();
    natEl.appendChild(natName);
    const flavor = (typeof NATURE_FLAVOR !== 'undefined' && rec.nature) ? NATURE_FLAVOR[rec.nature] : '';
    if (flavor) {
      const sub = document.createElement('span');
      sub.className   = 'mds-sub';
      sub.textContent = flavor;
      natEl.appendChild(sub);
    }

    const itemEl = document.getElementById('mds-item');
    itemEl.textContent = rec.heldItem ? String(rec.heldItem).toUpperCase() : T('NONE');
    itemEl.classList.toggle('muted', !rec.heldItem);

    const caughtEl = document.getElementById('mds-caught');
    caughtEl.textContent = rec.caughtAt
      ? new Date(rec.caughtAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).toUpperCase()
      : T('UNKNOWN');

    updateEquipButton();
    detailCryDex = stageMon.dexNum;

    // Animated sprite (canvas drawing lives in game.js)
    if (typeof MonDetailCanvas !== 'undefined') {
      MonDetailCanvas.start(document.getElementById('mon-detail-canvas'),
        { ...stageMon, shiny, dark });
    }
  }

  // ── Internal: updateEquipButton — reflect active-companion state ─
  function updateEquipButton() {
    const btn = document.getElementById('btn-mon-detail-equip');
    if (!btn || !detailRec) return;
    btn.textContent = isEquipped(detailRec) ? T('UNEQUIP') : T('SET AS COMPANION');
  }

  function isEquipped(rec) {
    const activeKey = parseInt(localStorage.getItem('pm_active_rec_key') || '0', 10) || null;
    return !!rec && rec._key === activeKey;
  }

  // ── My Mons sort order ────────────────────────────────────────
  // Four orders over the same list of individual records. Every comparator
  // ends in the same tie-break chain so the grid is fully deterministic —
  // two mons that match on the chosen key never swap places between renders,
  // which they would under an unstable sort and would read as the grid
  // shuffling itself.
  //
  // _key is IndexedDB's autoIncrement, handed out in catch order, so it is
  // the last-resort age stand-in for records saved before caughtAt existed.
  const SORT_KEY = 'pm_mymons_sort';

  const caughtOrder = (r) => r.caughtAt || 0;

  // Shiny outranks dark outranks plain. Shiny wins outright at catch time
  // (see the roll in game.js), so a record flagged both is shiny. A rare
  // species adds on top, giving shiny Donot > dark Donot > shiny > Donot >
  // dark > plain.
  const rarityRank = (r) => {
    const mon = MONS.find((m) => m.id === r.id);
    return (r.shiny ? 4 : r.dark ? 2 : 0) + (mon && mon.rare ? 3 : 0);
  };

  // The base species, not the evolved stage on the card. Sorting by species
  // should gather every Tomotot together whether or not it has evolved, and
  // stages carry their own dexNum which would scatter them.
  function speciesRank(r) {
    const mon = MONS.find((m) => m.id === r.id);
    return (mon && (mon.dexNum || mon.id)) || 9999;
  }

  const SORTS = {
    newest: {
      label: T('NEWEST'),
      cmp: (a, b) => caughtOrder(b) - caughtOrder(a),
    },
    species: {
      label: T('SPECIES'),
      cmp: (a, b) => speciesRank(a) - speciesRank(b)
                  || (b.palLevel || 1) - (a.palLevel || 1),
    },
    level: {
      label: T('LEVEL'),
      cmp: (a, b) => (b.palLevel || 1) - (a.palLevel || 1)
                  || speciesRank(a) - speciesRank(b),
    },
    rarity: {
      label: T('RARITY'),
      cmp: (a, b) => rarityRank(b) - rarityRank(a)
                  || (b.palLevel || 1) - (a.palLevel || 1)
                  || speciesRank(a) - speciesRank(b),
    },
  };

  let sortMode = SORTS[localStorage.getItem(SORT_KEY)] ? localStorage.getItem(SORT_KEY) : 'newest';

  function sortRecords(records) {
    const { cmp } = SORTS[sortMode] || SORTS.newest;
    return [...records].sort((a, b) =>
      cmp(a, b)
      || caughtOrder(b) - caughtOrder(a)
      || (b._key || 0) - (a._key || 0));
  }

  // Anchored under its button exactly like the timer's mode picker. Fixed
  // position, so it is measured at open time rather than laid out in the
  // header, where it would have widened the pinned top strip.
  function setupSortMenu() {
    const btn  = document.getElementById('btn-mymons-sort');
    const menu = document.getElementById('mymons-sort-menu');
    if (!btn || !menu || btn.dataset.wired) return;
    btn.dataset.wired = '1';

    const label = document.getElementById('mymons-sort-label');
    const paint = () => {
      if (label) label.textContent = (SORTS[sortMode] || SORTS.newest).label;
      menu.querySelectorAll('.mode-option').forEach((o) => {
        const on = o.dataset.sort === sortMode;
        o.classList.toggle('active', on);
        o.setAttribute('aria-checked', String(on));
      });
    };
    const close = () => {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const opening = menu.hidden;
      if (opening) {
        const r = btn.getBoundingClientRect();
        menu.style.top = `${r.bottom + 6}px`;
        // Right-aligned: the button sits at the header's right edge, so a
        // left-anchored menu wider than it would hang off the viewport.
        menu.style.left = 'auto';
        menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
        menu.style.width = '';
      }
      menu.hidden = !opening;
      btn.setAttribute('aria-expanded', String(opening));
    });

    menu.addEventListener('click', (e) => {
      const opt = e.target.closest('.mode-option');
      if (!opt) return;
      e.stopPropagation();
      sortMode = SORTS[opt.dataset.sort] ? opt.dataset.sort : 'newest';
      localStorage.setItem(SORT_KEY, sortMode);
      if (typeof SFX !== 'undefined') SFX.play('click');
      paint();
      close();
      renderMyMons();
    });

    document.addEventListener('click', close);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    window.addEventListener('resize', close);
    paint();
  }

  // ── Public: renderMyMons — every individual caught record ─────
  async function renderMyMons() {
    const grid = document.getElementById('mymons-grid');

    setupBlender();
    setupSortMenu();

    if (!db) {
      setMyMonsTabCount(0);
      if (grid) grid.innerHTML = '<p class="empty-state">' + T('Collection unavailable.') + '</p>';
      return;
    }

    let allCaught;
    try {
      allCaught = await getAllCaughtWithKeys();
    } catch (err) {
      if (grid) grid.innerHTML = '<p class="empty-state">' + T('Could not load mons.') + '</p>';
      return;
    }

    setMyMonsTabCount(allCaught.length);

    if (allCaught.length === 0) {
      grid.innerHTML = '<p class="empty-state">' + T('Catch your first Pomomon to see it here!') + '</p>';
      return;
    }

    const activeRecKey = parseInt(localStorage.getItem('pm_active_rec_key') || '0', 10) || null;
    const sorted       = sortRecords(allCaught);

    grid.innerHTML = '';
    const fragment = document.createDocumentFragment();
    for (const rec of sorted) {
      const mon = MONS.find(m => m.id === rec.id);
      if (!mon) continue;
      fragment.appendChild(buildIndividualCard(mon, rec, activeRecKey));
    }
    grid.appendChild(fragment);

    // Re-render once any still-loading sprites finish — fixes blank thumbnails on first load
    if (typeof MonSprite !== 'undefined') {
      MonSprite.preloadAll(MONS, renderMyMons);
    }
  }

  // ── Public: clearAll — wipe every caught record from the store ─
  function clearAll() {
    try { localStorage.removeItem(SEEN_KEY); } catch (_) { /* ignore */ }
    return new Promise((resolve, reject) => {
      if (!db) { resolve(); return; }
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = resolve;
      tx.onerror    = () => reject(tx.error);
    });
  }

  // ── Public: exportRecords / importRecords — for backup.js ────
  // The store owns the DB handle, so reading and writing whole collections
  // lives here rather than backup.js reaching into IndexedDB behind its back.
  //
  // Records travel with their primary keys. pm_active_rec_key points at one of
  // them, so letting autoIncrement hand out fresh keys on restore would leave
  // the player's chosen companion pointing at nothing.
  function exportRecords() {
    if (!db) {
      try { return JSON.parse(localStorage.getItem('pm_caught') || '[]'); }
      catch (e) { return []; }
    }
    return getAllCaughtWithKeys();
  }

  async function importRecords(records) {
    if (!Array.isArray(records)) throw new Error('not a record list');

    if (!db) {
      localStorage.setItem('pm_caught', JSON.stringify(
        records.map(({ _key, ...rest }) => rest)
      ));
      return records.length;
    }

    await clearAll();
    await new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const rec of records) {
        const { _key, ...value } = rec;
        // An explicit key is allowed on an autoIncrement store, and the store's
        // counter moves past it, so later catches don't collide with restored ones.
        if (Number.isInteger(_key)) store.add(value, _key);
        else store.add(value);
      }
      tx.oncomplete = resolve;
      tx.onerror    = () => reject(tx.error);
    });
    return records.length;
  }

  // ── Public: getCaughtNames ───────────────────────────────────
  // Returns a Set of mon names the player has obtained, including
  // evolution stages they have already reached.
  async function getCaughtNames() {
    // Bounded, so a page that never calls init() can't hang the catch screen.
    if (!db) await Promise.race([ready, new Promise(r => setTimeout(r, 3000))]);
    if (!db) return new Set();
    const records = await getAllCaught();
    const names = new Set();
    if (typeof MONS === 'undefined') return names;
    for (const rec of records) {
      const base = MONS.find(m => m.id === rec.id);
      if (!base) continue;
      names.add(base.name);
      if (base.evolutions) {
        // A stage this pal was stopped at has never existed, so it is not in
        // the Pomodex. Another record of the same species that did evolve
        // still adds it — the Set is unioned across every record.
        const declined = declinedOf(rec);
        for (const evo of base.evolutions) {
          if ((rec.palLevel || 1) >= evo.atLevel &&
              !declined.includes(evo.atLevel)) names.add(evo.name);
        }
      }
    }
    // The Pomodex is a record of what the player has EVER had, not of what they
    // hold now. Blending deletes the record, so deriving this from the store
    // alone made a blended mon (Manglet, in the report) flip back to "not
    // caught". Union with a remembered set, and write it back on every read so
    // it self-heals; addCaught and the blend path both read it before any delete.
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch (_) { /* start fresh */ }
    if (!Array.isArray(seen)) seen = [];
    const before = seen.length;
    for (const n of seen) if (typeof n === 'string') names.add(n);
    if (names.size !== before) {
      try { localStorage.setItem(SEEN_KEY, JSON.stringify([...names])); } catch (_) { /* full/blocked */ }
    }
    return names;
  }

  return { init, addCaught, clearAll, exportRecords, importRecords, renderDex, renderMyMons, updateActivePalLevel, getCaughtNames, openMonDetail, openActiveMonDetail, cancelBlendTap, declineEvolution, acceptEvolution, activeDeclinedLevels };
})();
