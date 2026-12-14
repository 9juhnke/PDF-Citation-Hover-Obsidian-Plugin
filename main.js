/* PDF Citation Hover
   Hover a citation link (e.g. [53]) in Obsidian's PDF viewer to see the referenced
   bibliography entry as a small, selectable text popover. Cmd/Ctrl+hover over other
   internal links (sections, figures, tables) shows a rendered snippet of the target.
   Works in the PDF view and in embedded PDFs. */
"use strict";

const obsidian = require("obsidian");

const SHOW_DELAY = 250;
const HIDE_DELAY = 300;
const MAX_LINES = 8;
const MAX_SNIPPET_W = 720; // px: max width of the Cmd+hover snippet
const COLUMN_GAP = 12; // pt: a larger gap within a line = column change

/* ---------- Resolve link destination ---------- */

function parseHref(href) {
  if (!href) return null;
  if (/^(https?|mailto|ftp):/i.test(href)) return null;
  const i = href.indexOf("#");
  if (i < 0) return null;
  let raw = href.slice(i + 1);
  if (!raw) return null;
  try { raw = decodeURIComponent(raw); } catch (e) { try { raw = unescape(raw); } catch (e2) { /* keep raw */ } }
  if (raw.startsWith("[")) {
    try { const arr = JSON.parse(raw); if (Array.isArray(arr)) return arr; } catch (e) { /* not JSON */ }
  }
  if (/^page=/.test(raw)) return null;
  return raw;
}

async function resolveDest(doc, destRaw) {
  let dest = destRaw;
  if (typeof dest === "string") dest = await doc.getDestination(dest);
  if (!Array.isArray(dest) || dest.length < 2) return null;
  const ref = dest[0];
  let pageIndex;
  if (ref && typeof ref === "object") pageIndex = await doc.getPageIndex(ref);
  else if (Number.isInteger(ref)) pageIndex = ref;
  else return null;
  const kind = dest[1] && dest[1].name;
  let x = null, y = null;
  if (kind === "XYZ") { x = dest[2]; y = dest[3]; }
  else if (kind === "FitH" || kind === "FitBH") { y = dest[2]; }
  else if (kind === "FitR") { x = dest[2]; y = dest[5]; }
  else if (kind === "FitV" || kind === "FitBV") { x = dest[2]; }
  return { pageIndex, x: typeof x === "number" ? x : null, y: typeof y === "number" ? y : null };
}

/* ---------- Extract text at the destination ---------- */

function groupLines(items) {
  const lines = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5];
    const h = Math.abs(it.height || it.transform[3] || 8);
    let line = lines.find((l) => Math.abs(l.y - y) < Math.max(2, h * 0.5));
    if (!line) { line = { y, h, items: [] }; lines.push(line); }
    line.items.push({ x, w: it.width || 0, str: it.str });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  lines.sort((a, b) => b.y - a.y); // PDF: y grows upwards
  return lines;
}

// Takes the contiguous run of text in a line, starting at column destX.
function segmentFrom(line, destX, rightBound) {
  const its = line.items.filter((i) => (destX == null || i.x >= destX - 3) && i.x < rightBound);
  if (!its.length) return null;
  const out = [its[0]];
  for (let k = 1; k < its.length; k++) {
    const prev = out[out.length - 1];
    if (its[k].x - (prev.x + prev.w) > COLUMN_GAP) break;
    out.push(its[k]);
  }
  let text = "";
  for (let k = 0; k < out.length; k++) {
    const s = out[k].str;
    if (k > 0) {
      const prev = out[k - 1];
      const gap = out[k].x - (prev.x + prev.w);
      if (gap > 1 && !/\s$/.test(text) && !/^\s/.test(s)) text += " ";
    }
    text += s;
  }
  return { x: out[0].x, text: text.replace(/\s+/g, " ").trim() };
}

