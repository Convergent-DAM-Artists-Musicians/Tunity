"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { aiPost } from "@/lib/studio/ai-client";
import { compactResult, readResult, type AnalysisResult } from "@/lib/studio/analysis";
import { comparable, compareTakes, type ComparedFinding, type TakeMetric, type TakeComparison as Comparison } from "@/lib/studio/compare";
import type { ComparisonNarrative, ComparisonRef } from "@/lib/studio/types";
import { pitchName } from "@/lib/studio/score";
import { CATEGORY_LABELS, type FocusRequest } from "./evidence";
import "./studio.css";

export type TakeOption = { id: string; name: string; date: string; createdAt?: string; result: AnalysisResult };

function metricDelta(metric: TakeMetric) {
  return metric.before === null || metric.after === null ? null : Number((metric.after - metric.before).toFixed(1));
}

function comparisonVerdict(comparison: Comparison) {
  const pitch = comparison.metrics.find((metric) => metric.id === "cents");
  const offset = pitch ? metricDelta(pitch) : null;
  const newPitch = comparison.added.filter((finding) => finding.category === "pitch").length;
  const resolvedPitch = comparison.resolved.filter((finding) => finding.category === "pitch").length;
  if (offset) {
    const findings = offset > 0 ? newPitch : resolvedPitch;
    const direction = offset > 0 ? "declined" : "improved";
    const findingSummary = findings ? `${findings} ${offset > 0 ? "new" : "resolved"} pitch ${findings === 1 ? "finding" : "findings"}, ` : "";
    return `Pitch ${direction}: ${findingSummary}average offset ${offset > 0 ? "up" : "down"} ${Math.abs(offset)} cents.`;
  }
  const { added, resolved } = comparison;
  if (!added.length && !resolved.length) return "No new or resolved findings.";
  return [added.length ? `${added.length} new` : "", resolved.length ? `${resolved.length} resolved` : ""].filter(Boolean).join(" · ") + " findings";
}

type Props = {
  current: TakeOption;
  others: TakeOption[];
  onFocus: (f: FocusRequest) => void;
  /** Two-column clip layout with analysis upload (practice-clip /dev page). */
  variant?: "default" | "clip";
  allowUpload?: boolean;
  collapseVersion?: number;
  openOnEnter?: boolean;
};

