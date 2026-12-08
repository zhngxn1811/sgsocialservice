# SG Social Services — Netlify version

```
public/                    the website
  index.html               landing page (/)
  service-directory.html   referral directory and case assistant (/service-directory)
  training/submit-course/  course suggestion form
  admin.html               your submissions inbox (yoursite/admin)
  privacy.html             privacy page (add your contact email)
  services.json            THE DIRECTORY: edit this to add or update listings
netlify/functions/
  assistant.mjs            AI assistant API  (/api/assistant)
  submissions.mts          form + inbox API  (/api/submissions)
netlify/lib/cors.mjs       lets the mobile apps call the API
scripts/build.mjs          builds dist/: listings in the HTML, issue pages, sitemap
content/categories.json    search and preview text for each issue page
content/site.json          search and preview text for the home, service directory and privacy pages
scripts/seo.mjs            SEO rules and checks, plus the services.json safety check
scripts/seo-preview.mjs    builds the private /admin/seo preview page
.pages.yml                 Pages CMS editing forms
public/render.js           listing card renderer shared by the page and the build
public/site.css            shared styles for every page
netlify.toml               Netlify settings
package.json               dependencies (Netlify installs these for you)
```

Submissions are saved in **Netlify Database** (managed PostgreSQL). Each record stores the submission type, service name, organisation, category, phone, website, selected listing ID, details, and optional role, along with its ID, submission date and review status. Recommendations require a service name and details; updates require a selected listing and details. Other fields remain optional.

Netlify provisions the database and applies the migrations in `netlify/database/migrations` during deployment. The schema is defined in `db/schema.ts`; after schema changes, generate a migration with `npx drizzle-kit generate --name describe_change`. Do not apply migrations manually.

The existing `/admin` inbox reads and updates database records using the existing admin key. Opening the inbox also copies any older submissions from Netlify Blobs into the database without deleting the originals or overwriting reviewed database records.

---

## Important: don't use drag-and-drop

Netlify's drag-and-drop upload only handles static files. The AI assistant and the form run as Netlify Functions, and those need Netlify to install packages during the deploy. Use one of the two options below. **Option A is the easiest.**

---

## Option A: Deploy from GitHub (recommended)

### 1. Get your Anthropic key
1. Go to console.anthropic.com, sign up, and add credit (US$10 is plenty to start).
2. Create a key under *API Keys* and copy it somewhere safe.
3. Under *Limits*, **set a monthly spend limit**.

### 2. Put the code on GitHub
1. Make a free GitHub account, then click *New repository*. Name it `sg-social-services` and set it to **Private**.
2. On the repo page, click *uploading an existing file*.
3. Unzip this package. Open the `sg-social-services` folder and drag **everything inside it** into the upload box, including the `netlify` folder and `netlify.toml`.
4. Click *Commit changes*.

### 3. Connect to Netlify
1. Log in at app.netlify.com with your GitHub account.
2. Go to *Add new site → Import an existing project → GitHub* and pick `sg-social-services`.
3. Leave the build settings as they are, since `netlify.toml` handles them, and click **Deploy**.

### 4. Add your keys
1. Open your site, then go to *Site configuration → Environment variables → Add a variable*.
2. Add:
   - `ANTHROPIC_API_KEY`: your key from step 1
   - `ADMIN_KEY`: a long random password of your choice, used to open your inbox. Save it in a password manager.
3. Go to *Deploys → Trigger deploy → Deploy site*. Keys only take effect after a fresh deploy.

### 5. Test it
- Open your `something.netlify.app` URL and run the sample case through the assistant.
- Send a test recommendation through the form.
- Go to `/admin`, enter your `ADMIN_KEY`, and check that your test is there.

---

## Option B: Deploy from your computer (Netlify CLI)

You'll need Node.js 20 or newer (nodejs.org). In the unzipped folder, run:

```bash
npm install
npx netlify-cli login
npx netlify-cli deploy --prod
```

Follow the prompts to create a new site, then add the two environment variables from step 4 above and run `npx netlify-cli deploy --prod` again.

---

## Custom domain

