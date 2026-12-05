# AquaLibra — Interaktiva Handböcker & Verktyg för Poolbygge

## Syfte med projektet
**AquaLibra** är en öppen teknisk webbportal med interaktiva handböcker, ritverktyg, kalkylatorer och kunskapskontroll för poolbygge, teknikrum/VVS och vattenkemi. Allt innehåll, alla regler och beräkningar utgår **uteslutande från Folkpools system** (Thermopool Dura & Luxe). Alla resultat, ritningar och inställningar lagras lokalt i webbläsarens `localStorage`.

## Projektstruktur

```text
AIPool/
├── index.html                    # Startsida, kunskapsöversikt, PDF-bibliotek & lagringsinställningar
├── knowledge-check.html          # Gemensam & sökbar kunskapskontroll med kunskapsnivåer och historik
├── README.md                     # Projektbeskrivning
├── handbooks/
│   ├── pool.html                 # Handbok: Pool (Thermopool Dura & Luxe, modul 1–7 inkl. slangdragning)
│   ├── technical-room.html       # Handbok: Teknikrum & VVS (flödesschema, bypass, limning, vinter)
│   ├── liner.html                # Handbok: Liner (förberedelser, snäpp-in-list, påsliner & svetsning)
│   └── pool-cover.html           # Handbok: Pooltak & Övertäckning (skjutbara tak, lamelltak, snölast)
├── tools/
│   ├── pool-designer.html        # Poolbyggare (2D/3D WebGL, betong, armering, PEM-slang & bockningsguide)
│   └── chemistry-room.html       # Kemrummet (vattenbalans, felsökning, bypass/klorinator & säsong)
└── assets/
    ├── css/
    │   └── site.css              # Gemensam CSS, enhetlig typografi & responsiv layout
    ├── js/
    │   ├── calculator.js         # Beräkningsmotor för betong, B-järn & väggarmering
    │   ├── component-rules.js    # Regelmotor för bräddavlopp, inlopp, belysning, jetstream & trappor
    │   ├── cookies.js            # Lokal lagring (localStorage) för kunskapskontroll, inställningar & ritning
    │   ├── handbook.js           # Modulscroll, flytande modulindikator & helskärms-lightbox
    │   ├── knowledge-check.js    # Realtidssökning, filtrering och historik på knowledge-check.html
    │   ├── knowledge-data.js     # Samlad frågebank (49 frågor från Pool & Teknikrum)
    │   ├── nav.js                # Gemensam toppnavigering & global sökning
    │   ├── pool-designer.js      # 2D/3D WebGL-ritverktyg, kaplista, betong & 3D-modell
    │   ├── search-index.js       # Sökindex över alla handböcker, verktyg och frågor
    │   └── tailwind-config.js    # Gemensam Tailwind-konfiguration
    └── pdf/                      # Tekniska PDF-manualer
```

## Köra lokalt
Eftersom webbläsare kan begränsa lokal lagring (`localStorage`) när HTML-filer öppnas direkt via `file://`, rekommenderas att köra projektet via en lokal webbserver:

```bash
python -m http.server 8080
```

Öppna sedan `http://localhost:8080` i webbläsaren.
