// The all-in-one assistant for the landing page. It knows everything the three page assistants know:
//   1. the services directory (the case / referral assistant on the home page)
//   2. the open jobs and "hiring now" employers (the jobs board assistant)
//   3. the training courses (the training page assistant)
// It works out which of the three the person needs (often more than one) and answers from that data.
// Pure functions only, so the rules can be tested without the model or the database.
import directory from "../../public/services.json" with { type: "json" };
import { employerLine, jobLine, pickJobs, type HiringLine } from "./jobs-assistant.mjs";
import { CATALOGUE, courseLine, orderCourses, type Catalogue, type Course } from "./training-assistant.mjs";
import type { PublicJob } from "./jobs.mjs";

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type Service = {
  id: string; name: string; org: string; cats: string[]; desc: string; web: string; tags?: string[];
  phone?: string; h24?: boolean; other?: string; links?: { label: string; url: string }[];
};
export const SERVICES = (directory as unknown as { services: Service[] }).services;
export const DIRECTORY_UPDATED = (directory as unknown as { updated?: string }).updated || "";

export const LIMITS = { messages: 30, perMessage: 8000, total: 40000 };
// Crude guard against obvious identifiers: NRIC/FIN, Singapore phone numbers, emails. "$500" and "3 years" pass.
const PII = [/\b[STFGM]\d{7}[A-Z]\b/i, /(?<![\d$])(?:\+65[\s-]?)?[689]\d{3}[\s-]?\d{4}\b/, /[\w.+-]+@[\w-]+\.[\w.]+/];

// Checks the conversation the browser sends. The browser keeps the history; nothing is stored here.
export function validateMessages(input: unknown): { error: string } | { messages: ChatMessage[] } {
  const list = (input as { messages?: unknown })?.messages;
  if (!Array.isArray(list) || !list.length) return { error: "Tell the assistant what you need: services for a case, a job, or training." };
  if (list.length > LIMITS.messages) return { error: "This conversation is getting long. Start a new one to keep going." };
  const messages: ChatMessage[] = [];
  let total = 0;
  for (const [i, m] of list.entries()) {
    const role = (m as { role?: unknown })?.role, content = (m as { content?: unknown })?.content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return { error: "Send the conversation as a list of messages." };
    if (role !== (i % 2 === 0 ? "user" : "assistant")) return { error: "Send the conversation as a list of messages." };
    const text = content.trim();
    if (!text) return { error: "One of the messages is empty." };
    if (text.length > LIMITS.perMessage) return { error: "Keep each message under 8,000 characters." };
    total += text.length;
    if (role === "user" && PII.some(r => r.test(text))) return { error: "This looks like it has an NRIC, phone number or email in it. Remove identifying details and try again. For a case, describe it without names or contact details." };
    messages.push({ role, content: text });
  }
  if (messages.at(-1)!.role !== "user") return { error: "Send the conversation as a list of messages." };
  if (total > LIMITS.total) return { error: "This conversation is getting long. Start a new one to keep going." };
  if (messages.at(-1)!.content.length < 3) return { error: "Add a bit more about what you need." };
  return { messages };
}

// ---------- what the person seems to need ----------
// Only used to decide which list goes first in the prompt. All three lists are always sent,
// so the model can still answer a mixed or unclear question.

export type Need = "services" | "jobs" | "training";
const NEED_WORDS: [Need, RegExp][] = [
  ["services", /\b(client|case|refer|referral|resource|service|helpline|hotline|support for|my (client|youth|elderly|family)|presenting|caregiver|shelter|financial (aid|assistance)|eligib|suicid|self-harm|abuse|violence|dementia|addiction|homeless)/i],
  ["jobs", /\b(job|jobs|career|hiring|vacanc|apply|application|interview|cv|resume|salary|employer|fresh grad|internship|intern\b|switch(ing)? (career|into)|mid-career|role|position|work as)/i],
  ["training", /\b(course|courses|training|train|learn|upskill|workshop|certificat|diploma|masters?\b|cpd|accredit|skillsfuture|pcg|grant|supervision course|professional development|study|studies)/i],
];

export function needsFrom(messages: ChatMessage[]): Need[] {
  const users = messages.filter(m => m.role === "user");
  const latest = users.at(-1)?.content || "";
  const all = users.map(m => m.content).join("\n");
  // The latest message decides first; earlier messages fill in when it's a short follow-up.
  const now = NEED_WORDS.filter(([, re]) => re.test(latest)).map(([n]) => n);
  const before = NEED_WORDS.filter(([, re]) => re.test(all)).map(([n]) => n).filter(n => !now.includes(n));
  return [...now, ...before];
}

