// Finds the questions in a paper's PDF. No page or network code here, so it can be tested on its own.
// All positions are in PDF points, measured from the top left of the page.
//
// A "box" is one piece of a page: { page, x0, x1, y0, y1, n, kind }
//   kind "question": question n starts here
//   kind "more":     the rest of question n, from the next page or column
//   kind "note":     instructions shown before question n

/** pdf.js text of one page -> joined pieces of text: { s, x, r, y, h } (r: right edge, y: baseline). */
export function textRuns(items, viewport) {
  const parts = items.filter((i) => i.str.trim()).map((i) => {
    const [x, y] = viewport.convertToViewportPoint(i.transform[4], i.transform[5]);
    return { s: i.str, x, r: x + i.width * viewport.scale, y, h: (i.height || 10) * viewport.scale };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const p of parts) {
    const line = lines.at(-1);
    if (line && Math.abs(line[0].y - p.y) < 2) line.push(p); else lines.push([p]);
  }
  return lines.flatMap((line) => {
    const runs = [];
    for (const p of line.sort((a, b) => a.x - b.x)) {
      const last = runs.at(-1);
      if (last && p.x - last.r < p.h * 0.15) { last.s += p.s; last.r = Math.max(last.r, p.r); last.h = Math.max(last.h, p.h); }
      else runs.push({ ...p });
    }
    return runs;
  });
}

/** Question numbers, as the longest run of 1, 2, 3… that lines up down the pages. pages: [{ width, height, runs }] */
export function findNumbers(pages, max = 60) {
  const all = [];
  pages.forEach((p, page) => p.runs.forEach((r) => {
    const m = r.s.match(/^\s*0?([1-9]\d?)\s*[.)](?!\d)/);
    if (!m || Number(m[1]) > max) return;
    const col = r.x > p.width * 0.47 ? 1 : 0;
    // Where the number's dot ends: numbers can line up on the left or on the right.
    const dot = r.x + Math.min(r.r - r.x, m[0].trim().length * r.h * 0.45);
    all.push({ n: Number(m[1]), page, col, x: r.x, dot, y: r.y, h: r.h });
  }));
  all.sort((a, b) => a.page - b.page || a.col - b.col || a.y - b.y);
  let best = null;
  all.forEach((c, i) => {
    c.score = c.n === 1 ? 1 : 0.2; c.prev = null;
    for (let j = Math.max(0, i - 400); j < i; j++) {
      const b = all[j], skipped = c.n - b.n - 1;
      if (skipped < 0 || skipped > 2 || c.page - b.page > 2) continue;
      if (c.page === b.page && c.col === b.col && c.y - b.y < 8) continue;
      const lined = c.col !== b.col || Math.min(Math.abs(c.x - b.x), Math.abs(c.dot - b.dot)) < 7;
      const score = b.score + (lined ? 1 : 0.25) - skipped * 0.8;
      if (score > c.score) { c.score = score; c.prev = b; }
    }
    if (!best || c.score > best.score) best = c;
  });
  const chain = [];
  for (let c = best; c; c = c.prev) chain.unshift(c);
  return chain.length >= 3 ? chain : [];
}

/** Answers from a key such as "1. 4   2. (5)   33. 5 (b)" or "1 - C". Map of number -> letter A to E. */
export function findAnswers(pages, max = 60) {
  let best = new Map();
  for (const { runs } of pages) {
    const dotted = new Map(), bare = new Map(), clash = new Set();
    runs.forEach((r) => {
      const joined = r.s.match(/^\s*0?([1-9]\d?)\s*[.)\-–:]+\s*\(?([1-5A-Ea-e])\)?\s*(\([a-e]\))?\s*$/);
      const alone = r.s.match(/^\s*0?([1-9]\d?)\s*([.)\-–:]*)\s*$/);
      let n, a, sign = true;
      if (joined) [, n, a] = joined;
      else if (alone) {
        const next = runs.filter((o) => Math.abs(o.y - r.y) < 3 && o.x >= r.r - 1 && o.x - r.r < 45).sort((p, q) => p.x - q.x);
        const dash = /^\s*[-–:]\s*$/.test(next[0]?.s ?? "");
        const m = next[dash ? 1 : 0]?.s.match(/^\s*[-–:]?\s*\(?([1-5A-Ea-e])\)?(\s*\([a-e]\))?\s*$/);
        if (m) { n = alone[1]; a = m[1]; sign = dash || alone[2] !== ""; }
      }
      n = Number(n);
      if (!n || n > max) return;
      const letter = /\d/.test(a) ? "ABCDE"[a - 1] : a.toUpperCase(), found = sign ? dotted : bare;
      if (sign && found.has(n) && found.get(n) !== letter) clash.add(n);
      found.set(n, letter);
    });
    clash.forEach((n) => dotted.delete(n));
    // "5 (d)" can also be an answer with a remark, so a number with a dot or dash after it is trusted first.
    const found = dotted.size >= 8 ? dotted : new Map([...bare, ...dotted]);
    if (found.size > best.size) best = found;
  }
  return best.size >= 8 ? best : new Map();
}

