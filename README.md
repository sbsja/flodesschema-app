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
| `src/draw.ts` | Fristående läge: kör ritskript i en sandlåda på servern (`draw_diagram`). |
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
| `draw_diagram` | Bara i fristående läge: kör ritskriptet på servern och visar bilden (se nedan). |

## Fristående läge (utan Vesence)

Samma app kan också köras på en egen adress, så att Claude, Codex och Microsoft 365 Copilot kan nå den. Allt fungerar som i Vesence: bilden visas direkt i appen, du kan skriva om texten i rutorna och versionerna sparas. Skillnaden är att appen själv sköter inloggningen, med organisationens Microsoft-konton (Entra ID):

- **Appen i webbläsaren** skickar dig till Microsoft för att logga in första gången och kommer sedan ihåg dig i tolv timmar.
- **Verktygen på `/mcp`** kräver OAuth, som MCP-klienter förväntar sig. Första gången en klient ansluter frågar appen om den får använda dina bilder, och sedan loggar du in med Microsoft.
- **Ritning på servern**: verktyget `draw_diagram` finns bara här. Det tar emot Python-skriptet, kör det med `flowchart.py` på servern och visar bilden, så att även en assistent som inte kan köra Python (Microsoft 365 Copilot) kan rita. Finns det FEL i kontrollen visas bilden inte, och assistenten får felen tillbaka.

  Skriptet körs i en egen, tom sandlåda för varje ritning (Cloudflares Worker Loader, `src/draw.ts`): utan nätverk, utan databasen och utan något från andra ritningar, och det stoppas om det aldrig blir klart. Bilden blir exakt densamma som när skriptet körs på datorn. PNG ritas inte på servern.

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

MCP-serverns adress är `<APP_URL>/mcp`.

### Ansluta Claude och Codex

Varje assistent behöver två saker: **appens verktyg** (MCP-servern) och **skillen** (mappen `flodesschema/`, som beskriver stilen och arbetsgången). Första gången assistenten använder verktygen frågar appen om den får det, och du loggar in med ditt Microsoft-konto. Öppna appen, `<APP_URL>`, i webbläsaren bredvid chatten så ser du bilderna direkt.

**Claude Code**

```
claude mcp add --transport http flodesschema <APP_URL>/mcp
```

Skriv sedan `/mcp` i Claude Code och välj Flödesschema för att logga in. Kopiera mappen `flodesschema/` till `~/.claude/skills/flodesschema/`.

**claude.ai och Claude Desktop**

Lägg till appen under *Connectors* i inställningarna (*Add custom connector*) med adressen `<APP_URL>/mcp`. I Team och Enterprise lägger en ägare till den för hela organisationen. Ladda upp skillen som en zip av mappen `flodesschema` under *Skills* i inställningarna. Claude ansluter från Anthropics moln, så det här fungerar bara när appen är publicerad, inte mot `localhost`.

**Codex**

Lägg till i `~/.codex/config.toml`:

```toml
[mcp_servers.flodesschema]
url = "<APP_URL>/mcp"
```

Logga in med `codex mcp login flodesschema`. Kopiera mappen `flodesschema/` till `~/.agents/skills/flodesschema/` (äldre versioner av Codex läser `~/.codex/skills/`).

**Utan Python** ritar assistenten ändå: skillen säger åt den att låta appen köra skriptet (`draw_diagram`). Med Python kör den skriptet själv först och tittar på bilden innan den visas.
