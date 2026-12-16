# PomoMons — Monster Roster Reference

> Read this before adding new mons, evolutions, or changing sprite logic.
> Updated 2026-10-31 against monsters.js.

---

## Mon Object Schema (`MONS` in monsters.js)

```js
{
  id:        Number,   // unique, never reused (records reference it)
  dexNum:    Number,   // pomodex ordering — see numbering convention below
  name:      String,   // display name
  type:      String | [String, String],  // flavour type — 'Sweet', 'Spicy', 'Savory', 'Sour', 'Bitter' (array supported for dual-type but unused currently)
  color:     String,   // hex — LEGACY, inert (coloured the block-art filler, removed 2026-12-15)
  accent:    String,   // hex — LEGACY, inert, same as color
  rarity:    String,   // LEGACY — inert, not read anywhere
  rare:      Boolean,  // optional — Donot only. 1/10th spawn weight + RARE label
  // catchRate was removed 2026-10. It had never been read: catches always
  // succeed (game.js: "Escape path only"). It survived long enough to be
  // mistaken for live data and written into the public FAQ as "rarer mons can
  // break free", which was never true. Do not reintroduce a field the code
  // does not consult.

  // Sprite fields (all mons currently use PNG sprites):
  sprite:          'assets/sprites/<Name>/<Name>.png',
  shinySprite:     optional separate shiny PNG (falls back to hue-rotate filter),
  spriteFrames:    2,        // frame count
  spriteAxis:      'y',      // vertical sheet (frames stacked)
  spriteBlinkMode: true,     // frame 1 = eyes open (held), frame 0 = blink flash
  blinkInterval:   3000,     // ms between blinks
  blinkDuration:   150,      // ms blink lasts (evolved mons often longer)

  evolutions: [   // optional, ordered by atLevel
    { atLevel, dexNum, name, type, color, accent, sprite, spriteFrames, ... }
  ]
}
```

`getMonStage(mon, palLevel)` returns the base mon merged with the highest
unlocked evolution's fields.

---

## Current Roster (15 lines, 30 dex entries)

Dex numbers run 1-30 with no gaps. #17 used to be a hole — Wedgling was
removed and its number retired — and was closed by shifting every entry above
it down one; Purrplant holds 17 now. Dex 15/16 were Marshpuff/Marshmelt,
removed 2026-10-11; rather than close that gap by shifting, Manglet/Mambango
were added straight into the vacated 15/16 slots. Dex 18 was Chillcone, also
removed 2026-10-11; Purrplant's new evolution Vileplum took it. The *id*s 9
(Wedgling), 8 (Marshpuff) and 11 (Chillcone) stay retired, as does id 2,
because caught records store the id and reusing one would re-label an
existing catch. dexNum carries no such
risk: nothing persists it, so it can be renumbered freely.

Types are **flavour-based** (Sweet, Spicy, Savory, Sour, Bitter) — every mon
is a food, so a taste axis fits better than borrowed elemental types. A
line's type only shifts across evolution when the prep genuinely changes the
flavour (avocado pit is bitter/inedible before the guac: Savory → Bitter →
Savory). Otherwise it holds steady, even through a name change (tomato →
marinara → spaghetti stays Savory throughout, and Bluble → Bluebeary stays Sweet).
Sour is used by Soursquad (grapes) and Citrano (orange).

