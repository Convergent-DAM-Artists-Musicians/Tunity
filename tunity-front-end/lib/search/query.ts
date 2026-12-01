/**
 * The one structured form every search takes. Typed questions are turned into this by simple
 * rules (parse.ts) or, for wording the rules miss, by the AI; either way readQuery checks it
 * before anything runs. The search itself (engine.ts) is plain code over saved analysis.
 */
import { CATEGORIES, type Category } from "./library";
import { noteName, parseNote, type NoteSpec } from "./music";
import { TUNES } from "./tunes";

export type PitchFilter = "sharp" | "flat" | "out_of_tune" | "wrong";
export type TimingFilter = "early" | "late" | "any";

export type SearchFilters = {
  /** Only these recordings (set by "of those" follow-ups). */
  takeIds?: string[];
  title?: string;
  /** ISO dates, inclusive. */
  after?: string;
  before?: string;
  semester?: string;
  pieceId?: string;
  instrument?: string;
};

export type Passage = { takeId: string; startSec: number; endSec: number };

export type SearchQuery = {
  /** Any of these written notes. */
  notes?: NoteSpec[];
  /** These written notes in a row. */
  sequence?: NoteSpec[];
  pitch?: PitchFilter;
  timing?: TimingFilter;
  /** Sound where the score has a rest. */
  rests?: boolean;
  /** Analyzer findings in these categories. */
  categories?: Category[];
  /** Sections whose pitch accuracy is below this percentage. */
  accuracyBelow?: number;
  /** Measures played faster or slower than the score's tempo. */
  tempo?: "faster" | "slower";
  tempoNear?: { bpm: number; tolerance: number };
  tune?: string;
  /** Keep only recordings where the match happens repeatedly. */
  consistent?: boolean;
  /** Recordings that share mistakes with this one, or with each other. */
  similar?: { takeId?: string };
  /** Rank takes of one passage from best to worst. */
  best?: { passage?: Passage };
  measures?: { from: number; to: number };
  /** Show whole recordings rather than moments. */
  group?: "recordings";
  filters?: SearchFilters;
};

export const PITCH_LABELS: Record<PitchFilter, string> = { sharp: "sharp", flat: "flat", out_of_tune: "out of tune", wrong: "wrong notes" };

const CLAUSES: (keyof SearchQuery)[] = ["notes", "sequence", "pitch", "timing", "rests", "categories", "accuracyBelow", "tempo",
  "tempoNear", "tune", "similar", "best", "measures", "filters"];

export function isEmpty(q: SearchQuery) {
  return !CLAUSES.some((k) => {
    const v = q[k];
    if (k === "filters") return !!v && Object.values(v as SearchFilters).some((x) => (Array.isArray(x) ? x.length : x));
    return Array.isArray(v) ? v.length > 0 : v !== undefined;
  });
}

/** A follow-up adds to the last search: new clauses join or replace old ones, filters combine. */
export function refineQuery(previous: SearchQuery, next: SearchQuery, previousTakeIds?: string[]): SearchQuery {
  const merged: SearchQuery = { ...previous, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) };
  merged.filters = { ...previous.filters, ...next.filters };
  if (previousTakeIds) merged.filters.takeIds = previousTakeIds;
  if (next.categories && previous.categories) merged.categories = [...new Set([...previous.categories, ...next.categories])];
  if (!Object.keys(merged.filters).length) delete merged.filters;
  return merged;
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** Plain words for what is being searched, shown above the results. */
export function describeQuery(q: SearchQuery, titleOf: (takeId: string) => string | undefined = () => undefined): string {
  const parts: string[] = [];
  if (q.best) parts.push(q.best.passage ? `your takes of the passage at ${titleOf(q.best.passage.takeId) ?? "the selected take"}, best first` : "your takes of each piece, best first");
  if (q.similar) parts.push(q.similar.takeId ? `recordings with the same mistakes as ${titleOf(q.similar.takeId) ?? "that take"}` : "mistakes you made in more than one recording");
  if (q.sequence?.length) parts.push(`${q.sequence.map((n) => n.label).join(" then ")}`);
  else if (q.notes?.length) parts.push(`every ${list(q.notes.map((n) => n.label))}`);
  if (q.pitch) parts.push(q.notes?.length || q.sequence?.length ? `played ${PITCH_LABELS[q.pitch]}` : `${PITCH_LABELS[q.pitch] === "wrong notes" ? "wrong notes" : `notes played ${PITCH_LABELS[q.pitch]}`}`);
  if (q.timing) parts.push(q.timing === "any" ? "off the beat" : q.timing === "early" ? "rushed (early)" : "dragged (late)");
  if (q.rests) parts.push("sound during rests");
  if (q.categories?.length) parts.push(`${list(q.categories)} problems`);
  if (q.accuracyBelow !== undefined) parts.push(`sections under ${q.accuracyBelow}% pitch accuracy`);
  if (q.tempo) parts.push(`measures ${q.tempo} than the marked tempo`);
  if (q.tempoNear) parts.push(`recordings around ${q.tempoNear.bpm} bpm`);
  if (q.tune) parts.push(TUNES.find((t) => t.id === q.tune)?.title ?? "a tune");
  if (q.consistent) parts.push("happening repeatedly");
  if (q.measures) parts.push(q.measures.from === q.measures.to ? `in measure ${q.measures.from}` : `in measures ${q.measures.from}–${q.measures.to}`);
  const f = q.filters ?? {};
  if (f.title) parts.push(`in “${f.title}”`);
  if (f.semester) parts.push(`from ${f.semester}`);
  if (f.after) parts.push(`since ${f.after.slice(0, 10)}`);
  if (f.before) parts.push(`before ${f.before.slice(0, 10)}`);
  if (f.instrument) parts.push(`on ${f.instrument}`);
  if (f.takeIds) parts.push(`within the last results`);
  const text = parts.join(", ") || "your recordings";
  return text[0].toUpperCase() + text.slice(1);
}

