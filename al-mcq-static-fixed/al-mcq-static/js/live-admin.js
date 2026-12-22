// Shared by the three live class admin pages: Timetable, Requests and Tutors.
import { supabase } from "./supabase.js";
import { dbError } from "./db.js";

/** Draws the tabs into #tabs, with how many requests are waiting. */
export async function mountLiveTabs() {
  const path = location.pathname.split("/").pop();
  const { count, error } = await supabase.from("lesson_requests").select("id", { count: "exact", head: true }).eq("status", "open");
  dbError(error, "counting lesson requests", { silent: true });
  document.getElementById("tabs").innerHTML = [["live.html", "Timetable"], ["live-requests.html", `Requests${count ? ` (${count})` : ""}`], ["live-tutors.html", "Tutors"]]
    .map(([href, label]) => `<a href="${href}" class="pill ${href === path ? "pill-brand" : "pill-ghost"}"${href === path ? ' aria-current="page"' : ""}>${label}</a>`).join("");
}

export async function fetchTutors() {
  const { data, error } = await supabase.from("tutors").select("*").order("name");
  dbError(error, "loading tutors");
  return data ?? [];
}
