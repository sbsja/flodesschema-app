import { DurableObject } from "cloudflare:workers";
import { draw, type DrawEnv } from "./draw";
import { drawingGuide } from "./guide";
import { standalone, type StandaloneEnv } from "./standalone";

interface Env extends StandaloneEnv, DrawEnv {
  CANVAS: DurableObjectNamespace<Canvas>;
  ASSETS: Fetcher;
  DB: D1Database;
  /** The organization's region ("eu" or "us"), set by Vesence when it
   *  deploys the app; unset under `wrangler dev`, which has no regions. */
  VESENCE_JURISDICTION?: "eu" | "us";
}

interface User {
  id: string;
  name: string;
  actor: "user" | "agent";
}

/** The signed-in person, as Vesence's dispatcher passes them. Locally, under
 *  `wrangler dev`, there is no dispatcher: a development identity is used. */
function userOf(request: Request): User {
  const h = request.headers;
  const name = h.get("Vesence-User-Name");
  return {
    id: h.get("Vesence-User-Id") ?? "dev-user",
    name: name ? decodeURIComponent(name) : "Developer",
    actor: (h.get("Vesence-Actor") ?? "user") as "user" | "agent",
  };
}

// ------------------------------------------------------------------ live canvas
/** One per person: the open app windows of that person, as hibernating
 *  WebSockets. It holds no data; it only tells the windows that a diagram was
 *  drawn or removed, so they show it at once. */
export class Canvas extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered without waking the object, so open windows cost nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  async fetch(_request: Request) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage() {}
  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {}
  }
  /** Tells every open window; answers how many there are. */
  async notify(message: unknown): Promise<number> {
    let windows = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify(message));
        windows++;
      } catch {}
    }
    return windows;
  }
}

/** Durable Objects are created in the organization's region: Vesence refuses
 *  to run one created anywhere else. */
function canvasOf(env: Env, userId: string) {
  const namespace = env.VESENCE_JURISDICTION
    ? env.CANVAS.jurisdiction(env.VESENCE_JURISDICTION)
    : env.CANVAS;
  return namespace.get(namespace.idFromName(userId));
}

// ------------------------------------------------------------------- diagrams
const MAX_SVG = 1_500_000;
const MAX_SOURCE = 400_000;
const KINDS = ["systemkarta", "stegflode", "beslutskarta"];

class Refused extends Error {}

/** "2 Dataflöde, översikt" → "2-dataflode-oversikt". */
function slug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, "&");
}

async function gunzipBase64(value: string, limit: number, what: string): Promise<string> {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(value.replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  } catch {
    throw new Refused(`${what}: not valid base64.`);
  }
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Refused(`${what}: larger than ${Math.round(limit / 1000)} kB.`);
      }
      chunks.push(chunk);
    }
    return await new Blob(chunks).text();
  } catch (error) {
    if (error instanceof Refused) throw error;
    throw new Refused(`${what}: not valid gzip.`);
  }
}

/** The app draws the picture into its page (after cleaning it there, see
 *  cleanSvg in app.js), so refuse what a diagram from flowchart.py never
 *  contains anyway. */
function checkSvg(svg: string) {
  const start = svg.replace(/^﻿?\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*/, "");
  if (!/^<svg[\s>]/i.test(start)) throw new Refused("svg: this is not an SVG picture (it must start with <svg).");
  if (svg.length > MAX_SVG) throw new Refused(`svg: larger than ${MAX_SVG / 1000} kB.`);
  if (/<script[\s>]|<foreignObject[\s>]|\son[a-z]+\s*=|javascript:/i.test(svg))
    throw new Refused("svg: scripts, event handlers and foreignObject are not allowed in a diagram.");
}

