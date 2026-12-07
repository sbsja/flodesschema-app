// The drawing guide, for assistants that don't have the flodesschema skill:
// Microsoft 365 Copilot above all, which can't read files on a computer.
// It is built from the skill's own files when the Worker starts, so it says
// exactly what the skill says: the rules for content and layout from
// SKILL.md, the methods of flowchart.py with their docstrings, and the
// example script for the type of picture asked for.

import skill from "../flodesschema/SKILL.md";
import flowchartPy from "../flodesschema/flowchart.py";
import systemkarta from "../flodesschema/exempel/systemkarta.py";
import stegflode from "../flodesschema/exempel/stegflode.py";
import beslutskarta from "../flodesschema/exempel/beslutskarta.py";

/** The example scripts as they run on the server: no sys.path setup and no
 *  output folder, since draw_diagram doesn't write files. */
export const EXAMPLES: Record<string, string> = Object.fromEntries(
  Object.entries({ systemkarta, stegflode, beslutskarta }).map(([kind, source]) => [
    kind,
    source
      .replace(/\r\n/g, "\n")
      .replace(/^#!.*\n/, "")
      .replace(/^\s*Kör:.*\n\n?/m, "")
      .replace(/^sys\.path\.insert\(0, str\(Path\(__file__\)[^\n]*\n/m, "")
      .replace(/^out = Path\(sys\.argv[^\n]*\n/m, "")
      .replace(/d\.save\(out \/ /g, "d.save(")
      .replace(/^import sys\nfrom pathlib import Path\n\n?/m, ""),
  ]),
);

/** The sections of SKILL.md with these headings, as they stand. */
function sections(...headings: string[]): string {
  const text = skill.replace(/\r\n/g, "\n");
  const parts = text.split(/^(?=## )/m);
  return headings
    .map((heading) => parts.find((part) => part.startsWith(`## ${heading}`))?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
}

/** The public methods of Diagram, with their signatures and docstrings. */
function api(): string {
  const source = flowchartPy.replace(/\r\n/g, "\n");
  const methods: string[] = [];
  const pattern = /^    def ([a-z]\w*)\(self,?\s*([\s\S]*?)\):\n(?:        """([\s\S]*?)"""\n)?/gm;
  for (const match of source.matchAll(pattern)) {
    const [, name, params, doc] = match;
    if (["svg", "check", "notes"].includes(name)) continue; // internal, or draws nothing
    const signature = `d.${name}(${params.replace(/\s+/g, " ").trim()})`;
    const lines = (doc ?? "").split("\n").map((line) => line.replace(/^ {8}/, ""));
    methods.push(doc ? `${signature}\n${lines.map((l) => (l ? `    ${l}` : "")).join("\n").trimEnd()}` : signature);
  }
  const palette = [...source.matchAll(/^ {4}"(\w+)": +\("#/gm)].map((m) => m[1]);
  return [
    "Diagram(title, subtitle=None, width=1420, height=None, margin=32)",
    "    Rubrik och underrubrik överst. Höjden blir den som behövs om height utelämnas.",
    ...methods,
    "",
    `Färger (color=): ${palette.join(", ")}.`,
  ].join("\n");
}

const KIND_TITLES: Record<string, string> = {
  systemkarta: "Systemkarta",
  stegflode: "Stegflöde",
  beslutskarta: "Beslutskarta",
};

const ROUTINE = `# Så ritar du i Flödesschema

Du ritar genom att skriva ett Python-skript som använder biblioteket flowchart.py och skicka det till verktyget draw_diagram. Servern kör skriptet, kontrollerar bilden och visar den i appen Flödesschema. Du ser inte själva bilden, så var noga med måtten och följ reglerna nedan.

1. Bygg på det användaren har gett dig: deras ord, i deras ordning. Lägg inte till egna system, steg eller beslut. Räcker underlaget, rita direkt och säg efteråt vad du antog.
2. Välj bildtyp efter läsarens fråga (tabellen nedan). Skriv för en läsare utan teknisk bakgrund: vardagsord som rubrik, tekniska namn bara som förklarande rad.
3. Utgå från exemplet för bildtypen längst ned och ändra det. Skriptet börjar med \`from flowchart import Diagram\` och slutar med exakt en \`d.save("namn.svg")\`. Det kan inte läsa filer eller nå nätet.
4. Anropa draw_diagram med show: false först. Rätta varje rad i kontrollen som börjar med FEL och kör igen; rätta VARNING om det går.
5. När kontrollen är utan FEL: anropa draw_diagram igen utan show, med ett kort name (till exempel 1-fakturaflode) och en note om vad som är nytt. Ge användaren länken ur svaret.
6. Ska en befintlig bild ändras: hämta den med get_diagram, utgå från dess skript och för in texterna användaren själv har skrivit om, ordagrant. Rita sedan om med samma name.
7. Ta inte bort bilder om användaren inte ber om det, och fråga först.`;

/** The whole guide for one type of picture. */
export function drawingGuide(kind: string): string {
  const example = EXAMPLES[kind];
  return [
    ROUTINE,
    sections("Tre bildtyper").replace(/\nVarje exempel har en färdig bild[^\n]*\n?/, "\n"),
    sections("Innehållet", "Systemkarta: så lägger du ut den", "Stegflöde och beslutskarta", "Granska bilden")
      // The assistant doesn't see the picture: it reviews its script instead.
      .replace("Öppna PNG-filen och kontrollera:", "Du ser inte bilden, så gå igenom skriptet och måtten och kontrollera:")
      .replace(/\nSer texten bredare ut än rutorna[^\n]*\n?/, "\n"),
    `## flowchart.py: metoderna\n\n\`\`\`\n${api()}\n\`\`\``,
    example ? `## Exempel: ${KIND_TITLES[kind]}\n\n\`\`\`python\n${example.trim()}\n\`\`\`` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
