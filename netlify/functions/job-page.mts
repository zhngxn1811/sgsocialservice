// GET /jobs/<id>: the page for one job, with its description, requirements and an Apply button
// that opens the application page on the job portal. Closed jobs answer 410 so search engines drop them.
import type { Config, Context } from "@netlify/functions";
import { and, eq, gte, isNull, or, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { jobs } from "../../db/schema.js";
import { renderJobPage, renderNotFound } from "../lib/job-page.mjs";
import { isLinkOnlySubmission, isLive, type JobRecord } from "../lib/jobs.mjs";
import { canonicalOrigin } from "../lib/page-seo.mjs";
import { sgDay } from "../lib/usage.mjs";

const page = (status: number, html: string, cache: string) => new Response(html, {
  status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cache },
});

export default async (req: Request, context: Context) => {
  const id = String(context.params?.id || "");
  const base = canonicalOrigin;
  if (!/^[a-z0-9-]{3,140}$/.test(id)) return page(404, renderNotFound(base), "public, max-age=300");
  try {
    const db = getDb();
    const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1) as JobRecord[];
    const today = sgDay();
    if (!job || job.status === "pending" || (job.source === "submission" && (!isLive(job, today) || isLinkOnlySubmission(job)))) {
      return page(404, renderNotFound(base), "no-store");
    }
    const peers = isLive(job, today) ? await db.select({
      id: jobs.id, title: jobs.title, org: jobs.org, summary: jobs.summary,
      application_action: jobs.application_action,
    }).from(jobs).where(and(
      eq(jobs.status, "open"),
      or(isNull(jobs.closes_at), gte(jobs.closes_at, today)),
      sql`not (${jobs.source} = 'submission' and ${jobs.description} = '' and ${jobs.requirements} = '')`,
    )) : [];
    const { status, html } = renderJobPage(job, base, today, peers as Parameters<typeof renderJobPage>[3]);
    return page(status, html, "public, max-age=600");
  } catch {
    return page(503, renderNotFound(base, "This job couldn't load", "Something went wrong on our side. Try again in a moment, or"), "no-store");
  }
};

// preferStatic: the board's own files in /jobs/ (index.html, jobs.js, jobs.css) are served as files first.
export const config: Config = { path: "/jobs/:id", excludedPath: ["/jobs/post", "/jobs/post/"], preferStatic: true };
