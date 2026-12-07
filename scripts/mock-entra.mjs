// A stand-in for Microsoft's sign-in, for trying standalone mode on your own
// computer without an Entra app registration. Never use it for anything else:
// anyone can "sign in" here as anyone.
//
//   npm run mock-entra        (listens on http://localhost:8788)
//
// Then set ENTRA_AUTHORITY=http://127.0.0.1:8788/<ENTRA_TENANT_ID> in
// .env.standalone (see .env.standalone.example).
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";

const PORT = Number(process.env.MOCK_ENTRA_PORT ?? 8788);
const PEOPLE = {
  anna: { name: "Anna Testsson", oid: "11111111-1111-4111-8111-111111111111", email: "anna@example.test" },
  erik: { name: "Erik Provsson", oid: "22222222-2222-4222-8222-222222222222", email: "erik@example.test" },
};
const codes = new Map(); // code -> what the token endpoint needs to check

const b64url = (value) => Buffer.from(value).toString("base64url");
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Cache-Control": "no-store", ...headers });
  res.end(body);
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const match = url.pathname.match(/^\/([0-9a-f-]{36})\/(oauth2\/v2\.0\/authorize|oauth2\/v2\.0\/token|choose)$/i);
  if (!match) return send(res, 404, "not found");
  const [, tenant, route] = match;
  const p = url.searchParams;

  if (route === "oauth2/v2.0/authorize") {
    for (const key of ["client_id", "redirect_uri", "state", "nonce", "code_challenge"])
      if (!p.get(key)) return send(res, 400, `missing ${key}`);
    if (p.get("code_challenge_method") !== "S256") return send(res, 400, "PKCE S256 required");
    const choose = (who) => `/${tenant}/choose?${new URLSearchParams({ ...Object.fromEntries(p), who })}`;
    const buttons = Object.entries(PEOPLE)
      .map(([who, person]) => `<p><a class="b" href="${escape(choose(who))}">Logga in som ${escape(person.name)}</a></p>`)
      .join("");
    return send(
      res,
      200,
      `<!doctype html><meta charset="utf-8"><title>Test-inloggning</title>
<style>body{font:15px system-ui;max-width:28rem;margin:3rem auto}.b{display:inline-block;padding:.5rem 1rem;border:1px solid #888;border-radius:8px;text-decoration:none;color:#000}</style>
<h1>Test-inloggning (inte Microsoft)</h1><p>Bara för att prova appen lokalt.</p>${buttons}
<p><a href="${escape(choose("cancel"))}">Avbryt</a></p>`,
      { "Content-Type": "text/html; charset=utf-8" },
    );
  }

  if (route === "choose") {
    const back = new URL(p.get("redirect_uri"));
    back.searchParams.set("state", p.get("state"));
    const person = PEOPLE[p.get("who")];
    if (!person) {
      back.searchParams.set("error", "access_denied");
    } else {
      const code = randomBytes(24).toString("base64url");
      codes.set(code, {
        tenant,
        person,
        clientId: p.get("client_id"),
        redirectUri: p.get("redirect_uri"),
        challenge: p.get("code_challenge"),
        nonce: p.get("nonce"),
        expires: Date.now() + 5 * 60 * 1000,
      });
      back.searchParams.set("code", code);
    }
    return send(res, 302, "", { Location: back.toString() });
  }

  // The token endpoint.
  if (req.method !== "POST") return send(res, 405, "");
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const form = new URLSearchParams(raw);
  const grant = codes.get(form.get("code") ?? "");
  codes.delete(form.get("code") ?? "");
  const fail = (description) =>
    send(res, 400, JSON.stringify({ error: "invalid_grant", error_description: description }), {
      "Content-Type": "application/json",
    });
  if (!grant || grant.expires < Date.now() || grant.tenant !== tenant) return fail("unknown or expired code");
  if (form.get("client_id") !== grant.clientId) return fail("client_id mismatch");
  if (!form.get("client_secret")) return fail("client_secret missing");
  if (form.get("redirect_uri") !== grant.redirectUri) return fail("redirect_uri mismatch");
  const verifier = form.get("code_verifier") ?? "";
  if (createHash("sha256").update(verifier).digest("base64url") !== grant.challenge) return fail("PKCE mismatch");

  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: `http://${req.headers.host}/${tenant}/v2.0`,
    aud: grant.clientId,
    tid: tenant,
    oid: grant.person.oid,
    name: grant.person.name,
    preferred_username: grant.person.email,
    nonce: grant.nonce,
    iat: now,
    nbf: now,
    exp: now + 3600,
  };
  const idToken = `${b64url(JSON.stringify({ alg: "none", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}.`;
  send(res, 200, JSON.stringify({ token_type: "Bearer", id_token: idToken, access_token: "mock", expires_in: 3600 }), {
    "Content-Type": "application/json",
  });
}).listen(PORT, "127.0.0.1", () => console.log(`Test sign-in (not Microsoft) on http://localhost:${PORT}`));
