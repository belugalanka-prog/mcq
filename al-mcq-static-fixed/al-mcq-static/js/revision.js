// Shared by revision.html (the plan) and subtopic.html (one subtopic).
import { supabase } from "./supabase.js";
import { dbError, toast } from "./db.js";
import { CHOICES, esc } from "./format.js";
import { iso, addDays, NEXT_IN } from "./revision-plan.js?v=1";

export const SUBJECTS = { physics: "Physics", chemistry: "Chemistry", pure: "Pure Maths", applied: "Applied Maths" };
export const PLAN_SUBJECTS = { physics: "Physics", chemistry: "Chemistry", maths: "Combined Maths" };
export const subjectName = (s) => SUBJECTS[s] ?? PLAN_SUBJECTS[s] ?? "";
export const CONFIDENCE = ["", "Not at all", "A little", "Fairly well", "Well", "Very well"];
export const today = () => iso(new Date());
export const niceDay = (s, opts = { weekday: "short", day: "numeric", month: "short" }) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", opts);
};
export const when = (s) => (s < today() ? "late" : s === today() ? "today" : s === addDays(today(), 1) ? "tomorrow" : niceDay(s));

/** False while staff are still checking the subtopics. Staff can always look. */
export async function isOpenFor(session) {
  if (["admin", "teacher"].includes(session.profile?.role)) return true;
  const { data, error } = await supabase.from("app_settings").select("value").eq("key", "revision_open").maybeSingle();
  dbError(error, "opening My revision", { silent: true });
  return data?.value === true;
}

/** Saves one change to a subtopic's progress and returns the new row, or null when it failed. */
export async function saveProgress(userId, old, subtopicId, changes) {
  const row = { user_id: userId, subtopic_id: subtopicId, theory: false, questions: false, revised: 0, confidence: null, last_revised: null, next_date: null, ...old, ...changes, updated_at: new Date().toISOString() };
  const { error } = await supabase.from("rev_progress").upsert(row, { onConflict: "user_id,subtopic_id" });
  return dbError(error, "saving your progress") ? null : row;
}
/** The changes for "I revised this": the less confident, the sooner it comes back. */
export const revisedNow = (old, confidence) => ({ revised: (old?.revised ?? 0) + 1, confidence, last_revised: today(), next_date: addDays(today(), NEXT_IN[confidence]) });

/** The 1 to 5 buttons. */
export const confidenceButtons = (value = null) => `<div class="rv-conf" role="group" aria-label="How well do you know it?">${[1, 2, 3, 4, 5].map((n) =>
  `<button type="button" data-conf="${n}" aria-pressed="${n === value}"><b class="num">${n}</b><span>${CONFIDENCE[n]}</span></button>`).join("")}</div>`;

/** Shows one question in `el`, checks the answer, then shows the worked answer. onDone(isCorrect) runs once. */
export function askQuestion(el, q, { onDone, next } = {}) {
  let choice = null;
  el.innerHTML = `
    ${q.instruction_image_url ? `<img class="qimg" src="${esc(q.instruction_image_url)}" alt="Instructions for this question" style="margin-bottom:10px">` : ""}
    <img class="qimg" src="${esc(q.question_image_url)}" alt="Question ${q.question_number ?? ""}${q.paper_title ? ` from ${esc(q.paper_title)}` : ""}">
    <div class="row rv-choices" role="group" aria-label="Your answer">${CHOICES.map((c, i) => `<button type="button" class="rv-choice num" data-c="${c}" aria-pressed="false">${i + 1}</button>`).join("")}
      <button type="button" class="pill pill-brand" data-check disabled>Check this answer</button></div>
    <div data-out aria-live="polite"></div>`;
  const check = el.querySelector("[data-check]"), out = el.querySelector("[data-out]"), buttons = [...el.querySelectorAll("[data-c]")];
  buttons.forEach((b) => b.addEventListener("click", () => {
    choice = b.dataset.c; check.disabled = false;
    buttons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  }));
  check.addEventListener("click", async () => {
    check.disabled = true;
    const { data, error } = await supabase.rpc("rev_check", { p_question: q.id, p_choice: choice });
    if (error) { toast(error.message || "The answer couldn't be checked. Try again.", "error"); check.disabled = false; return; }
    const r = Array.isArray(data) ? data[0] : data, right = (r.correct ?? []).map((c) => CHOICES.indexOf(c) + 1);
    buttons.forEach((b) => { b.disabled = true; b.classList.toggle("right", r.correct.includes(b.dataset.c)); b.classList.toggle("wrong", b.dataset.c === choice && !r.is_correct); });
    check.classList.add("hidden");
    out.innerHTML = `<p style="font-weight:500;font-size:14px;color:var(${r.is_correct ? "--ok-text" : "--bad-text"})">${r.is_correct ? "Correct" : `Not correct. The answer is ${right.join(" or ")}.`}</p>
      ${r.review_text ? `<p style="margin-top:10px;font-size:14px;line-height:1.6;white-space:pre-wrap">${esc(r.review_text)}</p>` : ""}
      ${r.review_image_url ? `<img class="qimg" style="margin-top:10px" src="${esc(r.review_image_url)}" alt="Worked answer">` : ""}
      ${next ? `<button type="button" class="pill pill-brand" data-next style="margin-top:14px">${next}</button>` : ""}`;
    out.querySelector("[data-next]")?.focus();
    onDone?.(r.is_correct);
  });
  return el;
}