// Finds a vertical gap (column gutter) right of destX that no line crosses.
function gutterAfter(lines, destX, pageWidth) {
  const W = Math.ceil(pageWidth) + 1;
  const occ = new Uint16Array(W);
  for (const l of lines) for (const it of l.items) {
    const a = Math.max(0, Math.floor(it.x)), b = Math.min(W - 1, Math.ceil(it.x + it.w));
    for (let k = a; k <= b; k++) occ[k]++;
  }
  const from = Math.max(0, Math.floor((destX == null ? 0 : destX) + 100));
  // Headers/footers (e.g. a centered page number) may cross the gutter.
  const tol = Math.max(1, Math.floor(lines.length * 0.03));
  let run = 0;
  let seenText = false;
  for (let k = from; k < W; k++) {
    if (occ[k] <= tol) { run++; if (run >= 4 && seenText) return k - run + 1; }
    else { run = 0; seenText = true; }
  }
  return Infinity;
}

const LABEL_RE = /^(\[\s*[\w.+-]+\s*\]|\d{1,3}\.\s)/;

// "[207] Sinong Wang …" -> "207", "12. Foo" -> "12"
function labelKey(text) {
  const m = /^\[\s*([\w.+-]+)\s*\]/.exec(text) || /^(\d{1,3})\.\s/.exec(text);
  return m ? m[1] : null;
}

// Visible text of the link "[208]" -> "208"; null for author-year links like "Wang et al."
function keyFromLinkText(text) {
  if (!text) return null;
  const t = text.replace(/^[\s\[(]+|[\s\]),;.:]+$/g, "");
  return /^[\w.+-]{1,12}$/.test(t) ? t : null;
}

// Reads the characters of the text layer that lie inside the link's rectangle.
function linkText(a) {
  const page = a.closest(".page");
  const layer = page && page.querySelector(".textLayer");
  if (!layer) return "";
  const r = a.getBoundingClientRect();
  if (!r.width || !r.height) return "";
  const doc = a.ownerDocument;
  const walker = doc.createTreeWalker(layer, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  let out = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const pr = n.parentElement && n.parentElement.getBoundingClientRect();
    if (!pr || pr.right < r.left || pr.left > r.right || pr.bottom < r.top || pr.top > r.bottom) continue;
    const t = n.nodeValue;
    for (let k = 0; k < t.length; k++) {
      range.setStart(n, k);
      range.setEnd(n, k + 1);
      const cr = range.getBoundingClientRect();
      const cx = (cr.left + cr.right) / 2, cy = (cr.top + cr.bottom) / 2;
      if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) out += t[k];
    }
  }
  return out;
}

async function extractAt(doc, target, expected) {
  const page = await doc.getPage(target.pageIndex + 1);
  const tc = await page.getTextContent();
  const lines = groupLines(tc.items);
  const view = page.view || [0, 0, 612, 792];
  const rightBound = gutterAfter(lines, target.x, view[2]);
  const res = pickLines(lines, target, rightBound, expected);
  const wrong = expected && res.key !== expected;
  if ((res.count < 2 || wrong) && rightBound !== Infinity) {
    // Entry starts at the top of the next column (anchor stayed at the column end)
    let colX = Infinity;
    for (const l of lines) for (const it of l.items) if (it.x >= rightBound && it.x < colX) colX = it.x;
    if (colX !== Infinity) {
      const nextBound = gutterAfter(lines, colX, view[2]);
      const res2 = pickLines(lines, { x: colX, y: null }, nextBound, expected);
      if (wrong ? res2.key === expected : res2.count >= 2) return res2;
    }
  }
  return res;
}

