// GET /api/training/tms-courses
//   -> { updated, total, courses: [...] } courses published on SSI's Training Management System (TMS)
//      that aren't already listed in the training directory. Shown on /training/ under "More SSI courses".
// The TMS list is cached in Netlify Blobs and refreshed at most every 12 hours (and by the daily link check).
import type { Config } from "@netlify/functions";
import { getCatalogue, unlisted } from "../lib/training-links.mjs";
import { sgDay } from "../lib/usage.mjs";

const json = (status: number, body: unknown, cache = "no-store") => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": cache },
});

export default async (req: Request) => {
  if (req.method !== "GET") return json(405, { error: "Method not allowed" });
  const today = sgDay();
  const catalogue = await getCatalogue(today);
  if (!catalogue) return json(503, { error: "SSI's course list couldn't be loaded. Try again later." });
  const courses = unlisted(catalogue, today);
  return json(200, { updated: catalogue.updated, total: courses.length, courses }, "public, max-age=900");
};

export const config: Config = { path: "/api/training/tms-courses" };
