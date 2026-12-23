// Fills a student's free hours with things to study. Pure functions: no page, no database.

export const pad = (n) => String(n).padStart(2, "0");
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };
export const weekday = (s) => parseDay(s).getDay() || 7;              // 1 = Monday … 7 = Sunday
export const monday = (s) => addDays(s, 1 - weekday(s));
export const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
export const toTime = (n) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;

/** Days until the next revision, by how confident the student feels (1 to 5). */
export const NEXT_IN = [0, 1, 3, 7, 14, 30];

const PLAN_SUBJECT = { physics: "physics", chemistry: "chemistry", pure: "maths", applied: "maths" };
const BREAK = 10, SHORTEST = 30;

export const isFinished = (p) => !!(p?.theory && p.questions && p.revised > 0);
export const isWeak = (p, a) => (p?.confidence ?? 9) <= 2 || (a?.answered >= 4 && a.correct / a.answered < 0.5);

/** What to study in each subject, most urgent first: due for revision, then weak, then new in syllabus order. */
export function studyQueues({ units, subtopics, progress, accuracy, subjects, today, weekEnd }) {
  const queues = Object.fromEntries(subjects.map((s) => [s, []]));
  const fresh = { physics: [], chemistry: [], pure: [], applied: [] };
  const due = [], weak = [];
  for (const u of units) {
    const key = PLAN_SUBJECT[u.subject];
    if (!queues[key]) continue;
    for (const s of subtopics.filter((x) => x.unit_id === u.id)) {
      const p = progress.get(s.id), a = accuracy.get(s.id), item = { subtopic: s, subject: u.subject, key, from: today };
      if (p?.next_date && p.next_date <= weekEnd) due.push({ ...item, kind: "revise", from: p.next_date > today ? p.next_date : today, rank: p.confidence ?? 3 });
      else if (isWeak(p, a) && !p?.next_date) weak.push({ ...item, kind: "revise" });
      else if (!p?.theory || !p?.questions) fresh[u.subject].push({ ...item, kind: "learn" });
    }
  }
  due.sort((x, y) => x.rank - y.rank || x.from.localeCompare(y.from));
  for (const i of [...due, ...weak]) queues[i.key].push(i);
  for (const s of ["physics", "chemistry"]) queues[s]?.push(...fresh[s]);
  if (queues.maths) for (let i = 0; i < Math.max(fresh.pure.length, fresh.applied.length); i++)   // pure and applied in turn
    for (const s of ["pure", "applied"]) if (fresh[s][i]) queues.maths.push(fresh[s][i]);
  return queues;
}

/** Free time on each day, without what is already planned. Returns [{day, start, end}]. */
export function freeTime({ weekStart, freeHours, busy, today, nowMin }) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const day = addDays(weekStart, i);
    if (day < today) continue;
    let spans = (freeHours[i + 1] ?? []).map(([a, b]) => [toMin(a), toMin(b)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    // Two times that overlap are one time.
    spans = spans.reduce((all, s) => { const last = all.at(-1); if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else all.push([...s]); return all; }, []);
    if (day === today) spans = spans.map(([a, b]) => [Math.max(a, Math.ceil(nowMin / 5) * 5), b]);
    for (const s of busy.filter((x) => x.day === day)) {
      const a = s.start_min, b = a + s.minutes;
      spans = spans.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, a - BREAK], [b + BREAK, y]]));
    }
    out.push(...spans.filter(([a, b]) => b - a >= SHORTEST).map(([start, end]) => ({ day, start, end })));
  }
  return out;
}

/**
 * Makes the sessions of one week.
 * papers: [{subject, title, minutes}] to choose one from; todos and videos: the unfinished ones.
 */
export function makeWeek({ free, queues, minutes, papers = [], todos = [], videos = [] }) {
  const slots = free.map((f) => ({ ...f })), out = [];
  const put = (slot, len, item) => {
    out.push({ day: slot.day, start_min: slot.start, minutes: len, ref_id: null, subtopic_id: null, ...item });
    slot.start += len + BREAK;
  };

  // One past paper, where a whole paper fits. A weekend is best.
  const total = free.reduce((n, f) => n + f.end - f.start, 0);
  for (const p of papers) {
    if (total < p.minutes * 2) continue;                     // it would take most of the week
    const fits = slots.filter((s) => s.end - s.start >= p.minutes);
    if (!fits.length) continue;
    put(fits.find((s) => weekday(s.day) >= 6) ?? fits.at(-1), p.minutes, { kind: "paper", title: p.title, subject: p.subject });
    break;
  }

  // To-dos before the day they are due, half an hour each.
  for (const t of [...todos].sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9")).slice(0, 4)) {
    const open = slots.filter((s) => s.end - s.start >= SHORTEST);
    const slot = open.find((s) => !t.due || s.day <= t.due) ?? open[0];
    if (slot) put(slot, SHORTEST, { kind: "todo", title: t.title, subject: t.subject, ref_id: t.id });
  }

  const count = Object.fromEntries(Object.keys(queues).map((k) => [k, out.filter((s) => PLAN_SUBJECT[s.subject] === k && s.kind === "paper").length]));
  const left = Object.fromEntries(Object.entries(queues).map(([k, v]) => [k, [...v]]));
  const series = videos.map((v) => ({ ...v, next: v.watched + 1 }));
  let last = null, n = 0;
  slots.sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
  for (const slot of slots) {
    while (slot.end - slot.start >= SHORTEST) {
      const room = slot.end - slot.start;
      const video = ++n % 4 === 0 && series.find((v) => v.next <= v.total && v.minutes <= room);
      if (video) {
        put(slot, video.minutes, { kind: "video", title: `${video.title}, video ${video.next}`, subject: video.subject, ref_id: video.id });
        video.next++; series.push(series.splice(series.indexOf(video), 1)[0]);
        continue;
      }
      // The subject with the least so far this week, and a different one from the last session if possible.
      const order = Object.keys(left).sort((a, b) => count[a] - count[b] || (a === last) - (b === last));
      let item = null;
      for (const k of order) {
        const i = left[k].findIndex((x) => x.from <= slot.day);
        if (i >= 0) { [item] = left[k].splice(i, 1); break; }
      }
      if (!item) break;
      put(slot, Math.min(minutes, room), { kind: item.kind, title: item.subtopic.name_en, subject: item.subject, subtopic_id: item.subtopic.id });
      count[item.key]++; last = item.key;
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.start_min - b.start_min);
}