function pickLines(lines, target, rightBound, expected) {
  let startIdx = target.y == null ? 0 : lines.findIndex((l) => l.y <= target.y - 3);
  let label = false;
  if (expected) {
    // We know which label the link shows (e.g. 208): take the line with exactly that
    // label that is nearest to the destination, instead of the first label we meet.
    let ref = target.y == null ? 0 : lines.findIndex((l) => l.y <= target.y + 2);
    if (ref < 0) ref = lines.length;
    let best = -1;
    for (let i = 0; i < lines.length; i++) {
      const seg = segmentFrom(lines[i], target.x, rightBound);
      if (!seg || labelKey(seg.text) !== expected) continue;
      if (best < 0 || Math.abs(i - ref) < Math.abs(best - ref)) best = i;
    }
    if (best >= 0) { startIdx = best; label = true; }
  }
  if (target.y != null && !label) {
    // Destinations often sit one line too high: look for a label like [207] in the first lines.
    const loose = lines.findIndex((l) => l.y <= target.y + 2);
    if (loose >= 0) {
      for (let i = loose, seen = 0; i < lines.length && seen < 3; i++) {
        const seg = segmentFrom(lines[i], target.x, rightBound);
        if (!seg || !seg.text) continue;
        seen++;
        if (LABEL_RE.test(seg.text)) { startIdx = i; label = true; break; }
      }
      if (!label) {
        // No label (author-year): the entry starts at the line after which the hanging indent begins.
        const segs = [];
        for (let i = loose; i < lines.length && segs.length < 4; i++) {
          const seg = segmentFrom(lines[i], target.x, rightBound);
          if (seg && seg.text) segs.push({ i, x: seg.x });
        }
        for (let k = 0; k + 1 < segs.length && k < 3; k++) {
          if (segs[k].x < segs[k + 1].x - 4) { startIdx = segs[k].i; break; }
        }
      }
    }
  }
  if (startIdx < 0) return { count: 0, text: "", label: false, key: null };

  const picked = [];
  let firstX = null, contX = null, firstSpacing = null, lastY = null;
  for (let i = startIdx; i < lines.length && picked.length < MAX_LINES; i++) {
    const seg = segmentFrom(lines[i], target.x, rightBound);
    if (!seg || !seg.text) continue;
    if (picked.length === 0) {
      firstX = seg.x;
    } else {
      const spacing = lastY - lines[i].y;
      if (firstSpacing == null) firstSpacing = spacing;
      else if (spacing > firstSpacing * 1.5 + 0.5) break;          // larger spacing: next entry
      if (picked.length >= 1 && LABEL_RE.test(seg.text)) break;      // new label like [54]
      if (picked.length === 1) contX = seg.x;
      else if (contX != null && contX > firstX + 4 && seg.x < contX - 4) break; // hanging indent ends
    }
    if (picked.length === 1 && firstSpacing != null && firstSpacing > lines[startIdx].h * 3) break;
    picked.push(seg.text);
    lastY = lines[i].y;
  }

  let text = "";
  for (const t of picked) {
    if (!text) text = t;
    else if (/[A-Za-z]-$/.test(text) && /^[a-z]/.test(t)) text = text.slice(0, -1) + t; // hyphenation
    else if (/[–\/]$/.test(text)) text += t;
    else text += " " + t;
  }
  text = text.replace(/\b(https?:)\s+\/\//g, "$1//").trim(); // "https: //arxiv…" -> "https://arxiv…"
  return { count: picked.length, text, label: label || LABEL_RE.test(text), key: labelKey(text) };
}

/* ---------- Find the pdf.js viewer for an element ---------- */

const SKIP_KEYS = new Set(["app", "workspace", "leaf", "parent", "vault", "metadataCache",
  "plugin", "plugins", "owner", "_events", "win", "doc", "scope"]);

function isViewerFor(obj, el) {
  try {
    const d = obj.pdfDocument;
    return d && typeof d.getDestination === "function" && obj.container &&
      obj.container.nodeType === 1 && obj.container.contains(el);
  } catch (e) { return false; }
}

function searchViewer(root, el) {
  const seen = new Set();
  let level = [root];
  for (let depth = 0; depth < 8 && level.length; depth++) {
    const next = [];
    for (const obj of level) {
      if (!obj || typeof obj !== "object" || seen.has(obj)) continue;
      seen.add(obj);
      if (seen.size > 40000) return null;
      if (isViewerFor(obj, el)) return obj;
      let keys;
      try { keys = Object.keys(obj); } catch (e) { continue; }
      for (const k of keys) {
        if (SKIP_KEYS.has(k)) continue;
        let v;
        try { v = obj[k]; } catch (e) { continue; }
        if (!v || typeof v !== "object" || v.nodeType || v === window) continue;
        if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) continue;
        next.push(v);
      }
    }
    level = next;
  }
  return null;
}

/* ---------- Rendered snippet for section/figure links ---------- */

