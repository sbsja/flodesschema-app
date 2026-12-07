#!/usr/bin/env python3
"""flowchart.py: ritar flödesscheman som SVG i en fast, lugn stil.

Bara standardbiblioteket. Tre byggsätt som kan blandas i samma bild:

  1. Systemkarta: box(), group(), arrow()               (fria koordinater)
  2. Stegflöde:   steps(), callout()                    (läggs ut automatiskt)
  3. Beslutskarta: legend(), decision_table(), footer() (läggs ut automatiskt)

save() skriver SVG, kör en kontroll av geometrin (text som inte får plats,
rutor som överlappar, pilar genom rutor, etiketter som krockar) och
renderar PNG via render.py. Läs SKILL.md för arbetsgången.
"""
from __future__ import annotations

import html
import math
import sys
import unicodedata
from pathlib import Path

FONT = ('"Segoe UI", "Helvetica Neue", Helvetica, Arial, "Nimbus Sans", '
        '"Liberation Sans", sans-serif')

INK, BODY, MUTED, FAINT = "#2C2C2A", "#444441", "#5F5E5A", "#73726C"
RULE, RULE_SOFT, RULE_HARD = "#D3D1C7", "#E4E2DA", "#888780"
BAND, PILL_STROKE = "#F7F6F2", "#B4B2A9"

# Varje färg: fyllning, kant, rubriktext, brödtext, accent (pilar, siffror).
PALETTE = {
    "neutral": ("#F1EFE8", "#5F5E5A", "#2C2C2A", "#5F5E5A", "#5F5E5A"),
    "purple":  ("#EEEDFE", "#534AB7", "#26215C", "#3C3489", "#534AB7"),
    "green":   ("#E1F5EE", "#0F6E56", "#04342C", "#085041", "#0F6E56"),
    "blue":    ("#E6F1FB", "#185FA5", "#042C53", "#0C447C", "#185FA5"),
    "amber":   ("#FAEEDA", "#854F0B", "#412402", "#633806", "#B45309"),
    "red":     ("#FAECE7", "#993C1D", "#4A1B0C", "#712B13", "#C2410C"),
    "ghost":   ("#FFFFFF", "#B4B2A9", "#2C2C2A", "#5F5E5A", "#5F5E5A"),
}

# Teckenbredder (Helvetica, tusendelar av en em) för tecknen 32 till 126.
_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
        556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
        1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
        667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
        333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
        556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
         556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
         975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
         667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
         333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
         611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584]
_OTHER = {"–": 556, "—": 1000, "”": 400, "“": 400, "’": 250, "‘": 250, "…": 1000,
          "→": 1000, "←": 1000, "★": 800, "•": 350, "×": 584, "°": 400, "§": 556,
          "€": 556, "£": 556, "½": 834, "≥": 549, "≤": 549, " ": 278}
assert len(_REG) == 95 and len(_BOLD) == 95


def tw(s, size, bold=False, spacing=0.0):
    """Uppskattad bredd i px för texten s (med 3 % marginal)."""
    tab, total = (_BOLD if bold else _REG), 0
    for ch in str(s):
        o = ord(ch)
        if 32 <= o <= 126:
            total += tab[o - 32]
            continue
        base = unicodedata.normalize("NFD", ch)[0]
        total += tab[ord(base) - 32] if 32 <= ord(base) <= 126 else _OTHER.get(ch, 600)
    return total * size / 1000 * 1.03 + spacing * len(str(s))


def wrap(s, width, size, bold=False):
    """Bryter s i rader som ryms inom width px. Radbrytningar i s behålls."""
    out = []
    for para in str(s).split("\n"):
        line = ""
        for word in para.split():
            trial = (line + " " + word).strip()
            if line and tw(trial, size, bold) > width:
                out.append(line)
                line = word
            else:
                line = trial
        out.append(line)
    return out


def _n(v):
    return f"{v:.1f}".rstrip("0").rstrip(".")


def _esc(s):
    return html.escape(str(s), quote=True)


