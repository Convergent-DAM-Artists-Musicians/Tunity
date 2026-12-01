import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { access } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const routeUrl = new URL('app/api/scores/import/route.ts', root).href;
const helperUrl = new URL('lib/server/score-import.ts', root).href;
const fixtureUrl = new URL('./fixtures/pdf-import-runtime.mjs', import.meta.url).href;
const hooks = registerHooks({ resolve(spec, context, next) {
  if (context.parentURL === routeUrl) {
    if (spec === '@/lib/server/practice-access') return { url: fixtureUrl, shortCircuit: true };
    if (spec === '@/lib/server/score-import') return { url: helperUrl, shortCircuit: true };
    if (spec === '@/lib/sheet-model') return { url: new URL('lib/sheet-model.ts', root).href, shortCircuit: true };
  }
  if (context.parentURL === helperUrl) {
    if (spec === 'node:child_process') return { url: fixtureUrl, shortCircuit: true };
    if (spec === './openai') return { url: new URL('lib/server/openai.ts', root).href, shortCircuit: true };
  }
  return next(spec, context);
} });
const { POST } = await import(routeUrl);
const { calls, state, accessCalls } = await import(fixtureUrl);
hooks.deregister();

function request({ auth = true, bytes = '%PDF-1.4 test', name = 'score.pdf', tempo = '60', transpose = '-2' } = {}) {
  const form = new FormData(); form.set('score', new File([bytes], name, { type: 'application/pdf' }));
  if (tempo !== null) form.set('tempoBpm', tempo);
  if (transpose !== null) form.set('transpositionSemitones', transpose);
  // Even if supplied, client-controlled process configuration must not reach the worker.
  form.set('omr', JSON.stringify({ executable: 'untrusted-command' }));
  return new Request('http://localhost/api/scores/import', { method: 'POST', headers: auth ? { authorization: 'Bearer test' } : {}, body: form });
}

test('PDF website upload authenticates, requires explicit settings, forwards safe options and returns reviewable notes', async () => {
  calls.length = 0;
  assert.equal((await POST(request({ auth: false }))).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await POST(request({ tempo: null }))).status, 400);
  assert.equal((await POST(request({ transpose: null }))).status, 400);
  assert.equal((await POST(request({ transpose: '1.5' }))).status, 400);
  assert.equal((await POST(request({ bytes: 'not a pdf' }))).status, 400);
  assert.equal((await POST(request({ bytes: 'x'.repeat(512001) }))).status, 400);
  assert.equal(calls.length, 0);
  const response = await POST(request());
  assert.equal(response.status, 200);
  const score = await response.json();
  assert.equal(score.source, 'omr'); assert.equal(score.requiresReview, true);
  assert.equal(score.notes[0].midi, 72); assert.equal(score.rhythm.events.length, 1);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(accessCalls.at(-1).allowUnstartedTrial, true);
  assert.deepEqual(JSON.parse(calls[0].args[2]), { tempoBpm: 60, transpositionSemitones: -2 });
  assert.equal(calls[0].options.timeout, 265000);
  assert.equal(calls[0].pdf, '%PDF-1.4 test');
  await assert.rejects(access(calls[0].args[1]));
  state.fail = true;
  try {
    const failed = await POST(request());
    assert.equal(failed.status, 422);
    assert.match((await failed.json()).error, /Audiveris/);
    await assert.rejects(access(calls.at(-1).args[1]));
  } finally { state.fail = false; }
  assert.equal((await POST(request())).status, 200, 'recognition failure releases the worker for retry');
});