1. Buy your domain (e.g. `sgsocialservices.sg`) from a registrar like Vodien or Exabytes.
2. In Netlify, go to *Domain management → Add a domain* and follow the DNS instructions it gives you. You can either point your registrar's nameservers at Netlify (simplest) or add the records it lists.
3. HTTPS is set up automatically once DNS updates.

## Before you share it
- Put your contact email in `public/privacy.html`.
- Go through every listing in `public/services.json` and update the `"updated"` date.
- Submit the site to Google Search Console.

---

## Running it day to day

**Submissions:** open `yoursite/admin`, enter your key, then mark each one *done* or *rejected* once you've handled it.

**Editing the directory:** on GitHub, open `public/services.json`, click the pencil icon, edit, and commit. Netlify redeploys in about a minute. A listing looks like this:

```json
{
  "id": "unique-short-id",
  "name": "Service name",
  "org": "Organisation",
  "cats": ["violence", "family"],
  "h24": false,
  "desc": "One or two sentences on what they do and who for.",
  "phone": "6123 4567",
  "web": "https://...",
  "tags": ["Short", "Labels"]
}
```

In `desc`, use `\n\n` between paragraphs and `\n` for a line break within a paragraph. Keep short descriptions in one paragraph and group longer descriptions by topic, such as support offered, eligibility and referrals. For a direct appointment link, add `Session booking: https://...` to the semicolon-separated `other` field.

Category ids are `crisis`, `mental`, `addictions`, `substance`, `trauma`, `violence`, `financial`, `family`, `youth`, `seniors`, `disability`, `migrant` and `legal`.

## Costs
- **Netlify:** the free plan should cover a site like this at the start. Check netlify.com/pricing for current limits on function calls.
- **Anthropic:** usage is billed by tokens, including automatic continuations for longer answers. Longer answers cost more. Your spend limit caps the total.

## Troubleshooting
- **The assistant cannot finish:** check function logs and AI Gateway usage for provider errors or exhausted credits.
- **Response length:** the assistant has no application word-count or service-count cap. It automatically continues when a generation reaches the per-request token budget, streaming the continuation into the same answer. Provider context, rate and account limits, and Netlify execution-time and response-size limits still apply; truly unlimited output is not possible. If a connection drops, the displayed partial answer is preserved; try again or request a more focused answer.
- **Too many requests:** Netlify's rate limit is set to 10 assistant calls per person per minute. Change `rateLimit` in the function files to adjust it.
- **Function logs:** in Netlify, go to *Logs → Functions*. Case text is never logged.
- **Assistant or form fails in the mobile app only:** the apps are let in by `netlify/lib/cors.mjs` (tested in `tests/cors.test.mts`). To allow another origin, such as a staging site, add an `ALLOWED_ORIGINS` environment variable (comma-separated). Other websites are still blocked.

## Search and sharing

On every deploy, Netlify runs `scripts/build.mjs`, which copies `public/` into `dist/` and adds the parts search engines need:

- **Listings written into the HTML.** All of `services.json` is in `/service-directory` before any JavaScript runs. The page then filters and searches live as before. The landing page links to all three directories and uses counts from the service and training data.
- **A page per presenting issue** at `/help/<slug>/`, e.g. `/help/domestic-family-violence/`. Each has its own title, Google description and intro, all in `content/categories.json`. Edit the wording there. Avoid changing a `slug` once Google has indexed the page, because it changes the address. A new category in `services.json` gets a page automatically, and categories with no listings are skipped.
- **`sitemap.xml`**, linked from `robots.txt`.
- **Share previews**: `public/og-image.png` shows when the site is posted on LinkedIn, WhatsApp or X.
- **Structured data** (JSON-LD) describing the site, each issue page and its services.
- **Icons**: favicon, iPhone home-screen icon and `site.webmanifest`, so "Add to Home Screen" looks like an app.

Links in the sitemap and share tags use your site's main address, which Netlify supplies automatically (your custom domain once it's set as primary). To override it, set a `SITE_URL` environment variable.

### Editing search and preview text (Pages CMS)

