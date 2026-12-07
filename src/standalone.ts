// Standalone mode: the app on its own address, outside Vesence, so that
// Claude, Codex and Microsoft 365 Copilot can reach it.
//
// Vesence signs people in and forwards each request with who they are. Here
// the app does it itself, with Microsoft Entra ID (the organization's work
// accounts):
//
// - The viewer: a signed session cookie, set after signing in with Microsoft.
// - The MCP endpoint (/mcp): OAuth 2.1, as MCP clients expect. This Worker is
//   the authorization server (@cloudflare/workers-oauth-provider). Its
//   /authorize page asks the person to allow the client, then sends them to
//   Microsoft to sign in, and the client gets a token for this app only.
//
// Standalone mode is on when APP_URL is set (see wrangler.standalone.jsonc).
// Without it the Worker runs exactly as before, for Vesence.

import {
  AuthorizationError,
  CimdFetchError,
  OAuthProvider,
  authorizationErrorRedirect,
  type ConsentDescription,
  type OAuthHelpers,
  type OAuthProviderOptions,
} from "@cloudflare/workers-oauth-provider";

export interface StandaloneEnv {
  ASSETS: Fetcher;
  /** The app's public address, e.g. https://flodesschema.example.workers.dev. Turns standalone mode on. */
  APP_URL?: string;
  /** The organization's Entra tenant ID (a GUID). Only its accounts can sign in. */
  ENTRA_TENANT_ID?: string;
  /** The app registration's application (client) ID. */
  ENTRA_CLIENT_ID?: string;
  /** Secret: the app registration's client secret. */
  ENTRA_CLIENT_SECRET?: string;
  /** Only for local testing against scripts/mock-entra.mjs. Default: Microsoft's sign-in. */
  ENTRA_AUTHORITY?: string;
  /** Secret: at least 32 random characters; signs the session cookies. */
  SESSION_SECRET?: string;
  /**
   * Only on your own computer (APP_URL on localhost): a key of at least 32
   * characters that lets an MCP client reach /mcp without the OAuth sign-in,
   * sent as "Authorization: Bearer <key>". Never set it for a published app.
   */
  LOCAL_MCP_TOKEN?: string;
  /** The user id the local key acts as, e.g. the test person you sign in as in the browser. */
  LOCAL_MCP_USER?: string;
  /** That person's name. */
  LOCAL_MCP_NAME?: string;
  /** Grants, tokens and registered clients of the authorization server. */
  OAUTH_KV?: KVNamespace;
  /** Set by OAuthProvider for its default handler. */
  OAUTH_PROVIDER?: OAuthHelpers;
}

/** Who is signed in. */
export interface Person {
  id: string;
  name: string;
}

export interface AppRoutes<E> {
  /** The viewer's own routes: /api/*, /ws, /d/*, and the static files. */
  app(request: Request, env: E, url: URL, person: Person): Promise<Response>;
  /** The MCP endpoint, called for a person the token was issued to. */
  mcp(request: Request, env: E, url: URL, person: Person): Promise<Response>;
}

// ---------------------------------------------------------------- settings
interface Settings {
  origin: string;
  tenant: string;
  clientId: string;
  clientSecret: string;
  authority: string;
  secret: string;
}

class Misconfigured extends Error {}

function settingsOf(env: StandaloneEnv): Settings {
  const missing = (
    ["APP_URL", "ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_CLIENT_SECRET", "SESSION_SECRET"] as const
  ).filter((key) => !env[key]?.trim());
  if (missing.length) throw new Misconfigured(`missing ${missing.join(", ")}`);
  if (!env.OAUTH_KV) throw new Misconfigured("missing the OAUTH_KV binding");
  if (env.SESSION_SECRET!.length < 32) throw new Misconfigured("SESSION_SECRET must be at least 32 characters");
  const tenant = env.ENTRA_TENANT_ID!.trim();
  if (!/^[0-9a-f-]{36}$/i.test(tenant)) throw new Misconfigured("ENTRA_TENANT_ID must be the tenant's GUID");
  return {
    origin: new URL(env.APP_URL!).origin,
    tenant: tenant.toLowerCase(),
    clientId: env.ENTRA_CLIENT_ID!.trim(),
    clientSecret: env.ENTRA_CLIENT_SECRET!,
    authority: (env.ENTRA_AUTHORITY?.trim() || `https://login.microsoftonline.com/${tenant}`).replace(/\/+$/, ""),
    secret: env.SESSION_SECRET!,
  };
}

