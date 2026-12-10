// POST /api/training-assistant  { trainingRequest: string }
//   -> streamed course recommendations (text/plain), from the courses on /training/.
// A separate assistant from the directory's and the jobs board's, with its own daily cap (TRAINING_ASSISTANT_DAILY_CAP).
// Each request is independent. Nothing the person types is stored or logged here.
import type { Config, Context } from "@netlify/functions";
import { streamAnswer } from "../lib/assistant-generation.mjs";
import { withCors } from "../lib/cors.mjs";
import { buildSystem, orderCourses, validateTrainingRequest, type Course } from "../lib/training-assistant.mjs";
import { loadPublishedCourses } from "../lib/training-directory.mjs";
import { assistantCapReached, countServerUse, sgDay, trainingAssistantDailyCap } from "../lib/usage.mjs";

const MODEL = process.env.TRAINING_CLAUDE_MODEL || process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

export function makeHandler(load: () => Promise<Course[]> = loadPublishedCourses) {
  return withCors(async (req: Request, context: Context) => {
    if (req.method !== "POST") return json(405, { error: "Use POST." });

    let body: unknown;
    try { body = await req.json(); } catch { return json(400, { error: "Send the training request as JSON." }); }
    const checked = validateTrainingRequest(body);
    if ("error" in checked) return json(400, { error: checked.error });

    // Site-wide daily cap for this assistant, so costs can't run away. Resets at midnight SGT.
    if (await assistantCapReached(trainingAssistantDailyCap(), sgDay(), "training_assistant")) {
      countServerUse("training_assistant_capped", p => context?.waitUntil?.(p));
      return json(429, { error: "The training assistant has reached today's limit. It resets at midnight. You can still browse and filter the courses below." });
    }

    const today = sgDay();
    let courses: Course[];
    try { courses = await load(); }
    catch { return json(503, { error: "Courses couldn't load just now. Try again in a moment." }); }

    // Count this use for the stats dashboard. Only "+1 training assistant use today" is stored, never the conversation.
    countServerUse("training_assistant", p => context?.waitUntil?.(p));

    const system = buildSystem({ courses: orderCourses(courses, checked.text, today), today });
    return streamAnswer("training", MODEL, system, [{ role: "user", content: checked.text }], req);
  });
}

export default makeHandler();

export const config: Config = {
  path: "/api/training-assistant",
  // Netlify's built-in rate limiting: 10 requests per IP per minute
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
