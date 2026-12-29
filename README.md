# i4 Monitor

Liest Daten eines BMW i4 über einen Vgate iCar Pro BLE 4.0 aus. Die App sendet nur Leseabfragen (UDS-Dienst 22) aus einem festen Katalog.

| Ziel | Funktion |
|---|---|
| iPhone-App (Capacitor) | Verbindung zum Dongle, Live-Ansicht, Diagnose, Demo |
| Vercel-Seite | Demo; in Chrome auf Android und Desktop auch mit Dongle |

Safari unterstützt kein Web Bluetooth. Eine PWA kann auf dem iPhone deshalb nicht mit dem Dongle sprechen.

## Entwickeln

Benötigt Node 24.

```sh
npm install
npm run dev
npm test
```

## Installieren mit AltStore Classic oder SideStore

Diese Quelle hinzufügen. Sie zeigt immer auf den neuesten Build:

```
https://github.com/appleslicer1/OBDApp/releases/latest/download/altstore.json
```

Die IPA liegt auch einzeln unter [Releases](https://github.com/appleslicer1/OBDApp/releases/latest). Mit AltStore PAL funktioniert die Quelle nicht, weil die App nicht von Apple notarisiert ist.

## Mit Xcode installieren

Benötigt einen Mac mit Xcode.

1. `npm install && npm run ios:sync && npm run ios:open`
2. In Xcode unter „Signing & Capabilities“ das eigene Team wählen, bei Bedarf die Bundle-ID ändern.
3. iPhone anschließen, als Ziel wählen und starten.

Mit einer kostenlosen Apple-ID läuft die App 7 Tage, danach muss sie neu installiert werden.

## Vercel

Repository importieren. Vercel erkennt Vite, weitere Einstellungen sind nicht nötig.

## Stand der Daten

Alle bestätigten Werte stammen von einem i4 aus 2023. Für andere Baujahre zeigt die Diagnose, was das Auto liefert. Das Vorzeichen des Akkustroms ist noch ungeprüft: Die App nimmt an, dass negative Werte Entladen bedeuten.

## Datenquelle

`src/data/` ist aus [OBDb/BMW-i4](https://github.com/OBDb/BMW-i4) abgeleitet und steht unter [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Felder wurden umgeformt, siehe `scripts/import-obdb.py`. Vor der Veröffentlichung eines Produkts bittet OBDb um eine Nachricht an obdb@clutch.engineering.
