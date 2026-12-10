# Screenshot fixtures

A few screenshots per screen type and setup, copied unchanged from the public test corpus
[`agtdarkshadow04/agt_screenshot_scanner_corpus`](https://github.com/agtdarkshadow04/agt_screenshot_scanner_corpus) at
the commit in `fixtures.json` (`corpusCommit`, the same as `tests/corpus/corpus.lock`), at their corpus paths. Each
entry of `fixtures.json` holds the screenshot's setup, screen type, contributor and expected values, copied from its
system's `expected.json`, so `npm test` runs the reading pipeline on them without fetching the corpus
(`tests/corpus/fixtures.test.ts`, `docs/PLAN.md` §10).

Their contributors dedicated their own rights in these screenshots to the public domain under
[CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/), as recorded in the corpus's `corpus.json`.
The game's interface, artwork and text they show remain Hello Games' (No Man's Sky): CC0 does not cover them. The
screenshots show players' gamertags and in-game names as the game displays them.

Never add a screenshot that is not in the corpus. To change the set, copy it from the corpus at the locked commit
with its `expected.json` entry.
