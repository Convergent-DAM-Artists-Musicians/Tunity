"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HeroStaff, Logo } from "@/components/brand";
import { getFirebaseAuth } from "@/lib/firebase";
import { PerformanceReview } from "@/components/rhythm/rhythm-review";
import { useAuth } from "@/components/auth-provider";
import { useBandAccount } from "@/components/accounts/account-provider";
import { useAudio } from "@/components/audio/audio-provider";
import { SheetPicker } from "@/components/audio/sheet-music";
import { PdfScoreReview, type PdfSource } from "@/components/audio/pdf-score-review";
import { AUDIO_ACCEPT, AUDIO_LIMIT_LABEL, validateAudioInfo } from "@/lib/audio-model";
import { type SheetChoice } from "@/lib/sheet-model";
import { loadProfile } from "@/lib/profile";
import { type AnalysisResult, type ReviewFocus } from "@/lib/studio/analysis";
import { cleanNotes } from "@/lib/studio/compare";
import { INSTRUMENTS, instrumentForProfile } from "@/lib/studio/etude";
import { deleteStudio, listStudio, putStudio } from "@/lib/studio/studio-db";
import type { CoachResult, EtudeResult, PracticePiece, StudyGuide as Guide, StudySource, TakeMessage } from "@/lib/studio/types";
import { CoachPanel } from "@/components/studio/coach-panel";
import { TakeComparison, type TakeOption } from "@/components/studio/take-comparison";
import { TakeNavigation, type TakeView } from "@/components/studio/take-navigation";
import { EtudeWriter, type EtudeSeed } from "@/components/studio/etude-writer";
import { ClipLibrary, LibrarySearch, type PickedMoment, type PracticeSeed } from "@/components/search/library-search";
import { clipFromMoment, sameRange, type Clip } from "@/lib/search/clips";
import { EXAMPLES as SEARCH_EXAMPLES } from "@/lib/search/parse";
import type { LibraryTake } from "@/lib/search/library";
import type { AnalysisResult as SampleResult } from "@/lib/studio/analysis";
import { etudePiece } from "@/components/studio/session-practice";
import { StudyGuide } from "@/components/studio/study-guide";
import { PieceDetail, PracticePieces } from "@/components/studio/practice-pieces";
import type { FocusRequest } from "@/components/studio/evidence";

type Result = AnalysisResult;

type Project = {
  id: string;
  name: string;
  semester: string;
  date: string;
  file: string;
  sample?: boolean;
  trashed?: boolean;
  result?: Result;
  audioFile?: File;
  createdAt?: string;
  pieceId?: string;
  coach?: CoachResult;
  chat?: TakeMessage[];
};

/** A score preloaded into the upload dialog, e.g. from a practice piece. */
type ReferencePreset = { file: File; title: string; pieceId?: string };

const today = () => new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
const studyKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;
const isScoreFile = (file?: File | null) => !!file && /\.(xml|musicxml|mxl)$/i.test(file.name);

type IconName =
  | "home" | "folder" | "trash" | "search" | "plus" | "sliders"
  | "user" | "music" | "arrow" | "close" | "upload" | "check" | "spark";

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    home: <><path d="m3 10 9-7 9 7v10H3Z" /><path d="M9 20v-7h6v7" /></>,
    folder: <path d="M3 6h6l2 3h10v11H3ZM3 6V4h7l2 2h8v3" />,
    trash: <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    plus: <path d="M12 4v16M4 12h16" />,
    sliders: <><path d="M3 6h18M3 12h18M3 18h18" /><circle cx="9" cy="6" r="2" /><circle cx="16" cy="12" r="2" /><circle cx="7" cy="18" r="2" /></>,
    user: <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
    music: <><path d="M9 18V5l11-2v13M9 9l11-2" /><ellipse cx="6" cy="18" rx="3" ry="2.5" /><ellipse cx="17" cy="16" rx="3" ry="2.5" /></>,
    arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    upload: <path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6" />,
    check: <path d="m5 12 4 4L19 6" />,
    spark: <path d="M12 2c.7 5.8 4.2 9.3 10 10-5.8.7-9.3 4.2-10 10-.7-5.8-4.2-9.3-10-10 5.8-.7 9.3-4.2 10-10Z" fill="currentColor" stroke="none" />,
  };

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.65" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

const semesters = ["All", "Fall ’26", "Spring ’25"];

const seeds: Project[] = [
  ["Autumn recital", "Fall ’26", "Oct 26", "recital-take-03.wav"],
  ["Long tones & warm-ups", "Fall ’26", "Oct 24", "long-tones.wav"],
  ["Arban · Study No. 1", "Fall ’26", "Oct 22", "arban-study.wav"],
  ["A little jazz", "Spring ’25", "May 12", "jazz-session.mp3"],
  ["B♭ major scale", "Fall ’26", "Oct 20", "bb-major.wav"],
  ["First chair audition", "Spring ’25", "Apr 28", "audition.wav"],
  ["Sunday practice", "Fall ’26", "Oct 18", "sunday.wav"],
  ["Clarke · Technical studies", "Fall ’26", "Oct 16", "clarke-02.wav"],
  ["Spring concert", "Spring ’25", "Apr 18", "spring-concert.wav"],
  ["Finding my sound", "Spring ’25", "Apr 14", "tone-study.wav"],
  ["Articulation exercises", "Fall ’26", "Oct 12", "articulation.wav"],
  ["One more take", "Spring ’25", "Apr 08", "final-take.wav"],
].map(([name, semester, date, file], i) => ({
  id: `sample-${i}`, name, semester, date, file, sample: true,
}));



