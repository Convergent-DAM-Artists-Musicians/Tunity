import { aiRoute, readJson, text } from "@/lib/server/ai-route";
import { AiError, structured } from "@/lib/server/openai";
import { CATEGORIES } from "@/lib/search/library";
import { readQuery, type SearchQuery } from "@/lib/search/query";
import { TUNES } from "@/lib/search/tunes";

export const maxDuration = 60;

const nullable = (type: string, extra: object = {}) => ({ type: [type, "null"], ...extra });

/**
 * Turns a search the simple rules could not read into the app's query structure. The model
 * sees the question, recording titles and the previous query; never analysis data. It cannot
 * return results: the app runs the query itself.
 */
function schema(semesters: string[]) {
  const properties = {
    supported: { type: "boolean", description: "False when the request asks for something these fields cannot express." },
    refine: { type: "boolean", description: "True when the request narrows or adjusts the previous search." },
    narrowToPrevious: { type: "boolean", description: "True when it says to look only within the previous results (those, these, the ones)." },
    notes: { type: "array", items: { type: "string" }, description: "Written note names, any of which match: F#, Bb, C5." },
    sequence: { type: "array", items: { type: "string" }, description: "Written notes played in a row, in order." },
    pitch: nullable("string", { enum: ["sharp", "flat", "out_of_tune", "wrong", null] }),
    timing: nullable("string", { enum: ["early", "late", "any", null], description: "early = rushing, late = dragging." }),
    rests: { type: "boolean", description: "Sound where the score has a rest (missed rests)." },
    categories: { type: "array", items: { type: "string", enum: CATEGORIES }, description: "Kinds of flagged problems." },
    accuracyBelow: nullable("number", { description: "Sections whose pitch accuracy percentage is below this." }),
    tempo: nullable("string", { enum: ["faster", "slower", null], description: "Measures faster or slower than the score's tempo." }),
    tempoNearBpm: nullable("number"),
    tempoTolerance: nullable("number"),
    tune: nullable("string", { enum: [...TUNES.map((t) => t.id), null] }),
    consistent: { type: "boolean", description: "Only where it happens repeatedly (consistently, always, keep doing)." },
    similar: { type: "boolean", description: "Recordings that share the same mistakes." },
    similarTakeId: nullable("string", { description: "Compare with this recording id, when one is named." }),
    best: { type: "boolean", description: "Rank takes of the same passage or piece, best first." },
    bestUsesSelection: { type: "boolean", description: "The request refers to this/that passage the player selected." },
    measureFrom: nullable("integer"),
    measureTo: nullable("integer"),
    groupRecordings: { type: "boolean", description: "The player wants whole recordings rather than moments." },
    titleContains: nullable("string", { description: "Only recordings whose title contains this." }),
    after: nullable("string", { description: "YYYY-MM-DD, inclusive." }),
    before: nullable("string", { description: "YYYY-MM-DD, inclusive." }),
    semester: nullable("string", { enum: [...semesters, null] }),
  };
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

type Reply = {
  supported: boolean; refine: boolean; narrowToPrevious: boolean; notes: string[]; sequence: string[];
  pitch: string | null; timing: string | null; rests: boolean; categories: string[]; accuracyBelow: number | null;
  tempo: string | null; tempoNearBpm: number | null; tempoTolerance: number | null; tune: string | null; consistent: boolean;
  similar: boolean; similarTakeId: string | null; best: boolean; bestUsesSelection: boolean; measureFrom: number | null;
  measureTo: number | null; groupRecordings: boolean; titleContains: string | null; after: string | null; before: string | null;
  semester: string | null;
};

export async function POST(request: Request) {
  return aiRoute(request, "search", async () => {
    const body = await readJson<{ question?: unknown; previous?: unknown; takes?: unknown; semesters?: unknown; today?: unknown }>(request, 60_000);
    const question = text(body.question, 300);
    if (!question) throw new AiError("Type what you are looking for.", 400);
    const takes = (Array.isArray(body.takes) ? body.takes : []).slice(0, 300)
      .filter((t): t is { id: string; title: string; date?: string } => typeof t?.id === "string" && typeof t?.title === "string")
      .map((t) => ({ id: t.id.slice(0, 80), title: t.title.slice(0, 100), date: typeof t.date === "string" ? t.date.slice(0, 10) : undefined }));
    const semesters = (Array.isArray(body.semesters) ? body.semesters : []).filter((s): s is string => typeof s === "string").slice(0, 12).map((s) => s.slice(0, 30));
    const ctx = { takeIds: takes.map((t) => t.id), semesters };
    const previous = body.previous ? readQuery(body.previous, ctx) : undefined;
    const today = typeof body.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : new Date().toISOString().slice(0, 10);

    const r = await structured<Reply>({
      name: "library_search",
      schema: schema(semesters),
      maxTokens: 1500,
      effort: "minimal",
      messages: [
        { role: "system", content: `You turn a musician's request into a search over their own analyzed recordings.
Fill only the fields the request asks for; leave others empty, false or null. Never guess note names, numbers or recordings that were not mentioned.
Notes are written pitch as the player reads them. "Struggle with rhythm" means categories ["rhythm"]; "miss a rest" means rests; "faster than the tempo" means tempo "faster".
If the request is about something these fields cannot express (tone quality, breathing, posture, a feeling), set supported false.
Today is ${today}.` },
        { role: "user", content: JSON.stringify({ request: question, previousSearch: previous ?? null, recordings: takes, semesters }) },
      ],
    });
    if (!r.supported) return { supported: false };
    const raw: Record<string, unknown> = {
      notes: r.notes, sequence: r.sequence, pitch: r.pitch, timing: r.timing, rests: r.rests || undefined,
      categories: r.categories, accuracyBelow: r.accuracyBelow ?? undefined, tempo: r.tempo,
      tempoNear: r.tempoNearBpm ? { bpm: r.tempoNearBpm, tolerance: r.tempoTolerance ?? 8 } : undefined,
      tune: r.tune, consistent: r.consistent || undefined,
      similar: r.similar ? { takeId: r.similarTakeId ?? undefined } : undefined,
      best: r.best ? {} : undefined,
      measures: r.measureFrom ? { from: r.measureFrom, to: r.measureTo ?? r.measureFrom } : undefined,
      group: r.groupRecordings ? "recordings" : undefined,
      filters: { title: r.titleContains, after: r.after, before: r.before, semester: r.semester },
    };
    const query: SearchQuery = readQuery(raw, ctx);
    return { supported: true, query, refine: r.refine && !!previous, narrowToPrevious: r.narrowToPrevious && !!previous, bestUsesSelection: r.best && r.bestUsesSelection };
  });
}