async function renderSnippet(doc, pdfDocument, target, viewerScale) {
  const page = await pdfDocument.getPage(target.pageIndex + 1);
  const [x0, y0, x1, y1] = page.view;
  const tc = await page.getTextContent();
  const lines = groupLines(tc.items);
  const rb = gutterAfter(lines, target.x, x1);
  const left = target.x != null ? Math.max(x0, target.x - 6) : x0 + 30;
  const right = rb !== Infinity ? Math.min(x1, rb + 4) : x1 - 30;
  const top = target.y != null ? Math.min(y1, target.y + 4) : y1 - 30;
  const bottom = Math.max(y0, top - 220);

  // Same text size as in the viewer, but at most MAX_SNIPPET_W pixels wide.
  const win = doc.defaultView || window;
  const viewerPxPerPt = (viewerScale || 1.25) * 96 / 72;
  const maxW = Math.min(MAX_SNIPPET_W, ((win && win.innerWidth) || 1200) - 24);
  const cssPxPerPt = Math.min(viewerPxPerPt, maxW / Math.max(1, right - left));
  const scale = cssPxPerPt * Math.max(1, (win && win.devicePixelRatio) || 1);
  const vp = page.getViewport({ scale });
  const full = doc.createElement("canvas");
  full.width = Math.ceil(vp.width);
  full.height = Math.ceil(vp.height);
  await page.render({ canvasContext: full.getContext("2d"), viewport: vp }).promise;

  const [ax, ay] = vp.convertToViewportPoint(left, top);
  const [bx, by] = vp.convertToViewportPoint(right, bottom);
  const sx = Math.min(ax, bx), sy = Math.min(ay, by);
  const w = Math.max(1, Math.round(Math.abs(bx - ax))), h = Math.max(1, Math.round(Math.abs(by - ay)));
  const out = doc.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d");
  ctx.drawImage(full, sx, sy, w, h, 0, 0, w, h);
  // Red dot at the destination (as in Zotero)
  const [px, py] = vp.convertToViewportPoint(target.x != null ? target.x : left, target.y != null ? target.y : top);
  const rad = 3.5 * scale / cssPxPerPt;
  ctx.fillStyle = "#e5534b";
  ctx.beginPath();
  ctx.arc(Math.max(rad, px - sx), Math.max(rad, py - sy), rad, 0, 2 * Math.PI);
  ctx.fill();
  full.width = full.height = 0;
  out.style.width = (w * cssPxPerPt / scale) + "px";
  out.style.height = (h * cssPxPerPt / scale) + "px";
  return out;
}

/* ---------- Plugin ---------- */

class PdfCiteHoverPlugin extends obsidian.Plugin {
  onload() {
    this.viewers = new Set();
    this.cache = new WeakMap();
    this.tip = null;
    this.showTimer = null;
    this.hideTimer = null;
    this.currentLink = null;
    this.hoverLink = null;

    this.attach(document);
    this.registerEvent(this.app.workspace.on("window-open", (w) => this.attach(w.doc)));
  }

  onunload() { this.removeTip(); }

  attach(doc) {
    this.registerDomEvent(doc, "mouseover", (e) => this.onOver(e));
    this.registerDomEvent(doc, "mouseout", (e) => this.onOut(e));
    this.registerDomEvent(doc, "keydown", (e) => {
      if ((e.key === "Meta" || e.key === "Control") && this.hoverLink && this.hoverLink.matches(":hover")) {
        clearTimeout(this.showTimer);
        this.show(this.hoverLink, true);
      }
    });
  }

  linkFrom(target) {
    if (!target || !target.closest) return null;
    const a = target.closest(".annotationLayer a");
    if (!a) return null;
    return parseHref(a.getAttribute("href")) != null ? a : null;
  }

  onOver(e) {
    if (this.tip && this.tip.contains(e.target)) { this.cancelHide(); return; }
    const a = this.linkFrom(e.target);
    if (!a) return;
    this.hoverLink = a;
    this.cancelHide();
    if (a === this.currentLink && this.tip) return;
    const mod = e.metaKey || e.ctrlKey;
    clearTimeout(this.showTimer);
    this.showTimer = setTimeout(() => this.show(a, mod), SHOW_DELAY);
  }