/** Green highlighter on the right side: many teachers mark the answer with it, where a worked answer ends. */
export function readGreen({ data, width: w, height: h }, scale) {
  const out = []; let from = -1, x0 = w, x1 = 0, miss = 0;
  for (let y = 0; y <= h; y++) {
    let c = 0, a = w, b = 0;
    if (y < h) for (let x = Math.round(w * 0.45); x < w; x += 2) {
      const i = (y * w + x) * 4, r = data[i], g = data[i + 1], bl = data[i + 2];
      if (g > 150 && g - r > 40 && g - bl > 60) { c += 2; if (x < a) a = x; if (x > b) b = x; }
    }
    if (c > 14 * scale) { if (from < 0) { from = y; x0 = w; x1 = 0; } x0 = Math.min(x0, a); x1 = Math.max(x1, b); miss = 0; }
    else if (from >= 0 && ++miss > 3 * scale) { const y1 = y - miss; if (y1 - from > 3 * scale) out.push({ y0: from / scale, y1: y1 / scale, x0: x0 / scale, x1: x1 / scale }); from = -1; miss = 0; }
  }
  return out;
}

/** Where the ink is on a drawn page. image: { data, width, height } (RGBA), scale: pixels per point. */
export function readInk({ data, width: w, height: h }, scale) {
  const dark = (x, y) => { const i = (y * w + x) * 4; return data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11 < 165; };
  // A frame around the page is not part of any question: find its lines and stay inside them.
  let left = 0, right = w, top = 0, bottom = h;
  const edge = Math.round(w * 0.12), step = 2;
  const upright = (x) => { let c = 0; for (let y = 0; y < h; y += step) if (dark(x, y)) c++; return c * step > h * 0.45; };
  // Only the outermost line each side: the next one in can belong to a table of questions.
  for (let x = 0; x < edge && !left; x++) if (upright(x)) { while (upright(x)) x++; left = x + 2; }
  for (let x = w - 1; x > w - edge && right === w; x--) if (upright(x)) { while (upright(x)) x--; right = x - 1; }
  const across = (y) => { let c = 0; for (let x = left; x < right; x += step) if (dark(x, y)) c++; return c * step > (right - left) * 0.7; };
  for (let y = 0; y < h * 0.13 && !top; y++) if (across(y)) { while (across(y)) y++; top = y + 2; }
  for (let y = h - 1; y > h * 0.87 && bottom === h; y--) if (across(y)) { while (across(y)) y--; bottom = y - 1; }
  /** Rows with ink between two x positions, as [start, end] bands in points. */
  const bands = (x0 = 0, x1 = 1e9, y0 = 0, y1 = 1e9) => {
    const a = Math.max(left, Math.round(x0 * scale)), b = Math.min(right, Math.round(x1 * scale)), out = [];
    let from = -1;
    const end = Math.min(bottom, Math.round(y1 * scale));
    for (let y = Math.max(top, Math.round(y0 * scale)); y <= end; y++) {
      let ink = false;
      if (y < end) for (let x = a; x < b; x++) if (dark(x, y)) { ink = true; break; }
      if (ink && from < 0) from = y;
      if (!ink && from >= 0) { out.push([from / scale, y / scale]); from = -1; }
    }
    return out;
  };
  /** Lines drawn right across, such as between the rows of a table. */
  const rules = (x0, x1, y0, y1) => {
    const a = Math.max(left, Math.round(x0 * scale)), b = Math.min(right, Math.round(x1 * scale)), out = [];
    for (let y = Math.max(top, Math.round(y0 * scale)); y < Math.min(bottom, y1 * scale); y++) {
      let c = 0; for (let x = a; x < b; x += step) if (dark(x, y)) c++;
      if (c * step > (b - a) * 0.72 && !(out.length && y / scale - out.at(-1) < 3)) out.push(y / scale);
    }
    return out;
  };
  /** The first ink from the left in a band, and where the first gap after it starts and ends. */
  const firstMark = (y0, y1, x0 = 0, x1 = 1e9) => {
    const a = Math.max(left, Math.round(x0 * scale)), b = Math.min(right, Math.round(x1 * scale)), need = Math.round(2.6 * scale);
    let start = -1, last = -1;
    for (let x = a; x < b; x++) {
      let ink = false; for (let y = Math.round(y0 * scale); y < y1 * scale; y++) if (dark(x, y)) { ink = true; break; }
      if (ink) { if (start < 0) start = x; else if (x - last > need) return { x: start / scale, end: last / scale, next: x / scale }; last = x; }
    }
    return start < 0 ? null : { x: start / scale, end: last / scale, next: Infinity };
  };
  return { left: left / scale, right: right / scale, top: top / scale, bottom: bottom / scale, bands, rules, firstMark };
}

