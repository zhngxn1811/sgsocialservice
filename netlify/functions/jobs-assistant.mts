// POST /api/jobs-assistant  { messages: [{ role: "user" | "assistant", content }] }
//   -> streamed job recommendations (text/plain), from the jobs open on the board today.
// A separate assistant from the directory's case assistant, with its own daily cap (JOBS_ASSISTANT_DAILY_CAP).
// The conversation lives in the person's browser. Nothing they type is stored or logged here.
import type { Config, Context } from "@netlify/functions";
import { streamAnswer } from "../lib/assistant-generation.mjs";
import { withCors } from "../lib/cors.mjs";
import { buildSystem, pickJobs, validateMessages, type AssistantJob } from "../lib/jobs-assistant.mjs";
import { loadOpenJobs } from "../lib/open-jobs.mjs";
import { assistantCapReached, countServerUse, jobsAssistantDailyCap, sgDay } from "../lib/usage.mjs";

const MODEL = process.env.JOBS_CLAUDE_MODEL || process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

export function makeHandler(load: (today: string) => Promise<AssistantJob[]> = loadOpenJobs) {
  return withCors(async (req: Request, context: Context) => {
    if (req.method !== "POST") return json(405, { error: "Use POST." });

    let body: unknown;
    try { body = await req.json(); } catch { return json(400, { error: "Send the conversation as JSON." }); }
    const checked = validateMessages(body);
    if ("error" in checked) return json(400, { error: checked.error });

    // Site-wide daily cap for this assistant, so costs can't run away. Resets at midnight SGT.
    if (await assistantCapReached(jobsAssistantDailyCap(), sgDay(), "jobs_assistant")) {
      countServerUse("jobs_assistant_capped", p => context?.waitUntil?.(p));
      return json(429, { error: "The jobs assistant has reached today's limit. It resets at midnight. You can still browse and filter the jobs below." });
    }

    const today = sgDay();
    let open: AssistantJob[];
    try { open = await load(today); }
    catch { return json(503, { error: "Jobs couldn't load just now. Try again in a moment." }); }

    // Count this use for the stats dashboard. Only "+1 jobs assistant use today" is stored, never the conversation.
    countServerUse("jobs_assistant", p => context?.waitUntil?.(p));

    const base = (process.env.SITE_URL || process.env.URL || new URL(req.url).origin).replace(/\/$/, "");
    const system = buildSystem({ jobs: pickJobs(open, checked.messages, today, 20), total: open.length, base, today });
    return streamAnswer("jobs", MODEL, system, checked.messages, req.signal);
  });
}

export default makeHandler();

export const config: Config = {
  path: "/api/jobs-assistant",
  // Netlify's built-in rate limiting: 10 requests per IP per minute
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
