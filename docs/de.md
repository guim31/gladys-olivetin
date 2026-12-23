# OliveTin

[OliveTin](https://www.olivetin.app/) bietet über eine Weboberfläche einfachen
und sicheren Zugriff auf vordefinierte Shell-Befehle: Jede „Aktion“ seiner
`config.yaml` wird zu einer Schaltfläche. Diese Integration bringt diese
Aktionen nach Gladys: Jede wird zu einem Gerät mit dem Ergebnis ihrer letzten
Ausführung, eine Szene kann **eine Aktion starten** (mit Argumenten, und auf ihr
Ende warten), Szenen können reagieren, wenn eine Ausführung **erfolgreich** ist
oder **fehlschlägt** (mit dem Ende ihrer Ausgabe), und ein Dashboard-Widget
zeigt ihr letztes Ergebnis mit einer Schaltfläche **Starten**.

Getestet mit einem echten OliveTin 3000.24 (Docker, Gastzugang und lokale
Benutzer mit API-Schlüsseln); noch nicht mit einer echten Gladys-Instanz:
Rückmeldungen gern in
[den Issues](https://github.com/guim31/gladys-olivetin/issues).

## Was du brauchst

- Gladys Assistant 5.1.0 oder neuer.
- OliveTin 3000 (3k) oder neuer, vom Gladys-Rechner aus erreichbar. OliveTin 2k
  (die ältere API) wird nicht unterstützt.
- Wenn OliveTin eine Anmeldung verlangt: einen lokalen Benutzer mit `apiKey`
  für Gladys.

**Sicherheit.** OliveTin führt Shell-Befehle auf seinem Server aus. Deshalb
startet Gladys nichts, bevor du **Gladys darf die Aktionen starten** aktivierst,
deshalb lässt sich kein Gerät dieser Integration schalten (weder ein
Sprachassistent noch ein versehentliches Tippen kann einen Befehl starten), und
deshalb fragt jede Schaltfläche des Widgets nach einer Bestätigung. Der
eigentliche Schutz bleiben die Berechtigungen, die OliveTin dem Benutzer des
Schlüssels gibt: Gib Gladys einen Benutzer, der nur starten darf, was er soll.

Bei jeder Aktualisierung (standardmäßig jede Minute) liest die Integration die
letzten 100 Ausführungen (eine Anfrage) und alle 10 Minuten die Aktionen
selbst; alle 5 Sekunden, solange eine Aktion läuft. OliveTin setzt seiner API
keine Anfragegrenze.

## Erste Schritte

### 1. OliveTin vorbereiten

Gib den Aktionen, die du in Gladys möchtest, eine `id:` (`id: backup_nas`): Die
ID benennt das Gerät und behält seinen Verlauf, wenn du die Aktion umbenennst.
Eine Aktion ohne ID erhält eine aus Titel und Befehl, die sich mit ihnen ändert.

Verlangt OliveTin eine Anmeldung (`authRequireGuestsToLogin`), erstelle einen
lokalen Benutzer für Gladys mit API-Schlüssel und eine Zugriffskontrollliste,
die ihm erlaubt, die betroffenen Aktionen zu sehen (`view`), zu starten
(`exec`) und ihre Protokolle zu lesen (`logs`):

```yaml
authLocalUsers:
  enabled: true
  users:
    - username: gladys
      usergroup: automation
      apiKey: '{{ .Env.OLIVETIN_GLADYS_KEY }}'
accessControlLists:
  - name: automation
    matchUsergroups: [automation]
    permissions: { view: true, exec: true, logs: true }
```

Ohne Anmeldung handelt Gladys als Gast von OliveTin, mit dessen
Berechtigungen. OAuth2, vertrauenswürdige Header und JWT sind für Browser
gedacht: Nutze für Gladys einen API-Schlüssel.

### 2. Die Integration konfigurieren

Öffne in Gladys die Integration → **Konfiguration**:

- **OliveTin-Adresse**: die Adresse, mit der du OliveTin öffnest
  (`http://192.168.1.2:1337`); zu einer reinen IP-Adresse wird Port 1337
  ergänzt. Ein Unterpfad hinter einem Reverse-Proxy funktioniert.
- **API-Schlüssel (optional)**: der `apiKey` des Benutzers, falls vorhanden.
- **Verfolgte Aktionen (IDs)**: leer, um alle auf einem Dashboard angezeigten
  Aktionen zu verfolgen (höchstens 50), oder die zu verfolgenden IDs, durch
  Kommas getrennt. Versteckte Aktionen (`hidden: true`) werden nur verfolgt,
  wenn sie aufgeführt sind.
- **Gladys darf die Aktionen starten**: standardmäßig aus; aktiviere es, um die
  Szenenaktion und die Widget-Schaltflächen zu nutzen.

Klicke auf **Verbindung testen**: Es zeigt, als wer Gladys handelt, und listet
die Aktionen der Dashboards mit ihrer ID, die verfolgten markiert.

### 3. Die Geräte hinzufügen

Im Tab **Entdecken** ein Gerät pro verfolgter Aktion: Füge die gewünschten
hinzu. Die Auslöser und die Szenenaktion funktionieren für die hinzugefügten
Geräte.

## Die Geräte

Jede Aktion wird zu einem Gerät (Modell „OliveTin action“) mit:

| Funktion                      | Inhalt                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| Letzte Ausführung             | Erfolgreich, Fehlgeschlagen, Zeitüberschreitung, Nicht gestartet, Läuft, In Warteschlange, Nie gestartet |
| Letzte Ausführung erfolgreich | 1, wenn die letzte gelaufene Ausführung mit Code 0 endete                                                |
| Läuft                         | 1, solange eine Ausführung läuft oder in einer Warteschlange wartet                                      |
| Exit-Code                     | Exit-Code der letzten gelaufenen Ausführung                                                              |
| Letzter Start                 | Start der letzten Ausführung (Tag/Monat hh:mm)                                                           |
| Dauer der letzten Ausführung  | in Sekunden                                                                                              |

„Nicht gestartet“ ist ein von OliveTin abgelehnter Start: Ratenlimit,
Parallelitätslimit, fehlende Berechtigung oder ungültiges Argument. Er
verdeckt nicht das Ergebnis der letzten gelaufenen Ausführung. Die Namen folgen
**Sprache der Namen**, beim Hinzufügen eines Geräts festgelegt.

## Dashboard

Das Widget **OliveTin-Aktionen** listet die verfolgten Aktionen (oder die in
seinen Einstellungen gewählten), die fehlgeschlagenen zuerst, mit dem Ergebnis
ihrer letzten Ausführung, ihrer Uhrzeit und ihrer Dauer. Wenn das Starten
erlaubt ist, eine Schaltfläche **Starten** (mit Bestätigung) für die ersten drei
Aktionen, die ohne einzugebenden Wert laufen können (jedes Argument hat einen
Standardwert), und eine Schaltfläche **Aktualisieren**. Die Einstellungen
blenden die Starten-Schaltflächen oder die Aktualisieren-Schaltfläche aus.

## Szenen

### Auslöser

- **Eine OliveTin-Aktion ist erfolgreich**: Eine Ausführung einer verfolgten
  Aktion endet mit Exit-Code 0, egal wer sie gestartet hat (Gladys, die
  Weboberfläche, ein Cron von OliveTin…).
- **Eine OliveTin-Aktion schlägt fehl**: Eine Ausführung schlägt fehl
  (Exit-Code, Zeitüberschreitung) oder startet nicht (Limit, Berechtigung,
  Argument).

Beide lassen sich auf bestimmte Aktionen beschränken und liefern den Namen der
Aktion, den Status, den Exit-Code, die Dauer, das Ende der Ausgabe (500 Zeichen)
und wer sie gestartet hat. Schalte **Ausgabe an die Szenen übergeben** aus,
wenn deine Befehle Geheimnisse ausgeben.

### Aktionen

**OliveTin-Aktion starten** startet eine verfolgte Aktion. **Argumente (JSON)**:
Werte für die Argumente der Aktion, z. B. `{"host": "web1"}`; die Standardwerte
der Aktion ergänzen den Rest (OliveTin selbst wendet sie über seine API nicht
an). Mit **Auf das Ende warten** wartet die Szene bis zu 90 Sekunden und erhält
das Ergebnis: beendet, erfolgreich, Status, Exit-Code, Dauer, Ausgabe. Ein
fehlgeschlagener Befehl ist kein Fehler der Szene: Prüfe die Ausgabe
**Erfolgreich**. Ein abgelehnter Start (nicht erlaubt, unbekanntes Argument,
Limit, OliveTin antwortet nicht) beendet die Szene mit dem Grund.

### Szenenideen

- Jede Nacht `backup_nas` starten, auf das Ende warten und eine Nachricht mit
  der Ausgabe senden, wenn sie nicht erfolgreich ist.
- Wenn eine OliveTin-Aktion fehlschlägt, ihren Namen und das Ende ihrer Ausgabe
  an Telegram senden.
- Wenn die Alarmanlage scharf geschaltet wird, die Aktion starten, die den
  Medienserver herunterfährt.

## Fehlerbehebung

- **„OliveTin verlangt eine Anmeldung“**: Füge den API-Schlüssel eines lokalen
  Benutzers ein; prüfe, dass der Benutzer existiert und der Schlüssel geladen
  ist (Diagnoseseite von OliveTin).
- **„API-Schlüssel von OliveTin nicht erkannt“**: OliveTin antwortet als Gast;
  der Schlüssel passt zu keinem `apiKey`.
- **„keine OliveTin-3k-API unter dieser Adresse“**: falsche Adresse oder
  OliveTin 2k.
- **Eine Aktion fehlt**: Die Aktion muss auf einem Dashboard stehen oder per ID
  aufgeführt sein (versteckte Aktionen); der Benutzer des Schlüssels braucht
  `view` darauf.
- **Uhrzeiten um einige Stunden verschoben**: OliveTin liefert seine Daten ohne
  Zeitzone, in der seines Servers (UTC in seinem Docker-Image, außer `TZ` ist
  gesetzt). Die Integration lernt sie aus der ersten Ausführung, die sie
  starten sieht; bis dahin nimmt sie die Zeitzone von Gladys an.

## Grenzen

- Bei jeder Aktualisierung werden die letzten 100 Ausführungen von OliveTin
  gelesen: Laufen andere Aktionen dazwischen mehr als 100-mal, kann den
  Auslösern das Ende einer verfolgten Aktion entgehen.
- Keine Stopp-Schaltfläche: Eine Ausführung lässt sich nur in OliveTin stoppen.
- Aus Entitäten erzeugte Aktionen werden verfolgt, wenn sie auf einem Dashboard
  stehen; höchstens 50 Aktionen.
- Die Szenenaktion wartet höchstens 90 Sekunden; eine längere Ausführung melden
  die Auslöser.
- Nicht mit OliveTin oder seinen Autoren verbunden.