export default function Home() {
  const [projects, setProjects] = useState<Project[]>(seeds);
  const [view, setView] = useState("Home");
  const [semester, setSemester] = useState("All");
  const [search, setSearch] = useState("");
  const [prompt, setPrompt] = useState("");
  const [modal, setModal] = useState<"upload" | "project" | "account" | "etude" | "piece" | "study" | null>(null);
  const [selected, setSelected] = useState<Project | null>(null);
  const [sheet, setSheet] = useState<SheetChoice>({ kind: "none" });
  const { upload: uploadAudio, loading: libraryLoading, error: libraryError, sheets } = useAudio();
  const [audio, setAudio] = useState<File | null>(null);
  const [reference, setReference] = useState<File | null>(null);
  const [pdfReference, setPdfReference] = useState<File | null>(null);
  const [pdfProcessing, setPdfProcessing] = useState(false);
  const [uploadSemester, setUploadSemester] = useState("Fall ’26");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { user, loading: authLoading, authError, authBusy, logOut, setAuthError } = useAuth();
  const { status, showUpgrade } = useBandAccount();
  const dialog = useRef<HTMLDialogElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const [pieces, setPieces] = useState<PracticePiece[]>([]);
  const [selectedPiece, setSelectedPiece] = useState<PracticePiece | null>(null);
  const [preset, setPreset] = useState<ReferencePreset | null>(null);
  const [focus, setFocus] = useState<ReviewFocus>();
  const [takeView, setTakeView] = useState<TakeView>("chat");
  const [comparisonVersion, setComparisonVersion] = useState(0);
  const [studySource, setStudySource] = useState<StudySource | null>(null);
  const [studyFromUpload, setStudyFromUpload] = useState(false);
  const [studyCache, setStudyCache] = useState<Record<string, Guide>>({});
  const [instrument, setInstrument] = useState(instrumentForProfile());
  const [clips, setClips] = useState<Clip[]>([]);
  const [searchRequest, setSearchRequest] = useState<{ text: string; nonce: number }>();
  const [etudeSeed, setEtudeSeed] = useState<EtudeSeed>();
  const [etudeKey, setEtudeKey] = useState(0);
  const [samples, setSamples] = useState<{ id: string; title: string; result: SampleResult }[]>();
  const audioUrls = useRef(new Map<string, string>());
  const router = useRouter();
  const savedPdf = sheet.kind === "existing" ? sheets.find(s => s.key === sheet.key) : undefined;
  const pdfSource: PdfSource | null = sheet.kind === "new" && sheet.file
    ? { key: `new:${studyKey(sheet.file)}`, name: sheet.file.name, file: sheet.file }
    : savedPdf ? { key: `saved:${savedPdf.key}`, name: savedPdf.name, url: savedPdf.url } : null;

  useEffect(() => {
    if (modal && !dialog.current?.open) dialog.current?.showModal();
    if (!modal && dialog.current?.open) dialog.current.close();
  }, [modal]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    listStudio<Clip>("clips", user.uid).then((saved) => { if (active) setClips(saved); }).catch(() => {});
    Promise.all([listStudio<Project>("projects", user.uid), listStudio<PracticePiece>("pieces", user.uid)])
      .then(([savedProjects, savedPieces]) => {
        if (!active) return;
        savedProjects.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
        setProjects((items) => [...savedProjects.filter((s) => !items.some((i) => i.id === s.id)), ...items]);
        setPieces(savedPieces);
      })
      .catch(() => { if (active) setNotice("Saved analyses and practice pieces could not be loaded in this browser."); });
    loadProfile(user.uid).then((p) => { if (active && p) setInstrument(instrumentForProfile(p.instrument)); }).catch(() => {});
    return () => { active = false; };
  }, [user]);

  function saveProject(project: Project) {
    if (!user || project.sample) return;
    putStudio("projects", { ...project, uid: user.uid })
      .catch(() => setNotice("This browser could not save the analysis. Download the JSON to keep it."));
  }

  function updateProject(id: string, patch: Partial<Project>) {
    setProjects((items) => items.map((p) => {
      if (p.id !== id) return p;
      const next = { ...p, ...patch };
      saveProject(next);
      return next;
    }));
    setSelected((s) => (s?.id === id ? { ...s, ...patch } : s));
  }

  async function savePiece(piece: PracticePiece) {
    await putStudio("pieces", piece);
    setPieces((items) => [piece, ...items.filter((p) => p.id !== piece.id)]);
    setSelectedPiece((s) => (s?.id === piece.id ? piece : s));
  }

  function openProject(project: Project) {
    setSelected(project);
    setTakeView("chat");
    setFocus(undefined);
    setModal("project");
  }

  function openUpload(withReference?: ReferencePreset) {
    if (!status.canUpload) { showUpgrade(); return; }
    setSheet({ kind: "none" });
    setAudio(null);
    setReference(withReference?.file ?? null);
    setPdfReference(null);
    setPreset(withReference ?? null);
    if (withReference) setPrompt(`${withReference.title} · Take ${projects.filter((p) => p.pieceId && p.pieceId === withReference.pieceId).length + 1}`);
    setError("");
    setModal("upload");
  }

  function generatePractice() {
    setEtudeSeed(undefined);
    setEtudeKey((k) => k + 1);
    setModal("etude");
  }

  function openStudy(source: StudySource, fromUpload: boolean) {
    setStudySource(source);
    setStudyFromUpload(fromUpload);
    setModal("study");
  }

  async function saveEtude(etude: EtudeResult, collection: string, request: string) {
    if (!user) throw new Error("Sign in to save practice pieces.");
    const piece = etudePiece(etude, collection, request, user.uid);
    await savePiece(piece);
    setView("Pieces");
    setSelectedPiece(piece);
    setModal("piece");
    setNotice(`“${piece.title}” saved to Practice pieces.`);
  }

  async function saveStudiedScore(source: StudySource, guide: Guide) {
    if (!user) throw new Error("Sign in to save practice pieces.");
    const piece: PracticePiece = {
      id: crypto.randomUUID(), uid: user.uid, title: guide.facts.title !== "Untitled score" ? guide.facts.title : source.title,
      createdAt: new Date().toISOString(), source: "score", collection: "Scores", fileName: source.file.name,
      file: source.file, xml: /\.(xml|musicxml)$/i.test(source.file.name) ? await source.file.text() : undefined,
      reference: guide.reference, instrument: guide.facts.partName, tempoBpm: guide.facts.tempoBpm, meter: guide.facts.meter, study: guide,
    };
    await savePiece(piece);
    setStudySource({ ...source, pieceId: piece.id });
    if (studyFromUpload && reference === source.file) setPreset({ file: source.file, title: piece.title, pieceId: piece.id });
  }

  const requestFocus = (f: FocusRequest) => {
    setTakeView("analysis");
    setFocus({ ...f, nonce: Date.now() });
  };
  // Library search: every analyzed recording in this browser, plus bundled samples in development.
  const searchable = view === "Search" || view === "Clips";
  useEffect(() => {
    if (!searchable || samples || process.env.NODE_ENV !== "development") return;
    let active = true;
    fetch("/api/dev-library").then((r) => (r.ok ? r.json() : [])).then((list) => { if (active) setSamples(list); }, () => { if (active) setSamples([]); });
    return () => { active = false; };
  }, [searchable, samples]);
  useEffect(() => () => { for (const url of audioUrls.current.values()) URL.revokeObjectURL(url); }, []);

  const chromatic = INSTRUMENTS.find((i) => i.name === instrument)?.chromatic ?? 0;
  const libraryTakes: LibraryTake[] = [
    ...projects.filter((p) => !p.sample && !p.trashed && p.result).map((p) => ({
      id: p.id, title: p.name, createdAt: p.createdAt, dateLabel: p.date, semester: p.semester, pieceId: p.pieceId,
      instrument, chromatic, result: p.result!,
    })),
    ...(samples ?? []).map((s) => ({ id: s.id, title: s.title, instrument, chromatic, result: s.result, sample: true })),
  ];
  const libraryReady = process.env.NODE_ENV !== "development" || samples !== undefined;

  async function audioFor(takeId: string) {
    if (/^(practice|eval):/.test(takeId)) return `/api/dev-library?audio=${encodeURIComponent(takeId)}`;
    const cached = audioUrls.current.get(takeId);
    if (cached) return cached;
    const file = projects.find((p) => p.id === takeId)?.audioFile;
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    audioUrls.current.set(takeId, url);
    return url;
  }

  /** Searches inside every analyzed recording; the Home bar also filters project names while typing. */
  function runSearch(raw: string) {
    const text = raw.trim();
    if (!text) return;
    setSearchRequest({ text, nonce: Date.now() });
    setSearch("");
    setNotice("");
    setView("Search");
  }

  function openTake(takeId: string, range?: { startSec: number; endSec: number }) {
    if (takeId.startsWith("practice:")) { router.push(`/dev/performance?sample=${encodeURIComponent(takeId.slice(9))}`); return; }
    const project = projects.find((p) => p.id === takeId);
    if (!project) { setNotice("This sample has no take page. Play its moments from the results."); return; }
    openProject(project);
    if (range) requestFocus({ startSec: range.startSec, endSec: range.endSec });
  }

  async function saveClips(items: PickedMoment[], collection: string, search: string) {
    if (!user) throw new Error("Sign in to save clips.");
    const fresh = items.filter((i) => !clips.some((c) => sameRange(c, i.moment)))
      .map((i) => clipFromMoment(i.moment, i.hit, search, collection, user.uid));
    await Promise.all(fresh.map((c) => putStudio("clips", c)));
    setClips((all) => [...fresh, ...all]);
    return fresh.length;
  }

  async function updateClip(clip: Clip) {
    await putStudio("clips", clip);
    setClips((all) => all.map((c) => (c.id === clip.id ? clip : c)));
  }

  async function deleteClip(clip: Clip) {
    await deleteStudio("clips", clip.id);
    setClips((all) => all.filter((c) => c.id !== clip.id));
  }

  function practiceFrom(seed: PracticeSeed) {
    setEtudeSeed({ ...seed, instrument });
    setEtudeKey((k) => k + 1);
    setModal("etude");
  }

  const pieceFile = (piece: PracticePiece) => new File([piece.file], piece.fileName, { type: piece.file.type || "application/xml" });

  function chooseAudio(file?: File) {
    if (!file) return;
    try {
      validateAudioInfo(file, prompt);
    } catch (err) {
      setAudio(null);
      setError(
        err instanceof Error ? err.message : "Choose a valid audio file.",
      );
      return;
    }
    setAudio(file);
    setError("");
  }

  async function analyze(event: React.FormEvent) {
    event.preventDefault();
    if (!audio || busy || authLoading || pdfProcessing) return;
    if (analyzeAudio && sheet.kind !== "none" && !pdfReference && !reference) {
      setError("Recognize and review your PDF first, or choose a reviewed MusicXML/MXL/JSON comparison score."); return;
    }
    setBusy(true);
    setError("");
    let uploaded = false;
    try {
      await uploadAudio(audio, prompt, sheet);
      uploaded = true;
      let data: Result | undefined;
      if (analyzeAudio) {
        try {
          const form = new FormData();
          form.append("audio", audio);
          const comparisonScore = pdfReference ?? reference;
          if (comparisonScore) form.append("reference", comparisonScore);
          const response = await fetch("/api/analyze", {
            method: "POST",
            headers: { authorization: `Bearer ${await getFirebaseAuth().currentUser!.getIdToken()}` },
            body: form,
            signal: AbortSignal.timeout(240_000),
          });
          const result = await response.json();
          if (!response.ok)
            throw new Error(result.error || "Analysis could not complete.");
          data = result;
        } catch {
          setNotice(
            "Your recording was uploaded, but analysis could not complete. You can still play it in My recordings.",
          );
        }
      }
      if (data) {
        const project: Project = {
          id: crypto.randomUUID(),
          name: prompt.trim() || audio.name.replace(/\.[^.]+$/, ""),
          semester: uploadSemester,
          file: audio.name,
          date: today(),
          createdAt: new Date().toISOString(),
          pieceId: preset?.pieceId,
          result: data,
          audioFile: audio,
        };
        setProjects((items) => [project, ...items]);
        saveProject(project);
        openProject(project);
        setNotice(
          user
            ? "Recording saved to your profile and analyzed."
            : "Recording saved and analyzed.",
        );
      } else {
        setModal(null);
        if (!analyzeAudio)
          setNotice(
            user
              ? "Recording saved to your profile."
              : "Recording saved to your band.",
          );
      }

      setAudio(null);
      setReference(null);
      setPdfReference(null);
      setPreset(null);
      setSheet({ kind: "none" });
      setPrompt("");
      setView("Home");
      setSemester("All");
      setSearch("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Upload was not confirmed. Reload your library before retrying.",
      );
    } finally {
      setBusy(false);
      if (uploaded) setAudio(null);
    }
  }

  function trashProject() {
    if (!selected) return;
    updateProject(selected.id, { trashed: !selected.trashed });
    setNotice(selected.trashed ? "Project restored." : "Project moved to Trash.");
    setModal(null);
  }

  const visible = projects.filter(p =>
    Boolean(p.trashed) === (view === "Trash") &&
    (semester === "All" || p.semester === semester) &&
    `${p.name} ${p.file}`.toLowerCase().includes(search.toLowerCase())
  );

  const result = selected?.result;
  const videoUpload = !!audio && (audio.type.startsWith("video/") || /\.(mp4|mov)$/i.test(audio.name));
  const analyzeAudio = !!audio && !videoUpload;

  const developmentExamples = process.env.NODE_ENV === "development" && user && view !== "Trash"
    ? [
        { id: "05-verified", name: "Practice Clip" },
      ].filter(example => `${example.name} rhythm pitch articulation dynamics tempo`.toLowerCase().includes(search.toLowerCase()))
    : [];
  const displayedCount = visible.length + developmentExamples.length;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="sidebar-brand" href="/workspace" aria-label="Tunity home" onClick={() => { setView("Home"); setSearch(""); }}><Logo size={46} /></Link>
        <button className="workspace-new" onClick={() => openUpload()}>New recording <Icon name="plus" size={18} /></button>

        <nav aria-label="Main navigation">
          {(["Home", "Pieces", "Clips", "Files", "Trash"] as const).map((item, i) => (
            <button key={item} className={`nav-item ${view === item ? "active" : ""}`}
              aria-current={view === item ? "page" : undefined}
              onClick={() => { setView(item); setSearch(""); setNotice(""); }}>
              <Icon name={(["home", "spark", "music", "folder", "trash"] as const)[i]} />
              <span>{item === "Home" ? "Projects" : item === "Pieces" ? "Practice pieces" : item}</span>
              {item === "Files" && (
                <span className="nav-count">{projects.filter(p => !p.trashed).length}</span>
              )}
              {item === "Pieces" && (
                <span className="nav-count">{pieces.filter(p => !p.trashed).length}</span>
              )}
              {item === "Clips" && clips.length > 0 && (
                <span className="nav-count">{clips.length}</span>
              )}
            </button>
          ))}
          <Link className="nav-item" href="/profile"><Icon name="user" /><span>My profile</span></Link>
        </nav>

        <div className="sidebar-bottom">
          {authLoading ? <span className="profile-auth-loading" role="status">Checking account…</span> : user ? (
            <button className="account-button" onClick={() => { setAuthError(""); setModal("account"); }}>
              <span className="avatar"><Icon name="user" /></span>
              <span className="account-label">
                <span>{user.displayName || user.email}</span>
                <small>Shared band account</small>
              </span>
              <span className="account-dot signed-in" />
            </button>
          ) : null}
        </div>
      </aside>

      <main className="main-content">
        <header className="workspace-top"><Link href="/profile"><Icon name="user" size={20} /> My Profile</Link></header>

        <section className="welcome" aria-labelledby="welcome-heading">
          <div className="workspace-hero"><HeroStaff /><h1 id="welcome-heading">Welcome</h1></div>

          <form className="prompt-bar" role="search" onSubmit={e => { e.preventDefault(); runSearch(search); }}>
            <Icon name="search" />
            <input aria-label="Search your recordings"
              placeholder="Ask about your recordings: “Where do I play F♯?”" value={search}
              maxLength={300} onChange={e => { setSearch(e.target.value); if (view !== "Search") setView("Home"); }} />
            {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><Icon name="close" size={20} /></button>}
            <button type="submit" className="prompt-send" aria-label="Search all recordings" disabled={!search.trim()}><Icon name="arrow" size={18} /></button>
          </form>
          {view !== "Search" && (
            <div className="prompt-suggestions" role="group" aria-label="Example searches">
              {SEARCH_EXAMPLES.map((e) => <button type="button" key={e} onClick={() => runSearch(e)}>{e}</button>)}
            </div>
          )}

          <div className="hero-footer">
            <div className="hero-actions">
              <button className="generate-project" onClick={generatePractice}><Icon name="spark" size={20} /> Generate Practice</button>
              <button className="hero-upload" onClick={() => openUpload()}>Upload Recording <Icon name="arrow" size={20} /></button>
            </div>
          </div>
        </section>

        {notice && <p className="audio-library-status" role="status">{notice}</p>}
        <section className="workspace" aria-label={view === "Pieces" ? "Practice pieces" : view === "Search" ? "Search results" : view === "Clips" ? "Saved clips" : "Project library"}>
          {view === "Search" ? (
            <LibrarySearch request={searchRequest} takes={libraryTakes} ready={libraryReady} semesters={semesters.slice(1)}
              signedIn={!!user} clips={clips} audioFor={audioFor} onSaveClips={saveClips} onOpenTake={openTake}
              onPractice={practiceFrom} onShowClips={() => setView("Clips")} />
          ) : view === "Clips" ? (
            <ClipLibrary clips={clips} signedIn={!!user} audioFor={audioFor} onUpdate={updateClip} onDelete={deleteClip}
              onOpenTake={openTake} onPractice={practiceFrom} />
          ) : view === "Pieces" ? (
            <PracticePieces pieces={pieces}
              takeCounts={Object.fromEntries(pieces.map((p) => [p.id, projects.filter((t) => t.pieceId === p.id && !t.trashed).length]))}
              onOpen={(piece) => { setSelectedPiece(piece); setModal("piece"); }}
              onWrite={generatePractice}
              onStudy={(file) => openStudy({ file, title: file.name.replace(/\.[^.]+$/, "") }, false)} />
          ) : (<>
          <div className="section-title">
            <div>
              <span className="eyebrow">YOUR WORKSPACE</span>
              <h2>
                {view === "Trash" ? "Trash" : view === "Files" ? "Your files" : "Recent"}
                <span>{displayedCount.toString().padStart(2, "0")}</span>
              </h2>
            </div>
          </div>

          <div className="toolbar">
            <div className="semester-tabs" role="group" aria-label="Filter by semester">
              {semesters.map(s => (
                <button key={s} className={semester === s ? "selected" : ""}
                  aria-pressed={semester === s} onClick={() => setSemester(s)}>{s}</button>
              ))}
            </div>
          </div>


          <p className="sr-only" role="status">{notice || `${displayedCount} projects shown`}</p>

          {displayedCount ? (
            <div className={`project-grid ${view === "Files" ? "file-list" : ""}`}>
              {developmentExamples.map(example => (
                <Link key={example.id} className="project-card development-folder"
                  href={`/dev/performance?sample=${example.id}`}>
                  <div className="card-top">
                    <span className="project-symbol"><Icon name="folder" size={21} /></span>
                    <span className="card-arrow"><Icon name="arrow" size={17} /></span>
                  </div>
                  <h3>{example.name}</h3>
                  <div className="card-bottom"><span>Analysis &amp; recording</span><span>Sample</span></div>
                </Link>
              ))}
              {visible.map((project) => (
                <button key={project.id} className="project-card"
                  onClick={() => openProject(project)}>
                  <div className="card-top">
                    <span className="project-symbol">
                      <Icon name={view === "Files" ? "music" : "folder"} size={21} />
                    </span>
                    <span className="card-arrow"><Icon name="arrow" size={17} /></span>
                  </div>
                  <h3>{view === "Files" ? project.file : project.name}</h3>
                  <div className="card-bottom">
                    <span>{project.semester}</span>
                    <span>{project.sample ? "Sample" : "Analyzed"}<span className="meta-dot">·</span>{project.date}</span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <Icon name={view === "Trash" ? "trash" : "folder"} size={35} />
              <h3>{search ? "No matching projects" : view === "Trash" ? "A clean slate" : "Room for something new"}</h3>
              <p>{search ? "Try a different name or semester." : view === "Trash" ? "Projects you remove will appear here." : "Upload a recording to start this chapter."}</p>
              {view !== "Trash" && <button className="primary-button" onClick={() => openUpload()}>Upload a recording</button>}
            </div>
          )}

          </>)}

        </section>
      </main>

      <dialog ref={dialog} className={`project-dialog ${modal === "project" && selected?.result ? "rhythm-dialog project-workspace-dialog" : ""} ${modal === "etude" || modal === "piece" || modal === "study" ? "studio-dialog" : ""}`} aria-labelledby="dialog-title"
        onCancel={e => { if (busy) e.preventDefault(); else setModal(null); }}
        onClick={e => { if (e.target === dialog.current && !busy) setModal(null); }}>
        <div className="dialog-content">
          <button className="dialog-close" aria-label="Close dialog"
            disabled={busy} onClick={() => setModal(null)}><Icon name="close" /></button>

          {modal === "upload" && (
            <form className="upload-form" onSubmit={analyze}>
              <header className="practice-form-heading">
                <span className="practice-form-mark" aria-hidden="true">♫</span>
                <h2 id="dialog-title">Upload recording</h2>
              </header>

              <button
                type="button"
                className={`drop-zone ${audio ? "has-file" : ""}`}
                disabled={busy}
                onClick={() => audioInput.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!busy) chooseAudio(e.dataTransfer.files[0]);
                }}
              >
                <span className="upload-drop-mark" aria-hidden="true">
                  <Icon name={audio ? "check" : "upload"} size={22} />
                </span>
                <span className="upload-drop-copy">
                  <strong>{audio ? audio.name : "Drop your recording here"}</strong>
                  <span>{audio ? `${Math.ceil(audio.size / 1024)} KiB` : `Audio or video up to ${AUDIO_LIMIT_LABEL}`}</span>
                </span>
                <span className="upload-drop-action">{audio ? "Replace file" : "Browse files"}</span>
              </button>
              <input
                ref={audioInput}
                type="file"
                accept={AUDIO_ACCEPT}
                hidden
                disabled={busy}
                onChange={(e) => chooseAudio(e.target.files?.[0])}
              />

              <section className="practice-form-settings" aria-labelledby="upload-details-title">
                <h3 id="upload-details-title">Recording details</h3>
                <div className="upload-options">
                  <label className="field-label">
                    Project name
                    <input value={prompt} maxLength={100} disabled={busy}
                      onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. Autumn recital · Take 4" />
                  </label>
                  <label className="field-label">
                    Semester
                    <select
                      value={uploadSemester}
                      disabled={busy}
                      onChange={(e) => setUploadSemester(e.target.value)}
                    >
                      {semesters.slice(1).map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="upload-score-options">
                  <SheetPicker value={sheet} onChange={value => { setSheet(value); setPdfReference(null); }} disabled={busy || pdfProcessing} />
                  {!videoUpload && <div className="upload-reference">
                    {preset ? (
                      <div className="field-label">
                        Reference score
                        <span className="reference-chip">
                          <span>♪ {preset.title}</span>
                          <button type="button" className="text-button" disabled={busy}
                            onClick={() => { setPreset(null); setReference(null); }}>Change</button>
                        </span>
                      </div>
                    ) : (
                      <label className="field-label">
                        Reference score (optional)
                        <input
                          type="file"
                          accept=".json,.xml,.musicxml,.mxl"
                          disabled={busy || pdfProcessing}
                          onChange={(e) => { setReference(e.target.files?.[0] || null); setPdfReference(null); }}
                        />
                      </label>
                    )}
                  </div>}
                </div>
              </section>
              {!videoUpload && pdfSource && <PdfScoreReview key={pdfSource.key} source={pdfSource} disabled={busy} approved={!!pdfReference}
                onReady={setPdfReference} onBusy={setPdfProcessing} />}
              {!videoUpload && pdfReference && <p className="upload-help" role="status">Reviewed PDF melody ready. It will be used to compare your recording.</p>}
              {!videoUpload && isScoreFile(reference) && (
                <p className="upload-help study-link">
                  <button type="button" className="text-button" disabled={busy}
                    onClick={() => {
                      const piece = pieces.find((p) => p.id === preset?.pieceId);
                      openStudy({ file: reference!, title: preset?.title || prompt.trim() || reference!.name.replace(/\.[^.]+$/, ""), pieceId: piece?.id }, true);
                    }}>
                    <Icon name="spark" size={14} /> Get a study guide
                  </button>
                </p>
              )}

              {error && (
                <p className="error-message" role="alert">
                  {error}
                </p>
              )}

              {user && libraryError && (
                <p className="error-message" role="alert">
                  {libraryError} Close this dialog and use Retry library.
                </p>
              )}
              {libraryLoading && (
                <p className="upload-help" role="status">
                  Loading your recording slots…
                </p>
              )}
              <div className="practice-form-footer">
                <button
                  type="submit"
                  className="primary-button"
                  disabled={
                    !audio ||
                    busy ||
                    pdfProcessing ||
                    authLoading ||
                    libraryLoading ||
                    (!!user && !!libraryError)
                  }
                >
                  {busy ? (
                    <>
                      <span className="spinner" /> Uploading your recording…
                    </>
                  ) : (
                    <>
                      {analyzeAudio ? "Save and analyze" : "Save recording"}{" "}
                      <Icon name="arrow" size={18} />
                    </>
                  )}
                </button>
              </div>
              {busy && analyzeAudio && <p className="privacy-note" role="status">Analysis can take up to 3 minutes. Keep this tab open.</p>}
            </form>
          )}

          {modal === "project" && selected && (
            <>
              <header className={result ? "project-take-header" : undefined}>
                {result && <Logo size={34} wordmark={false} />}
                <div>
                  <h2 id="dialog-title">{selected.name}</h2>
                  <p className="dialog-intro file-caption">{selected.file} · {selected.semester}</p>
                </div>
              </header>

              {result ? (
                <div className="project-take-layout">
                  <TakeNavigation view={takeView} onChange={setTakeView} hasComparison={!selected.sample} />
                  <div className="project-take-content">
                    <div hidden={takeView !== "chat"}>
                      <CoachPanel key={`coach-${selected.id}`} title={selected.name} result={result}
                        coach={selected.coach} chat={selected.chat}
                        onCoach={(coach) => updateProject(selected.id, { coach })}
                        onChat={(chat) => updateProject(selected.id, { chat })}
                        onFocus={requestFocus} onAddRecording={() => openUpload()} />
                    </div>
                    <div hidden={takeView === "compare"}>
                      <PerformanceReview key={selected.id}
                        showAnalysis={takeView === "analysis"}
                        showWaveform={takeView === "chat"}
                        onOpenAnalysis={() => setTakeView("analysis")}
                        onCategoryChange={() => setComparisonVersion((version) => version + 1)}
                        events={result.rhythmEvents?.length ? result.rhythmEvents : result.detectedNotes.map((n, i) => ({expectedId:`detected-${i}`,kind:"note" as const,measure:"Recording",beat:i+1,rhythmLabel:"Detected sound",targetStartSec:n.startSec,targetEndSec:n.endSec,actualStartSec:n.startSec,actualEndSec:n.endSec}))}
                        findings={result.findings} groups={result.rhythmGroups} audio={selected.audioFile} alignment={result.alignment}
                        insights={result.insights} hasReference={result.hasReference} focus={focus}
                        onRetry={() => {
                          const piece = pieces.find((p) => p.id === selected.pieceId);
                          if (piece) openUpload({ file: pieceFile(piece), title: piece.title, pieceId: piece.id });
                          else { openUpload(); setPrompt(selected.name); }
                        }}/>
                    </div>
                    <div hidden={takeView !== "analysis"}>
                    <div className="result-stats">
                      <div><strong>{result.durationSec.toFixed(1)}<small>s</small></strong><span>Clip length</span></div>
                      <div><strong>{result.detectedNotes.length}</strong><span>Notes detected</span></div>
                      <div><strong>{Math.round(result.quality.voicedConfidenceFraction * 100)}<small>%</small></strong><span>{result.rhythmEngine ? "Boundary evidence" : "Confident voiced frames"}</span></div>
                    </div>
                    </div>

                    {!selected.sample && (
                      <div hidden={takeView !== "compare"}>
                        <TakeComparison key={`compare-${selected.id}`} allowUpload collapseVersion={comparisonVersion}
                          openOnEnter={takeView === "compare"}
                          current={{ id: selected.id, name: selected.name, date: selected.date, createdAt: selected.createdAt, result }}
                          others={projects.filter((p): p is Project & { result: Result } => p.id !== selected.id && !p.trashed && !!p.result)
                            .map((p): TakeOption => ({ id: p.id, name: p.name, date: p.date, createdAt: p.createdAt, result: p.result }))}
                          onFocus={requestFocus} />
                      </div>
                    )}
                    <div hidden={takeView !== "analysis"}>
                    {!result.detectedNotes.length && <p className="upload-help">No reliable notes were detected. Check the recording level and try an isolated melody.</p>}
                    {result.quality.warnings.map((w, i) => <p className="analysis-warning" key={i}>{w}</p>)}

                    <button className="secondary-button" onClick={() => {
                      const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "tunity-analysis.json";
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }}>Download analysis JSON <Icon name="arrow" size={16} /></button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="sample-panel">
                  <span className="sample-notes" aria-hidden="true">♩ ♫ ♪</span>
                  <h3>Every great take starts somewhere.</h3>
                  <p>This is a sample project to explore the workspace. Upload your own recording for real note detection and practice feedback.</p>
                  <button className="primary-button" onClick={() => { setPrompt(selected.name); openUpload(); }}>
                    Add a recording <Icon name="plus" size={17} />
                  </button>
                </div>
              )}

              <div className="dialog-bottom">
                <span>{selected.sample ? "Sample · no audio attached" : "Saved in this browser · download JSON to share"}</span>
                <button className="text-button" onClick={trashProject}>
                  <Icon name={selected.trashed ? "folder" : "trash"} size={16} />
                  {selected.trashed ? "Restore project" : "Move to Trash"}
                </button>
              </div>
            </>
          )}

          {modal === "account" && <><h2 id="dialog-title">Your band account</h2><p className="dialog-intro">{user?.email}</p><p>Recordings, sheet music, progress, and feedback are shared by everyone signed in to this band account.</p><Link className="primary-button" href="/profile">Band account and sign-in settings</Link><button className="secondary-button full-width" disabled={!!authBusy} onClick={() => void logOut()}>Sign out</button>{authError && <p role="alert">{authError}</p>}</>}

          {modal === "etude" && (
            <EtudeWriter key={etudeKey} seed={etudeSeed} defaultInstrument={instrument}
              collections={[...new Set(["Etudes", ...(etudeSeed?.collection ? [etudeSeed.collection] : []), ...pieces.filter((p) => !p.trashed).map((p) => p.collection)])]}
              onSave={saveEtude} />
          )}

          {modal === "piece" && selectedPiece && (
            <PieceDetail key={selectedPiece.id} piece={selectedPiece}
              collections={[...new Set(["Etudes", "Scores", ...pieces.map((p) => p.collection)])]}
              takes={projects.filter((p) => p.pieceId === selectedPiece.id && !p.trashed && p.result)
                .map((p) => ({ id: p.id, name: p.name, date: p.date, clean: cleanNotes(p.result!) }))}
              onRecord={() => openUpload({ file: pieceFile(selectedPiece), title: selectedPiece.title, pieceId: selectedPiece.id })}
              onStudy={() => openStudy({ file: pieceFile(selectedPiece), title: selectedPiece.title, pieceId: selectedPiece.id }, false)}
              onUpdate={(patch) => {
                void savePiece({ ...selectedPiece, ...patch }).then(() => {
                  if (patch.trashed !== undefined) { setModal(null); setNotice(patch.trashed ? "Piece removed. Restore it from Removed." : "Piece restored."); }
                }, () => setNotice("This browser could not save the piece."));
              }}
              onOpenTake={(id) => { const take = projects.find((p) => p.id === id); if (take) openProject(take); }} />
          )}

          {modal === "study" && studySource && (() => {
            const piece = pieces.find((p) => p.id === studySource.pieceId);
            return (
              <StudyGuide key={studyKey(studySource.file)} source={studySource} instrument={piece?.instrument ?? instrument}
                cached={piece?.study ?? studyCache[studyKey(studySource.file)]}
                onResult={(guide) => {
                  setStudyCache((c) => ({ ...c, [studyKey(studySource.file)]: guide }));
                  if (piece) void savePiece({ ...piece, study: guide }).catch(() => {});
                }}
                onBack={studyFromUpload ? () => setModal("upload") : undefined}
                onSave={piece ? undefined : (guide) => saveStudiedScore(studySource, guide)}
                onRecord={() => {
                  if (studyFromUpload) setModal("upload");
                  else openUpload({ file: studySource.file, title: studySource.title, pieceId: studySource.pieceId });
                }} />
            );
          })()}
        </div>
      </dialog>
    </div>
  );
}
