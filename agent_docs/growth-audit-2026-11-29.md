# Growth audit (2026-11-29)

Builds on `backlink-plan.md` (the 2026-11-09 priority reset still stands),
`thread-monitor-plan.md` and `thread-sweep.md`. Numbers are from GoatCounter,
read from the dashboard on 2026-11-29, for the 30 days to that date.

## The numbers

| Metric | 30 days to 2026-11-29 | Note |
|---|---|---|
| Visits | 335 (~11/day) | Baseline was 153 (~5/day) for the 30 days to 2026-10-03 |
| Homepage views | 141 | |
| new-player (since 2026-11-09) | 51 | First visit from someone who has never played |
| first-catch | 8 | **16% of new players** |
| first-session | 8 | Same 8. The first catch only comes from finishing a session |
| session-complete (all players) | 69 | Includes the owner's own sessions |
| email-signup | 11 | |
| Referrers | 79% unknown, Google 12, Bing 8, ig 7, facebook 7 | |
| Devices | 72% desktop, 17% phone | |
| Countries | US 64%, Argentina 7%, Qatar 5%, India 5% | |

## What the numbers say

1. **Activation is the leak.** 43 of 51 new players (84%) leave without
   finishing their first session, so they never see a catch, which is the
   whole point of the app. Item #2 of the 2026-11-09 reset was parked on
   10 Nov because the sample was too small. It isn't now. This is the top
   priority: every channel below pays off about 5x better if more than 16%
   of arrivals see a catch.
   Cause: the shortest focus session is 20 minutes. Someone checking out a
   link isn't going to commit 20 minutes before seeing anything happen.
2. **We can't tell which channel works.** 79% of visits have no referrer.
   TikTok/Instagram in-app browsers and typed URLs both look like this. Four
   weeks of daily video show only 7 visits tagged `ig`. GoatCounter's
   Campaigns panel is empty because no link carries a tag.
3. **The audience is desktop, the video is phone.** 72% of visits come from
   desktop. Short-form viewers are on phones, so either the video brings very
   few people, or they come back later on a laptop (which is also what the
   app is built for). Tagged links (below) settle which.
4. **Traffic doubled from almost nothing.** 5/day to 11/day is real progress,
   but it isn't yet enough to judge any one channel by its raw numbers.

## Owner decisions (2026-11-29)

| # | Item | Decision |
|---|---|---|
| 1 | First-visit catch | **Agreed: a first session of 15 seconds, cut to 10. Built 2026-11-29** (app.js, `tools/check-first-catch.js`). Measure: first-catch / new-player, was 16% |
| 2 | Link tagging | **Dropped.** The tagged links are long and look bad in a bio. Owner will match traffic spikes to that day's video views instead. Don't raise it again |
| 3 | Reddit/Quora | Explained the Phase 0 sweep; open |
| 4 | Creator outreach | Later |
| 5 | Video | Judge by daily traffic spikes against each platform's views, not tags |
| 6 | Return-visit tracking | **Agreed.** Planned |
| 7 | Microsoft Store / Fazier / SaaSHub / sameAs | Explained in plain terms; open |
| 8 | /ja/ distribution | Later |

