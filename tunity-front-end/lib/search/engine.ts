/**
 * Library-wide search. Plain code over each recording's saved analysis (see library.ts):
 * the AI never produces or ranks results, and every reason shown is built from measured data.
 */
import { indexTake, mistakeSignature, type Category, type IndexedNote, type IndexedProblem, type LibraryTake, type TakeIndex } from "./library";
import { matchMelody, PASSAGE_MATCH_MAX, PASSAGE_MIN_NOTES, TUNE_MATCH_MAX } from "./melody";
import { matchesNote, noteName } from "./music";
import { describeQuery, PITCH_LABELS, type SearchFilters, type SearchQuery } from "./query";
import { TUNES } from "./tunes";

export type Moment = {
  key: string;
  takeId: string;
  startSec: number;
  endSec: number;
  /** "4" or "4–5" when the take has a score. */
  measure?: string;
  /** Up to four short measured facts. */
  facts: string[];
  /** Why this moment matches the search. */
  reason: string;
  score: number;
  /** Analyzer findings inside the moment (F1, F2, …) and their categories. */
  problemIds: string[];
  categories: Category[];
};

export type RecordingHit = {
  takeId: string;
  title: string;
  dateLabel?: string;
  createdAt?: string;
  semester?: string;
  instrument: string;
  sample?: boolean;
  hasScore: boolean;
  summary: string;
  /** Overall share of measured notes in tune, 0–100. */
  accuracy?: number;
  score: number;
  /** Place in a best-performance ranking, 1 = best. */
  rank?: number;
  moments: Moment[];
};

export type SearchOutcome = {
  query: SearchQuery;
  description: string;
  results: RecordingHit[];
  /** What could not be searched and why, e.g. recordings without a score. */
  caveats: string[];
  searched: number;
};

type Hit = { startSec: number; endSec: number; measure?: string; facts: string[]; reason: string; severity: number; problemIds: string[]; count: number };

/** Hits closer than this merge into one moment; each moment gets this much lead-in and tail. */
const MERGE_GAP_SEC = 0.3;
const PAD_SEC = 0.4;
/** Notes in a run can be this far apart (rests between them are fine). */
const RUN_GAP_SEC = 1.5;
/** A measure counts as faster or slower than marked beyond this. */
export const TEMPO_DEVIATION_PERCENT = 5;
/**
 * "Consistently": at least this many times and this share of the candidates. For pitch it is
 * judged per written note ("F4 sharp 8 of 31 times"), since a habit sits on particular notes.
 */
export const CONSISTENT_SHARE = 0.25;
export const CONSISTENT_MIN = 3;
const MAX_RESULTS = 50, MAX_MOMENTS = 25;

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const pct = (x: number) => Math.round(x * 100);
const CATEGORY_NAMES: Record<Category, string> = { pitch: "pitch", rhythm: "rhythm", articulation: "articulation", dynamics: "dynamics", tempo: "tempo" };

function inMeasures(measure: string | undefined, q: SearchQuery) {
  if (!q.measures) return true;
  const m = Number.parseInt(measure ?? "", 10);
  return Number.isFinite(m) && m >= q.measures.from && m <= q.measures.to;
}

function noteFacts(n: IndexedNote): string[] {
  const facts = [noteName(n.written)];
  if (n.pitch === "wrong" && n.expectedWritten !== undefined) facts.push(`${noteName(n.written)} instead of ${noteName(n.expectedWritten)}`);
  else if (n.pitch === "sharp" || n.pitch === "flat")
    facts.push(`${Math.abs(n.cents!)} cents ${n.pitch}${n.centsFrom === "nearest" ? " of the nearest note" : ""}`);
  else if (n.pitch === "in_tune") facts.push("in tune");
  if (n.timing) facts.push(n.timingErrorMs !== undefined ? `${Math.abs(Math.round(n.timingErrorMs))} ms ${n.timing}` : n.timing);
  if (n.measure) facts.push(`m. ${n.measure}${n.beat ? `, beat ${n.beat}` : ""}`);
  return facts;
}

function noteSeverity(n: IndexedNote, q: SearchQuery) {
  let s = q.pitch || q.timing ? 0 : 0.3;
  if (q.pitch) s = Math.max(s, n.pitch === "wrong" ? 1 : Math.min(1, Math.abs(n.cents ?? 0) / 50));
  if (q.timing) s = Math.max(s, Math.min(1, Math.abs(n.timingErrorMs ?? 100) / 200));
  return s;
}

