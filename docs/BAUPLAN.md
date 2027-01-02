# Bauplan Haushaltsbuch v2

Offline-PWA (iPhone, Home-Bildschirm, GitHub Pages) für EINE Person. Vanilla ES-Module, kein Build, keine Laufzeit-Abhängigkeiten
außer dem lokalen `vendor/tesseract`. Alles deutsch, Du-Form, UTF-8 mit echten Umlauten. Keine Netzwerkaufrufe außer eigenen Dateien.

## Ordner
```
haushaltsbuch/            <- NUR das wird veröffentlicht
  index.html  manifest.webmanifest  sw.js  icon-*.png
  css/app.css
  js/main.js              Start, Router, Rendern
  js/store.js             IndexedDB, Speichern, Schnappschüsse
  js/core/*.js            reine Logik, KEIN DOM, kein Date.now() ohne Parameter `today`
  js/ui/*.js              Ansichten
  js/ocr.js               Bonerkennung
tests/*.test.js           node --test (Node 20)
```

## Grundregeln
- Beträge sind IMMER ganze Cent (integer, > 0; Richtung ergibt sich aus dem Typ). Datum immer `YYYY-MM-DD`-String. Datumsrechnung mit
  UTC-Date bzw. reiner Arithmetik, nie Zeitzonen-abhängig. "Heute" im UI = lokales Datum.
- Kernfunktionen sind rein: `(state, …, today)`; Mutationen nur in `core/actions.js`, sie verändern `state` direkt und werfen `Error`
  mit deutscher Meldung bei ungültigen Eingaben.
- Nutzertext nur über `textContent` oder `esc()`. Keine Inline-Handler, keine `style="…"`-Attribute in HTML-Strings (CSP!) –
  dynamische Breiten per `el.style.setProperty` oder SVG-Attribute.
- CSP: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' data:; manifest-src 'self'; base-uri 'none'; form-action 'none'`

## Datenmodell (state)
```js
{ schema: 2, createdAt, 
  settings: { startDay:1 /*1..28*/, defaultAccount:'konto', withdrawAccount:'konto', hideAmounts:false, theme:'auto', voice:false,
              lastBackup:null, essentialsMonths:3 /*Notgroschen-Ziel in Monatsausgaben*/, onboarded:false },
  accounts: [{ id, name, type:'giro'|'spar'|'bar'|'kredit', opening:null|cents (kann negativ sein), openingDate:null|date,
               cut, offset, debitDay:28, debitAccount:'konto' /* nur kredit */, archived:false }],     // 'bar' (Bargeld) existiert immer
  categories: [{ id, name, icon /*Emoji*/, kind:'expense'|'income', group:'fix'|'bedarf'|'wunsch' /*nur expense*/, archived:false }],
  tx: [{ id, type:'expense'|'income'|'transfer'|'settlement', amount, date, accountId|null, toAccountId /*transfer*/, categoryId,
         payee, note, fund:'month'|'reserve'|'goal:<id>', split:null|{ paidBy:'me'|personId, shares:{ me:cents, [personId]:cents } },
         projectId:null, recurringId:null, occDate:null, photoId:null, personId+direction:'in'|'out' /*settlement*/, created }],
  recurring: [{ id, type:'expense'|'income'|'transfer', name, amount, interval:1|2|3|6|12, start:date|null, end:null|date, accountId, toAccountId,
                categoryId, fund, split /* {paidBy, pct:{me:0..100,[pid]:…}} | null */, paused:false, cancelBy:null|date, bookedUntil:null|date, note }],
  plan: { start:'YYYY-MM', savingsStart, reserveStart, versions:[{ from:'YYYY-MM', savings, reserve, budgets:{[catId]:cents} }], // sortiert
          overrides:{ 'YYYY-MM': { savings?, reserve? } } },
  adjust: [{ id, pot:'savings'|'reserve', amount /*+/-*/, date, note }],
  goals: [{ id, name, icon, target, deadline:null|date, created, done:false }],
  allocations: [{ id, goalId, amount /*+/-*/, date }],
  projects: [{ id, name, icon, budget, start:null, end:null, closed:false }],
  people: [{ id, name, defaultMyPct:50 }] }
```

