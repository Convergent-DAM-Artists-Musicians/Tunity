/**
 * A search index for one analyzed recording, built from the analysis already saved with it.
 * No audio is processed again: every field below is read from the analyzer's own output.
 */
import type { AnalysisFinding, AnalysisResult } from "../studio/analysis";
import { noteName, pitchClass, toWritten } from "./music";

/** A recording in the library, as search sees it. */
export type LibraryTake = {
  id: string;
  title: string;
  /** ISO time the take was analyzed. */
  createdAt?: string;
  dateLabel?: string;
  semester?: string;
  pieceId?: string;
  /** Instrument name and its written-to-sounding interval (see music.ts). */
  instrument: string;
  chromatic: number;
  result: AnalysisResult;
  /** A bundled practice clip rather than the player's own recording. */
  sample?: boolean;
};

export type Category = "pitch" | "rhythm" | "articulation" | "dynamics" | "tempo";
export const CATEGORIES: Category[] = ["pitch", "rhythm", "articulation", "dynamics", "tempo"];

/** The analyzer's default pitch tolerance; beyond it a note is flagged sharp or flat. */
export const PITCH_TOLERANCE_CENTS = 30;
/** Against a score, this far off is a different note, not an out-of-tune one. */
export const WRONG_NOTE_CENTS = 50;
/** A pitch reading needs this much voiced sound and length to count. */
const MIN_PITCH_COVERAGE = 0.65;
const MIN_NOTE_SEC = 0.12;
/** Sections need this many measured notes before a percentage means anything. */
export const MIN_SECTION_NOTES = 3;
/** Without a score, accuracy is reported over windows of this length. */
export const WINDOW_SEC = 4;

export type PitchStatus = "in_tune" | "sharp" | "flat" | "wrong" | "unmeasured";

export type IndexedNote = {
  index: number;
  startSec: number;
  endSec: number;
  /** Played pitch, sounding, fractional MIDI. */
  sounding: number;
  /** Played pitch, written for the instrument, rounded. */
  written: number;
  /** Offset from the score's note, or from the nearest note when there is no score. */
  cents?: number;
  centsFrom?: "score" | "nearest";
  expectedWritten?: number;
  pitch: PitchStatus;
  measure?: string;
  beat?: number;
  expectedId?: string;
  timing?: "early" | "late";
  timingErrorMs?: number;
};

export type IndexedProblem = {
  /** Finding id as the coach cites it: F1, F2, … */
  id: string;
  category: Category;
  kind: string;
  startSec: number;
  endSec: number;
  measure?: string;
  beat?: number;
  message: string;
  confidence: number;
  likely: boolean;
  /** The note the problem is on, when there is one. */
  note?: IndexedNote;
  rhythmLabel?: string;
};

export type Section = {
  label: string;
  measure?: string;
  startSec: number;
  endSec: number;
  measured: number;
  inTune: number;
  accuracy?: number;
};

export type TempoSection = { measure: string; startSec: number; endSec: number; bpm: number; targetBpm: number; deviationPercent: number };
export type RestCheck = { expectedId: string; measure: string; beat: number; startSec: number; endSec: number; problem?: IndexedProblem };

export type TakeIndex = {
  take: LibraryTake;
  durationSec: number;
  hasScore: boolean;
  notes: IndexedNote[];
  problems: IndexedProblem[];
  sections: Section[];
  tempo: TempoSection[];
  rests: RestCheck[];
  /** Overall share of measured notes in tune, 0–1. */
  accuracy?: number;
  measuredNotes: number;
  bpm?: number;
  bpmSource?: "score" | "estimated";
  scoreKey?: string;
};

const RHYTHM_KINDS = new Set(["early", "late", "rushing", "dragging", "misplaced_rest", "missed_entrance", "missing_note",
  "extra_note", "incorrect_duration", "uneven_tuplet"]);
const TIMING: Record<string, "early" | "late"> = { early: "early", rushing: "early", late: "late", dragging: "late" };

function categoryOf(f: AnalysisFinding): Category {
  const c = f.category;
  if (c === "pitch" || c === "rhythm" || c === "articulation" || c === "dynamics" || c === "tempo") return c;
  if (RHYTHM_KINDS.has(f.kind)) return "rhythm";
  if (/sharp|flat|wrong_note|pitch/.test(f.kind)) return "pitch";
  if (/loud|dynamic|accent|hairpin/.test(f.kind)) return "dynamics";
  return "rhythm";
}

function pitchStatus(cents: number | undefined, from: "score" | "nearest" | undefined): PitchStatus {
  if (cents === undefined) return "unmeasured";
  if (from === "score" && Math.abs(cents) >= WRONG_NOTE_CENTS) return "wrong";
  if (cents > PITCH_TOLERANCE_CENTS) return "sharp";
  if (cents < -PITCH_TOLERANCE_CENTS) return "flat";
  return "in_tune";
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
};

