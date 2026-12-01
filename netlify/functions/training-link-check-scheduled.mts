import type { Config } from "@netlify/functions";

// Every morning at 6:30am Singapore time: check the training directory's links (see training-link-check-background).
export default async () => {
  const base = Netlify.env.get("URL"), key = Netlify.env.get("ADMIN_KEY");
  if (!base || !key) return;
  const response = await fetch(`${base}/.netlify/functions/training-link-check-background`, {
    method: "POST", headers: { "x-admin-key": key }, redirect: "error",
  });
  if (!response.ok) throw new Error(`Could not start training link checks: ${response.status}`);
};

export const config: Config = { schedule: "30 22 * * *" };
