/**
 * Checks that work without a reference score. Everything here is relative to the
 * recording itself: pitch against the nearest equal-tempered note, loudness against
 * the rest of the take, and timing against a beat estimated from the note onsets.
 */
import type { NoteMeasurement } from "./types.ts";

export type TempoEstimate = { bpm: number; confidence: number; source: "score" | "onsets" };

export type UnscoredFinding = {
  category: "pitch" | "dynamics" | "rhythm";
  kind: "sharp" | "flat" | "too_loud" | "rushing" | "dragging";
  note: NoteMeasurement;
  message: string;
  confidence: number;
  cents?: number;
  timingErrorMs?: number;
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
};

/** Note values a beat can be split into or held for, in beats. */
const VALUES = [0.5, 1, 1.5, 2, 3, 4];
const nearestValue = (ratio: number) =>
  VALUES.reduce((best, v) => (Math.abs(ratio - v) < Math.abs(ratio - best) ? v : best));

/**
 * The beat is usually the most common gap between note starts. Take the median gap, fold it
 * into 60–180 bpm (detected tempo is often half or double the real one), then fine-tune within
 * ±10% to the tempo that explains the most gaps as common note values.
 */
export function estimateTempo(onsets: number[]): TempoEstimate | undefined {
  const sorted = [...onsets].sort((a, b) => a - b);
  const gaps = sorted.slice(1).map((t, i) => t - sorted[i]).filter((g) => g >= 0.12 && g <= 2.5);
  if (gaps.length < 4) return undefined;
  let typical = 60 / median(gaps);
  while (typical < 60) typical *= 2;
  while (typical >= 180) typical /= 2;
  const fit = (bpm: number) => gaps.reduce((sum, g) => {
    const r = g / (60 / bpm);
    return sum + Math.exp(-(((r - nearestValue(r)) / 0.08) ** 2) / 2);
  }, 0) / gaps.length;
  let best = typical;
  for (let bpm = Math.round(typical * 0.9); bpm <= typical * 1.1; bpm += 0.5) if (fit(bpm) > fit(best) + 1e-9) best = bpm;
  const beat = 60 / best;
  const confidence = gaps.filter((g) => Math.abs(g / beat - nearestValue(g / beat)) < 0.12).length / gaps.length;
  return { bpm: Math.round(best), confidence: Number(confidence.toFixed(2)), source: "onsets" };
}

export function unscoredFindings(
  notes: NoteMeasurement[],
  tempo: TempoEstimate | undefined,
  { toleranceCents = 30, loudDb = 6 } = {},
): UnscoredFinding[] {
  const findings: UnscoredFinding[] = [];

  for (const n of notes) {
    if (n.midi === undefined || n.pitchCoverage < 0.65 || n.endSec - n.startSec < 0.15) continue;
    const cents = 100 * (n.midi - Math.round(n.midi));
    if (Math.abs(cents) > toleranceCents)
      findings.push({
        category: "pitch", kind: cents > 0 ? "sharp" : "flat", note: n, cents: Math.round(cents),
        message: `About ${Math.round(Math.abs(cents))} cents ${cents > 0 ? "sharp" : "flat"} of the nearest note.`,
        confidence: Math.min(0.9, n.pitchCoverage),
      });
  }

  const levels = notes.map((n) => n.loudnessDb).filter(Number.isFinite);
  if (levels.length >= 5) {
    const typical = median(levels);
    for (const n of notes)
      if (n.loudnessDb - typical > loudDb)
        findings.push({
          category: "dynamics", kind: "too_loud", note: n,
          message: "Noticeably louder than the rest of this take.", confidence: 0.7,
        });
  }

  if (tempo && tempo.confidence >= 0.6 && notes.length >= 6) {
    const beat = 60 / tempo.bpm;
    const limitMs = Math.max(90, 180 * beat);
    const ordered = [...notes].sort((a, b) => a.startSec - b.startSec);
    // When a note is flagged, measure the next one from where it should have been,
    // so one late note is not also reported as the next note rushing.
    let anchor = ordered[0].startSec;
    for (const n of ordered.slice(1)) {
      const ratio = (n.startSec - anchor) / beat;
      if (ratio > 4.25) { anchor = n.startSec; continue; }
      const expected = anchor + nearestValue(ratio) * beat;
      const errorMs = (n.startSec - expected) * 1000;
      if (Math.abs(errorMs) > limitMs) {
        findings.push({
          category: "rhythm", kind: errorMs < 0 ? "rushing" : "dragging", note: n, timingErrorMs: Math.round(errorMs),
          message: `Came in about ${(Math.abs(errorMs) / 1000).toFixed(2)} s ${errorMs < 0 ? "early" : "late"} for the beat.`,
          confidence: Math.min(0.8, tempo.confidence),
        });
        anchor = expected;
      } else anchor = n.startSec;
    }
  }
  return findings;
}