  onOut(e) {
    const a = this.linkFrom(e.target);
    const inTip = this.tip && this.tip.contains(e.target);
    if (!a && !inTip) return;
    const to = e.relatedTarget;
    if (to && ((this.tip && this.tip.contains(to)) || (a && a.contains(to)))) return;
    if (a && a === this.hoverLink) this.hoverLink = null;
    clearTimeout(this.showTimer);
    this.scheduleHide();
  }

  scheduleHide() {
    this.cancelHide();
    this.hideTimer = setTimeout(() => this.removeTip(), HIDE_DELAY);
  }

  cancelHide() { clearTimeout(this.hideTimer); this.hideTimer = null; }

  findViewer(el) {
    for (const v of this.viewers) {
      if (!v.container || !v.container.isConnected) { this.viewers.delete(v); continue; }
      if (isViewerFor(v, el)) return v;
    }
    let root = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!root && leaf.view && leaf.view.containerEl && leaf.view.containerEl.contains(el)) root = leaf.view;
    });
    if (!root) return null;
    const v = searchViewer(root, el);
    if (v) this.viewers.add(v);
    return v;
  }

  // -> { cite: true, text } | { cite: false, target, pdfDocument } | null
  async infoFor(a) {
    if (this.cache.has(a)) return this.cache.get(a);
    const p = (async () => {
      const viewer = this.findViewer(a);
      if (!viewer) return null;
      const pdfDocument = viewer.pdfDocument;
      const destRaw = parseHref(a.getAttribute("href"));
      const target = await resolveDest(pdfDocument, destRaw);
      if (!target) return null;
      let expected = null;
      try { expected = keyFromLinkText(linkText(a)); } catch (e) { /* text layer not ready */ }
      const res = await extractAt(pdfDocument, target, expected);
      // Citation: named destination "cite.…" or the entry starts with a label like [207].
      const isCite = (typeof destRaw === "string" && /^cite\./i.test(destRaw)) || res.label;
      if (isCite && res.text) return { cite: true, text: res.text };
      return { cite: false, target, pdfDocument, viewer };
    })().catch((err) => { console.warn("[pdf-cite-hover]", err); return null; });
    this.cache.set(a, p);
    return p;
  }

  async show(a, mod) {
    const info = await this.infoFor(a);
    if (!info || !a.isConnected || !a.matches(":hover")) return;
    if (!info.cite && !mod) return;            // other links only with Cmd/Ctrl
    if (this.tip && this.currentLink === a) return;

    const doc = a.ownerDocument;
    let content;
    if (info.cite) {
      content = doc.createElement("div");
      content.className = "pdf-cite-hover-text";
      content.textContent = info.text;
    } else {
      try { content = await renderSnippet(doc, info.pdfDocument, info.target, info.viewer.currentScale); }
      catch (err) { console.warn("[pdf-cite-hover]", err); return; }
      if (!a.matches(":hover")) return;
    }

    this.removeTip();
    this.currentLink = a;
    const tip = doc.createElement("div");
    tip.className = "pdf-cite-hover-tip" + (info.cite ? "" : " pdf-cite-hover-image");
    tip.appendChild(content);
    doc.body.appendChild(tip);
    this.tip = tip;

    const r = a.getBoundingClientRect();
    const win = doc.defaultView;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const left = Math.min(Math.max(8, r.left), win.innerWidth - tw - 8);
    let top = r.bottom + 10;
    const below = top + th <= win.innerHeight - 8;
    if (!below) top = Math.max(8, r.top - th - 10);
    tip.style.left = left + "px";
    tip.style.top = top + "px";
    // Small arrow pointing at the link
    const arrowX = Math.min(Math.max(14, r.left + r.width / 2 - left), tw - 14);
    tip.style.setProperty("--pch-arrow-x", arrowX + "px");
    tip.classList.add(below ? "pch-below" : "pch-above");
  }

  removeTip() {
    if (this.tip) this.tip.remove();
    this.tip = null;
    this.currentLink = null;
  }
}

module.exports = PdfCiteHoverPlugin;
module.exports._test = { parseHref, resolveDest, extractAt, renderSnippet, pickLines, labelKey, keyFromLinkText };
