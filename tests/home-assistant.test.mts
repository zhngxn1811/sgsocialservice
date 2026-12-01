import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeHandler } from '../netlify/functions/home-assistant.mts';
import { contextForJobs, DIRECTORY_CONTEXT, resolveAnswer, validatePrompt } from '../netlify/lib/home-assistant.mts';
import { mapMcfJob, toPublic } from '../netlify/lib/jobs.mts';
import { mcf } from './fixtures/mcf.mts';

const question = 'Find counselling referrals, social work jobs and CBT courses.';
const today = '2026-11-24';
const job = toPublic(mapMcfJob(mcf())!);
const request = (prompt: string = question, history?: unknown) => new Request('https://sgsocialservices.example/api/home-assistant', {
  method: 'POST', body: JSON.stringify({ prompt, history }),
});

test('the reference data includes services and courses and resolves real resources across all three directories', () => {
  const { context, resources } = contextForJobs([job], question, today);
  assert.match(DIRECTORY_CONTEXT, /S1 \| .*\n/);
  assert.match(DIRECTORY_CONTEXT, /C1 \| .*\n/);
  assert.ok(context.includes(job.title));
  const answer = resolveAnswer({ answer: 'Start here.', matches: [
    { ref: 'S1' }, { ref: 'J1', reason: 'The role matches your interests.' }, { ref: 'C1' },
    { ref: 'J1' }, { ref: 'not-in-catalogue', href: '/fake' },
  ], routes: ['service', 'urgent', '/fake'] }, resources);
  assert.deepEqual(answer.matches.map(match => match.type), ['Service', 'Job', 'Course']);
  assert.match(answer.matches[0].href, /^\/service-directory\?service=.+#service-results$/);
  assert.equal(answer.matches[1].href, `/jobs/${job.id}`);
  assert.match(answer.matches[2].href, /^\/training\/#c-/);
  assert.deepEqual(answer.links.map(link => link.href), ['/service-directory#assistant', '/help/suicide-prevention-crisis/']);
});

test('link-only jobs open the filtered board rather than a missing job details page', () => {
  const { resources } = contextForJobs([{ ...job, external_listing: true }], 'social work jobs', today);
  const url = new URL(resources.get('J1')!.href, 'https://sgsocialservices.example');
  assert.equal(url.pathname, '/jobs/');
  assert.equal(url.searchParams.get('q'), job.title);
  assert.equal(url.hash, '#boardTitle');
});

test('validation rejects identifiers and oversized prompts without forwarding them', async () => {
  assert.ok('error' in validatePrompt({ prompt: 'Share details at example@example.org' }));
  assert.ok('error' in validatePrompt({ prompt: ' '.repeat(4000) + 'invalid' }));
  const handler = makeHandler({ reserve: async () => assert.fail('not reserved'), loadJobs: async () => [], recommend: async () => assert.fail('not forwarded') });
  assert.equal((await handler(request('Use this identifier S0123456X'))).status, 400);
  assert.equal((await handler(request('a'.repeat(26000)))).status, 413);
});

test('the handler supplies live jobs and returns only server-resolved links', async () => {
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [job], recommend: async (prompt, context) => {
    assert.equal(prompt, question);
    assert.ok(context.includes(job.title));
    return { answer: 'One role to consider', matches: [{ ref: 'J1', href: 'https://invalid.example/' }], routes: ['jobs'] };
  } });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const body = await response.json();
  assert.equal(body.matches[0].href, `/jobs/${job.id}`);
  assert.equal(body.links[0].href, '/jobs/#assistant');
});

test('a busy day blocks model requests and unavailable jobs need not block other matches', async context => {
  const log = context.mock.method(console, 'error', () => {});
  const capped = makeHandler({ reserve: async () => false, loadJobs: async () => assert.fail('not loaded'), recommend: async () => assert.fail('not forwarded') });
  assert.equal((await capped(request())).status, 429);
  const degraded = makeHandler({ reserve: async () => true, loadJobs: async () => { throw Error('unavailable'); }, recommend: async (_prompt, context) => {
    assert.match(context, /Jobs source unavailable/);
    return { answer: 'Try this course.', matches: [{ ref: 'C1' }, { ref: 'J1' }] };
  } });
  const response = await degraded(request());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).matches.map((match: { type: string }) => match.type), ['Course']);
  assert.equal(log.mock.calls[0].arguments[1].stage, 'jobs_database');
});

test('follow-ups forward validated context and redact identifiers from older replies', async () => {
  const followup = 'Are any of those suitable for a fresh graduate?';
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [job], recommend: async (prompt, _context, _signal, history) => {
    assert.equal(prompt, followup);
    assert.deepEqual(history, [
      { role: 'user', content: question },
      { role: 'assistant', content: 'Consider these jobs. Contact [redacted] for enquiries.' },
    ]);
    return { answer: 'Check the qualification requirements.', routes: ['jobs'] };
  } });
  assert.equal((await handler(request(followup, [{ question, answer: 'Consider these jobs. Contact example@example.org for enquiries.' }]))).status, 200);
});

test('invalid history is rejected before reserving usage or calling the model', async () => {
  const handler = makeHandler({ reserve: async () => assert.fail('not reserved'), loadJobs: async () => [], recommend: async () => assert.fail('not forwarded') });
  assert.equal((await handler(request(question, [{ question: 'Use S0123456X', answer: 'Earlier response' }]))).status, 400);
  assert.equal((await handler(request(question, Array(3).fill({ question, answer: 'Earlier response' })))).status, 400);
  assert.equal((await handler(request(question, [{ question, answer: 'x'.repeat(3001) }]))).status, 400);
});

test('server failures have a support reference without exposing request or upstream details', async context => {
  const log = context.mock.method(console, 'error', () => {});
  const error = async () => { throw new Error('private upstream error detail'); };
  for (const [stage, status, reserve, recommend] of [
    ['usage_database', 503, error, async () => assert.fail('not forwarded')],
    ['generation', 503, async () => true, error],
    ['model_output', 502, async () => true, async () => null],
  ] as const) {
    const handler = makeHandler({ reserve, loadJobs: async () => [], recommend });
    const response = await handler(request());
    assert.equal(response.status, status);
    const body = await response.json();
    assert.match(body.reference, /^[0-9a-f-]{36}$/);
    const details = log.mock.calls.at(-1)?.arguments[1];
    assert.equal(details.reference, body.reference);
    assert.equal(details.stage, stage);
    assert.doesNotMatch(JSON.stringify({ body, details }), /private upstream|counselling referrals/);
  }
});
