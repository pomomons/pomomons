# Thread monitor — find conversations PomoMons belongs in

Written 2026-11-25. Goal: get told when someone asks "best pomodoro app",
"gamified studying", "app to stay focused" etc. on Reddit/Quora/HN, so a human
(the owner) can reply helpfully. Sits beside `backlink-plan.md` (which already
lists Reddit replies and notes that Reddit threads feed AI answer engines).

**Alerts only. The owner writes every reply.** No auto-posting, ever: Reddit
bans it, communities hate it, and it would undo the point (a genuine, well
received answer is what gets cited by Perplexity/ChatGPT).

## Two kinds of thread (they need different tools)

1. **New threads** — someone asked this hour. Needs alerts. A reply within a
   few hours gets read; a reply after two days is buried.
2. **Old threads that already rank on Google** for "best pomodoro app" etc.
   Replies there get traffic for years. Alerts never surface these; a one-time
   Google sweep does (Phase 0 below). Probably the higher-value half.

## What the research found (verify before paying for anything)

| Source | Reality |
|---|---|
| Reddit | Free keyword email alerts via F5Bot. Reddit also serves search as RSS (`reddit.com/search.rss?q=KEYWORD&sort=new`, and `/r/SUB/search.rss?restrict_sr=1&...`), no account needed. Official API: free OAuth tier for personal/non-commercial scripts (~100 req/min per client id, per third-party sources; they disagree and Reddit's own docs weren't reachable). Commercial use needs Reddit's written approval. Not needed here — RSS is enough. |
| Quora | **No usable API or RSS.** Options: Google Alerts on `site:quora.com` (free, can output RSS), paid KWatch.io / TryKeywordAlerts, or Apify scrapers (pay per result, and scraping may breach Quora's ToS — skip). |
| Hacker News | F5Bot covers it (also Lobsters). HN also has a free Algolia search API if ever wanted. |
| F5Bot | Free, emails on new Reddit/HN/Lobsters posts and comments. Free-tier limits are reported inconsistently (5 vs 200 keywords, daily alert caps, up to 2h delay) — check f5bot.com/faq when signing up. |
| Syften | ~$20/mo (€19.95 entry). Reddit and more, filters/Slack/webhooks. Only worth it if F5Bot noise or limits hurt. |
| Octolens / Brand24 | $120–250+/mo. B2B brand-listening tools. Overkill. |

Sources: f5bot.com/guides/reddit-keyword-alerts, feeder.co Reddit-alerts guide,
redship.io/octolens comparison pages (vendor-biased), data365/gologin Reddit
API write-ups (third-party), Apify and Product Hunt listings for Quora tools.
Prices vary by source — treat as ballpark.

## Plan

### Phase 0 — one-time Google sweep (30 min, free, do first)
Search Google for each query below, list the Reddit/Quora threads on page 1–2
that are still open (Reddit locks at 6 months, Quora doesn't):
`best pomodoro app reddit`, `pomodoro app that gamifies`, `gamified study app
reddit`, `study with pomodoro app quora`, `app to stop procrastinating
pokemon`, `focus timer for ADHD reddit`. Keep a sheet: URL, date, upvotes,
open/locked, drafted reply. Reply to the best ~10 over a couple of weeks.

### Phase 1 — free alerts (30 min setup, zero code)
F5Bot free tier, per its own /tiers and /docs pages (read 2026-11-25): **5
keywords**, 10 matches per keyword per day (**a keyword over that is
disabled**), 20 per account per day, up to 2h delay, no filter flags (paid).
Matching is case-insensitive **substring** and exact phrase, so `pomomon`
also catches "PomoMons" and "pomomons.io", and broad phrases kill themselves.
Broad phrasings therefore go to Google Alerts (no cap, daily, posts only).

- **F5Bot** (no flags): `pomomon`, `pomodoro app`, `study timer`,
  `gamify study`, `forest app`. If one gets disabled, swap: `pomodoro app` →
  `best pomodoro`, `forest app` → `apps like forest`, `study timer` →
  `best study timer`. Avoided `study app` / `focus app`: substring-matches
  "case study approach" etc. and burns the cap.
- **Google Alerts** (once a day, Sources Automatic, Any region, **All
  results**, email):
  `pomomons -site:pomomons.io`,
  `site:quora.com "pomodoro app" OR "pomodoro timer"`,
  `site:quora.com "study app" OR "focus app"`,
  `site:quora.com "gamify" OR "gamified" study`,
  `site:quora.com "like forest" OR "forest app"`,
  `site:reddit.com "pomodoro timer" OR "study app" OR "gamified study"`.
- Gmail filter (from each sender's first email) → label `Thread monitor`,
  never spam, keep in inbox.

Run this for two weeks and count: alerts/day, how many were worth replying to.
That number decides whether Phase 2 is needed.

### Phase 2 — small self-hosted digest (only if Phase 1 is noisy or capped)
A tiny Node script (no dependencies beyond built-in `fetch`), run on a
schedule by GitHub Actions cron (free; this repo already uses Actions), kept in
`tools/thread-monitor/` or a separate private repo (tools/ is gitignored and
absent on the Pages runner, and this must never go into `_site/`).
- Poll the Reddit RSS search feeds for each keyword, plus the new-post feeds
  of target subs: r/pomodoro, r/GetStudying, r/studytips, r/productivity,
  r/ADHD, r/study, r/LearnJapanese (matches the /ja/ page), r/gamification,
  r/SideProject (only for visibility, not self-promo).
- Send a real `User-Agent` and poll at most every 15–30 min; Reddit rate-limits
  generic agents hard.
- Dedupe by thread id (store seen ids in a committed JSON file or Actions
  cache).
- Score cheaply: +question words ("best", "recommend", "any app", "looking
  for"), +recency, +upvotes; −threads that already mention PomoMons, −hiring
  or self-promo posts. Optionally one Claude Haiku call per candidate to label
  "genuinely asking for a tool recommendation: yes/no" — pennies per day.
  (API key as a GitHub Actions secret, never in the repo.)
- Deliver top hits to a Discord webhook (the project already has a Discord) or
  email, with title, link, subreddit, age, and one line on why it matched.
- Quora stays on Google Alerts RSS, merged into the same digest.

### Phase 3 — paid, only if it earns it
Syften if Phase 1/2 miss real threads. Skip the $120+/mo suites.

## Reply rules (so this helps instead of getting the account banned)
- Read each sub's self-promo rules first; many allow it only at ~10% of your
  activity or only in a weekly thread. Skip the sub if unclear.
- Answer the actual question first; mention PomoMons as one option, say you
  made it, and name a real limitation. Older Reddit threads reward honesty.
- Use the owner's real account with some history, not a fresh one. Never
  multiple accounts, never ask for upvotes.
- Cap at ~3–5 replies/week across all platforms; log each in the Phase 0 sheet.
- Link to `/` or `/research/` as relevant; don't claim the technique is proven
  to improve learning (see CLAUDE.md research-page rule).

## Success measure
After 4 weeks: replies posted, replies that got upvotes/replies, and
GoatCounter referrals from reddit.com / quora.com. If referrals are ~0, stop
and put the time elsewhere in `backlink-plan.md`.

## Decisions for the owner
1. Start with Phase 0 + 1 only? (recommended — no code, tells you if the rest
   is worth building)
2. For Phase 2, Discord or email as the delivery channel?
3. Is the LLM relevance filter wanted, or keyword scoring only?
