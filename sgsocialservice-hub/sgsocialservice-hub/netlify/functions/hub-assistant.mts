// POST /api/hub-assistant  { messages: [{ role: "user" | "assistant", content }] }
//   -> streamed answer (text/plain) drawing on all three: the services directory, the jobs board and the training courses.
// The all-in-one assistant for the landing page, with its own daily cap (HUB_ASSISTANT_DAILY_CAP).
// The conversation lives in the person's browser. Nothing they type is stored or logged here.
import Anthropic from "@anthropic-ai/sdk";
import type { Config, Context } from "@netlify/functions";
import { withCors } from "../lib/cors.mjs";
import { liveEmployers } from "../lib/hiring.mjs";
import { SERVICES, buildSystem, validateMessages, type HubData } from "../lib/hub-assistant.mjs";
import { CATALOGUE } from "../lib/training-assistant.mjs";
import { eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { jobs as jobsTable } from "../../db/schema.js";
import { isLive, toPublic, type JobRecord, type PublicJob } from "../lib/jobs.mjs";
import { assistantCapReached, countServerUse, hubAssistantDailyCap, sgDay } from "../lib/usage.mjs";

const MODEL = process.env.HUB_CLAUDE_MODEL || process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

// Today's open jobs, read the same way as the jobs board. Swappable in tests.
export async function loadOpenJobs(today: string): Promise<PublicJob[]> {
  const rows = await getDb().select().from(jobsTable).where(eq(jobsTable.status, "open")) as JobRecord[];
  return rows.filter(j => isLive(j, today)).map(toPublic);
}

export function makeHandler(loadJobs: (today: string) => Promise<PublicJob[]> = loadOpenJobs) {
  return withCors(async (req: Request, context: Context) => {
    if (req.method !== "POST") return json(405, { error: "Use POST." });

    let body: unknown;
    try { body = await req.json(); } catch { return json(400, { error: "Send the conversation as JSON." }); }
    const checked = validateMessages(body);
    if ("error" in checked) return json(400, { error: checked.error });

    // Site-wide daily cap for this assistant, so costs can't run away. Resets at midnight SGT.
    if (await assistantCapReached(hubAssistantDailyCap(), sgDay(), "hub_assistant")) {
      countServerUse("hub_assistant_capped", p => context?.waitUntil?.(p));
      return json(429, { error: "The assistant has reached today's limit. It resets at midnight. You can still browse the directory, jobs board and training courses." });
    }

    const today = sgDay();
    // If the jobs database can't be read, the assistant still answers referral and training questions.
    let jobs: PublicJob[] = [], jobsAvailable = true;
    try { jobs = await loadJobs(today); } catch { jobsAvailable = false; }

    // Count this use for the stats dashboard. Only "+1 use today" is stored, never the conversation.
    countServerUse("hub_assistant", p => context?.waitUntil?.(p));

    const base = (process.env.SITE_URL || process.env.URL || new URL(req.url).origin).replace(/\/$/, "");
    const data: HubData = { services: SERVICES, jobs, jobsAvailable, employers: liveEmployers(today), courses: CATALOGUE.courses };
    const system = buildSystem({ data, messages: checked.messages, today, base });
    const messages: Anthropic.MessageParam[] = checked.messages.map(m => ({ role: m.role, content: m.content }));

    const anthropic = new Anthropic();
    const enc = new TextEncoder();
    let stream: ReturnType<typeof anthropic.messages.stream> | undefined;
    let cancelled = false;

    const out = new ReadableStream({
      async start(controller) {
        try {
          while (!cancelled) {
            stream = anthropic.messages.stream({
              model: MODEL,
              // A per-request chunk size, not a limit on the answer: a cut-off chunk carries on below.
              max_tokens: 4096,
              system,
              messages,
            });
            for await (const ev of stream) {
              if (cancelled) return;
              if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") controller.enqueue(enc.encode(ev.delta.text));
            }
            const message = await stream.finalMessage();
            if (cancelled || message.stop_reason !== "max_tokens") break;
            messages.push(
              { role: "assistant", content: message.content },
              { role: "user", content: "Continue the previous response exactly where it stopped, including mid-sentence or mid-word. Do not repeat earlier text or add a continuation preamble. Finish when the person's request has been fully answered." },
            );
          }
        } catch {
          if (!cancelled) {
            console.error("hub assistant generation failed"); // never log the conversation or provider details
            controller.enqueue(enc.encode("\n\n[The assistant couldn't finish. Try again in a moment.]"));
          }
        } finally {
          if (!cancelled) controller.close();
        }
      },
      cancel() {
        cancelled = true;
        stream?.abort();
      },
    });

    return new Response(out, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  });
}

export default makeHandler();

export const config: Config = {
  path: "/api/hub-assistant",
  // Netlify's built-in rate limiting: 10 requests per IP per minute
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
