import { getDb } from "../../db/index.js";
import { trainingCourses } from "../../db/schema.js";
import { formCourse } from "../lib/training-directory.mjs";

export default async (req: Request) => {
  const event = await req.json().catch(() => null);
  const course = formCourse(event?.payload);
  if (course) {
    try {
      await getDb().insert(trainingCourses).values(course).onConflictDoNothing();
    } catch {
      throw new Error("Couldn't store the verified course submission.");
    }
  }
  return new Response(null, { status: 204 });
};
