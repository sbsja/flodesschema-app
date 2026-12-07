// Flödesschema: the drawing surface. It shows the diagrams the agent has
// drawn for the signed-in person, on a grid, and switches to a new drawing the
// moment it arrives (over the WebSocket at /ws). The person can rewrite the
// any text of it (double-click); boxes, arrows and colours are the agent's.
// No libraries.
"use strict";

const $ = (id) => document.getElementById(id);
const app = $("app");
const stage = $("stage");
const sheet = $("sheet");
const editor = $("editor");
const CLIENT = Math.random().toString(36).slice(2); // this window, among the person's windows

const KIND = { systemkarta: "Systemkarta", stegflode: "Stegflöde", beslutskarta: "Beslutskarta" };
const PAD = 24;
const MIN_SCALE = 0.08;
const MAX_SCALE = 5;

const state = {
  diagrams: [],
  current: null, // the open diagram, with its history
  shown: 0, // the version on screen
  size: { w: 1420, h: 800 },
  view: { scale: 1, x: 0, y: 0, mode: "width" }, // mode: width | whole | free
  confirming: null,
  loaded: false,
  svg: null, // the drawing on screen, as elements
  head: [], // its <title> and <desc>, kept out of the page (no tooltip) and put back when saved
  editing: null, // the box whose text is being rewritten
};
let openToken = 0;
let drawToken = 0;

// ------------------------------------------------------------------- helpers
async function getJson(path) {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  // Standalone (outside Vesence) the sign-in can run out: reloading signs in again.
  if (response.status === 401) location.reload();
  if (!response.ok) throw Object.assign(new Error(`${path}: ${response.status}`), { status: response.status });
  return response.json();
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const pad2 = (n) => String(n).padStart(2, "0");
const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];

function clock(iso) {
  const d = new Date(iso);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return `i dag ${time}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${time}`;
}

function ago(iso) {
  const d = new Date(iso);
  const minutes = Math.floor((Date.now() - d.getTime()) / 60000);
  if (minutes < 1) return "nyss";
  if (minutes < 60) return `${minutes} min sedan`;
  if (minutes < 60 * 24 && d.toDateString() === new Date().toDateString()) return `${Math.floor(minutes / 60)} tim sedan`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

let toastTimer = 0;
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3800);
}

async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.style.cssText = "position:fixed;opacity:0";
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    area.remove();
    return ok;
  }
}

const svgPath = (name, version, stamp) => `/api/diagrams/${name}/${version}.svg?t=${encodeURIComponent(stamp)}`;

// ---------------------------------------------------------------------- list
function renderList() {
  const list = $("list");
  list.textContent = "";
  $("count").textContent = state.diagrams.length ? String(state.diagrams.length) : "";
  if (!state.diagrams.length) {
    const li = document.createElement("li");
    li.className = "list-empty";
    li.textContent = "Inga bilder än. Be om en i chatten.";
    list.append(li);
    return;
  }
  for (const d of state.diagrams) {
    const li = document.createElement("li");
    li.className = "item" + (state.current?.name === d.name ? " current" : "");

    const open = document.createElement("button");
    open.className = "item-open";
    open.title = d.title;
    const thumb = document.createElement("img");
    thumb.className = "thumb";
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.src = svgPath(d.name, "latest", d.updated_at);
    const text = document.createElement("div");
    text.className = "item-text";
    const title = document.createElement("div");
    title.className = "item-title";
    title.textContent = d.title;
    const meta = document.createElement("div");
    meta.className = "item-meta";
    meta.textContent = [KIND[d.kind], d.versions > 1 ? `${d.versions} versioner` : null, ago(d.updated_at)]
      .filter(Boolean)
      .join(" · ");
    text.append(title, meta);
    open.append(thumb, text);
    open.addEventListener("click", () => {
      openDiagram(d.name);
      if (narrow()) app.classList.add("no-sidebar");
    });
    li.append(open);

    if (state.confirming === d.name) {
      li.classList.add("confirming");
      const confirm = document.createElement("div");
      confirm.className = "confirm";
      const question = document.createElement("span");
      question.textContent = "Ta bort bilden?";
      const yes = document.createElement("button");
      yes.className = "danger";
      yes.textContent = "Ta bort";
      yes.addEventListener("click", () => removeDiagram(d.name));
      const no = document.createElement("button");
      no.textContent = "Avbryt";
      no.addEventListener("click", () => {
        state.confirming = null;
        renderList();
      });
      confirm.append(question, yes, no);
      li.append(confirm);
    } else {
      const remove = document.createElement("button");
      remove.className = "item-remove";
      remove.title = "Ta bort";
      remove.setAttribute("aria-label", `Ta bort ${d.title}`);
      remove.innerHTML =
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>';
      remove.addEventListener("click", () => {
        state.confirming = d.name;
        renderList();
      });
      li.append(remove);
    }
    list.append(li);
  }
}