1. Go to **app.pagescms.org**, sign in with GitHub and choose this repository. It works on a phone.
2. You'll see three sections:
   - **Search & sharing: home and privacy** (`content/site.json`)
   - **Search & sharing: presenting-issue pages** (`content/categories.json`)
   - **Directory listings** (`public/services.json`)
3. Each page has a **Google title**, a **Google description**, and an optional **social title and description** for LinkedIn and WhatsApp. Leave the social fields empty to reuse the Google text.
4. Save. Netlify redeploys in about a minute.
5. Open **`/admin/seo`** on your site to see every page as it appears in Google and as a share card, with character counts and anything to fix.

The rules (in `scripts/seo.mjs`): titles up to 60 characters, descriptions between 70 and 155, social titles up to 70, and every page with its own title and description. The site name is added to a title only when it still fits. Anything outside the rules shows as a suggestion in the deploy log and on `/admin/seo`, but never stops a deploy.

**Safety net:** if an edit breaks `services.json` (a missing name, a category that doesn't exist, a duplicate ID, a bad link, or invalid formatting), the build stops with a clear message and the live site stays as it was. Fix the listing in Pages CMS and save again.

**Adding a new presenting issue:** add it under *Presenting issues* in Directory listings, then add a matching entry to `.pages.yml` in two places (the `issue-pages` list and the `cats` dropdown values). A test checks these stay in step.

**Never edit `dist/` by hand.** It's rebuilt from scratch on every deploy. To preview locally, run `npm run build` and open `dist/`.

**After deploying:** add the site to Google Search Console and Bing Webmaster Tools, then submit `https://<your-site>/sitemap.xml` in each.

## Site numbers dashboard

Open **`/admin/stats`** and sign in with your `ADMIN_KEY` (the same key as the submissions inbox). It shows, for the last 7, 30 or 90 days, each compared with the period before:

- **Visits** (counted once per browser session), **searches**, **assistant uses** and **submissions**
- page views, and **searches with no results**, a hint at gaps in the directory
- a **visits per day** chart (hover or tap for that day's details)
- a **visits by directory** table with session visits and page views, plus **hourly page-view charts** in Singapore time
- an **interest by presenting issue** pie chart showing each issue’s share of issue-page views plus filter uses
- a daily table, a **CSV download**, and **Copy summary for a report**, a ready-made sentence for funding applications

**How it's counted (privacy-friendly):** `public/track.js` sends anonymous counts to `/api/track`, which adds 1 to a daily counter in the `usage_daily` table. No cookies, IP addresses, device details, search words or case text are stored. Browsers with Do Not Track or Global Privacy Control switched on aren't counted, and search engines and link previewers are filtered out. Assistant uses are counted on the server in `assistant.mjs`, so they can't be inflated from a browser. Submissions come straight from the submissions table.

Directory visits count once per directory per browser session. Historical page views retain the original home page as part of the service directory; directory visits and hourly breakdowns are collected only from this release onward.

### The optional "who's using this" pop-up

`public/profile.js` asks two optional questions, **role** and **type of workplace**, from fixed lists. It shows once per browser, the first time someone scrolls to the directory (home or an issue page) or gets an assistant answer. It's a small corner card (a bottom sheet on phones) that never blocks the page, appears no sooner than 4 seconds after the page loads, and never appears on top of the recommend/report form. "Not now" or ✕ means it won't ask again in that browser. It's never shown to people with Do Not Track or Global Privacy Control on.

Answers are stored only as daily counts (`profile` with key `role:workplace`), along with how often it was shown or skipped. Once someone has answered, their later assistant uses are also counted by role (`assistant_role`). The server only accepts options from the lists in `netlify/lib/usage.mts`, and a test checks the pop-up offers exactly the same lists. To change an option, edit both files.

The dashboard's **Who's using it** section shows the answer rate, breakdowns by role and by workplace, assistant uses by role, and the most common combinations. **Recommendations and updates** shows new services recommended and listing updates in the period, plus how many are still waiting for your review. "Copy summary for a report" now includes the most common roles.

The `usage_daily` table is created by the migration in `netlify/database/migrations/` the next time Netlify deploys. Numbers start from that deploy; earlier visits weren't counted.

| File | What it does |
|---|---|
| `public/track.js` | the counting script on every public page |
| `netlify/functions/track.mts` | `POST /api/track`: accepts known counters only |
| `netlify/functions/stats.mts` | `GET /api/stats?days=30`: the numbers, admin key required |
| `netlify/lib/usage.mts` | shared counting and summary logic |
| `public/admin/stats.html` | the dashboard |

## Jobs board

The jobs board lives at **`/jobs/`**. It lists open roles in Singapore's social and health services, each with its own page at `/jobs/<job-id>` showing the description, requirements and an **Apply** button that goes to the original listing. It has its own AI assistant, separate from the directory assistant, that acts as a seasoned recruitment consultant: people describe the job they want and get a shortlist of real, open roles with links, plus advice on how to stand out.

**Where the jobs come from.** Every day at 6am Singapore time the site pulls social and health services jobs from MyCareersFuture's public job search (about 26 searches: social worker, counsellor, psychologist, case manager, youth worker and so on). Only Singapore-based roles that are still open are kept. Jobs that expire, or that disappear from MyCareersFuture, are closed automatically and their pages say so. JobStreet, LinkedIn, Indeed and Careers@Gov don't allow copying, so add roles from those by hand (below). Each listing's qualification, experience, fresh-grad friendliness, nature of work and type of organisation are read from the listing text, so they're a good guide but not perfect.

**Settings** (Site configuration > Environment variables):

- `ADMIN_KEY`: required. The daily refresh and the jobs admin page use it.
- `ANTHROPIC_API_KEY`: the same key the directory assistant uses.
- `JOBS_ASSISTANT_DAILY_CAP`: optional, how many jobs assistant answers a day before it pauses until midnight. Default 150. It's counted separately from the directory assistant's cap.
- `JOBS_CLAUDE_MODEL`: optional, to use a different model for the jobs assistant. Defaults to `CLAUDE_MODEL`, then `claude-sonnet-5-5`.
- `SITE_URL`: optional, your public address (for example `https://sgsocialservices.sg`) so job links and search results use it.

**First run.** After the first deploy, go to **`/admin/jobs`**, sign in with your `ADMIN_KEY` and press **Refresh jobs now**. It takes a few minutes; reload the page to see the jobs arrive. After that it runs by itself every day.

**Adding a job by hand.** On `/admin/jobs`, use **Add a job by hand**. A title, organisation, link to the application page (https) and closing date are required, and the location must be in Singapore. The job comes down by itself after its closing date. You can also close or reopen any job from the list.

**"Hiring now" organisations.** Some employers put their openings only on their own careers sites (Rainbow Centre, MINDS, SingHealth, MSF and so on), often on sites that can't be read automatically. These show on the board as "Hiring now" cards that link to the employer's careers page, and the jobs assistant can suggest them too, without claiming any particular role is open. The list is in `content/hiring-now.json`: add or edit an entry and redeploy. Each card hides itself 120 days after its `checked` date, so when you re-check an employer's page, update the date. If you make a mistake in the file, `npm test` says which entry and what's wrong.

**Organisation types.** Jobs are sorted into Healthcare, Social & community services, Government, Education or Charity from the employer's name and industry. If one is wrong, add the employer's name exactly as it appears on the listing (in capitals) to `content/job-org-types.json`, for example `"AGENCY FOR INTEGRATED CARE PTE. LTD.": "government"`, and redeploy.

**Privacy.** The jobs assistant doesn't save conversations; they stay in the visitor's browser tab. It refuses messages containing an NRIC, phone number or email address. Only daily usage counts are kept, shown as "Jobs assistant" on `/admin/stats`.

## Homepage assistant

The homepage and training assistants use the same published training catalogue as `/api/training/courses`, so newly published courses and hidden courses are reflected in their next requests without a redeploy. If the catalogue cannot load, the homepage can still answer with services and live jobs; its logs label the course lookup failure `training_database`.

The homepage and referral assistants use the deployed service directory, so directory edits reach both on the next deploy. The homepage and jobs assistants read open vacancies on each request and use the employer's listed requirements to explain eligibility. The public jobs API is unchanged.

On a retryable AI Gateway failure, assistants can try Claude Haiku 4.5 once before any reply is shown. The streaming assistants never restart a partial answer. Interrupted answers are marked incomplete and aren't included in browser chat history. Generation logs contain the assistant name and provider status when available, not questions or replies.

The homepage assistant can combine referrals, job matches and training suggestions in one reply. It uses the published service and training catalogues and the open jobs board, with employer careers pages labelled separately from confirmed vacancies. It links to listings and specialist assistants, and gives next steps when relevant. The chat stays in the open page and sends only the two most recent successful exchanges with each new question. `HOME_ASSISTANT_DAILY_CAP` (or `HUB_ASSISTANT_DAILY_CAP` when the former is unset) defaults to 150 requests per Singapore day; use `0` to disable the daily cap. The separate per-client rate limit still applies.

The deploy must include the `home-assistant` function at `POST /api/home-assistant`, the homepage-assistant database migration for its daily counter, and Netlify AI Gateway for the selected Claude model. `HUB_CLAUDE_MODEL` overrides the shared `CLAUDE_MODEL` setting for this assistant. If the route returns 404, check the specific deploy for the function. If the chat shows a support reference, search for it in that deploy’s `home-assistant` function logs. `usage_database` points to the daily counter or database access; `jobs_database` means the function continued without live jobs; `generation` or `model_output` points to generating or interpreting a reply. Logs record the category and provider HTTP status where available, never prompt text, replies, or raw provider errors.

## Training directory and training assistant

The training page lives at **`/training/`**. It lists courses for social workers, counsellors and psychologists from SSI, SASW, SPS, SAC, universities, hospitals and specialist centres, with fees, accreditation and funding or grant eligibility as each provider publishes them. The course list is the file `public/training/courses.json`. Edit it and redeploy to add or update courses; `npm test` checks every entry.

**SSI courses and the TMS.** SSI listings link to their course pages on SSI's Training Management System (`https://tms.ssi.gov.sg/student/course/detail/<id>`). Below the directory, "More SSI courses on the TMS" lists every other course SSI publishes there, linking out to the TMS. That list comes from `/api/training/tms-courses`, which reads the TMS's public course list and caches it in Netlify Blobs for up to 12 hours. Courses already in `courses.json` (matched by their TMS link) are left out, so adding one to the directory takes it off the extra list.

**Link checks.** `/admin/training` (admin key) shows which course page and calendar links on `/training/` no longer work. Checks run every morning at 6:30am Singapore time, or on demand from the page. TMS course pages always load, so for those the checker asks the TMS whether the course is still published. Sites that block automated checks are listed separately to confirm by hand. The page also lists SSI listings that don't have a TMS course page yet.

Course suggestions from `/training/submit-course/` are separate from service submissions. Review the `training-course` submissions in Netlify Forms, then add approved listings to `public/training/courses.json`. Submitting the form does not publish a listing.

The page has its own AI assistant, separate from the directory and jobs assistants. It acts as a senior clinical supervisor and professional development adviser, asks what the person wants to learn, and suggests courses from the list in a sensible order, with links, fees, funding and accreditation.

**Settings** (optional):

- `TRAINING_ASSISTANT_DAILY_CAP`: how many training assistant answers a day before it pauses until midnight. Default 150, counted separately from the other assistants.
- `TRAINING_CLAUDE_MODEL`: to use a different model for the training assistant. Defaults to `CLAUDE_MODEL`, then `claude-sonnet-5-5`.

Daily use shows as "Training assistant uses" on `/admin/stats`. Conversations aren't stored.

## Resources

The **Resources** menu opens `/resources`. Each published article has a permanent address based on its original title. Open `/admin/resources` with the existing admin key to write and save drafts, publish posts, or edit published articles. Archiving removes a post from public view without deleting it, so it can be republished. Deleting permanently removes it. Changes take effect without a redeploy.

The initial articles are seeded as published when Netlify applies the resources migrations. Later deployments leave edits and deletions alone.

## Mobile apps

The Android and iOS apps (a separate project) use this site's API: `/api/services` for listings, `/api/assistant` and `/api/submissions`. They need nothing else from this repo. Edits to `public/services.json` reach the apps automatically the next time they open, with no app update needed.