## Fachliche Regeln (Finanzlogik, verbindlich)
1. **Budgetmonat ("Periode")** `YYYY-MM`. startDay=1: Kalendermonat. startDay 2..15: Periode M = startDay.M bis Vortag im Folgemonat.
   startDay 16..28: Periode M beginnt am startDay des VORmonats (Gehalt am 27.9. gehört zu Oktober).
2. **Wiederkehrendes**: Vorkommen k = Start + k*interval Monate, IMMER vom Startdatum aus gerechnet, Tag auf Monatsende gekappt
   (31.1. → 28.2. → 31.3.). `materialize(state,today)` bucht alle Vorkommen mit `bookedUntil < occ <= today` (und <= end) als tx und setzt
   bookedUntil. Gelöschte Buchungen kommen nie wieder. Pausiert: nichts buchen, aber bookedUntil mitziehen. start=null: nie buchen.
   Bei Vorlagen mit split werden Cent-Anteile aus pct berechnet. Betragsänderung wirkt nur auf künftige Buchungen.
3. **Budgetwirksamer Betrag** `budgetAmount(tx)`: expense → bei split `shares.me`, sonst amount. Transfer/Settlement/Income → 0. fund≠'month' zählt nicht
   gegen das Monatsbudget.
4. **Einnahmen einer Periode** = gebuchte income-tx + noch ausstehende wiederkehrende Einnahmen bis Periodenende.
5. **verfügbar(M)** = Einnahmen − Sparrate − Rücklagenrate (Version der Periode, sonst Override). Nicht bei 0 kappen.
6. **frei(M)** = verfügbar − ausgegeben (fund=month) − noch ausstehende wiederkehrende Ausgaben der Periode (fund=month, mein Anteil).
   **proTag** = max(0,frei)/verbleibende Tage inkl. heute (abgerundet auf Cent). Zukünftig datierte tx in der Periode zählen als ausgegeben.
7. **Töpfe**: savings = savingsStart + Σ Sparrate(plan.start..aktuelle Periode inkl.) + adjust − Ausgaben mit fund goal:*.
   reserve = reserveStart + Σ Rücklagenrate(inkl. aktuelle) + Σ Überschuss(ABGESCHLOSSENE Perioden; Überschuss = verfügbar − ausgegeben) + adjust − Ausgaben fund=reserve (mein Anteil).
   Perioden ganz ohne Einnahmen (Summe Einnahmen = 0) tragen weder Rate noch Überschuss bei. Ausgaben aus Töpfen nur ab plan.start zählen.
   Ziel-Stand = Σ allocations − Ausgaben fund=goal:id. `unallocated` = savings − Σ Ziel-Stände.
8. **Kreditkarte**: Belastungsmonat = Monat des Datums, +1 falls Tag >= cut, + offset; Tag debitDay. Offen = Belastungsdatum > today
   (Ausgaben mit paidBy me + Transfers von der Karte − Transfers auf die Karte bzw. Gutschriften). Zeigt Summen je Belastungsmonat.
9. **Kontostand** (nur wenn opening != null; Bargeld: null=0): opening + Bewegungen mit date >= openingDate (null = alle) und date <= today: Einnahmen, −Ausgaben (GESAMTbetrag, wenn paidBy me;
   0 wenn andere gezahlt haben), Transfers, Settlements; bei Konten mit verknüpften Karten − Kartenbelastungen mit Belastungsdatum in [openingDate, today].
   `realAvailable(konto)` = Kontostand − offene Karten, die von dort abgebucht werden.
10. **Gemeinsame Kosten**: Saldo Person p = Σ shares[p] (paidBy me) − Σ shares.me (paidBy p) − settlements in + settlements out. >0: p schuldet mir.
    `splitShares(total, pct)` größter-Rest-Verfahren, Summe exakt total. Einkommensbasiert: `pctByIncome(mine, theirs)`.