class Diagram:
    def __init__(self, title, subtitle=None, width=1420, height=None, margin=32, desc=None):
        self.title, self.desc = title, desc or subtitle or title
        self.w, self.h, self.m = width, height, margin
        self._out = {k: [] for k in ("back", "box", "line", "label", "front")}
        self.nodes = {}       # id -> (x, y, w, h, kind)
        self._segs = []       # (pil-id, x1, y1, x2, y2)
        self._ends = {}       # pil-id -> (från-nod, till-nod, antal segment)
        self._labels = []     # (x0, y0, x1, y1, text, pil-id)
        self._bbox = []       # (x0, y0, x1, y1, vad)
        self.problems = []
        self._arrow_id = 0
        self._edit_n = 0
        self._group_depth = 0
        self._free_bottom = 0.0
        self._text(margin, 44, title, 22, INK, weight=600, maxw=width - 2 * margin)
        self.y = 62.0
        if subtitle:
            lines = wrap(subtitle, width - 2 * margin, 13)
            self._para(margin, 67, subtitle, lines, 18, 13, MUTED, width - 2 * margin)
            self.y = 67.0 + (len(lines) - 1) * 18 + 28

    # ---------------------------------------------------------------- grund

    def _problem(self, level, msg):
        self.problems.append(f"{level}: {msg}")

    def _cursor(self, gap=24):
        return max(self.y, self._free_bottom + gap if self._free_bottom else 0)

    def _text(self, x, y, s, size, fill, anchor="start", weight=None, layer="front",
              halo=False, spacing=None, track=True, edit=True, maxw=None):
        """En rad text. edit=True märker den (data-id) så att användaren kan
        skriva om den i appen; maxw är bredden den får ta där (px)."""
        bold = bool(weight and weight >= 600)
        width = tw(s, size, bold, spacing or 0)
        x0 = x if anchor == "start" else x - width if anchor == "end" else x - width / 2
        box = (x0, y - size * 0.8, x0 + width, y + size * 0.25)
        attrs = (f'x="{_n(x)}" y="{_n(y)}" font-size="{_n(size)}" text-anchor="{anchor}"'
                 + (f' font-weight="{weight}"' if weight else "")
                 + (f' letter-spacing="{spacing}"' if spacing else ""))
        if edit and self._group_depth == 0 and str(s).strip():
            self._edit_n += 1
            attrs += (f' data-id="text-{self._edit_n}" data-label="{_esc(self._short(s))}"'
                      + (f' data-w="{_n(maxw)}"' if maxw else ""))
        if halo:  # vit kant under texten, så att linjer bakom inte stör
            self._out[layer].append(
                f'<text {attrs} fill="#FFFFFF" stroke="#FFFFFF" stroke-width="4" '
                f'stroke-linejoin="round">{_esc(s)}</text>')
        self._out[layer].append(f'<text {attrs} fill="{fill}">{_esc(s)}</text>')
        if track and str(s).strip():
            self._bbox.append(box + (f'texten "{s}"',))
        return box

    def _rect(self, x, y, w, h, fill, stroke="none", rx=8, sw=1, dash=None, layer="box"):
        self._out[layer].append(
            f'<rect x="{_n(x)}" y="{_n(y)}" width="{_n(w)}" height="{_n(h)}" rx="{rx}" '
            f'fill="{fill}" stroke="{stroke}" stroke-width="{sw}"'
            + (f' stroke-dasharray="{dash}"' if dash else "") + "/>")

    @staticmethod
    def _short(s):
        s = " ".join(str(s).split())
        return 'texten "%s"' % (s if len(s) <= 60 else s[:57] + "…")

    def _para(self, x, y, text, lines, lh, size, fill, width, weight=None, layer="front",
              track=True):
        """Ett stycke på flera rader (underrubrik, kommentar, källa) som går
        att skriva om i appen: den bryter texten på nytt inom samma bredd."""
        self._edit_n += 1
        attrs = {"id": f"text-{self._edit_n}", "label": self._short(text), "text": text,
                 "x": _n(x), "y": _n(y), "w": _n(width), "lh": _n(lh), "size": _n(size),
                 "fill": fill, "weight": weight or "", "n": max(1, len(lines))}
        self._out[layer].append('<g class="fc-para" ' + " ".join(
            f'data-{k}="{_esc(v).replace(chr(10), "&#10;")}"' for k, v in attrs.items()) + ">")
        self._group_depth += 1
        for i, line in enumerate(lines):
            self._text(x, y + i * lh, line, size, fill, weight=weight, layer=layer, track=track)
        self._group_depth -= 1
        self._out[layer].append("</g>")

    def _edit_open(self, kind, id, label, x, y, w, h, title, body, c_title, c_body,
                   title_size, body_size, layer="box"):
        """Öppnar en grupp runt en ruta vars text går att ändra i appen.

        Appen läser måtten och texten ur attributen och lägger ut texten på
        nytt i samma ruta när användaren har skrivit om den. Rutan själv
        (läge, storlek, färg) ändras aldrig där.
        """
        self._edit_n += 1
        attrs = {"kind": kind, "id": id or f"ruta-{self._edit_n}", "label": label,
                 "x": _n(x), "y": _n(y), "w": _n(w), "h": _n(h),
                 "title": title or "", "body": body or "",
                 "ct": c_title, "cb": c_body, "ts": _n(title_size), "bs": _n(body_size)}
        self._out[layer].append('<g class="fc-box" ' + " ".join(
            f'data-{k}="{_esc(v).replace(chr(10), "&#10;")}"' for k, v in attrs.items()) + ">")
        self._group_depth += 1

    def _edit_close(self, layer="box"):
        self._group_depth -= 1
        self._out[layer].append("</g>")

    def text(self, x, y, s, size=12, color=BODY, anchor="start", bold=False):
        """Fri text. color är en hexfärg eller ett palettnamn (då används accenten)."""
        fill = PALETTE[color][4] if color in PALETTE else color
        self._text(x, y, s, size, fill, anchor, 600 if bold else None)
        self._free_bottom = max(self._free_bottom, y + 4)

    # ---------------------------------------------------------- systemkarta

    def group(self, id, x, y, w, h, label=""):
        """Streckad ram runt rutor som hör ihop (en miljö, en organisation)."""
        self._rect(x, y, w, h, "#FAFAF7", RULE_HARD, rx=12, sw=1.2, dash="6 4", layer="back")
        if label:
            self._text(x + 16, y + 24, label, 12.5, BODY, weight=600, layer="back")
        self.nodes[id] = (x, y, w, h, "group")
        self._bbox.append((x, y, x + w, y + h, f'ramen "{id}"'))
        self._free_bottom = max(self._free_bottom, y + h)

    def box(self, id, x, y, w, h=None, title="", body="", color="neutral",
            title_size=13.5, body_size=11.5):
        """Ruta med rubrik och förklarande rader. Text bryts automatiskt.

        color: neutral, purple, green, blue, amber, red eller ghost (streckad
        vit ruta för sådant som ligger utanför det bilden handlar om).
        h=None ger en höjd som passar texten.
        """
        fill, stroke, c_title, c_body, _ = PALETTE[color]
        avail = w - 20
        t_lines = wrap(title, avail, title_size, True) if title else []
        b_lines = wrap(body, avail, body_size) if body else []
        t_lh, b_lh = title_size + 3.5, body_size + 3.5
        block = 3.0
        if t_lines:
            block += title_size * 0.74 + (len(t_lines) - 1) * t_lh
            if b_lines:
                block += body_size + 7.8 + (len(b_lines) - 1) * b_lh
        elif b_lines:
            block += body_size * 0.74 + (len(b_lines) - 1) * b_lh
        if h is None:
            h = max(46.0, math.ceil(block + 26))
        if block > h - 10:
            self._problem("FEL", f'rutan "{id}": texten behöver {block:.0f} px på höjden men '
                                 f'rutan är {h:.0f}. Gör rutan högre eller korta texten.')
        for line, size, bold in ([(t, title_size, True) for t in t_lines]
                                 + [(b, body_size, False) for b in b_lines]):
            if tw(line, size, bold) > avail + 0.5:
                self._problem("FEL", f'rutan "{id}": "{line}" är bredare än rutan. '
                                     f'Gör rutan bredare eller korta texten.')
        self._edit_open("box", id, f'rutan "{id}"', x, y, w, h, title, body, c_title, c_body,
                        title_size, body_size)
        self._rect(x, y, w, h, fill, stroke, dash="5 3" if color == "ghost" else None)
        cx, by = x + w / 2, y + (h - block) / 2
        for i, line in enumerate(t_lines):
            by += title_size * 0.74 if i == 0 else t_lh
            self._text(cx, by, line, title_size, c_title, "middle", 600, "box", track=False)
        for i, line in enumerate(b_lines):
            if i == 0:
                by += body_size + 7.8 if t_lines else body_size * 0.74
            else:
                by += b_lh
            self._text(cx, by, line, body_size, c_body, "middle", layer="box", track=False)
        self._edit_close()
        self.nodes[id] = (x, y, w, h, "box")
        self._bbox.append((x, y, x + w, y + h, f'rutan "{id}"'))
        self._free_bottom = max(self._free_bottom, y + h)
        return id

    def _anchor(self, spec, other=None, is_src=True):
        """'id', 'id.sida', 'id.sida@px' eller 'id.sida%procent' -> (x, y, sida, id)."""
        if isinstance(spec, (tuple, list)):
            return float(spec[0]), float(spec[1]), None, None
        name, _, rest = spec.partition(".")
        if name not in self.nodes:
            raise KeyError(f'okänd ruta "{name}" i pilen {spec!r}')
        x, y, w, h, _ = self.nodes[name]
        side, pos = rest, None
        for sep in "@%":
            if sep in rest:
                side, val = rest.split(sep)
                pos = (sep, float(val))
        if not side:
            side = "right"
            if other and isinstance(other, str) and other.partition(".")[0] in self.nodes:
                ox, oy, ow, oh, _ = self.nodes[other.partition(".")[0]]
                if ox >= x + w:
                    side = "right"
                elif ox + ow <= x:
                    side = "left"
                elif oy >= y + h:
                    side = "bottom"
                else:
                    side = "top"
        if side not in ("left", "right", "top", "bottom"):
            raise ValueError(f'okänd sida "{side}" i {spec!r} (left, right, top, bottom)')
        if side in ("left", "right"):
            py = y + h / 2 if pos is None else pos[1] if pos[0] == "@" else y + h * pos[1] / 100
            if not y + 6 <= py <= y + h - 6:
                self._problem("FEL", f"pilen {spec!r} fäster utanför rutans sida (y {py:.0f}, "
                                     f"rutan går från {y:.0f} till {y + h:.0f}).")
            return (x if side == "left" else x + w), py, side, name
        px = x + w / 2 if pos is None else pos[1] if pos[0] == "@" else x + w * pos[1] / 100
        if not x + 6 <= px <= x + w - 6:
            self._problem("FEL", f"pilen {spec!r} fäster utanför rutans sida (x {px:.0f}, "
                                 f"rutan går från {x:.0f} till {x + w:.0f}).")
        return px, (y if side == "top" else y + h), side, name

    def _head(self, tip, frm, color, size):
        dx, dy = tip[0] - frm[0], tip[1] - frm[1]
        d = math.hypot(dx, dy) or 1
        ux, uy = dx / d, dy / d
        bx, by = tip[0] - ux * size, tip[1] - uy * size
        pts = [tip, (bx - uy * size / 2, by + ux * size / 2), (bx + uy * size / 2, by - ux * size / 2)]
        self._out["line"].append('<polygon points="%s" fill="%s"/>'
                                 % (" ".join(f"{_n(px)},{_n(py)}" for px, py in pts), color))

    def _draw_path(self, pts, color, width=1.6, both=False, dashed=False):
        head = 8 + width
        line = [list(p) for p in pts]
        for end, nxt, on in ((-1, -2, True), (0, 1, both)):
            if on:
                dx, dy = line[end][0] - line[nxt][0], line[end][1] - line[nxt][1]
                d = math.hypot(dx, dy) or 1
                cut = min(head - 2, d / 2)
                line[end] = [line[end][0] - dx / d * cut, line[end][1] - dy / d * cut]
        self._out["line"].append(
            '<path d="M%s" fill="none" stroke="%s" stroke-width="%s" stroke-linejoin="round"%s/>'
            % (" L".join(f"{_n(px)} {_n(py)}" for px, py in line), color, width,
               f' stroke-dasharray="{dashed if isinstance(dashed, str) else "6 4"}"' if dashed else ""))
        self._head(pts[-1], pts[-2], color, head)
        if both:
            self._head(pts[0], pts[1], color, head)

    def arrow(self, src, dst, color="neutral", n=None, label=None, both=False, dashed=False,
              width=1.6, mid=None, via=None, label_seg=None, label_side=None,
              label_at=None, label_anchor="middle", label_shift=(0, 0), bold=True):
        """Pil med räta vinklar mellan två rutor.

        src, dst: 'id' (sidan väljs efter läget), 'id.right', 'id.left@345'
                  (absolut x eller y längs sidan) eller 'id.bottom%30' (procent).
        n:        stegnummer som visas vid pilen (ordningen saker händer i).
        label:    kort text vid pilen (två–fem ord).
        both:     pilspets i båda ändar (utbyte åt båda håll).
        dashed:   streckad (manuellt steg, valfri väg, bara en länk).
        mid:      x eller y för mittsträckan när pilen har två hörn.
        via:      egna hörnpunkter [(x, y), ...] när standardvägen inte duger.
        label_side: 'above'/'below' för vågrät sträcka, 'right'/'left' för lodrät.
        label_seg:  vilken sträcka etiketten sitter vid (0 = första).
        label_at:   exakt (x, y) för etiketten; label_anchor start/middle/end.
        """
        sx, sy, s_side, s_node = self._anchor(src, dst)
        ex, ey, e_side, e_node = self._anchor(dst, src)
        # Två rutor mitt emot varandra: rak pil om deras sidor överlappar.
        if s_node and e_node and not via and {s_side, e_side} in ({"left", "right"}, {"top", "bottom"}):
            k = 1 if s_side in ("left", "right") else 0
            a, b = self.nodes[s_node], self.nodes[e_node]
            lo, hi = max(a[k], b[k]) + 6, min(a[k] + a[k + 2], b[k] + b[k + 2]) - 6
            s_fixed = isinstance(src, str) and ("@" in src or "%" in src)
            e_fixed = isinstance(dst, str) and ("@" in dst or "%" in dst)
            cur = [sx, sy][k], [ex, ey][k]
            want = None
            if s_fixed and not e_fixed and lo <= cur[0] <= hi:
                want = cur[0]
            elif e_fixed and not s_fixed and lo <= cur[1] <= hi:
                want = cur[1]
            elif not s_fixed and not e_fixed and hi - lo >= 0:
                want = (lo + hi) / 2
            if want is not None:
                if k:
                    sy = ey = want
                else:
                    sx = ex = want
        if via:
            pts = [(sx, sy)] + [tuple(map(float, p)) for p in via] + [(ex, ey)]
        else:
            horiz = lambda side, default: default if side is None else side in ("left", "right")
            guess = abs(ex - sx) >= abs(ey - sy)
            sh, eh = horiz(s_side, guess), horiz(e_side, guess)
            if s_side and s_side == e_side and mid is None:
                mid = {"bottom": max(sy, ey) + 30, "top": min(sy, ey) - 30,
                       "right": max(sx, ex) + 30, "left": min(sx, ex) - 30}[s_side]
            if sh and eh:
                if abs(sy - ey) < 0.5 and s_side != e_side:
                    pts = [(sx, sy), (ex, ey)]
                else:
                    mx = (sx + ex) / 2 if mid is None else mid
                    pts = [(sx, sy), (mx, sy), (mx, ey), (ex, ey)]
            elif not sh and not eh:
                if abs(sx - ex) < 0.5 and s_side != e_side:
                    pts = [(sx, sy), (ex, ey)]
                else:
                    my = (sy + ey) / 2 if mid is None else mid
                    pts = [(sx, sy), (sx, my), (ex, my), (ex, ey)]
            elif sh:
                pts = [(sx, sy), (ex, sy), (ex, ey)]
            else:
                pts = [(sx, sy), (sx, ey), (ex, ey)]
        self._arrow_id += 1
        aid = self._arrow_id
        name = f"pilen {src} → {dst}"
        segs = list(zip(pts, pts[1:]))
        for a, b in segs:
            if abs(a[0] - b[0]) > 0.5 and abs(a[1] - b[1]) > 0.5:
                self._problem("FEL", f"{name} har en sned sträcka. Använd bara räta vinklar.")
            self._segs.append((aid, a[0], a[1], b[0], b[1]))
        self._ends[aid] = (s_node, e_node, len(segs), name)
        if math.dist(*segs[-1]) < 14 or (both and math.dist(*segs[0]) < 14):
            self._problem("VARNING", f"{name}: sista sträckan är kortare än 14 px, "
                                     f"pilspetsen får inte plats.")
        c = PALETTE[color][4]
        self._draw_path(pts, c, width, both, dashed)
        self._free_bottom = max(self._free_bottom, max(p[1] for p in pts))

        text = "" if n is None and not label else str(n) if not label else \
            label if n is None else f"{n}  {label}"
        if text:
            size = 12 if not label else 11.5
            if label_at:
                lx, ly, anchor = label_at[0], label_at[1], label_anchor
            else:
                i = label_seg if label_seg is not None else \
                    max(range(len(segs)), key=lambda k: math.dist(*segs[k]))
                (ax, ay), (bx, by) = segs[i]
                if abs(ay - by) < 0.5:
                    lx, anchor = (ax + bx) / 2, "middle"
                    ly = ay + 17 if label_side == "below" else ay - 6
                else:
                    ly = (ay + by) / 2 + 4
                    lx, anchor = (ax - 8, "end") if label_side == "left" else (ax + 8, "start")
            lx, ly = lx + label_shift[0], ly + label_shift[1]
            bb = self._text(lx, ly, text, size, c if color != "neutral" else BODY, anchor,
                            600 if bold else None, "label", halo=True)
            self._labels.append(bb + (text, aid))
            self._free_bottom = max(self._free_bottom, bb[3])
        return aid

    def notes(self, items=None, columns=2, y=None):
        """Ritar ingenting. Förr: en numrerad förklaring under kartan.

        Bilden ska stå på egna ben: numren vid pilarna visar ordningen, och
        vad varje steg innebär bestämmer läsaren själv. Metoden finns kvar
        för att äldre skript ska gå att köra.
        """
        return None

    # ------------------------------------------------------------ stegflöde

    def steps(self, heading, steps, color="purple", note=None, box_w=170, gap=27.6):
        """En rad numrerade steg: [(rubrik, text), ...]. Läggs ut från vänster.

        Fler steg än som ryms på bredden fortsätter på nästa rad.
        note: grå remsa under raden, t.ex. vilken data som rör sig.
        """
        fill, stroke, c_title, c_body, accent = PALETTE[color]
        m, y = self.m, self._cursor(30)
        self._free_bottom = 0
        self._text(m, y + 25, heading, 16, accent, weight=600)
        top = y + 43
        per_row = max(1, int((self.w - 2 * m + gap + 0.5) // (box_w + gap)))
        rows = [steps[i:i + per_row] for i in range(0, len(steps), per_row)]
        avail, num, prev = box_w - 20, 0, None
        for row in rows:
            laid = []
            for title, body in row:
                t = wrap(title, avail, 13.5, True)
                b = wrap(body, avail, 11.5) if body else []
                block = 13 + (len(t) - 1) * 17 + ((19.3 + (len(b) - 1) * 15) if b else 0)
                laid.append((t, b, block))
                for line, size, bold in [(l, 13.5, True) for l in t] + [(l, 11.5, False) for l in b]:
                    if tw(line, size, bold) > avail + 0.5:
                        self._problem("FEL", f'steget "{title}": "{line}" är bredare än rutan. '
                                             f'Korta texten eller öka box_w.')
            h = max(104.0, math.ceil(max(bl for _, _, bl in laid) + 34))
            for i, (t, b, block) in enumerate(laid):
                num += 1
                x = m + i * (box_w + gap)
                self._edit_open("step", None, f'steg {num} under "{heading}"', x, top, box_w, h,
                                row[i][0], row[i][1], c_title, c_body, 13.5, 11.5)
                self._rect(x, top, box_w, h, fill, stroke)
                by = top + (h - block) / 2 + 10
                for line in t:
                    self._text(x + box_w / 2, by, line, 13.5, c_title, "middle", 600, "box",
                               track=False)
                    by += 17
                by += 2.3
                for line in b:
                    self._text(x + box_w / 2, by, line, 11.5, c_body, "middle", layer="box",
                               track=False)
                    by += 15
                self._edit_close()
                self._out["front"].append(
                    f'<circle cx="{_n(x + 2)}" cy="{_n(top + 2)}" r="11" fill="{accent}"/>')
                self._text(x + 2, top + 6.5, str(num), 12, "#FFFFFF", "middle", 600, track=False,
                           edit=False)
                self._bbox.append((x, top, x + box_w, top + h, f'steget "{title}"'))
                if i:
                    self._draw_path([(x - gap + 3, top + h / 2), (x - 3, top + h / 2)], accent, 1.8)
                elif prev:  # fortsättning från raden ovanför
                    px, py = prev
                    self._draw_path([(px, py + 3), (px, py + 19), (x + box_w / 2, py + 19),
                                     (x + box_w / 2, top - 3)], accent, 1.8)
            prev = (m + (len(row) - 1) * (box_w + gap) + box_w / 2, top + h)
            top += h + 38
        bottom = top - 38
        if note:
            self._rect(m, bottom + 14, self.w - 2 * m, 26, BAND, rx=6, layer="back")
            self._text(m + 12, bottom + 31.5, note, 12, BODY, maxw=self.w - 2 * m - 24)
            bottom += 40
        self.y = bottom + 29

    def callout(self, title, text, color="neutral"):
        """Ruta över hela bredden för något som gäller hela bilden."""
        fill, stroke, c_title, c_body, _ = PALETTE[color]
        m, y = self.m, self._cursor(24) + 10
        self._free_bottom = 0
        lines = wrap(text, self.w - 2 * m - 32, 12)
        h = 42 + 17 * (len(lines) - 1) + 14
        self._edit_open("callout", None, f'rutan "{title}"', m, y, self.w - 2 * m, h, title, text,
                        c_title, c_body, 13, 12)
        self._rect(m, y, self.w - 2 * m, h, fill, stroke)
        self._text(m + 16, y + 24, title, 13, c_title, weight=600, layer="box")
        for i, line in enumerate(lines):
            self._text(m + 16, y + 42 + i * 17, line, 12, c_body, layer="box")
        self._edit_close()
        self._bbox.append((m, y, self.w - m, y + h, f'rutan "{title}"'))
        self.y = y + h + 24

    # --------------------------------------------------------- beslutskarta

    def _star(self, cx, cy, r, fill):
        pts = []
        for i in range(10):
            a, rad = -math.pi / 2 + i * math.pi / 5, (r if i % 2 == 0 else r * 0.42)
            pts.append(f"{_n(cx + rad * math.cos(a))},{_n(cy + rad * math.sin(a))}")
        self._out["front"].append(f'<polygon points="{" ".join(pts)}" fill="{fill}"/>')

    def legend(self, items):
        """Förklaring av färgerna: [(färg eller 'star', text), ...]."""
        x, y = self.m, self._cursor(24) + 5
        self._free_bottom = 0
        for kind, text in items:
            need = 23 + tw(text, 12.5)
            if x + need > self.w - self.m and x > self.m:
                x, y = self.m, y + 26
            if kind == "star":
                self._rect(x, y - 14, 20, 18, PALETTE["red"][0], PALETTE["red"][1], rx=9,
                           sw=1.4, layer="front")
                self._star(x + 10, y - 4.6, 5.4, PALETTE["red"][1])
                x += 4
            else:
                self._rect(x, y - 13, 16, 16, PALETTE[kind][0], PALETTE[kind][1], rx=4,
                           layer="front")
            self._text(x + 23, y, text, 12.5, INK)
            x += need + 22
        self.y = y + 17

    def decision_table(self, headers, rows, col1=182, card_w=400, verdict_w=330):
        """Tabell över val. headers: fyra kolumnrubriker. rows: lista av dict med

        area     "1. Omfattning"
        status   (färg, "BESLUTAT AV DIG")       färgen styr kortets färg
        plan     vad som gäller just nu
        options  ["Alternativ", "★ Alternativ värt att titta på", ...]
        verdict  (färg, "Behåll")
        comment  en eller två meningar som motiverar bedömningen
        """
        m = self.m
        xs = [m, m + col1, m + col1 + card_w + 22, self.w - m - verdict_w]
        opt_w = xs[3] - 22 - xs[2]
        y = self._cursor(24) + 20
        self._free_bottom = 0
        for x, head in zip(xs, headers):
            self._text(x, y, str(head).upper(), 11.5, MUTED, weight=600, spacing=0.6)
        rule = y + 12
        self._out["front"].append(f'<line x1="{m}" y1="{_n(rule)}" x2="{self.w - m}" '
                                  f'y2="{_n(rule)}" stroke="{RULE_HARD}" stroke-width="1.2"/>')
        top = rule + 24
        for row in rows:
            s_color, s_label = row["status"]
            fill, stroke, _, c_body, accent = PALETTE[s_color]
            plan = wrap(row["plan"], card_w - 28, 13.5)
            area = wrap(row["area"], col1 - 14, 14, True)
            pills, px, line_no = [], 0.0, 0
            for opt in row.get("options", []):
                star = opt.startswith("★")
                label = opt.lstrip("★ ").strip()
                pw = tw(label, 12.5, star) + (36 if star else 22)
                if pw > opt_w:
                    self._problem("FEL", f'alternativet "{label}" är bredare än kolumnen. Korta det.')
                if px and px + pw > opt_w:
                    px, line_no = 0.0, line_no + 1
                pills.append((px, line_no, pw, label, star))
                px += pw + 8
            pills_h = (line_no + 1) * 26 + line_no * 7 if pills else 0
            comment = wrap(row.get("comment", ""), verdict_w, 12.5) if row.get("comment") else []
            verdict_h = 13 + ((18.5 + 17 * (len(comment) - 1)) if comment else 0)
            h = max(42 + 18 * (len(plan) - 1) + 13, pills_h + 14, verdict_h + 14,
                    20 * len(area) + 10)
            self._para(xs[0], top + 20, row["area"], area, 20, 14, INK, col1 - 14, weight=600)
            c_plan = c_body if s_color == "neutral" else PALETTE[s_color][2]
            self._edit_open("card", None, f'kortet på raden "{row["area"]}"', xs[1], top, card_w, h,
                            "", row["plan"], c_plan, c_plan, 13.5, 13.5)
            self._rect(xs[1], top, card_w, h, fill, stroke)
            for i, line in enumerate(plan):
                self._text(xs[1] + 14, top + 42 + i * 18, line, 13.5, c_plan, layer="box")
            self._edit_close()
            self._text(xs[1] + 14, top + 21, s_label.upper(), 10, accent if s_color != "amber"
                       else stroke, weight=600, spacing=0.5, maxw=card_w - 28)
            py0 = top + (h - pills_h) / 2
            for px, ln, pw, label, star in pills:
                x, py = xs[2] + px, py0 + ln * 33
                if star:
                    self._rect(x, py, pw, 26, PALETTE["red"][0], PALETTE["red"][1], rx=13, sw=1.4)
                    self._star(x + 15, py + 13.4, 5.4, PALETTE["red"][1])
                    self._text(x + 25, py + 17.5, label, 12.5, PALETTE["red"][2], weight=600,
                               maxw=pw - 36)
                else:
                    self._rect(x, py, pw, 26, BAND, PILL_STROKE, rx=13)
                    self._text(x + 11, py + 17.5, label, 12.5, BODY, maxw=pw - 22)
            v_color, v_label = row["verdict"]
            vc = PALETTE[v_color][4]
            vy = top + (h - verdict_h - 3) / 2 + 10
            self._out["front"].append(
                f'<circle cx="{_n(xs[3] + 6)}" cy="{_n(vy - 4.5)}" r="5.5" fill="{vc}"/>')
            self._text(xs[3] + 18, vy, v_label, 13, vc, weight=600)
            if comment:
                self._para(xs[3], vy + 18.5, row["comment"], comment, 17, 12.5, BODY, verdict_w)
            sep = top + h + 11
            self._out["front"].append(f'<line x1="{m}" y1="{_n(sep)}" x2="{self.w - m}" '
                                      f'y2="{_n(sep)}" stroke="{RULE_SOFT}" stroke-width="1"/>')
            top = sep + 11
        self.y = top

    def footer(self, text):
        """Källa och datum, längst ned."""
        y = self._cursor(24) + 22
        self._free_bottom = 0
        lines = wrap(text, self.w - 2 * self.m, 11.5)
        self._para(self.m, y, text, lines, 16, 11.5, FAINT, self.w - 2 * self.m)
        self.y = y + 16 * len(lines) + 4

    # ------------------------------------------------------ kontroll, spara

    def check(self):
        """Går igenom geometrin och lägger det som är fel i self.problems."""
        P = self._problem
        boxes = {k: v for k, v in self.nodes.items() if v[4] == "box"}
        groups = {k: v for k, v in self.nodes.items() if v[4] == "group"}

        def hit(a, b, grow=0.0):
            return (a[2] > b[0] - grow and a[0] < b[2] + grow
                    and a[3] > b[1] - grow and a[1] < b[3] + grow)

        def rect(v):
            return (v[0], v[1], v[0] + v[2], v[1] + v[3])

        def seg(s):
            return (min(s[1], s[3]), min(s[2], s[4]), max(s[1], s[3]), max(s[2], s[4]))

        names = list(boxes)
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                if hit(rect(boxes[a]), rect(boxes[b])):
                    P("FEL", f'rutorna "{a}" och "{b}" överlappar.')
                elif hit(rect(boxes[a]), rect(boxes[b]), 7):
                    P("VARNING", f'rutorna "{a}" och "{b}" ligger närmare än 14 px.')
            for g, gv in groups.items():
                r, gr = rect(boxes[a]), rect(gv)
                inside = r[0] >= gr[0] + 8 and r[1] >= gr[1] + 8 and r[2] <= gr[2] - 8 and r[3] <= gr[3] - 8
                if hit(r, gr, 8) and not inside:
                    P("FEL", f'rutan "{a}" ligger på eller för nära kanten av ramen "{g}".')

        per_arrow = {}
        for s in self._segs:
            per_arrow.setdefault(s[0], []).append(s)
        for aid, segs in per_arrow.items():
            src, dst, count, name = self._ends[aid]
            for idx, s in enumerate(segs):
                for b, bv in boxes.items():
                    if b == src and idx == 0 or b == dst and idx == count - 1:
                        # sträckan som fäster i rutan får inte gå in i den
                        x1, y1, x2, y2 = s[1:]
                        d = math.hypot(x2 - x1, y2 - y1) or 1
                        cut = min(2.0, d / 2)
                        if b == src and idx == 0:
                            x1, y1 = x1 + (x2 - x1) / d * cut, y1 + (y2 - y1) / d * cut
                        if b == dst and idx == count - 1:
                            x2, y2 = x2 - (x2 - x1) / d * cut, y2 - (y2 - y1) / d * cut
                        if hit(seg((0, x1, y1, x2, y2)), rect(bv), -1):
                            P("FEL", f'{name} går genom sin egen ruta "{b}". Byt sida eller väg.')
                    elif b in (src, dst):
                        if hit(seg(s), rect(bv), -1):
                            P("FEL", f'{name} går genom sin egen ruta "{b}". Byt sida eller väg.')
                    elif hit(seg(s), rect(bv), -1):
                        P("FEL", f'{name} går genom rutan "{b}". Lägg pilen runt (mid= eller via=).')
                    elif hit(seg(s), rect(bv), 5):
                        P("VARNING", f'{name} går närmare än 5 px från rutan "{b}".')
        ids = list(per_arrow)
        for i, a in enumerate(ids):
            for b in ids[i + 1:]:
                crossings = 0
                for s in per_arrow[a]:
                    for t in per_arrow[b]:
                        sh, th = abs(s[2] - s[4]) < 0.5, abs(t[2] - t[4]) < 0.5
                        rs, rt = seg(s), seg(t)
                        if sh == th:
                            near = abs(s[2] - t[2]) < 5 if sh else abs(s[1] - t[1]) < 5
                            over = (min(rs[2], rt[2]) - max(rs[0], rt[0]) if sh
                                    else min(rs[3], rt[3]) - max(rs[1], rt[1]))
                            if near and over > 6:
                                P("FEL", f"{self._ends[a][3]} och {self._ends[b][3]} ligger på "
                                         f"varandra. Flytta den ena (mid=, @px eller via=).")
                        elif hit(rs, rt, -1.5):
                            crossings += 1
                if crossings:
                    P("VARNING", f"{self._ends[a][3]} korsar {self._ends[b][3]}. "
                                 f"Undvik om det går.")
        for i, la in enumerate(self._labels):
            for b, bv in boxes.items():
                if hit(la, rect(bv), 1):
                    P("FEL", f'etiketten "{la[4]}" ligger över rutan "{b}". Flytta den '
                             f'(label_side=, label_seg=, label_shift= eller label_at=).')
            for lb in self._labels[i + 1:]:
                if hit(la, lb, 2):
                    P("FEL", f'etiketterna "{la[4]}" och "{lb[4]}" krockar.')
            for s in self._segs:
                if s[0] != la[5] and hit(la, seg(s), 2):
                    P("FEL", f'etiketten "{la[4]}" ligger över {self._ends[s[0]][3]}. Flytta den.')
            for g, gv in groups.items():
                gr = rect(gv)
                title_band = (gr[0], gr[1], gr[2], gr[1] + 32)
                if hit(la, title_band) and la[0] < gr[0] + 16 + 400:
                    P("VARNING", f'etiketten "{la[4]}" ligger vid rubriken på ramen "{g}".')
        for x0, y0, x1, y1, what in self._bbox:
            if x0 < self.m - 1.5 or x1 > self.w - self.m + 1.5:
                P("FEL", f"{what} sticker ut utanför marginalen (x {x0:.0f} till {x1:.0f}, "
                         f"tillåtet {self.m} till {self.w - self.m}).")
            if y0 < 8 or (self.h and y1 > self.h - 8):
                P("FEL", f"{what} sticker ut utanför bildens höjd.")
        return self.problems

    def svg(self):
        if self.h is None:
            self.h = math.ceil(max([b[3] for b in self._bbox] + [self.y - 6]) + 30)
        body = "\n".join("\n".join(self._out[k]) for k in ("back", "box", "line", "label", "front"))
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" '
                f'viewBox="0 0 {self.w} {self.h}" role="img" font-family=\'{FONT}\'>'
                f"<title>{_esc(self.title)}</title><desc>{_esc(self.desc)}</desc>\n"
                f'<rect class="fc-bg" x="0" y="0" width="{self.w}" height="{self.h}" fill="#FFFFFF"/>\n'
                f"{body}\n</svg>\n")

    def save(self, path, png=True, scale=2, strict=False):
        """Skriver SVG (och PNG bredvid), skriver ut kontrollen. Ger antal FEL."""
        path = Path(path).with_suffix(".svg")
        path.parent.mkdir(parents=True, exist_ok=True)
        data = self.svg()
        self.check()
        path.write_text(data, encoding="utf-8")
        print(f"SVG: {path}  ({self.w} × {self.h})")
        if png:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            try:
                import render
                used = render.render(path, path.with_suffix(".png"), scale)
                print(f"PNG: {path.with_suffix('.png')}  (renderad med {used})")
            except Exception as exc:  # renderingen ska inte stoppa SVG:n
                print(f"PNG: kunde inte renderas ({exc}). Kör render.py för sig.")
        seen, errors = set(), 0
        for p in self.problems:
            if p not in seen:
                seen.add(p)
                errors += p.startswith("FEL")
                print("  " + p)
        print("Kontroll: inga problem hittade. Titta ändå på PNG:n." if not seen else
              f"Kontroll: {errors} fel, {len(seen) - errors} varningar. Rätta och kör om.")
        if strict and errors:
            sys.exit(1)
        return errors
