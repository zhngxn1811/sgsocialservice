import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { checkTmsCourse, fetchTmsCatalogue, tmsCourseId, toTmsCourse } from '../netlify/lib/ssi-tms.mts';
import { classifyStatus, linkTargets, listedTmsIds, runLinkCheck, ssiWithoutTms, unlisted } from '../netlify/lib/training-links.mts';

const data = JSON.parse(readFileSync(new URL('../public/training/courses.json', import.meta.url), 'utf8'));
const ctx: any = {};
const tmsScript = readFileSync(new URL('../public/training/tms-courses.js', import.meta.url), 'utf8');
runInNewContext(tmsScript, { globalThis: ctx });
runInNewContext(readFileSync(new URL('../public/training/training.js', import.meta.url), 'utf8'), { globalThis: ctx, window: undefined });
const T = ctx.SGSSTraining;
const ID = '58105470-773a-454c-b6cc-5d3a07e4e810';
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('homepage adds only SSI courses accepted by the directory and keeps its curated fallback', async () => {
  const course = { title: 'SSI course', url: `https://tms.ssi.gov.sg/student/course/detail/${ID}` };
  const responses = [
    { response: reply({ total: 4, courses: [course, null, { ...course, title: '' }, { ...course, url: 'https://example.test/' }] }), added: 1 },
    { response: reply({}, 503), added: 0 },
  ];
  const curated = data.courses.length;
  const number = new Intl.NumberFormat('en-SG');
  for (const { response, added } of responses) {
    const count = { dataset: { curatedCount: String(curated) }, textContent: number.format(curated) };
    const requests: string[] = [];
    runInNewContext(tmsScript, {
      document: { getElementById: (id: string) => id === 'trainingCount' ? count : null },
      fetch: async (url: string) => { requests.push(url); return response; },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, ['/api/training/tms-courses']);
    assert.equal(count.textContent, number.format(curated + added));
  }
});

test('TMS course page links are recognised', () => {
  assert.equal(tmsCourseId(`https://tms.ssi.gov.sg/student/course/detail/${ID}`), ID);
  assert.equal(tmsCourseId(`https://tms.ssi.gov.sg/course/detail/${ID.toUpperCase()}/00000000-0000-0000-0000-000000000000`), ID);
  assert.equal(tmsCourseId(`http://tms.ssi.gov.sg/student/course/detail/${ID}`), null);
  assert.equal(tmsCourseId(`https://tms.ssi.gov.sg.evil.test/student/course/detail/${ID}`), null);
  assert.equal(tmsCourseId('https://www.ncss.gov.sg/programmes/training-development/'), null);
});

test('SSI listings link to their TMS course pages', () => {
  const ssi = data.courses.filter((c: any) => c.provider_type === 'ssi');
  const linked = ssi.filter((c: any) => tmsCourseId(c.url));
  assert.ok(linked.length >= 7, 'most SSI listings point at the TMS');
  assert.equal(new Set(linked.map((c: any) => tmsCourseId(c.url))).size, linked.length, 'no two listings share a TMS course');
  assert.deepEqual(ssiWithoutTms(data).map(c => c.key).sort(), ssi.filter((c: any) => !tmsCourseId(c.url)).map((c: any) => c.id).sort());
  assert.ok(listedTmsIds(data).has(ID));
});

test('TMS courses are read page by page, with intakes in Singapore time', async () => {
  const item = (n: number) => ({ id: `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`, courseName: `Course ${n}`, courseCode: `SST${n}`, courseCategory: 'Family', courseType: 'Asynch E-learning', intakeStatus: n === 1 ? 22 : 21, studentCourseIntakeTimes: n === 1 ? [{ courseIntakeStartTime: '2027-02-17T16:00:00+00:00' }, { courseIntakeStartTime: '2026-01-01T00:00:00+00:00' }] : [] });
  const pages: number[] = [];
  const courses = await fetchTmsCatalogue('2026-12-01', (async (_url: any, init: any) => {
    const { pageIndex } = JSON.parse(init.body);
    pages.push(pageIndex);
    const all = Array.from({ length: 60 }, (_, i) => item(i + 1));
    return reply({ data: { items: all.slice((pageIndex - 1) * 50, pageIndex * 50), totalItemsCount: 60 } });
  }) as any);
  assert.deepEqual(pages, [1, 2]);
  assert.equal(courses.length, 60);
  const first = courses.find(c => c.code === 'SST1')!;
  assert.equal(first.next_intake, '2027-02-18');
  assert.equal(first.open, true);
  assert.equal(first.url, 'https://tms.ssi.gov.sg/student/course/detail/00000000-0000-0000-0000-000000000001');
  assert.equal(toTmsCourse({ id: 'not-a-guid', courseName: 'x' }, '2026-12-01'), null);
  await assert.rejects(fetchTmsCatalogue('2026-12-01', (async () => reply({}, 500)) as any));
});

test('unpublished TMS courses are reported as missing', async () => {
  assert.deepEqual(await checkTmsCourse(ID, (async () => reply({ data: { id: ID, courseName: 'MI' } })) as any), { state: 'ok', title: 'MI' });
  assert.deepEqual(await checkTmsCourse(ID, (async () => reply({ validateKey: 'publish-validation', code: 200, status: 1800, message: 'CourseCatalogue', errorCode: 1004 })) as any), { state: 'missing' });
  assert.deepEqual(await checkTmsCourse(ID, (async () => reply({}, 503)) as any), { state: null });
  assert.deepEqual(await checkTmsCourse(ID, (async () => { throw new Error('offline'); }) as any), { state: null });
});

test('link checks sort links into working, not working and unverified', async () => {
  assert.equal(classifyStatus(200).state, 'ok');
  assert.equal(classifyStatus(404).state, 'broken');
  assert.equal(classifyStatus(410).state, 'broken');
  assert.equal(classifyStatus(503).state, 'broken');
  assert.equal(classifyStatus(403).state, 'unverified');
  assert.equal(classifyStatus(null).state, 'unverified');

  const targets = linkTargets({
    courses: [
      { id: 'a', title: 'A', provider: 'SSI', provider_type: 'ssi', url: `https://tms.ssi.gov.sg/student/course/detail/${ID}` },
      { id: 'b', title: 'B', provider: 'SASW', provider_type: 'association', url: 'https://example.test/b' },
      { id: 'c', title: 'C', provider: 'NUS', provider_type: 'university', url: 'https://example.test/c' },
    ],
    calendars: [{ name: 'Cal', url: 'https://example.test/cal' }],
  });
  assert.equal(targets.length, 4);
  const pages: string[] = [];
  const deps = {
    checkTms: async () => ({ state: 'missing' as const }),
    checkPage: async (url: string) => { pages.push(url); return url.endsWith('/b') ? 404 : url.endsWith('/c') ? 403 : 200; },
    now: () => new Date('2026-12-01T00:00:00Z'),
  };
  const first = await runLinkCheck(targets, null, deps);
  assert.ok(!pages.some(u => u.includes('tms.ssi.gov.sg')), 'TMS pages are checked through the TMS, not fetched');
  assert.deepEqual(first.map(r => r.state), ['broken', 'broken', 'unverified', 'ok']);
  assert.equal(first[0].detail, "No longer published on SSI's TMS");
  const later = await runLinkCheck(targets, { checked_at: '', results: first, ssi_without_tms: [], tms_courses: 1 }, { ...deps, now: () => new Date('2026-12-02T00:00:00Z') });
  assert.equal(later[1].failing_since, '2026-12-01T00:00:00.000Z', 'keeps the date a link first failed');
  assert.equal(later[3].failing_since, null);
});

test('only courses not already in the directory are offered', () => {
  const c = (id: string, next: string | null) => ({ id, code: '', title: id, category: '', type: '', next_intake: next, open: false, url: `https://tms.ssi.gov.sg/student/course/detail/${id}` });
  const list = unlisted({ updated: '', courses: [c(ID, null), c('x', '2026-11-01'), c('y', '2027-01-05')] }, '2026-12-01', listedTmsIds(data));
  assert.deepEqual(list.map(x => x.id), ['x', 'y']);
  assert.equal(list[0].next_intake, null, 'past intakes are dropped');
});

test('TMS courses join the main list, search, filters and sorts, with a simpler card', () => {
  const tax = data.taxonomy, today = '2026-12-01';
  const raw = [
    { id: '1', title: 'Family Violence <b>', code: 'SST1', category: 'Family', type: 'Facilitated Classroom Training', next_intake: null, open: false, url: 'https://tms.ssi.gov.sg/student/course/detail/1' },
    { id: '2', title: 'Youth Vaping', code: 'SST2', category: 'Children & Youth', type: 'Asynch E-learning', next_intake: '2027-01-02', open: true, url: 'https://tms.ssi.gov.sg/student/course/detail/2' },
    { id: '3', title: 'Trauma-Informed Care', code: 'SST3', category: 'Disability', type: 'Blended (Asynch E-learning and Classroom)', next_intake: '2026-11-20', open: false, url: 'https://tms.ssi.gov.sg/student/course/detail/3' },
  ];
  const tms = raw.map(c => T.fromTms(c, today));
  assert.deepEqual(tms.map((c: any) => c.format), ['in-person', 'online', 'blended']);
  assert.ok(tms[0].approaches.includes('family') && tms[2].approaches.includes('trauma'));
  assert.equal(tms[2].next_date, null, 'past intakes are dropped');
  const all = [...data.courses, ...tms];
  const ids = (f: any) => Array.from(T.filterCourses(all, f, today), (c: any) => c.id);
  assert.deepEqual(ids({ q: 'vaping' }), ['tms-2']);
  assert.deepEqual(ids({ q: 'SST3' }), ['tms-3']);
  assert.ok(ids({ provider: ['ssi'] }).includes('tms-1'));
  assert.ok(ids({ approach: ['trauma'] }).includes('tms-3'));
  assert.ok(!ids({ profession: ['social-workers'] }).some((id: string) => id.startsWith('tms-')), 'the TMS does not say who a course is for');
  assert.ok(ids({ upcoming: true }).includes('tms-2'));
  for (const sort of ['upcoming', 'title', 'provider', 'level', 'fee']) assert.equal(T.sortCourses(all, sort, today).length, all.length);
  const html = T.card(tms[0], tax, today);
  assert.match(html, /href="https:\/\/tms\.ssi\.gov\.sg\/student\/course\/detail\/1"/);
  assert.match(html, /View on TMS/);
  assert.doesNotMatch(html, /<b>/);
  assert.equal(T.card({ ...tms[0], url: 'https://evil.test/' }, tax, today), '');
  assert.match(T.card(tms[1], tax, today), /Open for application/);
  assert.match(T.card(tms[1], tax, today), /2 Jan 2027/);
});
