---
name: flodesschema
description: Ritar flödesscheman, dataflöden, systemkartor, processkartor och beslutskartor i en fast, lugn stil för läsare som inte är tekniker, och visar dem i appen Flödesschema bredvid chatten (och som SVG och PNG). Använd när användaren ber om ett flödesschema, flowchart, flow diagram, dataflöde, en processkarta, systemkarta, arkitekturskiss eller beslutskarta, vill se "hur data rör sig", "vilka val som finns" eller "steg för steg" som bild, ber om en ändring i en bild som redan visas i appen, eller ber om en bild i samma stil som en tidigare. Använd den i stället för Mermaid, Graphviz och liknande.
---

# Flödesschema

Den här skillen ger bilder som en person utan teknisk bakgrund kan läsa på egen hand: rutor med en rubrik och en förklarande rad, raka pilar med räta vinklar, numrerade steg och några få färger som var och en betyder något.

Bilden visas i appen **Flödesschema**, som användaren har öppen bredvid chatten: de skriver vad de vill se, du ritar, och bilden dyker upp där på ett rutnät. Ber de om en ändring ritas samma bild om som en ny version. All text i bilden kan användaren själv skriva om direkt i appen (dubbelklick på texten): rutor, rubriker, etiketter vid pilar. Rutor, pilar och färger ändrar bara du.

Bilderna ritas med `flowchart.py` i den här mappen, som bara behöver Python 3. Biblioteket håller stilen, bryter text, lägger ut rader och tabeller och kontrollerar geometrin. Använd inte Mermaid, Graphviz eller annan automatisk layout: de ger en annan stil och du kan inte styra var pilarna går.

## Tre bildtyper

Välj efter vad läsaren ska få svar på. Gör hellre två bilder med var sin fråga än en som försöker visa allt.

| Läsarens fråga | Bildtyp | Byggs med | Exempel |
| --- | --- | --- | --- |
| Var finns saker och vilka vägar tar de? | Systemkarta | `box`, `group`, `arrow` | `exempel/systemkarta.py` |
| Vad händer, i vilken ordning? | Stegflöde | `steps`, `callout` | `exempel/stegflode.py` |
| Vilka val finns och vad är bestämt? | Beslutskarta | `legend`, `decision_table`, `footer` | `exempel/beslutskarta.py` |

Varje exempel har en färdig bild bredvid sig (`exempel/*.png`). Titta på bilden för den typ du ska göra innan du börjar, så ser du vad som är målet.

## Arbetsgång

1. **Läs underlaget.** Bilden ska bygga på det användaren har: det de skriver i chatten, ett dokument, kod. Beskriver de flödet i sin fråga är det underlaget: rita det de skrev, med deras ord och i deras ordning, och lägg inte till egna system, steg eller beslut. Räcker beskrivningen till en bild, rita den direkt och säg efteråt vad du antog; fråga först bara när du annars skulle behöva hitta på något väsentligt.
2. **Bestäm läsare, fråga och bildtyp.** Skriv bildens språk efter läsaren. Är det en icke-tekniker: vardagsord, och tekniska namn bara som förklarande rad ("Inloggningstjänst" som rubrik, "Entra External ID (förslag)" under).
3. **Skriv ett Python-skript** som bygger bilden. Utgå från exemplet för bildtypen. Mappen som den här filen ligger i anges överst när skillen laddas; lägg den i `sys.path`:

   ```python
   import sys
   sys.path.insert(0, "<mappen där denna SKILL.md ligger>")
   from flowchart import Diagram

   d = Diagram("Rubrik som säger vad bilden visar",
               "Underrubrik: vilket läge bilden gäller och varifrån uppgifterna kommer.")
   ...
   d.save("utmapp/1-namn.svg")   # skriver även utmapp/1-namn.png
   ```

4. **Kör skriptet** (`python3 skript.py`; på Windows `python` eller `py -3`). `save()` skriver SVG och PNG och skriver ut en kontroll. Rätta varje rad som börjar med `FEL` och kör om. `VARNING` rättar du om det går utan att bilden blir sämre.
5. **Titta på PNG-filen** med Read. Kontrollen räknar på uppskattade textbredder och ser inte allt. Gå igenom listan under "Granska bilden". Rätta och kör om tills bilden är ren. Lämna aldrig över en bild du inte har tittat på.
6. **Visa bilden i appen** när den är granskad och ren: `python3 <den här mappen>/visa.py utmapp/1-namn.svg --skript skript.py`. Användaren ser den i samma ögonblick. Se "Appen Flödesschema" nedan; utanför Vesence visar du den med verktyget `draw_diagram` i stället (se "Utanför Vesence").
7. **Lämna över.** Svara kort: vad bilden visar, bildens länk ur svaret när du visade den, och vilka uppgifter som var osäkra eller antagna. Appen sparar bilden och skriptet. Vill användaren också ha filer (i en mapp, till ett dokument), lägg SVG, PNG och skript där. Flera bilder numreras i läsordning: `1-beslutskarta`, `2-dataflode-oversikt`.

## Appen Flödesschema

