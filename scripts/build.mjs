// Build step for SG Social Services. Netlify runs this on every deploy (see netlify.toml).
//
// It copies public/ to dist/ and then:
//   1. writes every listing into the service directory HTML, so search engines and slow
//      connections see the full directory without waiting for JavaScript
//   2. creates a page per presenting issue at /help/<slug>/, with its own title,
//      description and listings (copy lives in content/categories.json)
//   3. writes sitemap.xml and adds it to robots.txt
//   4. adds the canonical link, share image tags and structured data (JSON-LD)
//
// You never edit dist/ by hand. Edit public/services.json and content/categories.json as before.
//
// Published canonical URLs always use the primary HTTPS domain.

import { directoryDates, fileDate } from "./directory-freshness.mjs";
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RULES, SITE_NAME, checkSeo, readStaticMeta, resolveMeta, validateDirectory } from "./seo.mjs";
import { seoPreviewHtml } from "./seo-preview.mjs";
import { navigation, navigationAssets } from "../netlify/lib/site-navigation.mjs";

import { sitemapXml, breadcrumbs, canonicalOrigin, freshness, iconLinks, jsonLd, siteSchema } from "../netlify/lib/page-seo.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const slugify = s => String(s).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function between(html, start, end, what) {
  const a = html.indexOf(start);
  const b = a === -1 ? -1 : html.indexOf(end, a);
  if (a === -1 || b === -1) throw new Error(`Build: couldn't find the ${what} in the service directory template`);
  return html.slice(a, b + end.length);
}

function replaceMarker(html, name, content) {
  const re = new RegExp(`<!-- build:${name}\\b[^>]*-->`);
  if (!re.test(html)) throw new Error(`Build: marker "build:${name}" is missing`);
  return html.replace(re, () => content);
}

export function categoryPages(directory, copy) {
  return directory.categories
    .filter(c => c.id !== "crest-youth")
    .map(c => {
      const extra = copy[c.id] || {};
      const services = directory.services.filter(s => s.cats.includes(c.id) || (c.id === "crest" && s.cats.includes("crest-youth")));
      const title = (extra.title || "").trim().replace("{count}", String(services.length)) || `${c.label} services in Singapore`;
      const description = (extra.description || "").trim() || `${c.label}: services and helplines in Singapore for counsellors and social workers making referrals.`;
      return {
        ...c,
        slug: (extra.slug || "").trim() || slugify(c.label),
        title, // the page heading
        description,
        updated: directory.updated,
        intro: (extra.intro || "").trim() || `Services and helplines in Singapore for ${c.label.toLowerCase()}.`,
        meta: resolveMeta({ ...extra, title, description }), // search and social preview text
        services,
      };
    })
    .filter(c => c.services.length > 0); // no empty pages
}

function browseNav(pages, esc, currentId) {
  return `<nav class="wrap browse" aria-labelledby="browseTitle">
    <h2 id="browseTitle">Browse by presenting issue</h2>
    <ul>${pages.map(p => `<li><a href="/help/${p.slug}/"${p.id === currentId ? ' aria-current="page"' : ""}>${esc(p.label)}</a></li>`).join("")}</ul>
  </nav>`;
}

function shareTags(esc, base, url) {
  return `<link rel="canonical" href="${esc(url)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(base)}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="SG Social Services: referral directory for social services in Singapore">
<meta name="twitter:image" content="${esc(base)}/og-image.png">`;
}

const urgentHelp = `<aside class="help-now" aria-labelledby="help-now-title">
  <strong id="help-now-title">Need help now?</strong>
  <ul>
    <li>Emergency: <a href="tel:995">995</a> (ambulance) / <a href="tel:999">999</a> (police)</li>
    <li>Samaritans of Singapore: <a href="tel:1767">1767</a></li>
    <li>National mindline: <a href="tel:1771">1771</a></li>
    <li>IMH Mental Health Helpline: 6389 2222 (former number. Call <a href="tel:1771">1771</a> for mental health support.)</li>
    <li>National Anti-Violence and Sexual Harassment Helpline: <a href="tel:18007770000">1800 777 0000</a></li>
  </ul>
</aside>`;

