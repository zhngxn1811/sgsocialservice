// POST /.netlify/functions/training-link-check-background   (admin: x-admin-key header)
// Checks every course page and calendar link on /training/, refreshes the cached TMS course list,
// and saves the report shown on /admin/training. Started each morning by training-link-check-scheduled.
import { REPORT_KEY, linkTargets, refreshCatalogue, runLinkCheck, ssiWithoutTms, store, type LinkReport } from "../lib/training-links.mjs";
import { sgDay } from "../lib/usage.mjs";
import { CATALOGUE } from "../lib/training-assistant.mjs";
import { directoryCourses } from "../lib/training-directory.mjs";

export default async (req: Request) => {
  const key = Netlify.env.get("ADMIN_KEY");
  if (req.method !== "POST" || !key || req.headers.get("x-admin-key") !== key) return new Response(null, { status: 401 });

  const blobs = store();
  const previous = await blobs.get(REPORT_KEY, { type: "json" }).catch(() => null) as LinkReport | null;
  const [{ courses }, catalogue] = await Promise.all([directoryCourses(), refreshCatalogue(sgDay()).catch(() => null)]);
  const results = await runLinkCheck(linkTargets({ courses, calendars: CATALOGUE.calendars }), previous);
  const report: LinkReport = {
    checked_at: new Date().toISOString(),
    results,
    ssi_without_tms: ssiWithoutTms({ courses }),
    tms_courses: catalogue ? catalogue.courses.length : null,
  };
  await blobs.setJSON(REPORT_KEY, report);
  return new Response(null, { status: 202 });
};
