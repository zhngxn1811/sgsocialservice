import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { classifySearchTopic } from '../public/search-topics.js';

const page = readFileSync(new URL('../public/service-directory.html', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../public/render.js', import.meta.url), 'utf8');
const directory = JSON.parse(readFileSync(new URL('../public/services.json', import.meta.url), 'utf8'));

function setup(loaded = true, service = '') {
  const elements = new Map<string, any>();
  const events: string[][] = [];
  let pending: (() => void) | undefined;
  const get = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', innerHTML: '', textContent: '', listeners: {},
      addEventListener(event: string, handler: Function) { this.listeners[event] = handler; },
      scrollIntoView() {},
    });
    return elements.get(selector);
  };
  const source = page.slice(page.indexOf('let CATS=[]'), page.indexOf('fetch("/api/services")'));
  runInNewContext(`window=globalThis;\n${renderer}\n${source}\nS=data.services;CATS=data.categories;directoryLoaded=loaded;openLinkedService(service);renderGrid();`, {
    data: directory, service, loaded, classifySearchTopic, URL, document: { querySelector: get },
    location: { href: 'https://sgsocialservices.example/service-directory?service=test#service-results' }, history: { replaceState() {} },
    sgssTrack: (...event: string[]) => events.push(event),
    setTimeout: (callback: () => void) => { pending = callback; return 1; },
    clearTimeout: () => { pending = undefined; },
  });
  const search = (query: string) => {
    get('#q').value = query;
    get('#q').listeners.input();
  };
  const settle = () => { const callback = pending; pending = undefined; callback?.(); };
  return { get, search, events, settle };
}

test('the homepage service link opens the exact listing and allows a new search', () => {
  const service = directory.services.at(-1);
  const { get, search } = setup(true, service.id);
  assert.ok(get('#grid').innerHTML.includes(`data-report="${service.id}"`));
  assert.equal(get('#grid').innerHTML.match(/<article class="card/g)?.length, 1);
  assert.equal(get('#linkedService').hidden, false);
  search('');
  assert.equal(get('#linkedService').hidden, true);
  assert.equal(get('#grid').innerHTML.match(/<article class="card/g)?.length, 6);
});

test('search matches phrases spanning description paragraph breaks', () => {
  const { get, search } = setup();
  search('care needs, options and budget. carehub');
  assert.match(get('#grid').innerHTML, /data-report="silverconnect"/);
});

test('search tracking sends only a broad topic after typing pauses', () => {
  const { search, events, settle } = setup();
  search('family');
  search('ＦＡＭＩＬＹ—violence test-only private text');
  assert.deepEqual(events, []);
  settle();
  assert.deepEqual(events, [['search', 'violence'], ['search_no_results', 'violence']]);
  search('counselling');
  settle();
  assert.deepEqual(events.at(-1), ['search', 'mental']);
  search('counselling');
  settle();
  assert.equal(events.length, 3);
  search('showcase-private-text');
  settle();
  assert.deepEqual(events.slice(-2), [['search', 'unclassified'], ['search_no_results', 'unclassified']]);
  assert.equal(classifySearchTopic('legalistic'), 'unclassified');
});

test('unfinished searches and searches before the directory is ready are not counted', () => {
  const ready = setup();
  ready.search('co');
  ready.settle();
  assert.deepEqual(ready.events, []);
  const loading = setup(false);
  loading.search('counselling');
  loading.settle();
  assert.deepEqual(loading.events, []);
});

test('search updates listings with missing tags and clears back to six results', () => {
  const { get, search } = setup();
  const untagged = directory.services.find((s: any) => !s.tags);
  assert.ok(untagged, 'exercise the optional tags field in the real directory');
  search(untagged.name.toUpperCase());
  assert.ok(get('#grid').innerHTML.includes(untagged.name));
  assert.match(get('#count').textContent, /matching services/);
  search('no-such-service-xyz');
  assert.match(get('#grid').innerHTML, /Nothing matches/);
  assert.equal(get('#directoryPages').hidden, true);
  search('');
  assert.equal((get('#grid').innerHTML.match(/<article /g) || []).length, 6);
  assert.equal(get('#pageStatus').textContent, `Page 1 of ${Math.ceil(directory.services.length / 6)}`);
});

test('search resets pagination and combines with category filters', () => {
  const { get, search } = setup();
  get('#nextPage').listeners.click();
  assert.match(get('#pageStatus').textContent, /^Page 2 /);
  search('  counselling  ');
  assert.match(get('#pageStatus').textContent, /^Page 1 /);
  assert.ok((get('#grid').innerHTML.match(/<article /g) || []).length <= 6);
  const cat = directory.services.find((s: any) => !s.tags).cats[0];
  get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat } }) } });
  const expected = directory.services.filter((s: any) => s.cats.includes(cat) &&
    [s.name, s.org, s.desc, s.address, s.other, ...(s.tags || [])].join(' ').toLowerCase().includes('counselling'));
  assert.equal((get('#grid').innerHTML.match(/<article /g) || []).length, Math.min(6, expected.length));
});