const regions = new Set(["Central", "East", "North", "North-East", "West", "South", "Islandwide"]);
function serviceArea(service, category) {
  if (category === "msf-sso") return service.name.split(" @ ")[1] || "";
  if (category === "msf-fsc" && service.tags?.[0] === "FSC") return service.tags[1] || "";
  return service.tags?.find(tag => regions.has(tag)) || "";
}

function orderedServices(services, category) {
  return [...services].sort((a, b) => {
    const area = service => serviceArea(service, category) || "\uffff";
    return area(a).localeCompare(area(b), "en-SG") || a.name.localeCompare(b.name, "en-SG");
  });
}

function officeTable(services, category, esc) {
  return `<div class="help-table" tabindex="0" role="region" aria-label="Service contacts">
    <table><caption>Contacts by area</caption>
      <thead><tr><th scope="col">Area</th><th scope="col">Name</th><th scope="col">Address</th><th scope="col">Phone</th><th scope="col">Hours</th></tr></thead>
      <tbody>${services.filter(service => service.id !== "fsc").map(service => {
        const hours = service.h24 ? "24 hours" : service.other?.match(/(?:^|;\s*)[^;]*hours:\s*([^;]+)/i)?.[1];
        const remote = service.tags?.includes("No walk-ins") ? " (remote service, no walk-ins)" : "";
        return `<tr><td>${esc(serviceArea(service, category) || "—")}</td><th scope="row">${esc(service.name + remote)}</th>
          <td>${esc(service.address || "—")}</td><td>${esc(service.phone || "—")}</td><td>${esc(hours || "—")}</td></tr>`;
      }).join("")}</tbody>
    </table>
  </div>`;
}

