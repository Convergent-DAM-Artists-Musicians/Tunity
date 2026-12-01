"use client";

import { useEffect, useState } from "react";

type Band = { startSec: number; endSec?: number; label: string };
const BAR_COUNT = 180;

export function RecordingWaveform({ audio, bands, position, playing, onToggle, onSeek, onBand }: {
  audio: File;
  bands: Band[];
  position: number;
  playing: boolean;
  onToggle: () => void;
  onSeek: (seconds: number) => void;
  onBand: (index: number) => void;
}) {
  const [shape, setShape] = useState<{ file: File; peaks: number[]; duration: number }>();
  const [failed, setFailed] = useState<File>();
  useEffect(() => {
    let active = true;
    async function decode() {
      const context = new AudioContext();
      try {
        const buffer = await context.decodeAudioData(await audio.arrayBuffer());
        const samples = buffer.getChannelData(0);
        const peaks = Array.from({ length: BAR_COUNT }, (_, index) => {
          const start = Math.floor(index * samples.length / BAR_COUNT);
          const end = Math.floor((index + 1) * samples.length / BAR_COUNT);
          let peak = 0;
          for (let i = start; i < end; i += 4) peak = Math.max(peak, Math.abs(samples[i]));
          return peak;
        });
        const max = Math.max(1e-6, ...peaks);
        if (active) setShape({ file: audio, peaks: peaks.map((peak) => peak / max), duration: buffer.duration });
      } finally {
        void context.close();
      }
    }
    void decode().catch(() => { if (active) setFailed(audio); });
    return () => { active = false; };
  }, [audio]);

  const waveform = shape?.file === audio ? shape : undefined;
  const percent = (seconds: number) => Math.max(0, Math.min(100, seconds / (waveform?.duration || 1) * 100));
  return (
    <section className="take-waveform" aria-label="Recording waveform">
      <button type="button" className="take-wave-play" onClick={onToggle} aria-label={playing ? "Pause recording" : "Play recording"}>
        <span aria-hidden="true">{playing ? "Ⅱ" : "▶"}</span>
      </button>
      <div className="take-wave-content">
        {waveform ? <>
          <div className="take-wave-track">
            <div className="take-wave-bars" aria-hidden="true">
              {waveform.peaks.map((peak, i) => <i key={i} style={{ height: `${Math.max(3, peak * 100)}%` }} />)}
            </div>
            {bands.map((band, index) => (
              <button type="button" className="take-wave-band" key={index} title={band.label}
                aria-label={`Play ${band.label} at ${band.startSec.toFixed(2)} seconds`}
                style={{ left: `${percent(band.startSec)}%`, width: `max(5px, ${percent((band.endSec ?? band.startSec + 0.2) - band.startSec)}%)` }}
                onClick={() => onBand(index)} />
            ))}
            <div className="take-wave-head" aria-hidden="true" style={{ left: `${percent(position)}%` }} />
          </div>
          <div className="take-wave-time">
            <input type="range" aria-label="Seek recording" min={0} max={waveform.duration} step={0.01}
              value={Math.min(position, waveform.duration)} onChange={(event) => onSeek(Number(event.target.value))} />
            <span>{position.toFixed(1)} / {waveform.duration.toFixed(1)} s</span>
          </div>
        </> : <p className="take-wave-status">{failed === audio ? "Waveform unavailable" : "Loading waveform…"}</p>}
      </div>
    </section>
  );
}