test('the Illness and palliative care filter includes referral listings without removing them from Healthcare', () => {
  const { get, search } = setup();
  const select = (cat: string) => get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat } }) } });
  select('illness-and-palliative-care');
  assert.match(get('#cats').innerHTML, /data-cat="illness-and-palliative-care" aria-pressed="true">Illness and palliative care/);
  search('Assisi Hospice');
  assert.match(get('#count').textContent, /1–1 of 1 matching services/);
  assert.match(get('#grid').innerHTML, /data-report="assisi-hospice"/);
  search('Singapore General Hospital');
  assert.match(get('#grid').innerHTML, /Nothing matches/);
  select('healthcare');
  search('Assisi Hospice');
  assert.match(get('#grid').innerHTML, /data-report="assisi-hospice"/);
});

test('the LGBTQ+ filter includes new and existing support services', () => {
  const { get, search } = setup();
  get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat: 'lgbtq' } }) } });
  assert.match(get('#cats').innerHTML, /data-cat="lgbtq" aria-pressed="true">LGBTQ\+/);
  for (const name of ['Oogachaga', 'Brave Spaces Helpline', 'TransBefrienders', 'Heartscape Psychology']) {
    search(name);
    assert.match(get('#count').textContent, /1–1 of 1 matching services/);
    assert.ok(get('#grid').innerHTML.includes(name));
  }
  search('Samaritans of Singapore');
  assert.match(get('#grid').innerHTML, /Nothing matches/);
});

test('the Shelter filter shows only listings that offer shelter or sheltered housing', () => {
  const { get } = setup();
  get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat: 'shelter' } }) } });
  assert.match(get('#cats').innerHTML, /data-cat="shelter" aria-pressed="true">Shelter/);
  const displayedIds = () => [...get('#grid').innerHTML.matchAll(/data-report="([^"]+)"/g)].map(match => match[1]);
  const firstPage = displayedIds();
  get('#nextPage').listeners.click();
  assert.deepEqual([...firstPage, ...displayedIds()].sort(), [
    'adventist-home-for-the-elders', 'casa-raudha', 'cws-shelters-rough-sleepers', 'home',
    'kheng-chiu-loke-tin-kee-home', 'new-hope-community-services', 'salvation-army-carehaven',
    'sasco-senior-citizens-home',
  ]);
});

test('the Private Practice filter includes all four Heartscape Psychology listings', () => {
  const { get, search } = setup();
  get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat: 'private-practice' } }) } });
  search('Heartscape Psychology');
  assert.match(get('#count').textContent, /1–4 of 4 matching services/);
});

test('both assessment listings from Heartscape are in both requested filters', () => {
  for (const cat of ['neurodivergence', 'psychological-assessment-intervention']) {
    const { get, search } = setup();
    get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat } }) } });
    search('Heartscape Psychology');
    assert.match(get('#count').textContent, /1–2 of 2 matching services/);
    assert.match(get('#grid').innerHTML, /Heartscape Kids: Child and Adolescent Therapy and Assessments/);
    assert.match(get('#grid').innerHTML, /Individual and Couples Therapy, and Assessments \(Adults\)/);
  }
});

test('the Trauma & sexual violence filter includes both former Trauma-Informed listings', () => {
  const { get, search } = setup();
  assert.doesNotMatch(get('#cats').innerHTML, /data-cat="trauma-informed"/);
  get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat: 'trauma' } }) } });
  for (const name of ['Trauma-Informed Counselling and Psychotherapy', 'Youth Counselling & Therapy']) {
    search(name);
    assert.match(get('#count').textContent, /1–1 of 1 matching services/);
  }
});

test('the Trauma & sexual violence filter includes Heartscape’s adult therapy and assessments', () => {
  const { get, search } = setup();
  get('#cats').listeners.click({ target: { closest: () => ({ dataset: { cat: 'trauma' } }) } });
  search('Individual and Couples Therapy, and Assessments (Adults)');
  assert.match(get('#grid').innerHTML, /Individual and Couples Therapy, and Assessments \(Adults\)/);
  assert.match(get('#grid').innerHTML, /Heartscape Psychology/);
});