/** The same words at the same height on many pages are a header or footer. Returns [top, bottom] of the real content. */
export function contentRange(pages) {
  const seen = new Map();
  pages.forEach((p, i) => p.runs.forEach((r) => {
    if (r.y > p.height * 0.12 && r.y < p.height * 0.88) return;
    if (/^\s*(\(?\s*[a-e\d]{1,2}\s*[.)]|\d+$)/.test(r.s) && r.s.trim().length < 6) return; // a question or choice number, not a heading
    const key = `${r.s.replace(/\d+/g, "#").trim()}|${Math.round(r.y / 4)}`;
    if (!seen.has(key)) seen.set(key, { pages: new Set(), y: r.y, h: r.h, height: p.height });
    seen.get(key).pages.add(i);
  }));
  let top = 0, bottom = Infinity;
  for (const s of seen.values()) if (s.pages.size >= Math.max(3, pages.length * 0.3)) {
    if (s.y < s.height * 0.12) top = Math.max(top, s.y + s.h * 0.35); else bottom = Math.min(bottom, s.y - s.h);
  }
  return [top, bottom];
}

/** Question numbers in a scanned paper: small marks that hang on the left margin, with the text set further in. */
export function guessNumbers(pages) {
  const found = [];
  pages.forEach((p, page) => {
    const xs = p.ink.bands().filter(([a, b]) => b - a > 4).map(([a, b]) => p.ink.firstMark(a, b)).filter((m) => m && m.end - m.x > 2.5).map((m) => m.x).sort((a, b) => a - b);
    // The margin is the furthest left that several lines start at. One stray mark does not count.
    const margin = xs.find((x) => xs.filter((o) => o >= x && o < x + 7).length >= 2);
    if (margin === undefined) return;
    for (const [a, b] of p.ink.bands(margin - 3, margin + 13)) {
      if (b - a < 4.5 || b - a > 17) continue;
      const m = p.ink.firstMark(a, b, margin - 3, margin + 60);
      if (m && m.x < margin + 7 && m.end - m.x > 2.5 && m.end - m.x < 24 && m.next < Infinity) found.push({ page, col: 0, x: m.x, y: b, h: b - a });
    }
  });
  return found.length < 3 ? [] : found.map((m, i) => ({ ...m, n: i + 1 }));
}

const GAP = 7; // points of blank paper that separate two blocks