// ------------------------------------------------------------ entry point
let provider: { origin: string; handler: OAuthProvider<StandaloneEnv> } | null = null;

export async function standalone<E extends StandaloneEnv>(
  request: Request,
  env: E,
  ctx: ExecutionContext,
  routes: AppRoutes<E>,
): Promise<Response> {
  let settings: Settings;
  try {
    settings = settingsOf(env);
  } catch (error) {
    if (!(error instanceof Misconfigured)) throw error;
    console.error(`Standalone mode is not configured: ${error.message}`);
    return page("Appen är inte färdiginställd", "<p>Den som driver appen behöver slutföra inställningarna. Se README.</p>", 500);
  }
  if (provider?.origin !== settings.origin) {
    provider = { origin: settings.origin, handler: new OAuthProvider<StandaloneEnv>(optionsOf(settings, routes)) };
  }
  const url = new URL(request.url);
  // On your own computer, Claude Code can use a fixed key instead of the sign-in:
  // the Claude desktop app does not open a sign-in page on an http:// address.
  const local = localPerson(request, env, settings, url);
  if (local) return routes.mcp(request, env, url, local);
  // RFC 9728 metadata for /mcp is served at /.well-known/oauth-protected-resource/mcp.
  // Microsoft 365 Copilot looks for it at the root, so answer there the same.
  if (url.pathname === "/.well-known/oauth-protected-resource") {
    url.pathname += "/mcp";
    request = new Request(url, request);
  }
  return provider.handler.fetch(request, env, ctx);
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The person a request to /mcp acts as with the local key (LOCAL_MCP_TOKEN), or null. */
function localPerson(request: Request, env: StandaloneEnv, settings: Settings, url: URL): Person | null {
  const key = env.LOCAL_MCP_TOKEN?.trim();
  const id = env.LOCAL_MCP_USER?.trim();
  if (!key || key.length < 32 || !id) return null;
  if (url.pathname !== "/mcp" || !LOOPBACK.has(new URL(settings.origin).hostname)) return null;
  if (!LOOPBACK.has(url.hostname)) return null;
  const sent = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (!sameText(sent, key)) return null;
  return { id, name: env.LOCAL_MCP_NAME?.trim() || "Lokal användare" };
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function optionsOf<E extends StandaloneEnv>(settings: Settings, routes: AppRoutes<E>): OAuthProviderOptions<StandaloneEnv> {
  const { origin } = settings;
  return {
    apiRoute: "/mcp",
    apiHandler: {
      async fetch(request, env, ctx) {
        const props = (ctx as unknown as { props?: Partial<Person> }).props;
        if (!props?.id) return new Response("unauthorized", { status: 401 });
        return routes.mcp(request, env as E, new URL(request.url), { id: props.id, name: props.name || "Okänd" });
      },
    },
    defaultHandler: {
      fetch: (request, env) => site(request, env as E, settings, routes),
    },
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    // MCP clients register themselves (Dynamic Client Registration): Claude,
    // Codex and Microsoft 365 Copilot all can. Client ID Metadata Documents
    // would also need the global_fetch_strictly_public flag, which would stop
    // the sign-in from reaching a local test login, so they stay off for now.
    clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: ["diagrams"],
    resourceMetadata: {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      resource_name: "Flödesschema",
    },
  };
}

// ------------------------------------------------------------------ routes
const PAGES = /^\/(index\.html)?$|^\/d(\/|$)/;

async function site<E extends StandaloneEnv>(
  request: Request,
  env: E,
  settings: Settings,
  routes: AppRoutes<E>,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const oauth = env.OAUTH_PROVIDER!;
  try {
    if (path === "/authorize") return request.method === "POST" ? approve(request, oauth, settings) : authorize(request, oauth);
    if (path === "/auth/login") return signIn(url, settings);
    if (path === "/auth/callback") return callback(request, url, oauth, settings);
    if (path === "/auth/logout") return signOut();

    const viewer = path === "/ws" || path.startsWith("/api/") || PAGES.test(path);
    if (!viewer) return env.ASSETS.fetch(request); // the scripts, styles and icons
    const person = await sessionOf(request, settings);
    if (!person) {
      if (PAGES.test(path)) return redirect(`/auth/login?to=${encodeURIComponent(path)}`);
      return Response.json({ error: "Logga in igen." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    // The session cookie is SameSite=Lax; refuse what another site's page sends.
    const from = request.headers.get("Origin");
    if (from && from !== settings.origin && (path === "/ws" || request.method !== "GET"))
      return new Response("forbidden", { status: 403 });
    return routes.app(request, env, url, person);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      if (error.redirectTo) return redirect(error.redirectTo);
      return page("Det gick inte att logga in", `<p>${escape(error.description)}</p><p>Börja om från appen du ansluter.</p>`, 400);
    }
    if (error instanceof CimdFetchError)
      return page("Det gick inte att logga in", "<p>Appen som vill ansluta gick inte att kontrollera.</p>", 400);
    if (error instanceof SignInFailed) return page("Det gick inte att logga in", `<p>${escape(error.message)}</p>`, 400);
    throw error;
  }
}

// ------------------------------------------------- MCP clients: consent
async function authorize(request: Request, oauth: OAuthHelpers): Promise<Response> {
  const authRequest = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  consent.headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(consentPage(details, consent.handle), { headers: consent.headers });
}

async function approve(request: Request, oauth: OAuthHelpers, settings: Settings): Promise<Response> {
  const form = await request.formData();
  const handle = String(form.get("handle") ?? "");
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const verifier = randomToken();
  const nonce = randomToken();
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { verifier, nonce },
    headers: approved.headers,
  });
  headers.set("Location", await microsoftSignIn(settings, { state, nonce, verifier }));
  return new Response(null, { status: 302, headers });
}

function consentPage(details: ConsentDescription, handle: string): string {
  const name = escape(details.clientName);
  const who = details.clientDomain
    ? `Den kommer från <strong>${escape(details.clientDomain)}</strong>.`
    : "Den har själv uppgett sitt namn, så det är inte kontrollerat.";
  const local = details.redirectIsLoopback
    ? "<p class=\"warn\"><strong>Åtkomsten skickas till ett program på din dator.</strong> Fortsätt bara om du nyss började ansluta det.</p>"
    : "";
  return html(
    `Tillåt ${name}?`,
    `<h1>Ska ${name} få använda Flödesschema?</h1>
<p>${who} Åtkomsten skickas till <strong>${escape(details.redirectHost)}</strong>.</p>
${local}
<p>Den kan då visa, lista och hämta dina bilder i Flödesschema, och ta bort en bild när du godkänner det. Du loggar in med ditt Microsoft-konto i nästa steg.</p>
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <p class="buttons"><button name="decision" value="approve" class="primary">Tillåt</button>
  <button name="decision" value="deny">Avbryt</button></p>
</form>`,
  );
}

// --------------------------------------------------- Microsoft sign-in
interface LoginState {
  state: string;
  nonce: string;
  verifier: string;
  to: string;
  exp: number;
}

class SignInFailed extends Error {}

const LOGIN_COOKIE = "__Host-flodesschema-login";
const SESSION_COOKIE = "__Host-flodesschema";
const SESSION_SECONDS = 12 * 60 * 60;

/** The viewer's sign-in: off to Microsoft, back at /auth/callback. */
async function signIn(url: URL, settings: Settings): Promise<Response> {
  const wanted = url.searchParams.get("to") ?? "/";
  const to = PAGES.test(wanted) ? wanted : "/"; // only the app's own pages
  const login: LoginState = {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(),
    to,
    exp: Date.now() + 10 * 60 * 1000,
  };
  const headers = new Headers({ Location: await microsoftSignIn(settings, login), "Cache-Control": "no-store" });
  headers.append("Set-Cookie", cookie(LOGIN_COOKIE, await sign(login, settings.secret), 600));
  return new Response(null, { status: 302, headers });
}

async function microsoftSignIn(settings: Settings, at: { state: string; nonce: string; verifier: string }) {
  const target = new URL(`${settings.authority}/oauth2/v2.0/authorize`);
  target.search = new URLSearchParams({
    client_id: settings.clientId,
    response_type: "code",
    response_mode: "query",
    redirect_uri: `${settings.origin}/auth/callback`,
    scope: "openid profile",
    state: at.state,
    nonce: at.nonce,
    code_challenge: await s256(at.verifier),
    code_challenge_method: "S256",
  }).toString();
  return target.toString();
}

/** Back from Microsoft: either the viewer's sign-in or an MCP client's. */
async function callback(request: Request, url: URL, oauth: OAuthHelpers, settings: Settings): Promise<Response> {
  const state = url.searchParams.get("state") ?? "";
  const login = await unsign<LoginState>(cookieOf(request, LOGIN_COOKIE), settings.secret);

  if (login && state && login.state === state && login.exp > Date.now()) {
    const headers = new Headers({ "Cache-Control": "no-store" });
    headers.append("Set-Cookie", cookie(LOGIN_COOKIE, "", 0));
    if (url.searchParams.get("error")) {
      return page("Du loggades inte in", "<p>Inloggningen avbröts. <a href=\"/auth/login\">Försök igen</a>.</p>", 200, headers);
    }
    const person = await redeem(url, settings, login);
    headers.append("Set-Cookie", await sessionCookie(person, settings));
    headers.set("Location", login.to);
    return new Response(null, { status: 302, headers });
  }

  const resumed = await oauth.finishUpstream<{ verifier: string; nonce: string }>(request);
  if (url.searchParams.get("error")) {
    resumed.headers.set("Location", authorizationErrorRedirect(resumed.request, "access_denied"));
    return new Response(null, { status: 302, headers: resumed.headers });
  }
  const person = await redeem(url, settings, resumed.data);
  const { redirectTo } = await oauth.completeAuthorization({
    request: resumed.request,
    userId: person.id,
    metadata: { name: person.name },
    scope: resumed.request.scope,
    props: person,
  });
  // Signed in to the viewer as well, so its link opens without a second sign-in.
  resumed.headers.append("Set-Cookie", await sessionCookie(person, settings));
  resumed.headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers: resumed.headers });
}

