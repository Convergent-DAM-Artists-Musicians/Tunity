/** Saved clips: a time range of one recording, kept with the measured facts that found it. */
import type { Moment, RecordingHit } from "./engine";
import { formatRange } from "./music";

export type Clip = {
  id: string;
  uid: string;
  takeId: string;
  takeTitle: string;
  sample?: boolean;
  startSec: number;
  endSec: number;
  measure?: string;
  facts: string[];
  reason: string;
  /** The search that found it, so the player remembers why it was saved. */
  search: string;
  collection: string;
  createdAt: string;
};

/** What practice tools receive about a clip: measured facts only. */
export type ClipEvidence = { id: string; recording: string; time: string; measure?: string; reason: string; facts: string[] };

export const DEFAULT_COLLECTION = "Saved clips";
export const COLLECTION_MAX = 60;
/** The coach looks at this many clips at once. */
export const CLIP_COACH_MAX = 12;

export const sameRange = (a: { takeId: string; startSec: number; endSec: number }, b: { takeId: string; startSec: number; endSec: number }) =>
  a.takeId === b.takeId && Math.abs(a.startSec - b.startSec) < 0.05 && Math.abs(a.endSec - b.endSec) < 0.05;

export function clipFromMoment(m: Moment, hit: Pick<RecordingHit, "title" | "sample">, search: string, collection: string, uid: string): Clip {
  return {
    id: crypto.randomUUID(), uid, takeId: m.takeId, takeTitle: hit.title, sample: hit.sample,
    startSec: m.startSec, endSec: m.endSec, measure: m.measure, facts: m.facts, reason: m.reason,
    search: search.slice(0, 200), collection: collection.trim().slice(0, COLLECTION_MAX) || DEFAULT_COLLECTION,
    createdAt: new Date().toISOString(),
  };
}

export const clipEvidence = (clips: Pick<Clip, "id" | "takeTitle" | "startSec" | "endSec" | "measure" | "reason" | "facts">[]): ClipEvidence[] =>
  clips.slice(0, CLIP_COACH_MAX).map((c, i) => ({
    id: `C${i + 1}`, recording: c.takeTitle, time: formatRange(c.startSec, c.endSec), measure: c.measure, reason: c.reason, facts: c.facts,
  }));

/** Weakness lines and context for Generate practice, written from the clips' own facts. */
export function practiceSeed(clips: Pick<Clip, "takeTitle" | "startSec" | "endSec" | "measure" | "reason" | "facts">[]) {
  const reasons = new Map<string, string[]>();
  for (const c of clips) {
    const where = `${c.takeTitle}${c.measure ? `, m. ${c.measure}` : `, ${formatRange(c.startSec, c.endSec)}`}`;
    reasons.set(c.reason, [...(reasons.get(c.reason) ?? []), where]);
  }
  const weaknesses = [...reasons].slice(0, 6).map(([reason, where]) =>
    `${reason} (${where.slice(0, 2).join("; ")}${where.length > 2 ? `; ${where.length - 2} more` : ""})`.slice(0, 200));
  const context = clips.map((c) => `- ${c.takeTitle} ${formatRange(c.startSec, c.endSec)}${c.measure ? ` m. ${c.measure}` : ""}: ${c.facts.join("; ")}`)
    .join("\n").slice(0, 4000);
  return { prompt: "Write an exercise that targets the mistakes in these clips.", weaknesses, context, collection: "Clip practice" };
}