async function removeDiagram(name) {
  state.confirming = null;
  try {
    const response = await fetch(`/api/diagrams/${name}/delete`, { method: "POST" });
    if (!response.ok && response.status !== 404) throw new Error(String(response.status));
  } catch {
    toast("Bilden kunde inte tas bort. Försök igen.");
  }
  await refresh();
}

/** Reloads the list; keeps the open diagram if it is still there. */
async function refresh() {
  try {
    state.diagrams = (await getJson("/api/diagrams")).diagrams;
    state.loaded = true;
  } catch {
    if (!state.loaded) toast("Bilderna kunde inte hämtas. Försöker igen…");
    return;
  }
  const names = state.diagrams.map((d) => d.name);
  if (state.current && !names.includes(state.current.name)) state.current = null;
  if (!state.current) {
    const wanted = nameInAddress();
    const next = names.includes(wanted) ? wanted : names[0];
    if (next) await openDiagram(next, { replace: true });
    else showEmpty();
  }
  renderList();
}

// ------------------------------------------------------------------- diagram
const nameInAddress = () => decodeURIComponent(location.pathname.match(/^\/d\/([^/]+)/)?.[1] ?? "");

function showEmpty() {
  state.current = null;
  cancelEdit();
  drawToken++;
  state.svg = null;
  sheet.replaceChildren();
  sheet.hidden = true;
  $("hint").hidden = true;
  $("empty").hidden = false;
  $("older").hidden = true;
  $("tools").hidden = true;
  stage.classList.add("is-empty");
  $("title").textContent = "Flödesschema";
  $("meta").textContent = "";
  document.title = "Flödesschema";
  if (location.pathname !== "/") history.replaceState(null, "", "/");
}

async function openDiagram(name, options = {}) {
  const token = ++openToken;
  let detail;
  try {
    detail = await getJson(`/api/diagrams/${name}`);
  } catch (error) {
    if (token === openToken && error.status === 404) {
      state.current = null;
      await refresh();
    }
    return;
  }
  if (token !== openToken) return;
  const sameDiagram = state.current?.name === name;
  state.current = detail;
  if (!sameDiagram) state.view.mode = "width";
  const address = `/d/${name}`;
  if (location.pathname !== address) history[options.replace ? "replaceState" : "pushState"](null, "", address);

  fillVersions(detail);

  $("empty").hidden = true;
  $("tools").hidden = false;
  stage.classList.remove("is-empty");
  showVersion(options.version ?? detail.versions, { arrived: options.arrived, keepView: sameDiagram && !options.arrived });
  renderList();
}

// The drawing is put into the page as elements (not as an image), so that its
// boxes can be pointed at. Only what a diagram consists of is let in.
const SVG_NS = "http://www.w3.org/2000/svg";
const ALLOWED = new Set([
  "svg", "g", "rect", "text", "tspan", "path", "polygon", "polyline", "line", "circle", "ellipse",
  "title", "desc", "defs", "marker", "lineargradient", "stop", "clippath",
]);