/** Cuts the pages into boxes. pages: [{ width, height, runs, ink }], numbers: from findNumbers, notes: questions that have instructions before them. */
export function makeBoxes(pages, numbers, notes = []) {
  if (!numbers.length) return [];
  const [headEnd, footStart] = contentRange(pages), boxes = [];
  const first = numbers[0], last = numbers.at(-1), two = numbers.some((c) => c.col === 1);
  let prev = null;
  for (let page = first.page; page <= last.page; page++) for (let col = 0; col < (two ? 2 : 1); col++) {
    const p = pages[page], ink = p.ink, mid = p.width / 2;
    const x0 = Math.max(ink.left, col ? mid : 0), x1 = Math.min(ink.right, two && !col ? mid : p.width);
    const top = Math.max(ink.top, headEnd), bottom = Math.min(ink.bottom, footStart);
    const starts = numbers.filter((c) => c.page === page && c.col === col);
    if (page === first.page && col < first.col) continue;
    if (page === last.page && col > last.col) continue;
    const bands = ink.bands(x0, x1, top, bottom);
    const box = (n, kind, y0, y1) => { if (bands.some(([a, b]) => b > y0 && a < y1 && Math.min(b, y1) - Math.max(a, y0) > 2)) boxes.push({ page, x0, x1, y0, y1, n, kind }); };
    /** Blank gaps between two heights: [end of ink above, start of ink below]. */
    const gaps = (from, to) => {
      const inside = bands.filter(([a, b]) => b > from && a < to), out = [];
      let at = from;
      for (const [a, b] of inside) { if (a - at > 1) out.push([at, a]); at = Math.max(at, b); }
      return out;
    };
    /** The height just under the last answer choice of a question. */
    const choicesEnd = (from, to) => p.runs.filter((r) => r.x >= x0 && r.x < x1 && r.y > from && r.y < to && /^\s*(\(\s*[45d]\s*\)|[45]\s*[.)](?!\d))|\(\s*A\/L\s*\d{4}/.test(r.s))
      .reduce((m, r) => Math.max(m, r.y + 2), from);

    /** The same, when instructions follow: those list the choices again, so only the first (5) or (d) counts. */
    const firstEnd = (from, to) => p.runs.filter((r) => r.x >= x0 && r.x < x1 && r.y > from && r.y < to && /^\s*(\(\s*[5d]\s*\)|5\])/.test(r.s))
      .reduce((m, r) => Math.min(m, r.y + 2), Infinity);

    let open = top; // where the piece that belongs to the previous question starts
    starts.forEach((c, i) => {
      const numTop = c.y, wantsNote = notes.includes(c.n);
      if (i === 0) {
        // First number here: what is above it is the end of the last question, unless it touches this one.
        const rule = prev?.inTable && ink.rules(x0, x1, top, numTop).at(-1);
        if (rule) c.inTable = true;
        const from = prev ? top : Math.max(top, numTop - 55), g = gaps(from, numTop).filter(([a, b]) => b - a >= GAP);
        // The last choices of the question before may be up here. Then the widest gap under them is the place.
        const ends = prev && !wantsNote ? choicesEnd(from, numTop) : from;
        const under = ends > from ? gaps(ends, numTop).reduce((m, x) => (!m || x[1] - x[0] >= m[1] - m[0] ? x : m), null) : null;
        const cut = rule || (under ? under[1] : g.length ? g.at(-1)[1] : from);
        // On the first page, the paper's own heading can stand above the second column.
        const above = page === first.page ? Math.max(top, first.y - 20) : top;
        if (prev && cut - above > 4) box(wantsNote ? c.n : prev.n, wantsNote ? "note" : "more", above, cut - 1);
        open = cut - 1;
      } else {
        const after = wantsNote ? firstEnd(starts[i - 1].y + 2, numTop) : Infinity;
        const from = after < Infinity ? after : choicesEnd(starts[i - 1].y + 2, numTop), g = gaps(from, numTop);
        const big = g.filter(([a, b]) => b - a >= GAP), 
          // A scan has no text to show where the choices end, so there the nearest gap is the safer one.
          widest = !p.runs.length && big.length ? big.at(-1) : g.reduce((m, x) => (!m || x[1] - x[0] >= m[1] - m[0] ? x : m), null);
        let end = widest ? widest[0] : numTop, cut = widest ? widest[1] : numTop;
        const rule = ink.rules(x0, x1, from, numTop).at(-1);
        if (rule) { // questions in a table: cut on the line between the rows
          c.inTable = true; end = cut = rule;
          if (wantsNote && big.length) { end = big[0][0]; box(c.n, "note", big[0][1] - 1, rule + 1); }
        } else if (wantsNote && big.length > 1 && big.at(-1)[0] - big[0][1] > 20) {
          [end, cut] = [big[0][0], big.at(-1)[1]];
          box(c.n, "note", big[0][1] - 1, big.at(-1)[0] + 1);
        }
        box(prev.n, "question", open, end + 1);
        open = cut - 1;
      }
      prev = c;
    });
    if (!starts.length) { if (prev) box(prev.n, "more", top, bottom); continue; }
    // The last question here. Instructions for the next one can start at the bottom of the page.
    let end = bottom;
    const lastRule = prev.inTable && ink.rules(x0, x1, prev.y, bottom)[0];
    if (lastRule) end = lastRule + 1;
    else if (notes.includes(prev.n + 1)) {
      const from = firstEnd(prev.y + 2, bottom);
      const g = from < Infinity ? gaps(from, bottom).filter(([a, b]) => b - a >= GAP + 3) : [];
      if (g.length) {
        const tail = bands.filter(([a]) => a >= g[0][1] - 0.5);
        if (tail.length && tail.at(-1)[1] - tail[0][0] > 20) { end = g[0][0] + 1; box(prev.n + 1, "note", g[0][1] - 1, bottom); }
      }
    }
    box(prev.n, "question", open, end);
  }
  // Notes were found before the page was finished, so put everything back in reading order.
  return sortBoxes(boxes);
}

