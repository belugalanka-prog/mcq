// Live classes: shared by live.html, the dashboard banner and pages/admin/live.html.
import { supabase } from "./supabase.js";

// A class with no video yet waits this long for the teacher, then counts as over.
const WAIT_FOR_TEACHER = 3 * 60 * 60;

let offset = 0; // difference between this device's clock and the database's
export const now = () => Date.now() + offset;

/** The student timetable. Also corrects this device's clock. Returns { classes, error }. */
export async function fetchClasses() {
  const before = Date.now();
  const { data, error } = await supabase.rpc("get_live_classes");
  if (error) return { classes: null, error };
  offset = data.now_ms - (before + Date.now()) / 2;
  return { classes: data.classes, error: null };
}

/**
 * Where a class is right now. Everyone works this out from the same start
 * time, so all students are at the same place and the breaks need no button.
 * name: soon | waiting | play | break | ended
 *
 * pace is for a class with allow_speed on: the student was at `pos` seconds of the
 * video at time `at`, and has played it at `rate` since then.
 */
export function phase(c, at = now(), pace = null) {
  if (c.ended_at) return { name: "ended" };
  const elapsed = (at - Date.parse(c.starts_at)) / 1000;
  if (elapsed < 0) return { name: "soon", left: -elapsed };
  if (!(c.has_video ?? c.video_id)) return { name: elapsed < WAIT_FOR_TEACHER ? "waiting" : "ended" };
  const breaks = c.break_times ?? [], breakLength = c.break_length_seconds;
  const from = (c.allow_speed && pace) || { pos: 0, at: Date.parse(c.starts_at), rate: 1 };
  let pos = from.pos + (at - from.at) / 1000 * from.rate;
  for (const [i, breakAt] of breaks.entries()) {
    if (from.pos >= breakAt || pos < breakAt) continue;
    const sinceBreak = (pos - breakAt) / from.rate;
    if (sinceBreak < breakLength) return { name: "break", left: breakLength - sinceBreak, number: i + 1 };
    pos = breakAt + (sinceBreak - breakLength) * from.rate;
  }
  if (pos >= c.duration_seconds) return { name: "ended" };
  const ahead = breaks.filter((b) => b > pos);
  return { name: "play", pos, rate: from.rate, nextBreak: ahead[0], breaksLeft: ahead.length };
}

// The speed this student picked, remembered on this device so a reload keeps their place.
let pace = null;
try { pace = JSON.parse(localStorage.getItem("live_pace")); } catch {}
const paceOf = (c) => (pace?.id === c.id && pace.starts_at === c.starts_at ? pace : null);
export function setSpeed(c, rate) {
  const p = myPhase(c);
  if (p.name !== "play") return;
  pace = { id: c.id, starts_at: c.starts_at, pos: p.pos, at: now(), rate };
  try { localStorage.setItem("live_pace", JSON.stringify(pace)); } catch {}
}

/** Where this student is in a class, which can differ from the class if they picked a speed. */
export const myPhase = (c) => phase(c, now(), paceOf(c));
export const isOn = (c) => ["waiting", "play", "break"].includes(myPhase(c).name);
export const endsAt = (c) => Date.parse(c.starts_at) + (c.duration_seconds + c.break_length_seconds * (c.break_times?.length ?? 0)) * 1000;

export const timeText = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true });
export function dayText(ms) {
  const day = new Date(ms).toDateString();
  if (day === new Date(now()).toDateString()) return "Today";
  if (day === new Date(now() + 86400000).toDateString()) return "Tomorrow";
  return new Date(ms).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}
export function countdown(seconds) {
  const s = Math.max(0, Math.ceil(seconds)), h = Math.floor(s / 3600);
  const m = String(Math.floor(s / 60) % 60).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${m}:${String(s % 60).padStart(2, "0")}`;
}

export function videoId(link) {
  return String(link).match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|shorts\/|embed\/))([\w-]{11})/
  )?.[1] ?? null;
}

let youtube;
export function loadYouTube() {
  youtube ||= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { youtube = null; reject(new Error("YouTube did not load")); };
    document.head.appendChild(s);
  });
  return youtube;
}

// A nudge that says "the timetable changed". It carries no data, so a fake one can
// do nothing except make a page check again. Pages also check on their own timer.
const channel = supabase.channel("live-classes");
let connected = false;
export function listen(onChange = () => {}) {
  channel.on("broadcast", { event: "changed" }, onChange)
    .subscribe((status) => { connected = status === "SUBSCRIBED"; });
}
export function announce() {
  if (connected) channel.send({ type: "broadcast", event: "changed", payload: {} });
}
