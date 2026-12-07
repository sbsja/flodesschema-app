// Flödesschema for Claude Code on your own computer, started on demand.
//
// Claude Code runs this as a local (stdio) MCP server in every chat. It makes
// sure the app is running (it starts `npm run dev:standalone`, and the test
// sign-in `npm run mock-entra`, in the background when they are not), then
// passes the chat's MCP messages on to http://localhost:8787/mcp with the
// local key from .env.standalone (LOCAL_MCP_TOKEN). The app keeps running
// after the chat ends, so the next chat finds it ready.
//
//   claude mcp add --scope user flodesschema -- node "<this folder>/mcp-local.mjs"
//
// Logs: %LOCALAPPDATA%\Flodesschema (Windows) or ~/.cache/flodesschema.
import { spawn } from "node:child_process";
import { mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOG_DIR = process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, "Flodesschema")
  : join(homedir(), ".cache", "flodesschema");
const settings = readEnv(join(APP_DIR, ".env.standalone"));
const APP_URL = (settings.APP_URL || "http://localhost:8787").replace(/\/+$/, "");
const MCP_URL = `${APP_URL}/mcp`;
const AUTHORITY = settings.ENTRA_AUTHORITY ? new URL(settings.ENTRA_AUTHORITY).origin : null;
const STARTUP_MS = 90_000;

function readEnv(path) {
  const out = {};
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

const log = (text) => process.stderr.write(`[flodesschema] ${text}\n`);

async function answers(url) {
  try {
    await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

function start(script, logName) {
  mkdirSync(LOG_DIR, { recursive: true });
  const out = openSync(join(LOG_DIR, logName), "a");
  const windows = process.platform === "win32";
  const child = spawn(windows ? "cmd.exe" : "npm", windows ? ["/d", "/c", `npm.cmd run ${script}`] : ["run", script], {
    cwd: APP_DIR,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  log(`started npm run ${script} (log: ${join(LOG_DIR, logName)})`);
}

// One start at a time, shared by all requests of this chat.
let starting = null;
function ensureRunning() {
  starting ??= (async () => {
    if (AUTHORITY && !(await answers(AUTHORITY))) start("mock-entra", "testinloggning.log");
    if (await answers(APP_URL)) return;
    start("dev:standalone", "app.log");
    const until = Date.now() + STARTUP_MS;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1000));
      if (await answers(APP_URL)) return;
    }
    throw new Error(`appen svarar inte på ${APP_URL} (se ${join(LOG_DIR, "app.log")})`);
  })().finally(() => {
    starting = null;
  });
  return starting;
}

let sessionId = null;

async function forward(message) {
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (settings.LOCAL_MCP_TOKEN) headers.Authorization = `Bearer ${settings.LOCAL_MCP_TOKEN}`;
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  const send = () => fetch(MCP_URL, { method: "POST", headers, body: JSON.stringify(message) });
  let res;
  try {
    res = await send();
  } catch {
    await ensureRunning(); // the app stopped: start it again and retry once
    res = await send();
  }
  sessionId = res.headers.get("mcp-session-id") ?? sessionId;
  if (res.status === 401) {
    throw new Error("appen nekade nyckeln: kontrollera LOCAL_MCP_TOKEN och LOCAL_MCP_USER i .env.standalone och starta om appen");
  }
  const text = await res.text();
  if (!text.trim()) return [];
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    return text
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5)));
  }
  if (!res.ok && !text.trim().startsWith("{")) throw new Error(`appen svarade ${res.status}: ${text.slice(0, 200)}`);
  const body = JSON.parse(text);
  return Array.isArray(body) ? body : [body];
}

const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

// The app's answer to `initialize`, saved so that a chat can connect at once
// while the app is still starting (Claude Code waits about 30 s for that).
const HELLO = join(LOG_DIR, "initialize.json");
function savedHello() {
  try {
    return JSON.parse(readFileSync(HELLO, "utf8"));
  } catch {
    return {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "flodesschema", title: "Flödesschema", version: "1.0.0" },
    };
  }
}
function saveHello(result) {
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    writeFileSync(HELLO, JSON.stringify(result));
  } catch {}
}

async function handle(message, { quiet = false } = {}) {
  try {
    for (const reply of await forward(message)) {
      if (message.method === "initialize" && reply.result) saveHello(reply.result);
      if (!quiet) write(reply);
    }
  } catch (error) {
    log(error.message);
    if (!quiet && message.id !== undefined) {
      write({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: `Flödesschema: ${error.message}` } });
    }
  }
}

// Messages are handled in order, so answers come back in the order asked.
const ready = ensureRunning().then(
  () => true,
  (error) => (log(error.message), false),
);
let queue = ready;
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  if (message.method === "initialize") {
    const prior = queue;
    queue = (async () => {
      const up = await Promise.race([ready, new Promise((r) => setTimeout(() => r(false), 3000))]);
      if (up) return handle(message);
      write({ jsonrpc: "2.0", id: message.id, result: savedHello() }); // the app is still starting
      await prior;
      await ready;
      await handle(message, { quiet: true }); // let the app see the handshake too
    })();
    return;
  }
  queue = queue.then(() => handle(message));
});
process.stdin.on("end", () => queue.then(() => process.exit(0)));
