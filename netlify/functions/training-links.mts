// GET /api/admin/training-links   (admin: x-admin-key header)
//   -> the latest link check report for the training directory, for /admin/training.
// Checks run every morning (training-link-check-scheduled) or on demand from the admin page.
import type { Config } from "@netlify/functions";
import { REPORT_KEY, ssiWithoutTms, store, type LinkReport } from "../lib/training-links.mjs";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

export default async (req: Request) => {
  const key = Netlify.env.get("ADMIN_KEY");
  if (!key || req.headers.get("x-admin-key") !== key) return json(401, { error: "Wrong admin key." });
  if (req.method !== "GET") return json(405, { error: "Method not allowed" });
  try {
    const report = await store().get(REPORT_KEY, { type: "json" }) as LinkReport | null;
    return json(200, { report, ssi_without_tms: ssiWithoutTms() });
  } catch {
    return json(500, { error: "Couldn't load the link report. Try again in a moment." });
  }
};

export const config: Config = { path: "/api/admin/training-links" };
