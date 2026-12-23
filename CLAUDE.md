# Guitar practice stand

A web app, hosted as a claude.ai artifact, for learning short classical guitar pieces. Photograph a score, Claude reads it into notation (or import MusicXML), the app works out the tab, and the player learns it section by section. Used mostly on a phone, also on a Mac. The owner reads notation; tab is a convenience.

Started in a claude.ai chat on 2026-12-18 and moved here.

## Live artifact

- https://claude.ai/artifact/SzsCqwhoCffyxBLunfTcF3 (slug `d288cd03-3034-4566-a942-c1e919d9d12a`), private to the owner
- Always update this one. Saved pieces and progress belong to it and do not follow a new artifact.
- Live version `1798043555-a19d` (2026-12-23) is `site/` at commit `f203071`; the one before was `1797924840-475e` (`e97249b`). Compare with the live files before publishing in case it changed since.
- Declared capabilities, all needed: `{"db":{},"assets":{},"user":{},"sample":{"images":true},"ui":{"claims":"all"}}`. Check they are still declared after publishing.
- It was published as eight separate files. Publishing must send every file in `site/`, twelve now: `index.html`, `app.js`, `music.js`, `musicxml.js`, `progress.js`, `backup.js`, `accuracy.js`, `prompts.js`, `scan.js`, `score.js`, `audio.js`, `vexflow.js`. If the Artifact tool here takes only one HTML file, run `npm run build` and publish `dist/index.html`.
- After publishing: reload the app on both the phone and the Mac before practising or editing measures. A device still running the older version saves whole documents and can undo measure moves made on the newer one.

## Commands

```
npm install && npx playwright install chromium
npm run dev     # localhost:5173 without a host, /?mock with a fake Claude and storage
npm test        # unit tests and browser tests
npm run build   # dist/index.html, self-contained
npm run accuracy  # reading reports in test/fixtures/readings, per line and per prompt version
npm run real      # saved readings of the owner's real pages against a separate transcription (see Real pages)
```

Browser tests use Playwright's own Chromium, or another one named in `CHROMIUM=<path>`.

The dev server cannot read real photos: `sample` exists only inside the artifact viewer. `/?mock` returns canned lines from `test/host.js`.

## Code

No framework, plain ES modules in `site/`:

- `music.js`: token text to events, accidentals, meter checks, string and finger choice (beam search), practice sections, repeat order (`unroll`), open strings to tune to (`openStrings`). Pure, no DOM.
- `prompts.js`: everything Claude is asked. Tune the reading here, and bump `PROMPT_VERSION` (a date) whenever the prompt changes, or the images `scan.js` makes for it.
- `scan.js`: straightens the photo, finds staves, cuts and cleans one strip per line. A table around the page has grain that looks like staves: `findLines` looks only on paper-bright parts, takes the staff size from what continues across slices, and keeps candidates that bend gently and are bare between their lines (all four spaces for a short one, the two emptiest for a long one, since beams fill the others). Losing a staff is worse than a box too many. A strip reaches 11 staff spaces from the middle line unless a neighbor is nearer. `clean` evens out the light but keeps the greys: in a soft photo staff lines are barely darker than the paper and a hollow notehead is a grey one, so don't sharpen or threshold them. `closeUps` gives the whole line, or 2 or 3 overlapping enlargements; `readLine` sends 3 where the image limit allows (always keeping room for the first page on line 1), else 2, else none.
- `score.js`: notation (VexFlow) with tab, fretboard, rosette. A measure VexFlow can't draw becomes a plain placeholder; the rest still renders.
- `audio.js`: Karplus-Strong string and the loop scheduler. Whatever is shown while playing goes by `heard()`, the time of what comes out of the speaker, never by `currentTime`. When the page is held up past the look-ahead the music moves up (`#fill`) and the cursor skips to it. `onSlice` gives the slice's place in playing order; `onRest` a rest no voice plays over (`rests` in `music.js`). Ties and slurs are marked in pure passes (`joinTies`, `markSlurs`); `strikes` says what a slice sounds like. The Player re-reads ties in playing order (`tiePlan`), so a section starting on the second half of a tie strikes it and a tie into a 1st ending holds into the 2nd; `held(n, ms)` says the same for stepping note by note. Tempo counts beats of the piece's first meter (`m.tempoBeat`); after a meter change note values keep their speed and the click follows each measure's beats.
- `musicxml.js`: MusicXML export (`toMusicXML`) and import (`fromMusicXML`, `readScore` for `.mxl`). Pure, its own small XML reader. Pitch is written in a G clef with octave change -1, so `<pitch>` is a token's octave minus one; import also takes a plain treble clef with `<transpose><octave-change>-1`. Import adds an accidental wherever `music.js` would otherwise resolve a different pitch, and takes string numbers from a tab staff or part. The capo goes out and comes back as `<staff-details><capo>` (import returns an optional `capo`). The XML reader is one forward scan (linear on any input, 64 levels deep at most); `.mxl` entries unpack to 20 MB at most; the import button takes files under 8 MB, and shows `readScore`'s own message (errors with `code: 'mxl'`). The capo is read only from the imported part (its notation or tab staff), or from a tab-only part when no other part has notes. A tie on only some notes of a chord is dropped with a warning (tokens tie whole chords).
- `progress.js`: keeps progress, joins and coach notes on the same music when measures are added, deleted or read again (`remap`, `align`, `snap`/`unsnap` for undo), and merges two devices' progress (`mergeProg`). Pure, no DOM.
- `backup.js`: cleans everything that comes in from outside: Claude's reading of a line (`tidy`) and backup files (`tidyPiece`, `tidyProg`, `readBackup`; `makeBackup` writes one). Only known fields, types and sizes are kept; it never throws. Pure, no DOM.
- `accuracy.js`: how well Claude read a line, from what it read (`r0`) and the corrected text (`compare`, `sum`, `report`). Notes are compared as sounding pitch and length after `resolve`; measures and then each voice's notes are lined up by edit distance, so one wrong length is one error. A tie dropped or added is a wrong length of the note it starts from, if it does hold a note (or runs into the next line). The meter is printed once, so most lines don't say theirs: nothing here may depend on it. `compareSound` counts by what is heard instead (start, pitch, how long it rings, whatever the voice; tied notes are one note, also into the next line, and grace notes count in their order; slurs are not looked at): use it against a transcription not made from the reading, since voices can be split in more than one right way. Pure, no DOM.
- `app.js`: storage, routing, views.
- `vexflow.js`: vendored, vexflow 4.2.5 `build/cjs/vexflow-bravura.js`. Don't edit.

### Token text

The source of truth for a measure is one string per voice, for example `E5:8 C5+G4:4. r:8 F#4@3=2:16t`. Pitch is as written (guitar sounds an octave lower), then `:length`. `@` string, `=` finger, `!` right hand, `_` tie, `^` slur, `~` grace, `s` invisible rest. Claude reports only printed accidentals; `music.js` applies the key and carries them. Tab is never read by Claude, always computed, so pitch and fret can't disagree. A `^` note leads into a left-hand slur: the next note in that voice sounds softer and stops the one before, and the tab keeps the pair on one string. A tie carries an accidental over the barline for that voice's tied note only.

Fingers come from a second small beam: they never cross, a barre sets the position to its fret, only the index lies across strings (a ring finger over two neighbouring strings as a last resort), held notes out of reach are let go. Notes that can't be placed, chords no hand can finger (more than four fingers, or wider than frets 1–6 at the nut, measured from the nut so a capo narrows them), and printed `@`/`=` marks that don't fit, are flagged on the measure (`issues`, added by `assignTab`). A pitch shared by two voices is plucked once and rings as long as the longer note.

Measures may carry `bar` (`|:`, `:|`, `:|:`, `|:|`, `||`, `|]`) and `end` (1 or 2). Two neighbouring partial measures around a repeat or double bar that add up to the meter are one printed measure: neither is flagged and both get its number (`no`; `split` 1 or 2), ids stay `li.mi`. Whole measures are always checked. An unusable time signature (`0/4`, `99/1`) or key outside −7..7 is flagged and the one before is kept. Repeats nest: an inner one plays twice on each pass of the outer one; `unroll` stops at `PLAYS` (16) times the measures, enough for four deep. Only the whole-piece run plays repeats twice; sections and joins play as written. The Player times measures one after another, so a list from `unroll` plays in order while slices stay shared with the drawn score.

### Data