Appen är ritytan bredvid chatten. Den sparar varje bild under ett kort namn, med skriptet som ritade den och alla tidigare versioner, och byter till en ny bild så fort den kommer. I Vesence når du den med `visa.py` i den här mappen och med `mcp flodesschema`; annars med appens verktyg (se "Utanför Vesence" nedan).

- **Visa en bild**: `python3 <den här mappen>/visa.py utmapp/1-namn.svg --skript skript.py [--notis "Vad som är nytt"]`. Namnet blir filnamnet utan ändelse (`--namn` anger ett annat), rubriken tas ur bilden. Visa aldrig en bild som har `FEL` i kontrollen eller som du inte har tittat på.
- **Är appen öppen?** Svaret från `visa.py` säger det. Är den inte öppen, öppna bilden bredvid chatten med `desktop open <länken ur svaret>`. Är den öppen behöver du inte göra något: bilden visas redan.
- **Ändra en bild som finns.** "Lägg till ett steg", "byt färg på lagringen", "flytta banken till höger" gäller bilden användaren ser, alltså den senast visade om de inte säger något annat (namnet står under rubriken i appen; `mcp flodesschema list_diagrams` listar alla). Utgå från bildens skript, rita inte om från början. Hämta alltid läget med `mcp flodesschema get_diagram --name <namn>` först: svaret ger skriptet och listar de texter användaren själv har skrivit om i appen. För in de texterna i skriptet, ordagrant, innan du gör din ändring, annars försvinner deras ändringar när bilden ritas om. Ändra bara det användaren bad om, kör, granska och visa igen med **samma namn** och en `--notis` som säger vad som ändrades. Det blir en ny version; de gamla finns kvar i appen.
- **Flera bilder**: visa dem i läsordning. Appen visar den som kom sist, så visa den viktigaste sist.
- **Ta inte bort** bilder om användaren inte ber om det (`mcp flodesschema delete_diagram` kräver deras godkännande).
- **Arbetsmapp**: skriv skript och bilder i en egen mapp på datorn, till exempel `~/flodesschema/<projekt>/`. Skillens egen mapp går inte att skriva i.
- **Finns inte appen** (du har varken appens verktyg, se nedan, eller kommandot `mcp flodesschema`, och `visa.py` säger att det saknas): lämna över SVG och PNG som filer i stället och säg det.

### Utanför Vesence (Claude, Codex och andra)

Har du appens verktyg direkt, `draw_diagram`, `show_diagram`, `list_diagrams`, `get_diagram` och `delete_diagram` (från MCP-servern Flödesschema), når du appen med dem i stället för med `visa.py` och `mcp flodesschema`. Allt annat i den här skillen gäller som det står.

- **Visa en bild** med `draw_diagram`: skicka `name` (filnamnet utan ändelse), hela skriptet som `source` och en `note` om vad som är nytt. Appen kör skriptet med samma `flowchart.py` och ritar exakt samma bild som du fick på datorn. Skicka inte SVG:n med `show_diagram`: skriptet är mycket kortare.
- **Kan du köra Python**: kör skriptet på datorn först och granska PNG:n som vanligt (steg 4 och 5), och visa sedan med `draw_diagram`.
- **Kan du inte köra Python**: anropa `draw_diagram` med `show: false`. Då körs bara kontrollen, och svaret ger `FEL` och `VARNING` som när du kör skriptet själv. Rätta tills det är utan `FEL` och anropa sedan utan `show: false`. Du kan inte se bilden, så var extra noga med måtten och säg det när du lämnar över.
- **Ändra en bild som finns**: `get_diagram` med bildens `name` ger skriptet och texterna användaren har skrivit om. `list_diagrams` listar bilderna.
- **Är appen öppen?** Svaret från `draw_diagram` säger det. Är den inte öppen och du har en webbläsare bredvid chatten (till exempel Claude-appens inbyggda webbläsare), öppna länken ur svaret där, så att användaren ser bilden direkt. Annars ger du dem länken: den öppnas i webbläsaren.
- **Ta inte bort** bilder om användaren inte ber om det, och fråga först.

## Innehållet

- **Rubrik och underrubrik.** Rubriken säger vad bilden visar. Underrubriken säger vilket läge den gäller: datum, källa, och om något är utkast eller obyggt.
- **Skilj på beslutat, föreslaget och öppet.** Det läsaren oftast behöver veta är vad som är bestämt. Skriv "(förslag)" efter namn som inte är bekräftade, och använd statusfärgerna i en beslutskarta.
- **Kort text.** Rubrik i en ruta: två till fyra ord. Under den: högst tre korta rader. En pil: ett nummer, eller ett nummer och två till fem ord. Bilden har ingen förklaring under sig: det som inte ryms i rutorna och vid pilarna säger du i chatten.
- **Numrera i den ordning saker händer.** Två pilar som hör till samma steg kan ha samma nummer. Rita ingen förklaring av numren under bilden (`notes()` ritar inget längre): vad varje steg innebär bestämmer användaren själv.
- **Färg betyder något.** En färg per roll, högst fem i en bild, till exempel: neutral för människor och yttre tjänster, purple för inloggning, green för själva flödet, blue för lagring, amber för kontroller och sådant som väntar, red för det som bör omprövas. `ghost` (streckad vit ruta) är för sådant som ligger utanför det bilden handlar om. Samma betydelse i alla bilder som hör ihop. Säg aldrig något enbart med färg: varje färgad sak har också text.
- **Streckad pil** betyder något annat än en heldragen: ett manuellt steg, en valfri väg, bara en länk. Skriv vilket vid pilen.
- **Beslut i ett flöde** ritas som en ruta med en fråga som rubrik ("Över beloppsgräns?") och förklaringen under, inte som en romb.

