import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { resourcePosts } from "../../db/schema.js";
import { resourceFields, resourceSlug, resourceSlugPattern } from "./resources.mjs";
import { sgDay } from "./usage.mjs";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function manageResources(req: Request) {
  try {
    const db = getDb();
    if (req.method === "GET") {
      const posts = await db.select().from(resourcePosts).orderBy(desc(resourcePosts.updated_at), resourcePosts.title);
      return json(200, { posts });
    }
    if (req.method !== "POST") return json(405, { error: "Method not allowed." });
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return json(415, { error: "Send changes as JSON." });
    const raw = await req.text();
    if (raw.length > 250_000) return json(413, { error: "The post is too long." });
    const input = (() => { try { return JSON.parse(raw); } catch { return null; } })();
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(400, { error: "Invalid post action." });

    const { action, slug } = input;
    if (slug != null && (typeof slug !== "string" || !resourceSlugPattern.test(slug))) return json(400, { error: "Invalid post address." });

    if (action === "delete" && slug) {
      const [removed] = await db.delete(resourcePosts).where(eq(resourcePosts.slug, slug)).returning({ slug: resourcePosts.slug });
      return removed ? json(200, removed) : json(404, { error: "Post not found." });
    }

    if (action !== "save" && action !== "publish" && (action !== "archive" || !slug)) return json(400, { error: "Invalid post action." });
    const fields = resourceFields(input);
    if (!fields) return json(400, { error: "Enter a title, byline, summary and article within the length limits." });

    if (!slug) {
      const newSlug = resourceSlug(fields.title);
      const values = {
        ...fields,
        slug: newSlug,
        status: action === "publish" ? "published" as const : "draft" as const,
        published_on: action === "publish" ? sgDay() : null,
      };
      const [created] = await db.insert(resourcePosts).values(values).onConflictDoNothing().returning({ slug: resourcePosts.slug });
      if (created) return json(201, created);
      const [alternate] = await db.insert(resourcePosts).values({ ...values, slug: `${newSlug}-${randomUUID().slice(0, 8)}` }).returning({ slug: resourcePosts.slug });
      return json(201, alternate);
    }

    const [updated] = await db.update(resourcePosts).set({
      ...fields, updated_at: sql`now()`,
      ...(action === "publish" ? { status: "published" as const, published_on: sql`coalesce(${resourcePosts.published_on}, ${sgDay()}::date)` } : {}),
      ...(action === "archive" ? { status: "archived" as const } : {}),
    }).where(eq(resourcePosts.slug, slug)).returning({ slug: resourcePosts.slug });
    return updated ? json(200, updated) : json(404, { error: "Post not found." });
  } catch {
    return json(500, { error: "Couldn’t manage resources. Try again in a moment." });
  }
}
