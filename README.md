# DeutschDaily

This repository holds two separate apps. Neither needs a build step or server.

- **Leben in Deutschland** (`index.html`, served at `/`): BAMF practice for Baden-Württemberg and a timed mock test. Installable and offline-capable.
- **DeutschDaily** (`DEDaily.html?view=today`): the earlier vocabulary, sentence, and course tools with their saved progress. Opening `DEDaily.html` without `?view=` forwards to Leben in Deutschland, so older links and installed apps keep working.

## Features

- Daily sentence queue with progress tracking
- Spaced repetition scheduling
- **Vocabulary**: a single 2,525-word German frequency dictionary with example sentences, searchable and filterable browsing
- **Practice**: dedicated tab with Anki-style flashcards for vocabulary — Again / Hard / Good / Easy ratings with next-interval previews, DE→EN and EN→DE directions, and decks for due reviews, today's new words, hard words, saved words, and everything learned
- **Daily review reminder**: shown once per day when reviews are due, and stays dismissed for the rest of the day
- **Sentences**: Browse and practice daily-life resident scenarios by topic with English-to-German translation exercises
- **Kursplan (Curriculum Syllabus)**: Comprehensive A1 → B1 study plan covering 48 units and 600 Unterrichtseinheiten structured according to BAMF Integrationskurs and telc/Goethe specifications
- German to English and English to German practice
- Text-to-speech support with browser speech synthesis plus optional desktop fallback voices when network audio is available
- Learn more panels with grammar, variants, reuse ideas, likely replies, and active practice tasks
- Formal and informal variants where `Sie` / `du` matters
- Vocabulary-focused progress tab with review forecast, retention, and a "needs attention" list of repeatedly forgotten words
- Offline local progress storage with export/import backups
- Responsive sidebar navigation with section grouping (Learn, Track)
- Minimal SVG app logo for browser tabs and bookmarks

## Run Locally

Open `index.html` for Leben in Deutschland, or `DEDaily.html?view=today` for DeutschDaily. DeutschDaily loads these local files:

```text
src/content.js
src/learning.js
src/frequency-dictionary-data.js
src/storage.js
src/app.js
src/styles.css
```

No install step is required.

## Project Structure

```text
index.html                Leben in Deutschland page
src/lid-*.js              Leben in Deutschland catalog, logic, view, and iOS sync
src/pwa.js, sw.js, manifest.json  Leben in Deutschland install, backup, and offline cache
src/styles/lid.css, src/styles/pwa.css  Leben in Deutschland styles (standalone)
DEDaily.html              DeutschDaily app shell and script/style includes
resources/
  deutsch-a1-b1-kursplan.html  Interactive A1 → B1 Kursplan (48 units / 600 UE syllabus)
src/content.js            Topics and sentence seed data
src/learning.js           Learn more generation and teaching metadata
src/frequency-dictionary-data.js  2,525-word frequency dictionary data
src/frequency-dictionary.json     Parsed frequency dictionary (JSON, generated)
src/storage.js            Local storage, daily queue, history, and SRS
src/app.js                Rendering, navigation, practice, TTS, import/export
src/assets/logo.svg       Minimal app logo and favicon (DeutschDaily)
src/assets/lid-logo.svg   LiD logo and favicon; icon-*.png are rendered from it
src/styles.css            CSS import index
src/styles/               Split CSS files by app area
scripts/validate.js       Static validation for content and app wiring
scripts/logic-tests.js    Storage, import, and SRS regression tests
scripts/parse_frequency_pdf.py  PDF parser for frequency dictionary
docs/german-frequency-dictionary.md  Frequency dictionary summary (generated)
```

## Progress Storage

Progress is stored in browser `localStorage` under:

```text
dd_v4
```

An older key may also exist:

```text
dd_clean_v1
```

Leben in Deutschland saves its progress separately in `dd_lid_v1`. Copy or paste a text backup under **⋯** (App und Sicherung). To restore an older DeutschDaily backup with a `lid` section, paste the contents of its JSON file. Active rounds resume in the same browser.

