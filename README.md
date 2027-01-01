# Stromfluss

Eine gemeinsame Live-Anzeige für EcoFlow STREAM, Shelly und SENEC P4.

    Hausverbrauch = PV gesamt − Akkuladung + Netz − Wallbox

## Ausprobieren

Benötigt nur [Node.js](https://nodejs.org) ab Version 20, kein `npm install`.

    npm run demo

Dann <http://localhost:8080> öffnen. Demo-Werte sind erfunden und so gekennzeichnet.

## Mit den eigenen Geräten

Die App muss auf einem Rechner **im Heimnetz** laufen (Raspberry Pi, NAS, PC), weil der Shelly nur dort erreichbar ist.

1. `config.example.json` nach `config.json` kopieren und ausfüllen. Die Datei enthält Zugangsdaten und wird nicht eingecheckt.
2. `npm run check` zeigt je Gerät die Rohdaten und wie sie ausgewertet werden.
3. `npm start`, dann am Handy `http://<IP-des-Rechners>:8080` öffnen und „Zum Home-Bildschirm“ wählen.

| Gerät | Zugang | Takt |
|---|---|---|
| Shelly | lokale IP-Adresse; die Anmeldung am Gerät muss ausgeschaltet sein | 5 s |
| EcoFlow | Access Key und Secret Key vom EcoFlow-Entwicklerportal (developer-eu.ecoflow.com), Seriennummer nur bei mehreren Wechselrichtern nötig, sonst leer lassen | 30 s |
| SENEC P4 | kostenloses Abo „SENEC.Connect“ auf developer.senec.com, Schlüssel aus dem Profil | 70 s |

SENEC erlaubt laut Nutzerberichten 45.000 Abfragen im Monat. 70 s bleiben darunter, solange nichts anderes denselben Schlüssel nutzt.

### Ansichten

- `/` zeigt den Stromfluss auf dem Bild des Grundstücks, mit der Auswahl Aktuell, Heute und Historische Daten. Das Bild liegt als `public/garten.jpg` (1670 × 942) nur auf dem eigenen Gerät und wird nicht eingecheckt. Die Positionen der Karten und Leitungen stehen in `public/haus.js` unter `PLACES`.
- „Ertrag je kWp“ in „Historische Daten“ vergleicht die Anlagen. Die Modulleistung wird dort eingetragen und liegt als `anlagen.json` beim Verlauf.
- In „Historische Daten“ lassen sich die PV-Anlagen einzeln abwählen. Das betrifft nur die Erzeugung, die Auswahl merkt sich der Browser.
- `/kreise` zeigt die schlichte Ansicht ohne Bild.

### Verlauf

Alle 10 Sekunden werden die Leistungen zu Energiemengen aufsummiert und in 5-Minuten-Abschnitten gespeichert, eine JSON-Datei je Tag. Auf dem NAS liegen sie im Docker-Volume `releases` unter `/releases/history`, sonst im Ordner `history`. Wird das Volume gelöscht, ist der Verlauf weg.

- Ladevorgänge der Wallbox stehen in `wallbox.json` im selben Ordner. Ein Vorgang endet, wenn das Auto abgesteckt wird oder 30 Minuten nichts lädt. Der Bericht lässt sich als PDF speichern und ist kein geeichter Nachweis.
- Der Zählerstand der Wallbox ist virtuell, also aus der geladenen Energie berechnet, und in App und PDF so gekennzeichnet. Private Ladevorgänge lassen sich abwählen: Sie fehlen dann in Liste und Summe des PDF, der Zähler läuft trotzdem weiter.
- Zeiten, in denen die App nicht läuft, fehlen und werden nicht geschätzt.
- Der Verbrauch zählt nur, wenn alle eingeschalteten Geräte Werte liefern.
- Die Werte sind berechnet und können leicht von geeichten Zählern abweichen.

### Dauerbetrieb auf dem NAS (Docker)

Das NAS braucht Docker, bei Synology heißt das Paket „Container Manager“, bei QNAP „Container Station“.

1. Alle Dateien dieses Projekts in einen Ordner auf dem NAS kopieren, z. B. `docker/stromfluss`.
2. Dort `config.json` anlegen (siehe oben). Ohne diese Datei startet die Demo.
3. Projekt starten:
   - **Synology:** Container Manager → Projekt → Erstellen → den Ordner wählen → vorhandene `docker-compose.yml` verwenden.
   - **Per SSH:** im Ordner `docker compose up -d`
4. `http://<IP-des-NAS>:8080` öffnen.

Nach einem Neustart des NAS startet die App von selbst.

**Automatische Aktualisierung:** `nas/start.mjs` prüft alle 5 Minuten den in `docker-compose.yml` genannten Branch. Neue Versionen werden getrennt gespeichert, im Demo-Modus getestet und erst dann aktiv; bei einem Absturz geht es zurück zur vorigen. Der hochgeladene Ordner wird nur gelesen, `config.json` und `public/garten.jpg` bleiben also unverändert. Eine geänderte `config.json` übernimmt die App nach wenigen Sekunden selbst. Änderungen an `docker-compose.yml` und `nas/start.mjs` kommen nicht automatisch, dafür die Datei von Hand ersetzen und das Projekt neu erstellen.

Geräte prüfen: im Terminal des Containers `node /data/src/check.js` oder per SSH `docker compose exec stromfluss node /data/src/check.js`.

### Aufbau

| Wert | Quelle |
|---|---|
| PV 1 | EcoFlow STREAM |
| PV 2 (zwei Module) | Shelly, misst nur die Erzeugung (`"role": "pv"`) |
| PV 3, Akku, Netz | SENEC P4 |
| Wallbox | über SENEC, erscheint automatisch, wenn SENEC sie meldet |
| Hausverbrauch | berechnet aus allen Werten, ohne Wallbox |

Der Hausverbrauch kann höher sein als in der SENEC-App: Kennt SENEC die Erzeugung von EcoFlow und Shelly nicht, fehlt sie dort im Verbrauch. Voraussetzung für die Berechnung ist, dass beide Anlagen hausseitig vom SENEC-Netzzähler einspeisen.

Hat das STREAM-Modell einen eigenen Akku, bei `ecoflow` `"hasBattery": true` setzen.

Weitere Shelly-Einstellungen:

- `"component": "em1:0"`: nur nötig, wenn der Shelly mehrere einzelne Kanäle misst.
- `"role": "grid"`: falls er einmal am Hausanschluss misst (positiv = Bezug, mit `"invert": true` umgekehrt).

Nicht genutzte Geräte mit `"enabled": false` abschalten.

## Grenzen

- SENEC und EcoFlow kommen aus der Cloud und sind älter als der Shelly-Wert. Bei schnellen Lastwechseln weicht der Hausverbrauch bis zur nächsten Abfrage ab.
- Der STREAM Mikrowechselrichter liefert über den HTTP-Abruf keine Werte. Die App empfängt dann seine laufenden Meldungen (MQTT, Port 8883 nach außen). Ohne geöffnete EcoFlow-App kommen sie laut Nutzerberichten nur etwa alle 15 Minuten.
- Fehlt eine Quelle, zeigt die App beim Hausverbrauch „–“ statt einer falschen Zahl.
- Die Seite hat keine Anmeldung. Nicht per Portfreigabe ins Internet stellen, für unterwegs ein VPN nutzen.
- Die App liest nur, sie steuert nichts.
