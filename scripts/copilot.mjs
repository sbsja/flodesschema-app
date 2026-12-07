#!/usr/bin/env node
// Microsoft 365 Copilot: what Copilot needs to use Flödesschema as an agent.
//
//   node scripts/copilot.mjs client  --url https://flodesschema.example.se
//       Registers Copilot as a client of the app's sign-in and prints what to
//       enter in the Teams Developer Portal (OAuth client registration).
//
//   node scripts/copilot.mjs package --url https://flodesschema.example.se --auth <registration ID>
//       Builds the agent package, copilot/build/flodesschema-copilot.zip, from
//       copilot/appPackage, for upload in Teams or the Microsoft 365 admin center.
//
// See "Microsoft 365 Copilot" in README.md.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";

const TEAMS_REDIRECT = "https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect";
const ROOT = new URL("../", import.meta.url);
const SOURCE = new URL("copilot/appPackage/", ROOT);
const BUILD = new URL("copilot/build/", ROOT);

const [command, ...rest] = process.argv.slice(2);
const args = {};
for (let i = 0; i < rest.length; i += 2) {
  if (!rest[i].startsWith("--")) fail(`Okänt argument: ${rest[i]}`);
  args[rest[i].slice(2)] = rest[i + 1] ?? "";
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** The app's address, as in APP_URL: https, no path. A local test address
 *  (http://localhost) is accepted only where noted. */
function appUrl({ local = false } = {}) {
  if (!args.url) fail("Ange appens adress: --url https://… (samma som APP_URL).");
  let url;
  try {
    url = new URL(args.url);
  } catch {
    fail(`Inte en adress: ${args.url}`);
  }
  const isLocal = local && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !isLocal) fail("Copilot når bara appen över https.");
  if (url.pathname !== "/" || url.search) fail("Ange bara adressen, utan sökväg: https://flodesschema.example.se");
  return url.origin;
}

async function client() {
  const origin = appUrl({ local: true });
  const metadata = await fetch(`${origin}/.well-known/oauth-authorization-server`).then((r) => {
    if (!r.ok) fail(`Hittar inte appens inloggning på ${origin} (svar ${r.status}). Är appen publicerad i fristående läge?`);
    return r.json();
  });
  const response = await fetch(metadata.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Microsoft 365 Copilot",
      redirect_uris: [TEAMS_REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      // No token_endpoint_auth_method: the client gets a secret and may send
      // it either in the body or as Basic auth, whichever Copilot uses.
    }),
  });
  const registered = await response.json();
  if (!response.ok || !registered.client_secret) fail(`Registreringen misslyckades: ${JSON.stringify(registered)}`);
  console.log(`Copilot är registrerad som klient hos ${origin}.
Fyll i detta i Teams Developer Portal, under Tools > OAuth client registration > New:

  Base URL:                 ${origin}/mcp
  Restrict usage by app:    Any Teams app
  Client ID:                ${registered.client_id}
  Client secret:            ${registered.client_secret}
  Authorization endpoint:   ${metadata.authorization_endpoint}
  Token endpoint:           ${metadata.token_endpoint}
  Refresh endpoint:         ${metadata.token_endpoint}
  Scope:                    diagrams
  PKCE:                     på (Enable Proof Key for Code Exchange)

Hemligheten visas bara nu. Spara registreringen och kopiera dess
"OAuth client registration ID". Bygg sedan paketet:

  npm run copilot -- package --url ${origin} --auth <OAuth client registration ID>`);
}

/** A stable app ID for this address, so that a new package updates the agent. */
function appId(origin) {
  const h = createHash("sha256").update(`flodesschema-copilot:${origin}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A ZIP file with the files stored as they are (no compression needed). */
function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names in UTF-8
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt32LE(0, 10); // time and date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

function pkg() {
  const origin = appUrl();
  const auth = args.auth?.trim();
  if (!auth) fail("Ange registreringens ID från Teams Developer Portal: --auth <OAuth client registration ID>. Se README.");
  const values = { APP_URL: origin, APP_HOST: new URL(origin).host, APP_ID: args.id || appId(origin), AUTH_REFERENCE_ID: auth };
  const files = [];
  for (const name of readdirSync(SOURCE).sort()) {
    let data = readFileSync(new URL(name, SOURCE));
    if (name.endsWith(".json")) {
      const text = data.toString("utf8").replace(/\{\{(\w+)\}\}/g, (_, key) => {
        if (!(key in values)) fail(`${name}: okänd platshållare {{${key}}}`);
        return values[key];
      });
      JSON.parse(text); // still valid JSON
      data = Buffer.from(text, "utf8");
    }
    files.push([name, data]);
  }
  check(Object.fromEntries(files.map(([name, data]) => [name, data])));
  mkdirSync(BUILD, { recursive: true });
  const out = new URL("flodesschema-copilot.zip", BUILD);
  writeFileSync(out, zip(files));
  console.log(`Paketet är klart: copilot/build/flodesschema-copilot.zip
  App-ID:  ${values.APP_ID}
  Server:  ${origin}/mcp
Ladda upp det i Teams (Appar > Hantera dina appar > Ladda upp en app) eller i Microsoft 365 admin center. Se README.`);
}

/** The limits Microsoft documents, checked before upload rather than after. */
function check(files) {
  const json = (name) => JSON.parse(files[name].toString("utf8"));
  const manifest = json("manifest.json");
  const agent = json(manifest.copilotAgents.declarativeAgents[0].file);
  const plugin = json(agent.actions[0].file);
  const problems = [];
  const max = (what, value, limit) => value.length > limit && problems.push(`${what}: ${value.length} tecken, högst ${limit}.`);
  max("Agentens name", agent.name, 100);
  max("Agentens description", agent.description, 1000);
  max("Agentens instructions", agent.instructions, 8000);
  max("name.short", manifest.name.short, 30);
  max("description.short", manifest.description.short, 80);
  max("description.full", manifest.description.full, 4000);
  max("name_for_human", plugin.name_for_human, 20);
  max("description_for_human", plugin.description_for_human, 100);
  max("description_for_model", plugin.description_for_model, 2048);
  if ((agent.conversation_starters ?? []).length > 6) problems.push("Högst sex conversation_starters.");
  for (const icon of Object.values(manifest.icons)) if (!files[icon]) problems.push(`Ikonen ${icon} saknas.`);
  if (problems.length) fail(`Paketet byggdes inte:\n  ${problems.join("\n  ")}`);
}

if (command === "client") await client();
else if (command === "package") pkg();
else fail("Använd: node scripts/copilot.mjs client --url <APP_URL>\n   eller: node scripts/copilot.mjs package --url <APP_URL> --auth <OAuth client registration ID>");
