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
| `src/guide.ts` | Fristående läge: ritreglerna för assistenter utan skillen (`get_drawing_guide`), byggda ur `SKILL.md`, `flowchart.py` och exemplen. |
| `scripts/mock-entra.mjs` | En låtsasinloggning för att prova fristående läge lokalt. |
| `copilot/appPackage/` | Agenten för Microsoft 365 Copilot: appmanifest, agentens instruktioner, MCP-pluginet och ikoner. |
| `scripts/copilot.mjs` | Registrerar Copilot hos appens inloggning och bygger agentpaketet (se nedan). |
| `scripts/mcp-local.mjs` | Kopplar Claude Code till appen på den egna datorn och startar appen när en chatt behöver den. |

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
| `get_drawing_guide` | Bara i fristående läge: ger ritreglerna, metoderna i `flowchart.py` och ett exempel för en bildtyp, till en assistent som inte har skillen. |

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

**Claude Code mot den lokala appen, startad vid behov.** Claude-appen på datorn öppnar inte inloggningssidan när adressen är `http://localhost`, så inloggningen via `/mcp` kommer aldrig i gång. Lokalt använder Claude Code i stället en fast nyckel, via `scripts/mcp-local.mjs`. Claude Code kör skriptet i varje chatt. Skriptet startar appen och testinloggningen i bakgrunden om de inte redan är i gång, och skickar sedan chattens anrop vidare till `/mcp` med nyckeln. Appen fortsätter köra när chatten är slut, så nästa chatt hittar den direkt.

1. Sätt `LOCAL_MCP_TOKEN` (minst 32 slumpmässiga tecken) och `LOCAL_MCP_USER` (testpersonen du loggar in som i webbläsaren) i `.env.standalone`.
2. Lägg in skriptet för alla chattar:

   ```
   claude mcp add --scope user flodesschema -- node "<mappen>/scripts/mcp-local.mjs"
   ```

3. Kopiera mappen `flodesschema/` till `~/.claude/skills/flodesschema/`.

Loggarna hamnar i `%LOCALAPPDATA%\Flodesschema` (Windows) eller `~/.cache/flodesschema`. Nyckeln fungerar bara när `APP_URL` och anropet går till den egna datorn (`localhost`). Sätt den aldrig i en publicerad app.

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

### Microsoft 365 Copilot

Copilot använder appen som en egen agent, **Flödesschema**, i Microsoft 365 Copilot Chat. Den har inte skillen och kan inte köra Python eller se bilderna, så den hämtar reglerna från appen (`get_drawing_guide`), skriver skriptet, låter appen kontrollera det (`draw_diagram` med `show: false`), rättar felen och visar sedan bilden. Bilderna hamnar i samma app som när du ritar med Claude eller Codex.

Det här behövs först:

- Appen är publicerad i fristående läge (se ovan) på en https-adress. Copilot ansluter från Microsofts moln, så det går inte mot `localhost`.
- En administratör tillåter egna appar: Teams admin center → *Teams apps* → *Setup policies* → *Upload custom apps* på, och *Manage apps* → *Org-wide app settings* → *Let users interact with custom apps* på.
- Användarna har Microsoft 365 Copilot Chat eller en Copilot-licens.

Så här lägger du till agenten:

1. **Registrera Copilot hos appens inloggning:**

   ```
   npm run copilot -- client --url <APP_URL>
   ```

   Det skriver ut ett klient-ID, en hemlighet och adresserna som Copilot ska använda. Hemligheten visas bara den gången.
2. **Lägg in det i Teams Developer Portal** (<https://dev.teams.microsoft.com>) → *Tools* → *OAuth client registration* → *New OAuth client registration*. Fyll i fälten precis som kommandot skrev ut dem. Sätt *Restrict usage by app* till *Any Teams app*: annars misslyckas varje anrop till verktygen. Spara och kopiera registreringens ID (*OAuth client registration ID*).
3. **Bygg paketet:**

   ```
   npm run copilot -- package --url <APP_URL> --auth <OAuth client registration ID>
   ```

   Det skriver `copilot/build/flodesschema-copilot.zip` (checkas inte in) och kontrollerar först Microsofts gränser för namn, beskrivningar och instruktioner.
4. **Ladda upp paketet.** För dig själv: Teams → *Appar* → *Hantera dina appar* → *Ladda upp en app* → *Ladda upp en anpassad app*. För hela organisationen: Microsoft 365 admin center → *Settings* → *Integrated apps* → *Upload custom apps*.
5. **Använd agenten** i Copilot Chat (<https://m365.cloud.microsoft/chat>): välj **Flödesschema** bland agenterna. Första gången den ska använda appen ber Copilot dig logga in; appen frågar om Microsoft 365 Copilot får använda dina bilder (*Tillåt*), och sedan loggar du in med ditt Microsoft-konto. Öppna `<APP_URL>` i webbläsaren bredvid chatten så ser du bilderna direkt.

Ändrar du agenten (instruktionerna i `copilot/appPackage/declarativeAgent.json`, till exempel): höj `version` i `copilot/appPackage/manifest.json`, bygg paketet igen med samma adress och ladda upp det. App-ID:t räknas fram ur adressen, så det blir en ny version av samma agent.

**Med Microsoft 365 Agents Toolkit eller WIQD** i stället för Developer Portal: verktygen kan registrera Copilot hos appen själva (appen stöder dynamisk klientregistrering), till exempel `wiqd agent add action --mcp-server-url <APP_URL>/mcp --mcp-auth-type oauth-dynamic`. De bygger då sitt eget paket; använd gärna instruktionerna i `copilot/appPackage/declarativeAgent.json` i det.
