import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const data = JSON.parse(readFileSync(new URL('../public/training/courses.json', import.meta.url), 'utf8'));
const ctx: any = {};
runInNewContext(readFileSync(new URL('../public/training/training.js', import.meta.url), 'utf8'), { globalThis: ctx, window: undefined });
const T = ctx.SGSSTraining;
const TODAY = '2026-11-28';

test('the catalogue links to the SSI training calendar without listing individual TMS courses', () => {
  assert.ok(data.courses.some((course: { provider_type: string }) => course.provider_type === 'ssi'));
  const tmsCalendars = data.calendars.filter((calendar: { url: string }) => new URL(calendar.url).hostname === 'tms.ssi.gov.sg');
  assert.deepEqual(tmsCalendars.map((calendar: { name: string; url: string }) => ({ name: calendar.name, url: calendar.url })), [
    { name: 'NCSS Social Service Institute', url: 'https://tms.ssi.gov.sg/' },
  ]);
  for (const listing of data.courses) {
    assert.notEqual(new URL(listing.url).hostname, 'tms.ssi.gov.sg');
  }
});

test('every course is complete and uses the agreed labels', () => {
  const tax = data.taxonomy;
  const ids = (k: string) => new Set(tax[k].map((o: any) => o.id));
  const seen = new Set<string>();
  assert.ok(data.courses.length >= 40);
  for (const c of data.courses) {
    const where = `course ${c.id}`;
    assert.match(c.id, /^[a-z0-9-]+$/, where);
    assert.ok(!seen.has(c.id), `${where} appears twice`); seen.add(c.id);
    for (const k of ['title', 'provider', 'summary', 'next_run']) assert.ok(c[k]?.trim(), `${where} needs ${k}`);
    assert.match(c.url, /^https:\/\//, `${where} needs an https link`);
    assert.ok(c.approaches.length && c.approaches.every((a: string) => ids('approaches').has(a)), `${where} approaches`);
    assert.ok(c.professions.length && c.professions.every((a: string) => ids('professions').has(a)), `${where} professions`);
    assert.ok(c.funding.every((a: string) => ids('funding').has(a)), `${where} funding`);
    assert.ok(ids('levels').has(c.level) && ids('formats').has(c.format) && ids('providers').has(c.provider_type), `${where} level/format/provider`);
    assert.ok((c.additional_levels ?? []).every((level: string) => level !== c.level && ids('levels').has(level)), `${where} additional levels`);
    assert.ok((c.additional_formats ?? []).every((format: string) => format !== c.format && ids('formats').has(format)), `${where} additional formats`);
    assert.ok(c.next_date === null || /^\d{4}-\d{2}-\d{2}$/.test(c.next_date), `${where} next_date`);
    assert.match(c.checked, /^\d{4}-\d{2}-\d{2}$/, `${where} checked`);
    assert.ok(Array.isArray(c.fees) && c.fees.every((f: any) => f.label?.trim() && f.amount?.trim()), `${where} fees need a label and amount`);
    assert.ok(c.fees.length || c.fees_note.trim(), `${where} needs fees, or a note saying where to find them`);
    assert.ok(!/\$\s?\d/.test(`${c.summary} ${c.next_run} ${c.duration}`), `${where} keeps fees in the fees list, not the text`);
    assert.ok(c.accreditation.every((a: string) => typeof a === 'string' && a.trim()), `${where} accreditation`);
    assert.ok(c.grants.every((g: any) => g.name?.trim() && g.detail?.trim()), `${where} grants need a name and who qualifies`);
    if (c.grants.length) assert.ok(c.funding.length, `${where} has grants but no funding filter tags`);
    assert.ok(c.course_code === '' || /^TGS-\d{10}$/.test(c.course_code), `${where} course code`);
  }
  for (const cal of data.calendars) assert.match(cal.url, /^https:\/\//);
});

test('filters combine the way people expect', () => {
  const all = data.courses;
  const ids = (f: object) => Array.from(T.filterCourses(all, f, TODAY), (c: any) => c.id);
  assert.ok(ids({ approach: ['supervision'] }).includes('sasw-supervision-basic'));
  assert.ok(ids({ approach: ['play-therapy'], profession: ['psychologists'] }).every((id: string) => /play|gestalt/.test(id)));
  assert.deepEqual(ids({ provider: ['healthcare'] }).sort(), ['kkh-tf-cbt', 'sgh-essential-counselling', 'sgh-grief-sensitivity', 'sgh-sfbt-part-1']);
  assert.ok(ids({ upcoming: true }).every((id: string) => all.find((c: any) => c.id === id).next_date >= TODAY));
  assert.ok(ids({ q: 'TGS-2020500644' }).includes('ssi-counselling-skills-intro'));
  assert.ok(ids({ q: 'micro-counselling' }).includes('suss-micro-skills'), 'searches the summary and title');
  assert.equal(ids({ approach: ['cbt'], level: ['qualification'], funding: ['pcg'] }).length, 0);
});

test('therapy approaches include the new modalities and can be combined with other filters', () => {
  const therapyIds = new Set(data.taxonomy.approaches.filter((option: any) => option.therapy).map((option: any) => option.id));
  for (const approach of ['narrative-therapy', 'solution-focused', 'choice-reality', 'schema-therapy', 'cbt', 'dbt', 'ifs', 'emotion-focused', 'emotionally-focused', 'attachment', 'couples-work', 'grief', 'existential-therapy']) {
    assert.ok(therapyIds.has(approach), `${approach} is a therapy checkbox`);
    assert.ok(data.courses.some((course: any) => course.approaches.includes(approach)), `${approach} is used`);
  }
  const ids = Array.from(T.filterCourses(data.courses, { approach: ['narrative-therapy', 'solution-focused'], level: ['foundation'] }, TODAY), (course: any) => course.id);
  assert.deepEqual(ids.sort(), ['sgh-sfbt-part-1', 'suss-cou204']);
  const module = data.courses.find((course: any) => course.id === 'suss-cou204');
  assert.match(T.card(module, data.taxonomy, TODAY), /<span class="tag">Assessment and case formulation<\/span>/);
});

test('ACT listings are discoverable by approach, level and confirmed dates', () => {
  const elephant = 'elephant-act-workshops';
  const ahd = 'ahd-act-adults';
  const matches = (filters: object) => Array.from(T.filterCourses(data.courses, { approach: ['act'], ...filters }, '2026-12-05'), (course: any) => course.id).sort();
  assert.ok(data.taxonomy.approaches.find((option: any) => option.id === 'act')?.therapy);
  assert.deepEqual(matches({ level: ['foundation'] }), [ahd, elephant]);
  assert.deepEqual(matches({ level: ['advanced'], format: ['online'] }), [elephant]);
  assert.deepEqual(matches({ approach: ['mindfulness'], upcoming: true }), [ahd]);
  assert.deepEqual(matches({ upcoming: true }), [ahd]);
  const workshops = data.courses.find((course: any) => course.id === elephant);
  assert.equal(T.lowestFee(workshops), Infinity);
  const card = T.card(workshops, data.taxonomy, '2026-12-05');
  assert.match(card, /Foundation and Advanced/);
  assert.match(card, /November 2026 fees for reference/);
  assert.match(card, /14 CPD hours .* and 7 for Workshop 2/);
});

test('next run first puts confirmed dates at the top, soonest first', () => {
  const sorted = Array.from(T.sortCourses(data.courses, 'upcoming', TODAY), (c: any) => c.next_date);
  const dated = sorted.filter(Boolean) as string[];
  assert.deepEqual(sorted.slice(0, dated.length), [...dated].sort());
  assert.ok(sorted.slice(dated.length).every((d: any) => d === null));
  const past = { ...data.courses[0], next_date: '2026-01-01' };
  assert.equal(T.isUpcoming(past, TODAY), false, 'a past date is not upcoming');
});

test('trauma courses are discoverable without treating private hypnotherapy training as professional accreditation', () => {
  const matches = (filters: object) => Array.from(T.filterCourses(data.courses, filters, TODAY), (course: any) => course.id);
  assert.deepEqual(matches({ approach: ['emdr'] }), ['emdr-singapore-basic-training', 'icpa-iatp-c']);
  assert.deepEqual(matches({ approach: ['tf-cbt'], profession: ['social-workers'] }), ['kkh-tf-cbt']);
  assert.equal(matches({ approach: ['hypnotherapy'] }).length, 2);
  assert.deepEqual(matches({ approach: ['hypnotherapy'], accredited: true }), []);
  assert.deepEqual(matches({ approach: ['hypnotherapy'], upcoming: true }), ['redefine-wellness-hypnotherapy', 'sch-icchp-clinical-hypnotherapy']);
  assert.ok(matches({ approach: ['trauma'], level: ['foundation'], funding: ['pcg'], upcoming: true }).includes('sasw-trauma-informed'));
  const emdr = data.courses.find((course: any) => course.id === 'emdr-singapore-basic-training');
  assert.match(T.card(emdr, data.taxonomy, TODAY), /href="https:\/\/emdr\.sg\/eligibility-requirements\/"[^>]*>Check eligibility requirements/);
  assert.doesNotMatch(T.card({ ...emdr, eligibility_url: 'javascript:alert(1)' }, data.taxonomy, TODAY), /javascript:/);
  const hypnotherapy = data.courses.find((course: any) => course.id === 'redefine-wellness-hypnotherapy');
  assert.equal(T.lowestFee(hypnotherapy), Infinity, 'historical fees do not affect current fee sorting');
});

test('ICPA workshops are discoverable by category and by either delivery format', () => {
  for (const [approach, id] of [['emdr', 'icpa-iatp-c'], ['ocd-intervention', 'icpa-exrp-ocd']]) {
    for (const format of ['online', 'in-person']) {
      const results = T.filterCourses(data.courses, { approach: [approach], format: [format], upcoming: true }, '2026-12-07');
      assert.deepEqual(Array.from(results, (course: any) => course.id), [id]);
      assert.match(T.card(results[0], data.taxonomy, TODAY), /Online or In person/);
    }
  }
  const workshop = data.courses.find((course: any) => course.id === 'icpa-exrp-ocd');
  assert.match(T.card(workshop, data.taxonomy, TODAY), /<span class="tag">OCD intervention<\/span>/);
});

test('the new EFT and couples courses appear under the right approaches', () => {
  const today = '2026-12-10';
  const matching = (filters: object) => Array.from(T.filterCourses(data.courses, filters, today), (course: any) => course.id);
  assert.ok(matching({ approach: ['emotion-focused'], upcoming: true }).includes('caper-eft-level-2-self-other'));
  assert.ok(matching({ approach: ['emotion-focused'], upcoming: true }).includes('caper-eft-level-2-self-self'));
  assert.ok(matching({ approach: ['emotionally-focused'] }).includes('suss-cou550'));
  assert.ok(!matching({ approach: ['emotion-focused'] }).includes('suss-cet339'));
  assert.equal(matching({ q: 'CET339' }).length, 1);
  assert.deepEqual(matching({ approach: ['gottman'], q: 'Willow', upcoming: true }), ['willow-gottman-level-1', 'willow-gottman-level-2']);
  assert.ok(matching({ approach: ['gottman'], q: 'CET336' }).includes('suss-cet336'));
  assert.ok(matching({ approach: ['couples-work'], q: 'discernment' }).includes('suss-cou306'));
  const selfSelf = data.courses.find((course: any) => course.id === 'caper-eft-level-2-self-self');
  assert.match(T.card(selfSelf, data.taxonomy, today), /16 December 2026/);
});

test('fees, accreditation and grants show on the card, with a fee sort and accreditation filter', () => {
  const asist = data.courses.find((x: any) => x.id === 'sasw-asist');
  const html = T.card(asist, data.taxonomy, TODAY);
  assert.match(html, /<dt>After approved PCG claim<\/dt><dd>\$357\.50<\/dd>/);
  assert.match(html, /Funding and grants \(2\)/);
  assert.match(html, /<li>ASIST by LivingWorks/);
  assert.equal(T.lowestFee(asist), 357.5);
  assert.equal(T.lowestFee({ fees: [{ label: 'Fee', amount: 'Free' }] }), 0);
  assert.equal(T.lowestFee({ fees: [] }), Infinity);
  assert.equal(T.lowestFee({ fees: [{ label: 'x', amount: '$1,035.50 to $2,071' }] }), 1035.5);
  const byFee = Array.from(T.sortCourses(data.courses, 'fee', TODAY), (c: any) => T.lowestFee(c));
  assert.deepEqual(byFee, [...byFee].sort((a, b) => a - b));
  assert.equal(byFee[0], 0, 'free courses come first');
  const acc = Array.from(T.filterCourses(data.courses, { accredited: true }, TODAY), (c: any) => c.id);
  assert.ok(acc.includes('ccc-gdip-counselling') && acc.includes('nie-group-supervision-cp') && !acc.includes('sasw-ethics'));
  const subsidised = Array.from(T.filterCourses(data.courses, { funding: ['mces'] }, TODAY), (c: any) => c.id);
  assert.ok(subsidised.includes('nus-cbt-foundations-youth') && subsidised.includes('suss-narrative-family'));
  assert.ok(!subsidised.includes('nus-cbt-foundations-adults'));
  const oxford = data.courses.find((course: any) => course.id === 'oxford-existential-therapies');
  assert.match(T.card(oxford, data.taxonomy, TODAY), /£430/);
  assert.equal(T.lowestFee(oxford), Infinity, 'a GBP fee is not sorted alongside unconverted SGD fees');
});

test('the VFIL pathway is discoverable without a confirmed date or listed fee', () => {
  const course = data.courses.find((entry: any) => entry.id === 'vfil-logotherapy-certification');
  for (const approach of ['existential-therapy', 'meaning-centred-work']) {
    for (const level of ['foundation', 'intermediate', 'advanced']) {
      assert.ok(T.filterCourses(data.courses, { approach: [approach], level: [level], format: ['online'] }, TODAY).includes(course));
    }
  }
  assert.ok(T.filterCourses(data.courses, { q: 'pastoral workers' }, TODAY).includes(course));
  assert.ok(!T.filterCourses(data.courses, { upcoming: true }, TODAY).includes(course));
  assert.equal(T.lowestFee(course), Infinity);
  const card = T.card(course, data.taxonomy, TODAY);
  assert.match(card, /Academic Associate and Diplomate in Logotherapy/);
  assert.match(card, /href="https:\/\/www\.viktorfranklinstitute\.org\/"/);
});

test('cards escape text and only link to https pages', () => {
  const c = { ...data.courses[0], title: '<img src=x onerror=alert(1)>', url: 'javascript:alert(1)', summary: 'a "quote"' };
  const html = T.card(c, data.taxonomy, TODAY);
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('javascript:'));
  assert.match(html, /a &quot;quote&quot;/);
  const ok = T.card(data.courses.find((x: any) => x.id === 'sasw-asist'), data.taxonomy, TODAY);
  assert.match(ok, /href="https:\/\/sasw\.org\.sg\/programme\/asist-suicide-first-aid" target="_blank" rel="noopener noreferrer">View course/);
  assert.match(ok, /class="next soon"/, 'a run within 45 days is highlighted');
});

test('postgraduate pathways distinguish programme recognition from registration criteria', () => {
  const programmes = T.filterCourses(data.courses, { level: ['postgraduate'] }, TODAY);
  const recognised = T.filterCourses(programmes, { accredited: true }, TODAY);
  const psychology = T.filterCourses(programmes, { profession: ['psychologists'] }, TODAY);
  assert.ok(recognised.some((course: any) => course.recognition_url.includes('sacsingapore.org')));
  assert.ok(recognised.some((course: any) => course.recognition_url.includes('sasw.org.sg')));
  assert.ok(psychology.length > 0);
  for (const course of psychology) {
    assert.ok(!recognised.includes(course));
    assert.match(T.card(course, data.taxonomy, TODAY), /Check registration criteria/);
  }
  for (const course of programmes) assert.match(course.recognition_url, /^https:\/\//);
  assert.match(T.card(recognised[0], data.taxonomy, TODAY), /Check programme recognition/);
  assert.doesNotMatch(T.card({ ...recognised[0], recognition_url: 'javascript:alert(1)' }, data.taxonomy, TODAY), /javascript:/);
});
