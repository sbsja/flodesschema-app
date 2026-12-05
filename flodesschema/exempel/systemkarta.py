#!/usr/bin/env python3
"""Exempel 1: systemkarta. Var saker finns och vilka vägar de tar.

Kör:  python3 systemkarta.py [utmapp]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from flowchart import Diagram

d = Diagram(
    "Leverantörsfaktura, översikt: var fakturan finns och vilka vägar den tar",
    "Exempel med påhittat innehåll. Läget i dag, enligt rutinbeskrivningen 2026-01-15.",
    width=1420,
)

# Ram först, sedan rutorna kolumn för kolumn. Färgen betyder något:
# neutral = människor och yttre tjänster, purple = inloggning,
# amber = mottagning och kontroll, green = själva flödet, blue = lagring.
d.group("eko", 612, 120, 500, 450, "Ekonomisystemet: molntjänst inom EU")

d.box("inkop", 32, 95, 200, 58, "Inköpssystemet", "Order och avtal", color="ghost")
d.box("attest", 32, 190, 200, 90, "Attestant", "Chef eller budgetansvarig,\ni webbläsaren")
d.box("lev", 32, 450, 200, 90, "Leverantör", "Skickar faktura som\nPDF eller e-faktura")

d.box("katalog", 300, 110, 240, 62, "Personalkatalog", "Vem som får attestera vad", color="purple")
d.box("sso", 300, 210, 240, 70, "Företagets inloggning", "Arbetskonto med tvåfaktor\nRoll via grupper", color="purple")
d.box("inkorg", 300, 460, 240, 70, "Fakturainkorg", "Tar emot PDF och e-faktura\nInget annat släpps in", color="amber")

d.box("flow", 640, 285, 190, 140, "Fakturaflödet",
      "Konterar och skickar\npå attest\n\nEnda vägen in till\nreskontran", color="green", title_size=15)
d.box("db", 890, 188, 200, 82, "Leverantörsreskontra", "Fakturor, konteringar,\nattestlogg", color="blue")
d.box("tolk", 890, 290, 200, 50, "Tolkning", "Läser belopp och datum", color="amber")
d.box("koll", 890, 360, 200, 50, "Kontroll", "Dubblett? Känd leverantör?", color="amber")
d.box("betal", 890, 430, 200, 50, "Betalningsförslag", "Attesterade fakturor", color="blue")
d.box("arkiv", 890, 508, 200, 46, "Arkiv", "Sparas i sju år", title_size=12.5, body_size=11)

d.box("epost", 1178, 210, 210, 84, "E-post", "Påminnelse: ”faktura väntar”\nAldrig belopp eller bilaga")
d.box("bank", 1178, 420, 210, 70, "Banken", "Betalar på förfallodagen")

# Pilar. Numren följer ordningen saker händer i och förklaras i notes().
d.arrow("inkop", "attest", dashed="4 3", label="bara underlag", bold=False, width=1.3)
d.arrow("lev", "inkorg", "amber", n=1)
d.arrow("inkorg.right", "flow.left@405", "amber", n=2, label="faktura som fil", mid=590,
        label_seg=1, label_shift=(0, 12))
d.arrow("attest", "sso", "purple", n=3, both=True)
d.arrow("katalog", "sso", "purple", both=True)
d.arrow("sso.right", "flow.left@312", "purple", n=4, label="identitet och roll", mid=590,
        label_seg=1, label_shift=(0, -14))
d.arrow("attest.bottom", "flow.left@345", "green", n=5, label="attest: godkänn eller avslå",
        both=True, width=2)
d.arrow("flow.right@300", "db.left", "blue", label="poster + logg", both=True, mid=860,
        label_seg=1, label_side="left", bold=False)
d.arrow("flow.right@322", "tolk", "amber", n=6)
d.arrow("tolk", "koll", "amber")
d.arrow("koll", "betal", "amber", n=7, label="bara godkända")
d.arrow("betal.left", "flow.right@400", "blue", label="hämtas", mid=860,
        label_at=(857, 474), bold=False)
d.arrow("arkiv.top%80", "betal.bottom%80", dashed="3 3", label="kopia", bold=False, width=1.2)
d.arrow("flow.top", "epost.top", n=8, label="påminnelse utan innehåll", mid=168, width=1.4)
d.arrow("betal", "bank", "blue", n=9)
d.arrow("bank.bottom", "lev.bottom", "amber", n=10, label="betalning på förfallodagen",
        dashed="7 4", mid=595, label_side="below", width=1.5)

d.notes([
    ("1", "amber", "Leverantören skickar fakturan till en enda adress. Fakturor på papper skannas först."),
    ("2", "amber", "Inkorgen lämnar filen vidare. Annat än PDF och e-faktura stoppas här."),
    ("3–4", "purple", "Attestanten loggar in med sitt arbetskonto. Flödet får veta vem det är och vilken roll."),
    ("5", "green", "Attestanten ser fakturan i flödet och godkänner eller avslår den. Ingen fil lämnar systemet."),
    ("6–7", "amber", "Fakturan tolkas och kontrolleras. Bara godkända fakturor når betalningsförslaget."),
    ("8", "neutral", "Attestanten får ett mejl om att något väntar. Mejlet innehåller inga uppgifter om fakturan."),
    ("9", "blue", "Betalfilen går till banken varje tisdag, signerad av två personer."),
    ("10", "amber", "Banken betalar leverantören på förfallodagen."),
    ("Allt", "neutral", "Varje steg skrivs i attestloggen i reskontran."),
], columns=2)

out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
d.save(out / "systemkarta.svg")
