import type { Config } from "@netlify/functions";
import { CATALOGUE } from "../lib/training-assistant.mjs";
import { directoryCourses } from "../lib/training-directory.mjs";

export default async (req: Request) => {
  const headers = { "Cache-Control": "no-store" };
  if (req.method !== "GET") return Response.json({ error: "Method not allowed." }, { status: 405, headers });
  try {
    const { courses } = await directoryCourses();
    return Response.json({ ...CATALOGUE, courses }, { headers });
  } catch {
    return Response.json({ error: "Couldn't load the training directory." }, { status: 503, headers });
  }
};

export const config: Config = { path: "/api/training/courses" };
