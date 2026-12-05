#!/usr/bin/env python3
"""render.py: gör PNG av en SVG. Provar de renderare som finns på datorn.

    python3 render.py bild.svg [bild.png] [--scale 2]

Ordning: resvg, @resvg/resvg-js (Node), rsvg-convert, cairosvg, Inkscape,
Chrome/Edge utan fönster. Finns ingen av dem installeras @resvg/resvg-js
med npm i en cachemapp (kräver Node och nätåtkomst).
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

CACHE = Path(os.environ.get("FLODESSCHEMA_CACHE", Path.home() / ".cache" / "flodesschema"))

NODE_JS = r"""
const fs = require('fs');
const [mod, src, out, scale, family] = process.argv.slice(1);
const { Resvg } = require(mod);
const r = new Resvg(fs.readFileSync(src, 'utf8'), {
  fitTo: { mode: 'zoom', value: Number(scale) },
  background: '#FFFFFF',
  font: { loadSystemFonts: true, defaultFontFamily: family },
});
fs.writeFileSync(out, r.render().asPng());
"""


def _run(cmd, **kw):
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                   timeout=kw.pop("timeout", 120), **kw)


def _size(svg):
    head = svg.read_text(encoding="utf-8")[:600]
    w = re.search(r'\bwidth="([\d.]+)"', head)
    h = re.search(r'\bheight="([\d.]+)"', head)
    return (float(w.group(1)) if w else 1420.0, float(h.group(1)) if h else 800.0)


def _default_family():
    """Typsnittet resvg-js ska falla tillbaka på (det går inte igenom listan i SVG:n)."""
    if os.name == "nt":
        return "Segoe UI"
    if sys.platform == "darwin":
        return "Helvetica Neue"
    if shutil.which("fc-match"):
        try:
            out = subprocess.run(["fc-match", "-f", "%{family}", "Helvetica"], check=True,
                                 capture_output=True, text=True, timeout=20).stdout
            if out.strip():
                return out.split(",")[0].strip()
        except Exception:
            pass
    return "DejaVu Sans"


def _resvg_js_module():
    for base in (CACHE, Path.cwd()):
        mod = base / "node_modules" / "@resvg" / "resvg-js"
        if mod.is_dir():
            return mod
    return None


def _with_resvg(svg, png, scale):
    _run(["resvg", "--zoom", str(scale), "--background", "#FFFFFF", str(svg), str(png)])


def _with_resvg_js(svg, png, scale, install=False):
    if not shutil.which("node"):
        raise FileNotFoundError("node saknas")
    mod = _resvg_js_module()
    if mod is None:
        if not install or not shutil.which("npm"):
            raise FileNotFoundError("@resvg/resvg-js är inte installerat")
        CACHE.mkdir(parents=True, exist_ok=True)
        _run(["npm", "install", "--silent", "--no-audit", "--no-fund", "--prefix", str(CACHE),
              "@resvg/resvg-js"], timeout=300, shell=(os.name == "nt"))
        mod = _resvg_js_module()
    _run(["node", "-e", NODE_JS, str(mod), str(svg), str(png), str(scale), _default_family()])


def _with_rsvg(svg, png, scale):
    _run(["rsvg-convert", "-z", str(scale), "-b", "white", "-o", str(png), str(svg)])


def _with_cairosvg(svg, png, scale):
    import cairosvg  # type: ignore
    cairosvg.svg2png(url=str(svg), write_to=str(png), scale=scale, background_color="white")


def _with_inkscape(svg, png, scale):
    _run(["inkscape", str(svg), "--export-type=png", f"--export-filename={png}",
          f"--export-dpi={96 * scale}", "--export-background=#FFFFFF"])


def _browser():
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
                 "msedge", "microsoft-edge"):
        if shutil.which(name):
            return shutil.which(name)
    roots = [os.environ.get(k) for k in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
    tails = [r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe"]
    cands = [Path(r) / t for r in roots if r for t in tails]
    cands += [Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
              Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")]
    for c in cands:
        if c.exists():
            return str(c)
    return None


def _with_browser(svg, png, scale):
    exe = _browser()
    if not exe:
        raise FileNotFoundError("ingen Chrome eller Edge hittades")
    w, h = _size(svg)
    _run([exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-sandbox",
          f"--screenshot={png}", f"--window-size={int(w)},{int(h)}",
          f"--force-device-scale-factor={scale}", "--default-background-color=FFFFFFFF",
          Path(svg).resolve().as_uri()])


def render(svg, png=None, scale=2):
    """Renderar svg till png. Returnerar namnet på renderaren som användes."""
    svg = Path(svg)
    png = Path(png) if png else svg.with_suffix(".png")
    attempts = [
        ("resvg", lambda: _with_resvg(svg, png, scale)),
        ("resvg-js", lambda: _with_resvg_js(svg, png, scale)),
        ("rsvg-convert", lambda: _with_rsvg(svg, png, scale)),
        ("cairosvg", lambda: _with_cairosvg(svg, png, scale)),
        ("inkscape", lambda: _with_inkscape(svg, png, scale)),
        ("Chrome/Edge", lambda: _with_browser(svg, png, scale)),
        ("resvg-js (nyinstallerad)", lambda: _with_resvg_js(svg, png, scale, install=True)),
    ]
    errors = []
    for name, run in attempts:
        if png.exists():
            png.unlink()
        try:
            run()
            if png.exists() and png.stat().st_size > 0:
                return name
            errors.append(f"{name}: gav ingen fil")
        except Exception as exc:  # prova nästa
            detail = getattr(exc, "stderr", b"") or b""
            errors.append(f"{name}: {type(exc).__name__} {detail.decode(errors='replace')[:120]}".strip())
    raise RuntimeError("ingen renderare fungerade. Installera en av: resvg, rsvg-convert, "
                       "cairosvg (pip), Inkscape, Chrome/Edge, eller Node med npm.\n  "
                       + "\n  ".join(errors))


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    scale = 2.0
    if "--scale" in sys.argv:
        scale = float(sys.argv[sys.argv.index("--scale") + 1])
        args = [a for a in args if a != sys.argv[sys.argv.index("--scale") + 1]]
    if not args:
        sys.exit(__doc__)
    out = Path(args[1]) if len(args) > 1 else Path(args[0]).with_suffix(".png")
    print(f"{out}  (renderad med {render(args[0], out, scale)})")