function cleanSvg(source) {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = parsed.documentElement;
  if (root.localName !== "svg" || parsed.querySelector("parsererror")) return null;
  const walk = (el) => {
    for (const child of [...el.children]) {
      if (child.namespaceURI !== SVG_NS || !ALLOWED.has(child.localName.toLowerCase())) child.remove();
      else walk(child);
    }
    for (const attribute of [...el.attributes]) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || name === "style" || name.endsWith("href") || /javascript:|url\s*\(\s*["']?\s*[^#"'\s]/i.test(attribute.value))
        el.removeAttribute(attribute.name);
    }
  };
  walk(root);
  return document.importNode(root, true);
}

async function drawVersion(diagram, version, arrived) {
  const token = ++drawToken;
  cancelEdit();
  let svg = null;
  try {
    const response = await fetch(svgPath(diagram.name, version.n, version.created_at));
    if (response.ok) svg = cleanSvg(await response.text());
  } catch {}
  if (token !== drawToken) return;
  if (!svg) {
    toast("Bilden kunde inte visas. Försök igen.");
    return;
  }
  if (!svg.hasAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${state.size.w} ${state.size.h}`);
  const box = svg.viewBox.baseVal;
  if (!version.width && box.width) {
    state.size = { w: box.width, h: box.height };
    fit();
  }
  svg.dataset.width = svg.getAttribute("width") ?? String(state.size.w);
  svg.dataset.height = svg.getAttribute("height") ?? String(state.size.h);
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  // The white sheet behind the drawing: here the grid shows instead.
  const first = svg.querySelector(":scope > rect");
  if (first && !svg.querySelector(".fc-bg") && /^#fff(fff)?$/i.test(first.getAttribute("fill") ?? "")) first.classList.add("fc-bg");
  state.head = [...svg.querySelectorAll(":scope > title, :scope > desc")];
  for (const el of state.head) el.remove();
  svg.setAttribute("aria-label", diagram.title);
  state.svg = svg;
  sheet.replaceChildren(svg);
  sheet.hidden = false;
  $("hint").hidden = !svg.querySelector(".fc-box, .fc-para, text[data-id]");
  if (arrived) {
    sheet.classList.remove("arrived");
    void sheet.offsetWidth;
    sheet.classList.add("arrived");
  }
}

/** The drawing as a file: with its size, title and white background again. */
function serialize() {
  const copy = state.svg.cloneNode(true);
  copy.setAttribute("width", copy.dataset.width);
  copy.setAttribute("height", copy.dataset.height);
  delete copy.dataset.width;
  delete copy.dataset.height;
  copy.removeAttribute("aria-label");
  for (const el of copy.querySelectorAll(".editing")) el.classList.remove("editing");
  copy.prepend(...state.head.map((el) => el.cloneNode(true)));
  return new XMLSerializer().serializeToString(copy);
}

function fillVersions(detail) {
  const select = $("version");
  select.textContent = "";
  for (const v of detail.history) {
    const option = document.createElement("option");
    option.value = String(v.n);
    option.textContent = `v${v.n} · ${clock(v.created_at)}`;
    if (v.note) option.title = v.note;
    select.append(option);
  }
  select.hidden = detail.history.length < 2;
}

function showVersion(n, options = {}) {
  const diagram = state.current;
  const version = diagram.history.find((v) => v.n === n) ?? diagram.history[0];
  if (!version) return;
  state.shown = version.n;

  const previous = { ...state.size };
  state.size = { w: version.width || 1420, h: version.height || 800 };
  drawVersion(diagram, version, options.arrived);
  // Keep the person's zoom and place when only the version changed and the
  // picture kept its size; otherwise fit it again.
  const sameSize = previous.w === state.size.w && previous.h === state.size.h;
  if (options.keepView && sameSize && state.view.mode === "free") layout();
  else {
    if (state.view.mode === "free") state.view.mode = "width";
    fit();
  }
  showMeta();
}

/** The heading, the version and the download links of the version on screen. */
function showMeta() {
  const diagram = state.current;
  const version = diagram.history.find((v) => v.n === state.shown);
  if (!version) return;
  $("version").value = String(version.n);
  $("title").textContent = diagram.title;
  document.title = `${diagram.title} · Flödesschema`;
  const meta = $("meta");
  meta.textContent = "";
  const nameEl = document.createElement("span");
  nameEl.className = "name";
  nameEl.textContent = diagram.name;
  nameEl.title = "Kopiera namnet, så kan du peka ut bilden i chatten";
  nameEl.addEventListener("click", async () => {
    if (await copy(diagram.name)) toast(`Kopierat: ${diagram.name}`);
  });
  const when = version.edited ? `text ändrad ${clock(version.created_at)}` : `ritad ${clock(version.created_at)}`;
  const rest = [KIND[diagram.kind], when, version.edited ? null : version.note].filter(Boolean).join(" · ");
  meta.append(nameEl, document.createTextNode(` · ${rest}`));

  const latest = version.n === diagram.versions;
  $("older").hidden = latest;
  if (!latest) $("older-text").textContent = `Du ser version ${version.n} av ${diagram.versions}.`;

  const stamp = encodeURIComponent(version.created_at);
  $("save-svg").href = `/api/diagrams/${diagram.name}/${version.n}.svg?download=1&t=${stamp}`;
  $("save-svg").download = `${diagram.name}.svg`;
  const py = $("save-py");
  py.classList.toggle("off", !version.has_source);
  py.href = `/api/diagrams/${diagram.name}/${version.n}.py?download=1&t=${stamp}`;
  py.download = `${diagram.name}.py`;
}

// ------------------------------------------------------- the text of a box
// A box from flowchart.py is a group that states its place, size and text
// (data-x, data-title, …). Rewriting the text lays it out again inside the
// same box, the way flowchart.py does; the box itself never changes here.
const measurer = document.createElement("canvas").getContext("2d");
let family = "sans-serif";

function widthOf(text, size, bold) {
  measurer.font = `${bold ? 600 : 400} ${size}px ${family}`;
  return measurer.measureText(text).width * 1.02;
}

function wrap(text, width, size, bold) {
  const out = [];
  for (const paragraph of String(text).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const trial = line ? `${line} ${word}` : word;
      if (line && widthOf(trial, size, bold) > width) {
        out.push(line);
        line = word;
      } else line = trial;
    }
    out.push(line);
  }
  return out;
}

/** Where each line goes, at the text sizes times f; `fits` says if the box holds it. */
function plan(box, title, body, f) {
  const d = box.dataset;
  const [x, y, w, h] = [d.x, d.y, d.w, d.h].map(Number);
  const ts = Number(d.ts) * f;
  const bs = Number(d.bs) * f;
  const lines = [];
  const put = (text, px, py, size, bold, anchor) =>
    text && lines.push({ text, x: px, y: py, size, bold, anchor, fill: bold ? d.ct : d.cb });
  let fits = true;
  const within = (list, size, bold, avail) => list.every((l) => widthOf(l, size, bold) <= avail + 0.5);

  if (d.kind === "callout" || d.kind === "card") {
    const card = d.kind === "card";
    const inset = card ? 14 : 16;
    const lh = (card ? 18 : 17) * f;
    const b = wrap(body, w - 2 * inset, bs, false);
    if (!card) put(title.replace(/\s+/g, " ").trim(), x + inset, y + 24, ts, true, "start");
    b.forEach((line, i) => put(line, x + inset, y + 42 + i * lh, bs, false, "start"));
    fits = 42 + (b.length - 1) * lh + (card ? 13 : 14) <= h + 0.5 && within(b, bs, false, w - 2 * inset) &&
      (card || widthOf(title, ts, true) <= w - 2 * inset);
    return { lines, fits };
  }

  const avail = w - 20;
  const t = title.trim() ? wrap(title, avail, ts, true) : [];
  const b = body.trim() ? wrap(body, avail, bs, false) : [];
  const cx = x + w / 2;
  fits = within(t, ts, true, avail) && within(b, bs, false, avail);
  if (d.kind === "step" && t.length) {
    const block = 13 * f + (t.length - 1) * 17 * f + (b.length ? 19.3 * f + (b.length - 1) * 15 * f : 0);
    let by = y + (h - block) / 2 + 10 * f;
    for (const line of t) {
      put(line, cx, by, ts, true, "middle");
      by += 17 * f;
    }
    by += 2.3 * f;
    for (const line of b) {
      put(line, cx, by, bs, false, "middle");
      by += 15 * f;
    }
    return { lines, fits: fits && block <= h - 24 };
  }
  const tl = ts + 3.5 * f;
  const bl = bs + 3.5 * f;
  let block = 3;
  if (t.length) {
    block += ts * 0.74 + (t.length - 1) * tl;
    if (b.length) block += bs + 7.8 * f + (b.length - 1) * bl;
  } else if (b.length) block += bs * 0.74 + (b.length - 1) * bl;
  let by = y + (h - block) / 2;
  t.forEach((line, i) => {
    by += i === 0 ? ts * 0.74 : tl;
    put(line, cx, by, ts, true, "middle");
  });
  b.forEach((line, i) => {
    by += i === 0 ? (t.length ? bs + 7.8 * f : bs * 0.74) : bl;
    put(line, cx, by, bs, false, "middle");
  });
  return { lines, fits: fits && block <= h - 10 };
}

const round = (value) => String(Math.round(value * 10) / 10);

/** Writes the text into the box, a little smaller if that is what it takes. Says if it fits. */
function setBoxText(box, title, body) {
  family = getComputedStyle(state.svg).fontFamily || family;
  let laid;
  for (const f of [1, 0.95, 0.9, 0.85, 0.8, 0.75]) {
    laid = plan(box, title, body, f);
    if (laid.fits) break;
  }
  for (const old of box.querySelectorAll("text")) old.remove();
  for (const line of laid.lines) {
    const el = document.createElementNS(SVG_NS, "text");
    el.setAttribute("x", round(line.x));
    el.setAttribute("y", round(line.y));
    el.setAttribute("font-size", round(line.size));
    el.setAttribute("text-anchor", line.anchor);
    if (line.bold) el.setAttribute("font-weight", "600");
    el.setAttribute("fill", line.fill);
    el.textContent = line.text;
    box.append(el);
  }
  box.dataset.title = title;
  box.dataset.body = body;
  return laid.fits;
}

/** Rewrites a stand-alone line (a heading, the label of an arrow). Says if it fits. */
function setLineText(el, value) {
  family = getComputedStyle(state.svg).fontFamily || family;
  const twins = state.svg.querySelectorAll(`text[data-id="${CSS.escape(el.dataset.id)}"]`); // the text and its white edge
  const size = Number(el.dataset.size ?? el.getAttribute("font-size"));
  const bold = Number(el.getAttribute("font-weight")) >= 600;
  const room = Number(el.dataset.w) || Infinity;
  let f = 1;
  while (f > 0.75 && widthOf(value, size * f, bold) > room) f -= 0.05;
  for (const twin of twins) {
    twin.dataset.size = String(size);
    twin.setAttribute("font-size", round(size * f));
    twin.textContent = value;
  }
  return widthOf(value, size * f, bold) <= room + 0.5;
}

/** Rewrites a paragraph: breaks it again within its width. Says if it kept to its lines. */
function setParaText(group, value) {
  family = getComputedStyle(state.svg).fontFamily || family;
  const d = group.dataset;
  const bold = Number(d.weight) >= 600;
  let lines, f;
  for (f of [1, 0.95, 0.9, 0.85, 0.8]) {
    lines = wrap(value, Number(d.w), Number(d.size) * f, bold).filter(Boolean);
    if (lines.length <= Number(d.n)) break;
  }
  for (const old of group.querySelectorAll("text")) old.remove();
  lines.forEach((line, i) => {
    const el = document.createElementNS(SVG_NS, "text");
    el.setAttribute("x", d.x);
    el.setAttribute("y", round(Number(d.y) + i * Number(d.lh) * f));
    el.setAttribute("font-size", round(Number(d.size) * f));
    el.setAttribute("text-anchor", "start");
    if (bold) el.setAttribute("font-weight", d.weight);
    el.setAttribute("fill", d.fill);
    el.textContent = line;
    group.append(el);
  });
  d.text = value;
  return lines.length <= Number(d.n);
}

/** What can be rewritten at a point of the drawing: a box, a paragraph or a line. */
function editableAt(x, y) {
  const el = document.elementFromPoint(x, y)?.closest?.(".fc-box, .fc-para, text[data-id]");
  if (!el || !sheet.contains(el)) return null;
  const type = el.classList.contains("fc-box") ? "box" : el.classList.contains("fc-para") ? "para" : "line";
  // A line may be drawn twice (a white edge under it): take the one on top.
  const target = type === "line" ? [...state.svg.querySelectorAll(`text[data-id="${CSS.escape(el.dataset.id)}"]`)].at(-1) : el;
  return { el: target, type };
}

const hidden = (edit) =>
  edit.type === "line" ? state.svg.querySelectorAll(`text[data-id="${CSS.escape(edit.el.dataset.id)}"]`) : [edit.el];

/** The place of what is being rewritten, in the drawing's own units. */
function areaOf(edit) {
  const d = edit.el.dataset;
  if (edit.type === "box") return { x: Number(d.x), y: Number(d.y), w: Number(d.w), h: Number(d.h) };
  if (edit.type === "para") {
    const size = Number(d.size);
    return { x: Number(d.x) - 8, y: Number(d.y) - size - 6, w: Number(d.w) + 16, h: Number(d.n) * Number(d.lh) + 12 };
  }
  return edit.area;
}

function placeEditor() {
  const edit = state.editing;
  if (!edit) return;
  const view = state.view;
  const area = areaOf(edit);
  // Never smaller than full size, so that the text can be read while typing.
  const scale = Math.max(view.scale, 1);
  const w = Math.min(Math.max(area.w * scale, edit.type === "line" ? 220 : 180), stage.clientWidth - 16);
  const h = edit.type === "box" ? Math.max(area.h * scale, edit.el.dataset.kind === "card" ? 70 : 96) : 0;
  const cx = view.x + (area.x + area.w / 2) * view.scale;
  const cy = view.y + (area.y + area.h / 2) * view.scale;
  const tall = h || editor.offsetHeight || 40;
  const left = edit.type === "box" || edit.anchor === "middle" ? cx - w / 2
    : edit.anchor === "end" ? view.x + (area.x + area.w) * view.scale - w
    : view.x + area.x * view.scale;
  editor.style.left = `${clamp(left, 8, Math.max(8, stage.clientWidth - w - 8))}px`;
  // A paragraph is typed where it starts; a box and a line around their middle.
  const top = edit.type === "para" ? view.y + area.y * view.scale : cy - tall / 2;
  editor.style.top = `${clamp(top, 8, Math.max(8, stage.clientHeight - tall - 34))}px`;
  editor.style.width = `${w}px`;
  editor.style.minHeight = `${h}px`;
  editor.style.setProperty("--ts", `${edit.ts * scale}px`);
  editor.style.setProperty("--bs", `${edit.bs * scale}px`);
}

function startEdit(edit) {
  if (state.editing?.el === edit.el) return;
  if (state.editing) commitEdit();
  if (state.shown !== state.current.versions) {
    toast("Du ser en äldre version. Visa den senaste för att ändra texten.");
    return;
  }
  const el = edit.el;
  const d = el.dataset;
  const title = $("edit-title");
  const body = $("edit-body");
  let fill = "#fff", stroke = "#185fa5";
  if (edit.type === "box") {
    const frame = el.querySelector("rect");
    fill = frame?.getAttribute("fill") ?? fill;
    stroke = frame?.getAttribute("stroke") ?? stroke;
    Object.assign(edit, { ts: Number(d.ts), bs: Number(d.bs), ct: d.ct, cb: d.cb, bold: true });
    title.hidden = d.kind === "card";
    body.hidden = false;
    title.value = d.title.replace(/\s*\n\s*/g, " ");
    body.value = d.body;
  } else if (edit.type === "para") {
    Object.assign(edit, { ts: Number(d.size), bs: Number(d.size), ct: d.fill, cb: d.fill, bold: Number(d.weight) >= 600 });
    title.hidden = true;
    body.hidden = false;
    body.value = d.text;
  } else {
    const size = Number(d.size ?? el.getAttribute("font-size"));
    const box = el.getBBox();
    Object.assign(edit, {
      ts: size, bs: size, ct: el.getAttribute("fill"), cb: el.getAttribute("fill"),
      bold: Number(el.getAttribute("font-weight")) >= 600,
      anchor: el.getAttribute("text-anchor") ?? "start",
      area: { x: box.x - 10, y: box.y - 6, w: box.width + 20, h: box.height + 12 },
    });
    title.hidden = false;
    body.hidden = true;
    title.value = el.textContent;
  }
  state.editing = edit;
  for (const part of hidden(edit)) part.classList.add("editing");
  editor.style.setProperty("--fill", fill);
  editor.style.setProperty("--stroke", stroke);
  editor.style.setProperty("--ct", edit.ct);
  editor.style.setProperty("--cb", edit.cb);
  editor.classList.toggle("left", edit.type !== "box" ? edit.anchor !== "middle" : d.kind === "callout" || d.kind === "card");
  editor.classList.toggle("plain", edit.type !== "box");
  title.classList.toggle("light", !edit.bold);
  body.classList.toggle("heavy", edit.type === "para" && edit.bold);
  body.rows = edit.type === "para" ? Number(d.n) + 1 : 2;
  editor.hidden = false;
  placeEditor();
  const field = title.hidden ? body : title;
  field.focus();
  field.select();
}

function closeEditor() {
  const edit = state.editing;
  if (!edit) return null;
  state.editing = null;
  for (const part of hidden(edit)) part.classList.remove("editing");
  editor.hidden = true;
  return edit;
}

function cancelEdit() {
  closeEditor();
}

function commitEdit() {
  const edit = closeEditor();
  if (!edit) return;
  const el = edit.el;
  const d = el.dataset;
  const TIGHT = "Texten får inte riktigt plats. Korta den lite.";
  if (edit.type === "box") {
    const title = d.kind === "card" ? "" : $("edit-title").value.replace(/\s+/g, " ").trim();
    const body = $("edit-body").value.replace(/[ \t]+$/gm, "").replace(/^\n+|\n+$/g, "");
    if (title === d.title.replace(/\s*\n\s*/g, " ") && body === d.body) return;
    if (!title && !body) return toast("Rutan kan inte vara tom. Texten är kvar som den var.");
    if (!setBoxText(el, title, body)) toast(TIGHT);
    saveEdit({ id: d.id, label: d.label, title, body });
    return;
  }
  const value = (edit.type === "para" ? $("edit-body") : $("edit-title")).value.replace(/\s+/g, " ").trim();
  const before = edit.type === "para" ? d.text.replace(/\s+/g, " ").trim() : el.textContent;
  if (value === before) return;
  if (!value) return toast("Texten kan inte vara tom. Den är kvar som den var.");
  if (!(edit.type === "para" ? setParaText(el, value) : setLineText(el, value))) toast(TIGHT);
  // The first text of a drawing is its heading: the diagram is renamed with it.
  const heading = d.id === "text-1";
  if (heading) for (const head of state.head) if (head.localName === "title") head.textContent = value;
  saveEdit({ id: d.id, label: d.label, title: "", body: value, heading });
}

// One save at a time, each on top of the one before.
let saving = Promise.resolve();
function saveEdit(edit) {
  const name = state.current.name;
  saving = saving.then(async () => {
    if (state.current?.name !== name) return;
    try {
      const response = await fetch(`/api/diagrams/${name}/text`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base: state.current.versions, svg: serialize(), edit, client: CLIENT }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(result.error ?? ""), { status: response.status });
      const detail = await getJson(`/api/diagrams/${name}`);
      if (state.current?.name !== name) return;
      state.current = detail;
      state.shown = result.version;
      fillVersions(detail);
      showMeta();
      state.diagrams = (await getJson("/api/diagrams")).diagrams;
      renderList();
    } catch (error) {
      toast(error.status === 409 && error.message ? error.message : "Ändringen kunde inte sparas. Texten är kvar som den var.");
      if (state.current?.name === name) await openDiagram(name, { replace: true });
    }
  });
}

editor.addEventListener("focusout", (event) => {
  if (!editor.contains(event.relatedTarget)) commitEdit();
});
editor.addEventListener("keydown", (event) => {
  event.stopPropagation();
  if (event.key === "Escape") {
    cancelEdit();
    stage.focus();
  } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    commitEdit();
    stage.focus();
  } else if (event.key === "Enter" && event.target === $("edit-title")) {
    event.preventDefault();
    $("edit-body").focus();
  }
});

// ----------------------------------------------------------------- pan, zoom
function scaleFor(mode) {
  const sw = stage.clientWidth - 2 * PAD;
  const sh = stage.clientHeight - 2 * PAD;
  const byWidth = sw / state.size.w;
  if (mode === "whole") return clamp(Math.min(byWidth, sh / state.size.h), MIN_SCALE, 1.5);
  return clamp(byWidth, MIN_SCALE, 1.5);
}

function fit(mode = state.view.mode === "free" ? "width" : state.view.mode) {
  state.view.mode = mode;
  state.view.scale = scaleFor(mode);
  state.view.x = 0;
  state.view.y = PAD;
  layout();
}

/** Places the sheet: centred across and at the top when it is smaller than the stage, otherwise
 *  held so that it can't be dragged out of sight. */
function layout() {
  const view = state.view;
  const w = state.size.w * view.scale;
  const h = state.size.h * view.scale;
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  view.x = w <= sw - 2 * PAD ? (sw - w) / 2 : clamp(view.x, sw - w - PAD, PAD);
  view.y = h <= sh - 2 * PAD ? PAD : clamp(view.y, sh - h - PAD, PAD);
  // The drawing is laid out at its shown size (not CSS-scaled), so it stays sharp.
  sheet.style.width = `${w}px`;
  sheet.style.height = `${h}px`;
  sheet.style.transform = `translate(${Math.round(view.x)}px, ${Math.round(view.y)}px)`;
  // The grid belongs to the drawing: it moves and grows with it. A square is
  // 40 units of the drawing, and never under 24 px on screen, so it stays
  // calm when zoomed out; every fifth line is stronger.
  let cell = 40 * view.scale;
  while (cell < 24) cell *= 2;
  stage.style.setProperty("--cell", `${cell}px`);
  stage.style.setProperty("--grid-x", `${Math.round(view.x)}px`);
  stage.style.setProperty("--grid-y", `${Math.round(view.y)}px`);
  placeEditor();
  $("zoom-level").textContent = `${Math.round(view.scale * 100)} %`;
  $("fit-width").classList.toggle("on", view.mode === "width");
  $("fit-whole").classList.toggle("on", view.mode === "whole");
}

function zoomTo(scale, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
  const view = state.view;
  const next = clamp(scale, MIN_SCALE, MAX_SCALE);
  view.x = cx - ((cx - view.x) * next) / view.scale;
  view.y = cy - ((cy - view.y) * next) / view.scale;
  view.scale = next;
  view.mode = "free";
  layout();
}

function panBy(dx, dy) {
  state.view.x += dx;
  state.view.y += dy;
  if (state.view.mode === "whole") state.view.mode = "free";
  layout();
}

stage.addEventListener(
  "wheel",
  (event) => {
    if (!state.current || event.target.closest(".editor")) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
    if (event.ctrlKey || event.metaKey) {
      const rect = stage.getBoundingClientRect();
      const delta = clamp(event.deltaY * unit, -60, 60);
      zoomTo(state.view.scale * Math.exp(-delta * 0.006), event.clientX - rect.left, event.clientY - rect.top);
    } else if (event.shiftKey && !event.deltaX) {
      panBy(-event.deltaY * unit, 0);
    } else {
      panBy(-event.deltaX * unit, -event.deltaY * unit);
    }
  },
  { passive: false },
);

const pointers = new Map();
let pinch = null;
stage.addEventListener("pointerdown", (event) => {
  if (!state.current || event.button > 0 || event.target.closest(".older, .toast, .editor")) return;
  stage.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  stage.classList.add("dragging");
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: state.view.scale };
  }
});
stage.addEventListener("pointermove", (event) => {
  const last = pointers.get(event.pointerId);
  if (!last) return;
  const now = { x: event.clientX, y: event.clientY };
  pointers.set(event.pointerId, now);
  if (pointers.size === 1) {
    panBy(now.x - last.x, now.y - last.y);
  } else if (pointers.size === 2 && pinch) {
    const [a, b] = [...pointers.values()];
    const rect = stage.getBoundingClientRect();
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    zoomTo((pinch.scale * distance) / pinch.distance, (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
  }
});
for (const type of ["pointerup", "pointercancel"]) {
  stage.addEventListener(type, (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) stage.classList.remove("dragging");
  });
}
stage.addEventListener("dblclick", (event) => {
  if (!state.current || event.target.closest(".older, .toast, .editor")) return;
  // A double-click on a box rewrites its text; anywhere else it zooms.
  const edit = editableAt(event.clientX, event.clientY);
  if (edit) {
    startEdit(edit);
    return;
  }
  const rect = stage.getBoundingClientRect();
  if (Math.abs(state.view.scale - 1) < 0.02) fit("width");
  else zoomTo(1, event.clientX - rect.left, event.clientY - rect.top);
});

$("zoom-in").addEventListener("click", () => zoomTo(state.view.scale * 1.25));
$("zoom-out").addEventListener("click", () => zoomTo(state.view.scale / 1.25));
$("zoom-level").addEventListener("click", () => zoomTo(1));
$("fit-width").addEventListener("click", () => fit("width"));
$("fit-whole").addEventListener("click", () => fit("whole"));

document.addEventListener("keydown", (event) => {
  if (!state.current || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest("select, input, textarea")) return;
  const step = 80;
  const actions = {
    "+": () => zoomTo(state.view.scale * 1.25),
    "=": () => zoomTo(state.view.scale * 1.25),
    "-": () => zoomTo(state.view.scale / 1.25),
    0: () => fit("whole"),
    1: () => zoomTo(1),
    b: () => fit("width"),
    ArrowLeft: () => panBy(step, 0),
    ArrowRight: () => panBy(-step, 0),
    ArrowUp: () => panBy(0, step),
    ArrowDown: () => panBy(0, -step),
  };
  const action = actions[event.key];
  if (action) {
    event.preventDefault();
    action();
  }
});

new ResizeObserver(() => {
  if (!state.current) return;
  if (state.view.mode === "free") layout();
  else fit();
}).observe(stage);

// ---------------------------------------------------------------- the toolbar
const narrow = () => window.matchMedia("(max-width: 860px)").matches;
if (narrow()) app.classList.add("no-sidebar");
$("toggle").addEventListener("click", () => app.classList.toggle("no-sidebar"));
stage.addEventListener("pointerdown", () => {
  if (narrow()) app.classList.add("no-sidebar");
});

$("version").addEventListener("change", (event) => showVersion(Number(event.target.value), { keepView: true }));
$("older-latest").addEventListener("click", () => showVersion(state.current.versions, { keepView: true }));

const saveMenu = $("save-menu");
function closeMenu() {
  saveMenu.hidden = true;
  $("save").setAttribute("aria-expanded", "false");
}
$("save").addEventListener("click", (event) => {
  event.stopPropagation();
  saveMenu.hidden = !saveMenu.hidden;
  $("save").setAttribute("aria-expanded", String(!saveMenu.hidden));
});
document.addEventListener("click", closeMenu);
document.addEventListener("keydown", (event) => event.key === "Escape" && closeMenu());

$("save-png").addEventListener("click", async (event) => {
  event.preventDefault();
  if (!state.current || !state.svg) return;
  try {
    const picture = new Image();
    const address = URL.createObjectURL(new Blob([serialize()], { type: "image/svg+xml" }));
    try {
      picture.src = address;
      await picture.decode();
    } finally {
      setTimeout(() => URL.revokeObjectURL(address), 10000);
    }
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(state.size.w * scale);
    canvas.height = Math.round(state.size.h * scale);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("no image");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${state.current.name}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  } catch {
    toast("PNG-bilden kunde inte skapas. Ladda ner SVG i stället.");
  }
});

for (const example of document.querySelectorAll(".example")) {
  example.addEventListener("click", async () => {
    if (!(await copy(example.textContent.trim()))) return;
    example.classList.add("copied");
    toast("Kopierad. Klistra in den i chatten.");
    setTimeout(() => example.classList.remove("copied"), 2500);
  });
}

window.addEventListener("popstate", () => {
  const name = nameInAddress();
  if (name && name !== state.current?.name && state.diagrams.some((d) => d.name === name)) openDiagram(name, { replace: true });
});

// ----------------------------------------------------------------------- live
let socket = null;
let retry = 1000;
let lastPong = 0;

function connect() {
  const live = $("live");
  socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  socket.addEventListener("open", () => {
    retry = 1000;
    lastPong = Date.now();
    live.classList.add("on");
    live.title = "Ansluten: nya bilder visas direkt";
    refresh(); // whatever was drawn while we were away
  });
  socket.addEventListener("message", async (event) => {
    if (event.data === "pong") {
      lastPong = Date.now();
      return;
    }
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === "drawn") {
      const known = state.diagrams.some((d) => d.name === message.name);
      try {
        state.diagrams = (await getJson("/api/diagrams")).diagrams;
      } catch {}
      await openDiagram(message.name, { arrived: true });
      toast(known ? `Uppdaterad: ${message.title} (version ${message.version})` : `Ny bild: ${message.title}`);
    } else if (message.type === "edited") {
      // The text of a box was rewritten in another of the person's windows.
      if (message.client === CLIENT) return;
      try {
        state.diagrams = (await getJson("/api/diagrams")).diagrams;
      } catch {}
      if (state.current?.name === message.name && !state.editing) await openDiagram(message.name, { replace: true });
      else renderList();
    } else if (message.type === "deleted") {
      if (state.current?.name === message.name) state.current = null;
      refresh();
    }
  });
  socket.addEventListener("close", () => {
    live.classList.remove("on");
    live.title = "Ansluter igen…";
    socket = null;
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 15000);
  });
  socket.addEventListener("error", () => socket?.close());
}

setInterval(() => {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (Date.now() - lastPong > 75000) socket.close();
  else socket.send("ping");
}, 30000);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refresh();
});
setInterval(() => !state.confirming && renderList(), 60000); // "5 min sedan" ages

refresh();
connect();