11. **Notgroschen**: Reichweite = reserve / Ø notwendige Monatsausgaben (Gruppen fix+bedarf, letzte bis zu 3 abgeschlossene Perioden mit Buchungen; sonst Fixkosten-Monatsäquivalent).
12. **Empfohlene Rücklagenrate** = Σ amount*Anteil/interval aller aktiven Ausgaben-Vorlagen mit interval>1.
13. **Prognose Monatsende** = ausgegeben + ausstehende Fixkosten + variabler Tagesschnitt (nicht-wiederkehrende Ausgaben bisher / vergangene Tage) * restliche Tage. Vor dem 5. Tag Schnitt der
    Vorperioden verwenden, falls vorhanden, sonst null.

## Kern-API (Dateien in js/core)
- `money.js`: `parseMoney(str)->cents|null` ("1.234,56", "12,5", "12.50", "7", "1.234" = 1234 €), `fmt(cents,{sign,round})` (de-DE EUR), `toInput(cents)` ("12,50")
- `dates.js`: `addDays, addMonths(date,n) (gekappt), diffDays, periodOf(date,startDay), periodRange(key,startDay)->{from,to}, shiftPeriod(key,n), periodLabel(key), weekRange(date) (Mo–So), today()` 
- `model.js`: `emptyState(today)`, `DEFAULT_CATEGORIES`, `uid()`, `validateState(state)->state` (wirft bei Strukturfehlern/ungültigen Beträgen; füllt fehlende optionale Felder)
- `calc.js`: `txOfPeriod, budgetAmount, planFor(state,key)->{savings,reserve,budgets}, incomeOf, spentOf, upcoming(state,from,to)->[{recurring,date,amount,myAmount}], summary(state,key,today)->
  {key,from,to,isCurrent,isPast,income,incomeBooked,savings,reserve,available,spent,spentFixed,spentVariable,upcoming,free,daysLeft,perDay,forecast,forecastFree,savingsRate(0..1|null),fixedRatio(0..1|null)},
  categoryStatus(state,key,today)->[{category,spent,upcoming,budget,left,ratio}], pots(state,today)->{savings,reserve,unallocated,goals:{id:cents},closed:[{key,surplus}],rangeMonths,essentialsAvg,emergencyTarget},
  accountBalance, realAvailable, cardStatus(state,card,today)->{open,byMonth:[{key,date,amount}]}, goalStatus(state,goal,today)->{saved,left,ratio,monthsLeft,perMonth,late},
  projectStatus, personBalance, recurringMonthly(state)->{fixed,income,yearly}, suggestedReserve, groupShares(state,key,today)->{fix,bedarf,wunsch,sparen in 0..1 der Einnahmen},
  weekly(state,today)->{thisWeek,lastWeek,weekBudget,streak,top:[{category,amount}]}, trend(state,n,today)->[{key,income,spent,saved,free}], topPayees(state,key), suggestBudgets(state,today)->{catId:cents} (Median letzte 3 abgeschl. Perioden, auf 5 € gerundet),
  affordability(state,amount,today)->{verdict:'ja'|'knapp'|'nein',freeAfter,perDayAfter,fromReserve,monthsToSave,text}`
- `insights.js`: `insights(state,today)->[{id,level:'good'|'info'|'warn'|'bad',title,text,link}]` nach Wichtigkeit sortiert. Regeln: Budget überschritten / Tempo zu hoch; Kategorie ≥80 % / >100 %; Fixkosten fällig in 7 Tagen und
  ob gedeckt; Kategorie >30 % über Ø der letzten 3 Perioden (min. 20 €); Jahreskosten ohne ausreichende Rücklagenrate; Notgroschen unter Ziel; Fixkostenquote > 50 %; Sparquote; offene Karten > Kontostand;
  Kündigungsfrist in 30 Tagen; Ziel im Verzug; offener Saldo mit Person > 30 Tage; mögliche Doppelbuchung (gleicher Betrag+Empfänger+Tag); Backup älter als 30 Tage; Wochenserie unter Budget.
