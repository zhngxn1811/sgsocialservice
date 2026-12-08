import { eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { jobs } from "../../db/schema.js";
import type { AssistantJob } from "./jobs-assistant.mjs";
import { isLive, isVacancy, toPublic, type JobRecord } from "./jobs.mjs";

export async function loadOpenJobs(today: string): Promise<AssistantJob[]> {
  const rows = await getDb().select().from(jobs).where(eq(jobs.status, "open")) as JobRecord[];
  return rows.filter(job => isLive(job, today) && isVacancy(job))
    .map(job => ({ ...toPublic(job), requirements: job.requirements }));
}