/** Exchanges Microsoft's code for the ID token and reads who signed in. The
 *  token comes straight from Microsoft over TLS, authenticated with the
 *  client secret, so its claims are checked rather than its signature
 *  (OpenID Connect Core 3.1.3.7). */
async function redeem(url: URL, settings: Settings, at: { verifier: string; nonce: string }): Promise<Person> {
  const code = url.searchParams.get("code");
  if (!code) throw new SignInFailed("Microsoft skickade ingen inloggning tillbaka.");
  const response = await fetch(`${settings.authority}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: `${settings.origin}/auth/callback`,
      code_verifier: at.verifier,
      scope: "openid profile",
    }),
  });
  const body = (await response.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
  if (!response.ok || !body.id_token) {
    console.error("Entra token exchange failed", response.status, body.error, body.error_description);
    throw new SignInFailed("Inloggningen hos Microsoft kunde inte slutföras. Försök igen.");
  }
  const claims = claimsOf(body.id_token);
  const now = Date.now() / 1000;
  const problems = [
    claims.iss !== `${settings.authority.replace(/\/[^/]+$/, "")}/${settings.tenant}/v2.0` && "issuer",
    claims.aud !== settings.clientId && "audience",
    String(claims.tid ?? "").toLowerCase() !== settings.tenant && "tenant",
    !(typeof claims.exp === "number" && claims.exp > now - 300) && "expired",
    claims.nonce !== at.nonce && "nonce",
    !claims.oid && "oid",
  ].filter(Boolean);
  if (problems.length) {
    console.error("Entra ID token rejected:", problems.join(", "));
    throw new SignInFailed("Inloggningen godtogs inte. Logga in med ett konto i din organisation.");
  }
  const name = String(claims.name || claims.preferred_username || "Okänd").slice(0, 120);
  // No ":" in it: the OAuth library uses that as a separator in its storage keys.
  return { id: `entra.${settings.tenant}.${String(claims.oid).toLowerCase()}`, name };
}

function claimsOf(token: string): Record<string, unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64Url(token.split(".")[1] ?? "")));
  } catch {
    throw new SignInFailed("Microsoft skickade en inloggning som inte gick att läsa.");
  }
}

function signOut(): Response {
  const headers = new Headers();
  headers.append("Set-Cookie", cookie(SESSION_COOKIE, "", 0));
  return page("Du är utloggad", "<p>Du är utloggad från Flödesschema. <a href=\"/\">Logga in igen</a>.</p>", 200, headers);
}

// ------------------------------------------------------------- sessions
async function sessionCookie(person: Person, settings: Settings) {
  const value = await sign({ ...person, exp: Date.now() + SESSION_SECONDS * 1000 }, settings.secret);
  return cookie(SESSION_COOKIE, value, SESSION_SECONDS);
}

async function sessionOf(request: Request, settings: Settings): Promise<Person | null> {
  const session = await unsign<Person & { exp: number }>(cookieOf(request, SESSION_COOKIE), settings.secret);
  return session && session.exp > Date.now() && session.id ? { id: session.id, name: session.name } : null;
}

function cookie(name: string, value: string, maxAge: number) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function cookieOf(request: Request, name: string): string {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

// ---------------------------------------------------------------- crypto
async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function sign(value: unknown, secret: string): Promise<string> {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

async function unsign<T>(token: string, secret: string): Promise<T | null> {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  try {
    const ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64Url(signature),
      new TextEncoder().encode(body),
    );
    return ok ? (JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as T) : null;
  } catch {
    return null;
  }
}

async function s256(verifier: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

function randomToken() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function toBase64Url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string) {
  const text = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4));
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

// ----------------------------------------------------------------- pages
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

function page(title: string, body: string, status = 200, headers = new Headers()) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'");
  return new Response(html(title, `<h1>${escape(title)}</h1>${body}`), { status, headers });
}

/** A small page in the app's own look. Callers escape what they put in it. */
function html(title: string, body: string) {
  return `<!doctype html>
<html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Flödesschema</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f3ef;
    font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1f1f1d; }
  main { max-width: 30rem; margin: 1.5rem; padding: 1.75rem 2rem; background: #fff; border: 1px solid #e3e1da; border-radius: 12px; }
  h1 { font-size: 1.25rem; margin: 0 0 .75rem; }
  .warn { background: #fbf0dc; border-radius: 8px; padding: .6rem .8rem; }
  .buttons { display: flex; gap: .5rem; margin-top: 1.25rem; }
  button { font: inherit; padding: .45rem 1rem; border-radius: 8px; border: 1px solid #d8d6cf; background: #fff; cursor: pointer; }
  button.primary { background: #1f1f1d; border-color: #1f1f1d; color: #fff; }
  a { color: #0f6e56; }
</style></head>
<body><main>${body}</main></body></html>`;
}
