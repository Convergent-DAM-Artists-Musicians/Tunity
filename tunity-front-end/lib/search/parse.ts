/**
 * Reads common search phrasings into a SearchQuery with plain rules. When nothing is
 * recognized the caller may ask /api/ai/search, which can only return the same structure.
 */
import type { Category } from "./library";
import { findNotes } from "./music";
import { isEmpty, type Passage, type SearchQuery } from "./query";
import { findTune } from "./tunes";

export type ParseContext = {
  /** The last search, for follow-ups such as "only the sharp ones". */
  previous?: SearchQuery;
  takes: { id: string; title: string }[];
  semesters: string[];
  /** The result the player has selected, for "this passage" and "this take". */
  passage?: Passage;
  /** Today, for "last week"; injectable for tests. */
  now?: Date;
};

export type Parsed = { query: SearchQuery; refine: boolean; narrowToPrevious: boolean; recognized: boolean };

const FOLLOW_UP = /^(?:(?:and|but|now|ok(?:ay)?|then)\s+)?(?:only|just|of (?:those|these|them)|which of|from (?:those|these)|narrow|filter|same but|what about|and)\b|\b(?:those|these|the ones|of them)\b/i;
const NARROW = /\b(those|these|the ones|of them|them)\b/i;
const SEQUENCE_JOIN = /^\s*(?:,|-|–|→|->|then|followed by|into|to|and then|before)\s*$/i;

const CATEGORY_WORDS: [RegExp, Category][] = [
  [/\b(rhythm\w*|timing|counting|in time|on the beat|subdivi\w*)\b/, "rhythm"],
  [/\b(articulat\w*|staccato|tenuto|slur\w*|tongu\w*|legato)\b/, "articulation"],
  [/\b(dynamic\w*|loud\w*|soft\w*|volume|crescendo|diminuendo|accents?)\b/, "dynamics"],
  [/\b(intonation|tuning|pitch)\b/, "pitch"],
];

function dateRange(lower: string, now: Date): { after?: string; before?: string } | undefined {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const ago = (days: number) => day(new Date(now.getTime() - days * 86400000));
  if (/\btoday\b/.test(lower)) return { after: day(now) };
  if (/\byesterday\b/.test(lower)) return { after: ago(1), before: ago(1) };
  if (/\b(this|past|last) week\b/.test(lower)) return { after: ago(7) };
  if (/\b(this|past|last) month\b/.test(lower)) return { after: ago(31) };
  if (/\b(recent(ly)?|lately)\b/.test(lower)) return { after: ago(14) };
  return undefined;
}

