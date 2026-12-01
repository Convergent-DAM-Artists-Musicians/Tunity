import { practiceAccess } from "@/lib/server/practice-access";
import { importScore } from "@/lib/server/score-import";
import { MAX_SHEET_BYTES } from "@/lib/sheet-model";

export const maxDuration = 300;
let busy = false;

/** Recognition does not save a recording or consume a trial upload. */
export async function POST(request: Request) {
  const denied = await practiceAccess(request, { allowUnstartedTrial: true });
  if (denied) return denied;
  if (busy) return Response.json({ error: "A PDF is already being recognized. Try again when it finishes." }, { status: 429 });
  if (Number(request.headers.get("content-length")) > MAX_SHEET_BYTES + 65536)
    return Response.json({ error: "Choose a PDF up to 500 KiB." }, { status: 413 });
  busy = true;
  try {
    const form = await request.formData();
    const file = form.get("score");
    if (!(file instanceof File) || !file.size || file.size > MAX_SHEET_BYTES || !file.name.toLowerCase().endsWith(".pdf"))
      return Response.json({ error: "Choose a nonempty PDF up to 500 KiB." }, { status: 400 });
    const rawTempo = form.get("tempoBpm"), rawTranspose = form.get("transpositionSemitones");
    const tempoBpm = Number(rawTempo), transpositionSemitones = Number(rawTranspose);
    if (typeof rawTempo !== "string" || !rawTempo.trim() || !Number.isFinite(tempoBpm) || tempoBpm < 1 || tempoBpm > 400
      || typeof rawTranspose !== "string" || !rawTranspose.trim() || !Number.isInteger(transpositionSemitones) || Math.abs(transpositionSemitones) > 24)
      return Response.json({ error: "Enter a tempo from 1 to 400 BPM and choose the notation pitch setting." }, { status: 400 });
    const partId = form.get("partId");
    if (partId !== null && (typeof partId !== "string" || partId.length > 100))
      return Response.json({ error: "Invalid part selection." }, { status: 400 });
    const score = await importScore(new Uint8Array(await file.arrayBuffer()), ".pdf", {
      tempoBpm, transpositionSemitones, ...(partId ? { partId: partId as string } : {}),
    });
    return Response.json({ ...score, requiresReview: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = (error as { status?: number })?.status;
    return Response.json({ error: error instanceof Error ? error.message : "PDF recognition failed. Try a clearer scan or MusicXML." },
      { status: typeof status === "number" && status >= 400 && status <= 599 ? status : 422 });
  } finally { busy = false; }
}
