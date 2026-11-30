import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
const storageKey = 'sg-social-services-theme';

function loadPage(storage: Map<string, string>, prefersDark: boolean) {
  const root = { dataset: {} as { theme?: string } };
  const label = { textContent: '' };
  const listeners = new Map<string, (event?: { key: string; newValue: string | null }) => void>();
  const button = {
    hidden: true,
    querySelector: () => label,
    setAttribute: () => {},
    removeAttribute: () => {},
    addEventListener: (name: string, handler: () => void) => listeners.set(name, handler),
  };
  const addEventListener = (name: string, handler: () => void) => listeners.set(name, handler);
  const media = { matches: prefersDark, addEventListener };
  let buttonReady = false;
  runInNewContext(script, {
    document: { documentElement: root, querySelectorAll: () => buttonReady ? [button] : [], addEventListener },
    window: { matchMedia: () => media, addEventListener },
    localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
  });
  const initialTheme = root.dataset.theme;
  buttonReady = true;
  listeners.get('DOMContentLoaded')!();
  return { root, label, button, listeners, media, initialTheme };
}

test('theme starts with the system setting and remembers a choice across pages', () => {
  const storage = new Map<string, string>();
  const first = loadPage(storage, true);
  assert.equal(first.initialTheme, 'dark');
  assert.equal(first.button.hidden, false);
  assert.equal(first.root.dataset.theme, 'dark');
  assert.equal(first.label.textContent, 'Light mode');

  first.listeners.get('click')!();
  assert.equal(first.root.dataset.theme, 'light');
  assert.equal(first.label.textContent, 'Dark mode');
  assert.equal(storage.get(storageKey), 'light');

  const next = loadPage(storage, true);
  assert.equal(next.root.dataset.theme, 'light');
  next.listeners.get('click')!();
  first.listeners.get('storage')!({ key: storageKey, newValue: 'dark' });
  assert.equal(first.root.dataset.theme, 'dark');
  assert.equal(loadPage(storage, false).root.dataset.theme, 'dark');
});

test('theme follows changes to the system setting until a visitor chooses a mode', () => {
  const page = loadPage(new Map(), false);
  page.media.matches = true;
  page.listeners.get('change')!();
  assert.equal(page.root.dataset.theme, 'dark');

  page.listeners.get('click')!();
  page.listeners.get('change')!();
  assert.equal(page.root.dataset.theme, 'light');
});
