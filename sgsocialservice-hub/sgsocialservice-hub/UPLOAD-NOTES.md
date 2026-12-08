# All-in-one assistant: upload notes

One assistant that knows the services directory, the jobs board and the training courses, and is told to act as all three experts (referral social worker, recruitment consultant, training adviser). It works out which one the person needs, and combines them when that helps.

## What's in here

New files
- netlify/lib/hub-assistant.mts: the instructions and the logic that picks which data to send
- netlify/functions/hub-assistant.mts: the API at /api/hub-assistant
- netlify/database/migrations/20261201012202_hub_assistant/: lets the stats counter record uses
- public/hub/assistant.js: the chat box you drop onto your landing page
- public/hub/index.html: a preview page at /hub/ (not indexed by search engines)
- tests/hub-assistant.test.mts
- ASSISTANT-INSTRUCTIONS.md: a readable copy of how the assistant is told to behave (for reference, not uploaded)

Updated files (replace the old ones)
- netlify/lib/usage.mts, db/schema.ts: new counter "hub_assistant" and its own daily cap
- public/admin/stats.html: an "All-in-one assistant uses" tile and column
- public/privacy.html: a short section on the new assistant
- tests/usage.test.mts, package.json

This builds on the jobs board and training directory packages. Upload those first if you haven't.

## Step 1: upload to your main SG Social Services repo

Put every file in the same place in your repo (same folders), commit, and let Netlify deploy. It uses your existing ANTHROPIC_API_KEY. Nothing else is required.

Optional environment variables (Netlify > Site configuration > Environment variables):
- HUB_ASSISTANT_DAILY_CAP: uses per day before it pauses until midnight. Default 150. 0 switches the cap off.
- HUB_CLAUDE_MODEL: a different model just for this assistant. Falls back to CLAUDE_MODEL.

Check it works by opening https://YOUR-MAIN-SITE/hub/

## Step 2: put it on your landing page

Paste these two lines where you want the assistant to appear.

If the landing page is part of the same Netlify site:

    <div id="sgss-assistant"></div>
    <script src="/hub/assistant.js" defer></script>

If the landing page is a separate Netlify site:

    <div id="sgss-assistant"></div>
    <script src="https://YOUR-MAIN-SITE/hub/assistant.js" data-api="https://YOUR-MAIN-SITE/api/hub-assistant" defer></script>

Then, on the MAIN site, add the environment variable ALLOWED_ORIGINS with the landing page's address, e.g. https://your-landing-page.netlify.app (comma-separate several, no trailing slash). Redeploy the main site. Without this, the browser blocks the landing page from talking to the assistant.

## Changing how it looks

It comes styled (teal, rounded, follows dark mode). To match your landing page, add CSS like this on the landing page:

    .sgss-hub { --hub-accent: #your-brand-colour; --hub-bg: #fff; --hub-soft: #f6f6f6; max-width: 960px; }

Other options on the script tag: data-title="Your heading", data-target="#another-id", data-no-style (skip the built-in styles entirely). Add class "hub-light" to the div to keep it light in dark mode.

## Changing how it behaves

Edit the text in buildSystem() in netlify/lib/hub-assistant.mts. The data (services, jobs, courses) is attached automatically from services.json, the jobs database and courses.json, so when you update those, this assistant updates too.

## Good to know

- If the jobs database is down, it still answers referral and training questions and points people to /jobs/.
- Same privacy rules as the other assistants: identifiers are blocked, nothing is stored, only "+1 use today" is counted.
- Rate limit: 10 questions per minute per visitor.
