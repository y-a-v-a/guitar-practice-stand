# Guitar practice stand

A web app for learning short classical guitar pieces. Photograph a score, Claude reads it into notation (or import MusicXML), the app works out the tab, and you learn the piece section by section.

It runs as a [claude.ai artifact](https://claude.ai): the artifact host provides storage, photo assets and the calls to Claude. It is made for a phone, and works on a desktop browser too.

![Home: start from a photo or a MusicXML file, with your pieces below](docs/home.png)

![A piece: the rosette fills in as sections are learned, with today's section to practise](docs/piece.png)

## What it does

- **Reads a score from a photo.** The page is straightened, cut into one strip per line, and each line is read by Claude. You check every line against the photo and correct it.
- **Imports and exports MusicXML** (`.musicxml` and `.mxl`).
- **Computes the tab.** Strings, frets and left-hand fingers are always worked out from the notes, so pitch and fret can't disagree. Chords that can't be fingered are flagged. A capo is supported.
- **Teaches in sections.** Short sections, then joins between them, each with a tempo that goes up as you get it right. Progress is kept per measure.
- **Plays it back.** A recorded classical guitar with a click, ties, slurs, repeats and first and second endings. Four sounds to choose from: concert, warm, bright, or a computed string.
- **Tunes.** Plays the open strings to tune to.
- **Keeps your work.** Progress syncs between devices, and everything can be backed up to one JSON file and restored.

## Run it locally

```
npm install && npx playwright install chromium
npm run dev       # http://localhost:5173, or /?mock with a fake Claude and storage
npm test          # unit tests and browser tests
npm run build     # dist/index.html, self-contained
npm run accuracy  # how well Claude read the lines, from saved reading reports
```

Outside the artifact viewer there is no Claude to read photos. `/?mock` returns canned lines from `test/host.js`, which is enough to try everything else.

## Code

No framework, plain ES modules in `site/`:

| File | What it holds |
| --- | --- |
| `music.js` | Token text to events, accidentals, meter checks, string and finger choice, practice sections, repeats |
| `prompts.js` | Everything Claude is asked |
| `scan.js` | Straightens the photo, finds the staves, cuts one strip per line |
| `score.js` | Notation with tab, fretboard |
| `audio.js` | The four guitar sounds and the loop scheduler |
| `samples.js` | The recorded guitar, made by `tools/samples.mjs` from the FreePats [Spanish classical guitar](https://github.com/freepats/spanish-classical-guitar) (public domain, CC0) |
| `musicxml.js` | MusicXML export and import |
| `progress.js` | Keeps progress on the same music when measures move, merges two devices |
| `backup.js` | Cleans everything that comes in from outside |
| `accuracy.js` | Compares Claude's reading with the corrected text |
| `app.js` | Storage, routing, views |
| `vexflow.js` | Vendored [VexFlow](https://github.com/vexflow/vexflow) 5.12.0 (MIT) with the fonts Bravura and Academico (SIL OFL) |

A measure is stored as one string per voice, for example `E5:8 C5+G4:4. r:8 F#4@3=2:16t`. [CLAUDE.md](CLAUDE.md) describes the format, the saved data and the known gaps in detail.

## Status

A personal project. Reading accuracy on real photos, and syncing between two real devices, have had little testing so far; see “Not verified yet” in [CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE). `site/vexflow.js` is VexFlow, under its own [MIT license](licenses/VexFlow.txt). It contains the fonts [Bravura](licenses/Bravura.txt) and [Academico](licenses/Academico.txt), under the SIL Open Font License. `site/samples.js` holds recordings from the FreePats [Spanish classical guitar](licenses/SpanishClassicalGuitar.txt), in the public domain (CC0).

---

© 2026 Vincent Bruijn
