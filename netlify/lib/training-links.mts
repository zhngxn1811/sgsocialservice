// Link checks for the training directory (/admin/training).
//
// Checks every course page and training calendar link in public/training/courses.json:
//   - SSI TMS course pages: asks the TMS whether the course is still published (the page itself always loads)
//   - everything else: requests the page, following redirects, and reads the status code
// The latest report and the cached TMS course list are kept in Netlify Blobs (store "training").
import { getStore } from "@netlify/blobs";
import data from "../../public/training/courses.json" with { type: "json" };
import { checkJobLink } from "./job-link-check.mjs";
import { checkTmsCourse, fetchTmsCatalogue, tmsCourseId, type TmsCheck, type TmsCourse } from "./ssi-tms.mjs";

export type LinkState = "ok" | "broken" | "unverified";
export type LinkResult = {
  key: string;            // course id, or "calendar:<name>"
  kind: "course" | "calendar";
  title: string;
  provider: string;
  url: string;
  tms: boolean;           // an SSI TMS course page
  state: LinkState;
  code: number | null;    // HTTP status when known
  detail: string;         // what went wrong, in plain words
  failing_since: string | null; // first check (ISO time) in the current run of failures
};
export type LinkReport = {
  checked_at: string;
  results: LinkResult[];
  ssi_without_tms: { key: string; title: string; url: string }[]; // SSI listings that don't link to a TMS course page
  tms_courses: number | null;   // how many courses the TMS publishes (null if it couldn't be read)
};

type Course = { id: string; title: string; provider: string; provider_type: string; url: string };
type Calendar = { name: string; url: string };
type Target = Pick<LinkResult, "key" | "kind" | "title" | "provider" | "url" | "tms">;

export const STORE = "training";
export const REPORT_KEY = "link-report";
export const CATALOGUE_KEY = "tms-catalogue";
export const store = () => getStore(STORE);

export function linkTargets(d: { courses: Course[]; calendars?: Calendar[] } = data as any): Target[] {
  return [
    ...d.courses.map(c => ({ key: c.id, kind: "course" as const, title: c.title, provider: c.provider, url: c.url, tms: !!tmsCourseId(c.url) })),
    ...(d.calendars || []).map(c => ({ key: `calendar:${c.name}`, kind: "calendar" as const, title: c.name, provider: c.name, url: c.url, tms: false })),
  ];
}

// SSI listings still pointing at a general page rather than their TMS course page.
export function ssiWithoutTms(d: { courses: Course[] } = data as any) {
  return d.courses.filter(c => c.provider_type === "ssi" && !tmsCourseId(c.url)).map(c => ({ key: c.id, title: c.title, url: c.url }));
}

// The TMS course ids already listed in the directory.
export function listedTmsIds(d: { courses: Course[] } = data as any): Set<string> {
  return new Set(d.courses.map(c => tmsCourseId(c.url)).filter((id): id is string => !!id));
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

export function classifyTms(check: TmsCheck): { state: LinkState; detail: string } {
  if (check.state === "ok") return { state: "ok", detail: "" };
  if (check.state === "missing") return { state: "broken", detail: "No longer published on SSI's TMS" };
  return { state: "unverified", detail: "Couldn't reach SSI's TMS" };
}

type Deps = {
  checkPage?: (url: string) => Promise<number | null>;
  checkTms?: (id: string) => Promise<TmsCheck>;
  now?: () => Date;
};

export async function runLinkCheck(targets: Target[], previous: LinkReport | null, deps: Deps = {}): Promise<LinkResult[]> {
  const checkPage = deps.checkPage || (url => checkJobLink(url));
  const checkTms = deps.checkTms || (id => checkTmsCourse(id));
  const now = (deps.now || (() => new Date()))().toISOString();
  const before = new Map((previous?.results || []).map(r => [`${r.key}|${r.url}`, r]));
  const results: LinkResult[] = [];
  for (let i = 0; i < targets.length; i += 6) {
    results.push(...await Promise.all(targets.slice(i, i + 6).map(async t => {
      let verdict: { state: LinkState; detail: string }, code: number | null = null;
      const id = tmsCourseId(t.url);
      if (id) verdict = classifyTms(await checkTms(id));
      else verdict = classifyStatus(code = await checkPage(t.url));
      const prior = before.get(`${t.key}|${t.url}`);
      const failing_since = verdict.state === "ok" ? null : (prior && prior.state !== "ok" && prior.failing_since) || now;
      return { ...t, ...verdict, code, failing_since };
    })));
  }
  return results;
}

// ---------- cached TMS course list ----------
export type Catalogue = { updated: string; courses: TmsCourse[] };
const MAX_AGE_MS = 12 * 3600e3;

export async function refreshCatalogue(today: string, fetchFn?: typeof fetch): Promise<Catalogue> {
  const catalogue = { updated: new Date().toISOString(), courses: await fetchTmsCatalogue(today, fetchFn) };
  await store().setJSON(CATALOGUE_KEY, catalogue);
  return catalogue;
}

// The cached list, refreshed when it's more than 12 hours old. Falls back to the old copy if the TMS is down.
export async function getCatalogue(today: string): Promise<Catalogue | null> {
  const cached = await store().get(CATALOGUE_KEY, { type: "json" }).catch(() => null) as Catalogue | null;
  if (cached && Date.now() - Date.parse(cached.updated) < MAX_AGE_MS) return cached;
  try {
    return await refreshCatalogue(today);
  } catch {
    return cached;
  }
}

// TMS courses not already in the directory, with intakes that have passed dropped.
export function unlisted(catalogue: Catalogue, today: string, listed = listedTmsIds()): TmsCourse[] {
  return catalogue.courses
    .filter(c => !listed.has(c.id))
    .map(c => ({ ...c, next_intake: c.next_intake && c.next_intake >= today ? c.next_intake : null }));
}
