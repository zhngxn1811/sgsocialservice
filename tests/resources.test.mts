import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderResourceBody, renderResourceError, renderResourceIndex, renderResourcePost, resourceFields, resourceSlug } from '../netlify/lib/resources.mts';

const base = 'https://example.test';
const post = { slug: 'field-notes', title: 'Field notes', author: 'Zeke', summary: 'An article summary.', published_on: '2026-11-25', body: 'Full article.' };

test('the archive and article render navigable canonical URLs without JavaScript', () => {
  const archive = renderResourceIndex([post], base);
  assert.match(archive, /<a href="\/resources\/" aria-current="page">Resources<\/a>/);
  assert.match(archive, /<a href="\/resources\/field-notes\/">Field notes<\/a>/);
  assert.doesNotMatch(archive, /Full article/);
  const detail = renderResourcePost(post, base);
  assert.match(detail, /<link rel="canonical" href="https:\/\/example\.test\/resources\/field-notes\/">/);
  assert.match(detail, /<time datetime="2026-11-25">25 November 2026<\/time>/);
  assert.match(detail, /<p>Full article\.<\/p>/);
  assert.match(renderResourceIndex([], base), /No articles have been published yet/);
  assert.match(renderResourceError(base), /name="robots" content="noindex"/);
});

test('article content supports headings, bullets, emphasis and HTTPS links but never raw HTML', () => {
  const html = renderResourceBody('## Sources\n- **Study**\n- [Report](<https://example.test/report(1)?a=1&b=2>)\n*Note* <script>alert(1)</script>\n[Blocked](javascript:alert(1))');
  assert.match(html, /<h2>Sources<\/h2>/);
  assert.match(html, /<ul><li><strong>Study<\/strong><\/li><li><a href="https:\/\/example\.test\/report\(1\)\?a=1&amp;b=2">Report<\/a><\/li><\/ul>/);
  assert.match(html, /<em>Note<\/em> &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|href="javascript:/);
  assert.doesNotMatch(renderResourcePost({ ...post, title: '<img src=x onerror=x>' }, base), /<img src=x/);
});

test('the resources index links to the signup rather than exposing the PDF', () => {
  const archive = renderResourceIndex([], base);
  assert.match(archive, /<section class="resources-download"[\s\S]*?<h2 id="download-title">The Singapore Referral Cheat Sheet<\/h2>[\s\S]*?href="\/referral-cheat-sheet"/);
  assert.doesNotMatch(archive, /drive\.google\.com\/file/);
});

test('post fields are trimmed and validated and slugs do not depend on markup', () => {
  assert.equal(resourceSlug('  Passion isn’t a pay plan!  '), 'passion-isnt-a-pay-plan');
  assert.equal(resourceSlug('😊'), 'article');
  assert.deepEqual(resourceFields({ ...post, title: '  Field notes  ' }), { title: post.title, author: post.author, summary: post.summary, body: post.body });
  assert.equal(resourceFields({ ...post, body: '' }), null);
  assert.equal(resourceFields({ ...post, body: 'a'.repeat(40_001) }), null);
  assert.equal(resourceFields({ ...post, author: 'Name\u0000' }), null);
});
