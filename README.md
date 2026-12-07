# Flödesschema

En app för Vesence som visar flödesscheman bredvid chatten. Du skriver till Claude vad du vill se, Claude ritar bilden med skillen `flodesschema` och bilden dyker upp i appen. Ber du om en ändring ritas samma bild om som en ny version.

![Appen med ett stegflöde](docs/app.png)

## Vad som finns här

| Mapp eller fil | Vad det är |
| --- | --- |
| `flodesschema/` | Skillen: `SKILL.md`, `flowchart.py` (ritar), `render.py` (PNG), `visa.py` (skickar bilden till appen) och exempel. |
| `src/index.ts` | Appens Worker: sparar bilder och versioner (D1), säger till öppna fönster när en ny bild kommer (Durable Object med WebSocket) och har Claudes verktyg på `/mcp`. |
| `public/` | Sidan som visar bilderna: lista, zoom och panorering, versioner, nedladdning som PNG, SVG eller Python-skript. |
| `migrations/` | Databasens tabeller. |
| `manifest.json` | Paketet: appen, verktygen (`mcp flodesschema`) och skillen. |
| `wrangler.jsonc` | Workerns inställningar. |
| `src/standalone.ts` | Fristående läge: inloggning med Microsoft och OAuth för `/mcp` (se nedan). |
| `wrangler.standalone.jsonc` | Workerns inställningar i fristående läge. |
| `scripts/mock-entra.mjs` | En låtsasinloggning för att prova fristående läge lokalt. |

## Så hänger det ihop

1. Du ber om en bild i chatten.
2. Claude skriver ett Python-skript med `flowchart.py`, kör det och granskar bilden.
3. `visa.py` skickar SVG:n och skriptet till appen (`mcp flodesschema show_diagram`).
4. Appen sparar bilden som en ny version och visar den direkt i fönstret bredvid chatten.

Varje person ser bara sina egna bilder.

## Köra lokalt

```
npm install
npx wrangler d1 migrations apply DB --local
npx wrangler dev          # http://localhost:8787
```

Skicka en bild till den lokala appen:

```
python3 flodesschema/exempel/stegflode.py /tmp/ut
python3 flodesschema/visa.py /tmp/ut/stegflode.svg --skript flodesschema/exempel/stegflode.py --url http://localhost:8787/mcp
```

## Publicera i Vesence

```
vesence package publish .
vesence package install <ditt-namn>-personal/flodesschema
```

Publiceringen bygger Workern till `worker/` (ska inte checkas in) och driftsätter den. Höj `version` i `manifest.json` inför varje ny publicering.

## Claudes verktyg

| Verktyg | Vad det gör |
| --- | --- |
| `show_diagram` | Visar en bild i appen och sparar den med sitt skript. Samma namn igen ger en ny version. |
| `list_diagrams` | Listar bilderna. |
| `get_diagram` | Hämtar skriptet till en bild som ska ändras. |
| `delete_diagram` | Tar bort en bild. Kräver godkännande. |

## Fristående läge (utan Vesence)

Samma app kan också köras på en egen adress, så att Claude, Codex och Microsoft 365 Copilot kan nå den. Allt fungerar som i Vesence: bilden visas direkt i appen, du kan skriva om texten i rutorna och versionerna sparas. Skillnaden är att appen själv sköter inloggningen, med organisationens Microsoft-konton (Entra ID):

- **Appen i webbläsaren** skickar dig till Microsoft för att logga in första gången och kommer sedan ihåg dig i tolv timmar.
- **Verktygen på `/mcp`** kräver OAuth, som MCP-klienter förväntar sig. Första gången en klient ansluter frågar appen om den får använda dina bilder, och sedan loggar du in med Microsoft.

Läget slås på av `APP_URL`, som bara finns i `wrangler.standalone.jsonc`. Vesence använder `wrangler.jsonc` och påverkas inte.

### Prova lokalt

Utan Microsoft, med en låtsasinloggning (två testpersoner, så att du kan se att var och en bara ser sina egna bilder):

```
cp .env.standalone.example .env.standalone    # byt SESSION_SECRET mot en egen
npx wrangler d1 migrations apply DB --local --config wrangler.standalone.jsonc
npm run mock-entra          # i en terminal: http://localhost:8788
npm run dev:standalone      # i en annan: http://localhost:8787
```

`.env.standalone` checkas aldrig in.

### Publicera

1. **Registrera appen i Entra ID** (Microsoft Entra admin center → App registrations → New registration):
   - Namn: Flödesschema. Kontotyp: *Accounts in this organizational directory only*.
   - Redirect URI: plattform *Web*, adress `<APP_URL>/auth/callback`.
   - Skriv upp *Application (client) ID* och *Directory (tenant) ID*.
   - Under *Certificates & secrets*: skapa en *client secret* och skriv upp värdet.
2. **Fyll i `vars`** i `wrangler.standalone.jsonc`: `APP_URL`, `ENTRA_TENANT_ID` och `ENTRA_CLIENT_ID`.
3. **Lägg in hemligheterna** (inte i någon fil):

   ```
   npx wrangler secret put ENTRA_CLIENT_SECRET --config wrangler.standalone.jsonc
   npx wrangler secret put SESSION_SECRET --config wrangler.standalone.jsonc
   ```

   `SESSION_SECRET` ska vara minst 32 slumpmässiga tecken, till exempel från `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
4. **Publicera och skapa tabellerna:**

   ```
   npm run deploy:standalone
   npx wrangler d1 migrations apply DB --remote --config wrangler.standalone.jsonc
   ```

   Nya versioner av Wrangler skapar databasen och KV-lagret för inloggningarna vid första publiceringen. Gör din inte det, skapa dem själv och lägg in deras id i `wrangler.standalone.jsonc` (`database_id` respektive `id`):

   ```
   npx wrangler d1 create flodesschema
   npx wrangler kv namespace create OAUTH_KV
   ```

MCP-serverns adress är `<APP_URL>/mcp`. Hur den läggs till i Claude, Codex och Microsoft 365 Copilot beskrivs när de stegen är klara.
