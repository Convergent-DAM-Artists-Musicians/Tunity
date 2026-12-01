"""Builds Tunity's known-answer test recordings.

Synthetic brass-like tones (not a real trumpet) so every answer is exact: which tune, what
tempo, where each written F sharp is, and which notes were deliberately flat, loud, early or
late. Replace them with real one-player trumpet clips when you have some; keep manifest.json
in step. Run with the analyzer's Python:  ../../../back-end/.venv/bin/python make_clips.py
"""
import json
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf
import imageio_ffmpeg

RATE = 22050
HERE = Path(__file__).parent
NOTES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def written(name):
    """'F#4' -> written MIDI."""
    letter, rest = name[0], name[1:]
    shift = rest.count("#") - rest.count("b")
    octave = int(rest.strip("#b"))
    return 12 * (octave + 1) + NOTES[letter] + shift


def tone(midi_sounding, seconds, gain=1.0, cents=0.0, rng=None):
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    f0 = 440.0 * 2 ** ((midi_sounding - 69 + cents / 100) / 12)
    vibrato = 1 + 0.002 * np.sin(2 * np.pi * 5.2 * t)
    phase = 2 * np.pi * np.cumsum(f0 * vibrato) / RATE
    wave = sum((1 / k ** 0.7) * np.sin(k * phase) for k in range(1, 11) if k * f0 < RATE / 2)
    attack, release = int(0.03 * RATE), int(0.05 * RATE)
    env = np.ones(n)
    env[:attack] = np.linspace(0, 1, attack)
    env[-release:] = np.linspace(1, 0, release)
    noise = (rng.standard_normal(n) * 0.01) if rng is not None else 0
    return gain * env * wave / 4 + noise


def render(name, events, bpm):
    """events: (written note or None for rest, beats, options). Returns note times in seconds."""
    rng = np.random.default_rng(7)
    beat = 60 / bpm
    total = sum(b for _, b, _ in events) * beat + 1.0
    audio = np.zeros(int(total * RATE) + RATE)
    t, times = 0.4, []
    for note, beats, opt in events:
        start = t + opt.get("shift", 0)
        if note:
            length = beats * beat * 0.88
            sound = tone(written(note) - 2, length, opt.get("gain", 1), opt.get("cents", 0), rng)
            i = int(start * RATE)
            audio[i:i + len(sound)] += sound
            times.append({"note": note, "start": round(start, 3), "end": round(start + length, 3)})
        t += beats * beat
    audio = audio[: int((t + 0.5) * RATE)]
    audio = 0.5 * audio / np.max(np.abs(audio))
    wav = HERE / "clips" / f"{name}.wav"
    sf.write(wav, audio.astype(np.float32), RATE, subtype="PCM_16")
    # MP3 keeps every clip under the 500 KB upload limit, like a real demo take.
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-i", str(wav), "-b:a", "96k",
                    str(wav.with_suffix(".mp3"))], check=True)
    wav.unlink()
    return times


def melody(text, beats=1, transpose=0):
    out = []
    for token in text.split():
        if token == "|":
            continue
        name, _, length = token.partition(":")
        midi = written(name) + transpose
        letters = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
        out.append([f"{letters[midi % 12]}{midi // 12 - 1}", float(length or beats), {}])
    return out


MARY = "E4 D4 C4 D4 E4 E4 E4:2 D4 D4 D4:2 E4 G4 G4:2 E4 D4 C4 D4 E4 E4 E4 E4 D4 D4 E4 D4 C4:4"
TWINKLE = "C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2 G4 G4 F4 F4 E4 E4 D4:2 G4 G4 F4 F4 E4 E4 D4:2"
ODE = "E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4:1.5 D4:0.5 D4:2 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4:1.5 C4:0.5 C4:2"
SAINTS = "C4 E4 F4 G4:4 C4 E4 F4 G4:4 C4 E4 F4 G4:2 E4:2 C4:2 E4:2 D4:4 E4 E4 D4 C4:3 C4 E4 G4:2 G4 F4:3"
D_SCALE = "D4 E4 F#4 G4 A4 B4 C#5 D5 C#5 B4 A4 G4 F#4 E4 D4:2"

clips = {}
(HERE / "clips").mkdir(exist_ok=True)

clips["mary-in-tune"] = dict(tune="mary", bpm=120, times=render("mary-in-tune", melody(MARY), 120))

wrong = melody(MARY, transpose=5)  # written F major
wrong[3][0], wrong[12][0] = "C5", "F#4"  # two deliberate wrong notes
clips["mary-f-two-wrong"] = dict(tune="mary", bpm=100, times=render("mary-f-two-wrong", wrong, 100), wrong=[3, 12])

clips["twinkle"] = dict(tune="twinkle", bpm=90, times=render("twinkle", melody(TWINKLE), 90))

ode = melody(ODE)
for i in (4, 10):
    ode[i][2] = {"cents": -38}
clips["ode-two-flat"] = dict(tune="ode", bpm=150, times=render("ode-two-flat", ode, 150), flat=[4, 10])

clips["saints"] = dict(tune="saints", bpm=150, times=render("saints", melody(SAINTS), 150))

clips["d-scale"] = dict(tune=None, bpm=150, times=render("d-scale", melody(D_SCALE), 150))

tones = melody("G4:2 A4:2 B4:2 C5:2 D5:2 C5:2 B4:2 A4:2 G4:4")
tones[4][2] = {"gain": 3.2}
clips["one-loud-note"] = dict(tune=None, bpm=80, times=render("one-loud-note", tones, 80), loud=[4])

steady = melody("C4 D4 E4 F4 G4 F4 E4 D4 C4 D4 E4 F4 G4:2", 1)
steady[5][2] = {"shift": -0.12}  # a fifth of a beat; a quarter beat would look like an eighth note
steady[10][2] = {"shift": 0.12}
clips["rushed-and-dragged"] = dict(tune=None, bpm=100, times=render("rushed-and-dragged", steady, 100), rushed=[5], dragged=[10])

(HERE / "manifest.json").write_text(json.dumps(clips, indent=1) + "\n")
for name in clips:
    size = (HERE / "clips" / f"{name}.mp3").stat().st_size
    print(f"{name:20s} {size // 1024:4d} KB")
