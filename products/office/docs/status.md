# What exists, and how far it is proven

The latest release is in the [changelog](../CHANGELOG.md). [release-1.md](release-1.md) says what is in version 1 and what is not, and the [guide](guide/run-it.md) how to install it.

Built and checked locally on macOS with Apple silicon since 18 December 2026. The source is public. Local results are tied to the revisions listed below. No hosted service or registry package is provided.

**Release decision: for trials. Customer distribution stays on hold.** [RELEASING.md](../RELEASING.md) says what every release has to pass and what it does without. All 241 planned capabilities have tests. The outstanding Office comparisons, formula differences and performance limits matter for customer use.

## Version 1 and previews

Version 1 is Sheets, Documents and Decks. [release-1.md](release-1.md) lists what is in it. Exporting one of the three to PDF is part of version 1 and is not a preview.

Preview means you can use it now, but it may change without our compatibility promise. Do not keep important files in it yet.

| Preview | Known limits |
| --- | --- |
| PDF editing | In our check of 400 ordinary PDFs, all opened and their first page was displayed, and 48 of 50 trial changes to a line of text worked. Scanned pages have no text to edit. Text in Chinese, Thai, Hindi, Hebrew and some other scripts can often not be changed. Changing a signed PDF makes its signature invalid. Watermarks, page numbers, Bates numbers and layers work only in simple PDFs |

