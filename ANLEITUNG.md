# Haushaltsbuch auf GitHub Pages und iPhone

Im Repository liegt nur der Programmcode. Deine Daten bleiben auf deinem iPhone.

## Veröffentlichen
1. In GitHub Desktop prüfen: In der Liste „Changes“ darf **nichts aus `Backups`** stehen (der Ordner wird automatisch ausgelassen).
2. Unten eine kurze Beschreibung eintragen, **Commit to main**, dann **Push origin**.
3. Nur beim ersten Mal, auf github.com im Repository: **Settings → Pages → Source: Deploy from a branch → Branch: main, Ordner: / (root) → Save**. Nach 1 bis 2 Minuten steht dort die Adresse.

## Umzug von der alten App
Neue Adresse heißt neue App mit leerem Speicher. Deine alten Buchungen kommen über ein Backup mit. **Das alte Repository erst nach Schritt 5 löschen.**

1. Alte App öffnen: **Mehr → Backup kopieren / teilen**. Entweder „In Dateien sichern“ oder „Kopieren“ wählen.
2. Neue Adresse in **Safari** öffnen, Teilen-Symbol, **Zum Home-Bildschirm**.
3. Die neue App **über das neue Symbol** öffnen (nicht in Safari, dort wäre ein eigener Speicher). „Überspringen“, dann auf der Startseite **Backup übernehmen**.
4. Datei wählen oder Text einfügen. Die Vorschau zeigt Anzahl und Zeitraum der Buchungen. Passt das, auf **Wiederherstellen** tippen.
5. Buchungen, Kontostände, Fixkosten und ein paar Bonfotos vergleichen. Danach in der neuen App ein eigenes Backup erstellen.
6. Erst jetzt das alte Symbol und das alte Repository löschen.

Einmal kurz mit Internet offen lassen: Die Bonerkennung lädt sich im Hintergrund (rund 6 MB). Danach geht alles offline.

## Erste Schritte
1. **Plan → Fixkosten & Abos → Gehalt**: Zahltag festlegen. Kommt es am Monatsende, bei **Tag im Monat** „Letzter Werktag“ wählen.
2. **Plan → Fixkosten & Abos**: Miete, Abos und andere feste Zahlungen eintragen. Sie zählen zu den Fixkosten, nicht zu den Budgets.
3. **Mehr → Konten verwalten**: aktuellen Kontostand eintragen, Tagesgeldkonten, Depots und Karten anlegen. Geld aufs Tagesgeld immer als **Umbuchung** eintragen, nicht als Ausgabe.
4. **Plan → Budget**: Beträge für Lebensmittel, Freizeit usw. festlegen. Dieses Geld ist dann reserviert, jede Ausgabe geht aus dem passenden Budget.
5. **Mehr → Gemeinsame Kosten**: Person anlegen und Aufteilung festlegen.
6. **Mehr → Projekte**: „Umzug“ mit eigenem Budget anlegen.
7. **Mehr → Daten & Backup**: Backup mit Passwort erstellen.

**Monatswechsel:** Ist vom Vormonat etwas übrig, zeigt **Start** eine Karte. Betrag antippen, **Umbuchung eintragen**, dann bei deiner Bank überweisen.

**Geldfluss:** **Start → Geldfluss ansehen** zeigt, woher dein Geld kommt und wohin es geht. Blass ist geplant, kräftig ist schon gebucht.

**Diktieren:** Auf **+** tippen, ins Feld **Diktieren oder tippen**, dann das Mikrofon der iPhone-Tastatur. Beispiel: „Gestern bei Rewe 23 Euro 50“.

**Kassenbon:** Auf **+** und die Kamera tippen. Betrag, Händler und Datum werden auf dem Gerät ausgelesen, danach kurz prüfen.

**Ausgaben ansehen:** Alle unter **Buchungen**, die letzten auf **Start**, pro Budget durch Antippen des Budgets.

## Backup
Einmal im Monat ein Backup in „Dateien“ oder iCloud Drive legen. Die App erinnert daran. Backups gehören **nie** in das öffentliche Repository.

## Wenn am Code etwas geändert wurde
```
npm test
npm run release
```
`release` trägt den neuen Stand in `haushaltsbuch/sw.js` ein. Ohne diesen Schritt bekommt das iPhone das Update nicht. Danach committen und pushen. In der App erscheint „Neue Version verfügbar“. Lokal ansehen: `node tools/serve.mjs`, dann http://localhost:8123/assistent/ öffnen.
