"use client";

import { useEffect, useRef, useState } from "react";
import { getFirebaseAuth } from "@/lib/firebase";
import { compactScore, pitchName, type ImportedScore } from "@/lib/studio/score";
import { ScorePlayer } from "@/components/studio/score-player";
import "./pdf-score-review.css";

export type PdfSource = { key: string; name: string; file?: File; url?: string };

/** The approved JSON remains tied to this PDF and its recognition settings. */
export function PdfScoreReview({ source, disabled, approved, onReady, onBusy }: {
  source: PdfSource; disabled: boolean; approved: boolean;
  onReady: (file: File | null) => void; onBusy: (busy: boolean) => void;
}) {
  const [tempo, setTempo] = useState("120");
  const [transpose, setTranspose] = useState("-2");
  const [part, setPart] = useState("");
  const [score, setScore] = useState<ImportedScore | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const version = useRef(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    // The parent keys this component by PDF identity; a new PDF mounts fresh state.
    const pending = controller;
    return () => { pending.current?.abort(); onBusy(false); };
  }, [onBusy]);

  function invalidate() {
    version.current++; controller.current?.abort();
    setScore(null); setError(""); onReady(null);
  }

  async function recognize() {
    const bpm = Number(tempo);
    if (!Number.isFinite(bpm) || bpm < 1 || bpm > 400) { setError("Enter a tempo from 1 to 400 BPM."); return; }
    const ticket = ++version.current;
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(280_000)]);
    setWorking(true); onBusy(true); setError(""); setScore(null); onReady(null);
    try {
      let file = source.file;
      if (!file) {
        if (!source.url) throw new Error("This PDF is unavailable. Choose it again.");
        const response = await fetch(source.url, { signal });
        if (!response.ok) throw new Error("The saved PDF could not be loaded.");
        file = new File([await response.blob()], source.name, { type: "application/pdf" });
      }
      const user = getFirebaseAuth().currentUser;
      if (!user) throw new Error("Sign in before recognizing sheet music.");
      const form = new FormData();
      form.set("score", file); form.set("tempoBpm", tempo); form.set("transpositionSemitones", transpose);
      if (part.trim()) form.set("partId", part.trim());
      const response = await fetch("/api/scores/import", {
        method: "POST", headers: { authorization: `Bearer ${await user.getIdToken()}` }, body: form, signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "PDF recognition did not complete.");
      if (!Array.isArray(data.notes) || !data.notes.length || !data.rhythm?.events)
        throw new Error("No usable melody was recognized. Try a clearer PDF or a MusicXML score.");
      if (ticket === version.current && !abort.signal.aborted) setScore(data);
    } catch (err) {
      if (ticket === version.current && !abort.signal.aborted) setError(err instanceof Error ? err.message : "PDF recognition failed.");
    } finally {
      if (ticket === version.current && !abort.signal.aborted) { setWorking(false); onBusy(false); }
    }
  }

  function approve(checked: boolean) {
    onReady(checked && score ? new File([JSON.stringify({ ...score, requiresReview: false, reviewed: true })],
      source.name.replace(/\.pdf$/i, "") + ".reviewed.json", { type: "application/json" }) : null);
  }

  function viewPdf() {
    const url = source.url || (source.file ? URL.createObjectURL(source.file) : "");
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
    if (!source.url) window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  return <section className="pdf-review" aria-label="Recognize sheet music PDF">
    <h3>Use this PDF as the comparison score</h3>
    <p>{source.name}. Confirm the tempo and notation, then review the recognized melody.</p>
    <button type="button" className="text-button" onClick={viewPdf}>View original PDF</button>
    <div className="pdf-settings">
      <label>Practice tempo (quarter notes/minute)
        <input type="number" min="1" max="400" value={tempo} disabled={disabled || working}
          onChange={e => { invalidate(); setTempo(e.target.value); }} />
      </label>
      <label>Notation pitches
        <select value={transpose} disabled={disabled || working} onChange={e => { invalidate(); setTranspose(e.target.value); }}>
          <option value="-2">Written B-flat trumpet</option><option value="0">Concert pitch</option>
        </select>
      </label>
      <label>Part ID (only if asked)
        <input value={part} maxLength={100} placeholder="e.g. P1" disabled={disabled || working}
          onChange={e => { invalidate(); setPart(e.target.value); }} />
      </label>
    </div>
    <button type="button" className="secondary-button" disabled={disabled || working} onClick={() => void recognize()}>
      {working ? "Recognizing PDF…" : "Recognize sheet music"}
    </button>
    {working && <p role="status">Reading the notation. This can take a few minutes.</p>}
    {error && <p className="error-message" role="alert">{error}</p>}
    {score && <>
      <p><strong>{score.notes.length} notes</strong> · {score.durationSec.toFixed(2)} seconds · {score.tempoMap[0]?.bpm} BPM</p>
      <p>These are sounding pitches. For B-flat trumpet, written D sounds as C. Confirm rests and durations against your PDF too.</p>
      <ScorePlayer score={compactScore(score)} label="Hear recognized melody" />
      <div className="pdf-note-list" tabIndex={0} role="region" aria-label="Recognized notes and rests">
        <table><thead><tr><th>Bar</th><th>Beat</th><th>Sounding note</th><th>Length (beats)</th></tr></thead>
          <tbody>{score.rhythm.events.map(e => <tr key={e.id}><td>{e.measure}</td><td>{e.beat}</td>
            <td>{e.kind === "rest" ? "Rest" : pitchName(e.midi!)}</td><td>{e.durationBeats}</td></tr>)}</tbody></table>
      </div>
      <details><summary>Recognition notes</summary><ul>{score.warnings.map((w,i) => <li key={i}>{w}</li>)}</ul></details>
      <p>If anything is incorrect, correct the score in a notation editor and upload MusicXML, or try a clearer PDF.</p>
      <label className="pdf-confirm"><input type="checkbox" checked={approved} disabled={disabled}
        onChange={e => approve(e.target.checked)} /> I reviewed the melody, rests, tempo and pitch setting. Use this score for analysis.</label>
    </>}
  </section>;
}