- `quick.js`: `parseQuick(text,state,today)->{type,amount,payee,categoryId,date,accountId,toAccountId,fund,shared:boolean}|null`. Portiert die alte Logik ("23,50 rewe gestern karte 1", "50 abgehoben", "gemeinsam", "Einnahme 100 …",
  "zwölf euro döner"; Vergangenheits-Deutung: "gestern","vorgestern","am 3.12." nie in die Zukunft). `guessCategory(text,state)`: zuerst Lernen aus früheren Buchungen (gleicher Empfänger, häufigste Kategorie), dann Wortliste.
  `parseReceipt(text,state,today)->{amount,payee,date,categoryId}` (Port).
- `migrate.js`: `migrateV1(old,today)->{state,photos:{id:dataURL},report}`; `isV1(obj)`, `isV2(obj)`
- `backup.js`: `exportBackup(state,photos)`, `importBackup(text,password?)`, `encrypt/decrypt` (WebCrypto PBKDF2-SHA256 600k + AES-GCM), `toCSV(state)` (Semikolon, BOM, Schutz gegen Formel-Injektion).
- `actions.js`: `addTx, updateTx, deleteTx(->undo-Funktion), saveRecurring, deleteRecurring, materialize, skipNext, setPlan(state,fromKey,{savings,reserve,budgets}), setOverride, saveAccount, deleteAccount, saveCategory, deleteCategory (mit Buchungen → archivieren),
  adjustPot(state,pot,targetCents,today), saveGoal, allocate, deleteGoal, saveProject, deleteProject, savePerson, deletePerson, settle`

## Migration v1 → v2 (Schlüssel `assistent.v1`, bleibt unangetastet liegen)
- Euro-Float → Cent mit Math.round. Karten: `konto`→giro, `kredit`→kredit (cut/offset, debitDay 28, debitAccount = erstes Giro), Bargeld 'bar' mit opening=cashStart. Giro opening=null.
- entries: expense/fixed → expense; withdraw → transfer pay→bar (kommt pay von 'bar', auf defaultPay). Fehlendes/unbekanntes pay → defaultPay. fromReserve → fund. photo → photos + photoId. Leere/ungültige Beträge überspringen und in report zählen.
- fixed → recurring expense, bookedUntil = spätestes occDate aus Buchungen+fixedSkip, sonst null (dann ab Start buchen, wie die alte App). 
- plan.income > 0 → recurring income "Gehalt", monatlich, Start = erster Tag von plan.start, Kategorie Gehalt, Konto erstes Giro. extras → income-tx am 1. des Monats. savings/reserve/budgets → versions[0] ab plan.start (oder frühester Buchung, falls null: aktueller Monat).
  months[mk].savings/reserve → overrides. adjust übernehmen. budgets.total ohne Einkommen: ignorieren, in report vermerken.
- Kategorien nach Namen gruppieren: Miete/Wohnen/Nebenkosten/Abos/Versicherung → fix; Lebensmittel/Drogerie/Transport/Gesundheit → bedarf; Rest → wunsch. Notizen, Termine, Kontakte, Erinnerungen entfallen (Anzahl in report).

