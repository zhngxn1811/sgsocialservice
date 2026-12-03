// GET /api/training/tms-courses
//   -> { updated, total, courses: [...] } courses published on SSI's Training Management System (TMS)
//      that aren't already listed in the training directory. Shown on /training/ under "More SSI courses".
// The TMS list is cached in Netlify Blobs and refreshed at most every 12 hours (and by the daily link check).
import type { Config } from "@netlify/functions";
import { getCatalogue, listedTmsIds, unlisted } from "../lib/training-links.mjs";
import { directoryCourses } from "../lib/training-directory.mjs";
import { sgDay } from "../lib/usage.mjs";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async (req: Request) => {
  if (req.method !== "GET") return json(405, { error: "Method not allowed" });
  const today = sgDay();
  try {
    const [catalogue, { courses: listings, hidden }] = await Promise.all([getCatalogue(today), directoryCourses(true)]);
    if (catalogue) {
      const courses = unlisted(catalogue, today, listedTmsIds({ courses: listings })).filter(course => !hidden.has(`tms-${course.id}`));
      return json(200, { updated: catalogue.updated, total: courses.length, courses });
    }
  } catch {}
  return json(503, { error: "SSI's course list couldn't be loaded. Try again later." });
};

export const config: Config = { path: "/api/training/tms-courses" };
