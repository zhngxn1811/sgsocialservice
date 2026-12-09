import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeHandler } from '../netlify/functions/referral-leads.mts';

const site = 'https://example.test';
const sample = { first_name: ' Mei ', last_name: 'Tan', email: 'mei@example.test' };
const saved = { ...sample, first_name: 'Mei' };
const post = (fields: Record<string, string> = sample, json = true, origin = site) => new Request(`${site}/api/referral-leads`, {
  method: 'POST', headers: { Accept: json ? 'application/json' : 'text/html', Origin: origin }, body: new URLSearchParams(fields),
});

test('saves the submitted details before returning the PDF link', async () => {
  const entries: unknown[] = [];
  const handle = makeHandler({ save: async lead => { entries.push(lead); } });
  const response = await handle(post());
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(entries, [saved]);
  assert.match((await response.json()).url, /^https:\/\/drive\.google\.com\/file\/d\//);
  const redirect = await handle(post(sample, false));
  assert.equal(redirect.status, 303);
  assert.match(redirect.headers.get('location') ?? '', /^https:\/\/drive\.google\.com\/file\/d\//);
});

test('does not save or unlock invalid, spam or cross-origin requests', async () => {
  const handle = makeHandler({ save: async () => { assert.fail('invalid requests must not save'); } });
  for (const request of [post({ ...sample, last_name: ' ' }), post({ ...sample, email: 'invalid' }), post({ ...sample, website: 'spam' })]) {
    const response = await handle(request);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).url, undefined);
  }
  assert.equal((await handle(post(sample, true, 'https://other.example'))).status, 403);
});

test('does not unlock the document if saving fails', async () => {
  const handle = makeHandler({ save: async () => { throw new Error('unavailable'); } });
  const response = await handle(post());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).url, undefined);
});

test('requires the admin key before querying and paginates without exposing extra entries', async () => {
  const row = { ...saved, created_at: '2026-12-09T00:00:00Z' };
  const queries: number[] = [];
  const handle = makeHandler({
    adminKey: () => 'test-only', list: async offset => { queries.push(offset); return Array(51).fill(row); },
  });
  const url = `${site}/api/admin/leads?page=2`;
  assert.equal((await handle(new Request(url))).status, 401);
  assert.equal((await handle(new Request(url, { headers: { 'x-admin-key': 'wrong' } }))).status, 401);
  assert.deepEqual(queries, []);
  const response = await handle(new Request(url, { headers: { 'x-admin-key': 'test-only' } }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(queries, [50]);
  assert.deepEqual(await response.json(), { leads: Array(50).fill(row), hasMore: true });
});