## Oberfläche
Tabs: **Übersicht · Buchungen · ＋ · Plan · Analyse**; Zahnrad im Kopf → **Mehr** (Konten & Karten, Gemeinsame Kosten, Projekte, Kategorien, Einstellungen, Daten & Backup). Hash-Router (`#/plan/fixkosten`).
- **Übersicht**: Große Zahl "Frei bis 31. Dez", darunter "X € pro Tag". Signatur-Element **Monatsband**: ein waagerechtes Band der Einnahmen, aufgeteilt in Sparen/Rücklage · ausgegeben · noch fällig · frei, mit Heute-Marke und beschrifteter Legende mit Beträgen. Dann Hinweise (max. 3, aufklappbar), Als Nächstes fällig, Konten/Karten, Ziele, Gemeinsam-Saldo, Wochenrückblick, "Kann ich mir das leisten?".
- **Erfassen (Sheet)**: Schnellzeile "23,50 Rewe gestern", Betrag groß, Typ-Umschalter Ausgabe/Einnahme/Umbuchung, Kategorie-Kacheln, letzte Empfänger, Datum, Konto, aufklappbar: Teilen, Topf (Monat/Rücklage/Ziel), Projekt, Notiz, Bonfoto.
- **Buchungen**: Monatswechsel, Suche, Filter, nach Tagen gruppiert mit Tagessumme; Antippen bearbeitet; Löschen mit "Rückgängig".
- **Plan**: Segmente Budget | Fixkosten & Abos | Ziele. **Analyse**: Trend 6/12 Monate, Kategorien, 50/30/20, Sparquote, Fixkostenquote, Notgroschen, Top-Empfänger.
- Gestaltung: ruhig, seriös, warmes Hellgrau-Grün + tiefes Grün. Systemschrift, Zahlen `tabular-nums`, große Beträge `ui-rounded`. Eine Karte pro Thema, keine Karten in Karten, keine Farbverläufe. Tap-Ziele ≥44px, Eingaben ≥16px (kein iOS-Zoom), Safe-Areas,
  Fokus sichtbar, `prefers-reduced-motion`. Zustand nie nur per Farbe.
  Farben hell/dunkel: bg #F2F4EF/#0F1512, Fläche #FFFFFF/#182019, Text #152019/#EEF2EC, gedämpft #5F6B63/#9BA79F, Linie #DCE1DA/#2A3630, Akzent #1E6E5A/#4FB394, Warnung #8F5A10/#E0A24A, Gefahr #B03A2E/#E87A6E.
  Diagramm-Serien (geprüft, feste Reihenfolge): 1 #0B7F63/#1FA583, 2 #C9731A/#C97A2B, 3 #3D6FC4/#5B8DE0; neutral = Linie.
- Diagramme: SVG, eine Achse, dünne Marken (Balken ≤24px, 4px gerundetes Ende), 2px Abstand, zurückhaltendes Raster, Legende ab 2 Serien, Antippen zeigt Werte, Tabellenansicht aufklappbar. Text nie in Serienfarbe.

# Version 2.1: Umschlag-Prinzip, einfacher, dunkel

**Ersetzt den Abschnitt „Oberfläche“, soweit abweichend.**

## Logik
`calc.envelopes(state,key,today)` → `{month(=summary), rows(nur Kategorien mit Budget, je {category,spent,upcoming,budget,left,ratio}), free, inBudgets, buffer, budgetTotal, overspent, fixed, fixedOutside, toAssign, usedRatio}`. Immer `free = inBudgets + buffer`. Die UI rechnet nichts davon selbst.
Wortwahl überall gleich: **Noch zum Ausgeben** (free), **In Budgets** (inBudgets), **Nicht verplant** (buffer), **Noch zu verteilen** (toAssign, nur im Plan).

## Navigation
Fünf Plätze: **Start · Buchungen · ＋ · Plan · Mehr**. Kein Zahnrad mehr. Analyse, Konten, Gemeinsam, Projekte, Kategorien, Einstellungen, Daten unter Mehr. Alte Adressen `#/uebersicht` und `#/analyse` funktionieren weiter.

## Start: höchstens vier Blöcke, eine Frage: Was kann ich noch ausgeben?
1. **Hero** (Fläche --hero): „Noch zum Ausgeben“, große Zahl, „X € pro Tag bis 31. Dez.“; ein schmaler Verbrauchsbalken (usedRatio) mit Heute-Marke; darunter zwei Werte nebeneinander: „In Budgets“ und „Nicht verplant“ (bei Minus: rot plus Satz „Deine Budgets sind um X zu hoch.“ mit Link zum Plan). Aufklappbar „So setzt sich das zusammen“: Einnahmen − Sparen und Rücklagen − Fixkosten (month.spentFixed+upcoming) − Schon ausgegeben (month.spentVariable) = Noch zum Ausgeben.
2. **Deine Budgets**: je Budget eine Zeile: Icon, Name, rechts groß „noch 42,04 €“ bzw. „8,90 € drüber“, Balken, klein „von 380 €“. Überzogene zuerst, dann nach Verbrauch. Budgets der Gruppe fix nur zeigen, wenn left ≠ 0. Antippen öffnet Erfassen mit dieser Kategorie. Mehr als 6: aufklappbar. Ohne Budgets: kurze Einladung „Budgets festlegen“.
3. **Als Nächstes fällig**: höchstens 3, nur Ausgaben, 14 Tage.
4. **Hinweis**: höchstens 1 Zeile + „n weitere“ aufklappbar; keine Hinweise wiederholen, die Block 1/2 schon zeigt (ids cat-over-*, cat-near-*, budget-over).

