// The "Request a lesson" form and "Your requests" list on live.html.
import { supabase } from "./supabase.js";
import { dbError, toast } from "./db.js";
import { esc, titleCase } from "./format.js";
import { TOPICS } from "./topics.js";
import { now, timeText, dayText } from "./live.js?v=3";

const OTHER = "other";
const whenText = (iso) => `${dayText(Date.parse(iso))} at ${timeText(Date.parse(iso))}`;

/** Returns { ask(subject, tutorId), load() }. tutors: every tutor students can see. */
export function mountLessonRequests({ userId, tutors }) {
  const form = document.getElementById("lesson-form"), f = form.elements;
  const msg = document.getElementById("lesson-msg"), listEl = document.getElementById("my-lessons");
  const times = document.getElementById("lesson-times"), addTime = document.getElementById("add-time");
  const show = (id, on) => document.getElementById(id).classList.toggle("hidden", !on);

  function fillSubject() {
    const s = f.subject.value;
    f.tutor.replaceChildren(new Option("Any tutor", ""),
      ...tutors.filter((t) => t.subject === s).map((t) => new Option(t.name, t.id)), new Option("Type a name", OTHER));
    f.lesson.replaceChildren(new Option("Choose a lesson", ""),
      ...TOPICS[s].map(([en, si]) => new Option(`${en} (${si})`, en)), new Option("Type something else", OTHER));
    typed();
  }
  function typed() {
    show("tutor-other", f.tutor.value === OTHER);
    show("lesson-other", f.lesson.value === OTHER);
  }
  f.subject.addEventListener("change", fillSubject);
  f.tutor.addEventListener("change", () => { typed(); if (f.tutor.value === OTHER) f.tutorName.focus(); });
  f.lesson.addEventListener("change", () => { typed(); if (f.lesson.value === OTHER) f.lessonName.focus(); });

  function newTime() {
    const n = times.children.length + 1;
    const min = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    times.insertAdjacentHTML("beforeend", `<label><span class="field-label">${n === 1 ? "Date and time" : `Or this date and time`}</span><input class="field" type="datetime-local" min="${min}"></label>`);
    addTime.classList.toggle("hidden", n >= 3);
  }
  addTime.addEventListener("click", () => { newTime(); times.lastElementChild.querySelector("input").focus(); });

  function reset() { form.reset(); times.replaceChildren(); newTime(); fillSubject(); }
  reset();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (f.website.value) return;                                       // honeypot: real people never see/fill this
    form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
    const fail = (el, text) => { msg.className = "form-msg err"; msg.textContent = text; el.setAttribute("aria-invalid", "true"); el.focus(); };

    const otherTutor = f.tutor.value === OTHER, otherLesson = f.lesson.value === OTHER;
    const lesson = otherLesson ? f.lessonName.value.trim() : f.lesson.value;
    const tutorName = otherTutor ? f.tutorName.value.trim() : null;
    if (otherTutor && !tutorName) return fail(f.tutorName, "Type the tutor's name, or choose Any tutor.");
    if (!lesson) return fail(otherLesson ? f.lessonName : f.lesson, otherLesson ? "Type the lesson you want." : "Choose a lesson, or type something else.");
    if (lesson.length < 2) return fail(f.lessonName, "Type a little more about the lesson.");
    const inputs = [...times.querySelectorAll("input")], filled = inputs.filter((el) => el.value);
    if (!filled.length) return fail(inputs[0], "Choose a date and time.");
    const past = filled.find((el) => new Date(el.value).getTime() <= now());
    if (past) return fail(past, "That time has passed. Choose a later one.");

    const btn = form.querySelector("[type=submit]"); btn.disabled = true;
    msg.className = "form-msg"; msg.textContent = "";
    const { error } = await supabase.from("lesson_requests").insert({
      user_id: userId, subject: f.subject.value, lesson,
      tutor_id: otherTutor ? null : f.tutor.value || null, tutor_name: tutorName,
      times: [...new Set(filled.map((el) => new Date(el.value).toISOString()))].sort(),
      note: f.note.value.trim() || null,
    });
    btn.disabled = false;
    if (error) {
      dbError(error, "sending lesson request", { silent: true });
      msg.className = "form-msg err";
      // P0001: a message our own database rule wrote for the student.
      msg.textContent = error.code === "P0001" ? error.message : "We couldn't send that. Check your connection and try again.";
      return;
    }
    reset();
    msg.className = "form-msg ok"; msg.textContent = "Sent. You'll see the answer under Your lesson requests.";
    toast("Request sent.", "success");
    load();
  });

  const STATUS = { open: "Waiting", planned: "Planned", declined: "Not possible" };
  let drawn = "";
  async function load() {
    const { data, error } = await supabase.rpc("get_my_lesson_requests");
    if (dbError(error, "loading your lesson requests", { silent: true })) {
      if (!drawn) listEl.innerHTML = `<p class="muted" style="font-size:14px">Your requests didn't load. Reload the page to try again.</p>`;
      return;
    }
    const html = data.length ? data.map((r) => `
      <div style="border-top:1px solid var(--hairline);padding:12px 0">
        <div class="row between" style="flex-wrap:nowrap;align-items:flex-start">
          <p style="font-size:14px;font-weight:500">${esc(r.lesson)}</p>
          <span class="chip" style="flex:none${r.status === "planned" ? "" : ";background:var(--hairline);color:var(--muted)"}">${STATUS[r.status]}</span>
        </div>
        <p class="muted" style="margin-top:2px;font-size:13px">${esc([titleCase(r.subject), r.tutor || "Any tutor"].join(", "))}</p>
        <p class="muted" style="margin-top:4px;font-size:13px">${r.status === "planned"
          ? r.class_starts_at ? `Class: ${esc(r.class_title)}, ${whenText(r.class_starts_at)}` : ""
          : `You asked for ${r.times.map(whenText).join(", or ")}`}</p>
        ${r.reply ? `<p style="margin-top:4px;font-size:13px">Teacher's reply: ${esc(r.reply)}</p>` : ""}
        ${r.status === "open" ? `<button type="button" class="pill pill-ghost" data-cancel="${r.id}" style="margin-top:4px;margin-left:-18px">Cancel request</button>` : ""}
      </div>`).join("") : `<p class="muted" style="font-size:14px">No lesson requests yet.</p>`;
    if (html !== drawn) { drawn = html; listEl.innerHTML = html; }
  }
  listEl.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-cancel]");
    if (!b || !confirm("Cancel this request?")) return;
    b.disabled = true;
    const { error } = await supabase.from("lesson_requests").delete().eq("id", b.dataset.cancel);
    if (dbError(error, "cancelling the request")) { b.disabled = false; return; }
    load();
  });

  return {
    load,
    ask(subject, tutorId) {
      f.subject.value = subject; fillSubject();
      if (tutorId) f.tutor.value = tutorId;
      form.scrollIntoView({ block: "center" });
      f.lesson.focus({ preventScroll: true });
    },
  };
}