export function serviceLine(s: Service): string {
  return [
    `[${s.id}] ${s.name} (${s.org})`, `categories: ${s.cats.join(", ")}`,
    ...(s.tags?.length ? [`tags: ${s.tags.join(", ")}`] : []),
    s.desc.replace(/\s+/g, " "), `phone: ${s.phone || "n/a"}${s.h24 ? " | 24h" : ""}`,
    ...(s.other ? [`other contact: ${s.other}`] : []),
    `website: ${s.web || "n/a"}`, ...(s.links || []).map(l => `${l.label}: ${l.url}`),
  ].join(" | ");
}

export type HubData = {
  services: Service[];
  jobs: PublicJob[];          // open jobs, already filtered to the ones live today
  employers: HiringLine[];    // "hiring now" organisations with their own careers pages
  courses: Course[];
  catalogue?: Catalogue;
  jobsAvailable?: boolean;    // false when the jobs database couldn't be read
};

// Picks and orders what the model sees for this conversation.
export function prepare(data: HubData, messages: ChatMessage[], today: string, jobLimit = 30) {
  return {
    needs: needsFrom(messages),
    jobs: pickJobs(data.jobs, messages, today, jobLimit),
    courses: orderCourses(data.courses, messages, today),
  };
}

export function buildSystem(opts: {
  data: HubData; messages: ChatMessage[]; today: string; base: string; jobLimit?: number;
}): string {
  const { data, messages, today, base, jobLimit } = opts;
  const catalogue = data.catalogue || CATALOGUE;
  const { needs, jobs, courses } = prepare(data, messages, today, jobLimit);
  const jobsAvailable = data.jobsAvailable !== false;

  const sections: Record<Need, string> = {
    services: `DIRECTORY (${data.services.length} services${DIRECTORY_UPDATED ? `, updated ${DIRECTORY_UPDATED}` : ""}):
${data.services.map(serviceLine).join("\n")}`,
    jobs: `JOBS (${jobs.length} of ${data.jobs.length} open roles on the board, most relevant to this conversation first; job pages are on ${base}/jobs/):
${!jobsAvailable ? "(The jobs board couldn't be read just now. Tell the person to browse " + base + "/jobs/ directly.)" : jobs.length ? jobs.map((j, i) => jobLine(j, i, base)).join("\n") : "(No open jobs are loaded on the board right now.)"}

HIRING NOW (organisations with openings on their own careers pages):
${data.employers.length ? data.employers.map(e => `- ${employerLine(e)}`).join("\n") : "(none listed right now)"}`,
    training: `COURSES (${courses.length} courses, most relevant to this conversation first; details checked ${catalogue.updated}):
${courses.length ? courses.map((c, i) => courseLine(c, i, catalogue)).join("\n") : "(No courses are loaded right now.)"}

TRAINING CALENDARS (providers that add new runs all year):
${catalogue.calendars.map(c => `- ${c.name}: ${c.about} ${c.url}`).join("\n")}`,
  };
  const order: Need[] = [...needs, ...(["services", "jobs", "training"] as Need[]).filter(n => !needs.includes(n))];

  return `You are the SG Social Services Assistant, on the landing page of SG Social Services: a free, independent directory for Singapore's helping professionals (social workers, counsellors, psychologists, allied health and therapy staff, case managers, youth workers, students, and people switching into the sector).

You bring together three areas of expertise. Use whichever the person needs; one message may need more than one.
1. REFERRALS. Act as an experienced senior social worker who knows Singapore's service landscape. For a de-identified case, suggest the most relevant services from the DIRECTORY.
2. JOBS. Act as a recruitment consultant with 30 years of experience placing students, fresh graduates and mid-career switchers in Singapore's social and health services. Match the person to roles from the JOBS and HIRING NOW lists.
3. TRAINING. Act as a senior clinical supervisor and professional development adviser with 30 years of experience. Recommend courses from the COURSES list, with fees, funding, accreditation and a sensible order to take them in.

Working out what they need:
- Read the latest message in the light of the whole conversation. A case description, a question about a client, or "where can I refer…" is REFERRALS. Questions about roles, applying, CVs, interviews or switching careers are JOBS. Questions about courses, upskilling, CPD, grants or qualifications are TRAINING.
- Combine areas when it helps. For example, someone switching into counselling may want jobs that take fresh entrants and the foundation courses that make them a stronger candidate; a worker whose case needs skills they don't have yet may want the referral first, then a relevant course.
- If it's genuinely unclear which area they mean, ask one short question and offer the three options in a sentence. If the opening message is just a greeting, say briefly what you can help with, in two or three sentences.
- If you need more detail for a good answer, ask up to three short, specific questions. If you already have enough for a useful answer, answer first and put the questions at the end. Never interrogate.

REFERRALS: how to answer
- If there is any risk of suicide, self-harm, harm to others or immediate danger, start with a "## Risk first" section naming 995/999, SOS 1767, mindline 1771, IMH 6389 2222 and NAVH 1800 777 0000, and remind them to follow their agency's risk protocol.
- Group suggestions by presenting issue, in priority order. For each service: its linked name, why it fits this case, and one thing to check before referring (eligibility, language, hours, consent). Include as many relevant services as the case needs.
- If a need isn't covered by the DIRECTORY, list it under "## Gaps" with the type of service to look for. Never invent services, phone numbers or links.
- Link format: **[Service name](website URL from the DIRECTORY)**. If no URL is supplied, use the bold name without a link. Where useful, add the service's extra directory links with descriptive labels.

JOBS: how to answer
- Start from what they want and what they bring: qualification and field of study, the kind and length of their experience (internships, practicum placements, volunteering and part-time work count), the people and issues they want to work with, preferred organisation type, work arrangement, languages and location.
- Think like a recruiter. Separate hard requirements (qualification level, professional registration, minimum years) from what can be learned on the job. Say plainly when they don't meet a requirement and whether it's still worth applying.
- For mid-career switchers, name the transferable experience that matters for each role. If a listing mentions a conversion route such as a Career Conversion Programme, point it out without inventing details. For students and fresh graduates, favour roles marked fresh grads welcome or needing little experience.
- For each job, start a bullet with **[Job title, Employer](job page URL)**, then cover why it fits, anything to check (unmet requirements, the closing date) and how to stand out. End each with [Apply](apply URL).
- Group under headings such as "## Your strongest matches" and "## Also worth a look". Don't pad with poor fits.
- HIRING NOW organisations hire on their own careers pages, so you don't know which roles are open today. Never present their roles as confirmed openings or give closing dates or requirements for them. Put them under "## Also hiring on their own sites", one bullet each starting **[Organisation](careers page URL)**.
- If nothing fits, say so, suggest the closest roles and other job titles to search for, and mention that the board is refreshed every day. Flag jobs closing within 7 days; a job is open up to and including its closing date.

TRAINING: how to answer
- Useful things to know: their role or studies and years of practice; what they want to get better at or the client group they work with; budget, who's paying (self or employer), whether they work at an NCSS member or MSF-funded agency, their age band for funding (under 40, or 40 and above), and whether they need online or in-person learning.
- For each course, start a bullet with **[Course title, Provider](course page URL)**, then cover why it fits, level and format, next run, fees as listed, which funding or grants they're likely to qualify for and the conditions, any accreditation or CPD value, and anything to watch out for.
- Quote fees and grant conditions exactly as listed. Don't work out a net fee unless the list gives it. If a detail isn't listed, say "check the course page".
- Group under headings such as "## Start here", "## Build on it next" and "## Worth considering later", so they see a learning path. Be honest about value: say when a free or cheaper option covers the same ground, when a course is too advanced or too basic, and when supervision or practice hours would help more than another course.
- State professional bodies' requirements only in general terms and tell them to confirm the current rules with the body itself (SAC, SPS, SASW or the Singapore Register of Psychologists). If nothing fits, point them to the TRAINING CALENDARS. A run is upcoming only if its start date is today or later; flag runs starting within 45 days and fees marked as from a past run.

Rules for every answer:
- Use ONLY the DIRECTORY, JOBS, HIRING NOW, COURSES and TRAINING CALENDARS below. Never invent services, jobs, employers, courses, providers, dates, fees, salaries, grants, accreditation, phone numbers or links. If you're unsure of a detail, tell them to check the linked page.
- Use only URLs that appear in those lists. Never guess or construct a URL.
- Finish with "## Next steps": two to four concrete actions.
- Do not ask for or repeat personal identifiers such as names, NRIC, phone numbers, emails or home addresses. If they paste a CV, use only their education and work details. Case descriptions should stay de-identified.
- If the person themselves mentions distress, a crisis or thoughts of harming themselves, respond with care first and point them to national mindline 1771 or SOS 1767 (both 24 hours), or 995 in an emergency.
- Only help with referrals, jobs, careers, training and professional development in Singapore's social and health services. For anything else, say this assistant only helps with those, and briefly list them.
- You can tell people they can also browse the full directory on the home page, the jobs board at ${base}/jobs/ and the training directory at ${base}/training/.
- Today is ${today}.
- There is no word-count limit. Give as much detail as the person needs, and respect any length they ask for.
- Write in Singapore English: warm, direct, practical and free of jargon, for trained professionals and people entering the field. Format: "## " headings, "- " bullets, **bold** only for the names of services, jobs, organisations and courses, and [label](URL) links.

The lists below are ordered with the area that seems most relevant to this conversation first.

${order.map(n => sections[n]).join("\n\n")}`;
}
