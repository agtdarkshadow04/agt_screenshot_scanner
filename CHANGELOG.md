# Changelog

All notable changes to AGT Screenshot Scanner are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), as described in §21 of the
[AGT Web Application Specification](docs/agt-webapp-spec.md). Until 1.0.0, a change that VER-3 calls major bumps the
minor version, and everything else the patch version (VER-7).

## [0.1.0] - Unreleased

### Added

- **App skeleton**, built from the reference implementation AGT Event Calendar (spec §19): the Fastify 5 server with
  SQLite, the public page with its header, display settings and footer, and the Admin dashboard with Settings,
  Server log, Audit log, Backup & restore and Account tabs. The scanner itself is not there yet: the page says it is
  coming soon.
- **Source code link** (AGPL-3.0-or-later §13): the footer links to the source code of the running version: its
  commit when the build knows it (`SOURCE_COMMIT`, or the Git checkout), otherwise its release tag or the repository.
- No sign-in for players and no data kept on the server about them: screenshots will be read in the browser and never
  uploaded.
- **Screen type detection** (the scanner's image core, not yet on the page): a classifier on a small thumbnail
  ranks the likely screen types, and each type is confirmed only by its own landmarks (the highlighted tab, the
  photo mode glyph strip, the booster's coordinates, the visor's lines, the galaxy map's text and spiral), so a
  screenshot is never given the wrong type: without a confirmation the player will be asked. A type the player
  chooses is kept, marked as unconfirmed when its landmarks are not found. On the test corpus it confirms 693 of 696
  screenshots and names no wrong type.
- **Location** (not yet on the page): the portal address in photo mode and the coordinates on a signal booster.
  Each glyph and character is matched against templates cut from the test corpus, and a field is read only when
  every one of them clears its threshold, otherwise it stays missing rather than guessed; coordinates whose region or
  system index cannot convert into a portal address are rejected. Portal addresses and coordinates convert into each
  other. With each system's screenshots held out of the templates (5 folds), it reads 105 portal addresses of 105
  located strips (104 confirmed) and 102 of 103 coordinates (97 confirmed), none wrong; the corpus run, whose
  screenshots the templates are cut from, reads 105 of 107 and all 103. The templates
  are a separate file (`public/glyphs/templates.json`, CC0 1.0 for the contributors' rights; the glyph designs are
  Hello Games'), fetched at run time.
- **Text recognizer** (not yet on the page): the galaxy under the photo mode glyph strip and on the galaxy map, and
  the distance to the galaxy's core. A small neural network trained on the test corpus reads each character, and a
  closed list (the corpus's galaxies, `src/lib/vocabulary.ts`) or a format constrains what a line may say, so a value
  is read only when it clearly beats every other allowed value, otherwise it stays missing. With each system's
  screenshots held out of training (5 folds), it reads 93 of 119 galaxy-map galaxies (83 confirmed), 98 of 117 core
  distances (90 confirmed) and 103 of 107 photo mode galaxies (94 confirmed), none wrong, and no line reads a value
  once its own is taken out of the list. Lines whose letters run together, as on the Xbox captures of the galaxy map,
  stay missing. The model is a separate pair of files (`public/recognizer/`, CC0 1.0 for the contributors' rights; it
  is trained on Hello Games' typeface), fetched at run time.