## Systemkarta: så lägger du ut den

Rita på ett rutnät. Standardbredden är 1420 px med 32 px marginal, så rutor ligger mellan x 32 och x 1388. Rubriken tar plats ned till ungefär y 95.

- **Kolumner från vänster till höger i flödets riktning**: vem som börjar, vad de går igenom, kärnan, det kärnan använder, yttre mottagare. Exemplet använder kolumnerna x 32, 300, 640, 890 och 1178.
- **Lämna 60 till 70 px mellan kolumner** så att en pil med nummer får plats, och minst 20 px mellan rutor ovanför varandra.
- **Rutor i samma kolumn har samma bredd.** Vanliga mått: 200 × 90 för en aktör, 240 × 70 för en tjänst, 200 × 50 för en liten ruta med en rad text. Utelämna `h` för att få en höjd som passar texten.
- **Ramen (`group`) ritas först** och ska ha minst 20 px luft till rutorna i den och 30 px upptill för sin rubrik.
- **Pilar**: `d.arrow("a", "b")` väljer sidor efter läget och blir rak om rutorna ligger mitt emot varandra. Ange sida och läge när du vill styra: `"portal.left@345"` fäster på vänstersidan vid y 345, `"arkiv.top%80"` 80 procent in på ovansidan. `mid=` flyttar mittsträckan på en pil med två hörn, till exempel till mellanrummet mellan två kolumner. Två pilar till samma sida av en ruta ska fästa på olika höjd, minst 20 px isär.
- **Långa vägar runt bilden** (från nedre högra hörnet tillbaka till vänster): fäst i `bottom` på båda rutorna och ange `mid=` som y-värdet för sträckan under allt annat.
- **Etiketter** hamnar vid pilens längsta sträcka. Krockar en etikett, flytta den med `label_seg=`, `label_side=`, `label_shift=(dx, dy)` eller `label_at=(x, y)`.

`steps()`, `callout()`, `legend()`, `decision_table()` och `footer()` lägger sig under det som redan är ritat, så de kan blandas i samma bild. Alla parametrar står i docstringen till varje metod i `flowchart.py`.

## Stegflöde och beslutskarta

- **Stegflöde**: en `steps()` per händelse, med en bokstav i rubriken ("A. Klienten loggar in") och en färg per rad. Sju steg ryms på en rad; fler fortsätter på nästa. `note=` är remsan under raden och passar för att säga vilken data som rör sig. Det som gäller alla rader, till exempel loggning, skrivs i en `callout()` sist.
- **Beslutskarta**: en rad per val. Bredd 1460 px. Kortets färg är statusen: green för beslutat, purple för föreslaget men obekräftat, amber för öppet. Ett alternativ som börjar med `★` lyfts fram som värt att titta närmare på. Förklara färgerna och stjärnan i `legend()` överst, och skriv i `footer()` varifrån uppgifterna kommer och vems bedömningarna är. Bedömningar är dina egna om inte underlaget säger annat: skriv det.

## Granska bilden

Öppna PNG-filen och kontrollera:

- Ingen text sticker ut ur sin ruta eller går utanför bildens kant.
- Ingen pil går genom en ruta eller över en text, och inga pilar ligger på varandra.
- Varje pil pekar åt rätt håll och fäster i rätt ruta.
- Numren på pilarna följer ordningen saker händer i, utan luckor.
- Rutor i samma kolumn eller rad ligger i linje, och avstånden är jämna.
- Varje färg betyder samma sak överallt.
- Rubrik och underrubrik stämmer med det bilden visar, med datum och källa.
- Allt i bilden finns i underlaget. Det som är antaget är utmärkt som förslag.

Ser texten bredare ut än rutorna trots att kontrollen är utan fel har renderaren använt ett annat typsnitt. Gör då rutorna bredare eller texten kortare.

## Rendering och när något saknas

`save()` anropar `render.py`, som provar i tur och ordning: resvg, @resvg/resvg-js (Node), rsvg-convert, cairosvg, Inkscape och Chrome eller Edge utan fönster. Finns ingen av dem installerar den @resvg/resvg-js med npm i `~/.cache/flodesschema`, vilket kräver Node och nätåtkomst. Går inget av det, säg vilken renderare som saknas och lämna SVG-filen; den går att öppna i en webbläsare. Fristående: `python3 render.py bild.svg [bild.png] [--scale 2]`.

Finns inte Python: skriv SVG:n för hand i samma stil. Färger och mått står överst i `flowchart.py` (`PALETTE`), och `exempel/systemkarta.svg` visar exakt vilka element en färdig bild består av. Du måste då göra hela granskningen själv.