/** Handwriting between two heights, as [top, bottom], or null. Ruled lines are too thin to count. */
function writing(p, y0, y1) {
  let top = Infinity, bottom = 0, places = 0;
  for (let x = p.width * 0.05; x < p.width * 0.82; x += 10) {
    if (x > p.width * 0.11 && x < p.width * 0.15) continue; // the notebook's own margin line
    const marks = p.ink.bands(x, x + 10, y0, y1).filter(([a, b]) => b - a >= 4.5);
    if (!marks.length) continue;
    places++; top = Math.min(top, marks[0][0]); bottom = Math.max(bottom, marks.at(-1)[1]);
  }
  return places >= 3 ? [top, bottom] : null;
}

/** Worked answers in a marking: each one ends at a green answer mark (page.ends). Up to `total` of them. */
export function makeAnswerBoxes(pages, total) {
  const used = pages.map((p, i) => i).filter((i) => pages[i].ink);
  if (!used.some((i) => pages[i].ends.length)) return [];
  // The notebook prints the same thing at the top and bottom of every page. Leave that out.
  const inked = (y0, y1) => used.filter((i) => pages[i].ink.bands(0, 1e9, y0 * pages[i].height, y1 * pages[i].height).length).length >= used.length * 0.7;
  let head = 0, foot = 1;
  for (let y = 0; y < 0.105; y += 0.004) if (inked(y, y + 0.004)) head = y + 0.006;
  for (let y = 0.996; y > 0.93; y -= 0.004) if (inked(y, y + 0.004)) foot = y - 0.002;
  const boxes = [];
  let n = 1, open = false, begun = false; // open: question n has started on an earlier page
  for (const page of used) {
    const p = pages[page], x0 = p.width * 0.03, x1 = p.width * 0.97;
    const add = (y0, y1) => { boxes.push({ page, x0, x1, y0: Math.max(0, y0), y1: Math.min(p.height, y1), n, kind: open ? "more" : "question" }); };
    let from = head * p.height;
    if (!begun) { // the title above the first number is not part of question 1
      const number = p.ink.bands(p.width * 0.06, p.width * 0.108, from).find(([a, b]) => b - a > 5 && b - a < 40);
      if (number) from = Math.max(from, number[0] - 5);
      if (!p.ends.length && !number) continue;
      begun = true;
    }
    for (const end of p.ends) {
      if (n > total) break;
      const w = writing(p, from, end.y1);
      add(Math.max(from, (w ? w[0] : end.y0) - 3), end.y1 + 4);
      n++; open = false; from = end.y1 + 7; // clear of the brackets around the mark
    }
    if (n > total) break;
    const rest = writing(p, from, Math.max(foot * p.height, from));
    if (rest) { add(Math.max(from, rest[0] - 3), rest[1] + 3); open = true; }
  }
  // What comes after the last mark was never finished, so it is not a worked answer.
  return boxes.filter((b) => b.n < n);
}

export const sortBoxes = (boxes) => boxes.sort((a, b) => a.page - b.page || (a.x0 - b.x0 > 40 ? 1 : b.x0 - a.x0 > 40 ? -1 : a.y0 - b.y0));