## Mehr
Oben Karte **Dein Geld**: Konten mit Stand, Karten offen, Gespart, Rücklagen (antippbar). Darunter Gemeinsam-Saldo, falls Personen. Dann Liste: Analyse, Gemeinsame Kosten, Projekte, Kategorien, Einstellungen, Daten & Backup. Wochenrückblick und „Kann ich mir das leisten?“ wandern in die Analyse, Letzteres ganz nach oben.

## Erfassen: in drei Schritten
Sichtbar nur: Betrag (groß, Fokus), Kategorie-Kacheln, Empfänger mit Vorschlägen, Datum als Heute/Gestern/Anderes, Speichern. Unter gewählter Kategorie mit Budget steht live „Danach noch 18,54 € in Lebensmittel“ bzw. „12 € über dem Budget“. Typ-Umschalter klein oben. Schnellzeile, Konto, Teilen, Topf, Projekt, Notiz, Foto unter „Mehr Optionen“; dessen Zusammenfassung nennt das gewählte Konto. Bonfoto-Knopf bleibt direkt oben neben dem Betrag erreichbar. Kategorien nach Häufigkeit der letzten 60 Tage sortiert.

## Plan
Budget-Seite als Rechnung von oben nach unten: Einnahmen, − Sparen, − Rücklagen, − Fixkosten ohne Budget (fixedOutside), − Budgets, = Noch zu verteilen (toAssign). Ein Satz erklärt das Prinzip: „Budgets sind reserviertes Geld. Was du ausgibst, geht aus dem passenden Budget.“ Antippen einer Kategorie ändert nur deren Betrag.

## Gestaltung (dunkel ist Standard, hell bleibt wählbar)
Dunkel: bg #0D1016, surface #171B22, raised #212731, hero #1B2242, text #F2F4F8, muted #A0A9B8, line #2A313C, accent #8FA2FF, on-accent #0D1016, good #4FD1A5, warn #F0B35A, danger #FF8A7A, Serien #6F8AF2 #D07A2A #1FA37E.
Hell: bg #F4F5F9, surface #FFFFFF, raised #ECEEF5, hero #E4E8FF, text #151A26, muted #5A6374, line #DDE1EA, accent #4053C8, on-accent #FFFFFF, good #0B7A58, warn #8A5A0C, danger #B8362A, Serien #4F6BE0 #C9731A #0B7F63.
Karten ohne Rahmen, Trennung durch Fläche und Abstand; Radius 20; mehr Luft (Karten-Innenabstand 18, Abstand 14). Keine Verläufe, kein Leuchten, kein Glas. Icons in runder Fläche (raised, 40px). Beträge ui-rounded, Hero 52px-Klasse per clamp. `pos` nutzt good statt accent.

# Version 2.2: Echtes Geld, Tagesgeld, Depot

Ersetzt: „frei = Lohn minus …“ für den laufenden Monat, sobald jedes aktive Girokonto einen Stand hat.

**Kern (fertig, getestet):** `calc.ledger(state,key,today)` → `null` oder `{cash, income, cards, due, held, heldOpen, refund, shared, planned, pendingOut, hasSavingAccount, free}`; `free = cash + income + planned + pendingOut + shared + refund − cards − due − held`. `summary()`/`envelopes().month` haben `ledger` (null = Rechnung mit dem Lohn, auch für andere Monate) und nutzen `ledger.free`. `calc.wealth(state,today)` → `{everyday, savings, depot, cards, total}`. `pots().linked` = Gespartes kommt aus den Tagesgeldkonten, Rücklagen sind ein Teil davon; `adjustPot('savings')` wirft dann. `actions.setSavingsDone(state,key,done)`. Kontoarten: `giro, spar, depot, bar, kredit`, `SAVING_TYPES` in model.js.

