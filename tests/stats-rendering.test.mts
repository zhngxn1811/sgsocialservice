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
