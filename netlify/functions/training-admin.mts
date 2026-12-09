import { randomUUID } from "node:crypto";
import type { Config } from "@netlify/functions";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { manageResources } from "../lib/resources-admin.mjs";
import { hiddenTrainingCourses, trainingCourses } from "../../db/schema.js";
import { CATALOGUE } from "../lib/training-assistant.mjs";
import { courseFields, directoryCourses, isTmsUrl } from "../lib/training-directory.mjs";
import { sgDay } from "../lib/usage.mjs";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async (req: Request) => {
  const key = Netlify.env.get("ADMIN_KEY");
  if (!key || req.headers.get("x-admin-key") !== key) return json(401, { error: "Wrong admin key." });
  if (new URL(req.url).pathname.replace(/\/$/, "") === "/api/admin/resources") return manageResources(req);
  try {
    const db = getDb();
    const today = sgDay();
    if (req.method === "GET") {
      const [{ courses, hidden }, submissions] = await Promise.all([
        directoryCourses(true, db),
        db.select().from(trainingCourses).orderBy(desc(trainingCourses.created_at)),
      ]);
      return json(200, {
        submissions: submissions.filter(row => row.email !== null),
        listings: courses.map(({ id, title, provider, url }) => ({ id, title, provider, url, hidden: hidden.has(id) })),
      });
    }
    if (req.method !== "POST") return json(405, { error: "Method not allowed." });
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return json(415, { error: "Send changes as JSON." });
    const raw = await req.text();
    if (raw.length > 16_000) return json(413, { error: "The course details are too long." });
    const body = (() => { try { return JSON.parse(raw); } catch { return null; } })();
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "Invalid course action." });

    if (body.action === "add") {
      if (typeof body.url === "string" && isTmsUrl(body.url)) return json(400, { error: "SSI TMS courses are no longer listed." });
      const details = courseFields(body);
      if (!details) return json(400, { error: "Enter a title, provider, description and valid HTTPS course link." });
      await db.insert(trainingCourses).values({ ...details, id: `listing-${randomUUID()}`, status: "published", published_on: today });
      return json(201, { ok: true });
    }

    const id = body.id;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,150}$/i.test(id)) return json(400, { error: "Invalid course ID." });
    if (body.action === "publish" || body.action === "reject") {
      if (body.action === "publish") {
        const [pending] = await db.select({ url: trainingCourses.url }).from(trainingCourses)
          .where(and(eq(trainingCourses.id, id), eq(trainingCourses.status, "pending")));
        if (pending && isTmsUrl(pending.url)) return json(400, { error: "SSI TMS courses are no longer listed." });
      }
      const changes = body.action === "publish" ? { status: "published", published_on: today } : { status: "rejected" };
      const updated = await db.update(trainingCourses).set(changes)
        .where(and(eq(trainingCourses.id, id), eq(trainingCourses.status, "pending"))).returning({ id: trainingCourses.id });
      return updated.length ? json(200, { ok: true }) : json(409, { error: "This submission is no longer pending. Refresh the list." });
    }
    if (body.action === "restore") {
      await db.delete(hiddenTrainingCourses).where(eq(hiddenTrainingCourses.id, id));
      return json(200, { ok: true });
    }
    if (body.action === "remove") {
      if (!CATALOGUE.courses.some(course => course.id === id)) {
        const [listing] = await db.select({ id: trainingCourses.id }).from(trainingCourses)
          .where(and(eq(trainingCourses.id, id), eq(trainingCourses.status, "published")));
        if (!listing) return json(404, { error: "Listing not found." });
      }
      await db.insert(hiddenTrainingCourses).values({ id }).onConflictDoNothing();
      return json(200, { ok: true });
    }
    return json(400, { error: "Invalid course action." });
  } catch {
    return json(500, { error: "Couldn't manage training courses. Try again in a moment." });
  }
};

export const config: Config = { path: ["/api/admin/training-courses", "/api/admin/resources"] };