interface Drawing {
  name?: unknown;
  title?: unknown;
  kind?: unknown;
  note?: unknown;
  svg?: unknown;
  svg_gz_b64?: unknown;
  source?: unknown;
  source_gz_b64?: unknown;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Saves a drawing as the next version of its diagram and shows it in the
 *  person's open windows. */
async function saveDrawing(env: Env, user: User, input: Drawing) {
  let svg = typeof input.svg === "string" ? input.svg : "";
  if (!svg && text(input.svg_gz_b64)) svg = await gunzipBase64(text(input.svg_gz_b64), MAX_SVG, "svg_gz_b64");
  if (!svg.trim()) throw new Refused("Give the picture as svg or svg_gz_b64.");
  checkSvg(svg);

  let source = typeof input.source === "string" ? input.source : "";
  if (!source && text(input.source_gz_b64))
    source = await gunzipBase64(text(input.source_gz_b64), MAX_SOURCE, "source_gz_b64");
  if (source.length > MAX_SOURCE) throw new Refused(`source: larger than ${MAX_SOURCE / 1000} kB.`);

  const root = svg.match(/<svg\b[^>]*>/i)?.[0] ?? "";
  const dimension = (attribute: string) => {
    const found = root.match(new RegExp(`\\s${attribute}=["']([\\d.]+)(px)?["']`));
    return found ? Math.round(Number(found[1])) : null;
  };
  const viewBox = root.match(/\sviewBox=["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  const width = dimension("width") ?? (viewBox ? Math.round(Number(viewBox[1])) : null);
  const height = dimension("height") ?? (viewBox ? Math.round(Number(viewBox[2])) : null);

  const svgTitle = svg.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
  const title = (text(input.title) || (svgTitle ? unescapeXml(svgTitle).trim() : "") || text(input.name)).slice(0, 200);
  const name = slug(text(input.name) || title);
  if (!name) throw new Refused("name: give the diagram a short name, such as 2-dataflode-oversikt.");
  const kind = KINDS.includes(text(input.kind)) ? text(input.kind) : null;
  const note = text(input.note).slice(0, 300) || null;
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO diagrams (owner, name, title, kind, versions, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5) ON CONFLICT (owner, name) DO NOTHING`,
  )
    .bind(user.id, name, title || name, kind, now)
    .run();
  const diagram = await env.DB.prepare("SELECT id, versions, kind FROM diagrams WHERE owner = ?1 AND name = ?2")
    .bind(user.id, name)
    .first<{ id: number; versions: number; kind: string | null }>();
  if (!diagram) throw new Error("diagram row missing after insert");
  const version = diagram.versions + 1;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO versions (diagram_id, n, svg, source, note, width, height, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    ).bind(diagram.id, version, svg, source || null, note, width, height, now),
    env.DB.prepare("UPDATE diagrams SET versions = ?2, title = ?3, kind = ?4, updated_at = ?5 WHERE id = ?1").bind(
      diagram.id,
      version,
      title || name,
      kind ?? diagram.kind,
      now,
    ),
  ]);

  const windows = await canvasOf(env, user.id).notify({ type: "drawn", name, version, title: title || name });
  return { name, version, title: title || name, windows, hasSource: Boolean(source) };
}

interface TextEdit {
  id: string;
  label: string;
  title: string;
  body: string;
}

function editsOf(value: string | null): TextEdit[] {
  try {
    const list = JSON.parse(value ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Saves the picture after the person rewrote the text of one box in the app.
 *  The first such change after a drawing becomes a new version; further ones
 *  update that version, so that typing does not fill the history. The script
 *  is kept, with a list of the texts that now differ from it. */
async function saveTextEdit(
  env: Env,
  user: User,
  name: string,
  input: { base?: unknown; svg?: unknown; edit?: Partial<Record<keyof TextEdit | "heading", unknown>>; client?: unknown },
) {
  const diagram = await diagramOf(env, user, name);
  if (!diagram) return null;
  if (input.base !== diagram.versions)
    throw new Refused("Bilden har ritats om sedan du öppnade den. Den nya versionen visas nu; gör ändringen igen där.");
  const svg = typeof input.svg === "string" ? input.svg : "";
  if (!svg.trim()) throw new Refused("svg saknas.");
  checkSvg(svg);
  const id = text(input.edit?.id).slice(0, 120);
  if (!id) throw new Refused("edit.id saknas.");
  const edit: TextEdit = {
    id,
    label: text(input.edit?.label).slice(0, 200),
    title: (typeof input.edit?.title === "string" ? input.edit.title : "").slice(0, 400),
    body: (typeof input.edit?.body === "string" ? input.edit.body : "").slice(0, 2000),
  };
  const base = await env.DB.prepare(
    "SELECT source, width, height, edits, edited FROM versions WHERE diagram_id = ?1 AND n = ?2",
  )
    .bind(diagram.id, diagram.versions)
    .first<{ source: string | null; width: number | null; height: number | null; edits: string | null; edited: number }>();
  if (!base) throw new Refused("Versionen finns inte.");
  const edits = JSON.stringify([...editsOf(base.edits).filter((e) => e.id !== edit.id), edit]);
  const now = new Date().toISOString();
  const version = base.edited ? diagram.versions : diagram.versions + 1;
  await env.DB.batch([
    base.edited
      ? env.DB.prepare("UPDATE versions SET svg = ?3, edits = ?4, created_at = ?5 WHERE diagram_id = ?1 AND n = ?2").bind(
          diagram.id,
          version,
          svg,
          edits,
          now,
        )
      : env.DB.prepare(
          `INSERT INTO versions (diagram_id, n, svg, source, note, width, height, created_at, edits, edited)
           VALUES (?1, ?2, ?3, ?4, 'Text ändrad i appen', ?5, ?6, ?7, ?8, 1)`,
        ).bind(diagram.id, version, svg, base.source, base.width, base.height, now, edits),
    env.DB.prepare("UPDATE diagrams SET versions = ?2, updated_at = ?3, title = ?4 WHERE id = ?1").bind(
      diagram.id,
      version,
      now,
      // The heading of the drawing is the diagram's title.
      input.edit?.heading === true && edit.body.trim() ? edit.body.trim().slice(0, 200) : diagram.title,
    ),
  ]);
  await canvasOf(env, user.id).notify({
    type: "edited",
    name,
    version,
    client: text(input.client).slice(0, 60),
  });
  return { version, created_at: now };
}

async function listDiagrams(env: Env, user: User) {
  const { results } = await env.DB.prepare(
    `SELECT name, title, kind, versions, created_at, updated_at
     FROM diagrams WHERE owner = ?1 AND versions > 0 ORDER BY updated_at DESC`,
  )
    .bind(user.id)
    .all<{ name: string; title: string; kind: string | null; versions: number; created_at: string; updated_at: string }>();
  return results;
}

async function diagramOf(env: Env, user: User, name: string) {
  return env.DB.prepare(
    "SELECT id, name, title, kind, versions, created_at, updated_at FROM diagrams WHERE owner = ?1 AND name = ?2",
  )
    .bind(user.id, name)
    .first<{ id: number; name: string; title: string; kind: string | null; versions: number; created_at: string; updated_at: string }>();
}

async function deleteDiagram(env: Env, user: User, name: string): Promise<boolean> {
  const diagram = await diagramOf(env, user, name);
  if (!diagram) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM versions WHERE diagram_id = ?1").bind(diagram.id),
    env.DB.prepare("DELETE FROM diagrams WHERE id = ?1").bind(diagram.id),
  ]);
  await canvasOf(env, user.id).notify({ type: "deleted", name });
  return true;
}

// ------------------------------------------------------------------------ api
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function api(request: Request, env: Env, url: URL, user: User): Promise<Response> {
  const path = url.pathname;
  const get = request.method === "GET";

  if (path === "/api/me" && get) return json({ id: user.id, name: user.name });
  if (path === "/api/diagrams" && get) return json({ diagrams: await listDiagrams(env, user) });

  // /api/diagrams/<name>/<version|latest>.<svg|py>: the picture, or its script.
  const file = path.match(/^\/api\/diagrams\/([a-z0-9-]+)\/(\d+|latest)\.(svg|py)$/);
  if (file && get) {
    const diagram = await diagramOf(env, user, file[1]);
    if (!diagram) return json({ error: "not found" }, 404);
    const n = file[2] === "latest" ? diagram.versions : Number(file[2]);
    const row = await env.DB.prepare("SELECT svg, source FROM versions WHERE diagram_id = ?1 AND n = ?2")
      .bind(diagram.id, n)
      .first<{ svg: string; source: string | null }>();
    const body = row ? (file[3] === "svg" ? row.svg : row.source) : null;
    if (body == null) return json({ error: "not found" }, 404);
    const headers = new Headers({
      "Content-Type": file[3] === "svg" ? "image/svg+xml; charset=utf-8" : "text/x-python; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      // A picture opened on its own stays a picture: nothing in it runs.
      "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      // The address carries the version's time (?t=), so a version never changes.
      "Cache-Control": url.searchParams.has("t") ? "private, max-age=31536000, immutable" : "no-store",
    });
    if (url.searchParams.has("download"))
      headers.set("Content-Disposition", `attachment; filename="${diagram.name}.${file[3]}"`);
    return new Response(body, { headers });
  }

  const one = path.match(/^\/api\/diagrams\/([a-z0-9-]+)$/);
  if (one && get) {
    const diagram = await diagramOf(env, user, one[1]);
    if (!diagram) return json({ error: "not found" }, 404);
    const { results } = await env.DB.prepare(
      `SELECT n, note, width, height, created_at, source IS NOT NULL AS has_source, edited
       FROM versions WHERE diagram_id = ?1 ORDER BY n DESC`,
    )
      .bind(diagram.id)
      .all();
    const { id: _id, ...rest } = diagram;
    return json({ ...rest, history: results });
  }

  // The person rewrote the text of a box (never the agent: it redraws).
  const edit = path.match(/^\/api\/diagrams\/([a-z0-9-]+)\/text$/);
  if (edit && request.method === "POST") {
    if (user.actor === "agent") return json({ error: "Rita om bilden med show_diagram i stället." }, 403);
    let body: Parameters<typeof saveTextEdit>[3];
    try {
      body = await request.json();
    } catch {
      return json({ error: "bad request" }, 400);
    }
    try {
      const saved = await saveTextEdit(env, user, edit[1], body ?? {});
      return saved ? json(saved) : json({ error: "not found" }, 404);
    } catch (error) {
      if (error instanceof Refused) return json({ error: error.message }, 409);
      throw error;
    }
  }

  const remove = path.match(/^\/api\/diagrams\/([a-z0-9-]+)\/delete$/);
  if (remove && request.method === "POST") {
    return (await deleteDiagram(env, user, remove[1])) ? json({ ok: true }) : json({ error: "not found" }, 404);
  }

  return json({ error: "not found" }, 404);
}

/** The app's own routes, for a person who is already signed in. */
async function app(request: Request, env: Env, url: URL, user: User): Promise<Response> {
  const path = url.pathname;
  if (path === "/ws") {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected a WebSocket", { status: 426 });
    return canvasOf(env, user.id).fetch(request);
  }
  if (path.startsWith("/api/")) return api(request, env, url, user);
  // /d/<name> is a diagram's page: the app, which reads the name itself.
  if (path === "/d" || path.startsWith("/d/")) return env.ASSETS.fetch(new Request(new URL("/", url), request));
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    try {
      // Standalone: its own address and Microsoft sign-in (see standalone.ts).
      if (env.APP_URL)
        return await standalone(request, env, ctx, {
          app: (request, env, url, person) => app(request, env, url, { ...person, actor: "user" }),
          mcp: (request, env, url, person) => mcp(request, env, url, { ...person, actor: "agent" }),
        });
      // Vesence: its dispatcher has signed the person in.
      const url = new URL(request.url);
      if (url.pathname === "/mcp") return await mcp(request, env, url, userOf(request));
      return await app(request, env, url, userOf(request));
    } catch (error) {
      console.error(error);
      return json({ error: "internal error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

// ---------------------------------------------------------------- agent tools
// A minimal stateless MCP server (Streamable HTTP, JSON responses). Vesence
// signs each call in for the user, and tool policies in manifest.json decide
// which calls the user approves. Standalone, the caller's OAuth token says who
// the user is (standalone.ts).

const TOOLS = [
  {
    name: "show_diagram",
    description:
      "Visar en färdig bild i appen Flödesschema bredvid chatten, och sparar den där tillsammans med skriptet som ritade den. " +
      "Samma name igen ger en ny version av samma bild. Bilden är SVG:n som flowchart.py skrev; skicka den som svg, eller " +
      "gzip + base64 som svg_gz_b64 (visa.py i skillen flodesschema gör det åt dig). Svaret ger bildens länk och säger om appen är öppen.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Bildens korta namn, samma som filnamnet utan ändelse: 2-dataflode-oversikt. Återanvänd det när bilden ändras.",
        },
        title: { type: "string", description: "Rubriken som visas i appen. Utelämnas den används SVG:ns <title>." },
        kind: { type: "string", enum: KINDS, description: "Bildtyp." },
        note: { type: "string", description: "En kort rad om vad som är nytt i den här versionen, för versionslistan." },
        svg: { type: "string", description: "SVG:n som text." },
        svg_gz_b64: { type: "string", description: "SVG:n, gzip-packad och base64-kodad (i stället för svg)." },
        source: { type: "string", description: "Python-skriptet som ritade bilden, så att den kan ändras senare." },
        source_gz_b64: { type: "string", description: "Skriptet, gzip-packat och base64-kodat (i stället för source)." },
      },
      required: ["name"],
    },
  },
  {
    name: "get_drawing_guide",
    description:
      "Ger reglerna för att rita i appen Flödesschema: arbetsgången, stilen, metoderna i flowchart.py och ett färdigt exempelskript för bildtypen. " +
      "Hämta den innan du skriver ditt första skript med draw_diagram, om du inte har skillen flodesschema.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: KINDS,
          description:
            "Bildtypen: systemkarta (var saker finns och vilka vägar de tar), stegflode (vad som händer, i vilken ordning) eller beslutskarta (vilka val som finns och vad som är bestämt).",
        },
      },
      required: ["kind"],
    },
  },
  {
    name: "draw_diagram",
    description:
      "Ritar en bild med flowchart.py på servern och visar den i appen Flödesschema, för dig som inte kan köra Python själv. " +
      "Skicka hela Python-skriptet (som i skillen flodesschema: from flowchart import Diagram, ..., d.save(...)). " +
      "Svaret ger kontrollen: finns FEL visas bilden inte; rätta skriptet och rita igen. Samma name igen ger en ny version. " +
      "Med show: false körs bara kontrollen.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Bildens korta namn: 2-dataflode-oversikt. Återanvänd det när bilden ändras.",
        },
        source: { type: "string", description: "Python-skriptet som ritar bilden med flowchart.py. Exakt en d.save(...)." },
        title: { type: "string", description: "Rubriken som visas i appen. Utelämnas den används bildens rubrik." },
        kind: { type: "string", enum: KINDS, description: "Bildtyp. Utelämnas den gissas den ur skriptet." },
        note: { type: "string", description: "En kort rad om vad som är nytt i den här versionen, för versionslistan." },
        show: { type: "boolean", description: "Visa bilden i appen om kontrollen är utan FEL. Standard: ja." },
      },
      required: ["name", "source"],
    },
  },
  {
    name: "list_diagrams",
    description: "Listar användarens bilder i appen Flödesschema: namn, rubrik, typ, antal versioner och när de ändrades senast.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_diagram",
    description:
      "Hämtar en bild ur appen Flödesschema: rubrik, versioner, Python-skriptet som ritade den och de texter användaren själv har skrivit om i appen. Använd det när användaren vill ändra en bild som redan finns: " +
      "utgå från skriptet, ändra, kör och visa bilden igen med samma name.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Bildens korta namn." },
        version: { type: "integer", description: "En äldre version. Utelämnas den hämtas den senaste." },
        include_svg: { type: "boolean", description: "Ta även med SVG:n som text (stor). Standard: nej." },
      },
      required: ["name"],
    },
  },
  {
    name: "delete_diagram",
    description: "Tar bort en bild och alla dess versioner ur appen Flödesschema. Går inte att ångra.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Bildens korta namn." } },
      required: ["name"],
    },
  },
];

/** The link that opens a page of the app in Vesence: app://<label>/<path>. */
function linkOf(url: URL, path: string): string {
  return url.hostname.endsWith(".vesence.app")
    ? `app://${url.hostname.split(".")[0]}${path}`
    : `${url.origin}${path}`;
}

/** What the assistant is told after a drawing was saved and shown. */
function shownText(url: URL, saved: Awaited<ReturnType<typeof saveDrawing>>): string {
  const link = linkOf(url, `/d/${saved.name}`);
  return [
    `Sparad: "${saved.title}" (${saved.name}), version ${saved.version}.`,
    `Länk: ${link}`,
    saved.windows > 0
      ? "Appen är öppen och visar bilden nu."
      : link.startsWith("app://")
        ? `Appen är inte öppen hos användaren just nu. Öppna den bredvid chatten: desktop open ${link}`
        : `Appen är inte öppen hos användaren just nu. Ge användaren länken så att de kan öppna den i webbläsaren: ${link}`,
    saved.hasSource ? "" : "Skriptet följde inte med: skicka source nästa gång, så kan bilden ändras senare.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The diagram type, from what the script draws (as visa.py guesses it). */
function guessKind(source: string): string {
  if (source.includes("decision_table(")) return "beslutskarta";
  if (source.includes(".steps(")) return "stegflode";
  if (source.includes(".box(")) return "systemkarta";
  return "";
}

async function callTool(env: Env, url: URL, user: User, name: string, args: Record<string, unknown>): Promise<string> {
  switch (name) {
    case "show_diagram":
      return shownText(url, await saveDrawing(env, user, args));
    case "get_drawing_guide": {
      const kind = text(args.kind);
      if (!KINDS.includes(kind)) throw new Refused(`kind: välj en av ${KINDS.join(", ")}.`);
      return drawingGuide(kind);
    }
    case "draw_diagram": {
      const source = typeof args.source === "string" ? args.source : "";
      if (!source.trim()) throw new Refused("source: skicka Python-skriptet som ritar bilden.");
      if (source.length > MAX_SOURCE) throw new Refused(`source: larger than ${MAX_SOURCE / 1000} kB.`);
      const result = await draw(env, source);
      const printed = (output: string) => (output ? `\n\nSkriptets utskrift:\n${output}` : "");
      if (!result.ok) throw new Refused(result.reason + printed(result.output));
      const { drawing } = result;
      const warnings = drawing.problems.length - drawing.errors;
      const check = drawing.problems.length
        ? `Kontroll: ${drawing.errors} fel, ${warnings} varningar.\n${drawing.problems.map((p) => `  ${p}`).join("\n")}`
        : "Kontroll: inga problem hittade.";
      if (drawing.errors) throw new Refused(`Bilden visades inte: rätta felen i skriptet och rita igen.\n${check}`);
      if (args.show === false) return `Bilden visades inte (show: false).\n${check}`;
      const kind = text(args.kind) || guessKind(source);
      const saved = await saveDrawing(env, user, { ...args, kind, svg: drawing.svg, source });
      return `${shownText(url, saved)}\n${check}${warnings ? " Rätta varningarna om det går utan att bilden blir sämre." : ""}`;
    }
    case "list_diagrams": {
      const diagrams = await listDiagrams(env, user);
      if (!diagrams.length) return "Inga bilder än.";
      return diagrams
        .map(
          (d) =>
            `${d.name} — ${d.title}${d.kind ? ` (${d.kind})` : ""} · ${d.versions} version${d.versions === 1 ? "" : "er"} · ändrad ${d.updated_at} · ${linkOf(url, `/d/${d.name}`)}`,
        )
        .join("\n");
    }
    case "get_diagram": {
      const diagram = await diagramOf(env, user, slug(text(args.name)));
      if (!diagram) throw new Refused(`Ingen bild heter "${text(args.name)}". list_diagrams visar vilka som finns.`);
      const n = typeof args.version === "number" ? Math.trunc(args.version) : diagram.versions;
      const row = await env.DB.prepare(
        "SELECT svg, source, note, width, height, created_at, edits FROM versions WHERE diagram_id = ?1 AND n = ?2",
      )
        .bind(diagram.id, n)
        .first<{ svg: string; source: string | null; note: string | null; width: number | null; height: number | null; created_at: string; edits: string | null }>();
      const edits = editsOf(row?.edits ?? null);
      const changed = edits.length
        ? [
            "Användaren har själv skrivit om dessa texter i appen, efter att skriptet ritade bilden. " +
              "För in texterna ordagrant i skriptet innan du ritar om, annars försvinner deras ändringar:",
            ...edits.map(
              (e) =>
                e.id.startsWith("text-")
                  ? `- ${e.label || e.id}: lyder nu ${JSON.stringify(e.body)}`
                  : `- ${e.label || e.id}: rubrik ${JSON.stringify(e.title)}, text ${JSON.stringify(e.body)}`,
            ),
            "",
          ].join("\n")
        : "";
      if (!row) throw new Refused(`Bilden har ingen version ${n} (den har ${diagram.versions}).`);
      return [
        `${diagram.name} — ${diagram.title}${diagram.kind ? ` (${diagram.kind})` : ""}`,
        `Version ${n} av ${diagram.versions}, ritad ${row.created_at}${row.width ? `, ${row.width} × ${row.height} px` : ""}${row.note ? `. ${row.note}` : ""}`,
        `Länk: ${linkOf(url, `/d/${diagram.name}`)}`,
        "",
        changed,
        row.source ? `Skriptet (Python):\n\n${row.source}` : "Inget skript är sparat för den här versionen.",
        args.include_svg === true ? `\nSVG:\n\n${row.svg}` : "",
      ].join("\n");
    }
    case "delete_diagram": {
      const removed = await deleteDiagram(env, user, slug(text(args.name)));
      if (!removed) throw new Refused(`Ingen bild heter "${text(args.name)}".`);
      return `Borttagen: ${slug(text(args.name))}.`;
    }
    default:
      throw new Refused(`unknown tool ${name}`);
  }
}

/** What each tool does, as MCP clients read it to decide when to ask the
 *  person first (Claude, Codex, Copilot). Vesence uses manifest.json. */
const ANNOTATIONS: Record<string, Record<string, unknown>> = {
  show_diagram: { title: "Visa en bild", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  get_drawing_guide: { title: "Hämta ritreglerna", readOnlyHint: true, openWorldHint: false },
  draw_diagram: { title: "Rita och visa en bild", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  list_diagrams: { title: "Lista bilderna", readOnlyHint: true, openWorldHint: false },
  get_diagram: { title: "Hämta en bild", readOnlyHint: true, openWorldHint: false },
  delete_diagram: { title: "Ta bort en bild", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

/** draw_diagram needs the sandbox, which only standalone mode has; the guide
 *  is for drawing with it. In Vesence the skill does both. */
const SANDBOX_TOOLS = ["draw_diagram", "get_drawing_guide"];
const toolsOf = (env: Env) =>
  TOOLS.filter((t) => env.LOADER || !SANDBOX_TOOLS.includes(t.name)).map((t) => ({ ...t, annotations: ANNOTATIONS[t.name] }));

/** Told to every MCP client when it connects (standalone mode), so that an
 *  assistant without the flodesschema skill still knows the routine. */
const INSTRUCTIONS = [
  "Flödesschema visar flödesscheman, systemkartor, stegflöden och beslutskartor i ett fönster bredvid chatten.",
  "Rita med draw_diagram: skicka ett Python-skript som använder flowchart.py (from flowchart import Diagram ... d.save(\"namn.svg\")).",
  "Har du inte skillen flodesschema: hämta get_drawing_guide för bildtypen innan du skriver ditt första skript.",
  "Finns FEL i kontrollen visas bilden inte: rätta och rita igen. show: false kör bara kontrollen.",
  "Ska en bild ändras: hämta den först med get_diagram, utgå från dess skript och för in texterna användaren själv har skrivit om, ordagrant. Rita sedan igen med samma name.",
  "Ta bara bort bilder när användaren ber om det. Har användaren skillen flodesschema, följ den: den beskriver stilen och arbetsgången.",
].join(" ");

async function mcp(request: Request, env: Env, url: URL, user: User): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const rpc = (await request.json()) as {
    id?: number | string;
    method: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
  };
  if (rpc.id === undefined) return new Response(null, { status: 202 }); // notification
  const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: rpc.id, result });
  switch (rpc.method) {
    case "initialize":
      return reply({
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "flodesschema", title: "Flödesschema", version: "1.0.0" },
        ...(env.LOADER ? { instructions: INSTRUCTIONS } : {}),
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: toolsOf(env) });
    case "tools/call": {
      const tool = rpc.params?.name ?? "";
      if (!toolsOf(env).some((t) => t.name === tool))
        return Response.json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32602, message: "unknown tool" } });
      try {
        const result = await callTool(env, url, user, tool, rpc.params?.arguments ?? {});
        return reply({ content: [{ type: "text", text: result }] });
      } catch (error) {
        if (!(error instanceof Refused)) console.error(error);
        const message = error instanceof Refused ? error.message : "Something went wrong in the app. Try again.";
        return reply({ content: [{ type: "text", text: message }], isError: true });
      }
    }
    default:
      return Response.json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "method not found" } });
  }
}
