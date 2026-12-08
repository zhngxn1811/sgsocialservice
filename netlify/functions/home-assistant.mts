import Anthropic from "@anthropic-ai/sdk";
import type { Config } from "@netlify/functions";
import { lt, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { usageDaily } from "../../db/schema.js";
import { canRetryGeneration, FALLBACK_MODEL, providerStatus } from "../lib/assistant-generation.mjs";
import { contextForListings, DIRECTORY_CONTEXT, INSTRUCTIONS, resolveAnswer, validateHistory, validatePrompt } from "../lib/home-assistant.mjs";
import type { AssistantJob } from "../lib/jobs-assistant.mjs";
import { loadOpenJobs } from "../lib/open-jobs.mjs";
import type { Course } from "../lib/training-assistant.mjs";
import { loadPublishedCourses } from "../lib/training-directory.mjs";
import { assistantDailyCap, sgDay } from "../lib/usage.mjs";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

async function reserve(today: string) {
  const cap = assistantDailyCap(process.env.HOME_ASSISTANT_DAILY_CAP ?? process.env.HUB_ASSISTANT_DAILY_CAP ?? "150");
  const rows = await getDb().insert(usageDaily)
    .values({ day: today, source: "web", metric: "home_assistant", key: "", count: 1 })
    .onConflictDoUpdate({
      target: [usageDaily.day, usageDaily.source, usageDaily.metric, usageDaily.key],
      set: { count: sql`${usageDaily.count} + 1` },
      ...(cap ? { setWhere: lt(usageDaily.count, cap) } : {}),
    }).returning({ count: usageDaily.count });
  return rows.length > 0;
}

type Message = { role: "user" | "assistant"; content: string };
const model = process.env.HUB_CLAUDE_MODEL || process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

async function recommend(prompt: string, listingsContext: string, signal: AbortSignal, history: Message[]): Promise<unknown> {
  const client = new Anthropic({ maxRetries: 0, timeout: 18_000, logLevel: "off" });
  const payload: Anthropic.MessageCreateParamsNonStreaming = {
    model,
    max_tokens: 2600,
    system: [
      { type: "text", text: INSTRUCTIONS },
      { type: "text", text: DIRECTORY_CONTEXT, cache_control: { type: "ephemeral" } },
      { type: "text", text: listingsContext },
    ],
    messages: [...history, { role: "user", content: prompt }],
    tools: [{
      name: "recommend",
      description: "Return a plain-text answer, matching catalogue references, next steps and relevant site routes.",
      input_schema: {
        type: "object", required: ["answer", "matches", "routes"], additionalProperties: false,
        properties: {
          answer: { type: "string" },
          matches: { type: "array", maxItems: 6, items: {
            type: "object", required: ["ref", "reason"], additionalProperties: false,
            properties: { ref: { type: "string" }, reason: { type: "string" } },
          } },
          next_steps: { type: "array", maxItems: 4, items: { type: "string" } },
          routes: { type: "array", items: { type: "string", enum: ["service", "jobs", "training", "calendars", "postgraduate", "urgent"] } },
        },
      },
    }],
    tool_choice: { type: "auto" },
  };
  const result = await client.messages.create(payload, { signal }).catch(error => {
    if (signal.aborted || model === FALLBACK_MODEL || !canRetryGeneration(error)) throw error;
    return client.messages.create({ ...payload, model: FALLBACK_MODEL }, { signal, timeout: 8_000 });
  });
  const output = result.content.find(block => block.type === "tool_use" && block.name === "recommend");
  if (output?.type === "tool_use") return output.input;
  if (result.stop_reason !== "end_turn") return null;
  return { answer: result.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n") };
}

type Dependencies = {
  reserve: (day: string) => Promise<boolean>;
  loadJobs: (day: string) => Promise<AssistantJob[]>;
  loadCourses: () => Promise<Course[]>;
  recommend: (prompt: string, listingsContext: string, signal: AbortSignal, history: Message[]) => Promise<unknown>;
};

function recordFailure(reference: string, stage: string, error?: unknown) {
  const httpStatus = providerStatus(error);
  const kind = error instanceof Anthropic.APIConnectionTimeoutError ? "timeout"
    : error instanceof Anthropic.APIConnectionError ? "connection"
    : httpStatus ? "provider_response" : error ? "runtime" : "empty_answer";
  console.error("Homepage assistant failure", { reference, stage, kind, ...(httpStatus ? { httpStatus } : {}) });
}

export function makeHandler(overrides: Partial<Dependencies> = {}) {
  const deps = { reserve, loadJobs: loadOpenJobs, loadCourses: loadPublishedCourses, recommend, ...overrides };
  return async (request: Request) => {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    let input: unknown;
    try {
      const body = await request.text();
      if (body.length > 25_000) return json(413, { error: "That question is too long." });
      input = JSON.parse(body);
    } catch { return json(400, { error: "Send a question as JSON." }); }
    const checked = validatePrompt(input);
    if ("error" in checked) return json(400, { error: checked.error });
    const conversation = validateHistory(input);
    if ("error" in conversation) return json(400, { error: conversation.error });
    const history = conversation.history.flatMap<Message>(({ question, answer }) => [
      { role: "user", content: question }, { role: "assistant", content: answer },
    ]);
    const today = sgDay();
    const reference = crypto.randomUUID();
    try {
      if (!await deps.reserve(today)) return json(429, { error: "The assistant has reached its daily limit. Try again after midnight Singapore time, or browse the directories below." });
    } catch (error) {
      recordFailure(reference, "usage_database", error);
      return json(503, { error: "The assistant couldn’t check availability just now. Try again in a moment.", reference });
    }
    const [open, courses] = await Promise.all([
      deps.loadJobs(today).catch(error => {
        recordFailure(reference, "jobs_database", error);
        return null;
      }),
      deps.loadCourses().catch(error => {
        recordFailure(reference, "training_database", error);
        return null;
      }),
    ]);
    try {
      const search = [checked.prompt, ...conversation.history.map(turn => turn.question)].join("\n");
      const { context, resources } = contextForListings(open, courses, search, today);
      const result = await deps.recommend(checked.prompt, context, request.signal, history);
      const answer = resolveAnswer(result, resources);
      if (!answer.answer) {
        recordFailure(reference, "model_output");
        return json(502, { error: "The assistant couldn’t put together an answer. Try asking again or browse a directory.", reference });
      }
      return json(200, answer);
    } catch (error) {
      recordFailure(reference, "generation", error);
      return json(503, { error: "The assistant couldn’t generate a reply just now. Try again in a moment.", reference });
    }
  };
}

export default makeHandler();
export const config: Config = {
  path: "/api/home-assistant",
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
