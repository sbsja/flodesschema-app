#!/usr/bin/env python3
"""visa.py: visar en färdig bild i appen Flödesschema bredvid chatten.

  python3 visa.py utmapp/1-namn.svg --skript skript.py
                  [--namn 1-namn] [--rubrik "Rubrik i appen"]
                  [--typ systemkarta|stegflode|beslutskarta]
                  [--notis "Vad som är nytt i den här versionen"]

Skickar SVG:n och skriptet som ritade den till appen (verktyget
`mcp flodesschema show_diagram`). Samma namn igen ger en ny version av samma
bild. Svaret säger om appen är öppen hos användaren och ger bildens länk.
Bara standardbiblioteket.
"""
from __future__ import annotations

import argparse
import base64
import gzip
import json
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

# En enskild kommandoradsparameter får vara högst 128 kB på Linux.
MAX_ARGS = 120_000


def pack(text: str) -> str:
    return base64.b64encode(gzip.compress(text.encode("utf-8"), 9)).decode("ascii")


def guess_kind(source: str) -> str | None:
    if "decision_table(" in source:
        return "beslutskarta"
    if ".steps(" in source:
        return "stegflode"
    if ".box(" in source:
        return "systemkarta"
    return None


def main() -> int:
    ap = argparse.ArgumentParser(description="Visar en bild i appen Flödesschema.")
    ap.add_argument("svg", help="SVG-filen som flowchart.py skrev")
    ap.add_argument("--skript", help="Python-skriptet som ritade bilden (sparas i appen så att bilden kan ändras)")
    ap.add_argument("--namn", help="bildens korta namn; utelämnas det används filnamnet")
    ap.add_argument("--rubrik", help="rubriken i appen; utelämnas den används bildens egen rubrik")
    ap.add_argument("--typ", choices=["systemkarta", "stegflode", "beslutskarta"])
    ap.add_argument("--notis", help="en kort rad om vad som är nytt i den här versionen")
    ap.add_argument("--url", help=argparse.SUPPRESS)  # utveckling: appens /mcp direkt
    a = ap.parse_args()

    svg_path = Path(a.svg)
    if svg_path.suffix.lower() != ".svg":
        svg_path = svg_path.with_suffix(".svg")
    if not svg_path.is_file():
        print(f"FEL: hittar inte {svg_path}. Kör skriptet som ritar bilden först.")
        return 2
    svg = svg_path.read_text(encoding="utf-8")

    script = Path(a.skript) if a.skript else svg_path.with_suffix(".py")
    source = script.read_text(encoding="utf-8") if script.is_file() else ""
    if a.skript and not source:
        print(f"FEL: hittar inte skriptet {script}.")
        return 2
    if not source:
        print("VARNING: inget skript följde med (ange --skript). Bilden går då inte att ändra utifrån appen.")

    args = {"name": a.namn or svg_path.stem, "svg_gz_b64": pack(svg)}
    if source:
        args["source_gz_b64"] = pack(source)
    if a.rubrik:
        args["title"] = a.rubrik
    kind = a.typ or guess_kind(source)
    if kind:
        args["kind"] = kind
    if a.notis:
        args["note"] = a.notis
    payload = json.dumps(args, ensure_ascii=False)

    if a.url:
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                           "params": {"name": "show_diagram", "arguments": args}}).encode("utf-8")
        req = urllib.request.Request(a.url, data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as res:
            result = json.loads(res.read().decode("utf-8")).get("result", {})
        print("\n".join(c.get("text", "") for c in result.get("content", [])))
        return 1 if result.get("isError") else 0

    if len(payload.encode("utf-8")) > MAX_ARGS:
        print("FEL: bilden är för stor för att skickas till appen. Dela upp den i två bilder med var sin fråga.")
        return 2
    if not shutil.which("mcp"):
        print("FEL: kommandot mcp finns inte här, så bilden kan inte visas i appen. Lämna över SVG och PNG som filer.")
        return 2
    done = subprocess.run(["mcp", "flodesschema", "show_diagram", "--args", payload],
                          capture_output=True, text=True)
    out = (done.stdout + done.stderr).strip()
    print(out)
    if done.returncode != 0:
        print("FEL: bilden visades inte i appen. Är paketet Flödesschema installerat (mcp --help listar flodesschema)? "
              "Lämna annars över SVG och PNG som filer.")
    return done.returncode


if __name__ == "__main__":
    sys.exit(main())
