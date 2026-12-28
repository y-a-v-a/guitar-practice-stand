// Makes site/samples.js, the recorded guitar: node tools/samples.mjs <clone of github.com/freepats/spanish-classical-guitar>
// Needs ffmpeg. Only to be run again to choose other notes or another quality.
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const SR = 44100, RATE = '64k';
// The notes used: near each other in tone (these are not all of the recorded ones) and at most three semitones from any note
// that has to be played. Measured from the recordings:
//   at    where the pluck starts (s), before it is only finger noise. The app plays from there, so sound and cursor agree.
//   cents how far the recording is off pitch (median of the first five partials, of three from B3 up)
//   hold  dB a second given back: the noise reduction of the recordings makes some notes die sooner than their neighbors
//   gain  dB, so all notes are as loud as each other, on a phone too, which plays next to nothing below 400 Hz
const NOTES = [
  { file: 'E2', midi: 40, at: 0.0224, cents: 0.5, hold: 1.5, secs: 4.2, gain: -2.9 },
  { file: 'G2', midi: 43, at: 0.0386, cents: 10.4, hold: 2, secs: 4.2, gain: -1.7 },
  { file: 'B2', midi: 47, at: 0.0221, cents: 8, hold: 4, secs: 3.7, gain: -1.9 },
  { file: 'F3', midi: 53, at: 0, cents: 5, hold: 3, secs: 3.8, gain: -1 },
  { file: 'B3', midi: 59, at: 0.0167, cents: 13, hold: 10, secs: 2.2, gain: -6.4 },
  { file: 'D4', midi: 62, at: 0, cents: 7.2, hold: 2.5, secs: 2.8, gain: -2.5 },
  { file: 'F4', midi: 65, at: 0.009, cents: 2.6, hold: 1.5, secs: 2.8, gain: -3.6 },
  { file: 'A#4', midi: 70, at: 0.01, cents: 0.5, hold: 5, secs: 2.2, gain: -3 },
  { file: 'D5', midi: 74, at: 0.0217, cents: 10.3, hold: 10, secs: 1.2, gain: -9.7 },
  { file: 'F5', midi: 77, at: 0, cents: -1.7, hold: 10, secs: 1.4, gain: -9.4 },
  { file: 'A5', midi: 81, at: 0.0159, cents: 8.3, hold: 6.5, secs: 1.4, gain: -11.6 },
];

const from = process.argv[2];
if (!from) { console.error('node tools/samples.mjs <folder of the FreePats Spanish classical guitar>'); process.exit(1); }
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 1 << 28 });

const rows = NOTES.map(({ file, midi, at, cents, hold, secs, gain }) => {
  const raw = ffmpeg(['-i', join(from, 'samples', `${file}.flac`), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-']);
  const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const y = all.slice(Math.round(at * SR), Math.round((at + secs) * SR));
  const rise = 0.003 * SR, tail = 0.3 * SR;
  y.forEach((v, i) => { y[i] = v * 10 ** ((gain + (hold * i) / SR) / 20) * Math.min(1, i / rise) * Math.min(1, (y.length - i) / tail); });
  // 20 ms of silence first, so what an MP3 smears ahead of the pluck is not cut off
  const pcm = new Float32Array(y.length + 0.02 * SR);
  pcm.set(y, 0.02 * SR);
  const mp3 = ffmpeg(['-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', RATE, '-map_metadata', '-1', '-f', 'mp3', '-'], Buffer.from(pcm.buffer));
  return `  [${(midi + cents / 100).toFixed(3)}, '${mp3.toString('base64')}'],`;
});

const text = `// A real classical guitar, one plucked string per row: [pitch as recorded (midi number, with cents), MP3 in base64].
// Made by tools/samples.mjs from the FreePats "Spanish classical guitar" (2019-06-18), recorded by roberto@zenvoid.org and given
// to the public domain (CC0 1.0): https://github.com/freepats/spanish-classical-guitar. Don't edit, run the tool.
export const SAMPLES = [
${rows.join('\n')}
];
`;
await writeFile(new URL('../site/samples.js', import.meta.url), text);
console.log(`site/samples.js ${(text.length / 1024).toFixed(0)} KB, ${rows.length} notes`);
