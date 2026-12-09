const login = document.querySelector("#leads-login");
const key = document.querySelector("#leads-key");
const status = document.querySelector("#leads-status");
const results = document.querySelector("#leads-results");
const rows = document.querySelector("#leads-rows");
const previous = document.querySelector("#leads-prev");
const next = document.querySelector("#leads-next");
const load = login.querySelector("button");
const time = new Intl.DateTimeFormat("en-SG", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Singapore" });
let page = 1;
let hasMore = false;

async function loadLeads(target) {
  load.disabled = previous.disabled = next.disabled = true;
  delete status.dataset.error;
  status.textContent = "Loading signups…";
  results.hidden = true;
  rows.replaceChildren();
  try {
    const response = await fetch(`/api/admin/leads?page=${target}`, { headers: { "x-admin-key": key.value }, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(data.leads)) throw new Error(data.error || "Couldn’t load leads. Try again in a moment.");
    for (const lead of data.leads) {
      const row = rows.insertRow();
      for (const value of [lead.first_name, lead.last_name, lead.email, time.format(new Date(lead.created_at))]) row.insertCell().textContent = value;
    }
    page = target;
    hasMore = data.hasMore;
    const count = data.leads.length;
    status.textContent = count ? `Page ${page} · ${count} ${count === 1 ? "signup" : "signups"}` : "No signups yet.";
    results.hidden = !count && page === 1;
  } catch (error) {
    status.dataset.error = "";
    status.textContent = error instanceof TypeError ? "Couldn’t connect. Check your connection and try again." : error.message;
  } finally {
    load.disabled = false;
    previous.disabled = page <= 1;
    next.disabled = !hasMore;
  }
}

login.addEventListener("submit", event => { event.preventDefault(); loadLeads(1); });
previous.addEventListener("click", () => loadLeads(page - 1));
next.addEventListener("click", () => loadLeads(page + 1));
