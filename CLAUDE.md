# Guitar practice stand

A web app, hosted as a claude.ai artifact, for learning short classical guitar pieces. Photograph a score, Claude reads it into notation (or import MusicXML), the app works out the tab, and the player learns it section by section. Used mostly on a phone, also on a Mac. The owner reads notation; tab is a convenience.

Started in a claude.ai chat on 2026-12-18 and moved here.

## Live artifact

- https://claude.ai/artifact/SzsCqwhoCffyxBLunfTcF3 (slug `d288cd03-3034-4566-a942-c1e919d9d12a`), private to the owner
- Always update this one. Saved pieces and progress belong to it and do not follow a new artifact.
- `site/` is identical to live version `1797580119-c6e2`. Compare with the live files before the first publish in case it changed since.
- Declared capabilities, all needed: `{"db":{},"assets":{},"user":{},"sample":{"images":true},"ui":{"claims":"all"}}`. Check they are still declared after publishing.
- It was published as eight separate files; `site/musicxml.js` makes nine, so publish that one too. If the Artifact tool here takes several files, publish `site/`. If it takes only one HTML file, run `npm run build` and publish `dist/index.html`.

## Commands

```
npm install && npx playwright install chromium
npm run dev     # localhost:5173 without a host, /?mock with a fake Claude and storage
npm test        # unit tests and browser tests
npm run build   # dist/index.html, self-contained
```

The dev server cannot read real photos: `sample` exists only inside the artifact viewer. `/?mock` returns canned lines from `test/host.js`.

## Code

No framework, plain ES modules in `site/`:

- `music.js`: token text to events, accidentals, meter checks, string and finger choice (beam search), practice sections, repeat order (`unroll`). Pure, no DOM.
- `prompts.js`: everything Claude is asked. Tune the reading here.
- `scan.js`: straightens the photo, finds staves, cuts and cleans one strip per line.
- `score.js`: notation (VexFlow) with tab, fretboard, rosette. A measure VexFlow can't draw becomes a plain placeholder; the rest still renders.
- `audio.js`: Karplus-Strong string and the loop scheduler. Ties and slurs are marked in pure passes (`joinTies`, `markSlurs`); `strikes` says what a slice sounds like. The Player re-reads ties in playing order (`tiePlan`), so a section starting on the second half of a tie strikes it and a tie into a 1st ending holds into the 2nd; `held(n, ms)` says the same for stepping note by note. Tempo counts beats of the piece's first meter (`m.tempoBeat`); after a meter change note values keep their speed and the click follows each measure's beats.
- `musicxml.js`: MusicXML export (`toMusicXML`) and import (`fromMusicXML`, `readScore` for `.mxl`). Pure, its own small XML reader. Pitch is written in a G clef with octave change -1, so `<pitch>` is a token's octave minus one; import also takes a plain treble clef with `<transpose><octave-change>-1`. Import adds an accidental wherever `music.js` would otherwise resolve a different pitch, and takes string numbers from a tab staff or part.
- `app.js`: storage, routing, views.
- `vexflow.js`: vendored, vexflow 4.2.5 `build/cjs/vexflow-bravura.js`. Don't edit.

### Token text

The source of truth for a measure is one string per voice, for example `E5:8 C5+G4:4. r:8 F#4@3=2:16t`. Pitch is as written (guitar sounds an octave lower), then `:length`. `@` string, `=` finger, `!` right hand, `_` tie, `^` slur, `~` grace, `s` invisible rest. Claude reports only printed accidentals; `music.js` applies the key and carries them. Tab is never read by Claude, always computed, so pitch and fret can't disagree. A `^` note leads into a left-hand slur: the next note in that voice sounds softer and stops the one before, and the tab keeps the pair on one string. A tie carries an accidental over the barline for that voice's tied note only.

Fingers come from a second small beam: they never cross, a barre sets the position to its fret, only the index lies across strings (a ring finger over two neighbouring strings as a last resort), held notes out of reach are let go. Notes that can't be placed, and printed `@`/`=` marks that don't fit, are flagged on the measure (`issues`, added by `assignTab`).

Measures may carry `bar` (`|:`, `:|`, `:|:`, `|:|`, `||`, `|]`) and `end` (1 or 2). Two neighbouring partial measures around a repeat or double bar that add up to the meter are one printed measure: neither is flagged and both get its number (`no`; `split` 1 or 2), ids stay `li.mi`. Whole measures are always checked. An unusable time signature (`0/4`, `99/1`) is flagged and the one before is kept. Only the whole-piece run plays repeats twice; sections and joins play as written. The Player times measures one after another, so a list from `unroll` plays in order while slices stay shared with the drawn score.

### Data

Per viewer, in `data/users/<id>/`: `piece-<id>` (lines, measures, settings, coach notes; optional `capo` 1–9, absent means none) and `prog-<id>` (step, tempo and refresh date per measure). Progress is keyed by measure, so changing the section length keeps it. Photo strips are in `assets`. Without `db` it falls back to localStorage. Saved data must keep loading after a change: keep keys and ids, or convert them.

## Platform limits

- No microphone, camera stream, wake lock, `alert`/`confirm`, or requests to other hosts in the artifact frame. File inputs work and open the phone camera.
- Each `sample` call spends the viewer's own Claude usage. Reading makes one call per line, two at a time, and stops at a rate limit. Never retry in a loop.
- Anything from Claude or storage goes in with `textContent`, never as markup.

## Not verified yet

1. **Reading accuracy on real photos.** Only a generated score image and canned readings were tested. This is the biggest risk. First job: collect a few real photos with known-correct token text in `test/fixtures/`, then measure before changing the prompt.
2. Saving, photo upload and the camera button inside the live artifact on a phone.
3. Fingering on dense polyphonic pieces. Only simple textures, chord charts and random two-voice music were tried.
4. MusicXML download inside the artifact frame (a sandboxed frame may drop it; Copy MusicXML then shows the text to copy by hand), and picking a `.musicxml` file on a phone (the file input drops `accept` on touch screens, since iOS greys out types it doesn't know). Import was tested only on hand-written files shaped like MuseScore exports.

Capo: the score is read as written, tab frets count from the capo, fewer frets are left above it (`FRETS - capo`), and playback sounds `capo` semitones higher.

Known gaps: no D.C./D.S./coda, the capo isn't read from the photo or exported, stepping note by note reads ties as written (a tie into a 2nd ending is struck there). MusicXML import keeps one part, one staff, four voices and 200 measures; it drops dynamics, articulations, lyrics, chord symbols, third endings and tuplets other than 3, 5, 6 and 7, and takes slurs over more than seven notes as phrasing. Lengths without a token become tied notes.