function readNotes(take: LibraryTake): IndexedNote[] {
  const r = take.result;
  const scored = r.hasReference;
  const measured = r.insights?.notes;
  if (measured?.length) {
    return measured.flatMap((n, index) => {
      const sounding = n.midi ?? n.expectedMidi;
      if (sounding === undefined) return [];
      const reliable = n.midi !== undefined && n.pitchCoverage >= MIN_PITCH_COVERAGE && n.endSec - n.startSec >= MIN_NOTE_SEC;
      const centsFrom = !reliable ? undefined : scored && n.cents !== undefined ? "score" as const : "nearest" as const;
      const cents = centsFrom === "score" ? n.cents : centsFrom === "nearest" ? 100 * (n.midi! - Math.round(n.midi!)) : undefined;
      return [{
        index, startSec: n.startSec, endSec: n.endSec, sounding,
        written: Math.round(toWritten(sounding, take.chromatic)),
        cents: cents === undefined ? undefined : Math.round(cents), centsFrom,
        expectedWritten: scored && n.expectedMidi !== undefined ? Math.round(toWritten(n.expectedMidi, take.chromatic)) : undefined,
        pitch: pitchStatus(cents, centsFrom),
        measure: scored ? n.measure : undefined, beat: scored ? n.beat : undefined, expectedId: n.expectedId,
      }];
    });
  }
  // Older results only list detected notes: names are searchable, tuning is read against the nearest note.
  return r.detectedNotes.map((d, index) => {
    const reliable = d.confidence >= MIN_PITCH_COVERAGE && d.endSec - d.startSec >= MIN_NOTE_SEC && !Number.isInteger(d.midi);
    const cents = reliable ? Math.round(100 * (d.midi - Math.round(d.midi))) : undefined;
    return {
      index, startSec: d.startSec, endSec: d.endSec, sounding: d.midi, written: Math.round(toWritten(d.midi, take.chromatic)),
      cents, centsFrom: reliable ? "nearest" as const : undefined, pitch: pitchStatus(cents, reliable ? "nearest" : undefined),
    };
  });
}

function measureSpans(r: AnalysisResult) {
  const spans = new Map<string, { startSec: number; endSec: number }>();
  for (const e of r.rhythmEvents ?? []) {
    const start = Math.min(e.targetStartSec, e.actualStartSec ?? Infinity);
    const end = Math.max(e.targetEndSec, e.actualEndSec ?? 0);
    const s = spans.get(e.measure);
    spans.set(e.measure, s ? { startSec: Math.min(s.startSec, start), endSec: Math.max(s.endSec, end) } : { startSec: start, endSec: end });
  }
  return spans;
}

function sectionOf(label: string, notes: IndexedNote[], startSec: number, endSec: number, measure?: string): Section {
  const measured = notes.filter((n) => n.pitch !== "unmeasured");
  const inTune = measured.filter((n) => n.pitch === "in_tune").length;
  return {
    label, measure, startSec, endSec, measured: measured.length, inTune,
    accuracy: measured.length >= MIN_SECTION_NOTES ? inTune / measured.length : undefined,
  };
}

