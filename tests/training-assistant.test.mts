import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { runInNewContext } from 'node:vm';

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
          async *[Symbol.asyncIterator]() {
            yield { type: 'content_block_delta', delta: { type: 'text_delta', text: reply.text } };
            yield { type: 'message_stop' };
          },
          async finalMessage() { return { stop_reason: reply.stop, content: [{ type: 'text', text: reply.text }] }; },
          abort() {},
        };
      },
    };
  },
});

const { CATALOGUE, buildSystem, courseLine, orderCourses, profileFrom, validateTrainingRequest } = await import('../netlify/lib/training-assistant.mts');
const { makeHandler } = await import('../netlify/functions/training-assistant.mts');
const TODAY = '2026-11-28';
const user = (trainingRequest: string) => ({ trainingRequest });
const trainingScript = readFileSync(new URL('../public/training/training.js', import.meta.url), 'utf8');
const markdownScript = readFileSync(new URL('../public/md.js', import.meta.url), 'utf8');

test('validates one training request and keeps identifiers out', () => {
  assert.deepEqual(validateTrainingRequest(user(' CBT ')), { text: 'CBT' });
  assert.match((validateTrainingRequest({}) as any).error, /what you'd like to learn/);
  assert.match((validateTrainingRequest(user('my NRIC is S1234567D')) as any).error, /NRIC/);
  assert.match((validateTrainingRequest(user('reach me at a@b.co')) as any).error, /email/);
  assert.match((validateTrainingRequest(user('x'.repeat(4001))) as any).error, /4,000/);
  assert.ok('text' in validateTrainingRequest(user('Budget around $500, 3 years in practice')), 'fees and years are not phone numbers');
  assert.ok('error' in validateTrainingRequest(user('2')), 'a stand-alone request needs more detail');
});

test('reads what the person wants to learn', () => {
  const p = profileFrom('Social worker at an FSC, 3 years in. Want trauma work and later supervision. Need PCG funding and CPD.');
  assert.ok(p.approaches.includes('trauma') && p.approaches.includes('supervision'));
  assert.ok(p.professions.includes('social-workers'));
  assert.equal(p.level, 'advanced');
  assert.ok(p.cheap && p.accreditation);
  const q = profileFrom('Counselling student, new to this, want basic skills online');
  assert.equal(q.level, 'foundation');
  assert.ok(q.online && q.professions.includes('counsellors'));
});

test('puts the best-fitting courses first', () => {
  const play = orderCourses(CATALOGUE.courses, 'Psychologist wanting play therapy and Gestalt work with children', TODAY);
  assert.ok(play.slice(0, 4).every(c => /play|gestalt/i.test(c.title + c.approaches.join())), play.slice(0, 4).map(c => c.id).join());
  assert.equal(play.length, CATALOGUE.courses.length, 'every course is still sent');
  const sup = orderCourses(CATALOGUE.courses, 'Experienced social worker, ready to learn clinical supervision', TODAY);
  assert.match(sup[0].id, /supervision/);
});

test('ranks the advanced ACT workshop for advanced online ACT training', () => {
  const [course] = orderCourses(CATALOGUE.courses, 'I want advanced ACT training online', '2026-12-05');
  assert.equal(course.id, 'elephant-act-workshops');
  assert.match(courseLine(course, 0), /level: Foundation and Advanced/);
});

test('ranks the Ex/RP workshop for OCD training and describes both formats', () => {
  for (const approach of ['Ex/RP', 'ERP']) {
    const [course] = orderCourses(CATALOGUE.courses, `I want ${approach} training online`, '2026-12-08');
    assert.equal(course.id, 'icpa-exrp-ocd');
    assert.match(courseLine(course, 0), /format: Online or In person/);
  }
});

test('recognises IATP-C by acronym and keeps the current trauma course in the prompt', () => {
  const request = 'I want IATP-C training';
  assert.ok(profileFrom(request).approaches.includes('trauma-treatment'));
  const courses = orderCourses(CATALOGUE.courses, request, '2026-12-08');
  assert.equal(courses[0].id, 'icpa-iatp-c');
  const system = buildSystem({ courses, today: '2026-12-08' });
  assert.ok(system.includes(courses[0].title));
  assert.doesNotMatch(system, /Child-Centric Practice/i);
});

test('the prompt makes it a seasoned adviser that quotes listed fees, funding and accreditation', () => {
  const asist = CATALOGUE.courses.find(c => c.id === 'sasw-asist')!;
  const line = courseLine(asist, 0);
  assert.match(line, /fees: Employer or self-sponsored \$650; SASW member \$585; After approved PCG claim \$357\.50/);
  assert.match(line, /funding and grants: Professional Capability Grant \(PCG\): For participants employed/);
  assert.match(line, /accreditation: ASIST by LivingWorks/);
  assert.match(courseLine({ ...asist, cpd: '12 CPD hours' }, 0), /CPD: 12 CPD hours/);
  assert.match(line, /funding labels \(check eligibility\):/);
  assert.match(line, /course page: https:\/\/sasw\.org\.sg\/programme\/asist-suicide-first-aid/);
  const s = buildSystem({ courses: CATALOGUE.courses, today: TODAY });
  assert.match(s, /Do not claim to be a clinical supervisor/);
  assert.match(s, /Recommend ONLY courses from the COURSES list/);
  assert.match(s, /include relevant course information in every training response/);
  assert.match(s, /training approval request, include the relevant listed course, provider, link, and known dates and costs/);
  assert.match(s, /Quote fees and grant conditions exactly as listed/);
  assert.match(s, /\*\*\[Course title, Provider\]\(course page URL\)\*\*/);
  assert.match(s, /There is no word-count limit/);
  assert.match(s, /mindline 1771/);
  assert.match(s, /TRAINING CALENDARS/);
  assert.match(s, /SSI Training Management System \(TMS\) is available as a calendar, not an individual course feed/);
  assert.match(line, /listing last checked:/);
  assert.match(s, new RegExp(`COURSES \\(${CATALOGUE.courses.length} courses`));
  assert.match(courseLine({ ...asist, fees: [], fees_note: '' }, 0), /fees: not published/);
  const note = courseLine({ ...asist, fees: [], fees_note: '$120 for members' }, 0);
  assert.match(note, /fee note: \$120 for members/);
  assert.doesNotMatch(note, /fees: not published/);
});

const post = (body: unknown, load?: () => Promise<any>) => makeHandler(load)(new Request('https://site.sg/api/training-assistant', { method: 'POST', body: JSON.stringify(body) }), {} as any);

test('streams long answers and keeps going past each chunk limit', async () => {
  replies = [{ text: 'Start here. '.repeat(400), stop: 'max_tokens' }, { text: 'Next steps.', stop: 'end_turn' }];
  calls = [];
  const res = await post(user('Counsellor wanting CBT, self-sponsored, 42'), async () => CATALOGUE.courses);
  assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await res.text(), 'Start here. '.repeat(400) + 'Next steps.');
  assert.equal(calls.length, 2);
  assert.match(calls[0].system, /Theories and Techniques in Counselling/);
  assert.match(calls[1].messages.at(-1).content, /Continue the previous response exactly/);
});