const problemsIn = (idx: TakeIndex, start: number, end: number) =>
  idx.problems.filter((p) => p.startSec < end && p.endSec > start).map((p) => p.id);

/** Notes by name, pitch and timing; runs of notes for a sequence. */
function noteHits(idx: TakeIndex, q: SearchQuery): { hits: Hit[]; matched: number; candidates: number; pattern?: string } | undefined {
  if (!q.notes && !q.sequence && !q.pitch && !q.timing) return undefined;
  const named = (n: IndexedNote) => !q.notes || q.notes.some((s) => matchesNote(n.written, s));
  const pitchOk = (n: IndexedNote) => !q.pitch || (q.pitch === "out_of_tune" ? n.pitch === "sharp" || n.pitch === "flat" : n.pitch === q.pitch);
  const timingOk = (n: IndexedNote) => !q.timing || (q.timing === "any" ? !!n.timing : n.timing === q.timing);
  const notes = idx.notes.filter((n) => inMeasures(n.measure, q));

  if (q.sequence) {
    const seq = q.sequence;
    const hits: Hit[] = [];
    for (let i = 0; i + seq.length <= notes.length; i++) {
      const run = notes.slice(i, i + seq.length);
      if (!run.every((n, k) => matchesNote(n.written, seq[k]) && (k === 0 || n.startSec - run[k - 1].endSec <= RUN_GAP_SEC))) continue;
      const flagged = run.filter((n) => pitchOk(n) && timingOk(n));
      if ((q.pitch || q.timing) && !flagged.length) continue;
      const shown = flagged.length && (q.pitch || q.timing) ? flagged : run;
      hits.push({
        startSec: run[0].startSec, endSec: run.at(-1)!.endSec, measure: run[0].measure,
        facts: [run.map((n) => noteName(n.written)).join(" → "), ...shown.flatMap((n) => noteFacts(n).slice(1)).slice(0, 3)],
        reason: `${seq.map((s) => s.label).join(" then ")} in a row${q.pitch ? `, with ${PITCH_LABELS[q.pitch]} notes` : ""}${q.timing ? ", off the beat" : ""}`,
        severity: Math.max(0.4, ...run.map((n) => noteSeverity(n, q))), problemIds: problemsIn(idx, run[0].startSec, run.at(-1)!.endSec), count: 1,
      });
      i += seq.length - 1;
    }
    return { hits, matched: hits.length, candidates: hits.length };
  }

  const candidates = notes.filter((n) => named(n) && (!q.pitch || n.pitch !== "unmeasured"));
  let matched = candidates.filter((n) => pitchOk(n) && timingOk(n));
  let pattern: string | undefined;
  if (q.consistent) {
    const habit = (hit: IndexedNote[], of: IndexedNote[]) => hit.length >= CONSISTENT_MIN && hit.length / Math.max(1, of.length) >= CONSISTENT_SHARE;
    if (q.pitch) {
      const names = [...new Set(matched.map((n) => noteName(n.written)))].map((name) => ({
        name, hit: matched.filter((n) => noteName(n.written) === name), of: candidates.filter((n) => noteName(n.written) === name),
      })).filter((g) => habit(g.hit, g.of)).sort((a, b) => b.hit.length / b.of.length - a.hit.length / a.of.length);
      matched = names.flatMap((g) => g.hit);
      pattern = names.map((g) => `${g.name} ${PITCH_LABELS[q.pitch!]} ${g.hit.length} of ${g.of.length} times (${pct(g.hit.length / g.of.length)}%)`).join(", ");
    } else if (!habit(matched, candidates)) matched = [];
  }
  const hits = matched.map((n): Hit => {
    const name = noteName(n.written);
    const what = q.pitch === "wrong" && n.expectedWritten !== undefined ? `${name} played where the score has ${noteName(n.expectedWritten)}`
      : q.pitch && n.pitch !== "in_tune" ? `${name} ${n.pitch === "wrong" ? "is a wrong note" : `${Math.abs(n.cents!)} cents ${n.pitch}`}`
      : `You played ${name}`;
    const timing = q.timing && n.timing ? `${q.pitch ? ", and" : ""} ${n.timingErrorMs !== undefined ? `${Math.abs(Math.round(n.timingErrorMs))} ms ` : ""}${n.timing}` : "";
    return {
      startSec: n.startSec, endSec: n.endSec, measure: n.measure, facts: noteFacts(n),
      reason: q.timing && !q.pitch && !q.notes ? `${name} came in${timing}` : `${what}${timing}`,
      severity: noteSeverity(n, q), problemIds: problemsIn(idx, n.startSec, n.endSec), count: 1,
    };
  });
  return { hits, matched: matched.length, candidates: candidates.length, pattern };
}

