import { readFile } from "node:fs/promises";
import type { Config } from "@netlify/functions";
import { eq, ne, max } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { jobs, resourcePosts, trainingCourses, trainingDirectoryFreshness } from "../../db/schema.js";
import { isLinkOnlySubmission, isLive, type JobRecord } from "../lib/jobs.mjs";
import { breadcrumbs, canonicalOrigin, freshness, jsonLd, sitemapXml } from "../lib/page-seo.mjs";
import { CATALOGUE } from "../lib/training-assistant.mjs";
import { sgDay } from "../lib/usage.mjs";

const latest = (dates: (string | null | undefined)[]) => dates.flatMap(date => date ? [date.length === 10 ? date : sgDay(new Date(date))] : []).sort().at(-1);
const asset = (filename: string) => readFile(`dist/_seo/${filename}`, "utf8");

async function jobRows() {
  return await getDb().select().from(jobs).where(ne(jobs.status, "pending")) as (JobRecord & { updated_at: string })[];
}

async function trainingDate() {
  const db = getDb();
  const [[published], [changed]] = await Promise.all([
    db.select({ date: max(trainingCourses.published_on) }).from(trainingCourses).where(eq(trainingCourses.status, "published")),
    db.select({ date: trainingDirectoryFreshness.changed_at }).from(trainingDirectoryFreshness),
  ]);
  return latest([CATALOGUE.updated, published?.date, changed?.date]);
}

async function sitemap() {
  const entries = new Map<string, string | undefined>(JSON.parse(await asset("sitemap.json")));
  const db = getDb();
  const [jobList, coursesUpdated, posts] = await Promise.all([
    jobRows(),
    trainingDate(),
    db.select({ slug: resourcePosts.slug, updated: resourcePosts.updated_at }).from(resourcePosts)
      .where(eq(resourcePosts.status, "published")),
  ]);
  const today = sgDay();
  entries.set("/jobs/", latest(jobList.map(job => job.updated_at)));
  entries.set("/training/", coursesUpdated);
  entries.set("/resources/", latest(posts.map(post => post.updated)));
  jobList.filter(job => isLive(job, today) && !isLinkOnlySubmission(job))
    .forEach(job => entries.set(`/jobs/${encodeURIComponent(job.id)}/`, latest([job.updated_at])));
  posts.forEach(post => entries.set(`/resources/${encodeURIComponent(post.slug)}/`, latest([post.updated])));
  return sitemapXml(canonicalOrigin, [...entries]);
}

export default async (req: Request) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const pathname = new URL(req.url).pathname;
  const xml = pathname === "/sitemap.xml";
  const board = pathname.startsWith("/training") ? "training" : "jobs";
  const headers = { "Content-Type": xml ? "application/xml; charset=utf-8" : "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" };
  try {
    if (xml) {
      const body = await sitemap();
      return new Response(req.method === "HEAD" ? null : body, { headers });
    }
    let html = await asset(`${board}.txt`);
    try {
      const updated = board === "training" ? await trainingDate() : latest((await jobRows()).map(job => job.updated_at));
      if (updated) {
        html = html.replace(/<!-- data-freshness -->[\s\S]*?<!-- \/data-freshness -->/, () => freshness(updated));
        const route = `/${board}/`;
        const url = canonicalOrigin + route;
        const label = board === "jobs" ? "Jobs" : "Training";
        html = html.replace(/<!-- page-data -->[\s\S]*?<!-- \/page-data -->/, () => jsonLd({ "@graph": [
          breadcrumbs(canonicalOrigin, [label, route]),
          { "@type": "WebPage", "@id": `${url}#page`, url, dateModified: updated },
        ] }));
      }
    } catch {
      // The page shell still works when the data API is temporarily unavailable.
    }
    return new Response(req.method === "HEAD" ? null : html, { headers });
  } catch {
    return new Response("Temporarily unavailable", { status: 503, headers: { "Retry-After": "300" } });
  }
};

export const config: Config = { path: ["/jobs/", "/training/", "/sitemap.xml"] };
