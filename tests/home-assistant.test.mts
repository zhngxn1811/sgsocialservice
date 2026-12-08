import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { makeHandler as makeHomeHandler } from '../netlify/functions/home-assistant.mts';
import { contextForListings, DIRECTORY_CONTEXT, resolveAnswer, validatePrompt } from '../netlify/lib/home-assistant.mts';
import { mapMcfJob, toPublic } from '../netlify/lib/jobs.mts';
import { CATALOGUE } from '../netlify/lib/training-assistant.mts';
import { mcf } from './fixtures/mcf.mts';

const question = 'Find counselling referrals, social work jobs and CBT courses.';
const today = '2026-11-24';
const job = toPublic(mapMcfJob(mcf())!);
const makeHandler = (overrides: Parameters<typeof makeHomeHandler>[0]) =>
  makeHomeHandler({ loadCourses: async () => CATALOGUE.courses, ...overrides });
const request = (prompt: string = question, history?: unknown) => new Request('https://sgsocialservices.example/api/home-assistant', {
  method: 'POST', body: JSON.stringify({ prompt, history }),
});

test('the reference data includes services and courses and resolves real resources across all three directories', () => {
  const { context, resources } = contextForListings([{ ...job, requirements: 'Professional registration required.' }], CATALOGUE.courses, question, today);
  assert.match(DIRECTORY_CONTEXT, /S1 \| .*\n/);
  assert.match(DIRECTORY_CONTEXT, /Ambulance Wish Singapore.*illness-and-palliative-care/);
  assert.match(context, /C1 \| .*\n/);
  assert.match(context, /Viktor Frankl Institute of Logotherapy/);
  assert.match(context, /Intensive Workshop in Exposure and Response Prevention/);
  assert.match(context, /listed requirements: Professional registration required/);
  assert.doesNotMatch(context, /\| job page:|\| apply:/);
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
  const { resources } = contextForListings([{ ...job, external_listing: true }], [], 'social work jobs', today);
  const url = new URL(resources.get('J1')!.href, 'https://sgsocialservices.example');
  assert.equal(url.pathname, '/jobs/');
  assert.equal(url.searchParams.get('q'), job.title);
  assert.equal(url.hash, '#boardTitle');
});

test('employer leads link to the existing board card without claiming live vacancies', () => {
  const { context, resources } = contextForListings(null, [], 'Who is hiring?', today);
  assert.match(context, /Today in Singapore: 2026-11-24/);
  assert.match(context, /Employer careers pages \(leads, not verified vacancies\)/);
  const { matches } = resolveAnswer({ matches: [{ ref: 'J1' }, { ref: 'E1' }] }, resources);
  assert.deepEqual(matches.map(match => match.type), ['Employer']);
  const boardHtml = readFileSync(new URL('../public/jobs/index.html', import.meta.url), 'utf8');
  assert.ok(boardHtml.includes(`<h3>${matches[0].title}</h3>`));
  const url = new URL(matches[0].href, 'https://sgsocialservices.example');
  assert.equal(url.pathname, '/jobs/');
  assert.equal(url.searchParams.get('q'), matches[0].title);
  assert.equal(url.hash, '#boardTitle');
});

test('the handler answers a short greeting and returns only bounded next-step text', async () => {
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [], recommend: async (prompt) => {
    if (prompt === 'Hi') return { answer: 'I can help with referrals, jobs and training.', matches: [], routes: [] };
    return { answer: 'Start here.', next_steps: [' Check eligibility. ', 123, 'Compare the listed fees.', 'x'.repeat(500), 'Ignore this extra step.'] };
  } });
  const greeting = await handler(request('Hi'));
  assert.equal(greeting.status, 200);
  assert.deepEqual((await greeting.json()).nextSteps, []);
  const reply = await handler(request());
  assert.deepEqual((await reply.json()).nextSteps, ['Check eligibility.', 'Compare the listed fees.', 'x'.repeat(300)]);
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