function build(take: LibraryTake): TakeIndex {
  const r = take.result;
  const hasScore = !!r.hasReference && !!r.rhythmEvents?.length;
  const notes = readNotes(take);
  const events = new Map((r.rhythmEvents ?? []).map((e) => [e.expectedId, e]));

  const problems: IndexedProblem[] = r.findings.map((f, i) => {
    const measure = f.measure ?? (f.expectedId ? events.get(f.expectedId)?.measure : undefined);
    const note = (f.expectedId ? notes.find((n) => n.expectedId === f.expectedId) : undefined)
      ?? notes.find((n) => Math.abs(n.startSec - f.startSec) <= 0.08);
    return {
      id: `F${i + 1}`, category: categoryOf(f), kind: f.kind, startSec: f.startSec,
      endSec: Math.max(f.endSec ?? f.startSec + 0.3, f.startSec + 0.1),
      measure: hasScore ? measure : undefined, beat: hasScore ? f.beat ?? (f.expectedId ? events.get(f.expectedId)?.beat : undefined) : undefined,
      message: f.message, confidence: f.confidence ?? 0.5, likely: f.status !== "review",
      note: f.kind === "misplaced_rest" ? undefined : note,
      rhythmLabel: f.expectedId ? events.get(f.expectedId)?.rhythmLabel : undefined,
    };
  });
  // Timing comes from the analyzer's own early/late findings, so its thresholds stay the only rule.
  for (const p of problems) {
    const timing = TIMING[p.kind];
    if (timing && p.note && !p.note.timing) {
      p.note.timing = timing;
      const f = r.findings[Number(p.id.slice(1)) - 1] as AnalysisFinding & { timingErrorMs?: number };
      const event = p.note.expectedId ? events.get(p.note.expectedId) : undefined;
      p.note.timingErrorMs = f.timingErrorMs ?? event?.timingErrorMs;
    }
  }

  const spans = hasScore ? measureSpans(r) : new Map();
  const sections: Section[] = hasScore
    ? [...spans].map(([m, s]) => sectionOf(`m. ${m}`, notes.filter((n) => n.measure === m), s.startSec, s.endSec, m))
    : Array.from({ length: Math.max(1, Math.ceil(r.durationSec / WINDOW_SEC)) }, (_, i) => {
        const start = i * WINDOW_SEC, end = Math.min(r.durationSec, start + WINDOW_SEC);
        return sectionOf("", notes.filter((n) => n.startSec >= start && n.startSec < end), start, end);
      }).filter((s) => s.measured > 0);

  const tempo: TempoSection[] = hasScore
    ? (r.insights?.tempo ?? []).flatMap((t) => {
        const s = spans.get(t.measure);
        return s && t.targetBpm > 0 ? [{ measure: t.measure, ...s, bpm: t.bpm, targetBpm: t.targetBpm, deviationPercent: t.deviationPercent }] : [];
      })
    : [];

  const rests: RestCheck[] = hasScore
    ? (r.rhythmEvents ?? []).filter((e) => e.kind === "rest").map((e) => ({
        expectedId: e.expectedId, measure: e.measure, beat: e.beat, startSec: e.targetStartSec, endSec: e.targetEndSec,
        problem: problems.find((p) => p.kind === "misplaced_rest" && (r.findings[Number(p.id.slice(1)) - 1].expectedId === e.expectedId)),
      }))
    : [];

  const measured = notes.filter((n) => n.pitch !== "unmeasured");
  // Newer saved analyses may include tempo estimates; this branch's analyzer
  // does not generate them. Keep search compatible without changing analysis.
  const rawEstimate = (r.insights as { estimatedTempo?: { bpm?: number; confidence?: number } } | undefined)?.estimatedTempo;
  const estimate = rawEstimate && Number.isFinite(rawEstimate.bpm) && Number.isFinite(rawEstimate.confidence)
    ? { bpm: rawEstimate.bpm!, confidence: rawEstimate.confidence! } : undefined;
  const scoreBpm = tempo.length ? median(tempo.map((t) => t.bpm)) : undefined;
  return {
    take, durationSec: r.durationSec, hasScore, notes, problems, sections, tempo, rests,
    accuracy: measured.length >= MIN_SECTION_NOTES ? measured.filter((n) => n.pitch === "in_tune").length / measured.length : undefined,
    measuredNotes: measured.length,
    bpm: scoreBpm !== undefined ? Math.round(scoreBpm) : estimate && estimate.confidence >= 0.5 ? estimate.bpm : undefined,
    bpmSource: scoreBpm !== undefined ? "score" : estimate && estimate.confidence >= 0.5 ? "estimated" : undefined,
    scoreKey: r.hasReference ? r.insights?.scoreKey : undefined,
  };
}

const cache = new WeakMap<AnalysisResult, Map<string, TakeIndex>>();

/** Index a take once per saved result and instrument; later searches reuse it. */
export function indexTake(take: LibraryTake): TakeIndex {
  let byTake = cache.get(take.result);
  if (!byTake) cache.set(take.result, (byTake = new Map()));
  const key = `${take.id}|${take.chromatic}|${take.title}|${take.semester ?? ""}|${take.pieceId ?? ""}`;
  let index = byTake.get(key);
  if (!index) byTake.set(key, (index = build(take)));
  return index;
}

/** "sharp F♯4", "late on eighth notes": a mistake's identity, so the same mistake can be found in other takes. */
export function mistakeSignature(p: IndexedProblem): { key: string; label: string } | undefined {
  const name = p.note ? noteName(p.note.written) : undefined;
  switch (p.kind) {
    case "sharp": case "flat": case "wrong_note": case "pitch_drift":
      return name ? { key: `${p.kind}|${pitchClass(p.note!.written)}|${name}`, label: `${p.kind === "wrong_note" ? "wrong note on" : p.kind === "pitch_drift" ? "pitch drifting on" : p.kind} ${name}` } : undefined;
    case "early": case "rushing": case "late": case "dragging": {
      const dir = TIMING[p.kind];
      const what = p.rhythmLabel && !/beats?$/.test(p.rhythmLabel) ? `${p.rhythmLabel}s` : name ?? "notes";
      return { key: `${dir}|${what}`, label: `${dir === "early" ? "rushing" : "late"} on ${what}` };
    }
    case "misplaced_rest": return { key: "misplaced_rest", label: "playing through rests" };
    default:
      return { key: `${p.kind}`, label: p.kind.replace(/_/g, " ") };
  }
}
