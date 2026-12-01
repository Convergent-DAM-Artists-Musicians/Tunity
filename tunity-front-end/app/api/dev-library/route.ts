import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * Development only: the bundled practice clips (scored) and known-answer clips (no score) as a
 * sample library, so library search can be tried without uploading. Never served in production.
 */
const SOURCES = [
  { prefix: "practice", results: resolve("data/practice-clips/results"), audio: resolve("data/practice-clips/audio"), resultExt: ".wav.json", audioExt: ".wav", type: "audio/wav" },
  { prefix: "eval", results: resolve("data/eval/results"), audio: resolve("data/eval/clips"), resultExt: ".json", audioExt: ".mp3", type: "audio/mpeg" },
];

async function exists(dir: string, file: string) {
  try { return (await readdir(dir)).includes(file); } catch { return false; }
}

export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  const audio = new URL(request.url).searchParams.get("audio");
  if (audio) {
    const [prefix, name] = audio.split(":");
    const source = SOURCES.find((s) => s.prefix === prefix);
    if (!source || !/^[a-z0-9._-]+$/i.test(name ?? "") || !(await exists(source.audio, name + source.audioExt)))
      return new Response(null, { status: 404 });
    return new Response(await readFile(resolve(source.audio, name + source.audioExt)), {
      headers: { "Content-Type": source.type, "Cache-Control": "no-store" },
    });
  }
  const takes = (await Promise.all(SOURCES.map(async (s) => {
    const files = await readdir(s.results).catch(() => [] as string[]);
    return Promise.all(files.filter((f) => f.endsWith(s.resultExt)).map(async (f) => {
      const name = f.slice(0, -s.resultExt.length);
      if (!(await exists(s.audio, name + s.audioExt))) return undefined;
      return { id: `${s.prefix}:${name}`, title: `Sample · ${name.replace(/[-_]/g, " ")}`, result: JSON.parse(await readFile(resolve(s.results, f), "utf8")) };
    }));
  }))).flat().filter(Boolean);
  return Response.json(takes, { headers: { "Cache-Control": "no-store" } });
}
