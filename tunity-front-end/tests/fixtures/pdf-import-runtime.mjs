import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
export const calls = [];
export const accessCalls = [];
export const state = { fail: false };
export function practiceAccess(request, options) {
  accessCalls.push(options);
  return request.headers.get('authorization') === 'Bearer test' ? null
    : Response.json({ error: 'Sign in required.' }, { status: 401 });
}
export function execFile() { throw Error('Use promisified fixture'); }
execFile[promisify.custom] = async (binary, args, options) => {
  calls.push({ binary, args, options, pdf: Buffer.from(await readFile(args[1])).toString() });
  if (state.fail) throw { stderr: 'Audiveris could not recognize this score.' };
  return { stdout: JSON.stringify({ title: 'Converted PDF', parts: [{ id: 'P1', name: 'Trumpet' }], selectedPartId: 'P1',
    notes: [{ id: 'P1-m1-n1', midi: 72, startSec: 0, endSec: 1 }], tempoMap: [{ beat: 0, bpm: 60 }],
    rhythm: { events: [{ id: 'P1-m1-n1', kind: 'note', midi: 72, startBeat: 0, durationBeats: 1, measure: '1', beat: 1 }], meterMap: [{ beat: 0, numerator: 4, denominator: 4 }] },
    durationSec: 4, source: 'omr', requiresReview: true, warnings: ['Review recognition.'] }), stderr: '' };
};
