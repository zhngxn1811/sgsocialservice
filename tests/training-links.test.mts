import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyStatus, linkTargets, runLinkCheck } from '../netlify/lib/training-links.mts';

test('link checks sort links into working, not working and unverified', async () => {
  assert.equal(classifyStatus(200).state, 'ok');
  assert.equal(classifyStatus(404).state, 'broken');
  assert.equal(classifyStatus(410).state, 'broken');
  assert.equal(classifyStatus(503).state, 'broken');
  assert.equal(classifyStatus(403).state, 'unverified');
  assert.equal(classifyStatus(null).state, 'unverified');

  const targets = linkTargets({
    courses: [
      { id: 'b', title: 'B', provider: 'SASW', url: 'https://example.test/b' },
      { id: 'c', title: 'C', provider: 'NUS', url: 'https://example.test/c' },
    ],
    calendars: [{ name: 'Cal', url: 'https://example.test/cal' }],
  });
  assert.equal(targets.length, 3);
  const deps = {
    checkPage: async (url: string) => url.endsWith('/b') ? 404 : url.endsWith('/c') ? 403 : 200,
    now: () => new Date('2026-12-01T00:00:00Z'),
  };
  const first = await runLinkCheck(targets, null, deps);
  assert.deepEqual(first.map(r => r.state), ['broken', 'unverified', 'ok']);
  const later = await runLinkCheck(targets, { checked_at: '', results: first }, { ...deps, now: () => new Date('2026-12-02T00:00:00Z') });
  assert.equal(later[0].failing_since, '2026-12-01T00:00:00.000Z', 'keeps the date a link first failed');
  assert.equal(later[2].failing_since, null);
});
