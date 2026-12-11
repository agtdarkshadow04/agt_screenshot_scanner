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
- **Text recognizer** (not yet on the page): the galaxy under the photo mode glyph strip and on the galaxy map, the
  distance to the galaxy's core, the galaxy map's system panel (whether it shows the current or a visited system,
  the stellar class, water and dissonance, the dominant lifeform, the economy, its wealth and the sell and buy
  percentages, and the conflict level), and the discoveries page: the system's name, its numbers of planets and
  moons, and the planets' and moons' names. A small neural network trained on the test corpus reads each character,
  and a closed list compiled from the corpus (`src/lib/vocabulary.ts`) or a format constrains what a line may say,
  so a value is read only when it clearly beats every other allowed value, otherwise it stays missing; numbers need
  every digit strong and the characters around them firm. Names are free text: every character must be strong (likelier than 0.8; held out, no wrong name comes near it), a
  gap that could be a space or a letter gap leaves the name missing, the name rule picks between I and l (one
  stroke in the game's font), and the case of C, O, S, V, W, X and Z (each its lowercase letter made larger) comes
  from their height against the line's x-height, as does the choice between i and the stroke (a stem with its dot
  is an i). A space is read from the gap less what each letter's sides add. A mark wider than the narrow letter it
  is read as (a t, an r, a stem) is two touching letters: read as its two halves, or the name stays missing, as it does when a half is too wide for its own letter. A name that scrolls because it is too long
  for its row is not read, and planet and moon names only when the list shows every planet and moon the counts line
  announces. With each system's screenshots held out of training (5 folds), none of these reads a wrong value, and
  no line reads a value once its own is taken out of the list. Held out, it reads 95 of 119 galaxy-map galaxies (83
  confirmed), 99 of 117 core distances (55 confirmed), 87 of 119 panel titles (59 confirmed), 52 of 118 stellar
  classes (5 confirmed), 88 of 119 water and dissonance flags (71 confirmed), 79 of 107 lifeforms (48 confirmed), 99
  of 103 economies (83 confirmed), 80 of 103 wealth levels (21 confirmed), 48 sell and 40 buy percentages of 118 (6
  and 6 confirmed), 91 of 103 conflict levels (82 confirmed), 104 of 107 photo mode galaxies (94 confirmed), and on
  the discoveries page 168 planet counts (165 confirmed) and 167 moon counts (all confirmed) of 170, 100 of 159 system
  names (32 confirmed), and the planet and moon names of 91 of 170 pages (4 confirmed): every name of a list must pass. The galaxy
  map's system name and region are not read yet. Lines whose letters run together, as on the Xbox captures of the
  galaxy map, stay missing. The model is a separate pair of files (`public/recognizer/`, CC0 1.0 for the
  contributors' rights; it is trained on Hello Games' typeface), fetched at run time.
