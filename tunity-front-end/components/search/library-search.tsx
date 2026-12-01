"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { aiPost } from "@/lib/studio/ai-client";
import { clipEvidence, DEFAULT_COLLECTION, practiceSeed, sameRange, type Clip } from "@/lib/search/clips";
import { searchLibrary, type Moment, type RecordingHit, type SearchOutcome } from "@/lib/search/engine";
import type { Category, LibraryTake } from "@/lib/search/library";
import { formatRange } from "@/lib/search/music";
import { EXAMPLES, parseSearch } from "@/lib/search/parse";
import { readQuery, refineQuery, type Passage, type SearchQuery } from "@/lib/search/query";
import "./search.css";

export type PracticeSeed = ReturnType<typeof practiceSeed>;
export type PickedMoment = { moment: Moment; hit: Pick<RecordingHit, "title" | "sample"> };
type Picked = PickedMoment;
type ClipLike = Pick<Clip, "takeId" | "takeTitle" | "startSec" | "endSec" | "measure" | "reason" | "facts">;
type CoachReply = { summary: string; patterns: { text: string; clipIds: string[] }[]; practice: string[] };

const CATEGORY_OPTIONS: [Category, string][] = [["pitch", "Pitch"], ["rhythm", "Rhythm"], ["dynamics", "Dynamics"], ["articulation", "Articulation"], ["tempo", "Tempo"]];

function Glyph({ name }: { name: "play" | "pause" | "save" | "saved" | "open" | "close" | "filter" }) {
  const d = {
    play: <path d="M8 5v14l11-7Z" fill="currentColor" stroke="none" />,
    pause: <path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none" />,
    save: <path d="M6 3h12v18l-6-4-6 4Z" />,
    saved: <path d="M6 3h12v18l-6-4-6 4Z" fill="currentColor" />,
    open: <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  }[name];
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
}