export function categoryHtml({ page, pages, base, footer, render, comcare }) {
  const { esc, card } = render;
  const url = `${base}/help/${page.slug}/`;
  const n = page.services.length;
  const services = ["crest", "msf-sso", "msf-fsc"].includes(page.id)
    ? orderedServices(page.services, page.id) : page.services;
  const cards = list => `<div class="grid">${list.map(service => card(service, { contactFirst: true })).join("")}</div>`;
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      breadcrumbs(base, ["Help", "/service-directory/"], [page.label, `/help/${page.slug}/`]),
      {
        "@type": "CollectionPage",
        name: page.title,
        description: page.meta.description,
        url,
        dateModified: page.updated,
        inLanguage: "en-SG",
        isPartOf: { "@type": "WebSite", name: "SG Social Services", url: `${base}/` },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: n,
          itemListElement: services.map((s, i) => ({
            "@type": "ListItem",
            position: i + 1,
            item: {
              "@type": "Service",
              name: s.name,
              description: s.desc,
              ...(s.web ? { url: s.web } : {}),
              areaServed: { "@type": "Country", name: "Singapore" },
              provider: { "@type": "Organization", name: s.org, ...(s.phone ? { telephone: s.phone } : {}) },
            },
          })),
        },
      },
    ],
  };

  return `<!doctype html>
<html lang="en-SG">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(page.meta.title)}</title>
<meta name="description" content="${esc(page.meta.description)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&family=Source+Sans+3:wght@400;600;700&family=IBM+Plex+Mono:wght@500&display=swap">
<link rel="stylesheet" href="/site.css">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="apple-mobile-web-app-title" content="SG Social">
<meta name="theme-color" content="#18262B" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#E6ECEA" media="(prefers-color-scheme: dark)">
<meta property="og:site_name" content="SG Social Services">
<meta property="og:title" content="${esc(page.meta.socialTitle)}">
<meta property="og:description" content="${esc(page.meta.socialDescription)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="en_SG">
<meta name="twitter:card" content="summary_large_image">
${shareTags(esc, base, url)}
${jsonLd(data)}
<link rel="stylesheet" href="/theme.css">
<script src="/theme.js"></script>
<script src="/track.js" defer></script>
</head>
<body>
<main>
  <section class="wrap issue-hero" aria-labelledby="pageTitle">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/service-directory">Directory</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(page.label)}</span></nav>
    <h1 id="pageTitle">${esc(page.title)}</h1>
    <p>${esc(page.intro)}</p>
    ${freshness(page.updated)}
    ${urgentHelp}
  </section>

  <section class="wrap" aria-labelledby="listTitle">
    <h2 id="listTitle">${n} ${n === 1 ? "service" : "services"}</h2>
    ${page.id === "msf-sso" && comcare ? `<p>ComCare hotline: <a href="tel:${esc(comcare.replace(/[^0-9]/g, ""))}">${esc(comcare)}</a>. A dash means an office-specific detail is unavailable. Check with MSF for office hours.</p>` : ""}
    ${page.id === "msf-fsc" ? '<p><a href="https://www.msf.gov.sg/directories#familytab">Find your centre using the MSF locator</a></p>' : ""}
    ${["msf-sso", "msf-fsc"].includes(page.id) ? officeTable(services, page.id, esc) : ""}
    ${page.id === "crest" ? `<nav aria-label="Programme sections"><a href="#crest-teams">CREST</a> · <a href="#crest-youth-teams">CREST-Youth</a></nav>
      <section id="crest-teams"><h3>CREST teams</h3>${cards(services.filter(s => !s.cats.includes("crest-youth")))}</section>
      <section id="crest-youth-teams"><h3>CREST-Youth teams</h3>${cards(services.filter(s => s.cats.includes("crest-youth")))}</section>`
      : cards(services)}
    <div class="cta">
      <p><strong>Working with more than one presenting issue?</strong> Describe the de-identified case to the assistant and it suggests which services fit, in what order.</p>
      <a class="btn teal" href="/service-directory#assistant">Use the case assistant</a>
    </div>
  </section>

  ${browseNav(pages, esc, page.id)}
</main>

${footer}

<script>
// "Report an update" opens the form in the directory, already set to this listing.
document.addEventListener("click", e => {
  const b = e.target.closest("[data-report]");
  if (b) location.href = "/service-directory/?report=" + encodeURIComponent(b.dataset.report);
});
</script>
</body>
</html>
`;
}

function sitemapEntries(pages, directoryDate, trainingDate, sourceDate) {
  return [
    ["/", directoryDate],
    ["/service-directory/", directoryDate],
    ...pages.map(page => [`/help/${page.slug}/`, page.updated]),
    ["/jobs/"],
    ["/training/", trainingDate],
    ["/resources/"],
    ...["/jobs/post/", "/training/submit-course/", "/referral-cheat-sheet/", "/recommend/", "/report/", "/sitemap/", "/privacy/"]
      .map(route => [route, sourceDate(route)]),
  ];
}

const staticDescriptions = {
  "/admin/": "Manage submissions to the SG Social Services directory and review suggested listing additions and corrections before publishing changes to the directory.",
  "/admin/jobs/": "Review job submissions, manage listings on the Singapore social service jobs board and check application links from the SG Social Services admin page.",
  "/admin/training/": "Review training course submissions and manage which courses appear in the SG Social Services directory for counsellors and other helping professionals.",
  "/admin/stats/": "Review SG Social Services usage statistics, including site traffic, directory visits and activity across the search and referral tools in the dashboard.",
  "/admin/leads/": "View and manage sign-ups for the SG Social Services referral cheat sheet, including the contact details people shared when requesting the printable guide.",
  "/admin/resources/": "Draft, edit and publish articles in the SG Social Services resource library for readers interested in referrals and Singapore’s helping professions.",
  "/training/course-submitted/": "Confirm that your training course was submitted for review and return to the Singapore training directory to browse courses for helping professionals.",
};

function pageRoute(relative) {
  const route = relative.split(path.sep).join("/");
  return "/" + (route.endsWith("index.html") ? route.slice(0, -"index.html".length) : route.replace(/\.html$/, "/"));
}

