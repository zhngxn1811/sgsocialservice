import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { hiddenTrainingCourses, trainingCourses } from '../db/schema.ts';
import { CATALOGUE } from '../netlify/lib/training-assistant.mts';

type Course = typeof trainingCourses.$inferSelect;
const records = new Map<string, Course>();
const hidden = new Set<string>();
const params = (condition: SQL) => new PgDialect().sqlToQuery(condition).params;
const db = {
  insert: (table: unknown) => ({ values: (row: typeof trainingCourses.$inferInsert) => {
    const save = () => {
      if (table === hiddenTrainingCourses) hidden.add(row.id);
      else if (!records.has(row.id)) records.set(row.id, {
        created_at: '2026-12-03T00:00:00Z', status: 'pending', dates: '', fees: '', email: null, published_on: null, ...row,
      });
    };
    return { then: (resolve: () => void) => { save(); resolve(); }, onConflictDoNothing: async () => save() };
  } }),
  select: (projection?: unknown) => ({ from: (table: unknown) => table === hiddenTrainingCourses
    ? [...hidden].map(id => ({ id }))
    : { where: async (condition: SQL) => {
      const [first, second] = params(condition);
      return [...records.values()].filter(row => projection ? row.id === first && row.status === second : row.status === first);
    }, orderBy: async () => [...records.values()] } }),
  update: () => ({ set: (change: Partial<Course>) => ({ where: (condition: SQL) => ({ returning: async () => {
    const [id, status] = params(condition);
    const record = records.get(String(id));
    if (!record || record.status !== status) return [];
    Object.assign(record, change);
    return [{ id }];
  } }) }) }),
  delete: () => ({ where: async (condition: SQL) => hidden.delete(String(params(condition)[0])) }),
};

mock.module('../db/index.ts', { namedExports: { getDb: () => db } });

const { default: onSubmit } = await import('../netlify/functions/submission-created.mts');
const { default: publicDirectory } = await import('../netlify/functions/training-directory.mts');
const { default: admin } = await import('../netlify/functions/training-admin.mts');

const fields = { title: 'Training workshop', provider: 'Community training', url: 'https://courses.example.test/workshop', description: 'Skills for community workers.' };
const eventPayload = {
  id: 'form-123', form_name: 'training-course', data: {
    'course-title': fields.title, 'course-url': fields.url, provider: fields.provider, description: fields.description, email: 'submitter@example.test', status: 'published',
  },
};
const submit = (payload: unknown) => onSubmit(new Request('https://site.test/.netlify/functions/submission-created', {
  method: 'POST', body: JSON.stringify({ payload }),
}));
const adminRequest = (body?: unknown, key?: string) => admin(new Request('https://site.test/api/admin/training-courses', {
  headers: { ...(key ? { 'x-admin-key': key } : {}), 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
}));
const publicCourses = async () => (await (await publicDirectory(new Request('https://site.test/api/training/courses'))).json()).courses;

test('reviews verified submissions privately and updates the public directory', async () => {
  const previousNetlify = globalThis.Netlify;
  const testKey = 'test-admin';
  globalThis.Netlify = { env: { get: () => testKey } } as typeof Netlify;
  const get = () => adminRequest(undefined, testKey);
  const change = (body: unknown) => adminRequest(body, testKey);
  try {
    await submit({ ...eventPayload, form_name: 'other-form' });
    await submit({ ...eventPayload, data: { ...eventPayload.data, 'bot-field': 'bot' } });
    await submit({ ...eventPayload, data: { ...eventPayload.data, 'course-url': 'javascript:alert(1)' } });
    assert.equal(records.size, 0);
    assert.equal((await submit(eventPayload)).status, 204);
    await submit(eventPayload);
    const id = 'submitted-form-123';
    assert.equal(records.size, 1);
    assert.equal((await adminRequest()).status, 401);
    assert.equal((await adminRequest({ action: 'publish', id })).status, 401);
    const queue = await (await get()).json();
    assert.equal(queue.submissions[0].status, 'pending');
    assert.equal(queue.submissions[0].email, eventPayload.data.email);
    assert.equal((await publicCourses()).some((course: Course) => course.id === id), false);

    assert.equal((await change({ action: 'publish', id })).status, 200);
    const published = (await publicCourses()).find((course: Course) => course.id === id);
    assert.equal(published.title, fields.title);
    assert.equal('email' in published, false);
    assert.equal((await change({ action: 'reject', id })).status, 409);

    const curatedId = CATALOGUE.courses[0].id;
    for (const listingId of [id, curatedId]) {
      assert.equal((await change({ action: 'remove', id: listingId })).status, 200);
      assert.equal((await publicCourses()).some((course: Course) => course.id === listingId), false);
      assert.equal((await change({ action: 'restore', id: listingId })).status, 200);
      assert.equal((await publicCourses()).some((course: Course) => course.id === listingId), true);
    }

    await submit({ ...eventPayload, id: 'form-456' });
    const rejectedId = 'submitted-form-456';
    assert.equal((await change({ action: 'reject', id: rejectedId })).status, 200);
    assert.equal((await publicCourses()).some((course: Course) => course.id === rejectedId), false);
    assert.equal((await change({ action: 'add', ...fields, url: 'http://example.test/course' })).status, 400);
    assert.equal((await change({ action: 'add', ...fields, title: 'Manual listing' })).status, 201);
    assert.ok((await publicCourses()).some((course: Course) => course.title === 'Manual listing'));
    assert.equal((await (await get()).json()).submissions.length, 2);

    const tmsUrl = 'https://TMS.ssi.gov.sg./student/course/detail/example';
    await submit({ ...eventPayload, id: 'tms-suggestion', data: { ...eventPayload.data, 'course-url': tmsUrl } });
    assert.equal(records.has('submitted-tms-suggestion'), false);
    assert.equal((await change({ action: 'add', ...fields, url: tmsUrl })).status, 400);
    const legacy = { ...records.get(id)!, url: tmsUrl };
    records.set('legacy-tms-pending', { ...legacy, id: 'legacy-tms-pending', status: 'pending' });
    records.set('legacy-tms-published', { ...legacy, id: 'legacy-tms-published', status: 'published' });
    assert.equal((await change({ action: 'publish', id: 'legacy-tms-pending' })).status, 400);
    assert.ok(!(await publicCourses()).some((course: Course) => course.id === 'legacy-tms-published'));
    assert.ok(!(await (await get()).json()).listings.some((course: Course) => course.id === 'legacy-tms-published'));
  } finally {
    globalThis.Netlify = previousNetlify;
  }
});
