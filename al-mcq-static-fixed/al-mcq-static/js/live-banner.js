// Dashboard card for the class that is on now, or the next one today or tomorrow.
import { fetchClasses, phase, isOn, now, timeText, dayText } from "./live.js?v=2";
import { esc, titleCase } from "./format.js";

export async function mountLiveBanner(el) {
  let classes = [], shown = "";

  function draw() {
    const on = classes.find(isOn);
    const next = classes.find((c) => phase(c).name === "soon" && Date.parse(c.starts_at) - now() < 36 * 3600000);
    const c = on || next;
    const start = c && Date.parse(c.starts_at);
    const html = !c ? "" : `
      <div class="card card-pad row no-motion" style="justify-content:space-between;gap:16px;margin-bottom:16px${on ? ";background:var(--brand-deep);color:#fff;border:none" : ""}">
        <div style="flex:1 1 220px;min-width:0">
          <p style="font-size:13px;font-weight:500;${on ? "color:#d9d5ff" : "color:var(--brand-text)"}">${on ? "Live class on now" : `Live class ${dayText(start).toLowerCase()} at ${timeText(start)}`}</p>
          <h2 style="font-size:19px;margin-top:4px">${esc(c.title)}</h2>
          <p style="margin-top:4px;font-size:13px;${on ? "color:#d9d5ff" : "color:var(--muted)"}">${esc([titleCase(c.subject), c.teacher].filter(Boolean).join(", "))}</p>
        </div>
        <a href="live.html?id=${encodeURIComponent(c.id)}" class="pill ${on ? "" : "pill-soft"}"${on ? ' style="background:#fff;color:#221c4d"' : ""}>${on ? "Join class" : "See class"}</a>
      </div>`;
    if (html !== shown) { shown = html; el.innerHTML = html; }
  }

  async function load() {
    const { classes: rows, error } = await fetchClasses();
    if (error) { console.error("[loading live classes]", error); return; }
    classes = rows;
    draw();
  }
  await load();
  setInterval(load, 60000);
  setInterval(draw, 5000);
}
