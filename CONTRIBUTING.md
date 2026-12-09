# Contributing to AGT Screenshot Scanner

## Screenshots for the test corpus

AGT Screenshot Scanner reads discovery data from No Man's Sky screenshots. To read them reliably on every setup,
it is tested and trained on real screenshots from as many setups as possible: resolutions, aspect ratios, HUD
scales, PCs, Steam Decks and consoles. If you play on a setup the corpus does not have yet, your screenshots help.

The corpus is public: [`agtdarkshadow04/agt_screenshot_scanner_corpus`](https://github.com/agtdarkshadow04/agt_screenshot_scanner_corpus).

### What to capture

For each system, capture these six screens, with the game in **English**:

1. **Galaxy map**, with the system selected so its details panel shows
2. **Photo mode**, with the portal glyph strip visible at the bottom left
3. **Signal booster**, aimed so its coordinates show
4. **Discoveries page**, with the system selected
5. **Analysis visor in space**, pointed at the system
6. **Log → Exploration Guide**, with the system's objective ("Explore the … System") visible

Two or three systems per setup are plenty. Variety helps the most: different galaxies, unrenamed systems,
uninhabited or abandoned systems, very long names, names with apostrophes or hyphens, and different star colours.

### How to send them

Send your screenshots **directly to the maintainer**, not through GitHub, so their metadata is removed before
anything is published. With them, send:

- **Your setup:** platform, resolution and aspect ratio, HUD scale and any UI or text size settings you changed,
  and the game version if you know it.
- **How to credit you** in the corpus index (`corpus.json`), or "anonymous".
- **The permission below,** in your own message.

Send the original files exactly as captured: no cropping, resizing, editing or filters. Zip them or use a
file-sharing link; chat apps often compress images.

### The permission you give

> I captured these screenshots myself. I dedicate my rights in them to the public domain under CC0 1.0, so they can
> be published in the AGT Screenshot Scanner corpus and used by anyone, including to test and train AGT Screenshot
> Scanner.

- **Public:** your screenshots are published in the corpus repository. Under CC0 anyone may copy and reuse them,
  for any purpose. The game's interface, artwork and text in them remain Hello Games'.
- **Your gamertag** and in-game names appear in some screens, for example as the discoverer. They are published
  with the screenshots, because the app's tests check that it reads the discoverer's name. "Anonymous" only keeps
  your name out of the index.
- **Other players' names:** prefer systems you discovered yourself. A screen can show another player's name (as
  the discoverer, or in a system's name); those names are public in the game, but the maintainer may leave such
  a screenshot out, and removes it if that player asks.
- **Metadata** (capture IDs, timestamps, comments, Exif, XMP) is removed before publishing; the pixels are not
  changed.
- **The trained model** is published with the app under AGPL-3.0-or-later.
- **Removal:** you can ask for your screenshots to be removed at any time by messaging the maintainer. They are
  deleted from the current corpus and kept out of every model trained afterwards. Because they were published under
  CC0, the corpus's past versions, copies others made, and models already published can't be taken back.
- Only send screenshots you captured yourself.

### What the maintainer records

For each contribution, the corpus index (`corpus.json`) records the contributor (or "anonymous"), the setup details,
the permission and the date it was given. The maintainer keeps the message that gave it.

## Code

Development follows [`docs/PLAN.md`](docs/PLAN.md) and the
[AGT Web Application Specification](https://github.com/agtdarkshadow04/agt_webapp_specification). Contributions
are licensed under [AGPL-3.0-or-later](LICENSE).
