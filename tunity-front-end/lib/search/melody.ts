/** Cost of skipping a note that repeats the one before it: detectors often hear a repeated note as one. */
const REPEAT_COST = 0.25;

export type PlayedPitch = { pitch: number; startSec: number; endSec: number };

/**
 * Where a melody appears inside a longer note sequence, in any key, allowing a few wrong,
 * missing or extra notes (semi-global edit distance over pitches, tried at every
 * transposition). Returns the best match's cost per melody note: 0 is note for note.
 */
export function matchMelody(tune: number[], played: PlayedPitch[], minLength = 6) {
  const m = tune.length, n = played.length;
  if (m < minLength || n < Math.ceil(m / 2)) return undefined;
  const skipTune = (i: number) => (i > 1 && tune[i - 1] === tune[i - 2] ? REPEAT_COST : 1);
  const skipPlayed = (j: number) => (j > 1 && played[j - 1].pitch === played[j - 2].pitch ? REPEAT_COST : 1);
  let best: { cost: number; start: number; end: number } | undefined;
  const shifts = new Set(played.map((p) => p.pitch - tune[0]).concat(played.map((p) => p.pitch - tune[1])));
  for (const shift of shifts) {
    // The melody may start and end anywhere in the recording: row 0 is free.
    let prev = Array.from({ length: n + 1 }, () => 0), prevStart = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [prev[0] + skipTune(i)], curStart = [0];
      for (let j = 1; j <= n; j++) {
        const sub = prev[j - 1] + (tune[i - 1] + shift === played[j - 1].pitch ? 0 : 1);
        const del = prev[j] + skipTune(i), ins = cur[j - 1] + skipPlayed(j);
        const cost = Math.min(sub, del, ins);
        cur.push(cost);
        curStart.push(cost === sub ? prevStart[j - 1] : cost === del ? prevStart[j] : curStart[j - 1]);
      }
      prev = cur; prevStart = curStart;
    }
    for (let j = 1; j <= n; j++)
      if (!best || prev[j] < best.cost) best = { cost: prev[j], start: prevStart[j], end: j - 1 };
  }
  return best && { score: best.cost / m, startSec: played[Math.min(best.start, n - 1)].startSec, endSec: played[best.end].endSec };
}

/**
 * Measured on the built-in tunes: a tune scores ≤ 0.11 against itself even with repeated notes
 * merged, ≈ 0.08–0.17 with two wrong notes, and ≥ 0.23 against any other tune or a scale.
 */
export const TUNE_MATCH_MAX = 0.2;
/**
 * A passage cut from the player's own take: about one different note in seven. Looser lets
 * unrelated tunes with a similar contour in (on the built-in tunes, 0.34 matched five of six).
 */
export const PASSAGE_MATCH_MAX = 0.15;
export const PASSAGE_MIN_NOTES = 5;
