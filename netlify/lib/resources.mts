import { breadcrumbs, iconLinks, jsonLd, siteSchema } from "./page-seo.mjs";
import { articleMeta, resourceIndexMeta } from "./resource-seo.mjs";
import { fullTitle } from "../../scripts/seo.mjs";
import type { resourcePosts } from "../../db/schema.js";
import { navigation, navigationAssets } from "./site-navigation.mjs";

type Post = typeof resourcePosts.$inferSelect;
export type ResourceCard = Pick<Post, "slug" | "title" | "author" | "summary" | "published_on"> & { updated_at?: string };

export const resourceSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function resourceSlug(title: string) {
  return title.normalize("NFKD").toLowerCase().replace(/[\p{M}'’]/gu, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, 100).replace(/-$/, "") || "article";
}

export function resourceFields(input: Record<string, unknown>) {
  const field = (name: string, limit: number) => {
    const value = input[name];
    if (typeof value !== "string") return null;
    const text = value.trim();
    return text && text.length <= limit && !text.includes("\u0000") ? text : null;
  };
  const title = field("title", 160), author = field("author", 100), summary = field("summary", 360), body = field("body", 40_000);
  return title && author && summary && body ? { title, author, summary, body } : null;
}

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]!));

function inline(text: string) {
  const tokens = /\[([^\]\n]+)\]\((?:<(https:\/\/[^\s<>]+)>|(https:\/\/[^\s()<>]+))\)|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let cursor = 0;
  let html = "";
  for (const match of text.matchAll(tokens)) {
    const [raw, label, wrappedUrl, plainUrl, strong, emphasis] = match;
    const offset = match.index!;
    html += escape(text.slice(cursor, offset));
    if (label) html += `<a href="${escape(wrappedUrl || plainUrl)}">${escape(label)}</a>`;
    else if (strong) html += `<strong>${escape(strong)}</strong>`;
    else html += `<em>${escape(emphasis)}</em>`;
    cursor = offset + raw.length;
  }
  return html + escape(text.slice(cursor));
}

export function renderResourceBody(body: string) {
  const blocks: string[] = [];
  let items: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("- ")) {
      items.push(`<li>${inline(line.slice(2))}</li>`);
      continue;
    }
    if (items.length) {
      blocks.push(`<ul>${items.join("")}</ul>`);
      items = [];
    }
    if (line.startsWith("## ")) blocks.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (line) blocks.push(`<p>${inline(line)}</p>`);
  }
  if (items.length) blocks.push(`<ul>${items.join("")}</ul>`);
  return blocks.join("\n");
}

const date = (value: string | null) => value ? `<time datetime="${escape(value)}">${new Intl.DateTimeFormat("en-SG", {
  dateStyle: "long", timeZone: "Asia/Singapore",
}).format(new Date(`${value}T00:00:00+08:00`))}</time>` : "";

function layout(route: string, title: string, description: string, base: string, main: string, indexable = true, modified?: string) {
  const url = escape(`${base}${route}`);
  const crumbs = breadcrumbs(base, ["Resources", "/resources/"], ...(route === "/resources/" ? [] : [[title, route] as [string, string]]));
  const schema = jsonLd({ "@graph": [crumbs, {
    "@type": route === "/resources/" ? "CollectionPage" : "WebPage", url: base + route,
    name: title, description, dateModified: modified?.slice(0, 10),
  }] });

  return `<!doctype html>
<html lang="en-SG">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(fullTitle(title))}</title>
  <meta name="description" content="${escape(description)}">
  ${indexable ? `<link rel="canonical" href="${url}">` : '<meta name="robots" content="noindex">'}
  <meta property="og:title" content="${escape(title)}">
  <meta property="og:description" content="${escape(description)}">
  ${iconLinks}
  ${jsonLd(siteSchema(base))}
  ${indexable ? schema : ""}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&family=Source+Sans+3:wght@400;600;700&display=swap">
  <link rel="stylesheet" href="/site.css">
  <link rel="stylesheet" href="/theme.css">
  ${navigationAssets}
  <link rel="stylesheet" href="/resources.css">
  <script src="/theme.js"></script>
  <script src="/track.js" defer></script>
</head>
<body class="resources-page">
  ${navigation(route)}
  ${main}
  <footer class="resources-footer"><div class="wrap"><a href="/">SG Social Services</a><a href="/service-directory/">Find a service <span aria-hidden="true">↗</span></a></div></footer>
</body>
</html>`;
}