The text backup stores each round's ID, mode, attempts and completion, plus bookmarks and unfinished sessions. Each attempt includes the question ID, revision, selected option (0–3, or `null` for a revealed practice solution), correctness, local study day, timestamp in milliseconds and retry flag. Mock exam answers are graded at submission or expiry. Blank exam questions remain separate. The app rebuilds learning status and review dates from the history and merges repeat imports by round and question.

When an older mistake would reopen a question already learned on either device, the merge keeps the mistake in history and marks the later correct answer with `learned: true`. The app compares answer timestamps for each question. A newer mistake still resets that question and requires correct answers on two different study days.

## Installieren und offline üben

- **iPhone und iPad**. In Safari **Teilen** und **Zu Home-Bildschirm hinzufügen** wählen. Falls angezeigt, **Als Web-App öffnen** aktivieren und **Hinzufügen** antippen. Die Schritte stehen auch auf der Startseite unter **⋯** (App und Sicherung).
- **Mac und PC**. Über das Browsermenü installieren, in Safari mit **Ablage** › **Zum Dock hinzufügen**.
- **Android**. Im Chrome-Menü **App installieren** oder **Zum Startbildschirm hinzufügen** wählen.
- Die installierte App einmal mit Internet öffnen. Dabei werden alle 310 Fragen, Abbildungen und Übungsmodi einschließlich Probetest automatisch für die Offline-Nutzung gespeichert.
- Mit aktivierter Synchronisierung verbindet das Öffnen von **App und Sicherung** in Safari den Lernstand mit einer anschließend hinzugefügten Web-App auf iOS oder iPadOS ab Version 17.2. Übungen, Lesezeichen und Probetests werden beim Öffnen und bei wiederhergestellter Verbindung synchronisiert. Änderungen werden zuerst lokal gespeichert.
- Unter **⋯** (App und Sicherung) lässt sich der Lernstand auch ohne Installation als Text kopieren und durch Einfügen wiederherstellen. Beim selben laufenden Probetest ergänzt der Import fehlende Antworten. Bei Konflikten bleibt die Auswahl auf diesem Gerät erhalten. Die ursprüngliche Frist gilt weiter.

Zum Testen der Installation oder des Offline-Modus die App über HTTPS oder `http://localhost` öffnen, beispielsweise mit `python3 -m http.server 8000` und `http://localhost:8000/`.

Die Synchronisierung von „Leben in Deutschland“ benötigt eine Upstash-kompatible Redis-Datenbank. Setze serverseitig `KV_REST_API_URL`, `KV_REST_API_TOKEN` und `DEUTSCHDAILY_PROGRESS_SYNC=1`. Safari kopiert beim Anlegen der Web-App das Cookie des anonymen Profils. Bereits installierte iOS-Web-Apps haben ihr eigenes Profil. Synchronisierte Lernstände werden nach einem Jahr ohne Änderung aus Redis entfernt. Die lokal gespeicherten Lernstände bleiben verfügbar.

## Leben in Deutschland

