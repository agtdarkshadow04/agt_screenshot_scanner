# AGT Screenshot Scanner — development plan

Status: draft for review. This plan is for the maintainer and for the agents that build the app. It follows the
[AGT Web Application Specification](https://github.com/agtdarkshadow04/agt_webapp_specification) **v8.1.0**
(8.1.1 once the registry PR is released); rule IDs below refer to that version.

## 1. What we are building

No Man's Sky players record discoveries by hand: they read the system's details off several game screens and type
them into a sheet, a wiki page or a Discord post. **AGT Screenshot Scanner** reads that data from the player's
screenshots instead.

- The player opens the app and adds **one screenshot at a time**.
- The app works out which game screen it shows (**Auto**, the default) or uses the type the player picks from a
  dropdown, and **reads the text and portal glyphs** on it.
- Each reading goes into the current discovery record. The player checks and corrects the fields, with the crop of
  the screenshot each value came from shown beside it.
- Records are kept **in the player's browser** if they want, and can be **copied** field by field or **exported**
  in standard, portable formats.

**Everything happens on the player's machine.** The server sends the page, the code and the recognizer's model
files, and never receives a screenshot or a discovery. It needs as little compute as the other AGT apps.

Decisions already taken with the maintainer:

| Question | Decision |
| --- | --- |
| Licence | **AGPL-3.0-or-later**, completely free software. Every code dependency has an AGPL-compatible licence (§9). The one exception is the **NMS Glyphs Mono** font, which UI-14 requires: a separate work under CC BY-NC-SA 4.0 (not a free licence), bundled unmodified and used only non-commercially (UI-15) |
| Where extraction runs | **In the browser.** The server never sees a screenshot |
| What it reads | **Only the text and glyphs on the screenshot.** No group conventions (such as HTF's "AGT … HTF" names) are built in |
| First discovery type | **Systems**, then **planets**. Creatures, flora and the rest come later |
| Accounts | **None.** No login, no member accounts, no AGT sign-in |
| Storage | **Local only:** an optional database in the player's browser, plus export and import of portable files. Screenshots are never stored, not even locally |
| Input | **PC and console captures** (screenshots and the consoles' own captures). Photos of a screen are out of scope |
| Game language | **English** first. Other game languages later. The app's UI itself is in all 10 AGT locales (§17) |
| Scanning | **One screenshot at a time.** Screen type **Auto** by default, or chosen in a dropdown. Only as many screenshots as the important data needs (§4) |
| Priority | **Reliability over completeness.** An empty, flagged field is better than a wrong value (§6) |
| Recognizer | **Plain TypeScript compiled to JavaScript, no WebAssembly**, trained on real screenshots. No spec change and no CSP deviation (§5) |
| Test data | A **public corpus** under CC0 1.0: the maintainer's 874 Hyades screenshots and members' contributions (1,179 in all, §3), in its own repository. A **small fixture set** cut from it is committed for `npm test` (§10) |
| Name | **AGT Screenshot Scanner** |

## 2. Identity (NAME-1, NAME-2, §2.1)

| Item | Value |
| --- | --- |
| Slug | `screenshot-scanner` |
| Display name (`site.title` default) | `AGT Screenshot Scanner` |
| Repository | `agtdarkshadow04/agt_screenshot_scanner` |
| npm package | `agt-screenshot-scanner`, `"license": "AGPL-3.0-or-later"` |
| Environment variables | `AGT_SCREENSHOT_SCANNER_*` (setup password) |
| Cookie | `agt_screenshot_scanner_session` (Admin only; no member cookie) |
| `localStorage` | `agt_screenshot_scanner_settings` (preferences and layout profiles) |
| IndexedDB database | `agt_screenshot_scanner` (the player's discoveries, §7) |
| Compose service / volume / image | `screenshot-scanner` / `screenshot-scanner-data` / `agt-screenshot-scanner:latest` |
| Local install | user `agt-screenshot-scanner`, `/opt/agt-screenshot-scanner`, `/etc/agt-screenshot-scanner/`, `/var/lib/agt-screenshot-scanner/`, `agt-screenshot-scanner.service` |
| Default port | **8085** (registry PR: agtdarkshadow04/agt_webapp_specification#99) |
| Database | **SQLite** (DATA-2): the server stores only the Admin, its sessions and the settings |

## 3. What the corpus shows

The corpus (§10) holds **1,179 screenshots of 123 systems** in three galaxies, in four setups (all at the
default HUD scale). Each system is in one setup only: the Eissentam member's PC and Xbox systems are different
systems.

| Setup | Contributor | Galaxy | Systems | Screenshots |
| --- | --- | --- | ---: | ---: |
| PC, 2560×1440 JPEG | the maintainer (Bevais region survey) | Hyades | 75 | 874 |
| PC, 1920×1080 JPEG (28 of them cropped) | a member | Isdoraijung | 28 | 135 |
| PC, 1920×1200 PNG | a member | Eissentam | 11 | 100 |
| Xbox, 1920×1080 PNG | the same member | Eissentam | 9 | 70 |

| Screen | What it shows |
| --- | --- |
| Discoveries page (before and after renaming) | System name, its planets and moons by name, "5 PLANETS / 1 MOON", "Discovered today by …" |
| Log → Exploration Guide | "Explore the Almgaen System", Stellar Classification (`G5p`), Age (`3.7 billion years`), Stellar Region (`Bevais`), Planets Discovered (`6 / 6`), Dominant Lifeform, Conflict Level, Economy (type and wealth) |
| Analysis visor, in space | Discovered By, date and time (`7/28/2026 (17:50)`), system name, Celestial Bodies (`6 Planets // 1 Moon`), Dominant Lifeform, Economy, Wealth, Conflict level |
| Photo mode | The 12 portal glyphs and the galaxy name (`Hyades Galaxy`) at the bottom left |
| Signal booster | Galactic coordinates (`LAGU:043D:0072:0D44:00A1`) |
| Galaxy map, the system and 5–6 neighbours | Name, region, distance, star class, water, dissonance, lifeform, economy with sell/buy %, conflict; at the top left, the galaxy and the distance to its core (`Galactic Core (Hyades Galaxy)`, `662,868 LY`) |
| Trade terminal, station system view | Not read (kept in the corpus for later) |

What follows from it:

- **The text is clean.** It's a sans-serif UI font, sharp at this resolution, on dark or semi-transparent panels at
  fixed places. Most values come from short closed lists.
- **Not every value on a screen is reliable.** The maintainer's survey experience, which decides where each field
  comes from (§4):
  - The **discoveries page** is the only accurate planet and moon count. The visor counts moons as planets while
    also listing them (Almgaen: 5 planets and 1 moon on the discoveries page, "6 Planets // 1 Moon" on the visor),
    and the guide counts planets discovered.
  - The **galaxy map** is the reliable source of a system's details; its text is sometimes overlapped by other
    labels. Its distance to the galactic core moves by a few light-years between shots of one system (662,868 and
    662,863 LY around Almgaen), so it is an approximate value.
  - The **exploration guide** lags behind a rename, and its economy and conflict are too vague to use.
  - The **analysis visor** is reliable only for who discovered the system and when.
  - A **long name** may be cut off on the discoveries page and hidden on the galaxy map.
- **The glyphs and the coordinates check each other.** Coordinates `XXXX:YYYY:ZZZZ:SSSS` convert exactly to the
  portal address `P SSS YY ZZZ XXX` with X = (x + 0x801) mod 0x1000, Y = (y + 0x81) mod 0x100,
  Z = (z + 0x801) mod 0x1000. Checked on Almgaen: `043D:0072:0D44:00A1` gives `0A1 F3 545 C3E`, and the photo
  mode strip reads 1 · 0A1F3545C3E (planet index 1). The first glyph is the planet index: in space it is usually
  `0`, which no planet has (a system's planets are numbered from 1).
- **The galaxy is named two ways:** "Hyades Galaxy" in Hyades, plain "Isdoraijung" and "Eissentam" elsewhere.
- **The visor's date follows a date format** (`7/28/2026` is US order). The parser handles both orders and asks
  when a date is ambiguous (§6).
- **Still to collect:** other HUD scales, aspect ratios, Steam Deck and PlayStation captures (§10). Planet screens
  are needed before planets (§12).

## 4. Screens and fields (systems)

Each field has its sources **in order of precedence**: the app fills it from the highest-precedence source among the
screens scanned that shows it readably, and a lower source never replaces a higher one. A value that is cut off (an
ellipsis, a clipped edge) or overlapped by other text counts as not read on that screen, so the next source fills
it. The scan page shows a checklist of the screen types scanned and the fields still empty.

| Field | Sources, in order | Notes |
| --- | --- | --- |
| Name | `discoveries` > `galaxy-map` > `exploration-guide` | The guide may still show the name from before a rename |
| Portal address | `photo-mode`, or converted from `signal-booster` | Either one; both confirm each other. The planet index is stored as captured and never used to match systems |
| Galactic coordinates | `signal-booster`, or converted from `photo-mode` | The booster's letter prefix is not used (§6) |
| Galaxy | `photo-mode` > `galaxy-map` | |
| Region | `galaxy-map` > `exploration-guide` | |
| Stellar class | `galaxy-map` > `exploration-guide` | |
| Dominant lifeform | `galaxy-map` > `exploration-guide` | |
| Economy type, wealth, sell %, buy % | `galaxy-map` | |
| Conflict level | `galaxy-map` | |
| Water, dissonance | `galaxy-map` | |
| Distance to the galactic core | `galaxy-map` | Approximate: stored and shown as "about" |
| Planet count, moon count, planet and moon names | `discoveries` | The only accurate counts; the visor's and the guide's are not read |
| Discoverer, discovered at | `analysis-visor` | |

So a system needs:

| Screen type | Needed for |
| --- | --- |
| `photo-mode` or `signal-booster` | **Required:** the location |
| `galaxy-map` | **Required:** the system's details (economy, conflict and the rest) |
| `discoveries` | **Required:** the name (the galaxy map hides long names and the guide lags renames) and the counts |
| `analysis-visor` | Recommended: the discoverer and the date |
| `exploration-guide` | Fallback: name, region, stellar class and lifeform when the galaxy map does not show them readably |

Rules:

- **Readings from lower sources.** When a field already has a value from a higher source, a lower source's
  different reading never replaces it and is never a `conflict`: it is kept with the field's readings and shown
  as a note ("the exploration guide shows *Almgaen*"). A `conflict` is two different readings from the **same**
  source (two discoveries screenshots), or portal glyphs and coordinates that do not convert into each other.
- **Important fields** (the record is "complete" when they are confirmed): name, galaxy, portal address or
  coordinates, region, stellar class, dominant lifeform, economy type, wealth, conflict.
- The app stores the portal address and the coordinates whichever one it read, by converting it; reading both
  confirms both. A system is identified by its galaxy and the last 11 glyphs of its address (or its coordinates);
  the planet index is never compared (§7).
- Every other value a screen shows (the guide's economy, conflict and planet count, the visor's bodies, economy and
  conflict, the guide's age) is not read.
- A galaxy map screenshot of a neighbour is simply a screenshot of that system. Which record a screenshot belongs
  to is decided as §7 says, never by a name from a lower source alone.
- The UI shows portal addresses in NMS Glyphs Mono with the hex beside them (UI-14).

## 5. How the app reads a screenshot

Everything in this section is framework-free code in `src/lib/` (FE-8, REPO-3) that works on RGBA pixel arrays. It
runs in a Web Worker in the browser (`worker-src 'self'`, bundled by Vite) and in plain Node in the tests (TEST-3).
The browser decodes the image with `createImageBitmap()` and `OffscreenCanvas`. The tests decode it with pure-JS
decoders (`jpeg-js`, `pngjs`), dev dependencies only.

1. **Normalize.** Read the size and the UI scale: one HUD unit is `min(width / 1920, height / 1080)` pixels, and
   every landmark window and size is measured in HUD units, so no scaled copy is needed.
2. **Detect the screen type** (Auto). A softmax classifier on the 64×36 area thumbnail (pooled to 32×18 RGB),
   trained on the corpus by `npm run train:classifier`, ranks the types. Every type with landmarks is tried in
   that order, and the first one its **landmarks** confirm wins, so a screenshot the classifier misranks is still
   confirmed: the
   highlighted DISCOVERIES tab or the guide's LOG tab (told apart by the tab's shape), the photo mode glyph strip
   with the galaxy name under it, the booster's title and its coordinates line with four colon pairs, the visor's
   two orange lines, the galaxy map's "Galactic Core" and distance lines or its spiral with the text under it.
   `trade-terminal` and `system-view` have no landmark yet, so they are never confirmed. No confirmation, or an
   image under 640×360, means the app asks the player to choose the type. A type chosen in the dropdown skips the
   classifier and is kept: the result says whether its landmarks confirmed it, and without them the app goes on
   with that type and offers the crop boxes (step 3) instead of asking again. The classifier only orders the
   checks: over the 1151 corpus screenshots at the step 4 lock, the landmarks accept 1103 of their own type and
   none of another, and all six verifiers together take at most about 0.25 s on one screenshot.
3. **Locate the panel.** Fields are cropped relative to the landmarks found, not at fixed pixel positions, so
   other resolutions, aspect ratios and HUD scales work. A player whose layout is not recognized can drag the
   crop boxes into place once; the app keeps that as a **layout profile** for that resolution in `localStorage`.
4. **Clean each crop.** Grayscale with the colour channel that best separates text (values are white, orange, red,
   green or yellow), upscale, adaptive threshold, invert light-on-dark text, drop specks.
5. **Read text.** Split the line into characters (connected components, with splitting of touching pairs and
   joining of dotted letters), size each to a fixed box, and classify it with a **small neural network in plain
   TypeScript** (a few hundred KB of weights; inference is matrix arithmetic on `Float32Array`). Each character
   keeps its confidence.
6. **Read glyphs.** Fit the 12 glyph cells to the strip's ink (an even grid whose borders cross the least ink, on
   the rows the glyphs fill), sample a fixed window around each cell's centre at one pixel per HUD unit, and
   compare it with the 16 glyph templates (normalized cross-correlation, each template at its best offset within
   3 units). Each glyph keeps its score and the margin to the runner-up. The booster's coordinates are read the
   same way: the line splits into characters at its empty columns, the colons are found by their two dots, and the
   16 characters after the prefix are matched against 16 hex character templates (`src/lib/location/`).
7. **Parse and validate** each field (§6), then merge the readings into the current record (§7).

**Why no WebAssembly.** The spec's CSP (SEC-1) has no `'wasm-unsafe-eval'`, and most AGT apps never need it.
General OCR engines (Tesseract.js) need WebAssembly and download several MB. A recognizer trained for this game's
UI font is smaller and faster, and on these screenshots should also be more accurate, so the app needs no spec
change and no deviation. If one field type turns out too hard for it, the fallback is an app-level deviation row
for `'wasm-unsafe-eval'` (like the other apps' rows), still without a spec change. SQLite export through sql.js is
left out for the same reason (§8).

**Training** (dev only, in `tools/`, never shipped):

- `tools/label/` bootstraps the expected values of every corpus screenshot. Tesseract.js runs here in Node as a
  dev dependency to propose text; the multi-screen consensus and the closed lists catch its mistakes; the
  maintainer reviews the rest. The result is the corpus's `expected.json` files (§10).
- `tools/train/` (`npm run train:recognizer`) cuts the text lines out of the corpus with the readers' own code,
  labels their characters from the expected text (a character wide enough to be two touching ones is split, and
  also learned whole as a "pair" class the decoder never reads), adds copies of each line shrunk to 0.8 and 0.62
  (smaller screens and HUD scales) and jittered pictures (a pixel's shift, contrast), trains the network and
  writes its weights to `public/recognizer/model.bin` with a manifest, `model.json` (input size, layers,
  character set, SHA-256). It first reports the text fields with each system held out (5 folds by system), and
  reads every closed-list line once more with its expected value left out of the list, which must read nothing.
- The model is trained on the game's typeface, so it is kept like the glyph templates: served as its own files
  (`public/recognizer/`, CC0 1.0 for the contributors' rights, `public/recognizer/LICENSE`), fetched at run time
  and never bundled with the AGPL code.
- The glyph templates were planned from **NMS Glyphs Mono**, rendered once in Playwright Chromium. Measured on
  the corpus in step 5, the font's glyphs are outlines where the game draws filled shapes: with its best scale,
  thickening and blur it read 99.2% of the 1,260 corpus glyphs, but it barely told `C` from `F` (91 right `C`
  readings with a margin under 0.05, which a threshold would leave missing). That is the fallback this plan
  set, so the templates are **cut from the corpus's screenshots** instead (all from the maintainer's survey and
  the members' captures, §10). `tools/templates/` (`npm run cut:templates`) cuts every photo mode glyph and every
  booster coordinate character, labels them from `expected.json`, and averages each character's crops (each
  aligned to the average of the round before) into `public/glyphs/templates.json`: 30 × 30 units for the glyphs
  and 12 × 16 for the coordinate characters. It first reports the templates' accuracy with each system held out
  (5 folds by system); at corpus commit `cdf9780`: every one of the 1,260 glyphs and 1,648 characters right, the
  smallest margin of a right glyph 0.07 (99.5% above 0.12), of a right character 0.006 (99.5% above 0.07). Rerun
  it when the corpus lock moves. Almgaen's strip reads `1 0A1 F3 545 C3E`, the address in §3.
- The file is never imported or bundled: the server serves it at `/glyphs/templates.json` like the font files,
  the worker fetches it (`connect-src 'self'`), and the Node tests read it from disk. The portal glyph designs
  and the game's typeface are Hello Games' (No Man's Sky): the contributors' CC0 1.0 dedication covers only
  their own rights in the crops, as for the corpus (§10); `public/glyphs/LICENSE` says so and `README.md`
  credits the designs to Hello Games. Kept a separate file, the game's designs never share a file with AGPL
  code (§1, §9).

The weights, the training code, the data format and the fixtures are all in the repository, and the corpus is public
(§10), so anyone can reproduce the model or retrain and fine-tune it on their own screenshots.

**Risk.** If splitting into characters fails too often on a field (touching letters in small text), that field
moves to a small sequence model (CTC) in the same plain-TypeScript style. The corpus harness (§10) shows which
fields need it.

## 6. Reliability

Each field has a **status**, shown in the review form and kept in the record:

| Status | Meaning |
| --- | --- |
| `confirmed` | Read and valid, and either from a closed list with high confidence, read the same on two screens, or free text read with high confidence from the field's highest-precedence source (§4) |
| `read` | Read and valid, but only once, and free text (names) or not high confidence |
| `conflict` | Two readings from the same source disagree, or glyphs and coordinates do not convert into each other (§4). Both readings are shown and the player picks. A lower source's different reading is only a note |
| `missing` | Not read yet, or read but rejected |
| `edited` | Typed or corrected by the player |

Rules:

- **Closed lists:** dominant lifeform, economy type, wealth, conflict, water, dissonance and galaxy must match a known value;
  the stellar class must parse as a valid class (`G5p`: spectral class, number, optional peculiarity letters). The
  match is a constrained decode: the recognizer's character probabilities are scored against each allowed value,
  so a reading is either one of them with a margin or nothing.
- **Formats:** the signal booster shows a letter prefix and four hex groups (`LAGU:043D:0072:0D44:00A1`). The
  prefix is a label the game generates; the app stores it as read (`boosterPrefix`) and never uses it in the
  conversion. The coordinates are the four groups `XXXX:YYYY:ZZZZ:SSSS`; SSSS must start with `0`, since the
  portal address holds the system index in three digits (SSS), and X and Z with `0`, Y with `00`, since the
  region is 12 bits by 8 by 12, or the reading is rejected. A portal address is
  exactly 12 glyphs; coordinates and address must agree when both exist. Percentages are signed
  numbers; dates are parsed in both orders and an ambiguous one (both parts ≤ 12 and different) asks the player, who can set
  their date order once in Settings.
- **Free text** (system, planet and discoverer names) is confirmed by two screens showing the same name, or by one
  reading from the field's highest-precedence source in §4's order (for the system name, `discoveries`; a clean
  galaxy map name alone stays `read`) in which every character is above the confirmation threshold. A field
  with one source (the discoverer, planet and moon names) is confirmed that way or by the player; a name
  that is cut off or has a weak character stays `read`.
- **Names in the game's font:** a capital I and a lowercase l are the same stroke, so names are read with the two as
  one shape, and the **name rule** picks the letter: a capital I at the start of a word and in a word of capitals
  only (`XVIII`, `HTF`), a lowercase l inside a word with lowercase letters. The capitals that are their lowercase
  letter made larger (C, O, S, V, W, X, Z) count as one shape each too, and their height picks the case: a capital
  rises at least `CASE_RISE` (1.15) times the line's x-height above the baseline, which the line's other letters,
  digits and slash tell (in the corpus, capitals rise at least 1.27 x-heights and lowercase letters at most 1.00);
  where nothing tells it, the network's case stands. The stroke and the dotless i are one group by height too: a
  short stem is an i, a tall one the stroke (I or l by the name rule), and a stem joined with a small mark wholly above it is a
  dotted i when the network reads an i too (a stroke broken in two, even near its top, is not). A mark wider than
  the narrow character it is read as can be (`WIDEST`: a t, an r, an f, a j, a stem, a 1, a hyphen or a slash, a
  quarter wider than any on the corpus; an apostrophe or a full stop, which no corpus name has, the stem's width) is
  two touching characters, as "tt" and "rt" touch: it is read as its two halves, or the name is not read, and so is a
  half too wide for its own character. A space is read from the gap between two letters less what each letter's sides add (`SIDES`: the open
  side of an r or a y, the bare stem of an l), and a gap that could be either (`UNSURE_GAP`) leaves the name
  unread. Digits are never split by a space nor a slash set apart
  (`Ibata 17/G8`). Every name in the corpus follows these rules. A name too long for
  its place scrolls in it: a reading that may be part of a scrolling name is not read (§5). Planet and moon names
  are read only when the discoveries list shows as many of each as its counts line says. On the counts line, a
  singular word ("1 MOON") is read as 1 only when the digit before it is a stem: narrow and read as 1, I, l or i,
  never another digit before a word whose S was lost.
- **Never guess:** a character or glyph below its threshold leaves the field `missing` with the crop shown,
  rather than a plausible wrong value. Thresholds are tuned on the corpus so that wrong values stay below the
  target in §10.
- **The crop beside every field.** The review form shows each value next to the part of the screenshot it came
  from, with weak characters highlighted, so checking takes a glance.

The closed lists (lifeforms, economies, wealth levels, conflict levels, water and dissonance, galaxies, …) live in
`src/lib/vocabulary.ts`. They are compiled from the corpus and from what members confirm, not copied from a wiki,
so they carry no other licence.

## 7. Records and the local database

A **record** is a system (later a planet) with its fields, each field holding its value, status and **readings**:
the screen type, the raw text, the confidence and when it was read. The screenshot is dropped as soon as the
player moves to the next one; only these readings remain.

- **Current record.** Scans go into the current record. Which system a screenshot shows decides whether it
  belongs there; when it shows another system, the app asks: add to this record, or start a new one.
  - **Photo mode and signal booster:** by address. The same galaxy and the same address without the planet
    index (the first glyph, usually `0` in space and a planet's number on its surface) is the same system.
  - **Galaxy map:** it shows the selected system, which may be a neighbour. It belongs to the current record when
    its panel says "(Current Location)" or its name is the record's name; otherwise it is another system.
  - **Discoveries, analysis visor, exploration guide:** they show the system the player is in. A name that
    differs from the record's name counts only when it comes from the same source as the record's name or a
    higher one (§4); a different name from a lower source, such as the guide before a rename, is a note.
- **Saving is optional.** The player can work without saving (copy or export, then leave) or save records to the
  browser database.
- **The browser database** is IndexedDB (`agt_screenshot_scanner`), with one store per record type. It holds only
  what the player created, never server data, so it meets FE-3 (which forbids caching *API* data on the client and
  service workers; the app has neither). `AGENTS.md` will say so, so no one later mistakes it for a cache.
- **Browser storage is not a backup.** The app asks for `navigator.storage.persist()`, shows whether the browser
  granted it, and reminds the player to save a database file after changes.
- **Database file.** *Save database* downloads one JSON file (§8) with every record; *Open database* reads one
  back, either replacing the browser database or merging into it (same galaxy and the same address without
  the planet index, or the same name and galaxy → one record, with conflicts shown).
- **Records list.** Search by name, filter by galaxy and region, sort, open a record to review or delete it.

## 8. Copy and export

| Format | What | Notes |
| --- | --- | --- |
| Copy | One field, or a whole record as labelled text | Clipboard API, with a confirmation in a live region |
| JSON | The database file, and any selection of records | Versioned (`format: "agt-screenshot-scanner"`, `version`), published as a JSON Schema in `docs/` and checked in the tests. Imports read every older version |
| CSV | `systems.csv` (planets later), one row per record, RFC 4180, UTF-8 with BOM for Excel | Numeric fields are written as plain numbers (`-12.5`), never neutralized. Any other value starting with `=`, `+`, `-`, `@`, tab or CR is neutralized as LOG-22 does, so a name can't run as a formula; an option turns it off for tools other than spreadsheets |
| TSV | The same rows, for pasting into a sheet | Also on the clipboard; the same neutralization rule as CSV, since it is pasted straight into sheets |
| Markdown | A table of the selected records | For Discord and GitHub |

Exports carry values only, not statuses or readings, except the JSON database file, which keeps everything. Later
formats (a wiki infobox, SQLite) are possible; SQLite would need sql.js and WebAssembly (§5), so it waits for a
reason.

## 9. Architecture

**Client** (React 19 + Vite, `index.html` → `src/`): the scan page (drop zone or file picker, screen type
dropdown, the screenshot with its detected regions, the review form with statuses and crops, the checklist), the
records list, a record's page, export, and the settings dialog (language, time zone, text size, date order,
layout profiles). No router (`?page=records`, `?record=<id>`, FE-4). The recognizer's worker loads only on the scan page
and is cached as a hashed `/assets/` file (SRV-9); it fetches the model (`/recognizer/model.json`, `model.bin`)
and the glyph templates (`/glyphs/templates.json`), which are served as their own files, never bundled.

**Server** (Fastify 5, `server/`): the spec's skeleton and nothing more:

- static files, `GET /api/health`, `GET /api/settings/public`;
- the Admin: first-run setup, sign-in, password change, the dashboard (`admin.html` → `src/admin/`) with the
  Settings, Server log, Audit log, Backup & restore and Account tabs;
- SQLite with the Admin, its sessions and the settings; the log store; backups of that data (§12 of the spec).

The server has no member accounts, no AGT sign-in, no uploads, no anonymous writes (so no ALTCHA, §11), no
Discord and no outbound requests.

**Licence and source (AGPL §13).** The footer has a **Source code** link to the exact code the server runs. The
build writes it into the bundle: the repository URL from `package.json` (`repository.url`) and the commit it
was built from, giving `<repository>/tree/<commit>`, so builds between releases and modified forks link to their own
code. The build takes the commit from the `SOURCE_COMMIT` environment variable when it is set and not empty (Compose
passes an empty string when it is unset), otherwise from `git rev-parse HEAD`.
The Docker build has no `.git` (DEP-1's `.dockerignore`), so the Dockerfile declares `ARG SOURCE_COMMIT`,
`docker-compose.yml` passes `build.args: SOURCE_COMMIT: ${SOURCE_COMMIT:-}`, and the README's install steps run
`SOURCE_COMMIT=$(git rev-parse HEAD) docker compose build`. With no commit known, the link points at the version's
tag when the version is released (no `-` suffix and no unreleased CHANGELOG heading), and at the repository's
default branch otherwise, never at a tag that doesn't exist. `README.md` tells forks
to set `repository.url` to their own repository, since AGPL §13 makes the person running a modified version offer
its source. `LICENSE` holds the AGPL text; `README.md` explains the licence and lists the fonts and the
fixtures and the glyph templates under their own licences, and credits the game's content in them to Hello Games
(§5). The fonts are bundled unmodified and keep their licences (UI-15), NMS Glyphs Mono's CC BY-NC-SA 4.0
included, which is not a free licence and allows non-commercial use only.

`scripts/check-licenses.mjs` runs in CI over every package in `package-lock.json` and fails on any licence outside
its allowlist of SPDX IDs:

- **Every package:** `MIT`, `ISC`, `0BSD`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `MPL-2.0`, `CC0-1.0`,
  `Unlicense`, `BlueOak-1.0.0`, `Zlib`, and the `-only` and `-or-later` forms of `LGPL-2.1`, `LGPL-3.0`,
  `GPL-3.0` and `AGPL-3.0`, plus `GPL-2.0-or-later` (all compatible with AGPL-3.0-or-later; `axe-core`, used by
  the TEST-6 checks, is MPL-2.0).
- **Dev-only packages** (`"dev": true` in the lockfile, never bundled or served) may also be `CC-BY-4.0`, the
  licence of `caniuse-lite`'s browser data, which Vite's toolchain reads at build time.

An SPDX expression with `OR` passes when one choice is allowed; `AND` needs every part. A licence joins the list
only with a reason in the PR.

## 10. Test corpus

- **Corpus: public, CC0 1.0.** The repository `agtdarkshadow04/agt_screenshot_scanner_corpus`, created in
  step 3 of the delivery plan (§12) with the maintainer's survey. Every screenshot is renamed
  `<galaxy>/<system-id>/<screen-type>-<n>.<ext>`, with each system's `expected.json` (the values the app must read,
  per screen) and a `corpus.json` index (platform, resolution, HUD scale, game version, contributor, the permission
  and its date). A screenshot goes in only once its contributor has given the CC0 permission and `corpus.json`
  records it; screenshots given under the earlier "never published" permission stay out until their contributor
  gives the new one (all three contributors had by the time the corpus went public). Every contributor dedicates
  their own rights in their screenshots to the public domain (CC0 1.0);
  the game's interface, artwork and text they show remain Hello Games' (No Man's Sky), and the corpus's `README.md`
  and this repository's `README.md` say so. Screenshots are committed only after their metadata is stripped
  (capture IDs, timestamps, comments, Exif, XMP; the corpus's `tools/strip_metadata.py`, which checks that the
  pixels are unchanged). CI checks the corpus out with no credentials and no key or secret: `actions/checkout`
  with `repository: agtdarkshadow04/agt_screenshot_scanner_corpus`, `ref` set to the commit in
  `tests/corpus/corpus.lock` and `fetch-depth: 1`, so it fetches that one commit (about 650 MB of images), never
  the history. `actions/cache` keeps the checkout keyed by that commit, so runs download it only when the lock
  changes; PRs from forks read the cache the base branch saved.
- **Fixtures.** A few screenshots per screen type and setup, copied from the corpus into `tests/fixtures/screens/`
  with their expected values, gamertags included. `npm test` runs the whole reading pipeline on them without
  fetching anything.
- **The classifier trains on the test screenshots too.** Every uncropped screenshot is training data, because
  almost every discoveries, photo mode, visor, booster and guide screenshot is a test one. Its own accuracy on the
  corpus therefore says little; held out, it ranks the true type first about 99% of the time on unseen systems and
  about 70% on an unseen setup. Detection does not rest on it: the landmarks decide, and they are measured on
  every screenshot (`tools/detect/measure.ts`).
- **`npm run test:corpus`** runs the whole pipeline over the corpus and reports, per screen type, field and
  setup: correct, wrong, missing, and the detection accuracy. CI runs it on every PR, forks included, and
  fails when:
  - a screenshot that was read correctly is now wrong, or
  - a rate falls below its target.
- **Targets** (for the corpus's setups):
  - Screen type detection: 100% correct or asked; never a wrong type.
  - Wrong values (confirmed or read, but not what the screen shows): **0** for confirmed fields, and at most
    **0.5%** of read fields.
  - Required fields filled: at least **98%** of required-screen scans.
- **Contributions.** `CONTRIBUTING.md` holds the collection guide and the permission members give: their
  screenshots are published in the corpus under CC0 1.0 and used to test and train AGT Screenshot Scanner. Members
  send their screenshots, setup details and permission directly to the maintainer, not through GitHub, so nothing
  is public before the metadata is stripped and the permission checked; the maintainer keeps the messages that gave
  it. Each contribution adds its setup to the corpus and to the targets. Screenshots are published as they are,
  with any player names the game shows, and once added they are final: they are not removed.

## 11. Deviations to record in `AGENTS.md`

None expected. The local database is in line with FE-3 (§7), and the recognizer needs no WebAssembly (§5). If a
fallback to WebAssembly is ever needed, it is an app-level SEC-1 row, agreed with the maintainer first.

## 12. Delivery plan

One issue per step, each one or more PRs (WF-3). Versions are pre-1.0 (VER-7).

1. **Registry.** agtdarkshadow04/agt_webapp_specification#99 (`screenshot-scanner`, port 8085). Merged before
   code (NAME-1).
2. **Skeleton.** Built from the reference implementation at the spec's Reference version, without members,
   uploads or anonymous writes: server, Admin dashboard, settings, log store, backups, the UI-7 chrome with the
   Source code link, translations, Docker and systemd installs, CI with the licence check, `AGENTS.md`,
   `README.md`, `CHANGELOG.md`.
3. **Corpus.** Create the corpus repository, repackage the Bevais survey and the members' captures into
   it, classify the screen types, bootstrap and review `expected.json` (only the fields each screen is a source
   of, §4); publish the corpus (CC0 1.0), commit the fixtures and the corpus harness (recording the
   baseline).
4. **Image core.** RGBA helpers, thresholding, connected components, landmarks, panel location, screen type
   detection with its thumbnail classifier.
5. **Location.** Glyph reader, coordinates reader, the address conversion, the `photo-mode` and `signal-booster`
   screens.
6. **Text recognizer.** The training tools, the model, the closed lists and the constrained decode, the
   required `galaxy-map` and `discoveries` screens.
7. **Other screens.** `analysis-visor`, `exploration-guide`, the field precedence of §4 and the record matching
   of §7.
8. **Scan page.** Upload, Auto and the dropdown, the review form with statuses and crops, the checklist, merging,
   layout profiles.
9. **Local database and export.** IndexedDB, persistence, the database file, merge on import, the records list,
   copy, JSON, CSV, TSV, Markdown.
10. **More setups.** Each set of member captures: add to the corpus, fix what it breaks, raise the targets.
11. **1.0.0.** Systems complete, the TEST-6..TEST-9 release checks.
12. **After 1.0:** planets (needs planet screenshots), then creatures, flora and the other survey types, then
    other game languages.

## 13. Open questions

1. **CSV neutralization default:** on (the plan above: safe in spreadsheets, numbers left as numbers) or off
   (every value exactly as read)?
2. **Planet screens:** which ones to capture for planets (discoveries page entry, analysis visor on the planet,
   the planet's exploration page), when planets come up.
3. **Game updates:** Hello Games changes the UI now and then. The plan is to detect a screen that matches no
   known layout and ask for the type and crops, and to add the new layout to the corpus. Is a version note per
   contribution enough to track that?