function problemHit(p: IndexedProblem, reason?: string): Hit {
  const facts = [p.message];
  if (p.note) facts.push(noteName(p.note.written));
  if (p.measure) facts.push(`m. ${p.measure}${p.beat ? `, beat ${p.beat}` : ""}`);
  if (!p.likely) facts.push("possible (lower confidence)");
  return { startSec: p.startSec, endSec: p.endSec, measure: p.measure, facts, reason: reason ?? p.message, severity: p.confidence * (p.likely ? 1 : 0.7), problemIds: [p.id], count: 1 };
}

function categoryHits(idx: TakeIndex, q: SearchQuery) {
  if (!q.categories) return undefined;
  return idx.problems.filter((p) => q.categories!.includes(p.category) && inMeasures(p.measure, q))
    .map((p) => problemHit(p, `${CATEGORY_NAMES[p.category][0].toUpperCase()}${CATEGORY_NAMES[p.category].slice(1)}: ${p.message}`));
}

function restHits(idx: TakeIndex, q: SearchQuery) {
  if (!q.rests) return undefined;
  if (!idx.hasScore) return null;
  return idx.rests.filter((r) => r.problem && inMeasures(r.measure, q))
    .map((r) => ({ ...problemHit(r.problem!, `Sound where the score has a rest (m. ${r.measure}, beat ${r.beat})`) }));
}

function accuracyHits(idx: TakeIndex, q: SearchQuery) {
  if (q.accuracyBelow === undefined) return undefined;
  const limit = q.accuracyBelow / 100;
  const sections = idx.sections.filter((s) => s.accuracy !== undefined && inMeasures(s.measure, q));
  if (!sections.length) return null;
  return sections.filter((s) => s.accuracy! < limit).map((s): Hit => ({
    startSec: s.startSec, endSec: s.endSec, measure: s.measure,
    facts: [`${pct(s.accuracy!)}% in tune`, `${s.inTune} of ${s.measured} notes within ±30 cents`, ...(s.measure ? [`m. ${s.measure}`] : [])],
    reason: `Pitch accuracy ${pct(s.accuracy!)}% ${s.measure ? `in measure ${s.measure}` : "in this stretch"}, below ${q.accuracyBelow}%`,
    severity: Math.min(1, limit - s.accuracy! + 0.2), problemIds: problemsIn(idx, s.startSec, s.endSec), count: 1,
  }));
}

function tempoHits(idx: TakeIndex, q: SearchQuery) {
  if (!q.tempo) return undefined;
  if (!idx.hasScore || !idx.tempo.length) return null;
  return idx.tempo.filter((t) => (q.tempo === "faster" ? t.deviationPercent >= TEMPO_DEVIATION_PERCENT : t.deviationPercent <= -TEMPO_DEVIATION_PERCENT) && inMeasures(t.measure, q))
    .map((t): Hit => ({
      startSec: t.startSec, endSec: t.endSec, measure: t.measure,
      facts: [`${Math.round(t.bpm)} bpm`, `marked ${Math.round(t.targetBpm)} bpm`, `m. ${t.measure}`],
      reason: `Measure ${t.measure} at ${Math.round(t.bpm)} bpm, ${Math.abs(Math.round(t.deviationPercent))}% ${q.tempo} than the marked ${Math.round(t.targetBpm)}`,
      severity: Math.min(1, Math.abs(t.deviationPercent) / 20), problemIds: problemsIn(idx, t.startSec, t.endSec), count: 1,
    }));
}

function tuneHits(idx: TakeIndex, q: SearchQuery) {
  if (!q.tune) return undefined;
  const tune = TUNES.find((t) => t.id === q.tune)!;
  const played = idx.notes.map((n) => ({ pitch: Math.round(n.sounding), startSec: n.startSec, endSec: n.endSec }));
  const match = matchMelody(tune.notes, played);
  if (!match || match.score > TUNE_MATCH_MAX) return [];
  const quality = match.score === 0 ? "note for note" : match.score <= 0.1 ? "a close match" : "with a few different notes";
  return [{ startSec: match.startSec, endSec: match.endSec, facts: [tune.title, quality], reason: `${tune.title}, ${quality}`, severity: 1 - match.score, problemIds: [], count: 1 }];
}

