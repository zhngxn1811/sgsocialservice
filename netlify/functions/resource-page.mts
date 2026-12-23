import { canonicalOrigin } from "../lib/page-seo.mjs";
import type { Config, Context } from "@netlify/functions";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { resourcePosts } from "../../db/schema.js";
import { renderResourceError, renderResourceIndex, renderResourcePost, resourceSlugPattern } from "../lib/resources.mjs";

const card = {
  slug: resourcePosts.slug, title: resourcePosts.title, author: resourcePosts.author,
  summary: resourcePosts.summary, published_on: resourcePosts.published_on, updated_at: resourcePosts.updated_at,
};

export default async (req: Request, context: Context) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const base = canonicalOrigin;
  const page = (status: number, html: string) => new Response(req.method === "HEAD" ? null : html, {
    status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
  const slug = context.params?.slug;
  if (slug && (slug.length > 120 || !resourceSlugPattern.test(slug))) return page(404, renderResourceError(base));
  try {
    const db = getDb();
    const published = eq(resourcePosts.status, "published");
    if (slug) {
      const [post] = await db.select({ ...card, body: resourcePosts.body }).from(resourcePosts)
        .where(and(published, eq(resourcePosts.slug, slug)));
      return post ? page(200, renderResourcePost(post, base)) : page(404, renderResourceError(base));
    }
    const posts = await db.select(card).from(resourcePosts).where(published).orderBy(desc(resourcePosts.published_on), resourcePosts.title);
    return page(200, renderResourceIndex(posts, base));
  } catch {
    return page(503, renderResourceError(base, true));
  }
};

export const config: Config = { path: ["/resources", "/resources/:slug"] };
