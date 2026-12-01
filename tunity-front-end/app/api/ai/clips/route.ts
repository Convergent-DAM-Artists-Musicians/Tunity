import { aiRoute, readJson, text } from "@/lib/server/ai-route";
import { AiError, structured } from "@/lib/server/openai";
import { CLIP_COACH_MAX, type ClipEvidence } from "@/lib/search/clips";

export const maxDuration = 120;

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "patterns", "practice"],
  properties: {
    summary: { type: "string", description: "Two sentences at most: what these clips have in common." },
    patterns: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["text", "clipIds"],
        properties: { text: { type: "string" }, clipIds: { type: "array", items: { type: "string" } } },
      },
    },
    practice: { type: "array", items: { type: "string" }, description: "2–4 concrete practice steps." },
  },
};

function readClips(value: unknown): ClipEvidence[] {
  if (!Array.isArray(value) || !value.length) throw new AiError("Select at least one clip.", 400);
  return value.slice(0, CLIP_COACH_MAX).map((c, i) => {
    const facts = Array.isArray(c?.facts) ? c.facts.map((f: unknown) => text(f, 160)).filter(Boolean).slice(0, 6) : [];
    const reason = text(c?.reason, 240);
    if (!reason) throw new AiError("A clip is missing its details.", 400);
    return { id: `C${i + 1}`, recording: text(c?.recording, 100), time: text(c?.time, 30), measure: text(c?.measure, 12) || undefined, reason, facts };
  });
}

/** Coaching across clips from several recordings, grounded in the clips' measured facts only. */
export async function POST(request: Request) {
  return aiRoute(request, "clips", async () => {
    const body = await readJson<{ clips?: unknown }>(request, 60_000);
    const clips = readClips(body.clips);
    const reply = await structured<{ summary: string; patterns: { text: string; clipIds: string[] }[]; practice: string[] }>({
      name: "clip_coach",
      schema,
      maxTokens: 2500,
      messages: [
        { role: "system", content: `You coach a student musician on a set of short clips from their recordings. Each clip lists facts measured by signal-processing analyzers.
- Use only the supplied facts. Never invent pitches, cents, timings, tempos or measures; quote a number only if it appears in a clip.
- Cite the clip ids (C1, C2, …) that support each pattern. Look for what repeats across clips and recordings.
- Facts marked "possible" are uncertain; say "may" for them.
- Do not judge tone quality, embouchure, breath support or posture; the analyzers do not measure them.
- Plain language, under 150 words in total.` },
        { role: "user", content: JSON.stringify({ clips }) },
      ],
    });
    const known = new Set(clips.map((c) => c.id));
    return {
      summary: text(reply.summary, 600),
      patterns: (reply.patterns ?? []).slice(0, 5).map((p) => ({
        text: text(p.text, 300), clipIds: [...new Set((p.clipIds ?? []).filter((id) => known.has(id)))],
      })).filter((p) => p.text),
      practice: (reply.practice ?? []).map((p) => text(p, 240)).filter(Boolean).slice(0, 4),
    };
  });
}
