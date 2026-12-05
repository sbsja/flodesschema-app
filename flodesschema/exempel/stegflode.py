#!/usr/bin/env python3
"""Exempel 2: stegflöde. Några händelser, steg för steg.

Kör:  python3 stegflode.py [utmapp]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from flowchart import Diagram

d = Diagram(
    "Leverantörsfaktura, steg för steg",
    "Exempel med påhittat innehåll. Tre vanliga händelser och vad som händer med fakturan i varje steg.",
)

# En rad per händelse, en färg per rad. Varje ruta: rubrik på två–fyra ord
# och högst tre korta rader. Texten bryts automatiskt.
d.steps("A. Fakturan kommer in", [
    ("Leverantören skickar", "PDF till fakturaadressen eller e-faktura"),
    ("Inkorgen tar emot", "Annat än PDF och e-faktura stoppas"),
    ("Tolkning", "Belopp, datum och leverantör läses av"),
    ("Kontroll", "Dubblett? Känd leverantör? Rätt bankgiro?"),
    ("Kontering föreslås", "Utifrån leverantörens tidigare fakturor"),
    ("Väntar på attest", "Attestanten får en påminnelse"),
], color="amber", note="Data som rör sig: fakturan som fil och de avlästa uppgifterna. Inget betalas i det här skedet.")

d.steps("B. Fakturan attesteras", [
    ("Attestanten loggar in", "Arbetskonto med tvåfaktor"),
    ("Öppnar fakturan", "Ser bild, kontering och tidigare fakturor"),
    ("Godkänner eller avslår", "Avslag kräver en kommentar"),
    ("Över beloppsgräns?", "Över 50 000 kr krävs en andra attest"),
    ("Klar för betalning", "Hamnar i veckans betalningsförslag"),
], color="purple", note="Data som rör sig: ett beslut och vem som fattade det. Fakturan ligger kvar i systemet.")

d.steps("C. Fakturan betalas", [
    ("Betalningsförslag", "Skapas varje tisdag"),
    ("Två personer signerar", "Ekonomichef och en till"),
    ("Betalfil till banken", "Krypterad förbindelse"),
    ("Banken betalar", "På förfallodagen"),
    ("Återrapport", "Banken bekräftar varje betalning"),
    ("Fakturan stängs", "Bokförs som betald"),
    ("Arkiv", "Sparas i sju år"),
], color="blue", note="Data som rör sig: betalfilen till banken och bankens bekräftelse tillbaka.")

d.callout("Attestloggen",
          "Varje steg ovan loggas: vem, vad, vilken faktura och när. Loggen kan inte ändras i efterhand.")

out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
d.save(out / "stegflode.svg")
