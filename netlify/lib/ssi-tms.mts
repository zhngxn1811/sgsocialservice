// NCSS Social Service Institute's Training Management System (TMS), https://tms.ssi.gov.sg/
//
// The TMS is a JavaScript app, so its course pages always load (even for a course that has been
// taken down). To know whether a course is still published, ask the same public API the TMS page uses:
//   POST /student/api/v1/coursecatalogue/paging   every published course, a page at a time
//   GET  /student/api/v1/coursecatalogue/<id>     one course; an unpublished course comes back with an error code
// Course pages live at /student/course/detail/<id>.

export const TMS_ORIGIN = "https://tms.ssi.gov.sg";
const API = `${TMS_ORIGIN}/student/api/v1/coursecatalogue`;
const HEADERS = { "Accept": "application/json", "User-Agent": "SGSocialServices-Training/1.0 (+https://sgsocialservices.app/training/)" };
const OPEN_FOR_APPLICATION = 22; // the TMS's own intake status code

export type TmsCourse = {
  id: string;          // TMS catalogue id, used in the course page address
  code: string;        // SSI course code, e.g. SST0595
  title: string;
  category: string;    // e.g. "Mental Health", "Children & Youth"
  type: string;        // e.g. "Facilitated Classroom Training", "Asynch E-learning"
  next_intake: string | null; // YYYY-MM-DD (Singapore time) of the next published intake, if any
  open: boolean;       // the TMS shows "Open for application"
  url: string;
};

type Fetch = typeof fetch;

export const tmsCourseUrl = (id: string) => `${TMS_ORIGIN}/student/course/detail/${id}`;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The TMS id inside a course page link, or null when the link isn't a TMS course page.
export function tmsCourseId(link: unknown): string | null {
  if (typeof link !== "string") return null;
  const m = /^https:\/\/tms\.ssi\.gov\.sg\/(?:student\/)?course\/detail\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(link.trim());
  return m && GUID.test(m[1]) ? m[1].toLowerCase() : null;
}

// TMS times are UTC; Singapore is UTC+8, so 16:00Z is midnight the next day in Singapore.
const sgDate = (iso: unknown) => {
  const t = Date.parse(String(iso || ""));
  return Number.isFinite(t) ? new Date(t + 8 * 3600e3).toISOString().slice(0, 10) : null;
};
const clean = (s: unknown, max = 300) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function toTmsCourse(item: any, today: string): TmsCourse | null {
  const id = String(item?.id || "").toLowerCase();
  const title = clean(item?.courseName);
  if (!GUID.test(id) || !title) return null;
  const intakes = (Array.isArray(item.studentCourseIntakeTimes) ? item.studentCourseIntakeTimes : [])
    .map((t: any) => sgDate(t?.courseIntakeStartTime)).filter((d: string | null): d is string => !!d && d >= today).sort();
  return {
    id, title,
    code: clean(item.courseCode, 40),
    category: clean(item.courseCategory, 80),
    type: clean(item.courseType, 80),
    next_intake: intakes[0] || null,
    open: item.intakeStatus === OPEN_FOR_APPLICATION,
    url: tmsCourseUrl(id),
  };
}

// Every published course on the TMS, A to Z. Throws if the TMS can't be read, so callers can keep their last copy.
export async function fetchTmsCatalogue(today: string, fetchFn: Fetch = fetch): Promise<TmsCourse[]> {
  const out = new Map<string, TmsCourse>();
  const pageSize = 50;
  for (let page = 1, pages = 1; page <= pages && page <= 20; page++) {
    const r = await fetchFn(`${API}/paging`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ pageIndex: page, pageSize, filters: {}, searchContent: "", isAscending: false, isInterestedPage: false }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`TMS course list: ${r.status}`);
    const body: any = await r.json();
    const data = body?.data;
    if (!data || !Array.isArray(data.items)) throw new Error("TMS course list: unexpected reply");
    pages = Math.ceil((Number(data.totalItemsCount) || 0) / pageSize);
    for (const item of data.items) {
      const c = toTmsCourse(item, today);
      if (c) out.set(c.id, c);
    }
  }
  if (!out.size) throw new Error("TMS course list: no courses");
  return [...out.values()].sort((a, b) => a.title.localeCompare(b.title));
}

// "ok": still published. "missing": the TMS says the course isn't published. null: couldn't tell (network, outage).
export type TmsCheck = { state: "ok" | "missing" | null; title?: string };
export async function checkTmsCourse(id: string, fetchFn: Fetch = fetch): Promise<TmsCheck> {
  if (!GUID.test(id)) return { state: "missing" };
  try {
    const r = await fetchFn(`${API}/${id}`, { headers: HEADERS, signal: AbortSignal.timeout(8_000) });
    if (r.status === 404) return { state: "missing" };
    if (!r.ok) return { state: null };
    const body: any = await r.json();
    if (body?.data?.id || body?.data?.courseId) return { state: "ok", title: clean(body.data.courseName) };
    // Unpublished or removed courses: { status: 1800, errorCode: 1004, message: "CourseCatalogue" }
    if (body && !body.data && (body.errorCode || body.status === 1800)) return { state: "missing" };
    return { state: null };
  } catch {
    return { state: null };
  }
}
