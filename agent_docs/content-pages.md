# Standalone prose pages

Moved out of CLAUDE.md on 2026-12-08 to keep the always-loaded file small; text unchanged.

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
