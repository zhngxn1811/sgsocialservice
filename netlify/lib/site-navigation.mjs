const links = [
  ["/", "Home"],
  ["/service-directory/", "Service directory"],
  ["/jobs/", "Jobs board"],
  ["/training/", "Training course directory"],
  ["/resources/", "Resources"],
];

export const supportUrl = "https://buymeacoffee.com/sgsocialservices";
export const navigationAssets = '<link rel="stylesheet" href="/site-navigation.css">\n<script src="/site-navigation.js" defer></script>';

export function navigation(path) {
  const location = path.replace(/\/index\.html$/, "/").replace(/\.html$/, "").replace(/\/$/, "") || "/";
  return `<header class="platform-header"><div class="platform-nav-inner">
    <a class="platform-brand" href="/" aria-label="SG Social Services home">
      <img class="logo-light" src="/brand/sgss-logo-light.webp" width="1110" height="216" alt="SG Social Services">
      <img class="logo-dark" src="/brand/sgss-logo-dark.webp" width="1110" height="216" alt="SG Social Services">
    </a>
    <button class="platform-menu-toggle" type="button" aria-expanded="false" aria-controls="platform-nav" hidden>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path class="platform-menu-open" d="M4 6h16M4 12h16M4 18h16"/>
        <path class="platform-menu-close" d="m6 6 12 12M18 6 6 18"/>
      </svg>
      Menu
    </button>
    <nav class="platform-nav" id="platform-nav" aria-label="Main navigation"><ul>${links.map(([href, label]) => {
      const route = href.replace(/\/$/, "") || "/";
      const current = location === route;
      const section = (route !== "/" && location.startsWith(`${route}/`)) || (route === "/service-directory" && location.startsWith("/help/"));
      return `<li><a href="${href}"${current ? ' aria-current="page"' : section ? ' aria-current="location"' : ""}>${label}</a></li>`;
    }).join("")}<li><a class="platform-support" href="${supportUrl}">Support us <span aria-hidden="true">↗</span></a></li></ul></nav>
    <button class="theme-toggle" type="button" hidden>
      <svg class="theme-moon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20.5 13A8.5 8.5 0 0 1 11 3.5 8.5 8.5 0 1 0 20.5 13Z"/></svg>
      <svg class="theme-sun" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>
      <span>Dark mode</span>
    </button>
  </div></header>`;
}
