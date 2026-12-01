/**
 * Note names and times as players read them. The analyzer measures sounding (concert) pitch;
 * transposing instruments read a different written pitch. `chromatic` is the instrument's
 * written-to-sounding interval (MusicXML <transpose>), e.g. −2 for B♭ trumpet, so
 * written = sounding − chromatic.
 */
export type NoteSpec = { pc: number; octave?: number; label: string };

const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const pitchClass = (midi: number) => ((Math.round(midi) % 12) + 12) % 12;
export const octaveOf = (midi: number) => Math.floor(Math.round(midi) / 12) - 1;
export const toWritten = (sounding: number, chromatic: number) => sounding - chromatic;

export function noteName(midi: number, withOctave = true) {
  return `${NAMES[pitchClass(midi)]}${withOctave ? octaveOf(midi) : ""}`;
}

export const matchesNote = (writtenMidi: number, note: NoteSpec) =>
  pitchClass(writtenMidi) === note.pc && (note.octave === undefined || octaveOf(writtenMidi) === note.octave);

/** "f#", "F sharp" → "F♯"-style capitals so note letters are not confused with words. */
export const normalizeNotes = (text: string) =>
  text.replace(/\b([a-g])(?=\s*(?:sharp|flat)\b|[#♯♭])/g, (l) => l.toUpperCase());

const NOTE = /\b([A-G])(?:\s*(sharp|flat|natural)\b|\s?([#♯b♭](?![a-z])))?(?:\s?([1-7])(?!\d))?(?![a-z])/g;

function spec(m: RegExpExecArray): NoteSpec {
  const accidental = m[2] ?? m[3];
  const shift = accidental === "sharp" || accidental === "#" || accidental === "♯" ? 1
    : accidental === "flat" || accidental === "b" || accidental === "♭" ? -1 : 0;
  const octave = m[4] ? Number(m[4]) : undefined;
  return {
    pc: (LETTERS[m[1]] + shift + 12) % 12,
    octave,
    label: `${m[1]}${shift === 1 ? "♯" : shift === -1 ? "♭" : ""}${octave ?? ""}`,
  };
}

/**
 * Every written note named in the text, in order, with where it was found: "F#", "F sharp",
 * "G♭", "Bb4". Enharmonic spellings give the same pitch class (F♯ = G♭).
 */
export function findNotes(text: string): (NoteSpec & { index: number; length: number })[] {
  const out: (NoteSpec & { index: number; length: number })[] = [];
  for (const m of normalizeNotes(text).matchAll(NOTE)) {
    // A lone capital "A" opening a sentence is an article, not a note.
    if (m[1] === "A" && !m[2] && !m[3] && !m[4] && /^\s*$|[.!?]\s*$/.test(text.slice(0, m.index))) continue;
    out.push({ ...spec(m as RegExpExecArray), index: m.index!, length: m[0].length });
  }
  return out;
}

export function parseNote(text: string): NoteSpec | undefined {
  const [first] = findNotes(text);
  return first && { pc: first.pc, octave: first.octave, label: first.label };
}

/** One timestamp format everywhere: mm:ss.s */
export function formatTime(sec: number) {
  const tenths = Math.max(0, Math.round(sec * 10));
  const minutes = Math.floor(tenths / 600);
  const seconds = (tenths % 600) / 10;
  return `${String(minutes).padStart(2, "0")}:${seconds.toFixed(1).padStart(4, "0")}`;
}

export const formatRange = (startSec: number, endSec: number) => `${formatTime(startSec)}–${formatTime(endSec)}`;
