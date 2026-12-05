// Flödesschema: the drawing surface. It shows the diagrams the agent has
// drawn for the signed-in person, and switches to a new drawing the moment it
// arrives (over the WebSocket at /ws). No libraries.
"use strict";

const $ = (id) => document.getElementById(id);
const app = $("app");
const stage = $("stage");
const sheet = $("sheet");
const image = $("image");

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
};
let openToken = 0;

// ------------------------------------------------------------------- helpers
async function getJson(path) {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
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
  sheet.hidden = true;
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

  $("empty").hidden = true;
  $("tools").hidden = false;
  stage.classList.remove("is-empty");
  showVersion(options.version ?? detail.versions, { arrived: options.arrived, keepView: sameDiagram && !options.arrived });
  renderList();
}

function showVersion(n, options = {}) {
  const diagram = state.current;
  const version = diagram.history.find((v) => v.n === n) ?? diagram.history[0];
  if (!version) return;
  state.shown = version.n;
  $("version").value = String(version.n);

  const previous = { ...state.size };
  state.size = { w: version.width || 1420, h: version.height || 800 };
  const src = svgPath(diagram.name, version.n, version.created_at);
  image.alt = diagram.title;
  image.onload = () => {
    // A picture without a stated size: take the one the browser found.
    if (!version.width && image.naturalWidth) {
      state.size = { w: image.naturalWidth, h: image.naturalHeight };
      fit();
    }
  };
  image.src = src;
  sheet.hidden = false;
  if (options.arrived) {
    sheet.classList.remove("arrived");
    void sheet.offsetWidth;
    sheet.classList.add("arrived");
  }
  // Keep the person's zoom and place when only the version changed and the
  // picture kept its size; otherwise fit it again.
  const sameSize = previous.w === state.size.w && previous.h === state.size.h;
  if (options.keepView && sameSize && state.view.mode === "free") layout();
  else {
    if (state.view.mode === "free") state.view.mode = "width";
    fit();
  }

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
  const rest = [KIND[diagram.kind], `ritad ${clock(version.created_at)}`, version.note].filter(Boolean).join(" · ");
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
  // The image is laid out at its shown size (not CSS-scaled), so it stays sharp.
  sheet.style.width = `${w}px`;
  sheet.style.height = `${h}px`;
  sheet.style.transform = `translate(${Math.round(view.x)}px, ${Math.round(view.y)}px)`;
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
    if (!state.current) return;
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
  if (!state.current || event.button > 0 || event.target.closest(".older, .toast")) return;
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
  if (!state.current || event.target.closest(".older, .toast")) return;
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
  if (!state.current) return;
  try {
    await image.decode();
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(state.size.w * scale);
    canvas.height = Math.round(state.size.h * scale);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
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
