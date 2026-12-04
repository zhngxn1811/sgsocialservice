import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const page = readFileSync(new URL('../public/admin.html', import.meta.url), 'utf8');
const script = page.match(/<script>([\s\S]*?)<\/script>/)![1];

function render(submissions: Record<string, unknown>[], field: string, status = 'all') {
  const rows = { innerHTML: '', addEventListener() {} };
  const elements = new Map<string, unknown>([
    ['#rows', rows], ['#login', { addEventListener() {} }],
    ['#filter', { value: status, addEventListener() {} }],
    ['#sort', { value: field, addEventListener() {} }],
  ]);
  runInNewContext(`${script}\ndata=submissions;render();`, {
    submissions, document: { querySelector: (selector: string) => elements.get(selector) },
  });
  return Array.from(rows.innerHTML.matchAll(/data-id="([^"]+)"/g), match => match[1]);
}

test('each recommendation field sorts filled values first and preserves newest-first order within groups', () => {
  for (const field of ['name', 'org', 'category', 'phone', 'web', 'sms_whatsapp', 'email', 'details']) {
    assert.match(page, new RegExp(`<option value="${field}">`));
    const filled = field === 'web' ? 'https://example.org' : 'Filled';
    const submissions = [
      { id: 'update', kind: 'update', [field]: filled },
      { id: 'blank', kind: 'recommend', [field]: '  ' },
      { id: 'filled-newer', kind: 'recommend', [field]: filled, status: 'done' },
      { id: 'missing', kind: 'recommend', [field]: field === 'web' ? ' https:// ' : null },
      { id: 'filled-older', kind: 'recommend', [field]: filled },
    ];
    assert.deepEqual(render(submissions, field), ['filled-newer', 'filled-older', 'blank', 'missing'], field);
    assert.deepEqual(render(submissions, field, 'new'), ['filled-older', 'blank', 'missing'], field);
    assert.deepEqual(render(submissions, ''), ['update', 'blank', 'filled-newer', 'missing', 'filled-older']);
  }
});
