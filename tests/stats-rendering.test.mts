import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const page = readFileSync(new URL('../public/admin/stats.html', import.meta.url), 'utf8');
const helpers = page.slice(page.indexOf('const $='), page.indexOf('const dayLabel='));
const renderer = page.slice(page.indexOf('function issueRows(){'), page.indexOf('function drawBars('));
const issues = [
  { id: 'housing', slug: 'housing-help', label: 'Housing' },
  { id: 'caregiving', slug: 'caregiver-support', label: 'Caregiving' },
  { id: 'employment', slug: 'employment-help', label: 'Employment' },
];

function drawCharts(data: { pages: { key: string; count: number }[]; filters: { key: string; count: number }[] }) {
  const filters = { innerHTML: '' };
  const views = { innerHTML: '' };
  const elements = new Map([['#issueFiltersChart', filters], ['#issueViewsChart', views]]);
  runInNewContext(`${helpers}\n${renderer}\ndrawIssues();`, {
    data, issues, document: { querySelector: (selector: string) => elements.get(selector) },
  });
  return { filters: filters.innerHTML, views: views.innerHTML };
}

test('presenting-issue charts use separate totals and omit zero-count slices', () => {
  const charts = drawCharts({
    pages: [{ key: 'help:housing-help', count: 2 }, { key: 'help:caregiver-support', count: 6 }, { key: 'directory', count: 100 }],
    filters: [{ key: 'housing', count: 9 }, { key: 'employment', count: 1 }],
  });
  assert.match(charts.filters, /Housing <small>· 9 uses<\/small><\/span><strong>90%.*Employment <small>· 1 use<\/small><\/span><strong>10%/);
  assert.doesNotMatch(charts.filters, /Caregiving/);
  assert.match(charts.views, /Caregiving <small>· 6 views<\/small><\/span><strong>75%.*Housing <small>· 2 views<\/small><\/span><strong>25%/);
  assert.doesNotMatch(charts.views, /Employment/);
});

test('an empty metric does not hide the other presenting-issue chart', () => {
  const charts = drawCharts({ pages: [], filters: [{ key: 'housing', count: 1 }] });
  assert.match(charts.views, /No issue pages viewed in this period/);
  assert.match(charts.filters, /Housing <small>· 1 use<\/small><\/span><strong>100%/);
  assert.doesNotMatch(charts.filters, /conic-gradient/);
});

test('daily table and CSV use the same directory and landing assistant columns', async () => {
  const dailyRenderer = page.slice(page.indexOf('const COLS='), page.indexOf('$("#copySummary").addEventListener'));
  const table = { innerHTML: '' };
  const anchor = { href: '', download: '', click() {}, remove() {} };
  let csv = new Blob();
  const data = {
    range: { from: '2026-12-01', to: '2026-12-02' },
    directories: [{ key: 'jobs', label: 'Jobs board', visits: 7 }],
    totals: { visits: 13, homeAssistant: 4 },
    daily: [
      { day: '2026-12-01', visits: 2, homeAssistant: 0, directoryVisits: { jobs: 0 } },
      { day: '2026-12-02', visits: 11, homeAssistant: 4, directoryVisits: { jobs: 7 } },
    ],
  };
  runInNewContext(`${helpers}\n${dailyRenderer}\ndrawTable();`, {
    data, dayLabel: (day: string) => day, Blob, setTimeout() {},
    URL: { createObjectURL(blob: Blob) { csv = blob; return 'blob:test'; } },
    document: {
      querySelector: (selector: string) => selector === '#table' ? table : { addEventListener: (_event: string, handler: () => void) => handler() },
      createElement: () => anchor,
      body: { appendChild() {} },
    },
  });
  assert.match(table.innerHTML, /Jobs board visits.*Landing-page AI assistant uses/);
  assert.match(table.innerHTML, /2026-12-02<\/th><td>11<\/td><td>7<\/td>/);
  assert.match(table.innerHTML, /Total<\/th><td><b>13<\/b><\/td><td><b>7<\/b><\/td>/);
  const [header, firstDay, secondDay] = (await csv.text()).trim().split('\n').map(line => line.split(','));
  assert.equal(firstDay[header.indexOf('Jobs board visits')], '0');
  assert.equal(secondDay[header.indexOf('Jobs board visits')], '7');
  assert.equal(secondDay[header.indexOf('Landing-page AI assistant uses')], '4');
});
