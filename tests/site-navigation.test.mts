import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { navigation, navigationAssets } from '../netlify/lib/site-navigation.mjs';

const script = readFileSync(new URL('../public/site-navigation.js', import.meta.url), 'utf8');

function loadMenu() {
  const listeners = new Map<string, (event?: unknown) => void>();
  const addEventListener = (name: string, handler: (event?: unknown) => void) => listeners.set(name, handler);
  const document = { activeElement: null as unknown, querySelector: () => header };
  const link = { focus: () => { document.activeElement = link; } };
  const nav = { contains: (element: unknown) => element === link, querySelector: () => link };
  const theme = {};
  const attributes = new Map([['aria-expanded', 'false']]);
  const toggle = {
    hidden: true,
    addEventListener,
    getAttribute: (name: string) => attributes.get(name),
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    focus: () => { document.activeElement = toggle; },
  };
  const elements = new Map([['.platform-menu-toggle', toggle], ['.platform-nav', nav], ['.theme-toggle', theme]]);
  const header = { addEventListener, querySelector: (selector: string) => elements.get(selector) };
  const media = { addEventListener, matches: true };
  runInNewContext(script, { document, window: { matchMedia: () => media } });
  return { listeners, document, link, toggle, media };
}

test('the shared header progressively enhances one set of navigation links', () => {
  const html = navigation('/jobs/example/');
  assert.match(navigationAssets, /<script src="\/site-navigation\.js" defer>/);
  assert.match(html, /<button class="platform-menu-toggle" type="button" aria-expanded="false" aria-controls="platform-nav" hidden>/);
  assert.match(html, /<nav class="platform-nav" id="platform-nav" aria-label="Main navigation">/);
  assert.match(html, /<a href="\/jobs\/" aria-current="location">Jobs board<\/a>/);
});

test('the compact menu toggles and Escape restores focus to the trigger', () => {
  const { listeners, document, link, toggle } = loadMenu();
  assert.equal(toggle.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  listeners.get('click')!();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  link.focus();
  let prevented = false;
  listeners.get('keydown')!({ key: 'Escape', preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(document.activeElement, toggle);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  listeners.get('click')!();
  listeners.get('click')!();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('changing layouts closes the compact menu without leaving focus on hidden controls', () => {
  const { listeners, document, link, toggle, media } = loadMenu();
  toggle.focus();
  listeners.get('click')!();
  media.matches = false;
  listeners.get('change')!();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, link);

  media.matches = true;
  listeners.get('change')!();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, toggle);
});
