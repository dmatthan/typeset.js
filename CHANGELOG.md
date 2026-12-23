# Changelog

Changes since 0.3.0. Earlier changes are in the commit history.

## 0.5.0 (2026-12-23)

### Features

- **reader:** One highlight over a passage of several paragraphs (#130)
- **package:** Readers' notes are the app's; an embed takes none (#137)
- **ingest:** Say what more kinds of files are (#217)
- **ingest:** Keep every page of a fixed-layout book, and say so (#226)
- **package:** Turn the pages from the page, and a guide from epub.js (#230)
- **reader:** Turn from right to left where the book says so (#231)
- **reader:** Arrows in any box, unless the page turns them off (#239)
- **reader:** Let a page scroll past the book in its box (#241)

### Fixes

- **deps:** Update dependencies with security advisories (#49)
- **ingest:** Name no product in the importers' messages (#52)
- **engine:** Align doc comments and build report with serde (#112)
- **ui:** Draw the focus ring for the keyboard only, in one rule (#127)
- **press:** Keep words' widths by their text, not a hash of it (#160)
- **press:** Measure a space in the style of its text (#172)
- **engine:** Follow short paragraphs and unspaced writing (#181)
- **ingest:** Keep what a block holds beside its words (#177)
- **press:** Lay out long unbroken lines without a crash or a freeze (#179)
- **package:** Keep a site's own files when updating the reader's folder (#185)
- **ingest:** Read deeply nested pages, and answer when the engine stops (#183)
- **package:** Open, change and close an embedded book reliably (#187)
- **reader:** Keep what a full storage could not take, and say so (#193)
- **package:** Show typeset-open's cover, and open its link as the book (#189)
- **reader:** Keep the place in a book left or changed while it opens (#195)
- **reader:** Fetch a typeface again that did not come (#197)
- **ingest:** Keep short sections and those named like the book (#199)
- **press:** Hyphens at soft hyphens, headings and wide tables in place (#207)
- **ingest:** Keep notes and links wherever a book puts them (#201)
- **ingest:** Read older encodings, tall cells and numbered verses (#203)
- **reader:** Keep what two tabs, two devices or a lost connection change (#213)
- **ingest:** Keep all the text of Word, Markdown and text files (#205)
- **reader:** Carry a reader's place and bookmarks to a changed book (#221)
- **ingest:** Write every note and comment where it belongs (#209)
- **ingest:** Refuse a file that unpacks to more than a book (#211)
- **package:** Read a remembered book again with a newer importer (#228)
- **package:** Say when the reader's folder is not served (#229)
- **reader:** Keep every corrected line inside its margin (#238)
- **reader:** Draw only with the faces the lines were measured in (#245)
- **package:** Let Safari's bars follow the book's paper (#249)
- **repo:** Measure a first visit with the browser's cache on (#264)

### Performance

- **ui:** Show the themes' faces by small previews (#240)
- **package:** Fetch a book as the reader nears it (#246)
- **engine:** Fetch only the part of a fallback face a book needs (#266)

### Structure

- **reader:** Split the Reader class by job (#39)
- **press:** Move table setting into its own module (#41)
- **ingest:** Move the walker's whole-block handlers into a module (#42)
- **model:** Read only the saved forms a release wrote (#44)
- **ui:** Give the focus trap and repeated styles one home each (#46)
- **ui:** Give text fields and round buttons one style each (#73)
- **press:** Split set_paras by the kind of block it sets (#85)
- **press:** Split set_table into its steps (#86)
- **engine:** Split anchor placement into its steps (#87)
- **ingest:** Split EPUB parsing into the package and its documents (#88)
- **ingest:** Read Markdown's events through a Reader (#89)
- **ingest:** Split plain-text parsing into its steps (#90)
- **ingest:** Split manuscript assembly into its steps (#91)
- **ingest:** Split EPUB section shaping into its steps (#92)
- **ingest:** Split the EPUB writer into its parts (#93)
- **ingest:** Split the XHTML block reader by element kind (#94)
- **ingest:** Read Word paragraphs through a Reading (#95)
- **ui:** Rename Chip's margin constant to EDGE (#105)
- **engine:** Type the web build's engine calls end to end (#118)
- **repo:** Give chapter naming, head leading and fonts one owner (#132)
- **press:** Name the line breaker's variables for what they hold (#134)
- **repo:** Remove what nothing uses; keep the fault for tests only (#135)
- **package:** Build the embed page from its own source, one policy (#138)
- **ui:** Call the moving columns the track; Sheet becomes SheetId (#139)
- **model:** Give UTF-16 offsets a module of their own (#142)
- **model:** Move the importers' toolkit to ingest (#143)
- **ingest:** Keep the EPUB's styles and rich blocks under epub/ (#153)
- **engine:** Keep a book's layouts by the request they answer (#155)
- **repo:** Move press and search code to the crates that use it (#156)
- **ingest:** Group the EPUB walker's state and simplify the lead-in (#157)
- **reader:** Name the notes a reader holds by whose they are (#171)
- **reader:** Call the column index col, in the code and on the page (#173)
- **ui:** Name the dialogs as dialogs and mount each in one place (#174)
- **ui:** One way to a note: its dot, and the note's dialog (#244)
- **repo:** Remove the desktop app (#252)
- **repo:** The reader alone, and the site as static pages (#253)
- **reader:** Nothing kept only for the app (#256)
- **engine:** The engine does what the reader asks (#257)

### Documentation

- **engine:** Name what each letter of the engine's book data holds (#136)
- **repo:** Correct the nightly checks and the engine's size (#222)
- **repo:** One product throughout (#258)

### Tests

- **press:** Build the test books and parameters in one place (#45)
- **package:** Count the columns in view in the Help keys test (#54)
- **reader:** Count the fade's frames as the compositor can deliver them (#80)
- **press:** Record the layout and compare serial with parallel (#84)
- **ingest:** Fail the fuzzing run on a panic and run it in CI (#98)
- **ingest:** Read the real-book tests' books from the fixtures (#99)
- **engine:** Hold the layout parameters to one record on both sides (#100)
- **reader:** Read a download's name as WebKit reports it (#114)
- **package:** Bring the reader's bar back before pressing its buttons (#154)
- **repo:** Split the browser tests by feature, no spec past 800 lines (#175)
- **repo:** Unit tests for the app's pure modules and the service (#223)
- **repo:** The reader's tests read on the reader's own page (#251)
- **ui:** Wait for the bar to go before reading a view (#261)
- **engine:** Make a note in one helper (#262)

### Build and CI

- **repo:** Pin the Rust, Node and wasm-bindgen versions in one place (#40)
- **repo:** Make the fast gate report causes and set up a clone (#50)
- **deps:** Audit dependencies and automate updates (#51)
- **repo:** Run the checks as parallel jobs and WebKit nightly (#70)
- **deps:** Update harfrust and read-fonts together (#71)
- **deps:** Bump the cargo group with 4 updates (#65)
- **deps:** Bump scraper from 0.27.0 to 0.29.0 (#67)
- **deps:** Bump actions/checkout from 5 to 7 (#55)
- **deps:** Bump actions/upload-artifact from 4 to 7 (#57)
- **deps:** Bump @types/node from 24.19.2 to 26.6.10 in /app (#63)
- **deps:** Bump imagesize from 0.14.0 to 0.15.0 (#68)
- **deps:** Bump actions/setup-node from 5 to 7 (#56)
- **deps:** Update knip to 6 and drop the export it finds unused (#74)
- **repo:** Check the JavaScript that ships as written (#82)
- **repo:** Limit Rust functions to 100 lines (#83)
- **deps:** Bump the cargo group with 2 updates (#109)
- **deps:** Bump the app group in /app with 6 updates (#107)
- **deps:** Update serde_json past RUSTSEC-2026-0649 (#115)
- **deps:** Update TypeScript to 6 and hold 7 for svelte-check (#119)
- **deps:** Bump rustc-hash from 2.1.3 to 2.1.4 in the cargo group (#122)
- **deps:** Update Vite to 8 and its Svelte plugin to 7 (#120)
- **repo:** Check layers with dependency-cruiser and lint with ESLint (#121)
- **repo:** Lint promises and handle the two that lost errors (#129)
- **deps:** Bump the app group across 1 directory with 3 updates (#124)
- **repo:** Make the fonts, patterns and shadows reproducible (#133)
- **deps:** Bump serde from 1.0.229 to 1.0.230 in the cargo group (#145)
- **deps:** Bump knip from 6.53.0 to 6.54.0 in /app in the app group (#146)
- **deps:** Bump the cargo group with 3 updates (#149)
- **deps:** Bump the app group in /app with 10 updates (#152)
- **repo:** Make the bench scripts run from a clone (#158)
- **deps:** Bump zip from 9.9.0 to 9.10.0 (#254)
- **deps:** Bump the app group in /app with 4 updates (#255)

### Other

- **repo:** Merge main
## 0.4.0 (2026-11-28)

### Documentation

- **repo:** Add contributing guide, security policy and templates (#4)

### Build and CI

- **repo:** Check pull request titles (#5)
- **repo:** Release the package, desktop app and zip under one version (#6)