const overlaps = (a: Hit, b: Hit, slack = 0.25) => a.startSec < b.endSec + slack && b.startSec < a.endSec + slack;

/** Every condition must hold: keep the first condition's hits that overlap a hit of each other condition. */
function intersect(lists: Hit[][]): Hit[] {
  const [first, ...rest] = lists;
  return first.flatMap((h) => {
    const partners = rest.map((list) => list.filter((o) => overlaps(h, o)));
    if (partners.some((p) => !p.length)) return [];
    const extra = partners.flat();
    return [{
      ...h, startSec: Math.min(h.startSec, ...extra.map((o) => o.startSec)), endSec: Math.max(h.endSec, ...extra.map((o) => o.endSec)),
      facts: [...new Set([...h.facts, ...extra.flatMap((o) => o.facts)])],
      reason: [h.reason, ...new Set(extra.map((o) => o.reason))].join("; "),
      severity: Math.max(h.severity, ...extra.map((o) => o.severity)), problemIds: [...new Set([...h.problemIds, ...extra.flatMap((o) => o.problemIds)])],
    }];
  });
}

function measureLabel(hits: Hit[]) {
  const nums = hits.map((h) => Number.parseInt(h.measure ?? "", 10)).filter(Number.isFinite);
  if (!nums.length) return undefined;
  const lo = Math.min(...nums), hi = Math.max(...nums);
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

const withCategories = (idx: TakeIndex, problemIds: string[]) => ({
  problemIds,
  categories: [...new Set(problemIds.map((id) => idx.problems.find((p) => p.id === id)?.category).filter((c): c is Category => !!c))],
});

/** Merge nearby hits into playable moments with a little lead-in. */
function toMoments(idx: TakeIndex, hits: Hit[]): Moment[] {
  const groups: Hit[][] = [];
  for (const h of [...hits].sort((a, b) => a.startSec - b.startSec)) {
    const last = groups.at(-1);
    if (last && h.startSec - Math.max(...last.map((x) => x.endSec)) <= MERGE_GAP_SEC) last.push(h);
    else groups.push([h]);
  }
  return groups.map((g) => {
    const top = g.reduce((a, b) => (b.severity > a.severity ? b : a));
    const start = Math.max(0, Math.min(...g.map((h) => h.startSec)) - PAD_SEC);
    const end = Math.min(idx.durationSec || Infinity, Math.max(...g.map((h) => h.endSec)) + PAD_SEC);
    const count = g.reduce((s, h) => s + h.count, 0);
    return {
      key: `${idx.take.id}@${start.toFixed(2)}`, takeId: idx.take.id, startSec: start, endSec: end, measure: measureLabel(g),
      facts: [...new Set([...(count > 1 ? [`${count} matches here`] : []), ...top.facts, ...g.flatMap((h) => h.facts)])].slice(0, 4),
      reason: top.reason, score: Math.min(1.5, top.severity + 0.05 * (count - 1)),
      ...withCategories(idx, [...new Set(g.flatMap((h) => h.problemIds))]),
    };
  });
}

function filterTakes(takes: LibraryTake[], f: SearchFilters = {}) {
  const title = f.title?.toLowerCase();
  return takes.filter((t) =>
    (!f.takeIds || f.takeIds.includes(t.id))
    && (!title || t.title.toLowerCase().includes(title))
    && (!f.semester || t.semester === f.semester)
    && (!f.pieceId || t.pieceId === f.pieceId)
    && (!f.instrument || t.instrument.toLowerCase().includes(f.instrument.toLowerCase()))
    && (!f.after || (t.createdAt ?? "").slice(0, 10) >= f.after)
    && (!f.before || (!!t.createdAt && t.createdAt.slice(0, 10) <= f.before)));
}

function recording(idx: TakeIndex, moments: Moment[], summary: string, score: number): RecordingHit {
  const t = idx.take;
  return {
    takeId: t.id, title: t.title, dateLabel: t.dateLabel, createdAt: t.createdAt, semester: t.semester, instrument: t.instrument,
    sample: t.sample, hasScore: idx.hasScore, summary, accuracy: idx.accuracy === undefined ? undefined : pct(idx.accuracy), score,
    moments: moments.slice(0, MAX_MOMENTS),
  };
}

const byScore = (a: RecordingHit, b: RecordingHit) => b.score - a.score || (b.createdAt ?? "").localeCompare(a.createdAt ?? "");

/** "Best performance": rank takes of one passage by pitch accuracy and flagged problems. */
function bestPerformance(q: SearchQuery, idxs: TakeIndex[], caveats: string[]): RecordingHit[] {
  const rate = (idx: TakeIndex, start: number, end: number) => {
    const notes = idx.notes.filter((n) => n.startSec >= start - 0.05 && n.startSec < end);
    const measured = notes.filter((n) => n.pitch !== "unmeasured");
    const inTune = measured.filter((n) => n.pitch === "in_tune").length;
    const problems = idx.problems.filter((p) => p.startSec >= start - 0.05 && p.startSec < end && (p.category === "pitch" || p.category === "rhythm"));
    const timing = problems.filter((p) => p.category === "rhythm").length;
    const accuracy = measured.length ? inTune / measured.length : undefined;
    const quality = (accuracy ?? 0.5) * 100 - 6 * problems.length;
    const facts = [
      accuracy === undefined ? "pitch not measured" : `${pct(accuracy)}% of notes in tune (${inTune} of ${measured.length})`,
      timing ? plural(timing, "timing problem") : "no timing problems flagged",
      problems.length - timing ? plural(problems.length - timing, "pitch problem") : "no pitch problems flagged",
    ];
    return { quality, facts, problemIds: problems.map((p) => p.id) };
  };
  const rankGroup = (entries: { idx: TakeIndex; start: number; end: number; note?: string; distance?: number }[], label: string) => {
    const rated = entries.map((e) => ({ ...e, ...rate(e.idx, e.start, e.end) }))
      .sort((a, b) => b.quality - a.quality || (a.distance ?? 0) - (b.distance ?? 0));
    return rated.map((r, i): RecordingHit => ({
      ...recording(r.idx, [{
        key: `${r.idx.take.id}@best`, takeId: r.idx.take.id, startSec: Math.max(0, r.start - 0.2), endSec: Math.min(r.idx.durationSec, r.end + 0.2),
        measure: undefined, facts: r.facts, ...withCategories(r.idx, r.problemIds), score: 1 - i / rated.length,
        reason: `${i === 0 ? "Best" : `#${i + 1}`} of ${rated.length} takes of ${label}${r.note ? ` (${r.note})` : ""}`,
      }], `${i === 0 ? "Best take" : `#${i + 1} of ${rated.length}`} · ${r.facts[0]}`, rated.length - i),
      rank: i + 1,
    }));
  };

  const passage = q.best?.passage;
  if (passage) {
    const source = idxs.find((i) => i.take.id === passage.takeId);
    const notes = source?.notes.filter((n) => n.startSec >= passage.startSec - 0.05 && n.startSec < passage.endSec) ?? [];
    if (!source || notes.length < PASSAGE_MIN_NOTES) {
      caveats.push(`Select a result with at least ${PASSAGE_MIN_NOTES} notes, then ask for the best performance of that passage.`);
      return [];
    }
    const tune = notes.map((n) => Math.round(n.sounding));
    const entries = idxs.flatMap((idx) => {
      if (idx === source) return [{ idx, start: passage.startSec, end: passage.endSec }];
      const match = matchMelody(tune, idx.notes.map((n) => ({ pitch: Math.round(n.sounding), startSec: n.startSec, endSec: n.endSec })), PASSAGE_MIN_NOTES);
      return match && match.score <= PASSAGE_MATCH_MAX
        ? [{ idx, start: match.startSec, end: match.endSec + 0.05, distance: match.score, note: match.score === 0 ? "same notes" : "close melody match, not identical" }] : [];
    });
    if (entries.length < 2) caveats.push("No other recording contains this passage yet.");
    return rankGroup(entries, `the passage from ${source.take.title}`);
  }

  // Without a selected passage: compare takes of the same practice piece or the same score.
  const groups = new Map<string, TakeIndex[]>();
  for (const idx of idxs) {
    const key = idx.take.pieceId ? `p:${idx.take.pieceId}` : idx.scoreKey ? `s:${idx.scoreKey}` : undefined;
    if (key) groups.set(key, [...(groups.get(key) ?? []), idx]);
  }
  const multi = [...groups.values()].filter((g) => g.length >= 2);
  if (!multi.length) {
    caveats.push("Best performance compares two or more takes of the same piece. Select a result to compare that passage, or record the same piece again.");
    return [];
  }
  return multi.flatMap((g) => {
    const entries = g.flatMap((idx) => {
      if (!q.measures) return [{ idx, start: 0, end: idx.durationSec }];
      const secs = idx.sections.filter((s) => inMeasures(s.measure, q));
      return secs.length ? [{ idx, start: Math.min(...secs.map((s) => s.startSec)), end: Math.max(...secs.map((s) => s.endSec)) }] : [];
    });
    return entries.length >= 2 ? rankGroup(entries, q.measures ? `measures ${q.measures.from}–${q.measures.to}` : "this piece") : [];
  });
}

/** "Similar mistakes": the same kind of mistake on the same note or rhythm, in more than one recording. */
function similarMistakes(q: SearchQuery, idxs: TakeIndex[], all: TakeIndex[], caveats: string[]): RecordingHit[] {
  const sigs = (idx: TakeIndex) => {
    const map = new Map<string, { label: string; problems: IndexedProblem[] }>();
    for (const p of idx.problems) {
      if (q.categories && !q.categories.includes(p.category)) continue;
      if (!inMeasures(p.measure, q)) continue;
      const s = mistakeSignature(p);
      if (!s) continue;
      const entry = map.get(s.key) ?? { label: s.label, problems: [] };
      entry.problems.push(p);
      map.set(s.key, entry);
    }
    return map;
  };
  const baseId = q.similar?.takeId;
  if (baseId) {
    const base = all.find((i) => i.take.id === baseId);
    if (!base) return [];
    const baseSigs = sigs(base);
    if (!baseSigs.size) { caveats.push(`${base.take.title} has no flagged mistakes to compare.`); return []; }
    return idxs.filter((i) => i !== base).flatMap((idx) => {
      const shared = [...sigs(idx)].filter(([k]) => baseSigs.has(k));
      if (!shared.length) return [];
      const moments = toMoments(idx, shared.flatMap(([, v]) => v.problems.map((p) => problemHit(p, `Same as in ${base.take.title}: ${v.label}`))));
      return [recording(idx, moments, `Shares ${plural(shared.length, "mistake")} with ${base.take.title}: ${shared.map(([, v]) => v.label).slice(0, 3).join(", ")}`, shared.length + moments.length / 100)];
    }).sort(byScore);
  }
  const perTake = idxs.map((idx) => ({ idx, sigs: sigs(idx) }));
  const takesWith = new Map<string, number>();
  for (const { sigs: s } of perTake) for (const k of s.keys()) takesWith.set(k, (takesWith.get(k) ?? 0) + 1);
  const results = perTake.flatMap(({ idx, sigs: s }) => {
    const recurring = [...s].filter(([k]) => (takesWith.get(k) ?? 0) >= 2);
    if (!recurring.length) return [];
    const moments = toMoments(idx, recurring.flatMap(([k, v]) => v.problems.map((p) =>
      problemHit(p, `${v.label[0].toUpperCase()}${v.label.slice(1)}, also in ${plural(takesWith.get(k)! - 1, "other recording")}`))));
    return [recording(idx, moments, `Mistakes you also make elsewhere: ${recurring.map(([, v]) => v.label).slice(0, 3).join(", ")}`,
      recurring.reduce((sum, [k]) => sum + takesWith.get(k)!, 0))];
  }).sort(byScore);
  if (!results.length) caveats.push("No mistake shows up in more than one recording yet.");
  return results;
}

/** Run a checked query over the library. Pure: same library and query, same results. */
export function searchLibrary(query: SearchQuery, takes: LibraryTake[]): SearchOutcome {
  const all = takes.map(indexTake);
  const pool = filterTakes(takes, query.filters).map(indexTake);
  const caveats: string[] = [];
  const titleOf = (id: string) => takes.find((t) => t.id === id)?.title;
  const done = (results: RecordingHit[]): SearchOutcome => ({
    query, description: describeQuery(query, titleOf), results: results.slice(0, MAX_RESULTS), caveats, searched: pool.length,
  });
  if (!pool.length) {
    caveats.push(takes.length ? "No recordings match those filters." : "There are no analyzed recordings to search yet.");
    return done([]);
  }
  if (query.best) return done(bestPerformance(query, pool, caveats));
  if (query.similar) return done(similarMistakes(query, pool, all, caveats));

  let noScore = 0, noPitch = 0;
  const results = pool.flatMap((idx): RecordingHit[] => {
    if (query.measures && !idx.hasScore) { noScore++; return []; }
    if (query.tempoNear) {
      const near = idx.bpm !== undefined && Math.abs(idx.bpm - query.tempoNear.bpm) <= query.tempoNear.tolerance;
      if (!near) return [];
    }
    const notes = noteHits(idx, query);
    const parts = [notes?.hits, categoryHits(idx, query), restHits(idx, query), accuracyHits(idx, query), tempoHits(idx, query), tuneHits(idx, query)];
    if (parts.some((p) => p === null)) {
      if (query.accuracyBelow !== undefined && parts[3] === null) noPitch++;
      else noScore++;
      return [];
    }
    const lists = parts.filter((p): p is Hit[] => Array.isArray(p));
    const summaries: string[] = [];
    if (!lists.length) {
      // Only a tempo or filter: the whole recording is the result.
      if (!query.tempoNear && !query.filters) return [];
      const what = query.tempoNear ? `${idx.bpm} bpm${idx.bpmSource === "estimated" ? " (estimated from the notes)" : ""}` : "Matches the filters";
      return [recording(idx, [], what, 1)];
    }
    const hits = lists.length === 1 ? lists[0] : intersect(lists);
    if (!hits.length) return [];

    if (notes) {
      const what = query.sequence ? query.sequence.map((s) => s.label).join("–")
        : query.notes ? query.notes.map((s) => s.label).join("/") : "note";
      if (notes.pattern) summaries.push(notes.pattern);
      else summaries.push(query.sequence ? plural(notes.matched, `${what} run`)
        : query.pitch || query.timing
          ? `${notes.matched} of ${notes.candidates} ${what}${notes.candidates === 1 ? "" : "s"} ${query.pitch ? PITCH_LABELS[query.pitch] : query.timing === "any" ? "off the beat" : query.timing} (${pct(notes.matched / Math.max(1, notes.candidates))}%)`
          : plural(notes.matched, what === "note" ? "note" : what, `${what}s`));
    } else if (query.consistent && hits.length < CONSISTENT_MIN) return [];
    if (query.consistent && notes?.pattern === "") return [];
    if (query.categories) summaries.push(plural(hits.length, `${query.categories.join("/")} problem`));
    if (query.rests) summaries.push(plural(hits.length, "rest", "rests") + " played through");
    if (query.accuracyBelow !== undefined) summaries.push(plural(hits.length, idx.hasScore ? "measure" : "stretch", idx.hasScore ? "measures" : "stretches") + ` under ${query.accuracyBelow}%`);
    if (query.tempo) summaries.push(plural(hits.length, "measure") + ` ${query.tempo} than marked`);
    if (query.tempoNear) summaries.push(`${idx.bpm} bpm`);
    if (query.tune) summaries.push(hits[0].reason);

    const moments = toMoments(idx, hits);
    // Recordings with more, stronger matches for their length rank first.
    const weight = hits.reduce((s, h) => s + h.severity, 0) / Math.sqrt(Math.max(8, idx.notes.length));
    const score = query.categories || query.consistent || query.accuracyBelow !== undefined || query.pitch ? weight : moments.length + weight;
    return [recording(idx, moments, summaries.join(" · "), score)];
  }).sort(byScore);

  if (noScore) caveats.push(`${plural(noScore, "recording")} ${noScore === 1 ? "has" : "have"} no score, so ${query.rests ? "rests" : query.tempo ? "the marked tempo" : "measures"} can't be checked there. Attach a score when you upload to include ${noScore === 1 ? "it" : "them"}.`);
  if (!results.length && !noScore) caveats.push(`Nothing matched in the ${plural(pool.length, "recording")} searched${query.tempo ? `: no measure was more than ${TEMPO_DEVIATION_PERCENT}% ${query.tempo} than marked` : ""}.`);
  else if (!results.length && query.tempo) caveats.push(`In the recordings with a score, no measure was more than ${TEMPO_DEVIATION_PERCENT}% ${query.tempo} than marked.`);
  if (noPitch) caveats.push(`${plural(noPitch, "recording")} had too few clearly measured notes to judge pitch accuracy.`);
  return done(results);
}