/** Context the checker needs: what exists, so nothing unknown gets through. */
export type QueryContext = { takeIds: string[]; semesters: string[]; pieceIds?: string[] };

const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const iso = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v)) ? v.slice(0, 10) : undefined);

function notesFrom(v: unknown, max: number): NoteSpec[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.slice(0, max).map((x) => {
    if (typeof x === "string") return parseNote(x);
    const o = x as NoteSpec;
    return o && Number.isInteger(o.pc) && o.pc >= 0 && o.pc < 12
      ? { pc: o.pc, octave: num(o.octave, 1, 7), label: str(o.label, 6) ?? noteName(o.pc + 60, false) }
      : undefined;
  }).filter((n): n is NoteSpec => !!n);
  return out.length ? out : undefined;
}

/** Checks any query (from rules, from the AI, or saved) before the app runs it. */
export function readQuery(value: unknown, ctx: QueryContext): SearchQuery {
  const v = (value ?? {}) as Record<string, unknown>;
  const known = new Set(ctx.takeIds);
  const q: SearchQuery = {};
  q.notes = notesFrom(v.notes, 6);
  const sequence = notesFrom(v.sequence, 12);
  if (sequence && sequence.length >= 2) q.sequence = sequence;
  if (typeof v.pitch === "string" && v.pitch in PITCH_LABELS) q.pitch = v.pitch as PitchFilter;
  if (v.timing === "early" || v.timing === "late" || v.timing === "any") q.timing = v.timing;
  if (v.rests === true) q.rests = true;
  if (Array.isArray(v.categories)) {
    const c = v.categories.filter((x): x is Category => CATEGORIES.includes(x as Category));
    if (c.length) q.categories = [...new Set(c)];
  }
  q.accuracyBelow = num(v.accuracyBelow, 1, 100);
  if (v.tempo === "faster" || v.tempo === "slower") q.tempo = v.tempo;
  const near = v.tempoNear as { bpm?: unknown; tolerance?: unknown } | undefined;
  const bpm = num(near?.bpm, 30, 300);
  if (bpm !== undefined) q.tempoNear = { bpm: Math.round(bpm), tolerance: Math.round(num(near?.tolerance, 1, 40) ?? 8) };
  if (typeof v.tune === "string" && TUNES.some((t) => t.id === v.tune)) q.tune = v.tune;
  if (v.consistent === true) q.consistent = true;
  if (v.similar && typeof v.similar === "object") {
    const id = (v.similar as { takeId?: unknown }).takeId;
    q.similar = typeof id === "string" && known.has(id) ? { takeId: id } : {};
  }
  if (v.best && typeof v.best === "object") {
    const p = (v.best as { passage?: Partial<Passage> }).passage;
    const start = num(p?.startSec, 0, 36000), end = num(p?.endSec, 0, 36000);
    q.best = p && typeof p.takeId === "string" && known.has(p.takeId) && start !== undefined && end !== undefined && end > start
      ? { passage: { takeId: p.takeId, startSec: start, endSec: end } } : {};
  }
  const m = v.measures as { from?: unknown; to?: unknown } | undefined;
  const from = num(m?.from, 1, 9999), to = num(m?.to, 1, 9999);
  if (from !== undefined) q.measures = { from: Math.round(from), to: Math.round(Math.max(from, to ?? from)) };
  if (v.group === "recordings") q.group = "recordings";

  const f = (v.filters ?? {}) as Record<string, unknown>;
  const filters: SearchFilters = {
    takeIds: Array.isArray(f.takeIds) ? f.takeIds.filter((id): id is string => typeof id === "string" && known.has(id)) : undefined,
    title: str(f.title, 80),
    after: iso(f.after),
    before: iso(f.before),
    semester: ctx.semesters.find((s) => s === f.semester),
    pieceId: typeof f.pieceId === "string" && ctx.pieceIds?.includes(f.pieceId) ? f.pieceId : undefined,
    instrument: str(f.instrument, 40),
  };
  if (filters.takeIds && !filters.takeIds.length) delete filters.takeIds;
  for (const k of Object.keys(filters) as (keyof SearchFilters)[]) if (filters[k] === undefined) delete filters[k];
  if (Object.keys(filters).length) q.filters = filters;
  for (const k of Object.keys(q) as (keyof SearchQuery)[]) if (q[k] === undefined) delete q[k];
  return q;
}
