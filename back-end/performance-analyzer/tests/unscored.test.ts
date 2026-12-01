import test from "node:test";
import assert from "node:assert/strict";
import { estimateTempo, unscoredFindings } from "../src/unscored.ts";
import type { NoteMeasurement } from "../src/types.ts";

const note = (startSec: number, extra: Partial<NoteMeasurement> = {}): NoteMeasurement => ({
  expectedId: `detected-${startSec}`, measure: "Recording", beat: 1, startSec, endSec: startSec + 0.4,
  midi: 67, pitchCoverage: 0.9, pitchCurve: [], loudnessDb: -20, ...extra,
});
const beats = (bpm: number, values: number[], start = 0.5) => {
  const out: number[] = [];
  let t = start;
  for (const v of values) { out.push(t); t += (v * 60) / bpm; }
  return out;
};

test("estimates tempo from mixed note values", () => {
  const onsets = beats(120, [1, 1, 0.5, 0.5, 1, 2, 1, 1, 0.5, 0.5, 1, 1]);
  const tempo = estimateTempo(onsets)!;
  assert.ok(Math.abs(tempo.bpm - 120) <= 2, `got ${tempo.bpm}`);
  assert.ok(tempo.confidence >= 0.9);
  assert.equal(estimateTempo([0, 1]), undefined);
});

test("flags notes sharp or flat of the nearest note, but not small offsets", () => {
  const found = unscoredFindings([note(0, { midi: 67.4 }), note(1, { midi: 66.6 }), note(2, { midi: 67.1 })], undefined);
  assert.deepEqual(found.map((f) => [f.kind, f.cents]), [["sharp", 40], ["flat", -40]]);
  assert.match(found[0].message, /cents sharp/);
});

test("ignores short or unreliable notes for pitch", () => {
  assert.equal(unscoredFindings([note(0, { midi: 67.4, endSec: 0.1 }), note(1, { midi: 67.4, pitchCoverage: 0.3 })], undefined).length, 0);
});

test("volume is relative to the take and never quotes decibels", () => {
  const notes = [0, 1, 2, 3, 4, 5].map((t) => note(t, { loudnessDb: t === 3 ? -10 : -20 }));
  const found = unscoredFindings(notes, undefined);
  assert.deepEqual(found.map((f) => [f.kind, f.note.startSec]), [["too_loud", 3]]);
  assert.doesNotMatch(found[0].message, /dB/);
});

test("one late note is reported once, not also as the next note rushing", () => {
  const onsets = beats(100, [1, 1, 1, 1, 1, 1, 1, 1]);
  onsets[4] += 0.13; // a third of a beat late would look like a dotted rhythm without a score
  const tempo = { bpm: 100, confidence: 1, source: "onsets" as const };
  const found = unscoredFindings(onsets.map((t) => note(t)), tempo);
  assert.deepEqual(found.map((f) => [f.kind, f.note.startSec]), [["dragging", onsets[4]]]);
  assert.equal(found[0].timingErrorMs, 130);
});

test("no timing findings when the tempo is uncertain", () => {
  const onsets = beats(100, [1, 1, 1, 1, 1, 1, 1]);
  onsets[3] -= 0.25;
  assert.equal(unscoredFindings(onsets.map((t) => note(t)), { bpm: 100, confidence: 0.4, source: "onsets" }).length, 0);
});
