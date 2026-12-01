"use client";

import type { EtudeResult, PracticePiece } from "@/lib/studio/types";
export function etudePiece(etude: EtudeResult, collection: string, request: string, uid: string): PracticePiece {
  const slug = etude.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "etude";
  return {
    id: crypto.randomUUID(), uid, title: etude.title, createdAt: new Date().toISOString(),
    source: "etude", collection, fileName: `${slug}.musicxml`,
    file: new Blob([etude.xml], { type: "application/vnd.recordare.musicxml+xml" }), xml: etude.xml,
    reference: etude.reference, instrument: etude.instrument, keyName: etude.keyName, meter: etude.meter,
    tempoBpm: etude.tempoBpm, focus: etude.focus, description: etude.description, tips: etude.tips, prompt: request,
  };
}
