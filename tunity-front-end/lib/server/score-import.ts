import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ImportedScore } from "../studio/score";
import { AiError } from "./openai";

const run = promisify(execFile);
export const SCORE_EXTENSIONS = [".xml", ".musicxml", ".mxl", ".pdf"];
export type ScoreOptions = { partId?: string; tempoBpm?: number; transpositionSemitones?: number };

/** Uses the backend importer; PDF recognition invokes server-owned Audiveris in batch mode. */
export async function importScore(bytes: Uint8Array, extension: string, options: ScoreOptions = {}): Promise<ImportedScore> {
  if (!SCORE_EXTENSIONS.includes(extension)) throw new AiError("Use PDF, MusicXML (.musicxml, .xml), or MXL sheet music.", 400);
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) throw new AiError("Score must be a nonempty file under 2 MB.", 400);
  const pdf = extension === ".pdf";
  if (pdf && (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-")) throw new AiError("The file is not a valid PDF.", 400);
  if (pdf && (!Number.isFinite(options.tempoBpm) || options.tempoBpm! < 1 || options.tempoBpm! > 400
    || !Number.isInteger(options.transpositionSemitones) || Math.abs(options.transpositionSemitones!) > 24)) {
    throw new AiError("Confirm the practice tempo and written-to-sounding transposition before recognizing a PDF.", 400);
  }
  const folder = await mkdtemp(join(tmpdir(), "tunity-score-"));
  try {
    const path = join(folder, `score${extension}`);
    await writeFile(path, bytes);
    const cli = resolve(process.env.TUNITY_BACKEND_DIR || "../back-end", "src/score-json.ts");
    try {
      const { stdout } = await run(process.env.TUNITY_NODE_PATH || "node", [cli, path, JSON.stringify(options)], {
        timeout: pdf ? 265_000 : 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
      });
      return JSON.parse(stdout) as ImportedScore;
    } catch (error) {
      const message = (error as { stderr?: string }).stderr?.trim().split("\n").at(-1);
      throw new AiError(message ? `This score could not be read: ${message}` : "This score could not be read.", 422);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
