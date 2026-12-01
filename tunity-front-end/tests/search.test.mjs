// Library search, checked against recordings whose right answers are known:
// data/eval (synthetic, no score; answers in manifest.json) and data/practice-clips (scored).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { searchLibrary } from "../lib/search/engine.ts";
import { parseSearch } from "../lib/search/parse.ts";
import { readQuery, refineQuery } from "../lib/search/query.ts";
import { findNotes, formatTime } from "../lib/search/music.ts";
import { indexTake } from "../lib/search/library.ts";
import { clipEvidence, practiceSeed } from "../lib/search/clips.ts";

const data = new URL("../data/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, data), "utf8"));
const manifest = read("eval/manifest.json");
const trumpet = { instrument: "Trumpet in B♭", chromatic: -2 };
const EVAL = ["mary-in-tune", "mary-f-two-wrong", "twinkle", "ode-two-flat", "saints", "d-scale", "one-loud-note", "rushed-and-dragged"];
const SCORED = ["05", "05-verified", "09-verified", "pitch-drift", "staccato-long"];
const takes = [
  ...EVAL.map((name, i) => ({ id: name, title: name, createdAt: `2026-11-${String(10 + i).padStart(2, "0")}T12:00:00Z`, semester: "Fall ’26", ...trumpet, result: read(`eval/results/${name}.json`) })),
  ...SCORED.map((name) => ({ id: `clip-${name}`, title: `clip ${name}`, createdAt: "2025-04-01T12:00:00Z", semester: "Spring ’25", ...trumpet, result: read(`practice-clips/results/${name}.wav.json`) })),
];
const semesters = ["Fall ’26", "Spring ’25"];
const ctx = { takeIds: takes.map((t) => t.id), semesters };

function search(text, { previous, passage } = {}) {
  const parsed = parseSearch(text, { previous: previous?.query, takes, semesters, passage, now: new Date("2026-11-30T12:00:00Z") });
  assert.ok(parsed.recognized, `rules should read: ${text}`);
  let query = readQuery(parsed.query, ctx);
  if (parsed.refine && previous) query = refineQuery(previous.query, query, parsed.narrowToPrevious ? previous.results.map((r) => r.takeId) : undefined);
  return searchLibrary(query, takes);
}
const ids = (out) => out.results.map((r) => r.takeId).sort();
const covers = (moments, sec) => moments.some((m) => m.startSec <= sec && m.endSec >= sec);

test("note names: sharps, flats, octaves; ordinary words are not notes", () => {
  assert.deepEqual(findNotes("Find every F# and Bb4").map((n) => n.label), ["F♯", "B♭4"]);
  assert.deepEqual(findNotes("f sharp then g flat").map((n) => n.pc), [6, 6]);
  assert.deepEqual(findNotes("Find all recordings. A rest Did I play Ab?").map((n) => n.label), ["A♭"]);
  assert.equal(formatTime(65.25), "01:05.3");
});

test("every written F♯ is found, at the right times, in the right recordings", () => {
  const out = search("Find all recordings where I play F#.");
  const evalHits = out.results.filter((r) => EVAL.includes(r.takeId));
  assert.deepEqual(evalHits.map((r) => r.takeId).sort(), ["d-scale", "mary-f-two-wrong"]);
  for (const r of evalHits)
    for (const t of manifest[r.takeId].times.filter((t) => t.note.startsWith("F#")))
      assert.ok(covers(r.moments, t.start + 0.1), `${r.takeId} F♯ at ${t.start}`);
});

test("F♯ followed by A finds the run, not lone F♯s", () => {
  const out = search("Find sections where I play F# followed by A.");
  assert.deepEqual(out.query.sequence.map((n) => n.label), ["F♯", "A"]);
  for (const r of out.results) for (const m of r.moments) assert.match(m.facts[0], /^F♯\d → A\d$/);
});

test("follow-up narrows the previous search", () => {
  const first = search("Find all recordings where I play F#.");
  const next = search("Only show me the ones where I played it sharp", { previous: first });
  assert.equal(next.query.pitch, "sharp");
  assert.deepEqual(next.query.notes.map((n) => n.label), ["F♯"]);
  assert.ok(ids(next).every((id) => ids(first).includes(id)));
  for (const r of next.results) for (const m of r.moments) assert.match(m.reason, /cents sharp/);
});

test("flat notes are found where the clip was made flat", () => {
  const out = search("where did I play flat");
  const ode = out.results.find((r) => r.takeId === "ode-two-flat");
  assert.ok(ode, "ode-two-flat is found");
  for (const i of manifest["ode-two-flat"].flat) assert.ok(covers(ode.moments, manifest["ode-two-flat"].times[i].start + 0.1));
  assert.ok(!out.results.some((r) => ["mary-in-tune", "twinkle", "saints"].includes(r.takeId)), "in-tune clips are not flat");
});

test("consistently sharp is judged per note", () => {
  const out = search("Show me where I consistently play sharp.");
  assert.deepEqual(ids(out), ["clip-05"]);
  assert.match(out.results[0].summary, /^F4 sharp 8 of 31 times/);
});

test("rushing and dragging match the deliberately early and late notes", () => {
  const t = manifest["rushed-and-dragged"].times;
  const early = search("where did I rush").results.find((r) => r.takeId === "rushed-and-dragged");
  const late = search("where did I drag").results.find((r) => r.takeId === "rushed-and-dragged");
  assert.ok(covers(early.moments, t[manifest["rushed-and-dragged"].rushed[0]].start));
  assert.ok(covers(late.moments, t[manifest["rushed-and-dragged"].dragged[0]].start));
});

test("struggling with rhythm ranks the recording with the most rhythm problems first", () => {
  const out = search("Find recordings where I struggle with rhythm.");
  assert.deepEqual(out.query.categories, ["rhythm"]);
  assert.equal(out.results[0].takeId, "clip-05");
  for (const r of out.results) for (const m of r.moments) assert.ok(m.categories.includes("rhythm"));
});

test("missed rests come only from scored recordings, at the flagged rest", () => {
  const out = search("Find sections where I miss a rest.");
  assert.deepEqual(ids(out), ["clip-05", "clip-05-verified"]);
  assert.equal(out.results.find((r) => r.takeId === "clip-05").moments[0].measure, "4");
  assert.match(out.caveats[0], /8 recordings without a score/);
});

test("tempo against the score: none faster, measure 3 of clip 05 slower", () => {
  const faster = search("Show me passages where I play faster than the expected tempo.");
  assert.equal(faster.results.length, 0);
  assert.ok(faster.caveats.some((c) => /no measure was more than 5% faster/.test(c)));
  const slower = search("passages slower than the marked tempo");
  const m3 = slower.results.find((r) => r.takeId === "clip-05").moments.find((m) => m.reason.startsWith("Measure 3"));
  assert.match(m3.reason, /141 bpm, 12% slower than the marked 160/);
});

test("pitch accuracy below 80% reports the measured share", () => {
  const out = search("Show me sections where my pitch accuracy is below 80%.");
  assert.equal(out.query.accuracyBelow, 80);
  for (const r of out.results) for (const m of r.moments) {
    const pct = Number(/(\d+)% in tune/.exec(m.facts[0])[1]);
    assert.ok(pct < 80);
  }
  assert.ok(out.results.some((r) => r.takeId === "clip-05"));
});

test("similar mistakes: shared mistake kinds across recordings", () => {
  const out = search("Find recordings where I made similar mistakes.");
  assert.deepEqual(ids(out), ["clip-05", "clip-05-verified"]);
  assert.match(out.results[0].summary, /playing through rests/);
});

test("best performance of a selected passage ranks takes that contain it", () => {
  const passage = { takeId: "mary-in-tune", startSec: 0.3, endSec: 4.3 };
  const out = search("Find my best performance of this particular passage", { passage });
  assert.ok(out.results.length >= 2);
  assert.deepEqual(out.results.map((r) => r.rank), out.results.map((_, i) => i + 1));
  assert.ok(out.results.some((r) => r.takeId === "mary-f-two-wrong"));
  assert.ok(!out.results.some((r) => r.takeId === "twinkle"), "a different tune is not the same passage");
});

test("tunes and tempo filters", () => {
  assert.deepEqual(ids(search("find Mary had a little lamb")), ["mary-f-two-wrong", "mary-in-tune"]);
  const near = ids(search("takes around 150 bpm"));
  for (const id of ["saints", "ode-two-flat", "d-scale"]) assert.ok(near.includes(id));
  assert.ok(!near.includes("twinkle"));
});

test("semester and date filters", () => {
  assert.ok(ids(search("every F# from spring")).every((id) => id.startsWith("clip-")));
  assert.ok(ids(search("every E this week")).every((id) => EVAL.includes(id)));
});

test("readQuery drops anything unknown", () => {
  const q = readQuery({ notes: ["F#", "H"], pitch: "weird", filters: { takeIds: ["nope"], semester: "Summer" }, similar: { takeId: "nope" }, tempoNear: { bpm: 5 } }, ctx);
  assert.deepEqual(q, { notes: [{ pc: 6, octave: undefined, label: "F♯" }], similar: {} });
});

test("indexing reuses saved analysis and caches per result", () => {
  const take = takes.find((t) => t.id === "clip-05");
  assert.equal(indexTake(take), indexTake({ ...take }));
  assert.equal(indexTake(take).notes.length, take.result.insights.notes.length);
});

test("practice and coach input carry only measured facts", () => {
  const out = search("Show me where I consistently play sharp.");
  const clips = out.results[0].moments.slice(0, 2).map((m) => ({ ...m, takeTitle: out.results[0].title }));
  const seed = practiceSeed(clips);
  assert.ok(seed.weaknesses.length >= 1 && seed.weaknesses.every((w) => w.length <= 200));
  assert.ok(seed.weaknesses[0].includes("cents sharp"));
  assert.deepEqual(clipEvidence(clips).map((c) => c.id), ["C1", "C2"]);
});