export async function finalizeHtml(outDir, base, trainingDate) {
  for (const relative of await readdir(outDir, { recursive: true })) {
    if (!relative.endsWith(".html")) continue;
    const file = path.join(outDir, relative);
    let html = await readFile(file, "utf8");
    const route = pageRoute(relative);
    const url = base + route;
    const meta = readStaticMeta(html);
    if (!meta.description) {
      const description = staticDescriptions[route];
      if (description) html = html.replace("</head>", `<meta name="description" content="${description}">\n</head>`);
    }
    html = html.replace(/<link\s+rel="(?:icon|apple-touch-icon)"[^>]*>\s*/gi, "")
      .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, "")
      .replace(/(<meta property="og:url" content=")[^"]*/g, (_, start) => start + url);
    const isBoard = route === "/jobs/" || route === "/training/";
    const section = route.startsWith("/jobs/") ? ["Jobs", "/jobs/"]
      : route.startsWith("/training/") ? ["Training", "/training/"] : null;
    const pageData = section ? jsonLd({ "@graph": [
      breadcrumbs(base, section, ...(isBoard ? [] : [[meta.title, route]])),
      { "@type": "WebPage", "@id": `${url}#page`, url, name: meta.title,
        ...(route === "/training/" ? { dateModified: trainingDate } : {}) },
    ] }) : "";
    if (route === "/training/") html = html.replace("</h1>", `</h1>\n    <!-- data-freshness -->${freshness(trainingDate)}<!-- /data-freshness -->`);
    if (route === "/jobs/") html = html.replace("</h1>", "</h1>\n    <!-- data-freshness --><!-- /data-freshness -->");
    await writeFile(file, html.replace("</head>", `${navigationAssets}
<link rel="canonical" href="${url}">
${iconLinks}
${route === "/" ? "" : jsonLd(siteSchema(base))}
${isBoard ? `<!-- page-data -->${pageData}<!-- /page-data -->` : pageData}
</head>`)
      .replace(/<body\b[^>]*>/i, tag => `${tag}\n${navigation(route)}`));
    if (path.basename(relative) !== "index.html") {
      const index = path.join(outDir, route.slice(1), "index.html");
      await mkdir(path.dirname(index), { recursive: true });
      await rename(file, index);
    }
  }
}

