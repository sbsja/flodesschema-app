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