/** Compare the open take with another take of the same score. */
export function TakeComparison({ current, others, onFocus, variant = "default", allowUpload = false, collapseVersion, openOnEnter = false }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDetailsElement>(null);
  const [imported, setImported] = useState<TakeOption[]>([]);
  const [otherId, setOtherId] = useState("");
  const [narrative, setNarrative] = useState<{ key: string; value: ComparisonNarrative }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [importError, setImportError] = useState("");

  useEffect(() => {
    if (panel.current) panel.current.open = openOnEnter;
  }, [collapseVersion, openOnEnter]);

  const options = useMemo(() => {
    const seen = new Set<string>([current.id]);
    const merged: TakeOption[] = [];
    for (const o of [...imported, ...others]) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      merged.push(o);
    }
    return merged
      .map((o) => ({ ...o, problem: comparable(o.result, current.result) }))
      .sort((a, b) => Number(!!a.problem) - Number(!!b.problem) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  }, [others, imported, current]);

  const compatible = options.filter((o) => !o.problem);
  const selectedId = otherId && options.some((o) => o.id === otherId && !o.problem)
    ? otherId
    : (compatible[0]?.id ?? "");
  const other = options.find((o) => o.id === selectedId && !o.problem);
  const currentIsLater = !other || (current.createdAt ?? "") >= (other.createdAt ?? "");
  const before = other ? (currentIsLater ? other : current) : undefined;
  const after = other ? (currentIsLater ? current : other) : undefined;
  const comparison = before && after ? compareTakes(before.result, after.result) : undefined;
  const clip = variant === "clip";

  async function explain() {
    if (!before || !after) return;
    setBusy(true);
    setError("");
    try {
      const value = await aiPost<ComparisonNarrative>("/api/ai/compare", {
        before: { name: before.name, result: compactResult(before.result) },
        after: { name: after.name, result: compactResult(after.result) },
      });
      setNarrative({ key: `${before.id}:${after.id}`, value });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The comparison could not be explained right now.");
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    setImportError("");
    try {
      const result = readResult(JSON.parse(await file.text()));
      const problem = comparable(result, current.result);
      if (problem) throw new Error(problem);
      const take: TakeOption = {
        id: `upload-${file.name}-${file.size}-${file.lastModified}`,
        name: file.name.replace(/\.json$/i, ""),
        date: "Uploaded",
        createdAt: new Date(file.lastModified || Date.now()).toISOString(),
        result,
      };
      setImported((items) => [take, ...items.filter((t) => t.id !== take.id)]);
      setOtherId(take.id);
      setNarrative(undefined);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : "That file is not a usable analysis.");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  const jump = (f: { measure?: string; expectedId?: string; startSec?: number; endSec?: number }, side: "before" | "after", showDetail = false) => {
    const onCurrent = (side === "after") === currentIsLater;
    onFocus(onCurrent ? { ...f, showDetail } : { measure: f.measure, expectedId: f.expectedId, showDetail });
  };
  const story = narrative && before && after && narrative.key === `${before.id}:${after.id}` ? narrative.value : undefined;

  return (
    <details ref={panel} className={`studio-panel compare-panel ${clip ? "clip-compare" : ""}`}>
      <summary className="compare-panel-summary">Compare takes</summary>
      {allowUpload && (
        <input ref={fileInput} type="file" accept="application/json,.json" className="sr-only"
          aria-label="Upload another analysis JSON" onChange={(e) => void importFile(e.target.files?.[0])} />
      )}

      {clip ? (
        <>
          <div className="clip-compare-head">
            <p className="studio-muted">Choose another recording of the same score.</p>
          </div>
          <div className="clip-bar">
            <div className="clip-bar-take clip-current-take">
              <span className="clip-select-label">Current take</span>
              <strong>{current.name}</strong>
            </div>
            <div className="clip-bar-take clip-bar-other">
              <label className="clip-select-label" htmlFor="clip-compare-take">Compare with</label>
              <div className="clip-bar-controls">
                <select
                  id="clip-compare-take"
                  value={other ? selectedId : ""}
                  onChange={(e) => { setOtherId(e.target.value); setError(""); setNarrative(undefined); }}
                >
                  <option value="">Choose another take</option>
                  {options.map((o) => (
                    <option key={o.id} value={o.id} disabled={!!o.problem}>
                      {o.name} · {o.date}{o.problem ? ` — ${o.problem}` : ""}
                    </option>
                  ))}
                </select>
                {allowUpload && (
                  <button type="button" className="clip-upload" onClick={() => fileInput.current?.click()}>
                    Upload analysis
                  </button>
                )}
              </div>
            </div>
          </div>
          {importError && <p className="studio-error" role="alert">{importError}</p>}
          {!!options.length && !compatible.length && !other && (
            <p className="studio-caution">Other clips are loaded, but none share this score yet. Upload an analysis that used the same reference.</p>
          )}
        </>
      ) : (
        <div className="studio-panel-heading">
          <div>
            <p className="studio-muted">Choose another recording of the same score.</p>
          </div>
          <div className="compare-heading-tools">
            {allowUpload && (
              <button type="button" className="studio-text-button" onClick={() => fileInput.current?.click()}>
                Upload analysis JSON
              </button>
            )}
            {!!options.length && (
              <label className="compare-picker">
                Compare with
                <select value={selectedId} onChange={(e) => { setOtherId(e.target.value); setError(""); setNarrative(undefined); }}>
                  {!other && <option value="">Choose a take</option>}
                  {options.map((o) => (
                    <option key={o.id} value={o.id} disabled={!!o.problem}>
                      {o.name} · {o.date}{o.problem ? ` — ${o.problem}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      )}

      {!clip && importError && <p className="studio-error" role="alert">{importError}</p>}

      {!comparison || !before || !after ? (
        !clip && (
          <div className="compare-empty">
            <p className="studio-muted">
              {options.length
                ? "No other take uses this reviewed score yet. Takes recorded from the same Practice Piece or MusicXML file can be compared."
                : "Analyze a second recording with the same reference score, or upload its analysis JSON, and Tunity will show what improved measure by measure."}
            </p>
            {allowUpload && !options.length && (
              <button type="button" className="secondary-button" onClick={() => fileInput.current?.click()}>
                Upload analysis JSON
              </button>
            )}
          </div>
        )
      ) : (
        <>
          <div className="compare-results">
            <p className="compare-verdict">{comparisonVerdict(comparison)}</p>
            <div className="compare-order" aria-label="Take order">
              <div><span>Earlier take</span><strong>{before.name}</strong></div>
              <span className="compare-order-arrow" aria-hidden="true">→</span>
              <div><span>Later take</span><strong>{after.name}</strong></div>
            </div>
            <PitchOverlay before={before} after={after} findings={comparison.added} />
            <div className="compare-stats" aria-label="Performance metrics">
              {comparison.metrics.map((metric) => {
                const delta = metricDelta(metric);
                const tone = !delta ? "same" : (delta > 0) === (metric.better === "higher") ? "better" : "worse";
                return (
                  <div className="compare-stat" key={metric.id} data-tone={tone}>
                    <span>{metric.label}</span>
                    <strong>{metric.before ?? "—"} <span aria-label="to">→</span> {metric.after ?? "—"} <small>{metric.unit}</small></strong>
                    <span className="compare-delta" title={delta === null ? "Insufficient data" : tone === "better" ? "Improved" : tone === "worse" ? "Declined" : "Unchanged"}>
                      {delta === null ? "Unavailable" : delta === 0 ? "Unchanged" : `${delta > 0 ? "▲" : "▼"} ${Math.abs(delta)}${metric.unit === "%" ? " pp" : ""}`}
                    </span>
                  </div>
                );
              })}
            </div>
            <h4 className="compare-results-title">What changed</h4>
            <div className="compare-empty-pills">
              {!comparison.resolved.length && <span>Resolved <strong>0</strong></span>}
              {!comparison.persisting.length && <span>Recurring <strong>0</strong></span>}
            </div>
            <div className="compare-lists">
              {!!comparison.added.length && <FindingList title="New findings" items={comparison.added} onPick={(f) => jump(f, "after", true)} />}
              {!!comparison.resolved.length && <FindingList title="Resolved" items={comparison.resolved} onPick={(f) => jump(f, "before", true)} />}
              {!!comparison.persisting.length && <FindingList title="Recurring" items={comparison.persisting.map((p) => p.after)} onPick={(f) => jump(f, "after", true)} />}
            </div>
            <div className="compare-categories" aria-label="Finding counts by category">
              {comparison.categories.map((category) => (
                <span key={category.id} data-tone={category.after === category.before ? "same" : category.after > category.before ? "worse" : "better"}>
                  {category.label}<strong>{category.before} → {category.after}</strong>
                </span>
              ))}
            </div>
            {comparison.measures.length > 0 && (
              <details className="compare-details" key={`${before.id}:${after.id}`}>
                <summary>Jump to a measure</summary>
                <div className="compare-measure-strip">
                  {comparison.measures.map((measure) => (
                    <button type="button" key={measure.measure} data-flagged={measure.before > 0 || measure.after > 0}
                      onClick={() => onFocus({ measure: measure.measure })}
                      aria-label={`Measure ${measure.measure}, ${measure.before} earlier and ${measure.after} later`}>
                      <strong>Measure {measure.measure} <span aria-hidden="true">↗</span></strong>
                      <span>{measure.before} earlier · {measure.after} later</span>
                    </button>
                  ))}
                </div>
              </details>
            )}
            <div className={story ? "compare-story compare-story-open" : "compare-story"} aria-busy={busy}>
              <div className="compare-story-heading">
                {story && <h4>What the comparison shows</h4>}
                <button type="button" className="secondary-button" disabled={busy} onClick={() => void explain()}>
                  {busy ? <><span className="spinner" /> Comparing…</> : story ? "Explain again" : "Explain the changes"}
                </button>
              </div>
              {error && <p className="studio-error" role="alert">{error}</p>}
              {story && (
                <div className="compare-narrative">
                  <p className="compare-story-summary">{story.headline}</p>
                  <NarrativeList title="What went well" items={story.improvements} onPick={(ref, side) => jump(ref, side, true)} />
                  <NarrativeList title="What to work on" items={story.remaining} onPick={(ref, side) => jump(ref, side, true)} />
                  {story.nextFocus && <div className="compare-next-focus"><h5>Before the next take</h5><p>{story.nextFocus}</p></div>}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </details>
  );
}

function PitchOverlay({ before, after, findings }: { before: TakeOption; after: TakeOption; findings: ComparedFinding[] }) {
  const earlier = new Map(before.result.insights?.notes.map((note) => [note.expectedId, note]));
  const pairs = (after.result.insights?.notes ?? []).flatMap((laterNote) => {
    const earlierNote = earlier.get(laterNote.expectedId);
    return earlierNote?.expectedMidi !== undefined && earlierNote.expectedMidi === laterNote.expectedMidi &&
      earlierNote.endSec > earlierNote.startSec && laterNote.endSec > laterNote.startSec &&
      earlierNote.pitchCurve?.length > 1 && laterNote.pitchCurve?.length > 1
      ? [[earlierNote, laterNote] as const] : [];
  });
  const pitchFindings = findings.filter((finding) => finding.category === "pitch");
  const pair = pairs.find(([, note]) => pitchFindings.some((f) => f.expectedId === note.expectedId && f.kind === "pitch_drift")) ??
    pairs.find(([, note]) => pitchFindings.some((f) => f.expectedId === note.expectedId)) ?? pairs[0];
  if (!pair) return <p className="compare-trace-empty">A pitch overlay needs a measured trace for the same score note in both takes.</p>;
  const [, note] = pair;
  const extent = Math.max(25, Math.ceil(Math.max(...pair.flatMap((n) => n.pitchCurve.map((p) => Math.abs(p.cents)))) / 25) * 25);
  const x = (fraction: number) => 55 + 675 * fraction;
  const y = (cents: number) => 85 - 63 * cents / extent;
  return (
    <figure className="compare-trace">
      <figcaption><strong>Pitch trace</strong><span>Measure {note.measure} · Beat {note.beat}</span></figcaption>
      <div className="compare-trace-legend"><span>{before.name}</span><span>{after.name}</span></div>
      <svg viewBox="0 0 750 180" role="img" aria-label="Pitch relative to the written note in cents, aligned by progress through the note">
        {[extent, 0, -extent].map((tick) => (
          <g key={tick}>
            <text x="48" y={y(tick) + 4} textAnchor="end">{tick > 0 ? `+${tick}` : tick}</text>
            <line x1={x(0)} x2={x(1)} y1={y(tick)} y2={y(tick)} className={tick === 0 ? "compare-trace-zero" : undefined} />
          </g>
        ))}
        {pair.map((n, index) => (
          <polyline key={index} className={index === 0 ? "earlier" : "later"} vectorEffect="non-scaling-stroke"
            points={n.pitchCurve.map((point) => `${x(Math.max(0, Math.min(1, (point.timeSec - n.startSec) / (n.endSec - n.startSec))))},${y(point.cents)}`).join(" ")} />
        ))}
        <text x={x(0)} y="172">Note start</text>
        <text x={x(1)} y="172" textAnchor="end">Note end</text>
      </svg>
      <p>Pitch in cents relative to the score. The dashed line marks the written pitch.</p>
    </figure>
  );
}

function FindingList({ title, items, onPick }: { title: string; items: ComparedFinding[]; onPick: (f: ComparedFinding) => void }) {
  return (
    <div className="compare-list">
      <h4>{title} <span>{items.length}</span></h4>
      {items.map((f) => (
        <article className="compare-finding-card" key={f.ref}>
          <header className="compare-finding-header">
            <div>
              <h5>{f.kind.replaceAll("_", " ")}</h5>
              <p>{f.measure ? `Measure ${f.measure}${f.beat === undefined ? "" : ` · Beat ${f.beat}`}` : `${f.startSec.toFixed(1)} s`} · {CATEGORY_LABELS[f.category] ?? f.category}</p>
            </div>
            <button type="button" className="compare-review-link" onClick={() => onPick(f)} title={f.message}>
              Review <span aria-hidden="true">→</span>
            </button>
          </header>
          {f.pitch && <dl className="compare-pitch-readings">
            <div><dt>Expected concert pitch</dt><dd>{f.pitch.scoreMidi === undefined ? "Unavailable" : pitchName(f.pitch.scoreMidi)}</dd></div>
            <div><dt>Earlier take</dt><dd>{pitchReading(f.pitch.earlier, f.pitch.scoreMidi, f.kind === "pitch_drift")}</dd></div>
            <div><dt>Later take</dt><dd>{pitchReading(f.pitch.later, f.pitch.scoreMidi, f.kind === "pitch_drift")}</dd></div>
          </dl>}
        </article>
      ))}
    </div>
  );
}

function pitchReading(reading: NonNullable<ComparedFinding["pitch"]>["earlier"], expected: number | undefined, drift: boolean) {
  if (!reading) return "Pitch unavailable";
  const name = pitchName(reading.midi);
  const nearest = expected !== undefined && Math.round(reading.midi) !== expected ? `Closest to ${name}` : name;
  const cents = drift ? reading.driftCents : reading.offsetCents;
  if (cents === undefined) return `${nearest} · ${drift ? "Drift unavailable" : "Offset unavailable"}`;
  const amount = Math.round(Math.abs(cents));
  if (amount === 0) return `${nearest} · ${drift ? "No measured drift" : "On pitch"}`;
  const direction = drift ? (cents > 0 ? "up" : "down") : (cents > 0 ? "sharp" : "flat");
  return `${nearest} · ${amount} ${amount === 1 ? "cent" : "cents"} ${direction}${drift ? " across the note" : ""}`;
}

function NarrativeList({ title, items, onPick }: { title: string; items: { text: string; evidence: ComparisonRef[] }[]; onPick: (f: ComparisonRef, side: "before" | "after") => void }) {
  if (!items.length) return null;
  return (
    <section className="compare-narrative-group">
      <h5>{title}</h5>
      <ul className="compare-narrative-list">
        {items.map((p, i) => (
          <li key={i}>
            <p>{p.text}</p>
            {!!p.evidence.length && <div className="compare-narrative-evidence">
              {p.evidence.map((r) => r.measure === undefined && r.startSec === undefined ? (
                <span key={r.id}>{r.label}</span>
              ) : (
                <button type="button" key={r.id} title={r.message ?? r.label} onClick={() => onPick(r, r.side)}>
                  {r.label} <span aria-hidden="true">↗</span>
                </button>
              ))}
            </div>}
          </li>
        ))}
      </ul>
    </section>
  );
}
