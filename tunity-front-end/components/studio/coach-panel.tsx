"use client";

import { useEffect, useId, useRef, useState } from "react";
import { aiPost } from "@/lib/studio/ai-client";
import { compactResult, type AnalysisResult, type EvidenceRef } from "@/lib/studio/analysis";
import type { CoachResult, TakeMessage } from "@/lib/studio/types";
import { CATEGORY_LABELS, EvidenceChips, type FocusRequest } from "./evidence";
import "./studio.css";

type Props = {
  title: string;
  result: AnalysisResult;
  coach?: CoachResult;
  chat?: TakeMessage[];
  onCoach: (coach: CoachResult) => void;
  onChat: (chat: TakeMessage[]) => void;
  onFocus: (focus: FocusRequest) => void;
  className?: string;
  onAddRecording?: () => void;
};

/** AI coach summary and Ask This Take chat, grounded in one analysis result. */
export function CoachPanel({ title, result, coach, chat = [], onCoach, onChat, onFocus, className = "", onAddRecording }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const requested = useRef(false);

  async function generate() {
    setLoading(true);
    setError("");
    try {
      onCoach(await aiPost<CoachResult>("/api/ai/coach", { title, result: compactResult(result) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Coaching is unavailable right now.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (coach || requested.current) return;
    requested.current = true;
    void generate();
    // Generate once per take; later runs are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className={`studio-panel coach-panel ${expanded ? "" : "coach-collapsed"} ${className}`} aria-labelledby="coach-heading">
      <header className="project-chat-summary">
        <h3 id="coach-heading">{title}</h3>
        <span>{result.durationSec.toFixed(1)} s · {result.detectedNotes.length} notes{result.hasReference ? " · Compared with score" : ""}</span>
      </header>
      <AskTake title={title} result={result} chat={chat} onChat={onChat} onFocus={onFocus} onAddRecording={onAddRecording} />
      <div className="studio-panel-heading">
        <div className="coach-heading-actions">
          {expanded && (
            <button className="studio-text-button" disabled={loading} onClick={() => void generate()}>
              {coach ? "Regenerate" : "Coach this take"}
            </button>
          )}
          <button
            className="coach-collapse"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "Hide coach summary" : "Coach summary"}
            <span aria-hidden="true">{expanded ? "−" : "+"}</span>
          </button>
        </div>
      </div>
      <div id={detailsId} hidden={!expanded}>
        {loading && <p className="studio-status" role="status"><span className="spinner" /> Reading your measurements…</p>}
        {error && <p className="studio-error" role="alert">{error}</p>}
        {coach && !loading && (
          <>
            <div className="coach-verdict">
              <h4>Take summary</h4>
              <p className="coach-summary">{coach.summary}</p>
            </div>
            {coach.reliability && <details className="coach-reliability"><summary>Analysis limitations</summary><p className="studio-caution">{coach.reliability}</p></details>}
            <ol className="coach-targets">
              {coach.targets.slice(0, 2).map((t, i) => {
                const first = t.evidence.find((e) => e.measure !== undefined || e.startSec !== undefined);
                const targetMeasures = Array.from(new Set(
                  t.evidence.flatMap((e) => e.measure ? [e.measure] : []),
                ));
                const location = targetMeasures.length
                  ? `${targetMeasures.length === 1 ? "Measure" : "Measures"} ${targetMeasures.slice(0, 2).join(", ")}`
                  : "Whole take";
                return (
                  <li key={i}>
                    <details className="coach-target">
                      <summary>
                        <span className="coach-target-title">{t.title}</span>
                        <span className="coach-target-location">{location}</span>
                        <span className={`studio-pill cat-${t.category}`}>{CATEGORY_LABELS[t.category] ?? t.category}</span>
                        <span className="coach-target-chevron" aria-hidden="true">⌄</span>
                      </summary>
                      <div className="coach-target-body">
                        <p>{t.observation} {t.practice}</p>
                        {first && (
                          <div className="coach-target-actions">
                            <button onClick={() => onFocus({ ...first, loop: false })}>▶ Listen</button>
                            <button onClick={() => onFocus({ ...first, loop: true })}>↻ Practice</button>
                          </div>
                        )}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ol>
            {!coach.targets.length && coach.encouragement && <p className="coach-encouragement">{coach.encouragement}</p>}
          </>
        )}
      </div>
    </section>
  );
}

const SUGGESTIONS = ["What should I fix first?", "Was my timing steady?"];

export function AskTake({ title, result, chat, onChat, onFocus, onAddRecording }: Pick<Props, "title" | "result" | "onChat" | "onFocus" | "onAddRecording"> & { chat: TakeMessage[] }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [chat.length, busy]);

  async function ask(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    const next: TakeMessage[] = [...chat, { role: "user", content }];
    onChat(next);
    setQuestion("");
    setBusy(true);
    setError("");
    try {
      const reply = await aiPost<{ answer: string; evidence: EvidenceRef[] }>("/api/ai/ask", {
        title, result: compactResult(result), messages: next.map(({ role, content }) => ({ role, content })),
      });
      onChat([...next, { role: "assistant", content: reply.answer, evidence: reply.evidence }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No answer is available right now.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ask-take">
      {!!chat.length && <button className="studio-text-button ask-clear" disabled={busy} onClick={() => onChat([])}>Clear conversation</button>}
      <div className="ask-log" ref={log} role="log" aria-label="Coach conversation">
        {!chat.length && <div className="ask-message assistant">
          <span className="ask-speaker">Tunity</span>
          <p>Ask me about this take, or pick a question to get started.</p>
          <div className="ask-suggestions">
            {SUGGESTIONS.map((s) => <button key={s} disabled={busy} onClick={() => void ask(s)}>{s}</button>)}
          </div>
        </div>}
        {chat.map((m, i) => (
          <div key={i} className={`ask-message ${m.role}`}>
            <span className="ask-speaker">{m.role === "user" ? "You" : "Tunity"}</span>
            <p>{m.content}</p>
            {m.evidence && <EvidenceChips refs={m.evidence} onFocus={onFocus} />}
          </div>
        ))}
        {busy && <p className="studio-status" role="status"><span className="spinner" /> Checking the analysis…</p>}
      </div>
      {error && <p className="studio-error" role="alert">{error}</p>}
      <form className="ask-form" onSubmit={(e) => { e.preventDefault(); void ask(question); }}>
        {onAddRecording && <button type="button" className="ask-add" onClick={onAddRecording} disabled={busy} aria-label="Add a recording">+</button>}
        <input aria-label="Ask a question about this take" placeholder="Ask about this take…"
          value={question} maxLength={500} disabled={busy} onChange={(e) => setQuestion(e.target.value)} />
        <button type="submit" className="ask-send" aria-label="Send question" disabled={busy || !question.trim()}>
          <svg width="32" height="32" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="11" fill="currentColor" />
            <path d="M12 17V7.5M8 11l4-4 4 4" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>
    </div>
  );
}