export async function build({ root = ROOT, outDir = path.join(root, "dist"), siteUrl, date } = {}) {
  const base = String(siteUrl || canonicalOrigin).replace(/\/+$/, "");
  const today = date || new Date().toISOString().slice(0, 10);
  const pub = path.join(root, "public");

  // Load the shared renderer the browser uses, so built cards match live ones exactly.
  await import(pathToFileURL(path.join(pub, "render.js")).href + `?v=${Date.now()}`);
  const render = globalThis.SGSSRender;

  const readJson = async (file, fallback) => {
    if (!existsSync(file)) return fallback;
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (e) { throw new Error(`Build stopped: ${path.relative(root, file)} isn't valid JSON (${e.message}). The live site is unchanged.`); }
  };
  const directory = await readJson(path.join(pub, "services.json"));
  const problems = validateDirectory(directory);
  if (problems.length) {
    // Stop before deploying, so a broken edit never replaces the working site.
    throw new Error(`Build stopped: public/services.json has ${problems.length} problem(s). The live site is unchanged.\n - ${problems.join("\n - ")}`);
  }
  const copy = await readJson(path.join(root, "content", "categories.json"), {});
  const site = await readJson(path.join(root, "content", "site.json"), {});
  const pages = categoryPages(directory, copy);
  const updated = directoryDates(root, pages, directory);
  for (const page of pages) page.updated = updated.get(page.id) || directory.updated;
  const comcare = directory.services.find(service => service.id === "comcare")?.phone;
  const homeMeta = resolveMeta(site.home);
  const directoryMeta = resolveMeta(site.directory);
  const privacyMeta = resolveMeta(site.privacy);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await cp(pub, outDir, { recursive: true });

  const source = await readFile(path.join(pub, "service-directory.html"), "utf8");
  const footer = between(source, "<footer>", "</footer>", "footer");
  const { esc } = render;
  const total = directory.services.length;
  const referralForm = (await readFile(path.join(root, "content", "referral-form.html"), "utf8")).trim();
  let home = applyMeta(await readFile(path.join(pub, "index.html"), "utf8"), homeMeta, esc);
  home = replaceMarker(home, "head", shareTags(esc, base, `${base}/`) + "\n" + jsonLd(siteSchema(base)));
  const number = new Intl.NumberFormat("en-SG");
  const training = await readJson(path.join(pub, "training", "courses.json"));
  home = replaceMarker(home, "service-count", number.format(total));
  home = replaceMarker(home, "issue-count", number.format(pages.length));
  home = replaceMarker(home, "training-count", number.format(training.courses.length));
  home = replaceMarker(home, "referral-form", referralForm);
  const featured = ["mental", "family", "financial", "youth", "disability", "crisis"];
  const featuredPages = featured.map(id => pages.find(page => page.id === id)).filter(Boolean);
  home = replaceMarker(home, "featured-issues", `<ul>${featuredPages.map(page => `<li><a href="/help/${esc(page.slug)}/">${esc(page.label)} <span aria-hidden="true">→</span></a></li>`).join("")}</ul><p><a href="/service-directory#browseTitle">See all presenting issues</a></p>`);
  await writeFile(path.join(outDir, "index.html"), home);

  const referralPage = await readFile(path.join(pub, "referral-cheat-sheet.html"), "utf8");
  const referralPageWithHead = replaceMarker(referralPage, "head", shareTags(esc, base, `${base}/referral-cheat-sheet`));
  await writeFile(path.join(outDir, "referral-cheat-sheet.html"), replaceMarker(referralPageWithHead, "referral-form", referralForm));

  let serviceDirectory = applyMeta(source, directoryMeta, esc);
  serviceDirectory = replaceMarker(serviceDirectory, "head", shareTags(esc, base, `${base}/service-directory`) + "\n" + jsonLd({
    "@context": "https://schema.org", "@type": "CollectionPage", name: directoryMeta.title,
    url: `${base}/service-directory/`, description: directoryMeta.description, inLanguage: "en-SG",
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${base}/` },
  }));
  serviceDirectory = replaceMarker(serviceDirectory, "count", `${total} of ${total} services`);
  serviceDirectory = replaceMarker(serviceDirectory, "cats", render.chips(directory.categories, directory.services, "all"));
  serviceDirectory = replaceMarker(serviceDirectory, "grid", directory.services.map(render.card).join(""));
  serviceDirectory = replaceMarker(serviceDirectory, "browse", browseNav(pages, esc));
  await writeFile(path.join(outDir, "service-directory.html"), serviceDirectory);

  // One page per presenting issue.
  for (const page of pages) {
    const dir = path.join(outDir, "help", page.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), categoryHtml({ page, pages, base, footer, render, comcare }));
  }

  // Privacy page: its own search and preview text, plus a canonical link.
  if (existsSync(path.join(pub, "privacy.html"))) {
    let privacy = applyMeta(await readFile(path.join(pub, "privacy.html"), "utf8"), privacyMeta, esc);
    const extra = `${shareTags(esc, base, `${base}/privacy.html`)}
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="${esc(privacyMeta.socialTitle)}">
<meta property="og:description" content="${esc(privacyMeta.socialDescription)}">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
`;
    privacy = privacy.replace("</head>", () => extra + "</head>");
    await writeFile(path.join(outDir, "privacy.html"), privacy);
  }

  // Sitemap, and point robots.txt at it.
  let htmlSitemap = await readFile(path.join(pub, "sitemap.html"), "utf8");
  htmlSitemap = replaceMarker(htmlSitemap, "head", shareTags(esc, base, `${base}/sitemap`));
  htmlSitemap = replaceMarker(htmlSitemap, "browse", browseNav(pages, esc));
  htmlSitemap = replaceMarker(htmlSitemap, "footer", footer);
  await writeFile(path.join(outDir, "sitemap.html"), htmlSitemap);
  const courseForm = path.join(outDir, "training", "submit-course", "index.html");
  await writeFile(courseForm, replaceMarker(await readFile(courseForm, "utf8"), "head", shareTags(esc, base, `${base}/training/submit-course/`)));
  const sourceDate = route => {
    const stem = route.slice(1, -1);
    const nested = `public/${stem}/index.html`;
    const file = existsSync(path.join(root, nested)) ? nested : `public/${stem}.html`;
    return fileDate(root, file);
  };
  const entries = sitemapEntries(pages, fileDate(root, "public/services.json") || directory.updated, training.updated, sourceDate);
  await writeFile(path.join(outDir, "sitemap.xml"), sitemapXml(base, entries));
  await mkdir(path.join(outDir, "_seo"), { recursive: true });
  await writeFile(path.join(outDir, "_seo", "sitemap.json"), JSON.stringify(entries));
  const robots = existsSync(path.join(pub, "robots.txt")) ? await readFile(path.join(pub, "robots.txt"), "utf8") : "User-agent: *\nAllow: /\n";
  await writeFile(path.join(outDir, "robots.txt"), robots.trimEnd() + `\n\nSitemap: ${base}/sitemap.xml\n`);

  // SEO checks, shown in the deploy log and on /admin/seo. Warnings never stop a deploy.
  const seoPages = [
    { name: "Home", path: "/", meta: homeMeta },
    { name: "Service directory", path: "/service-directory/", meta: directoryMeta },
    ...pages.map(p => ({ name: p.label, path: `/help/${p.slug}/`, meta: p.meta })),
    ...await Promise.all(["jobs", "training"].map(async name => ({
      name, path: `/${name}/`, meta: readStaticMeta(await readFile(path.join(pub, name, "index.html"), "utf8")),
    }))),
    { name: "Privacy", path: "/privacy/", meta: privacyMeta },
  ];
  const issues = checkSeo(seoPages);
  await mkdir(path.join(outDir, "admin"), { recursive: true });
  await writeFile(path.join(outDir, "admin", "seo.html"), seoPreviewHtml({ pages: seoPages, issues, base, rules: RULES, esc, builtAt: today }));
  // For the /admin/stats dashboard: which /help/ address belongs to which presenting issue.
  await writeFile(path.join(outDir, "admin", "issues.json"), JSON.stringify(pages.map(p => ({ id: p.id, label: p.label, slug: p.slug }))));
  await finalizeHtml(outDir, base, training.updated);
  for (const name of ["jobs", "training"]) {
    await cp(path.join(outDir, name, "index.html"), path.join(outDir, "_seo", `${name}.txt`));
  }

  return { base, pages: pages.map(p => ({ id: p.id, slug: p.slug, count: p.services.length })), total, issues };
}

// Swaps in a page's title, description and social text, keeping everything else.
function applyMeta(html, meta, esc) {
  const set = (re, tag) => { html = re.test(html) ? html.replace(re, () => tag) : html.replace("</head>", () => tag + "\n</head>"); };
  set(/<title>[\s\S]*?<\/title>/, `<title>${esc(meta.title)}</title>`);
  set(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(meta.description)}">`);
  if (/<meta property="og:title"/.test(html)) set(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(meta.socialTitle)}">`);
  if (/<meta property="og:description"/.test(html)) set(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(meta.socialDescription)}">`);
  return html;
}

// Run directly: node scripts/build.mjs
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    const result = await build();
    console.log(`Built ${result.total} listings and ${result.pages.length} presenting-issue pages for ${result.base}`);
    if (result.issues.length) {
      console.warn(`\nSEO: ${result.issues.length} suggestion(s). See ${result.base}/admin/seo after this deploy.`);
      for (const i of result.issues) console.warn(` - ${i.page} (${i.path}) ${i.field}: ${i.message}`);
    } else {
      console.log("SEO: all titles and descriptions pass the checks.");
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
