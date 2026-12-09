import { eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { hiddenTrainingCourses, trainingCourses } from "../../db/schema.js";
import { CATALOGUE, type Course } from "./training-assistant.mjs";

function isTmsHost(hostname: string) {
  return hostname.replace(/\.$/, "") === "tms.ssi.gov.sg";
}

export function isTmsUrl(url: string) {
  try {
    return isTmsHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function courseFields(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const body = input as Record<string, unknown>;
  const title = field(body.title, 200);
  const provider = field(body.provider, 200);
  const description = field(body.description, 2500);
  const dates = field(body.dates ?? "", 150);
  const fees = field(body.fees ?? "", 200);
  const rawUrl = field(body.url, 600);
  if (!title || !provider || !description || !rawUrl || dates === null || fees === null) return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.href.length > 600 || isTmsHost(url.hostname)) return null;
    return { title, provider, description, dates, fees, url: url.href };
  } catch {
    return null;
  }
}

function field(value: unknown, max: number) {
  if (typeof value !== "string" || value.length > max || value.includes("\0")) return null;
  return value.trim();
}

export function formCourse(input: { id?: unknown; form_name?: unknown; data?: Record<string, unknown> } | undefined) {
  if (input?.form_name !== "training-course" || !input.data || input.data["bot-field"]) return null;
  const id = field(input.id, 128);
  const email = field(input.data.email, 254);
  const details = courseFields({ ...input.data, title: input.data["course-title"], url: input.data["course-url"] });
  if (!id || !/^[\da-z-]+$/i.test(id) || !email || !/^[^\s@]+@[^\s@]+$/.test(email) || !details) return null;
  return { id: `submitted-${id}`, ...details, email };
}

export function publicCourse(row: typeof trainingCourses.$inferSelect): Course {
  return {
    id: row.id, title: row.title, provider: row.provider, summary: row.description, url: row.url,
    provider_type: "", approaches: [], professions: [], level: "", format: "", duration: "",
    next_run: row.dates || "See course page for dates", next_date: null, funding: [], cpd: "", course_code: "",
    fees: [], fees_note: row.fees, accreditation: [], grants: [], checked: row.published_on || row.created_at.slice(0, 10),
  };
}

export async function hiddenCourseIds(db = getDb()) {
  return new Set((await db.select().from(hiddenTrainingCourses)).map(row => row.id));
}

export async function directoryCourses(includeHidden = false, db = getDb()) {
  const [published, hidden] = await Promise.all([
    db.select().from(trainingCourses).where(eq(trainingCourses.status, "published")),
    hiddenCourseIds(db),
  ]);
  const courses = CATALOGUE.courses.concat(published.map(publicCourse)).filter(course => !isTmsUrl(course.url));
  return { courses: includeHidden ? courses : courses.filter(course => !hidden.has(course.id)), hidden };
}

export async function loadPublishedCourses(): Promise<Course[]> {
  return (await directoryCourses()).courses;
}
