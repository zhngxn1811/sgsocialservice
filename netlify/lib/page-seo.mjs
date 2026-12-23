export const canonicalOrigin = "https://sgsocialservices.app";

export const jsonLd = data => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...data }).replace(/</g, "\\u003c")}</script>`;

export const iconLinks = `<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" href="/icons/icon-48.png" sizes="48x48">
<link rel="icon" type="image/png" href="/icons/icon-192.png" sizes="192x192">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`;

export function siteSchema(base) {
  return {
    "@graph": [
      { "@type": "WebSite", "@id": `${base}/#website`, name: "SG Social Services", url: `${base}/`, publisher: { "@id": `${base}/#organization` } },
      { "@type": "Organization", "@id": `${base}/#organization`, name: "SG Social Services", url: `${base}/`, logo: `${base}/icons/icon-192.png` },
    ],
  };
}

export function breadcrumbs(base, ...items) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: [["Home", "/"], ...items].map(([name, route], i) => ({
      "@type": "ListItem", position: i + 1, name, item: base + route,
    })),
  };
}

export function freshness(date) {
  return date ? `<p class="meta">Last updated: <time datetime="${date}">${new Intl.DateTimeFormat("en-SG", {
    month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(date))}</time></p>` : "";
}

export function sitemapXml(base, entries) {
  const xml = value => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(([route, date]) => `  <url><loc>${xml(base + route)}</loc>${date ? `<lastmod>${xml(date)}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;
}