A server has PDF editing only if its owner turns it on. See [the settings](guide/run-it.md#settings-for-previews).

## What you can do with it today

| Part | What works |
| --- | --- |
| Spreadsheets, decks and documents | Open, edit, comment, undo, compare versions, work in drafts and merge them. Save as Office files, PDF and pictures |
| Many people at once | Everybody sees changes while they are made. A place is held while somebody types in it. If two people change the same number, a person decides. An agent can suggest, and decides if a person asks it to |
| Reports and comparisons | A form that runs a workbook report with 1 to 64 inputs. Two documents compared, with the differences as tracked changes. A deck saved as an MP4 film in the browser |
| Passwords | A person can upload an Office file that is locked with a password, and download a locked copy. An agent never handles the password |
| Agents | 14 tools over MCP, and the same 14 over HTTP. An agent reads, edits, searches, traces and downloads. Sharing and deleting wait for a person |
| Linked numbers | A number in a deck, document or other spreadsheet knows its source cell, and follows it when rows are inserted, sorted or moved. A changed or missing source is shown |
| Access | Each file has its own access. Organisations are kept apart by the database itself |
| Your own application | React parts for the editors beside a chat, or the whole page in a frame. See [the guide](guide/put-it-in-your-app.md) |
| Running it | On one computer, or as a container with a backup. See [how to run it](guide/run-it.md) |
| Trial, plans, deleting, moving out | Built and tested without a payment or email service |

## What was tested

These results come from the build of 20 December. The files that real Office opened on 23 December, and the comparison of 16,601 calls with Excel, are in [known-gaps.md](known-gaps.md#what-real-office-has-opened-and-compared).

| Check | Evidence |
| --- | --- |
| Local release check | 6,312 tests passed in 486 files. The customer gate classified 86 capabilities as proven, 71 as awaiting Office comparisons and 84 as awaiting owner review. No test was missing or failing. |
| Code checks | All three type checks, 21 local lint rules, Oxlint, and 451 examples for 27 rules passed. Tests name 241 of 241 capabilities and 47 of 47 known gaps. Coverage alone does not establish correctness. |
| Browser editors | 235 spreadsheet, 218 deck and 205 document checks passed. All 14 local workbooks opened and 118 sheets scrolled. Of 43 public decks, 40 were changed and reopened and three had no movable shape. Of 36 public documents, 33 accepted typing and three damaged files were refused. |
| Server and chat | Deck and document server runs passed. The spreadsheet server passed the functional checks. Its idle CPU result depends on preceding activity, as detailed below. Four inspected chat scenarios covered opening and closing an offered file, reconnection after a lost update, links from uploads to reviews, and protection of unsaved text. Delaying the agent and downloading editor code slowly reproduced a layout shift. The repaired page measured zero shift. |
| Spreadsheet edits | An independent ledger agreed with 10,200 steps across seeds 31–33. All 305 snapshots matched a fresh reopen and 25,388 text readings matched. Earlier long random runs covered about 1.7 million steps after repairs. Neither run establishes long-term service reliability. |
| Generated files | Microsoft Open XML validation reported zero faults in 10,030 generated files. The complete real-file check passed, including random recalculation, LibreOffice checks and 1,011 tests. |
| Public files | Opened 463/496 workbooks, 695/718 documents and 345/362 decks. The preservation check found no unexplained loss or new fault across 1,833, 2,524 and 1,128 saves respectively. The 73 files that did not open are outside that result. |
| Local models | All 14 workbooks survived saving and reopening. Across 12 calculation models, 1,042,580 results matched exactly and 596 to 14 digits. There were 19 known differences and 3,972 results only Excel could verify. |
| Other calculation checks | No unexplained differences in 709 public workbooks saved by Excel. LibreOffice agreed on 13,647 of 15,520 calls, with 1,873 documented differences. See the separate Excel comparison below. |
| Distribution | Eight local packages. An empty project following the guide passed 5/5 checks, including TypeScript compilation, sign-in during file opening and saving an edit. The Linux ARM64 bundle with picture support passed 70/70 checks, backup and restore 21/21, and upgrade and rollback against `dd92f9f` 116/116. The dependency inventory checked 126 libraries. |
| Contract | The first local baseline records 13 actions, 181 edits and 188 kinds of history step. The comparison found no breaking changes or changes needing review. |

The local artifacts are in `packaging/dist/archives/` and `packaging/dist/office-0.7.0-arm64.tar.gz`. They stay outside Git.

## Where it does not reach its own limits

Speed was not measured on the first beta. All numbers here are from earlier builds.

On one of them the dedicated speed suite passed 20 of 21 in the full run. At quarter CPU speed the scrolling test missed 6 of 298 frames. The standalone repeat missed zero. This target was not consistently met. Timings below are local observations.

| Operation | Target | Measured |
| --- | --- | --- |
| First picture beside chat, 200,000 cells | 1 s | 146, 146 and 167 ms |
| Search in 10,000 files | 500 ms at the 95th percentile | 335 ms alone, 99/100 in the first five. In a busy run this reached 845 ms. |
| Search in 50,000 files | 500 ms | 800–1,500 ms in earlier runs |
| Ordinary cell change | 100 ms | 9–12 ms at the 95th percentile in the largest models |
| Insert or delete rows in 200,000 rows | 100 ms | About 200 ms in earlier runs |
| Stop access to an open editor | 1 s | Up to 1.5 s in earlier runs |
| Live editor at rest | Below 5 ms CPU per second | 6.1 and 5.6 ms after the full sequence, 2.8 ms alone. A diagnostic run measured 7.2 ms as heap use fell by 12.7 MB, then 2.9 and 3.2 ms. The cause of the first interval is unconfirmed. |
| Full calculation | 200 ms | 169–185 ms warm, 289–301 ms on first calculation |
| Open a large model and memory use | 5 s and 500 MB | 1.7 s and 314–315 MB |
| Open workspace and folder | 1 s and 100 ms | 841–847 ms for the workspace, 30–62 ms to open a 505-file folder |
| Key to screen | 50 ms | Up to 17 ms for letters and 21 ms for arrows. Enter followed by a letter took up to 64 ms against 100 ms. |

The large edit check measured 267 ms of work for 5,000 independent formulas and 204 ms for 50 rows with totals. For a 400-formula edit it measured 16 ms on both 4,000- and 32,000-formula sheets.

## What is not built

- A connection to a payment company, and the sending of letters.
- Sites, and sharing between organisations. Both are planned for later.
- Inserting or removing rows and columns in a workbook with buttons, form controls, embedded objects or old macro sheets. Macros alone do not prevent it. They stay in the file and never run.
- Passwords from agents. A person types the password into our own page, and an agent only passes on the address.
- Writing every change to a document as a tracked change. Simple text changes can be. Fields and changes over several paragraphs cannot.
- Editing text inside a text box of an uploaded document, unless the box is plain and all its text has the same look.
- A font for Chinese, Japanese and Korean. Such text is kept, and drawn only if the computer has a font.
- Sheets that run from right to left are drawn from left to right.
- A message to connected agents when their tools change. This release announces 43 more edits: 13 for spreadsheets, 11 for documents and 19 for decks. Agents find them in the list of edits from this version on.

The known limits of each part are listed where the part is described: [spreadsheets for viewers, decks, charts, documents and the server](implementation-plan.md), [hosting](hosting.md#what-is-not-built), [agents](guide/agents.md#limits).

## What is not proven

1. **Office compatibility.** Excel, PowerPoint and Word for Mac 16.118 opened our test files without a repair, and [known-gaps.md](known-gaps.md#what-real-office-has-opened-and-compared) lists what was compared in them. Most of this ran on earlier commits than the beta. In the customer check of 20 December, 71 of the 241 original capabilities still needed a comparison with real Office and 84 the owner's review. That check has not been repeated for the beta. No sign-off was inferred from a file opening.
2. **Calculations.** The checked-in Excel examples and public workbooks meet the minimum sample requirements. They cover matching cases. On 23 December, 16,598 of 16,601 calls of 269 functions agreed with Excel for Mac, both with the Mac character set. With our normal setting 59 more calls of CHAR and CODE differ. The other 214 functions have no call in this comparison. [known-gaps.md](known-gaps.md#where-our-numbers-differ-from-excel-on-purpose) has examples where we differ on purpose. The comparison of 20 December still differed in 222 of 15,756 calls. TODAY and NOW use separate clock tests. For a fresh comparison, run `node packages/checks/run/functions.mjs --workbook calls.xlsx`, calculate and save in Excel, then run `node packages/checks/run/functions.mjs --answers calls.xlsx --all`. Review the differences before relying on financial results.
3. **Page appearance.** Automated image comparisons use LibreOffice. No minimum similarity score is set. Selected browser screens were inspected. The inner editor files were checked by tooling and targeted reading, without a complete line-by-line read.
4. **Agents.** The 50 tasks with real agents remain untested. Scripted chat tests use the example agent.
5. **Other environments.** Windows, Safari, Firefox, touch, screen readers, Asian-language input methods, real sign-in providers, integration in an external chat application and the container on Intel remain unverified.
6. **Hosting.** No production traffic, real tenants or internet latency were tested. Local results do not predict hosted capacity.

## Other limits a user can encounter

- An Excel copy keeps a formula that reads another workbook only while the file has its link to that workbook and the number is up to date. Otherwise the last number or `#N/A` stands in its place, with a note. A sensitivity table with a deleted input keeps the old numbers marked stale. A circular calculation that never settles depends on the number of passes. Check SUBTOTAL on manually hidden rows. Linked pastes stop at 500 cells. A note cannot be copied over a comment. A concurrent sheet copy captures the state before or after the other change.
- Page numbers in an edited table of contents use the local layout. Nested fields can be wrong. Editing comments from before Office 2013 loses reply links. Undoing a move can require review if a neighbouring slide or shape changed.
- Hidden slides reach viewers and search includes hidden rows. Hiding content is unsuitable for restricting access. Search does not find folders by name.
- One key permits 600 requests per minute, roughly 13 cold page loads. Exceeding it or opening an unknown address can show raw JSON. Switching users drops unsent work.
- One missing file blocks new backups. Moving a restore to another machine requires confirmation. Access restored after the backup may be revoked again on restore.
- Missing linked numbers are covered in the editor and marked `[number missing]` on download. IFERROR around a lost number can show `#REF!` in the editor. Chat state clears when access ends. TODAY updates at the first edit. Strict Office files save in the usual format.

## Decisions before wider use

The owner approved the original 13 exceptions and scoped access to internals for local checks. [The exception list](../exceptions.json) now has 10 product and 14 test entries through 31 December 2027. One obsolete entry was removed. Test imports are limited to named modules.

Commercial rights to the licensed research remain unresolved. No licensed workbooks are distributed. A public service still needs hosting accounts, a domain, a name, prices and licence terms. Further interoperability evidence needs representative add-in models, decks and reports. No commit hooks, scheduled runs or paid agent jobs were enabled.

## Workbook sources and chart analysis

The 3635c4d local package checks passed 70 smoke, 21 restore and 5 guide cases. Later targeted checks cover the editor and local SDK for linked workbooks, linear fits, and fixed, percentage and paired error bars. Histogram and Pareto snapshots are also available. A distribution summary in the SDK includes whiskers and outliers. Editable box plots remain open. The [coverage record](coverage/README.md) separates these checks from native Office validation.
