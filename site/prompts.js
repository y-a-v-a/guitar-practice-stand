// What Claude is asked. Kept apart so the reading can be tuned without touching the app.
import { asText } from './music.js';

// Kept with every line Claude reads (line.r0.pv), so reading reports can be grouped by prompt. Bump it (the date) whenever PROMPT or HEADER changes, or the images scan.js makes for them.
export const PROMPT_VERSION = '2026-12-21';

export const PROMPT = ({ parts, time, hint }) => `You are transcribing ONE line (one system) of a printed or handwritten classical guitar score from a photo.
Image 1 is the whole line.${parts ? ` Images ${parts === 3 ? '2, 3 and 4 are enlargements of its left, middle and right parts; neighbors overlap' : '2 and 3 are enlargements of its left and right parts; they overlap in the middle'}, so don't count a measure twice.` : ''}

Work carefully, in this order:
1. Read the clef and count the sharps or flats of the key signature at the start of this line.
2. Find every barline. The number of measures is the number of spaces between barlines that hold music. Ignore music cut off from a neighboring line above or below.
3. For each measure, separate the voices: stems up is voice 1 (melody), stems down is voice 2 (bass), a rare middle voice is voice 3. If there is only one voice, give one.
4. For each notehead, decide the line or space it sits on, then name it. Count ledger lines one by one.
5. Check that the lengths in every voice add up to the meter. If they don't, look again at beams, flags, dots, triplet signs and rests before answering.

Pitch names, exactly as written on the treble staff (do NOT transpose for the guitar):
lines bottom to top E4 G4 B4 D5 F5; spaces F4 A4 C5 E5.
Below the staff: D4 hangs under it, C4 is on the 1st ledger line, B3 under that, A3 on the 2nd, G3 under that, F3 on the 3rd, E3 under that (open 6th string), D3 on the 4th.
Above the staff: G5 sits on top, A5 is on the 1st ledger line, B5 above that, C6 on the 2nd, D6 above that, E6 on the 3rd.

Each voice is one string of tokens separated by spaces. Token = notes:length
- note = letter, optional printed accidental (# b n x bb), octave: E4, F#5, Bb4, Gn4. Write an accidental only when one is printed directly before that notehead. Leave out those implied by the key signature or by an earlier note in the measure.
- chord notes are joined with +, lowest first: C4+E4+G4:4
- length = 1 2 4 8 16 32, then . if dotted, then t if it belongs to a triplet (t5, t6, t7 for other tuplets): G4:8. or G4:8t. Triplet signs are often printed only in the first measure and implied after it.
- rest = r:4. If a voice is silent for a moment without a printed rest, hold its place with s:4.
- grace notes go before their main note with ~ in front: ~D5:8 C5:4
- optional marks straight after a note's octave, in this order: @3 for a circled string number, =2 for a left-hand finger number 0-4, !p !i !m !a for right-hand letters. Example: G4@3=1!i:8
- _ at the end of a token = tied to the next same pitch; ^ = slurred to the next note (pull-off or hammer-on).
If a tab staff is printed below, use it to confirm pitches and to add @string, but don't transcribe it as separate measures.
${time ? `The meter in force before this line is ${time}.` : ''}${hint ? `\nAn earlier reading of this line had problems: ${hint}. Look at those places with extra care.` : ''}

Reply with only this JSON:
{"key": <sharps as a positive number, flats as negative, 0 for none>, "time": <"3/4" style meter if one is printed at the start of this line, C as "4/4", cut C as "2/2", otherwise null>, "measures": [{"v": ["voice 1 tokens", "voice 2 tokens"], "bar": <only if special: "|:" repeat starts here, ":|" repeat ends here, ":|:" one repeat ends and the next starts here, "||" double bar at the end, "|]" final bar>, "end": <1 or 2 under a first or second ending>, "time": <only if a new meter starts in this measure after the first>, "key": <only if a new key signature starts in it>, "pos": <position or barre mark printed above, such as "CV" or "II">, "unsure": <true only if part of this measure is illegible>}]}
Leave out optional fields that don't apply.
Example of one 3/4 measure: {"v": ["E5:4 D5:8 C5:8 B4:4", "C4:2 G3:4"]}`;

export const HEADER = (n) => `

Image ${n} is the whole first page. Use it only to add these fields to the same JSON object: "title" and "composer" as printed (null if absent), "tempo" (a number: the metronome mark if printed, otherwise a musical performance tempo in beats per minute for this piece, counting dotted beats in 6/8, 9/8 and 12/8), "tuning" ("dropD" if the score asks for the 6th string in D, "gd" for 6th in D and 5th in G, "lute" for the 3rd string in F sharp, otherwise "std"), and "capo" (the fret as a number 1-9 only if the score prints a capo, such as "Capo II", otherwise leave it out).`;

export const coachPrompt = ({ piece, ms, bpm, q, past, tuning, capo }) => `You are an experienced classical guitar teacher. The student reads notation, plays short pieces as a hobby and is now working on the measures below.
Piece: ${JSON.stringify(piece.title || 'untitled')}${piece.composer ? ' by ' + JSON.stringify(piece.composer) : ''}. Tuning: ${tuning}${capo ? `, capo at fret ${capo} (tab frets count from the capo)` : ''}. Goal tempo ${piece.tempo} beats per minute, now practicing at ${bpm}.
Pitches are written pitch (guitar sounds an octave lower). "s2f5" means 2nd string, 5th fret. The tab was chosen by software and the notes were read from a photo, so either can be wrong: if something looks unplayable or unmusical, say so.

${asText(ms.slice(0, 24))}
${past.length ? '\nEarlier in this lesson:\n' + past.map((p) => `Student: ${p.q}\nYou: ${p.a.slice(0, 600)}`).join('\n') : ''}

Student's question: ${q}

Answer in US English, in at most 130 words of plain text without markdown. Be concrete: name measures, beats, strings, frets and fingers. Give something to do with the hands now. No praise and no introduction.`;
