import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { Config } from "@netlify/functions";
import { desc } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { referralLeads } from "../../db/schema.js";

const documentUrl = "https://drive.google.com/file/d/1BHwwaHHboNK1haEPToPSjYvXkHZBrxTs/view?usp=sharing";
const pageSize = 50;
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const json = (status: number, body: unknown) => Response.json(body, { status, headers });

function readLead(form: URLSearchParams) {
  const first_name = (form.get("first_name") ?? "").trim();
  const last_name = (form.get("last_name") ?? "").trim();
  const email = (form.get("email") ?? "").trim();
  if ([first_name, last_name].some(name => !name || name.length > 100 || /[\p{Cc}]/u.test(name))) return null;
  if (email.length > 254 || !/^[^\s@<>]+@[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+$/i.test(email)) return null;
  return { first_name, last_name, email };
}

const digest = (value: string) => createHash("sha256").update(value).digest();
type Lead = NonNullable<ReturnType<typeof readLead>>;

export function makeHandler({
  adminKey = () => Netlify.env.get("ADMIN_KEY"),
  save = async (lead: Lead) => { await getDb().insert(referralLeads).values({ ...lead, id: randomUUID() }); },
  list = async (offset: number) => getDb().select({
    first_name: referralLeads.first_name, last_name: referralLeads.last_name,
    email: referralLeads.email, created_at: referralLeads.created_at,
  }).from(referralLeads).orderBy(desc(referralLeads.created_at), desc(referralLeads.id)).limit(pageSize + 1).offset(offset),
} = {}) {
  return async (req: Request) => {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, "");
    if (path === "/api/admin/leads") {
      if (req.method !== "GET") return json(405, { error: "Use GET." });
      const expected = adminKey();
      const supplied = req.headers.get("x-admin-key");
      if (!expected || !supplied || !timingSafeEqual(digest(supplied), digest(expected))) return json(401, { error: "Wrong admin key." });
      const page = Number(url.searchParams.get("page") ?? 1);
      if (!Number.isInteger(page) || page < 1 || page > 1_000_000) return json(400, { error: "Invalid page." });
      try {
        const rows = await list((page - 1) * pageSize);
        return json(200, { leads: rows.slice(0, pageSize), hasMore: rows.length > pageSize });
      } catch {
        return json(503, { error: "Couldn’t load leads. Try again in a moment." });
      }
    }

    if (path !== "/api/referral-leads") return json(404, { error: "Not found." });
    if (req.method !== "POST") return json(405, { error: "Use POST." });
    const origin = req.headers.get("Origin");
    if (origin && origin !== url.origin) return json(403, { error: "Submit the form on SG Social Services." });
    if (req.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") return json(415, { error: "Submit the signup form." });
    const raw = await req.text().catch(() => null);
    if (raw === null || raw.length > 8192) return json(400, { error: "The signup could not be read." });
    const form = new URLSearchParams(raw);
    const lead = readLead(form);
    if (!lead || form.get("website")) return json(400, { error: "Enter your first name, last name and a valid email address." });

    try { await save(lead); }
    catch { return json(503, { error: "Couldn’t save your signup. Please try again." }); }

    return req.headers.get("Accept") === "application/json"
      ? json(201, { url: documentUrl })
      : new Response(null, { status: 303, headers: { ...headers, Location: documentUrl, "Referrer-Policy": "no-referrer" } });
  };
}

export default makeHandler();

export const config: Config = {
  path: ["/api/referral-leads", "/api/admin/leads"],
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
