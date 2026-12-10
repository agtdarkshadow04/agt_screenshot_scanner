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
