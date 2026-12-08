import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import type { PublicJob } from '../netlify/lib/jobs.mts';

let replies: { text: string; stop: string }[] = [];
let calls: any[] = [];
mock.module('@anthropic-ai/sdk', {
  defaultExport: class {
    messages = {
      stream(params: any) {
        calls.push(structuredClone(params));
        const reply = replies.shift();
        assert.ok(reply, 'must stop requesting after the answer completes');
        return {
          async *[Symbol.asyncIterator]() { yield { type: 'content_block_delta', delta: { type: 'text_delta', text: reply.text } }; },
          async finalMessage() { return { stop_reason: reply.stop, content: [{ type: 'text', text: reply.text }] }; },
          abort() {},
        };
      },
    };
  },
});

const { SERVICES, buildSystem, needsFrom, serviceLine, validateMessages } = await import('../netlify/lib/hub-assistant.mts');
const { CATALOGUE } = await import('../netlify/lib/training-assistant.mts');
const { makeHandler } = await import('../netlify/functions/hub-assistant.mts');

const TODAY = '2026-12-01';
const j = (o: Partial<PublicJob>): PublicJob => ({
  id: 'x', title: 'Job', org: 'Org', org_type: 'social-community', location: 'Singapore', employment_type: 'Full Time',
  salary_min: null, salary_max: null, salary_type: '', summary: '', qualification: 'bachelors', min_years: 2, fresh_grad: false,
  nature: [], skills: [], apply_url: 'https://www.mycareersfuture.gov.sg/job/x', source_name: 'MyCareersFuture', posted_at: '2026-11-20', closes_at: '2026-12-20', ...o,
});
const JOBS = [
  j({ id: 'youth-counsellor', title: 'Counsellor (Youth)', nature: ['counselling', 'youth-work'], min_years: 0, fresh_grad: true }),
  j({ id: 'senior-sw', title: 'Senior Social Worker', nature: ['social-work'], min_years: 5 }),
];
const user = (content: string) => ({ messages: [{ role: 'user', content }] });
const data = (o = {}) => ({ services: SERVICES, jobs: JOBS, employers: [], courses: CATALOGUE.courses, ...o });

test('checks the conversation and keeps identifiers out', () => {
  assert.ok('messages' in validateMessages(user('Where can I refer a caregiver with burnout?')));
  assert.match((validateMessages({}) as any).error, /services for a case, a job, or training/);
  assert.match((validateMessages(user('client NRIC S1234567D')) as any).error, /NRIC/);
  assert.match((validateMessages(user('call 9123 4567')) as any).error, /phone/);
  assert.match((validateMessages(user('a@b.co')) as any).error, /email/);
  assert.ok('messages' in validateMessages(user('Budget $500, 3 years in practice')), 'fees and years are not phone numbers');
  assert.match((validateMessages({ messages: [{ role: 'assistant', content: 'hi' }] }) as any).error, /list of messages/);
});

test('works out which area the person needs, latest message first', () => {
  assert.deepEqual(needsFrom(user('My client is a youth with self-harm, who can I refer to?').messages), ['services']);
  assert.deepEqual(needsFrom(user('Any counselling jobs for fresh grads?').messages), ['jobs']);
  assert.deepEqual(needsFrom(user('Looking for CBT courses with PCG funding').messages), ['training']);
  const mixed = needsFrom([
    { role: 'user', content: 'Any counselling jobs for fresh grads?' },
    { role: 'assistant', content: 'Here are some.' },
    { role: 'user', content: 'What courses would make me stronger for these?' },
  ]);
  assert.deepEqual(mixed, ['training', 'jobs']);
});

test('the prompt carries all three knowledge bases and all three sets of instructions', () => {
  const s = buildSystem({ data: data(), messages: user('Counselling jobs for fresh grads?').messages, today: TODAY, base: 'https://site.sg' });
  // the three roles
  assert.match(s, /REFERRALS\. Act as an experienced senior social worker/);
  assert.match(s, /recruitment consultant with 30 years of experience/);
  assert.match(s, /senior clinical supervisor and professional development adviser with 30 years of experience/);
  // the three data sets
  assert.match(s, new RegExp(`DIRECTORY \\(${SERVICES.length} services`));
  assert.match(s, /JOBS \(2 of 2 open roles/);
  assert.match(s, /Counsellor \(Youth\).*job page: https:\/\/site\.sg\/jobs\/youth-counsellor/);
  assert.match(s, new RegExp(`COURSES \\(${CATALOGUE.courses.length} courses`));
  assert.match(s, /TRAINING CALENDARS/);
  assert.match(s, /Samaritans of Singapore \(SOS\).*phone: 1767 \| 24h/);
  // the key rules from each assistant
  assert.match(s, /## Risk first/);
  assert.match(s, /## Gaps/);
  assert.match(s, /## Also hiring on their own sites/);
  assert.match(s, /Quote fees and grant conditions exactly as listed/);
  assert.match(s, /Never guess or construct a URL/);
  assert.match(s, /There is no word-count limit/);
  assert.match(s, /Today is 2026-12-01/);
  // a jobs question puts the jobs list first
  assert.ok(s.indexOf('\nJOBS (') < s.indexOf('\nDIRECTORY (') && s.indexOf('\nJOBS (') < s.indexOf('\nCOURSES ('));
});

test('a case question puts the directory first; a broken jobs database is handled', () => {
  const s = buildSystem({ data: data({ jobs: [], jobsAvailable: false }), messages: user('Client with dementia, caregiver stress. Who can I refer to?').messages, today: TODAY, base: 'https://site.sg' });
  assert.ok(s.indexOf('\nDIRECTORY (') < s.indexOf('\nJOBS ('));
  assert.match(s, /jobs board couldn't be read just now/);
  const sos = SERVICES.find(x => x.id === 'sos')!;
  assert.match(serviceLine(sos), /other contact: WhatsApp/);
});

const post = (body: unknown, load?: (t: string) => Promise<PublicJob[]>) =>
  makeHandler(load)(new Request('https://site.sg/api/hub-assistant', { method: 'POST', body: JSON.stringify(body) }), {} as any);

test('streams long answers and keeps going past each chunk limit', async () => {
  replies = [{ text: 'Strongest matches. '.repeat(300), stop: 'max_tokens' }, { text: 'Next steps.', stop: 'end_turn' }];
  calls = [];
  const res = await post(user('Fresh grad counsellor looking for youth jobs and courses'), async () => JOBS);
  assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await res.text(), 'Strongest matches. '.repeat(300) + 'Next steps.');
  assert.equal(calls.length, 2);
  assert.match(calls[0].system, /Counsellor \(Youth\)/);
  assert.match(calls[0].system, /DIRECTORY \(/);
  assert.match(calls[1].messages.at(-1).content, /Continue the previous response exactly/);
});

test('still answers when the jobs database is down', async () => {
  replies = [{ text: 'Refer to…', stop: 'end_turn' }];
  calls = [];
  const res = await post(user('Where can I refer a youth who is self-harming?'), async () => { throw new Error('db down'); });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'Refer to…');
  assert.match(calls[0].system, /couldn't be read just now/);
});

test('refuses bad requests before calling the model', async () => {
  calls = [];
  assert.equal((await post(user('email me a@b.co'), async () => JOBS)).status, 400);
  assert.equal((await makeHandler(async () => JOBS)(new Request('https://site.sg/api/hub-assistant'), {} as any)).status, 405);
  assert.equal(calls.length, 0);
});