const indexDescription = resourceIndexMeta.description;
const postPath = (slug: string) => `/resources/${encodeURIComponent(slug)}/`;
const postMeta = (post: ResourceCard) => `<p class="resource-meta">By ${escape(post.author)} <span aria-hidden="true">·</span> ${date(post.published_on)}</p>`;

export function renderResourceIndex(posts: ResourceCard[], base: string) {
  const [featured, ...rest] = posts;
  return layout("/resources/", resourceIndexMeta.title, indexDescription, base, `<main class="wrap resources-main">
    <header class="resources-hero">
      <div><p class="eyebrow">SG Social Services · Editorial</p><h1>${resourceIndexMeta.title}</h1><p class="resources-lede">${indexDescription}</p></div>
      <div class="resources-hero-mark" aria-hidden="true"><span>FIELD NOTES</span><span>SG / 01</span></div>
    </header>
    <section class="resources-download" aria-labelledby="download-title">
      <div><p class="eyebrow">Free printable PDF</p><h2 id="download-title">The Singapore Referral Cheat Sheet</h2>
        <p>A quick reference to keep handy when planning social service referrals in Singapore.</p></div>
      <a class="btn teal" href="https://drive.google.com/file/d/1RwlYdXcanSirlSCiRuQIDFlR9BUYQMnO/view?usp=sharing">Get the cheat sheet <span aria-hidden="true">→</span></a>
    </section>
    ${featured ? `<section class="resources-feature" aria-labelledby="feature-title">
      <div class="resources-feature-label"><span class="eyebrow">Start here</span><span class="resources-feature-mark" aria-hidden="true">↘</span></div>
      <div class="resources-feature-body"><h2 id="feature-title"><a href="${postPath(featured.slug)}">${escape(featured.title)}</a></h2>
        <p>${escape(featured.summary)}</p>${postMeta(featured)}<a class="resources-read" href="${postPath(featured.slug)}" aria-label="Read ${escape(featured.title)}">Read article <span aria-hidden="true">↗</span></a></div>
    </section>` : '<p class="resources-empty">No articles have been published yet. Check back soon.</p>'}
    ${rest.length ? `<section class="resources-archive" aria-labelledby="archive-title"><div class="resources-section-heading"><h2 id="archive-title">More articles</h2><span>${rest.length} ${rest.length === 1 ? "article" : "articles"}</span></div>
      <ul class="resources-list">${rest.map(post => `<li><article>${postMeta(post)}<h3><a href="${postPath(post.slug)}">${escape(post.title)} <span aria-hidden="true">↗</span></a></h3><p>${escape(post.summary)}</p></article></li>`).join("")}</ul>
    </section>` : ""}
  </main>`, true, posts.flatMap(post => post.updated_at ? [post.updated_at] : []).sort().at(-1));
}

export function renderResourcePost(post: ResourceCard & { body: string }, base: string) {
  const [title, description] = articleMeta[post.slug] || [post.title, post.summary];
  return layout(postPath(post.slug), title, description, base, `<main class="wrap resources-main resources-story">
    <a class="resources-back" href="/resources/"><span aria-hidden="true">←</span> All resources</a>
    <article><header class="resources-story-header"><p class="eyebrow">Resources · Article</p><h1>${escape(title)}</h1><p class="resources-lede">${escape(description)}</p>${postMeta(post)}</header>
    <div class="resources-prose">${post.slug === "family-service-centre-singapore"
      ? '<p><a href="/help/msf-family-service-centres/">Find a Family Service Centre by area, address or phone</a></p>' : ""}
      ${renderResourceBody(post.body)}</div></article>
  </main>`, true, post.updated_at);
}

export function renderResourceError(base: string, unavailable = false) {
  const title = unavailable ? "Resources temporarily unavailable" : "Article not found";
  const message = unavailable ? "Please try again in a moment." : "This article may have been removed or is not published.";
  return layout("/resources/", title, message, base, `<main class="wrap resources-main resources-story"><h1>${title}</h1><p>${message}</p><p><a href="/resources/">Back to resources</a></p></main>`, false);
}
