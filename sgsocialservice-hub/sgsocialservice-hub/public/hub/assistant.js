/* SG Social Services: all-in-one assistant widget (services directory + jobs board + training courses).
 *
 * Drop this onto any page:
 *   <div id="sgss-assistant"></div>
 *   <script src="/hub/assistant.js" defer></script>
 *
 * On a different Netlify site from the main one, point it at the main site's API:
 *   <script src="https://YOUR-MAIN-SITE/hub/assistant.js" data-api="https://YOUR-MAIN-SITE/api/hub-assistant" defer></script>
 * and add the landing page's address to ALLOWED_ORIGINS on the main site (see UPLOAD-NOTES.md).
 *
 * Optional attributes on the <script> tag:
 *   data-target="#some-id"   where to put the widget (default #sgss-assistant)
 *   data-title="..."         heading text
 *   data-no-style            skip the built-in styles if you want to style it yourself
 *
 * The conversation stays in the visitor's browser and is gone when they leave or press "Start over".
 */
(function () {
  "use strict";
  const script = document.currentScript || document.querySelector('script[src*="hub/assistant.js"]');
  const opt = k => script?.getAttribute(`data-${k}`);
  const API = opt("api") || "/api/hub-assistant";
  const TITLE = opt("title") || "Ask the SG Social Services Assistant";
  const MAX_TURNS = 29;

  // ---------- safe markdown: "## " headings, "- " bullets, **bold**, [label](https://link). Everything else is escaped. ----------
  const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function inline(s) {
    const tokens = /\*\*(.+?)\*\*|\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;
    let html = "", last = 0;
    for (const m of s.matchAll(tokens)) {
      html += esc(s.slice(last, m.index));
      if (m[1] !== undefined) html += `<strong>${inline(m[1])}</strong>`;
      else {
        let safe = false;
        try { safe = ["https:", "http:"].includes(new URL(m[3]).protocol); } catch {}
        html += safe ? `<a href="${esc(m[3])}" target="_blank" rel="noopener noreferrer">${esc(m[2])}</a>` : esc(m[0]);
      }
      last = m.index + m[0].length;
    }
    return html + esc(s.slice(last));
  }
  function md(t) {
    let html = "", inList = false;
    for (const raw of String(t || "").split("\n")) {
      const l = raw.trim();
      if (/^#{1,4}\s/.test(l)) { if (inList) { html += "</ul>"; inList = false; } html += `<h4>${inline(l.replace(/^#+\s*/, ""))}</h4>`; }
      else if (/^([-*]|\d{1,2}[.)])\s/.test(l)) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${inline(l.replace(/^([-*]|\d{1,2}[.)])\s/, ""))}</li>`; }
      else if (l) { if (inList) { html += "</ul>"; inList = false; } html += `<p>${inline(l)}</p>`; }
    }
    return inList ? html + "</ul>" : html;
  }

  const CSS = `
.sgss-hub{--hub-accent:#1f6f6b;--hub-accent-ink:#fff;--hub-bg:#fff;--hub-soft:#f3f6f5;--hub-line:#d9e1df;--hub-ink:#1d2624;--hub-muted:#5b6866;
  font:inherit;color:var(--hub-ink);background:var(--hub-bg);border:1px solid var(--hub-line);border-radius:16px;padding:20px;max-width:860px;margin:0 auto;box-sizing:border-box}
.sgss-hub *{box-sizing:border-box}
.sgss-hub h2{font-size:1.3rem;margin:0 0 4px}
.sgss-hub .hub-sub{color:var(--hub-muted);margin:0 0 14px;font-size:.95rem;line-height:1.5}
.sgss-hub .hub-chips{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}
.sgss-hub .hub-chip{border:1px solid var(--hub-line);background:var(--hub-soft);color:var(--hub-ink);border-radius:999px;padding:7px 14px;font:inherit;font-size:.9rem;cursor:pointer}
.sgss-hub .hub-chip:hover,.sgss-hub .hub-chip:focus-visible{border-color:var(--hub-accent);outline:none}
.sgss-hub .hub-log{border:1px solid var(--hub-line);border-radius:12px;background:var(--hub-soft);padding:14px;min-height:140px;max-height:60vh;overflow-y:auto;margin-bottom:12px;line-height:1.55}
.sgss-hub .hub-log .placeholder{color:var(--hub-muted);margin:0}
.sgss-hub .msg{margin:0 0 12px}
.sgss-hub .msg.user{background:var(--hub-bg);border:1px solid var(--hub-line);border-radius:10px;padding:10px 12px;white-space:pre-wrap;margin-left:12%}
.sgss-hub .msg.bot h4{font-size:1rem;margin:14px 0 6px}
.sgss-hub .msg.bot h4:first-child{margin-top:0}
.sgss-hub .msg.bot p{margin:0 0 8px}
.sgss-hub .msg.bot ul{margin:0 0 10px;padding-left:20px}
.sgss-hub .msg.bot li{margin:0 0 6px}
.sgss-hub .msg.bot a{color:var(--hub-accent)}
.sgss-hub .thinking{color:var(--hub-muted);font-style:italic}
.sgss-hub .err{color:#a33a2b}
.sgss-hub textarea{width:100%;min-height:96px;resize:vertical;border:1px solid var(--hub-line);border-radius:10px;padding:10px 12px;font:inherit;color:inherit;background:var(--hub-bg)}
.sgss-hub textarea:focus{outline:2px solid var(--hub-accent);outline-offset:1px}
.sgss-hub .hub-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px}
.sgss-hub .hub-send{background:var(--hub-accent);color:var(--hub-accent-ink);border:0;border-radius:10px;padding:10px 18px;font:inherit;font-weight:600;cursor:pointer}
.sgss-hub .hub-send:disabled{opacity:.6;cursor:wait}
.sgss-hub .hub-reset{background:none;border:1px solid var(--hub-line);color:var(--hub-ink);border-radius:10px;padding:9px 14px;font:inherit;cursor:pointer}
.sgss-hub .hub-status{color:var(--hub-muted);font-size:.85rem}
.sgss-hub .hub-note{color:var(--hub-muted);font-size:.8rem;margin:12px 0 0;line-height:1.5}
@media (prefers-color-scheme:dark){.sgss-hub:not(.hub-light){--hub-accent:#6cc4bd;--hub-accent-ink:#0f1b1a;--hub-bg:#151b1a;--hub-soft:#1c2423;--hub-line:#2e3a38;--hub-ink:#e6eeec;--hub-muted:#9fb0ad}.sgss-hub:not(.hub-light) .err{color:#f0a196}}
@media (max-width:560px){.sgss-hub{padding:14px;border-radius:12px}.sgss-hub .msg.user{margin-left:0}.sgss-hub .hub-chips{flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px}.sgss-hub .hub-chip{white-space:nowrap}}`;

  const STARTERS = [
    ["Find services for a case", "I'm looking for services for a client. Here's the de-identified case: "],
    ["Find a job", "I'm looking for a job. My background is: "],
    ["Find training", "I'd like to find training. I'm a "],
    ["Not sure, help me", "I'm not sure where to start. Can you tell me what you can help with?"],
  ];
  const PLACEHOLDER = '<p class="placeholder">Ask about services for a case, jobs in the sector, or training and courses. Answers come with links you can open.</p>';

  function mount() {
    const target = document.querySelector(opt("target") || "#sgss-assistant");
    if (!target || target.dataset.sgssMounted) return;
    target.dataset.sgssMounted = "1";
    if (!opt("no-style") && !document.getElementById("sgss-hub-style")) {
      const st = document.createElement("style");
      st.id = "sgss-hub-style";
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    target.classList.add("sgss-hub");
    target.innerHTML = `
      <h2>${esc(TITLE)}</h2>
      <p class="hub-sub">One assistant for the whole of SG Social Services: find services for a case, jobs that fit your background, and training with fees, funding and accreditation.</p>
      <div class="hub-chips" role="group" aria-label="Quick starts">${STARTERS.map(([label], i) => `<button type="button" class="hub-chip" data-i="${i}">${esc(label)}</button>`).join("")}</div>
      <div class="hub-log" aria-live="polite">${PLACEHOLDER}</div>
      <label class="hub-label" for="sgssHubAsk" style="position:absolute;left:-9999px">Your message</label>
      <textarea id="sgssHubAsk" placeholder="e.g. My client is a 70-year-old caregiver for her husband with dementia and is burning out. What can I refer her to?"></textarea>
      <div class="hub-row">
        <button type="button" class="hub-send">Ask</button>
        <button type="button" class="hub-reset">Start over</button>
        <span class="hub-status" role="status"></span>
      </div>
      <p class="hub-note">Please leave out names, NRIC, phone numbers and emails. Nothing you type is stored. The assistant can make mistakes, so check details on the linked pages before you act on them. In a crisis, call SOS 1767 or mindline 1771 (both 24 hours), or 995 in an emergency.</p>`;

    const $ = s => target.querySelector(s);
    const log = $(".hub-log"), ask = $("textarea"), btn = $(".hub-send"), status = $(".hub-status");
    let convo = [], ctl = null;
    const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    function addMsg(cls, html) {
      if (!convo.length && log.querySelector(".placeholder")) log.innerHTML = "";
      const el = document.createElement("div");
      el.className = `msg ${cls}`;
      el.innerHTML = html;
      log.appendChild(el);
      return el;
    }

    async function send() {
      const text = ask.value.trim();
      if (text.length < 3) { ask.focus(); return; }
      if (convo.length >= MAX_TURNS) { addMsg("bot", '<p class="err">This conversation is getting long. Press "Start over" to begin a new one.</p>'); return; }
      addMsg("user", esc(text));
      convo.push({ role: "user", content: text });
      ask.value = "";
      const bot = addMsg("bot", '<p class="thinking">Looking through the directory, jobs and courses…</p>');
      log.scrollTop = log.scrollHeight;
      btn.disabled = true; btn.textContent = "Thinking…"; status.textContent = "Writing…";
      ctl?.abort(); ctl = new AbortController();
      let acc = "";
      try {
        const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: convo }), signal: ctl.signal });
        if (!r.ok) {
          const e = await r.json().catch(() => ({}));
          bot.innerHTML = `<p class="err">${esc(e.error || (r.status === 429 ? "Lots of questions right now. Wait a minute and try again." : "Something went wrong. Try again in a moment."))}</p>`;
          convo.pop(); ask.value = text; return;
        }
        const reader = r.body.getReader(), dec = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const stick = nearBottom();
          acc += dec.decode(value, { stream: true });
          bot.innerHTML = md(acc);
          if (stick) log.scrollTop = log.scrollHeight; // follow the answer unless the reader has scrolled up
        }
        bot.innerHTML = md(acc);
        convo.push({ role: "assistant", content: acc || "(no reply)" });
      } catch (err) {
        if (err.name !== "AbortError") {
          bot.innerHTML = (acc ? md(acc) : "") + '<p class="err">The connection dropped. Try again in a moment.</p>';
          if (acc) convo.push({ role: "assistant", content: acc }); else { convo.pop(); ask.value = text; }
        }
      } finally {
        btn.disabled = false;
        btn.textContent = convo.length ? "Send reply" : "Ask";
        status.textContent = "";
        if (convo.length) ask.placeholder = "Reply to follow up, e.g. \"only services in the East\" or \"which of these jobs take fresh grads?\"";
      }
    }

    btn.addEventListener("click", send);
    ask.addEventListener("keydown", e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); });
    target.querySelectorAll(".hub-chip").forEach(chip => chip.addEventListener("click", () => {
      const [, text] = STARTERS[Number(chip.dataset.i)];
      if (/\?$/.test(text)) { ask.value = text; send(); return; }
      ask.value = text; ask.focus(); ask.setSelectionRange(text.length, text.length);
    }));
    $(".hub-reset").addEventListener("click", () => {
      ctl?.abort(); convo = [];
      log.innerHTML = PLACEHOLDER;
      btn.textContent = "Ask"; btn.disabled = false; status.textContent = ""; ask.value = ""; ask.focus();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
  window.SGSSHubAssistant = { md, esc, mount };
})();