**First-visit catch, build notes (for when it's built):**
- Only for a brand-new player: same test as `startFunnel()` in signup.js (no
  `pm_funnel`, none of the PLAYED_KEYS). Runs once; a flag stops it repeating.
- The clock shows 00:15 with a short line saying the first catch is 15
  seconds away. The player still presses START: no autostart
  (`no-autostart.md`).
- Gives a normal encounter and catch, so the funnel's first-catch fires.
- Does NOT credit sessions, minutes, the day-by-day history, the 4-session
  cycle or `session-complete`: CLAUDE.md's TEST_FOCUS_SECS rule exists because
  a seconds-long session crediting a full focusMins corrupts the stats.
  first-session should keep meaning a real session.
- Afterwards the timer goes back to the normal focus length and stays there.
- Needs Japanese strings and a check in check-ja-ui / check-cross-screen.

**Return-visit tracking, build notes:** `return-day-2` and `return-day-7`
events, once per new player, in the same pm_funnel style. Count from the
first visit's date.

## Recommendations, in order

### 1. Fix first-visit activation (Claude can build this; needs a design call)
Get a new player to a catch within 1-2 minutes on their first visit,
without weakening the "focus earns the catch" idea for everyone after that.
Options, best first:
- **A starter catch on the first visit**: a short intro encounter ("pick your
  first mon" or one free catch of Tomotot), then the timer. It shows the payoff
  before asking for 20 minutes, and it gives them a companion straight away,
  which is a reason to come back.
- **A short first session**: offer a one-time 5-minute "try it" session that
  still gives a real catch.
- Measure with the funnel that already exists: first-catch / new-player
  should go well above 16%, and first-session is the number that shows
  whether people then stay for a real session.
Note: `design-decisions.md` keeps the 100% catch rate and has no rule
against an intro catch, but it is a game-design change, so the owner decides
before it's built.

### 2. Tag every link (30 minutes, owner + Claude)
- Bio links: `pomomons.io/?utm_campaign=tiktok`, `...=instagram`,
  `...=youtube`, `...=discord`. Reddit/Quora replies: `...=reddit`,
  `...=quora`. GoatCounter shows these under Campaigns.
- The SHARE caption (game.js ~L2373/2389) links a bare `pomomons.io`; make it
  `?utm_campaign=share` so word of mouth can be counted. (Claude)
- Check the canonical tag covers tagged URLs (it does: canonical is `/`).

### 3. Reddit + Quora replies (the new alerts)
- The alert setup matches `thread-monitor-plan.md` Phase 1. Log each alert
  and reply in `thread-sweep.md`; after two weeks, count useful alerts/day to
  decide whether the Phase 2 script is worth building.
- Work the 8 Quora threads already listed in `thread-sweep.md` (all `todo`).
  Quora threads stay open and rank for years. 2 a week.
- The r/GetStudying and r/studytips drafts (launch-posts.md) are still
  unposted. Post them a few days apart, after reading each sub's sidebar rules.
- The Reddit half of the Phase 0 sweep is still empty. Run those 7 Google
  searches by hand and fill in the table.
- Wait until #1 ships before a big push. Sending people to a 16% activation
  page wastes the threads.

### 4. Creator outreach (not started, highest upside)
Item #4 of the reset, 0 of 20 contacted. One study-with-me streamer with the
timer on screen is worth more than a month of posts, and that audience is on
desktop, which matches the visitors we already get. Claude can draft a list
of criteria and a short DM. The owner sends them.

### 5. Short-form video: keep going, cheaper
Keep the daily cadence, but judge it by tagged visits from #2, not by views.
If 2 weeks of tagged links show video brings under ~1 visit/day, cut to 3
posts a week and move the time to #4.

### 6. Retention (Claude can build)
Nothing measures whether players come back. Add a `return-day-2` /
`return-day-7` funnel event (same once-per-player pattern as pm_funnel).
Streaks (P1 in launch-plan.md) only make sense once that number exists.

### 7. Cheap one-time listings that fit a desktop audience
- **Microsoft Store via PWABuilder** (seo-audit Tier 2 #5): free, a store
  listing Bing ranks well, and it reaches Windows users, who are 65% of
  visits. Claude does the manifest work.
- Fazier / SaaSHub: still free, still not done.
- `sameAs` in the JSON-LD now that the YouTube/TikTok/IG accounts exist.

### 8. /ja/ has had no distribution
It shipped 2026-11-16 and nothing points to it. Languages are switched off
in GoatCounter settings; turn them on to see whether Japanese visitors arrive.
Don't put more into Asia until #1 is fixed.

## Still paused (unchanged from 2026-11-09)
More SEO pages, Show HN/Product Hunt, newsletter, more directories. Look at
Search Console impressions for `/focus-friend-alternative/` once before
deciding to build any more of these pages. Product Hunt needs a following
first, and a 16% activation rate would waste the one launch.

## Re-check
2026-12-29: new-player → first-catch rate (target 40%+), visits by campaign,
Reddit/Quora referrals, email signups.