test('training assistant streams independent answers into one panel and can retry', async () => {
  const elements = new Map<string, any>();
  const element = () => ({ innerHTML: '', value: '', textContent: 'Find courses or draft a request', disabled: false,
    focus() {},
    addEventListener(event: string, handler: () => Promise<void>) { this.events.set(event, handler); },
    events: new Map<string, () => Promise<void>>(),
  });
  const handle = makeHandler(async () => CATALOGUE.courses);
  let interrupt = false;
  const browser = {
    TextDecoder,
    document: { querySelector(selector: string) {
      if (!elements.has(selector)) elements.set(selector, element());
      return elements.get(selector);
    } },
    fetch(path: string, options: RequestInit) {
      if (path === '/api/training/courses') return new Response(null, { status: 503 });
      if (interrupt) return new Response('Partial reply without its completion marker');
      return handle(new Request(`https://site.sg${path}`, options), {} as any);
    },
  };
  runInNewContext(`${markdownScript}\n${trainingScript}`, browser);
  calls = [];
  replies = ['Consider these CBT courses.', 'Here is an ACT course with funding information.']
    .map(text => ({ text, stop: 'end_turn' }));
  const input = elements.get('#trainAsk');
  const button = elements.get('#trainAskBtn');
  const output = elements.get('#trainingOut');
  const send = async (text: string) => { input.value = text; await button.events.get('click')(); };
  await send('I want CBT training');
  assert.equal(button.textContent, 'Find courses or draft a request');
  assert.match(output.innerHTML, /Consider these CBT courses/);
  interrupt = true;
  await send('Find funded ACT courses');
  assert.equal(input.value, 'Find funded ACT courses');
  assert.match(output.innerHTML, /This reply was interrupted/);
  assert.equal(button.disabled, false);
  interrupt = false;
  await send(input.value);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].messages, [{ role: 'user', content: 'I want CBT training' }]);
  assert.deepEqual(calls[1].messages, [{ role: 'user', content: 'Find funded ACT courses' }]);
  assert.match(output.innerHTML, /ACT course with funding information/);
  assert.doesNotMatch(output.innerHTML, /Consider these CBT courses|This reply was interrupted/);
  elements.get('#trainClearBtn').events.get('click')();
  assert.equal(input.value, '');
});

test('refuses bad requests before calling the model', async () => {
  calls = [];
  assert.equal((await post(user('my email is a@b.co'))).status, 400);
  assert.equal((await post({ messages: [{ role: 'user', content: 'CBT courses please' }] })).status, 400);
  assert.equal((await makeHandler()(new Request('https://site.sg/api/training-assistant'), {} as any)).status, 405);
  assert.equal((await post(user('CBT courses please'), async () => { throw new Error('gone'); })).status, 503);
  assert.equal(calls.length, 0);
});