| id | Dex | Name       | Type    | Evolutions (atLevel → dex)                         |
|----|-----|------------|---------|-----------------------------------------------------|
| 1  | 1   | Tomotot    | Savory  | 16 → Marinaro #2 (Savory), 36 → Strangletti #3 (Savory) |
| 3  | 4   | Avocuddle  | Savory  | 20 → Pittsworth #5 (Bitter), 36 → Guacamonger #6 (Savory) |
| 4  | 7   | Chilino    | Spicy   | 20 → Scorchpepper #8 (Spicy), 36 → Ghostpepper #9 (Spicy) |
| 6  | 10  | Donot      | Sweet   | — (**rare**: 1/10th spawn rate)                      |
| 5  | 11  | Bluble     | Sweet   | 20 → Bluebeary #12 (Sweet)                           |
| 7  | 13  | Pumplet    | Savory  | 20 → Jackwicks #14 (Savory)                          |
| 19 | 15  | Manglet    | Sweet   | 20 → Mambango #16 (Sweet)                            |
| 10 | 17  | Purrplant  | Savory  | 20 → Vileplum #18 (Savory)                           |
| 12 | 19  | Cocokid    | Sweet   | 20 → Cocokong #20 (Sweet)                            |
| 13 | 21  | Pitapal    | Sweet   | 20 → Pitagon #22 (Sweet)                             |
| 14 | 23  | Soursquad  | Sour    | —                                                    |
| 15 | 24  | Mushkin    | Savory  | 20 → Portobellord #25 (Savory)                       |
| 16 | 26  | Citrano    | Sour    | —                                                    |
| 17 | 27  | Spud       | Savory  | 20 → Idabro #28 (Savory)                             |
| 18 | 29  | Pinapip    | Sweet   | 20 → Pikeapple #30 (Sweet)                           |

Spawning is **uniform** across base mons except Donot, the one `rare`
species, which spawns at 1/10th the rate (see game-mechanics.md). Shiny (1/500,
0.2%) and dark (1/100, 1% — 0.998% effective, since the dark roll only happens
if the shiny roll failed) variant rolls are independent of species — see
game-mechanics.md. These were documented here as 1% and 5%, which never matched
`SHINY_RATE`/`DARK_RATE` in game.js; corrected 2026-10-01 against the code.

---

## Sprite Conventions

- Location: `assets/sprites/<Name>/<Name>.png` (one folder per mon).
- **2-frame vertical blink sheet**: frame 0 (top) = blink, frame 1 (bottom) = open.
  File height = 2× frame height.
- **Frame size scales with evolution stage — intentional** (bigger = more evolved):
  - Basic mons: 32×32 (Donot, Purrplant, Mushkin are 48; Soursquad is 64)
  - Middle evolutions: 48×48 (mostly)
  - Final evolutions: 64×64
  Do NOT "fix" a 32px basic to match larger mons.
- Renderer (`MonSprite` in game.js) draws at 3× logical scale, fit-capped per
  screen. There is no filler art: a sprite that hasn't loaded draws nothing, a
  failed one is retried (`scheduleRetry`), and a mon without `sprite` is invisible.
- Dark variant reuses the normal PNG through a canvas darken filter — no
  separate art needed. No mon sets `shinySprite`, so every shiny uses
  the `hue-rotate(120deg) saturate(1.6) brightness(1.08)` filter + sparkles (a
  colour swap, not a gold tint).

---

## Cries

Each dex entry gets a short synthesized "cry" (`SFX.cry(dexNum)` in audio.js).
`getCryTier(dexNum)` (this file) maps a dex entry to one of 3 tiers purely
from its position in the evolution chain — base/no evolution = tier 1 (high,
thin, short), a mid evolution = tier 2, a final evolution = tier 3 (low, fat,
longer). This is derived from `MONS` automatically, same as the Pomodex page
— there is no `cry`/`cryTier` field to set when adding a mon.

The tier only sets the pitch/duty-cycle/length RANGE. dexNum then seeds its
own note count (3-6), one of several contour shapes (steady climb, falling
growl, a repeated near-flat note, a zigzag warble, two short calls with a
gap...), and whether a noise layer plays at all — modeled on the real Gen 1
cries, where shape varies by species far more than pitch does (decoded from
the pokered disassembly's `audio/sfx/cry*.asm`: note count and contour don't
track body size at all — Mew's cry has 8 notes, Gyarados's has 4). So two
mons in the same tier land in the same register but essentially never play
the same tune.

## Adding a New Mon

1. Drop the sprite at `assets/sprites/<Name>/<Name>.png` (2-frame vertical sheet).
2. Append to `MONS`: next unused `id`, `dexNum` per the numbering convention
   below, type, colors, standard blink fields.
3. Dex counts and grids update automatically (`TOTAL_DEX` is computed).
4. Update the roster table in this file.

**Dex numbering convention:** a new evolution takes the number immediately
after its base/prior stage, and every existing entry with a dexNum ≥ that
value shifts up by one. Evolution lines read contiguously in the pomodex.
Array order in `MONS` doesn't matter — dex screens sort by `dexNum`.