**UI**
- **Konten:** Arten Girokonto, Tagesgeld / Sparkonto, Depot, Kreditkarte; mehrere je Art möglich. Beim Depot heißt das Feld „Aktueller Depotwert“ (Hinweis: „Trag den Wert ab und zu nach. Kursänderungen kennt die App nicht.“), kein Minus-Feld bei spar/depot.
- **Mehr → Dein Geld:** Gruppen Alltag (Giro, Bargeld, Karten), Erspartes (spar), Depot, unten „Gesamt“ (wealth.total). Gespart/Rücklagen als Aufteilung nur unter Plan → Ziele; ist pots.linked false, wie bisher zusätzlich hier.
- **Start, „So setzt sich das zusammen“** mit ledger: „Auf Girokonto und Bargeld“, „+ Einnahmen, die noch kommen“, „+ Vom Tagesgeld, geplant“ (pendingOut), „± Schon eingetragen, später im Monat“ (planned), „− Kreditkarte, noch nicht abgebucht“, „− Fixkosten, noch fällig“, „− Sparrate, noch nicht umgebucht“ (ohne Sparkonto: „− Zurückgelegt, liegt auf dem Girokonto“), „+ Aus Erspartem bezahlt, noch nicht zurückgeholt“ (refund), „± Gemeinsame Kosten, noch offen“ (shared), „= Noch zum Ausgeben“. Nullzeilen weglassen. Ohne ledger: bisherige Rechnung.
- **Start, Sparrate:** ist hasSavingAccount und heldOpen > 0, im Hero eine Zeile „Noch X aufs Tagesgeld“ (X = heldOpen, der Teil ohne anstehenden Dauerauftrag) mit Knöpfen „Umbuchen“ (Erfassen als Umbuchung, Betrag, Standard-Giro → erstes spar, sonst depot, vorausgefüllt) und „Schon erledigt“ (setSavingsDone für den laufenden Monat, mit Rückgängig-Toast).
- **Start ohne ledger:** Hinweis im Hero „Trag deinen Kontostand ein, dann rechne ich mit deinem echten Geld.“ mit Knopf, der das erste Girokonto ohne Stand öffnet.
- **Plan, laufender Monat mit ledger:** unter „= Noch zu verteilen“ Satz „Auf dem Konto sind davon gerade X nicht verplant.“ (buffer), bei Minus rot „Auf dem Konto fehlen dafür X.“
- **Ziele/Töpfe:** bei linked öffnet Gespart das erste Tagesgeldkonto statt Abgleich; Text „Gespartes kommt aus deinem Tagesgeld.“
- **Ersteinrichtung:** zusätzlich „Tagesgeld (falls vorhanden)“ und „Sparrate für diesen Monat ist schon überwiesen“ (nur sichtbar, wenn Sparrate eingegeben). Legt Konto „Tagesgeld“ (spar) mit Stand an, setzt ggf. setSavingsDone.
- **Kontoauswahl:** Ausgabe, Einnahme, Ausgleich und deren Vorlagen: kein Depot zur Wahl (außer schon gesetzt). Umbuchung: alle. „Auf Konto“ bei neuer Umbuchung: erstes spar, falls vorhanden.

# Version 2.3: Monatsabschluss und Geldfluss

**Kern (fertig, getestet):**
- `calc.monthClose(state,today)` → `null` oder `{key, rest, options[1..3], suggested, from, to, incomePending}`; `calc.afterMove(state,{amount,from,to},today)` → `{free, buffer, balance}`; `actions.closeMonth(state,key,{amount,from,to},today)` bucht um (amount 0 = nur abhaken), gibt Rückgängig-Funktion zurück.
- `calc.moneyFlow(state,key,today)` → `{key, past, sources:[{id,label,amount,kind?}], uses:[{id,label,amount,done,kind,icon?,budget?,over?}], total, budgets}`; Summe links = Summe rechts = total. uses.kind: fix, budget, saving, free, gap. sources.kind: missing.