Per viewer, in `data/users/<id>/`: `piece-<id>` (lines, measures, settings, coach notes; optional `capo` 1–9, absent means none) and `prog-<id>` (step, tempo, refresh date and `at` per measure, joins `j`/`jp`, `last`; optional `reset`, the time of the last Reset progress; optional `ja` {measure id: time of the join's last change} and `lay` {line: layout epoch}). One more doc, `gone` (`{kind:'gone', ids:{pieceId: time}}`), holds tombstones of deleted pieces; anything that iterates docs takes only kinds `piece` and `prog`. Every saved doc gets an optional `rev` (a time, raised on each save; a doc without it is older). Photo strips are in `assets`. Without `db` it falls back to localStorage, and says so when that fails. Saved data must keep loading after a change: keep keys and ids, or convert them.

- Progress, joins and notes are keyed by measure id `line.index`, so changing the section length keeps them. Ids stay positional: adding or deleting a measure moves the keys of that line's later measures (`progress.js`), and undo puts them back. Every such move (also a lined-up re-read) bumps the line's `lay` epoch. A re-read with another measure count is lined up when the old and new measures differ in one place only; otherwise progress stays put and the check view says so.
- Saves wait 600 ms. When the page is hidden or closed every pending doc is written at once and also journaled to localStorage (`stand.journal`, with the viewer's id; `fresh`: pieces never written yet). After the first snapshot from the server the journal is replayed: a piece wins if its `rev` is newer, a prog is merged; a piece the server lacks comes back only if it is in `fresh` and not tombstoned, a prog only with its piece. The journal's `fresh` ids are taken in at connect, and only a server snapshot (not a cached one) takes a piece out of `fresh`, so a cached snapshot showing it can't get it dropped. An entry is dropped once its write is acknowledged. If the journal can't be written, the page says so.
- Two devices: a snapshot is copied into the object already in use (never a new object), and the open view is redrawn, waiting while something is typed, played or asked. Progs merge (`mergeProg`) per line: if the `lay` epochs differ, all of that line's keys in `m`, `j`, `jp` come from the newer copy; if equal, per measure by newest `at` and per join by newest `ja` (else the doc's `last`), ties broken on the entry's canonical text; `reset` drops entries not newer than it. The merge is commutative, associative and idempotent (property test); a copy differing only in `rev` is not written back. New marks, joins and resets are stamped past the doc's `reset`, its `last` and the times they replace (`stamp`), so a clock that is behind can't lose them. Restore "Replace" keeps the progress of both: the backup's entries are restamped past a reset here, and a line whose measure count changed takes the backup's keys under a new epoch. Pieces are last writer wins, and are not touched while a line of them is being read. Comparisons ignore key order.
- Deleting a piece writes its tombstone to the `gone` doc at once (union by id with the later time, the newest 200 within 90 days of the newest), then deletes its docs. A tombstoned id is dropped on every device even with a save pending or a line being read (reading stops, pending writes and journal entries go, the open view goes home with a message); `save` and `replay` refuse it, and a late write of it is deleted again. A backup of a deleted piece is restored under a new id. Without `db` there is one browser and no tombstone doc.
- A strip that fails to upload (after one retry) lives only in memory: the check view names the lines, and it is uploaded again in the background while the page is open. After a reload such a line has no strip: reading skips it (no call spent) and the check view says to photograph the page again.
- A line read by Claude keeps the reading as it came back in `r0`: `{key, time?, measures: [{v, key?, time?, bar?}], pv}`, `pv` being `PROMPT_VERSION`. Read again replaces it; imported, typed and example lines have none. Optional, and it roughly doubles a piece's token text.
- Backup (home, “Back up everything”): one JSON file `{app: 'guitar-practice-stand', version: 1, made, pieces, progs}` with every piece but the example and their prog docs. Photo strips are not in it, only their `asset` ids, which work again in this same artifact only (a strip that doesn't load takes itself away). Restore cleans every piece and prog (`backup.js`) and asks before writing: “Add as copies” (a piece already here comes in under a new id, titled “(copy)”) or “Replace the ones already here” (same id overwritten, progress merged with `mergeProg`). A copy shares its photos, so deleting one piece keeps assets another still uses. The caps in `backup.js` (`CAP`) are at least what the app makes (the editor stops at 64 measures a line, 40 lines a page, and inputs carry `maxlength`); a backup over them is listed, piece by piece, before anything is written.

## Platform limits

- No microphone, camera stream, wake lock, `alert`/`confirm`, or requests to other hosts in the artifact frame. File inputs work and open the phone camera.
- `sample` sizes every image down to about 1.2 megapixels, so a larger one gains nothing: send a smaller part of the line instead.
- Each `sample` call spends the viewer's own Claude usage. Reading makes one call per line, two at a time, and stops at a rate limit. Never retry in a loop.
- Anything from Claude or storage goes in with `textContent`, never as markup.

## Not verified yet

1. **Reading accuracy on real photos in the live app.** Three of the owner's pages (2026-12-23, 113 measures) were read by a blind sub-agent (Opus 5.6) from exactly the prompt and images the app makes: 809 of 809 notes sounded the same as in a transcription Claude made separately from the full-size photos. That count was made before `compareSound` looked at ties and the order of grace notes, so run `npm run real` again where the pages are. Both are Claude, so a mistake they share would not show; the owner has not checked the transcriptions, and the live app's `sample` was not used. Before that, only generated scores, simulated phone photos of them (blur, curl, shadow, low contrast) and canned readings were tested. On those, blind readers got 405 of 406 notes with the scan before 2026-12-21 and 406 of 406 with the one after, so they no longer tell versions apart; only real photos will. This is the biggest risk. Measure before changing the prompt: see Measuring the reading.
2. Saving, photo upload and the camera button inside the live artifact on a phone.
3. Fingering on dense polyphonic pieces. Only simple textures, chord charts and random two-voice music were tried.
4. MusicXML download inside the artifact frame (a sandboxed frame may drop it; Copy MusicXML then shows the text to copy by hand), and picking a `.musicxml` file on a phone (the file input drops `accept` on touch screens, since iOS greys out types it doesn't know). Import was tested only on hand-written files shaped like MuseScore exports.
5. Tombstones, journal replay and the two-device merge: tested only against the fake host in `test/host.js` (`window.remote`, `mockCache`), never with the real `db` or two real devices.
6. Backup download, the backup file picker and pasting a backup on a phone inside the artifact frame (Copy backup falls back to the text to copy by hand, like MusicXML); photos coming back after a restore were never tried with real assets.
7. The cursor against the sound on a real phone or a Bluetooth speaker: `heard()` was tested with a fake clock and in desktop Chromium only. The first note after the audio starts may still show early there, until the browser reports its delay.

Capo: the score is read as written, tab frets count from the capo, fewer frets are left above it (`FRETS - capo`), and playback sounds `capo` semitones higher.

Known gaps: no D.C./D.S./coda, stepping note by note reads ties as written (a tie into a 2nd ending is struck there). The capo is read from the first page (`HEADER`) but this was never tried on a real photo. MusicXML import keeps one part, one staff, four voices and 200 measures; it drops dynamics, articulations, lyrics, chord symbols, third endings and tuplets other than 3, 5, 6 and 7, and takes slurs over more than seven notes as phrasing. Lengths without a token become tied notes.

## Measuring the reading

The owner's corrections are the ground truth we can get. In the artifact: read a photo, check every line against the photo and correct it, then in the check view open “Reading accuracy” and use “Copy reading report” (or download it). Save the JSON as `test/fixtures/readings/<piece>.json` and run `npm run accuracy`: a table per report and totals per prompt version, counts worked out again from `r0` and the corrected text. The numbers count corrections made, not verified truth: a misread note nobody fixed counts as right. `synthetic-minuet.json` is made up for the tool's test; it is marked `synthetic` and totalled apart.

## Real pages

`test/fixtures/IMG_*.jpeg` are photos of three pages the owner practices (Falla, Sor op. 35 no. 22, Llobet), `test/fixtures/real/<piece>.json` transcriptions of them, `real/readings/` what a reader made of them. All are ignored by git: this repository is public, the photos hold GPS coordinates and the editions are under copyright. `test/real.test.mjs` uses them and is skipped without them.

To measure a change to the prompt or the images: `npm run real -- cut <folder>` writes per line what Claude would get, let a reader who sees nothing else write each `answer.json`, then `npm run real -- save <folder> <name>` and `npm run real`.

What these pages show and the app can't express yet: harmonics (diamond heads, “ar. 7”, “arm. 8va”) are read and played as normal notes, and their printed fingers get flagged; slides and arpeggio signs are dropped. `pos` (CVII, V) is read and drawn but `assignTab` doesn't use it, so the tab can be in another position than printed. Where two voices share a notehead of different lengths, one head hides the other or they stand side by side.