- Beim ersten Öffnen erscheint ein kurzer Hinweis, dass Pankaj die App gebaut hat. Danach merkt sich die App das in `localStorage` (`dd-lid-welcomed`).
- **Gelernt** zählt Fragen, die beim ersten Versuch richtig beantwortet oder nach einem Fehler an zwei verschiedenen Tagen richtig beantwortet wurden. Jeder neue Fehler, auch im abgegebenen Probetest, setzt diesen Fortschritt für die betroffene Frage zurück. Darunter stehen die Anzahl der bearbeiteten und der noch neuen Fragen.
- Die Startseite zeigt von Anfang an, bis wann voraussichtlich alle 310 Fragen einmal bearbeitet sind. Bis zur ersten Antwort rechnet die Prognose mit zehn Fragen pro Tag. Danach zählt jeder Kalendertag von der ersten Antwort bis heute. Tage ohne neue Fragen gehen mit null ein, und jede Frage zählt nur einmal.
- **Tägliche Runde** zeigt bis zu zehn neue Fragen in Katalogreihenfolge. Pro Tag sind beliebig viele Runden möglich. Sind nur noch drei Fragen neu, enthält die Runde nur diese drei. Erst nach allen 310 Fragen beginnen die fälligen Wiederholungen (nach 1, 3, 7, 14 und 30 Tagen). Offene Fehler bleiben in **Fehler üben**.
- Über jeder Frage steht ihre Nummer in der App von 1 bis 310. Die Landesfragen für Baden-Württemberg haben die Nummern 301 bis 310. Der Zähler oben gibt die Position in der Runde an. Auch Antworten aus anderen Übungen, abgegebenen Probetests und importierten Sicherungen zählen. Am selben Tag lässt sich die tägliche Runde fortsetzen. Am nächsten Tag startet eine neue Runde mit bis zu zehn Fragen. Bisherige Antworten bleiben gespeichert.
- **Themen** sind die drei Bereiche des Orientierungskurses und die zehn Landesfragen für Baden-Württemberg, jeweils mit Fortschritt. **Alle Fragen** führt der Reihe nach durch alle 310 Katalogfragen. Jede Runde merkt sich ihre Position; der Pfeil oben links führt zurück zur Startseite.
- **Fehler üben** zeigt bis zu zehn offene Fehler. Häufige und ältere Fehler kommen zuerst. Heute bereits geübte Fehler kommen danach. Die erste Korrektur kann sofort erfolgen, die zweite frühestens am nächsten Tag. In der Auswertung führt **Fehler üben** zu den noch offenen Fehlern der jeweiligen Runde, sofern keine Fehlerrunde läuft.
- In jeder Übungsrunde erscheint jede Frage einmal. Falsche Antworten bleiben für spätere Fehlerrunden gespeichert.
- **Probetest** zieht zufällig 30 allgemeine Aufgaben und drei Landesfragen. Für beide Gruppen haben Fragen Vorrang, die in diesem Durchlauf noch in keinem Probetest vorkamen. Sind alle Fragen einer Gruppe gezogen, beginnt für sie ein neuer Durchlauf. Für jede Aufgabe gibt es vier Optionen und eine richtige Antwort. Die Uhr läuft ab dem Start und der Test endet mit der Abgabe oder nach 60 Minuten. Für den Orientierungskurs zählen mindestens 15 richtige Antworten, für den Nachweis zur Einbürgerung mindestens 17. Frühere Ergebnisse stehen auf der Probetest-Seite.
- Das Lesezeichen an einer Frage legt sie unter **Gespeichert** ab. Identische Fragetexte tragen dort die jeweilige Katalognummer. Lösungen und Übersetzungen der aktuellen Testfragen sind erst nach Testende verfügbar. Triffst du beim Üben auf eine dieser Fragen, bleibt deine Position erhalten.
- **EN** zeigt beim Üben und unter **Gespeichert** die englische Übersetzung an. Identische Namen und Zahlen werden nur einmal angezeigt.
- Mit dem **Lautsprecher** lässt du dir beim Üben und im Probetest die aktuelle und jede weitere Frage auf Deutsch vorlesen. Beim Üben hörst du nach jeder Antwort die richtige Lösung. Erneutes Tippen auf den Lautsprecher stoppt die Wiedergabe und schaltet das Vorlesen aus. Die Einstellung bleibt auf diesem Gerät gespeichert. Zum Vorlesen werden die jeweiligen deutschen Texte an Google Text-to-Speech gesendet. Dafür brauchst du eine Internetverbindung.

### Quellen und Katalogpflege

