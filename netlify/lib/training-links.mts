import { getStore } from "@netlify/blobs";
import { checkJobLink } from "./job-link-check.mjs";

export type LinkState = "ok" | "broken" | "unverified";
export type LinkResult = {
  key: string;            // course id, or "calendar:<name>"
  kind: "course" | "calendar";
  title: string;
  provider: string;
  url: string;
  state: LinkState;
  code: number | null;    // HTTP status when known
  detail: string;         // what went wrong, in plain words
  failing_since: string | null; // first check (ISO time) in the current run of failures
};
export type LinkReport = {
  checked_at: string;
  results: LinkResult[];
};

type Course = { id: string; title: string; provider: string; url: string };
type Calendar = { name: string; url: string };
type Target = Pick<LinkResult, "key" | "kind" | "title" | "provider" | "url">;

export const STORE = "training";
export const REPORT_KEY = "link-report";
export const store = () => getStore(STORE);

export function linkTargets(d: { courses: Course[]; calendars: Calendar[] }): Target[] {
  return [
    ...d.courses.map(c => ({ key: c.id, kind: "course" as const, title: c.title, provider: c.provider, url: c.url })),
    ...d.calendars.map(c => ({ key: `calendar:${c.name}`, kind: "calendar" as const, title: c.name, provider: c.name, url: c.url })),
  ];
}

export function classifyStatus(code: number | null): { state: LinkState; detail: string } {
  if (code === null) return { state: "unverified", detail: "No response (timed out, refused or redirected somewhere we can't follow)" };
  if (code >= 200 && code < 300) return { state: "ok", detail: "" };
  if (code === 404) return { state: "broken", detail: "Page not found (404)" };
  if (code === 410) return { state: "broken", detail: "Page removed (410)" };
  if (code >= 500) return { state: "broken", detail: `The provider's site returned an error (${code})` };
  if (code === 401 || code === 403 || code === 429) return { state: "unverified", detail: `The site blocked our automatic check (${code}). Open it to confirm` };
  return { state: "unverified", detail: `Unexpected reply (${code}). Open it to confirm` };
}

type Deps = {
  checkPage?: (url: string) => Promise<number | null>;
  now?: () => Date;
};

export async function runLinkCheck(targets: Target[], previous: LinkReport | null, deps: Deps = {}): Promise<LinkResult[]> {
  const checkPage = deps.checkPage || (url => checkJobLink(url));
  const now = (deps.now || (() => new Date()))().toISOString();
  const before = new Map((previous?.results || []).map(r => [`${r.key}|${r.url}`, r]));
  const results: LinkResult[] = [];
  for (let i = 0; i < targets.length; i += 6) {
    results.push(...await Promise.all(targets.slice(i, i + 6).map(async t => {
      const code = await checkPage(t.url);
      const verdict = classifyStatus(code);
      const prior = before.get(`${t.key}|${t.url}`);
      const failing_since = verdict.state === "ok" ? null : (prior && prior.state !== "ok" && prior.failing_since) || now;
      return { ...t, ...verdict, code, failing_since };
    })));
  }
  return results;
}