/** Plays a time range of any recording, stopping exactly at its end. */
export function useSegmentPlayer(audioFor: (takeId: string) => Promise<string | undefined>) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const source = useRef("");
  const frame = useRef(0);
  const [playing, setPlaying] = useState<string>();
  const [error, setError] = useState("");

  useEffect(() => () => { cancelAnimationFrame(frame.current); audio.current?.pause(); }, []);

  function stop() {
    cancelAnimationFrame(frame.current);
    audio.current?.pause();
    setPlaying(undefined);
  }

  async function play(key: string, takeId: string, startSec: number, endSec: number) {
    if (playing === key) { stop(); return; }
    stop();
    setError("");
    const url = await audioFor(takeId).catch(() => undefined);
    if (!url) { setError("This recording’s audio isn’t saved in this browser, so it can’t play here."); return; }
    const el = (audio.current ??= new Audio());
    if (source.current !== url) {
      source.current = url;
      el.src = url;
      await new Promise<void>((resolve, reject) => {
        el.addEventListener("loadedmetadata", () => resolve(), { once: true });
        el.addEventListener("error", () => reject(new Error("load")), { once: true });
      }).catch(() => undefined);
    }
    try {
      el.currentTime = startSec;
      await el.play();
    } catch {
      setError("The browser couldn’t play this recording.");
      return;
    }
    setPlaying(key);
    const tick = () => {
      if (el.paused || el.currentTime >= endSec) { el.pause(); setPlaying((p) => (p === key ? undefined : p)); return; }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  return { playing, play, stop, error };
}

const sentence = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Facts that add something: not the reason again, and not the time or measure already shown. */
function details(m: Pick<Moment, "reason" | "facts" | "measure">) {
  const reason = sentence(m.reason);
  return m.facts.filter((f) => !/^m\. /.test(f) && !reason.includes(sentence(f)) && !/^\d+ matches here$/.test(f)).slice(0, 2);
}

function MomentDetails({ m, title }: { m: Pick<Moment, "startSec" | "endSec" | "measure" | "reason" | "facts">; title?: string }) {
  return (
    <div className="ls-moment-text">
      <p className="ls-reason">{m.reason}</p>
      <p className="ls-moment-where">
        {title && <strong>{title} · </strong>}
        <time>{formatRange(m.startSec, m.endSec)}</time>
        {m.measure && <span>m. {m.measure}</span>}
        {details(m).map((f) => <span key={f}>{f}</span>)}
      </p>
    </div>
  );
}

function PlayButton({ playing, label, onClick }: { playing: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className={`ls-play ${playing ? "playing" : ""}`} aria-label={`${playing ? "Stop" : "Play"} ${label}`} aria-pressed={playing} onClick={onClick}>
      <Glyph name={playing ? "pause" : "play"} />
    </button>
  );
}

/** What the coach says about a set of clips, with each pattern linked to the clips behind it. */
function CoachCard({ state, clips, onPlay, onClose }: {
  state: { loading: boolean; error?: string; reply?: CoachReply };
  clips: ClipLike[];
  onPlay: (index: number) => void;
  onClose: () => void;
}) {
  return (
    <section className="studio-panel ls-coach" aria-live="polite" aria-label="Coach on selected clips">
      <div className="studio-panel-heading">
        <h3>Coach on {clips.length} {clips.length === 1 ? "clip" : "clips"}</h3>
        <button type="button" className="studio-text-button" onClick={onClose}>Close</button>
      </div>
      {state.loading && <p className="studio-muted"><span className="spinner" /> Looking across your clips…</p>}
      {state.error && <p className="error-message" role="alert">{state.error}</p>}
      {state.reply && <>
        <p>{state.reply.summary}</p>
        {state.reply.patterns.length > 0 && <ul className="ls-patterns">
          {state.reply.patterns.map((p) => (
            <li key={p.text}>{p.text}
              <span className="studio-evidence inline">
                {p.clipIds.map((id) => {
                  const i = Number(id.slice(1)) - 1;
                  const c = clips[i];
                  return c && <button type="button" key={id} onClick={() => onPlay(i)}><span aria-hidden="true">▶</span> {c.takeTitle} <small>{formatRange(c.startSec, c.endSec)}</small></button>;
                })}
              </span>
            </li>
          ))}
        </ul>}
        {state.reply.practice.length > 0 && <><h4>Try this</h4><ol className="ls-practice">{state.reply.practice.map((p) => <li key={p}>{p}</li>)}</ol></>}
        <p className="studio-muted">Based only on the measured details of these clips.</p>
      </>}
    </section>
  );
}

function useCoach() {
  const [coach, setCoach] = useState<{ loading: boolean; error?: string; reply?: CoachReply; clips: ClipLike[] }>();
  async function ask(clips: ClipLike[]) {
    setCoach({ loading: true, clips });
    try {
      const reply = await aiPost<CoachReply>("/api/ai/clips", { clips: clipEvidence(clips.map((c, i) => ({ ...c, id: String(i) }))) });
      setCoach({ loading: false, reply, clips });
    } catch (e) {
      setCoach({ loading: false, error: e instanceof Error ? e.message : "The coach is unavailable right now.", clips });
    }
  }
  return { coach, ask, close: () => setCoach(undefined) };
}

type Turn = { id: number; question: string; outcome?: SearchOutcome; unsupported?: boolean; error?: string; viaAi?: boolean };

/**
 * Natural-language search across every analyzed recording. Questions come from the hero search
 * bar; follow-ups refine the last search. Results play in place and can be saved as clips.
 */
export function LibrarySearch({ request, takes, ready, semesters, signedIn, clips, audioFor, onSaveClips, onOpenTake, onPractice, onShowClips }: {
  request?: { text: string; nonce: number };
  takes: LibraryTake[];
  ready: boolean;
  semesters: string[];
  signedIn: boolean;
  clips: Clip[];
  audioFor: (takeId: string) => Promise<string | undefined>;
  onSaveClips: (moments: Picked[], collection: string, search: string) => Promise<number>;
  onOpenTake: (takeId: string, range?: { startSec: number; endSec: number }) => void;
  onPractice: (seed: PracticeSeed) => void;
  onShowClips: () => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Map<string, Picked>>(new Map());
  const [sort, setSort] = useState<"relevance" | "newest" | "oldest">("relevance");
  const [recording, setRecording] = useState("");
  const [characteristic, setCharacteristic] = useState<Category | "">("");
  const [maxAccuracy, setMaxAccuracy] = useState(0);
  const [since, setSince] = useState("");
  const [instrument, setInstrument] = useState("");
  const [collection, setCollection] = useState(DEFAULT_COLLECTION);
  const [status, setStatus] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const asked = useRef<number | undefined>(undefined);
  const nextId = useRef(1);
  const player = useSegmentPlayer(audioFor);
  const coach = useCoach();

  const last = [...turns].reverse().find((t) => t.outcome)?.outcome;
  const ctx = { takeIds: takes.map((t) => t.id), semesters };

  async function ask(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const first = [...selected.values()][0]?.moment;
    const passage: Passage | undefined = first && { takeId: first.takeId, startSec: first.startSec, endSec: first.endSec };
    setBusy(true);
    setStatus("");
    const id = nextId.current++;
    let parsed: { query: SearchQuery; refine: boolean; narrowToPrevious: boolean } | undefined;
    let viaAi = false;
    try {
      const rules = parseSearch(question, { previous: last?.query, takes, semesters, passage });
      if (rules.recognized) parsed = rules;
      else if (signedIn) {
        const ai = await aiPost<{ supported: boolean; query?: SearchQuery; refine?: boolean; narrowToPrevious?: boolean; bestUsesSelection?: boolean }>("/api/ai/search", {
          question, previous: last?.query, semesters, today: new Date().toISOString().slice(0, 10),
          takes: takes.map((t) => ({ id: t.id, title: t.title, date: t.createdAt?.slice(0, 10) })),
        });
        if (ai.supported && ai.query) {
          viaAi = true;
          const query = ai.query.best && ai.bestUsesSelection && passage ? { ...ai.query, best: { passage } } : ai.query;
          parsed = { query, refine: !!ai.refine, narrowToPrevious: !!ai.narrowToPrevious };
        }
      }
      if (!parsed) { setTurns((t) => [...t, { id, question, unsupported: true }]); return; }
      let query = readQuery(parsed.query, ctx);
      if (parsed.refine && last) query = refineQuery(last.query, query, parsed.narrowToPrevious ? last.results.map((r) => r.takeId) : undefined);
      const outcome = searchLibrary(query, takes);
      setTurns((t) => [...t, { id, question, outcome, viaAi }]);
      setSelected(new Map());
      setRecording("");
    } catch (e) {
      setTurns((t) => [...t, { id, question, error: e instanceof Error ? e.message : "Search couldn’t finish. Try again." }]);
    } finally {
      setBusy(false);
    }
  }

  // A question typed in the search bar arrives here once, after the library has loaded.
  useEffect(() => {
    if (!request || !ready || asked.current === request.nonce) return;
    asked.current = request.nonce;
    void ask(request.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce, ready]);

  const shown = useMemo(() => {
    if (!last) return [];
    const order = { relevance: (a: RecordingHit, b: RecordingHit) => b.score - a.score, newest: (a: RecordingHit, b: RecordingHit) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""), oldest: (a: RecordingHit, b: RecordingHit) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") }[sort];
    return last.results
      .filter((r) => (!recording || r.takeId === recording)
        && (!maxAccuracy || (r.accuracy !== undefined && r.accuracy < maxAccuracy))
        && (!since || (r.createdAt ?? "").slice(0, 10) >= since)
        && (!instrument || r.instrument === instrument))
      .map((r) => ({ ...r, moments: characteristic ? r.moments.filter((m) => m.categories.includes(characteristic)) : r.moments }))
      .filter((r) => !characteristic || r.moments.length)
      .sort(sort === "relevance" && last.query.best ? () => 0 : order);
  }, [last, sort, recording, maxAccuracy, since, instrument, characteristic]);

  const instruments = [...new Set(last?.results.map((r) => r.instrument) ?? [])];
  const filterCount = [recording, characteristic, maxAccuracy, since, instrument].filter(Boolean).length + (sort !== "relevance" ? 1 : 0);
  const momentCount = shown.reduce((s, r) => s + r.moments.length, 0);
  const picked = [...selected.values()];
  const savedAlready = (m: Moment) => clips.some((c) => sameRange(c, m));
  const toggle = (m: Moment, hit: RecordingHit) => setSelected((s) => {
    const next = new Map(s);
    if (next.has(m.key)) next.delete(m.key); else next.set(m.key, { moment: m, hit });
    return next;
  });
  const asClip = (p: Picked): ClipLike => ({ takeId: p.moment.takeId, takeTitle: p.hit.title, startSec: p.moment.startSec, endSec: p.moment.endSec, measure: p.moment.measure, reason: p.moment.reason, facts: p.moment.facts });
  const lastQuestion = [...turns].reverse().find((t) => t.outcome)?.question ?? "";

  async function save(items: Picked[]) {
    try {
      const n = await onSaveClips(items, collection, lastQuestion);
      setStatus(n ? `Saved ${n} ${n === 1 ? "clip" : "clips"} to “${collection.trim() || DEFAULT_COLLECTION}”.` : "Those clips are already saved.");
      setSelected(new Map());
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Clips couldn’t be saved in this browser.");
    }
  }

  const followUps = last && !last.query.best ? [
    ...(last.query.notes || last.query.sequence ? ["Only where I played it sharp", "Only where I was late"] : []),
    ...(!last.query.consistent && (last.query.pitch || last.query.timing) ? ["Only where it keeps happening"] : []),
    ...(!last.query.categories ? ["Only rhythm problems"] : []),
    "Only from the last week",
  ].slice(0, 3) : [];

  return (
    <section className="library-search" aria-label="Search your recordings">
      <div className="section-title">
        <h2>Results <span>{String(momentCount).padStart(2, "0")}</span></h2>
        <div className="ls-head-actions">
          {last && last.results.length > 0 && (
            <button type="button" className="secondary-button" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
              <Glyph name="filter" /> Filters{filterCount > 0 && ` · ${filterCount}`}
            </button>
          )}
          {turns.length > 0 && <button type="button" className="secondary-button" onClick={() => { setTurns([]); setSelected(new Map()); coach.close(); setStatus(""); }}>New search</button>}
        </div>
      </div>

      {!turns.length && !busy && (
        <div className="ls-intro">
          <p>Search every recording for a note, a mistake or a tempo.</p>
          <div className="ls-chips">{EXAMPLES.map((e) => <button type="button" key={e} disabled={!ready} onClick={() => void ask(e)}>{e}</button>)}</div>
        </div>
      )}
      {!ready && <p className="studio-muted" role="status"><span className="spinner" /> Loading your recordings…</p>}

      {turns.length > 1 && (
        <ol className="ls-trail" aria-label="Earlier searches">
          {turns.slice(0, -1).map((t) => <li key={t.id}><span>{t.question}</span></li>)}
        </ol>
      )}

      {turns.slice(-1).map((t) => (
        <div key={t.id} className="ls-turn" aria-live="polite">
          <p className="ls-question">{t.question}</p>
          {t.unsupported && (
            <div className="ls-answer">
              <p>I can’t search for that yet. Try one of these:</p>
              <div className="ls-chips">{EXAMPLES.map((e) => <button type="button" key={e} onClick={() => void ask(e)}>{e}</button>)}</div>
            </div>
          )}
          {t.error && <p className="error-message" role="alert">{t.error}</p>}
          {t.outcome && (
            <div className="ls-answer">
              <p className="ls-description">
                <strong>{t.outcome.description}</strong>
                <span> · {shown.length} {shown.length === 1 ? "recording" : "recordings"}</span>
              </p>
              {!t.outcome.results.length && t.outcome.caveats.map((c) => <p key={c} className="ls-caveat">{c}</p>)}
            </div>
          )}
        </div>
      ))}

      {last && last.results.length > 0 && showFilters && (
        <div className="ls-filters" role="group" aria-label="Filter and sort results">
          <label>Sort<select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="relevance">{last.query.best ? "Best first" : "Most relevant"}</option><option value="newest">Newest</option><option value="oldest">Oldest</option>
          </select></label>
          <label>Recording<select value={recording} onChange={(e) => setRecording(e.target.value)}>
            <option value="">All</option>{last.results.map((r) => <option key={r.takeId} value={r.takeId}>{r.title}</option>)}
          </select></label>
          <label>Characteristic<select value={characteristic} onChange={(e) => setCharacteristic(e.target.value as Category | "")}>
            <option value="">Any</option>{CATEGORY_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l} problems</option>)}
          </select></label>
          <label>Accuracy<select value={maxAccuracy} onChange={(e) => setMaxAccuracy(Number(e.target.value))}>
            <option value={0}>Any</option><option value={90}>Under 90% in tune</option><option value={75}>Under 75%</option><option value={50}>Under 50%</option>
          </select></label>
          <label>Since<input type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
          {instruments.length > 1 && <label>Instrument<select value={instrument} onChange={(e) => setInstrument(e.target.value)}>
            <option value="">All</option>{instruments.map((i) => <option key={i}>{i}</option>)}
          </select></label>}
        </div>
      )}

      {busy && <p className="studio-muted" role="status"><span className="spinner" /> Searching your recordings…</p>}
      {player.error && <p className="error-message" role="alert">{player.error}</p>}
      {status && <p className="audio-library-status" role="status">{status} {status.startsWith("Saved") && <button type="button" className="studio-text-button" onClick={onShowClips}>View clips</button>}</p>}

      {coach.coach && <CoachCard state={coach.coach} clips={coach.coach.clips} onClose={coach.close}
        onPlay={(i) => { const c = coach.coach!.clips[i]; void player.play(`coach-${i}`, c.takeId, c.startSec, c.endSec); }} />}

      <ul className="ls-results">
        {shown.map((r) => (
          <li key={r.takeId} className="ls-recording">
            <header>
              <div>
                <h3>{r.rank ? <span className="ls-rank">{r.rank === 1 ? "Best" : `#${r.rank}`}</span> : null}{r.title}</h3>
                <p className="ls-meta">
                  {[r.sample ? "" : r.dateLabel, r.accuracy !== undefined ? `${r.accuracy}% in tune` : ""].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button type="button" className="ls-open" onClick={() => onOpenTake(r.takeId, r.moments[0])}>Open <Glyph name="open" /></button>
            </header>
            {r.moments.length !== 1 && r.summary && <p className="ls-summary">{r.summary}</p>}
            {r.moments.length > 0 && (
              <ul className="ls-moments">
                {r.moments.map((m) => {
                  const saved = savedAlready(m);
                  return (
                    <li key={m.key} className={selected.has(m.key) ? "selected" : ""}>
                      <input type="checkbox" aria-label={`Select ${formatRange(m.startSec, m.endSec)} in ${r.title}`} checked={selected.has(m.key)} onChange={() => toggle(m, r)} />
                      <PlayButton playing={player.playing === m.key} label={`${r.title} ${formatRange(m.startSec, m.endSec)}`} onClick={() => void player.play(m.key, m.takeId, m.startSec, m.endSec)} />
                      <MomentDetails m={m} />
                      <div className="ls-moment-actions">
                        <button type="button" className="ls-icon" disabled={!signedIn || saved} onClick={() => void save([{ moment: m, hit: r }])}
                          aria-label={saved ? "Clip saved" : "Save clip"} title={!signedIn ? "Sign in to save clips" : saved ? "Saved" : "Save clip"}>
                          <Glyph name={saved ? "saved" : "save"} />
                        </button>
                        <button type="button" className="ls-icon" aria-label="Open this moment in the take" title="Open in take" onClick={() => onOpenTake(m.takeId, m)}><Glyph name="open" /></button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>

      {followUps.length > 0 && !picked.length && (
        <div className="ls-followups"><div className="ls-chips">{followUps.map((f) => <button type="button" key={f} disabled={busy} onClick={() => void ask(f)}>{f}</button>)}</div></div>
      )}

      {picked.length > 0 && (
        <div className="ls-selection" role="region" aria-label="Selected moments">
          <strong>{picked.length} selected</strong>
          <label className="ls-collection">Collection
            <input list="ls-collections" value={collection} maxLength={60} onChange={(e) => setCollection(e.target.value)} />
            <datalist id="ls-collections">{[...new Set([DEFAULT_COLLECTION, ...clips.map((c) => c.collection)])].map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <button type="button" className="primary-button" disabled={!signedIn} onClick={() => void save(picked)}>Save as clips</button>
          <button type="button" className="secondary-button" disabled={!signedIn} onClick={() => void coach.ask(picked.map(asClip))}>Ask the coach</button>
          <button type="button" className="secondary-button" onClick={() => onPractice(practiceSeed(picked.map(asClip)))}>Generate practice</button>
          {picked.length === 1 && <>
            <button type="button" className="studio-text-button" disabled={busy} onClick={() => void ask("Find my best performance of this passage")}>Best take of this passage</button>
            <button type="button" className="studio-text-button" disabled={busy} onClick={() => void ask("Find recordings with similar mistakes to this take")}>Similar mistakes</button>
          </>}
          <button type="button" className="studio-text-button" onClick={() => setSelected(new Map())} aria-label="Clear selection"><Glyph name="close" /></button>
        </div>
      )}
    </section>
  );
}

/** Saved clips, grouped into collections, ready to replay or turn into practice. */
export function ClipLibrary({ clips, signedIn, audioFor, onUpdate, onDelete, onOpenTake, onPractice }: {
  clips: Clip[];
  signedIn: boolean;
  audioFor: (takeId: string) => Promise<string | undefined>;
  onUpdate: (clip: Clip) => Promise<void>;
  onDelete: (clip: Clip) => Promise<void>;
  onOpenTake: (takeId: string, range?: { startSec: number; endSec: number }) => void;
  onPractice: (seed: PracticeSeed) => void;
}) {
  const [collection, setCollection] = useState("All");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const player = useSegmentPlayer(audioFor);
  const coach = useCoach();
  const names = [...new Set(clips.map((c) => c.collection))].sort();
  const shown = clips.filter((c) => collection === "All" || c.collection === collection).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const picked = clips.filter((c) => selected.has(c.id));
  const target = picked.length ? picked : shown;
  const run = (fn: () => Promise<void>) => { setError(""); fn().catch(() => setError("That change couldn’t be saved in this browser.")); };

  return (
    <section className="library-search clip-library" aria-label="Saved clips">
      <div className="section-title">
        <h2>Clips <span>{String(clips.length).padStart(2, "0")}</span></h2>
      </div>
      {names.length > 0 && (
        <div className="toolbar">
          <div className="semester-tabs" role="group" aria-label="Collections">
            {["All", ...names].map((n) => <button key={n} className={collection === n ? "selected" : ""} aria-pressed={collection === n} onClick={() => { setCollection(n); setSelected(new Set()); }}>{n}</button>)}
          </div>
        </div>
      )}
      {error && <p className="error-message" role="alert">{error}</p>}
      {player.error && <p className="error-message" role="alert">{player.error}</p>}
      {!clips.length ? (
        <div className="empty-state">
          <h3>No clips yet</h3>
          <p>Search your recordings from the bar above, then save the moments you want to practice.</p>
        </div>
      ) : (<>
        <div className="ls-selection static">
          <strong>{picked.length ? `${picked.length} selected` : `${shown.length} in ${collection === "All" ? "all collections" : collection}`}</strong>
          <button type="button" className="secondary-button" disabled={!signedIn || !target.length} onClick={() => void coach.ask(target)}>Ask the coach</button>
          <button type="button" className="secondary-button" disabled={!target.length} onClick={() => onPractice(practiceSeed(target))}>Generate practice</button>
          {picked.length > 0 && <label className="ls-collection">Move to
            <select value="" onChange={(e) => { const to = e.target.value === "__new" ? window.prompt("New collection name")?.trim() : e.target.value; if (to) run(async () => { await Promise.all(picked.map((c) => onUpdate({ ...c, collection: to.slice(0, 60) }))); setSelected(new Set()); }); }}>
              <option value="" disabled>Choose…</option>{names.map((n) => <option key={n}>{n}</option>)}<option value="__new">New collection…</option>
            </select>
          </label>}
          {picked.length > 0 && <button type="button" className="studio-text-button" onClick={() => run(async () => { await Promise.all(picked.map(onDelete)); setSelected(new Set()); })}>Delete</button>}
        </div>
        {coach.coach && <CoachCard state={coach.coach} clips={coach.coach.clips} onClose={coach.close}
          onPlay={(i) => { const c = coach.coach!.clips[i]; void player.play(`coach-${i}`, c.takeId, c.startSec, c.endSec); }} />}
        <ul className="ls-moments ls-clips">
          {shown.map((c) => (
            <li key={c.id} className={selected.has(c.id) ? "selected" : ""}>
              <input type="checkbox" aria-label={`Select clip from ${c.takeTitle}`} checked={selected.has(c.id)}
                onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
              <PlayButton playing={player.playing === c.id} label={`${c.takeTitle} ${formatRange(c.startSec, c.endSec)}`} onClick={() => void player.play(c.id, c.takeId, c.startSec, c.endSec)} />
              <MomentDetails m={c} title={c.takeTitle} />
              <div className="ls-moment-actions">
                <span className="ls-tag">{c.collection}</span>
                <button type="button" className="ls-icon" aria-label="Open this clip in the take" title="Open in take" onClick={() => onOpenTake(c.takeId, c)}><Glyph name="open" /></button>
              </div>
            </li>
          ))}
        </ul>
      </>)}
    </section>
  );
}
