# i4 Monitor

Liest Daten eines BMW i4 über einen Vgate iCar Pro BLE 4.0 aus. Die App liest nur: Werte aus einem festen Katalog (UDS-Dienst 22) und die Liste gespeicherter Fehler (Dienst 19). Löschen und Schreiben sind nicht eingebaut.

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

Bestätigt an einem i4 von 2023 (OBDb) und einem von 2024: Ladestand, Spannung, Strom, Energieinhalt, Kapazität, Akkutemperatur, Reifen, Tempo, Kilometerstand und Außentemperatur. Der i4 von 2024 lehnt die Abfragen für Ladeanschluss (`14`), Bordcomputer und den Großteil der Klimawerte ab, Ladegerät, Antrieb und Türen antworten nicht.

Abweichung von OBDb: Der Akkustrom (`07.E561`) wird als 32-Bit-Wert gelesen, weil 16 Bit ab 327 A überlaufen. Positiv heißt Entladen, negativ Laden.

Akkugesundheit (`E545`) und Zellspannung (`E553`) stammen aus [einer Messung in OBDb/BMW-i4#40](https://github.com/OBDb/BMW-i4/issues/40) und liefern an dem i4 von 2024 plausible Werte. Mit einer Werkstattmessung verglichen sind sie nicht.

## Fahrten und Standort

Mit eingeschaltetem Standort zeichnet die App Fahrten auf. Die Daten liegen nur im Speicher des Browsers oder der App. Die Karte lädt ihre Bilder von OpenStreetMap, dort ist also sichtbar, welcher Kartenausschnitt abgerufen wird.

## Datenquelle

`src/data/` ist aus [OBDb/BMW-i4](https://github.com/OBDb/BMW-i4) abgeleitet und steht unter [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Felder wurden umgeformt, siehe `scripts/import-obdb.py`. Vor der Veröffentlichung eines Produkts bittet OBDb um eine Nachricht an obdb@clutch.engineering.