export function parseSearch(raw: string, ctx: ParseContext): Parsed {
  const text = raw.trim().replace(/\s+/g, " ");
  const q: SearchQuery = {};
  const filters: NonNullable<SearchQuery["filters"]> = {};

  // Take a title out first, so words inside it are not read as notes or keywords.
  let rest = text;
  const quoted = /["“]([^"”]{2,80})["”]/.exec(rest);
  const named = quoted?.[1] ?? ctx.takes.map((t) => t.title).filter((t) => t.length >= 4)
    .sort((a, b) => b.length - a.length).find((t) => rest.toLowerCase().includes(t.toLowerCase()));
  if (named) {
    filters.title = named;
    rest = rest.replace(quoted?.[0] ?? new RegExp(named.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ");
  }

  const tune = findTune(rest);
  if (tune) q.tune = tune.id;

  // Notes, then whether they are joined into a run ("F# followed by A", "C D E").
  const notes = tune ? [] : findNotes(rest);
  if (notes.length >= 2 && notes.slice(1).every((n, i) => SEQUENCE_JOIN.test(rest.slice(notes[i].index + notes[i].length, n.index)) || rest.slice(notes[i].index + notes[i].length, n.index).trim() === ""))
    q.sequence = notes.map(({ pc, octave, label }) => ({ pc, octave, label }));
  else if (notes.length) q.notes = notes.map(({ pc, octave, label }) => ({ pc, octave, label }));
  // Remove note names so "F sharp" is not also read as "played sharp".
  let lower = rest;
  for (const n of [...notes].reverse()) lower = lower.slice(0, n.index) + " ".repeat(n.length) + lower.slice(n.index + n.length);
  lower = lower.toLowerCase();

  const measures = /\b(?:measures?|bars?|m\.)\s*(\d{1,4})(?:\s*(?:-|–|to|through|and)\s*(\d{1,4}))?/.exec(lower);
  if (measures) q.measures = { from: Number(measures[1]), to: Number(measures[2] ?? measures[1]) };

  const bpm = /(\d{2,3})\s*(?:bpm|beats per minute)/.exec(lower) ?? /\btempo (?:of |around |near |at )?(\d{2,3})\b/.exec(lower);
  if (bpm && Number(bpm[1]) >= 30 && Number(bpm[1]) <= 300) {
    const within = /(?:within|±|\+\/-|plus or minus)\s*(\d{1,2})/.exec(lower);
    q.tempoNear = { bpm: Number(bpm[1]), tolerance: within ? Number(within[1]) : 8 };
  }

  const accuracy = /(?:accura\w*|in tune)\D{0,30}?(?:below|under|less than|lower than|<)\s*(\d{1,3})\s*%/.exec(lower)
    ?? /(?:below|under|less than|lower than|<)\s*(\d{1,3})\s*%\s*(?:pitch\s*)?(?:accura\w*|in tune)/.exec(lower);
  if (accuracy) q.accuracyBelow = Math.min(100, Number(accuracy[1]));

  if (/\b(faster|quicker|ahead of|speed(?:ing)? up)\b[^.]*\btempo\b|\btoo fast\b|\babove (?:the )?tempo\b/.test(lower)) q.tempo = "faster";
  else if (/\b(slower|behind)\b[^.]*\btempo\b|\btoo slow\b|\bbelow (?:the )?tempo\b|\bslow(?:ing)? down\b/.test(lower)) q.tempo = "slower";

  if (/\brests?\b/.test(lower)) q.rests = true;

  if (/\bwrong notes?\b|\bmissed notes?\b|\bincorrect notes?\b/.test(lower)) q.pitch = "wrong";
  else if (/\bsharp\b/.test(lower)) q.pitch = "sharp";
  else if (/\bflat\b/.test(lower)) q.pitch = "flat";
  else if (/\bout of tune\b|\boff[- ]pitch\b|\bintonation\b|\btuning\b/.test(lower)) q.pitch = "out_of_tune";

  if (!q.tempo) {
    if (/\b(rush\w*|early|hurr\w*)\b/.test(lower)) q.timing = "early";
    else if (/\b(drag\w*|late|behind)\b/.test(lower)) q.timing = "late";
    else if (/\b(off the beat|out of time|timing)\b/.test(lower) && (q.notes || q.sequence)) q.timing = "any";
  }

  const categories = CATEGORY_WORDS.filter(([re, c]) => re.test(lower)
    && !(c === "pitch" && (q.pitch || q.accuracyBelow !== undefined))
    && !(c === "rhythm" && (q.timing || q.rests))).map(([, c]) => c);
  if (categories.length && !q.timing) q.categories = categories;
  if (/\b(mistakes?|errors?|problems?|issues?|struggl\w*|trouble)\b/.test(lower) && !q.categories && !q.pitch && !q.timing && !q.rests
    && q.accuracyBelow === undefined && !q.tempo && !/\bsimilar|same\b/.test(lower)) q.categories = ["pitch", "rhythm"];
  if (q.categories?.includes("rhythm") && (q.notes || q.sequence)) { q.timing = "any"; q.categories = q.categories.filter((c) => c !== "rhythm"); if (!q.categories.length) delete q.categories; }

  if (/\b(consistent\w*|always|every time|keep|repeatedly|often|tend to|habitually)\b/.test(lower)) q.consistent = true;

  if (/\b(similar|same (?:kind of )?(?:mistakes?|errors?|problems?)|recurring|repeated (?:mistakes?|errors?)|again)\b/.test(lower)
    && /\b(mistakes?|errors?|problems?|issues?|similar)\b/.test(lower)) {
    // "…similar to my Autumn recital" compares against that take instead of filtering to it.
    const titled = filters.title ? ctx.takes.find((t) => t.title.toLowerCase() === filters.title!.toLowerCase()) : undefined;
    const selected = /\b(this|that|the selected) (take|recording|one)\b/.test(lower) ? ctx.passage?.takeId : undefined;
    q.similar = titled ? { takeId: titled.id } : selected ? { takeId: selected } : {};
    if (titled) delete filters.title;
  }

  if (/\b(best|cleanest|most accurate|strongest|top)\b/.test(lower) && /\b(performance|take|version|recording|run|passage|play\w*)\b/.test(lower))
    q.best = /\b(this|that|the selected)\b/.test(lower) && ctx.passage ? { passage: ctx.passage } : {};

  const semester = ctx.semesters.find((s) => lower.includes(s.toLowerCase().split(/\s/)[0]) && /\b(fall|spring|summer|winter)\b/.test(lower));
  if (semester) filters.semester = semester;
  Object.assign(filters, dateRange(lower, ctx.now ?? new Date()));

  if (/\b(recordings?|takes?|files?|performances?|songs?|pieces?)\b/.test(lower) && !/\b(sections?|passages?|spots?|moments?|places?|parts?|where in)\b/.test(lower)
    && !q.best && !q.tune)
    q.group = "recordings";

  if (Object.keys(filters).length) q.filters = filters;
  const recognized = !isEmpty(q);
  const refine = !!ctx.previous && FOLLOW_UP.test(text);
  return { query: q, refine, narrowToPrevious: refine && NARROW.test(text), recognized };
}

export const EXAMPLES = [
  "Find every F♯",
  "F♯ followed by A",
  "Where do I consistently play sharp?",
  "Recordings where I struggle with rhythm",
  "Where did I miss a rest?",
  "Faster than the marked tempo",
  "Pitch accuracy below 80%",
  "Similar mistakes",
];