- Die Fragen und Antwortoptionen folgen dem [BAMF-Gesamtfragenkatalog](https://www.bamf.de/SharedDocs/Anlagen/DE/Integration/Einbuergerung/gesamtfragenkatalog-lebenindeutschland.pdf?__blob=publicationFile&v=22) vom 07.05.2025. Alle 310 Lösungen wurden am 13.12.2026 in der Antwortanzeige des [BAMF Online-Testcenters](https://oet.bamf.de/ords/oetut/f?p=534:1:0:::::) geprüft.
- DeutschDaily ordnet jede allgemeine Frage für das Üben einem Themenbereich des [BAMF-Orientierungskurses](https://www.bamf.de/SharedDocs/Anlagen/DE/Integration/Integrationskurse/Kurstraeger/KonzepteLeitfaeden/curriculum-orientierungskurs-pdf.pdf?__blob=publicationFile) zu. Die Zuordnung in `src/lid-learning.js` bei einer Katalogänderung prüfen.
- Die farbigen Schaubilder stammen aus dem BAMF-Katalog. Die fünf Fotoaufgaben (55, 70, 181, 216 und 235) verwenden die amtlichen Abbildungen aus [Anlage 1 der Einbürgerungstestverordnung](https://www.gesetze-im-internet.de/einbtestv/anlage_1.html). Für Aufgabe 216 stammt das höher aufgelöste Original aus dem [Bundesgesetzblatt 2013 I, S. 587, Buchstabe r](https://www.steuerberater-center.de/media/bgbl113015.pdf#page=35).
- Das Prüfungsformat folgt [§ 3 IntTestV](https://www.gesetze-im-internet.de/inttestv/__3.html) und [§ 1 EinbTestV](https://www.gesetze-im-internet.de/einbtestv/__1.html). Die zwei Punkteschwellen stehen in [§ 10 IntTestV](https://www.gesetze-im-internet.de/inttestv/__10.html).

Für eine Aktualisierung den aktuellen BAMF-Katalog herunterladen, Playwright mit Chromium für die Antwortprüfung sowie Poppler und `pdfplumber` für den Import verwenden. `LID_BROWSER_PATH` kann auf einen installierten Chromium-Browser zeigen.

```sh
node scripts/read-lid-answers.js /tmp/lid-antworten.jsonl
python3 scripts/import-lid-catalog.py /tmp/lid-katalog.pdf /tmp/lid-antworten.jsonl --verified YYYY-MM-DD
node scripts/validate.js
node scripts/logic-tests.js
```

Die Änderungen am Katalog, alle neu zugeordneten Lösungen und die Abbildungen vor der Veröffentlichung prüfen. `scripts/validate.js` vergleicht die Lösungen mit dem separat geprüften Schlüssel in Katalogreihenfolge und berechnet die Prüfsummen neu. Den Schlüssel nur nach Abgleich mit dem Testcenter aktualisieren. Bei einem neuen Katalogstand die URL und Cache-Versionen in der App und im Service Worker aktualisieren. Aufgaben-IDs bleiben bestehen. Bei rein redaktionellen Änderungen die Kompatibilität in `src/lid-learning.js` erst nach Prüfung der Aufgaben, Optionsreihenfolge und Lösungen freigeben.

Die inoffiziellen englischen Übersetzungen in `src/lid-english.js` gehören über `rev` zu einer bestimmten Fassung jeder Aufgabe. Ändert sich eine Aufgabe, blendet die App die alte Übersetzung aus und `scripts/validate.js` meldet sie, bis sie neu übersetzt ist.

## Validate

Run the static validation script from the project root:

```bash
node scripts/validate.js
```

Run storage/SRS regression tests:

```bash
node scripts/logic-tests.js
```

The validation checks:

- HTML includes the expected CSS and JS files
- sentence IDs are unique
- topics and levels are valid
- every sentence has learning metadata
- vocabulary cards have valid topics, source refs, noun gender/article data, and examples
- frequency dictionary has 2,525 unique, sequential entries with all required fields
- expected replies and practice prompts are not generic
- formal/informal coverage stays above the configured threshold
- A1 survival and emergency coverage stay above launch thresholds
- known reviewer fixes remain intact

## Frequency Dictionary

The frequency dictionary module uses 2,525 manually parsed entries from the *German Frequency Dictionary 1* PDF. To regenerate the data after updating the PDF:

```bash
pip install pdfplumber
python3 scripts/parse_frequency_pdf.py
```

This writes `src/frequency-dictionary.json`, `src/frequency-dictionary-data.js`, and `docs/german-frequency-dictionary.md`.

## Content Guidelines

When adding or editing sentences:

- Prefer practical resident-life situations over tourist phrases.
- Use `Sie` for offices, doctors, landlords, banks, service staff, transport staff, and unknown adults.
- Add `du` variants where a learner may realistically speak to friends, close colleagues, neighbors, or peers.
- Keep translations faithful and natural.

## GitHub

Repository remote:

```text
https://github.com/Xanoster/deutschdaily.git
```
