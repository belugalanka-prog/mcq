// Reads a PDF in the browser, draws its pages and cuts pictures out of them. The PDF itself is never uploaded.
import { textRuns, readInk, readGreen } from "./pdf-questions.js?v=3";

const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/";
const SCALE = 2.4; // pixels per point: an A4 page becomes about 1430 pixels wide

let lib = null;
async function pdfjs() {
  lib ??= import(`${PDFJS}build/pdf.min.mjs`).then((m) => { m.GlobalWorkerOptions.workerSrc = `${PDFJS}build/pdf.worker.min.mjs`; return m; });
  try { return await lib; } catch (e) { lib = null; throw e; }
}

export async function openPdf(file) {
  const { getDocument } = await pdfjs();
  return getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: `${PDFJS}cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}standard_fonts/` }).promise;
}

/** Scanned pages can be saved at any size. Very big or small ones are measured as if they were A4. */
const unit = (page) => { const w = page.getViewport({ scale: 1 }).width; return w > 900 || w < 400 ? 595 / w : 1; };

/** Text only, which is quick: [{ width, height, runs }] */
export async function readText(pdf) {
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i), view = page.getViewport({ scale: unit(page) });
    pages.push({ width: view.width, height: view.height, runs: textRuns((await page.getTextContent()).items, view) });
  }
  return pages;
}

/** Draws one page onto page.canvas and finds its ink. For a marking, also the green answer marks (page.ends). */
export async function drawPage(pdf, pages, index, marking = false) {
  const p = pages[index];
  if (p.canvas) return p;
  const page = await pdf.getPage(index + 1), scale = marking ? 2 : SCALE, view = page.getViewport({ scale: scale * unit(page) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(view.width); canvas.height = Math.floor(view.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  // "print" keeps drawing when the tab is in the background.
  await page.render({ canvasContext: ctx, viewport: view, intent: "print" }).promise;
  page.cleanup();
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  p.ink = readInk(image, scale); p.scale = scale;
  if (marking) p.ends = readGreen(image, scale);
  p.canvas = canvas;
  return p;
}

/** One picture from one or more boxes, without the blank space around them. */
export function cutPicture(pages, boxes) {
  const pad = 7, parts = boxes.map((b) => {
    const bands = pages[b.page].ink.bands(b.x0, b.x1, b.y0, b.y1);
    return bands.length ? { ...b, y0: Math.max(b.y0, bands[0][0] - 1), y1: Math.min(b.y1, bands.at(-1)[1] + 1) } : b;
  });
  const SCALE = pages[boxes[0].page].scale, width = Math.max(...parts.map((b) => b.x1 - b.x0)), height = parts.reduce((h, b) => h + b.y1 - b.y0 + pad, pad);
  const out = document.createElement("canvas");
  out.width = Math.round(width * SCALE); out.height = Math.round(height * SCALE);
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, out.width, out.height);
  let y = pad;
  for (const b of parts) {
    const h = b.y1 - b.y0;
    ctx.drawImage(pages[b.page].canvas, b.x0 * SCALE, b.y0 * SCALE, (b.x1 - b.x0) * SCALE, h * SCALE, 0, y * SCALE, (b.x1 - b.x0) * SCALE, h * SCALE);
    y += h + pad;
  }
  return out;
}

export const toFile = (canvas, name) => new Promise((resolve, reject) =>
  canvas.toBlob((b) => (b ? resolve(new File([b], name, { type: "image/png" })) : reject(new Error("Could not make the picture"))), "image/png"));
