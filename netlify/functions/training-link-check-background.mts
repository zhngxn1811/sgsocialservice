// POST /.netlify/functions/training-link-check-background   (admin: x-admin-key header)
// Checks course and calendar links on /training/ and saves the report shown on /admin/training.
import { REPORT_KEY, linkTargets, runLinkCheck, store, type LinkReport } from "../lib/training-links.mjs";
import { CATALOGUE } from "../lib/training-assistant.mjs";
import { directoryCourses } from "../lib/training-directory.mjs";

export default async (req: Request) => {
  const key = Netlify.env.get("ADMIN_KEY");
  if (req.method !== "POST" || !key || req.headers.get("x-admin-key") !== key) return new Response(null, { status: 401 });

  const blobs = store();
  const previous = await blobs.get(REPORT_KEY, { type: "json" }).catch(() => null) as LinkReport | null;
  const { courses } = await directoryCourses();
  const results = await runLinkCheck(linkTargets({ courses, calendars: CATALOGUE.calendars }), previous);
  const report: LinkReport = {
    checked_at: new Date().toISOString(),
    results,
  };
  await blobs.setJSON(REPORT_KEY, report);
  return new Response(null, { status: 202 });
};
