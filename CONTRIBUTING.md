# Contributing to AGT Screenshot Scanner

## Screenshots for the test corpus

AGT Screenshot Scanner reads discovery data from No Man's Sky screenshots. To read them reliably on every setup,
it is tested and trained on real screenshots from as many setups as possible: resolutions, aspect ratios, HUD
scales, PCs, Steam Decks and consoles. If you play on a setup the corpus does not have yet, your screenshots help.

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

Send your screenshots **directly to the maintainer**, not through GitHub. With them, send:

- **Your setup:** platform, resolution and aspect ratio, HUD scale and any UI or text size settings you changed,
  and the game version if you know it.
- **How to credit you** in the private corpus index, or "anonymous".
- **The permission below,** in your own message.

Send the original files exactly as captured: no cropping, resizing, editing or filters. Zip them or use a
file-sharing link; chat apps often compress images.

### The permission you give

> I captured these screenshots myself. I allow them to be used to test and train AGT Screenshot Scanner. They are
> never published.

- **Private:** your screenshots go into a private corpus repository that only the maintainer and the project's
  CI can read. They are never attached to issues or releases and never committed to this public repository.
- **Your gamertag** appears in some screens. It stays in the private corpus only, because the app's tests check
  that it reads the discoverer's name.
- **The trained model** is published with the app under AGPL-3.0-or-later. It is learned from the screenshots
  but does not contain them.
- **Removal:** you can ask for your screenshots to be removed at any time by messaging the maintainer. They are
  dropped from the current corpus and from every model trained afterwards. The private corpus's past versions still
  hold the screenshots, and models already published still contain what was learned from them.
- Only send screenshots you captured yourself.

### What the maintainer records

For each contribution, the private corpus index (`corpus.json`) records the contributor (or "anonymous"), the
setup details, and the date the permission was given. The maintainer keeps the message that gave it.

## Code

Development follows [`docs/PLAN.md`](docs/PLAN.md) and the
[AGT Web Application Specification](https://github.com/agtdarkshadow04/agt_webapp_specification). Contributions
are licensed under [AGPL-3.0-or-later](LICENSE).