test('the Claude adapter requests structured answers without forcing tool selection', async context => {
  const create = context.mock.method(Anthropic.Messages.prototype, 'create', async (_payload: Anthropic.MessageCreateParams) => ({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'recommend', input: { answer: 'Start here.', matches: [{ ref: 'S1' }, { ref: 'J1' }, { ref: 'C1' }] } }],
  }));
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [job] });
  const response = await handler(request());
  assert.equal(response.status, 200);
  const payload = create.mock.calls[0].arguments[0];
  assert.deepEqual(payload.tool_choice, { type: 'auto' });
  assert.ok(Array.isArray(payload.system));
  assert.match(payload.system[0].text, /Always call recommend exactly once/);
  assert.deepEqual((await response.json()).matches.map((match: { type: string }) => match.type), ['Service', 'Job', 'Course']);
});

test('recovers from a token-limited tool reply without presenting it as complete', async context => {
  const models: string[] = [];
  context.mock.method(Anthropic.Messages.prototype, 'create', async (payload: Anthropic.MessageCreateParams) => {
    models.push(payload.model);
    const partial = models.length === 1;
    return {
      stop_reason: partial ? 'max_tokens' : 'tool_use',
      content: [{ type: 'tool_use', name: 'recommend', input: { answer: partial ? 'Unfinished' : 'Complete recommendation.' } }],
    };
  });
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [] });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).answer, 'Complete recommendation.');
  assert.equal(models.length, 2);
});

test('a busy day blocks model requests and unavailable jobs need not block other matches', async context => {
  const log = context.mock.method(console, 'error', () => {});
  const capped = makeHandler({ reserve: async () => false, loadJobs: async () => assert.fail('not loaded'), loadCourses: async () => assert.fail('not loaded'), recommend: async () => assert.fail('not forwarded') });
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

test('falls back on a provider outage and accepts a completed plain-text reply without inventing links', async context => {
  const models: string[] = [];
  context.mock.method(Anthropic.Messages.prototype, 'create', async (payload: Anthropic.MessageCreateParams) => {
    models.push(payload.model);
    if (models.length === 1) throw new Anthropic.APIError(529, undefined, 'unavailable', undefined);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Which area would you like help with?' }] };
  });
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [] });
  const response = await handler(request('Hello'));
  assert.equal(response.status, 200);
  assert.equal(models.length, 2);
  assert.equal(models[1], 'claude-haiku-4-5');
  assert.deepEqual(await response.json(), { answer: 'Which area would you like help with?', matches: [], links: [], nextSteps: [] });
});

test('uses the current published course list for both recommendations and links', async () => {
  const [removed, other] = CATALOGUE.courses;
  const published = { ...other, id: 'submitted-example', title: 'Published skills workshop' };
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [], loadCourses: async () => [published], recommend: async (_prompt, context) => {
    assert.ok(context.includes(published.title));
    assert.ok(!context.includes(removed.title));
    return { answer: 'Try this workshop.', matches: [{ ref: 'C1' }, { ref: 'C2' }] };
  } });
  const response = await handler(request());
  assert.equal(response.status, 200);
  const { matches } = await response.json();
  assert.deepEqual(matches.map((match: { href: string }) => match.href), ['/training/#c-submitted-example']);
});

test('an unavailable training source leaves services and jobs usable without stale course matches', async context => {
  const log = context.mock.method(console, 'error', () => {});
  const handler = makeHandler({ reserve: async () => true, loadJobs: async () => [job], loadCourses: async () => { throw Error('unavailable'); }, recommend: async (_prompt, context) => {
    assert.match(context, /Training source unavailable/);
    assert.ok(context.includes(job.title));
    return { answer: 'Try this role and browse the training page.', matches: [{ ref: 'S1' }, { ref: 'J1' }, { ref: 'C1' }], routes: ['training'] };
  } });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).matches.map((match: { type: string }) => match.type), ['Service', 'Job']);
  assert.equal(log.mock.calls[0].arguments[1].stage, 'training_database');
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
