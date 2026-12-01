import { importSheetMusic } from './score-import.ts';
import type { SheetImportOptions } from './score-import.ts';
import { extname } from 'node:path';

/** JSON bridge used by the Next.js studio routes. Prints the imported score to stdout. */
const [input, settings] = process.argv.slice(2);
try {
  if (!input) throw new Error('A PDF, MusicXML or MXL file is required.');
  const options = settings ? JSON.parse(settings) as Pick<SheetImportOptions, 'partId' | 'voice' | 'staff' | 'tempoBpm' | 'transpositionSemitones'> : {};
  const pdf = extname(input).toLowerCase() === '.pdf';
  // Executables are server configuration; never accept an OMR command from uploaded settings.
  const executable = process.env.AUDIVERIS_PATH || (process.platform === 'win32' ? 'C:/Program Files/Audiveris/Audiveris.exe' : '');
  if (pdf && !executable) throw new Error('PDF recognition needs AUDIVERIS_PATH configured on the server.');
  console.log(JSON.stringify(await importSheetMusic(input, {
    partId: options.partId, voice: options.voice, staff: options.staff, tempoBpm: options.tempoBpm,
    transpositionSemitones: options.transpositionSemitones,
    ...(pdf ? { omr: { executable, timeoutMs: 240000 } } : {}),
  })));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
