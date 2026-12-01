/**
 * Built-in tunes for "find the recording where I played …". Public-domain melodies, written
 * as note sequences in C. Matching compares melody shape, so the key a student plays in
 * doesn't matter. Add a tune by adding an entry; nothing else needs to change.
 */
export type Tune = { id: string; title: string; aliases: string[]; notes: number[] };

const MIDI: Record<string, number> = { C: 60, D: 62, E: 64, F: 65, G: 67, A: 69, B: 71 };
/** "E D C D E E E | G' …": letters in the octave from middle C; ' raises an octave, , lowers. */
function melody(text: string) {
  return text.split(/\s+/).filter((t) => t && t !== "|").map((t) => {
    const base = MIDI[t[0]];
    if (base === undefined) throw new Error(`Bad note ${t}`);
    return base + (t.includes("#") ? 1 : 0) - (t.includes("b") ? 1 : 0) + 12 * ((t.match(/'/g)?.length ?? 0) - (t.match(/,/g)?.length ?? 0));
  });
}

export const TUNES: Tune[] = [
  {
    id: "mary", title: "Mary Had a Little Lamb", aliases: ["mary had a little lamb", "mary had a lamb", "little lamb", "mary"],
    notes: melody("E D C D E E E | D D D | E G G | E D C D E E E | E D D E D C"),
  },
  {
    id: "twinkle", title: "Twinkle, Twinkle, Little Star", aliases: ["twinkle twinkle", "twinkle", "little star"],
    notes: melody("C C G G A A G | F F E E D D C | G G F F E E D | G G F F E E D"),
  },
  {
    id: "ode", title: "Ode to Joy", aliases: ["ode to joy", "beethoven"],
    notes: melody("E E F G G F E D C C D E E D D | E E F G G F E D C C D E D C C"),
  },
  {
    id: "frere", title: "Frère Jacques", aliases: ["frere jacques", "frère jacques", "are you sleeping", "brother john"],
    notes: melody("C D E C | C D E C | E F G | E F G | G A G F E C | G A G F E C | C G, C | C G, C"),
  },
  {
    id: "saints", title: "When the Saints Go Marching In", aliases: ["when the saints", "saints go marching", "the saints"],
    notes: melody("C E F G | C E F G | C E F G E C E D | E E D C C E G G F"),
  },
];

export function findTune(text: string): Tune | undefined {
  const t = text.toLowerCase().replace(/[’']/g, "").replace(/[^a-zè\s]/g, " ").replace(/\s+/g, " ");
  return TUNES.find((tune) => tune.aliases.some((a) => new RegExp(`\\b${a.replace(/[’']/g, "")}\\b`).test(t)));
}
