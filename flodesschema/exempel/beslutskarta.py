#!/usr/bin/env python3
"""Exempel 3: beslutskarta. Alla val, läget för vart och ett, och alternativen.

Kör:  python3 beslutskarta.py [utmapp]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from flowchart import Diagram

d = Diagram(
    "Nytt fakturaflöde: beslutskarta",
    "Exempel med påhittat innehåll. Läge 15 januari 2026. Ingenting är upphandlat.",
    width=1460,
)

# Färgerna i kortet säger vem som bestämt vad. Förklara dem alltid överst.
d.legend([
    ("green", "Beslutat av dig"),
    ("purple", "Förslag: planeras, men du har inte bekräftat"),
    ("amber", "Öppet: väntar på ditt svar"),
    ("star", "Alternativ som är värt att titta närmare på"),
])

d.decision_table(
    ["Område", "Planen just nu", "Alternativ som finns", "Bedömning"],
    [
        dict(area="1. Omfattning",
             status=("green", "Beslutat av dig"),
             plan="Bara leverantörsfakturor. Kundfakturor och utlägg hanteras som i dag.",
             options=["Ta med utlägg", "Allt på en gång"],
             verdict=("green", "Behåll"),
             comment="Ett flöde i taget gör det lättare att se vad som fungerar."),
        dict(area="2. Mottagning",
             status=("purple", "Förslag, planeras men ej bekräftat"),
             plan="En fakturaadress för PDF och e-faktura via operatör. Papper skannas av receptionen.",
             options=["★ Bara e-faktura från nya leverantörer", "Skanningstjänst utifrån", "Som i dag"],
             verdict=("red", "Värt att ompröva"),
             comment="Papper och PDF kräver tolkning och ger flest fel. Ett krav på e-faktura i nya avtal minskar arbetet år för år."),
        dict(area="3. Attestregler",
             status=("amber", "Öppet, väntar på svar"),
             plan="En attest upp till 50 000 kr, två däröver. Beloppsgränsen är inte bestämd.",
             options=["En attest för allt", "Två attester för allt", "★ Gräns per kostnadsställe"],
             verdict=("amber", "Behöver ditt svar"),
             comment="Gränsen styr hur mycket chefernas tid som går åt. Bestäm den före upphandlingen."),
        dict(area="4. Betalning",
             status=("green", "Beslutat av dig"),
             plan="Betalfil en gång i veckan, signerad av två personer.",
             options=["Betalning varje dag", "En signatur"],
             verdict=("green", "Behåll"),
             comment="Två signaturer är det viktigaste skyddet mot bedrägeri."),
        dict(area="5. Förvaltning och support",
             status=("amber", "Öppet, väntar på svar"),
             plan="Ingen är utsedd att äga flödet efter införandet.",
             options=["Ekonomichefen äger", "IT äger", "★ Ekonomi äger, IT sköter driften"],
             verdict=("blue", "Avgörs av upphandlingen"),
             comment="Beror på om tjänsten köps som molntjänst eller drivs själv."),
    ],
)

d.footer("Källa: rutinbeskrivningen 2026-01-15 och mötet 2026-01-12. Bedömningarna i högra kolumnen är förslag.")

out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
d.save(out / "beslutskarta.svg")