**UI Monatsabschluss:** Karte auf Start direkt unter dem Hero, nur wenn monthClose nicht null. Titel „Dezember ist geschafft“, groß „800 € übrig“, „Aufs Tagesgeld legen?“ (Depot: „Ins Depot legen?“), Chips für options (suggested vorgewählt) und „Anderer Betrag“ (blendet Betragsfeld ein). Darunter live aus afterMove: „200 € davon kommen aus dem Januar. Danach bleiben dir 1.000 € zum Ausgeben.“ (erster Satz nur, wenn Betrag > rest). Warnungen: balance < 0 „Dein Girokonto wäre dann im Minus.“; sonst buffer < 0 „Dann fehlen X für deine Budgets.“ Ist incomePending > 0: „Dein Lohn ist noch nicht da. Warte am besten so lange.“ Mehrere Sparziele (spar/depot): Auswahl des Kontos. Knöpfe „Umbuchung eintragen“ und „Diesmal nicht“ (amount 0), beide mit Rückgängig-Toast. Kleiner Hinweis: „Die Überweisung selbst machst du bei deiner Bank.“ Solange die Karte da ist, entfällt im Hero die Zeile „Noch X aufs Tagesgeld“.

**UI Geldfluss:** eigene Seite `#/mehr/geldfluss` („Geldfluss“, Icon 🌊 in der Mehr-Liste ganz oben), dazu auf Start im Hero neben „So setzt sich das zusammen“ ein Textlink „Geldfluss ansehen“. Monatsumschalter wie im Plan (vergangene, laufender, künftige).
Sankey als SVG in `js/ui/flow.js`, selbst gerechnet, keine Bibliothek:
- Hochformat-tauglich: links Quellen, rechts Ziele, dazwischen gebogene Bänder; Knoten als schmale Balken (10px, 2px Lücke Fläche). Quellen laufen in einen gemeinsamen schmalen Mittelbalken, von dort zu den Zielen.
- Beschriftung rechts neben bzw. im Platz der Ziele in Textfarbe (nie Serienfarbe): Name, darunter „120 € von 300 €“ (budget), „800 €“ (ganz erledigt), „noch 300 €“ (nichts erledigt, kind saving), bei over „70 € drüber“. Mindestabstand pro Ziel, damit Texte nie überlappen: Bandhöhe proportional, Ziel-Slots mindestens Texthöhe. Höchstens 7 Budgets einzeln, der Rest als „Weitere“.
- Farben: budget --s1, fix --s2, saving --s3, free neutral (--muted), missing/gap --danger. Band zweiteilig: erledigter Anteil deckend (ca. .85), offener Anteil blass (ca. .28), erledigt oben. Legende: „kräftig: schon ausgegeben“, „blass: noch geplant“.
- viewBox-Breite an die echte Kartenbreite anpassen (ResizeObserver oder Breite beim Zeichnen), damit Schrift wirklich ≥ 12px bleibt und mit der Schriftgröße mitwächst.
- Antippen/Tastatur auf ein Ziel hebt es hervor und zeigt darunter eine Zeile mit Details und bei budget den Link „Ausgabe eintragen“. role="img" mit Zusammenfassung, darunter „Als Tabelle“ (wie beim Verlauf). Beträge verbergen greift überall.
- Leerzustand, wenn total 0. prefers-reduced-motion beachten; keine Dauer-Animation.

# Version 2.4
- Feste Zahlungen (recurringId) zählen nur gegen Budgets der Gruppe „fix“, sonst immer zu den Fixkosten (`categoryStatus`: used/open/outside).
- `recurring.rule`: lastWorkday, firstWorkday, lastDay (bundesweite Feiertage berücksichtigt). `settings.startDay = 'lastWorkday'`: Budgetmonat beginnt am letzten Werktag des Vormonats.
- Bonerkennung liest unsichere Bons in bis zu drei Größen, `mergeReceipts` entscheidet. Foto: schmale Seite bis 1800 px.
- Texte sachlich: keine Ich-Form der App, keine Plauderei.
