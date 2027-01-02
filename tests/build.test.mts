import assert from 'node:assert/strict';
import { cp, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from '../scripts/build.mjs';
import { fullTitle } from '../scripts/seo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://sgss.example';
const directory = JSON.parse(await readFile(path.join(ROOT, 'public/services.json'), 'utf8'));
const esc = (t: string) => t.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

async function buildInto(root = ROOT) {
  const outDir = await mkdtemp(path.join(tmpdir(), 'sgss-build-'));
  const result = await build({ root, outDir, siteUrl: SITE, date: '2026-11-14' });
  return { outDir, result, read: (p: string) => readFile(path.join(outDir, p), 'utf8') };
}
const jsonLdBlocks = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));

test('service directory has every listing in its HTML, before any JavaScript runs', async () => {
  const { read } = await buildInto();
  const html = await read('service-directory/index.html');
  for (const s of directory.services) assert.ok(html.includes(`<h3>${esc(s.name)}</h3>`), `missing ${s.id}`);
  assert.equal(html.match(/<article class="card/g)!.length, directory.services.length);
  assert.ok(html.includes(`${directory.services.length} of ${directory.services.length} services`));
  assert.ok(!html.includes('<!-- build:'), 'a build marker was left unfilled');
  assert.ok(html.includes(`<link rel="canonical" href="${SITE}/service-directory/">`));
  assert.match(html, /href="\/referral-cheat-sheet">Download The Singapore Referral Cheat Sheet/);
  assert.ok(html.includes(`<meta property="og:image" content="${SITE}/og-image.png">`));
  assert.equal(jsonLdBlocks(html)[0]['@type'], 'CollectionPage');
});

test('landing page has crawlable counts, help links, and Tandem Labs branding', async () => {
  const { read, result } = await buildInto();
  const home = await read('index.html');
  const training = JSON.parse(await readFile(path.join(ROOT, 'public/training/courses.json'), 'utf8'));
  const counts = home.match(/<\/h1>\s*<ul class="home-counts"[^>]*>([\s\S]*?)<\/ul>\s*<p>/)?.[1] ?? '';
  const number = new Intl.NumberFormat('en-SG');
  assert.ok(counts.includes(`<strong>${number.format(directory.services.length)}</strong> Service listings`));
  assert.ok(counts.includes(`<strong>${number.format(result.pages.length)}</strong> Presenting issues`));
  assert.ok(counts.includes(`<strong id="trainingCount">${number.format(training.courses.length)}</strong> Courses &amp; programmes`));
  assert.ok(home.includes(`<link rel="canonical" href="${SITE}/">`));
  assert.ok(home.includes('href="/help/mental-health-counselling/"'));
  assert.match(home, /<section class="home-hero"[\s\S]*?<form id="referral-signup" action="\/api\/referral-leads" method="post"/);
  assert.ok(home.includes('<script src="/referral-signup.js" type="module"></script>'));
  assert.doesNotMatch(home, /home-assistant|drive\.google\.com\/file/);
  assert.doesNotMatch(home, /buymeacoffee|donations\.js|>Support us|>Home<\/a>/i);
  assert.match(home, /class="platform-partner" href="https:\/\/wearetandemlabs\.com"/);
  assert.ok(!home.includes('<!-- build:'));
  assert.equal(jsonLdBlocks(home)[0]['@graph'][0]['@type'], 'WebSite');
});

test('all static pages share one branded header and theme control', async () => {
  const { read, outDir } = await buildInto();
  const files = (await readdir(outDir, { recursive: true })).filter(file => file.endsWith('.html'));
  for (const file of files) {
    const html = await read(file);
    assert.equal(html.match(/<header class="platform-header">/g)?.length, 1, file);
    assert.equal(html.match(/aria-label="Main navigation"/g)?.length, 1, file);
    assert.ok(html.includes('href="/service-directory/"'), file);
    assert.match(html, /<a href="\/training\/"[^>]*>Training course directory<\/a>/);
    assert.match(html, /aria-label="SG Social Services home"/);
    assert.match(html, /src="\/brand\/sgss-logo-light\.webp"/);
    assert.match(html, /src="\/brand\/sgss-logo-dark\.webp"/);
    assert.equal(html.match(/class="theme-toggle"/g)?.length, 1, file);
    assert.match(html, /<link rel="stylesheet" href="\/theme\.css">/);
    assert.match(html, /<script src="\/theme\.js"><\/script>/);
    assert.doesNotMatch(html, /class="brand-link|class="mark"/);
  }
  assert.ok(existsSync(path.join(outDir, 'brand/sgss-logo-light.webp')));
  assert.ok(existsSync(path.join(outDir, 'brand/sgss-logo-dark.webp')));
});

test('the referral landing page shares the home signup before revealing the PDF', async () => {
  const { read } = await buildInto();
  const landing = await read('referral-cheat-sheet/index.html');
  const home = await read('index.html');
  assert.match(landing, /<h1>The Singapore Referral Cheat Sheet<\/h1>/);
  assert.ok(landing.includes(`<link rel="canonical" href="${SITE}/referral-cheat-sheet/">`));
  assert.match(landing, /<script src="\/referral-signup\.js" type="module"><\/script>/);
  const form = /<form id="referral-signup"[\s\S]*?<\/form>/;
  assert.match(landing, form);
  assert.equal(landing.match(form)?.[0], home.match(form)?.[0]);
  assert.match(landing, /id="referral-download"[^>]* hidden>/);
  assert.doesNotMatch(landing, /drive\.google\.com\/file|<!-- build:/);
});

test('course suggestions use the Netlify review form', async () => {
  const { read } = await buildInto();
  assert.ok((await read('training/index.html')).includes('href="/training/submit-course/">List a training course'));
  const form = await read('training/submit-course/index.html');
  assert.match(form, /<form name="training-course" method="post" action="\/training\/course-submitted\/" data-netlify="true" netlify-honeypot="bot-field">/);
  assert.match(form, /type="email" name="email"[^>]*required/);
  assert.ok((await read('training/course-submitted/index.html')).includes('name="robots" content="noindex"'));
});

test('each presenting issue gets its own page with only its listings', async () => {
  const { read, result } = await buildInto();
  const withListings = directory.categories.filter((c: any) => c.id !== "crest-youth" && directory.services.some((s: any) => s.cats.includes(c.id)));
  assert.equal(result.pages.length, withListings.length);
  for (const page of result.pages) {
    const html = await read(`help/${page.slug}/index.html`);
    const expected = directory.services.filter((s: any) => s.cats.includes(page.id) || (page.id === "crest" && s.cats.includes("crest-youth")));
    assert.equal(html.match(/<article class="card/g)!.length, expected.length, page.slug);
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}/help/${page.slug}/">`));
    const copy = JSON.parse(await readFile(path.join(ROOT, 'content/categories.json'), 'utf8'))[page.id];
    assert.ok(html.includes(`<title>${esc(fullTitle(copy.title.replace("{count}", String(expected.length))))}</title>`), `${page.slug} title`);
    assert.ok(html.includes(`<meta name="description" content="${esc(copy.description)}">`), `${page.slug} description`);
    assert.equal(html.match(/<h1\b/g)!.length, 1, 'one h1 per page');
    const [graph] = jsonLdBlocks(html);
    assert.equal(graph['@graph'][1].mainEntity.numberOfItems, expected.length);
    assert.match(html, /Need help now[?]/);
    assert.ok(html.includes(`<time datetime="${graph['@graph'][1].dateModified}">`));
    if (page.id === 'crest') assert.match(html, /id="crest-teams"[\s\S]*id="crest-youth-teams"/);
    if (page.id === 'msf-sso') assert.equal((html.match(/<th scope="row">/g) || []).length, expected.length);
  }
});

test('crisis lines and footer appear on every issue page', async () => {
  const { read, result } = await buildInto();
  for (const page of result.pages) {
    const html = await read(`help/${page.slug}/index.html`);
    assert.ok(html.includes('<a href="tel:1767">1767</a>'), page.slug);
    assert.ok(html.includes('href="/privacy.html"'), page.slug);
    assert.ok(html.includes('<a href="/sitemap">Sitemap</a>'), page.slug);
  }
});

test('the visitor sitemap links to the main pages and every generated issue page', async () => {
  const { read, result } = await buildInto();
  const sitemap = await read('sitemap/index.html');
  assert.ok(sitemap.includes('<h1>Sitemap</h1>'));
  assert.ok(sitemap.includes(`<link rel="canonical" href="${SITE}/sitemap/">`));
  assert.ok(!sitemap.includes('<!-- build:'));
  assert.ok(!sitemap.includes('href="/admin'));
  for (const route of ['/', '/service-directory/', '/jobs/', '/training/', '/training/submit-course/', '/recommend/', '/report/', '/privacy/']) {
    assert.ok(sitemap.includes(`href="${route}"`), route);
  }
  for (const page of result.pages) {
    assert.ok(sitemap.includes(`href="/help/${page.slug}/"`), page.slug);
  }
  for (const file of ['index.html', 'jobs/index.html', 'recommend/index.html', 'report/index.html', 'privacy/index.html']) {
    assert.match(await read(file), /<footer>[^\n]*<a href="\/sitemap">Sitemap<\/a>/, file);
  }
});

test('sitemap lists every page and robots.txt points to it', async () => {
  const { read, result } = await buildInto();
  const sitemap = await read('sitemap.xml');
  assert.ok(sitemap.includes(`<loc>${SITE}/</loc>`));
  assert.ok(sitemap.includes(`<loc>${SITE}/service-directory/</loc>`));
  assert.ok(sitemap.includes(`<loc>${SITE}/training/submit-course/</loc>`));
  assert.ok(!sitemap.includes('/training/course-submitted/'));
  for (const page of result.pages) assert.ok(sitemap.includes(`<loc>${SITE}/help/${page.slug}/</loc>`));
  const robots = await read('robots.txt');
  assert.ok(robots.includes('Disallow: /admin'));
  assert.ok(robots.includes(`Sitemap: ${SITE}/sitemap.xml`));
});

test('listing text cannot inject HTML or break out of structured data', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sgss-root-'));
  await cp(path.join(ROOT, 'public'), path.join(root, 'public'), { recursive: true });
  await cp(path.join(ROOT, 'content'), path.join(root, 'content'), { recursive: true });
  const evil = { ...directory, services: [{ id: 'x', name: '</script><script>alert(1)</script>', org: '<img src=x onerror=alert(1)>', cats: ['legal'], desc: '"><b>hi', tags: ['<i>'], web: 'https://example.org/?a=1&b="2"' }] };
  await writeFile(path.join(root, 'public/services.json'), JSON.stringify(evil));
  const { read } = await buildInto(root);
  for (const file of ['service-directory/index.html', 'help/legal-help/index.html']) {
    const html = await read(file);
    assert.ok(!html.includes('<script>alert(1)'), file);
    assert.ok(!html.includes('<img src=x'), file);
    assert.ok(!html.includes('<b>hi'), file);
    jsonLdBlocks(html); // still valid JSON
  }
});

test('issues with no listings get no page', async () => {
  const { outDir } = await buildInto();
  assert.ok(!existsSync(path.join(outDir, 'help', 'undefined')));
  const root = await mkdtemp(path.join(tmpdir(), 'sgss-root-'));
  await cp(path.join(ROOT, 'public'), path.join(root, 'public'), { recursive: true });
  const data = { ...directory, categories: [...directory.categories, { id: 'empty', label: 'Nothing yet' }] };
  await writeFile(path.join(root, 'public/services.json'), JSON.stringify(data));
  const { result } = await buildInto(root);
  assert.ok(!result.pages.some((p: any) => p.id === 'empty'));
});
