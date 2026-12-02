/* =========================================================================
   views.einstellungen.js – Einstellungen inkl. Stundenzeiten (Stunden und Pausen)
   ========================================================================= */
(function (global) {
  "use strict";

  const { state, render } = global.Views;

  // ---- Stundenzeiten (Einstellungen) ----------------------------------------
  // Zeitlich sortierte Blöcke: Stunden (automatisch nummeriert) und Pausen
  // bzw. sonstige Zeiten mit freiem Namen. Gelten jeden Schultag gleich.
  function stundenzeitenHTML(s) {
    const zeit = (b, feld) => '<input type="time" lang="de-DE" data-sz-id="' + UI.esc(b.id) + '" data-sz-feld="' + feld +
      '" value="' + UI.esc(b[feld] || "") + '" aria-label="' + (feld === "start" ? "Beginn" : "Ende") + '">';
    const zeilen = s.stundenzeiten.map((b) => {
      const stunde = b.art === "stunde";
      return '<div class="sz-zeile' + (stunde ? "" : " pause") + '">' +
        (stunde
          ? '<span class="sz-name"><strong>' + b.nr + ". Stunde</strong></span>"
          : '<input type="text" class="sz-name" data-sz-id="' + UI.esc(b.id) + '" data-sz-feld="name" value="' +
            UI.esc(b.name) + '" aria-label="Name der Pause">') +
        zeit(b, "start") + '<span class="muted">–</span>' + zeit(b, "ende") +
        (stunde
          ? "<span></span>"
          : '<button class="iconbtn plain danger-text" data-action="stundenzeiten" data-was="pause-weg" data-id="' +
            UI.esc(b.id) + '" title="Entfernen">🗑</button>') +
      "</div>";
    }).join("");
    const knopf = (was, label) => '<button class="btn" data-action="stundenzeiten" data-was="' + was + '">' + label + "</button>";
    return '<div class="sz-liste">' + zeilen + "</div>" +
      '<div class="btn-row">' +
        knopf("stunde-plus", "＋ Stunde anhängen") + knopf("stunde-minus", "Letzte Stunde entfernen") +
        knopf("pause-plus", "＋ Pause / Zeit") + knopf("luecken", "Pausen aus Lücken anlegen") +
      "</div>";
  }

  async function stundenzeitenSpeichern(liste, meldung) {
    const s = await Store.getSettings();
    s.stundenzeiten = Store.stundenzeitenNormalisieren(liste);
    await Store.saveSettings(s);
    await render();
    if (meldung) UI.toast(meldung);
  }

  // Hängen im Stundenplan Einträge an einer Zeit, die entfernt werden soll:
  // nachfragen und sie aus dem aktuellen und künftigen Plänen entfernen (das
  // Archiv bleibt unverändert). Rückgabe: false = abgebrochen.
  async function blockEintraegeEntfernen(blockId, label) {
    const versionen = await Store.Stundenplan.alle();
    const heute = Store.datumLokal();
    const offen = versionen.filter((v) => !Calc.versionArchiviert(versionen, v, heute));
    const anzahl = offen.reduce((n, v) => n + (v.eintraege || []).filter((e) => e.blockId === blockId).length, 0);
    if (!anzahl) return true;
    const ok = await UI.confirmDialog(label + " entfernen?",
      anzahl + (anzahl === 1 ? " Eintrag" : " Einträge") + " im Stundenplan " + (anzahl === 1 ? "hängt" : "hängen") +
      " an dieser Zeit und " + (anzahl === 1 ? "wird" : "werden") + " mit entfernt. Ältere Pläne im Archiv bleiben unverändert.",
      { okLabel: "Entfernen" });
    if (!ok) return false;
    await Store.Stundenplan.blockEntfernen(offen, blockId);
    return true;
  }

  // Knöpfe der Karte Stundenzeiten (Action "stundenzeiten", data-was).
  async function stundenzeitenAktion(was, id) {
    const liste = state.settings.stundenzeiten.map((b) => Object.assign({}, b));
    const stunden = liste.filter((b) => b.art === "stunde");
    const letzte = liste[liste.length - 1];
    const voll = liste.length >= Store.MAX_BLOECKE;
    if (was === "stunde-plus") {
      if (stunden.length >= Store.MAX_STUNDEN) return UI.toast("Mehr als " + Store.MAX_STUNDEN + " Stunden sind nicht möglich");
      if (voll) return UI.toast("Mehr als " + Store.MAX_BLOECKE + " Einträge sind nicht möglich");
      const start = Store.hhmmZuMinuten(stunden[stunden.length - 1].ende) + 5;
      liste.push({ art: "stunde", start: Store.minZuHHMM(start), ende: Store.minZuHHMM(start + 45) });
      return stundenzeitenSpeichern(liste, (stunden.length + 1) + ". Stunde angehängt");
    }
    if (was === "stunde-minus") {
      if (stunden.length <= 1) return UI.toast("Mindestens eine Stunde muss bleiben");
      const weg = stunden[stunden.length - 1];
      if (!await blockEintraegeEntfernen(weg.id, weg.nr + ". Stunde")) return;
      return stundenzeitenSpeichern(liste.filter((b) => b !== weg), weg.nr + ". Stunde entfernt");
    }
    if (was === "pause-plus") {
      if (voll) return UI.toast("Mehr als " + Store.MAX_BLOECKE + " Einträge sind nicht möglich");
      const start = Store.hhmmZuMinuten(letzte.ende);
      liste.push({ id: "p-" + Store.uid(), art: "pause", name: "Pause",
        start: Store.minZuHHMM(start), ende: Store.minZuHHMM(start + 15) });
      return stundenzeitenSpeichern(liste, "Pause angelegt – Name und Zeiten anpassen");
    }
    if (was === "pause-weg") {
      const pause = liste.find((b) => b.id === id);
      if (pause && !await blockEintraegeEntfernen(id, "„" + pause.name + "“")) return;
      return stundenzeitenSpeichern(liste.filter((b) => b.id !== id), "Entfernt");
    }
    if (was === "luecken") {
      const neu = Store.pausenAusLuecken(liste);
      const anzahl = neu.length - liste.length;
      if (!anzahl) return UI.toast("Keine freien Lücken zwischen den Stunden");
      return stundenzeitenSpeichern(neu, anzahl + (anzahl === 1 ? " Pause" : " Pausen") + " angelegt");
    }
  }

  // Zeit oder Name eines Blocks geändert
  async function stundenzeitFeldGeaendert(inp) {
    const liste = state.settings.stundenzeiten.map((b) => Object.assign({}, b));
    const b = liste.find((x) => x.id === inp.getAttribute("data-sz-id"));
    if (!b) return;
    const feld = inp.getAttribute("data-sz-feld");
    const alt = b[feld];
    const wert = feld === "name" ? inp.value.trim() : inp.value;
    if (feld !== "name" && !wert) { inp.value = alt; return; }
    b[feld] = wert;
    if (feld !== "name" && Store.hhmmZuMinuten(b.ende) <= Store.hhmmZuMinuten(b.start)) {
      inp.value = alt;
      UI.toast("Das Ende muss nach dem Beginn liegen");
      return;
    }
    await stundenzeitenSpeichern(liste, "Stundenzeiten gespeichert");
  }

  // ---- Notenschwellen (global und je Klasse gleiches Markup) ----------------
  // Eine Zeile je Note 1–5: ab wie vielen Punkten in einer einzelnen Stunde
  // diese Stundennote vergeben wird. Darunter bleibt 6.
  function schwellenFelderHTML(schwellen) {
    const map = {};
    (schwellen || []).forEach((s) => { map[s.note] = s.abPunkte; });
    const zeilen = [1, 2, 3, 4, 5].map((note) =>
      '<div class="form-row" style="align-items:center">' +
        '<div class="grow"><strong>Note ' + note + "</strong></div>" +
        '<span class="muted">ab</span>' +
        '<input type="number" step="0.1" inputmode="decimal" style="width:110px" data-schwelle="' + note + '" value="' +
          (map[note] != null ? map[note] : "") + '">' +
        '<span class="muted">Punkten in der Stunde</span>' +
      "</div>"
    ).join("");
    return zeilen + '<div class="hint">Die Punkte einer Stunde werden über diese Schwellen in eine Stundennote übersetzt; die Mitarbeitsnote ist der Ø aller Stundennoten. Wer unter der letzten Schwelle liegt, bekommt eine 6.</div>';
  }

  // Liest die Schwellen-Felder eines Containers aus und normalisiert sie.
  function schwellenAusFormular(root) {
    const liste = [];
    UI.$all("[data-schwelle]", root).forEach((inp) => {
      const wert = String(inp.value).trim();
      if (wert === "") return;
      liste.push({ note: parseInt(inp.getAttribute("data-schwelle"), 10), abPunkte: wert });
    });
    return Store.schwellenNormalisieren(liste);
  }

  // ---- Notenschlüssel für Rohpunkte (Einstellungen und Spalten-Dialog) ------
  // Eine Zeile je Stufe, beste zuerst: Note bzw. MSS-Punkte, „ab … %“ und – im
  // Spalten-Dialog – die daraus gerundete Punktgrenze (schluesselPunkteZeigen).
  //   mss: true / false zeigt nur die Stufen dieser Skala, null (Einstellungen) beide
  const SCHLUESSEL_NOTEN = ["6", "5-", "5", "5+", "4-", "4", "4+", "3-", "3", "3+", "2-", "2", "2+", "1-", "1", "1+"];
  function schluesselStufe(p, mss) {
    if (mss === true) return p + " P.";
    if (mss === false) return SCHLUESSEL_NOTEN[p];
    return SCHLUESSEL_NOTEN[p] + " · " + p + " P." + (p === 15 ? " (nur MSS)" : "");
  }
  function schluesselFelderHTML(schluessel, mss) {
    let zeilen = "";
    for (let p = 15; p >= 1; p--) {
      if (p === 15 && mss === false) continue;
      zeilen += '<div class="ns-zeile"><span class="ns-name">' + schluesselStufe(p, mss) + '</span><span class="muted">ab</span>' +
        '<input type="number" step="0.5" min="0" max="100" inputmode="decimal" data-schluessel="' + p + '" value="' +
          UI.esc(schluessel[p]) + '"><span class="muted">%</span><span class="ns-punkte" data-ns-punkte="' + p + '"></span></div>';
    }
    return '<div class="ns-liste">' + zeilen +
      '<div class="ns-zeile"><span class="ns-name">' + schluesselStufe(0, mss) + '</span><span class="muted">darunter</span></div></div>';
  }
  // Liest den Schlüssel aus; nicht gezeigte Stufen (die 15 in der Sek I) kommen
  // aus alt. Rückgabe: Liste oder null (Prozente steigen nicht streng / ungültig)
  function schluesselAusFormular(root, alt) {
    const liste = alt.slice();
    const gezeigt = {};
    UI.$all("[data-schluessel]", root).forEach((inp) => {
      const p = parseInt(inp.getAttribute("data-schluessel"), 10);
      liste[p] = String(inp.value).trim() === "" ? NaN : inp.value;
      gezeigt[p] = true;
    });
    // Sek I: Die (unsichtbare) 15 bleibt immer über der 1
    if (!gezeigt[15] && !(Number(liste[15]) > Number(liste[14]))) liste[15] = Math.min(100, Number(liste[14]) + 1);
    return Calc.schluesselNormalisieren(liste);
  }
  // Punktgrenzen neben den Prozenten (Spalten-Dialog, Höchstpunktzahl bekannt)
  function schluesselPunkteZeigen(root, schluessel, maxPunkte, mss) {
    const tabelle = schluessel && maxPunkte > 0 ? Calc.punkteTabelle(maxPunkte, schluessel, mss) : [];
    UI.$all("[data-ns-punkte]", root).forEach((el) => {
      const z = tabelle.find((t) => t.punkte === parseInt(el.getAttribute("data-ns-punkte"), 10));
      el.textContent = z ? "= ab " + Calc.formatRohpunkte(z.ab) + " P." : "";
    });
  }

  // ---- Bauplan der einfachen Einstellungen ----------------------------------
  // Schlüssel = Pfad im Einstellungs-Objekt ("heatStartWert",
  // "mitarbeitPunkte.gut"). Ein Eingabefeld mit data-einstellung="<Schlüssel>"
  // wird beim Ändern nach diesen Regeln geprüft und gespeichert – eine neue
  // Einstellung braucht also nur einen Eintrag hier, einen Standardwert in
  // DEFAULT_SETTINGS und ein Feld (einstellungFeld / zahlZeile).
  //   art:     "zahl" (ganze Zahl) | "auswahl"
  //   min/max: Grenzen einer Zahl; ersatz: Wert bei ungültiger Eingabe (Standard 0)
  //   werte:   erlaubte Werte einer Auswahl, der erste ist der Standard
  //   meldung: Toast nach dem Speichern
  //   danach:  zusätzliche Wirkung nach dem Speichern
  const EINSTELLUNGEN = {
    aktuellesQuartal: { art: "zahl", min: 1, max: 4, ersatz: 1, meldung: "Quartal gespeichert",
      // Filter-Defaults neu ziehen (Notenübersicht folgt dem Halbjahr)
      danach: () => { state.notenHalbjahr = ""; state.auswertungQuartal = ""; } },
    schuelerSortierung: { art: "auswahl", werte: ["nachname", "manuell"], meldung: "Gespeichert" },
    haModus: { art: "auswahl", werte: ["punkte", "note6"], meldung: "Gespeichert" },
    elternHinweisHA: { art: "zahl", min: 0, max: 20, ersatz: 3, meldung: "Gespeichert" },
    sitzplanKachelSpalten: { art: "zahl", min: 6, max: 15, ersatz: 9, meldung: "Gespeichert" },
    heatStartWert: { art: "zahl", min: 0, max: 100, meldung: "Startwert gespeichert" },
    heatVerfallPunkte: { art: "zahl", min: 0, meldung: "Heatmap-Verfall gespeichert" },
    heatVerfallMinuten: { art: "zahl", min: 1, ersatz: 5, meldung: "Heatmap-Verfall gespeichert" },
    dateiAufbewahrung: { art: "auswahl", werte: ["frist", "nie"], meldung: "Gespeichert" },
    dateiFristTage: { art: "zahl", min: 1, max: 365, ersatz: 14, meldung: "Frist gespeichert" }
  };
  // Je Ereignistyp: Mitarbeitspunkte, bei Meldungen zusätzlich Heatmap-Punkte
  Store.EVENT_TYPES.forEach((t) => {
    EINSTELLUNGEN["mitarbeitPunkte." + t.id] = { art: "zahl", meldung: "Punkte gespeichert" };
    if (t.heatSetting) EINSTELLUNGEN[t.heatSetting] = { art: "zahl", min: 0, meldung: "Heatmap-Punkte gespeichert" };
  });

  function wertLesen(s, pfad) {
    return pfad.split(".").reduce((o, teil) => (o == null ? o : o[teil]), s);
  }
  function wertSetzen(s, pfad, wert) {
    const teile = pfad.split(".");
    const letzter = teile.pop();
    const ziel = teile.reduce((o, teil) => (o[teil] = o[teil] || {}), s);
    ziel[letzter] = wert;
  }

  // Eingabe nach dem Bauplan in einen gültigen Wert übersetzen.
  function wertPruefen(regel, eingabe) {
    if (regel.art === "auswahl") {
      return regel.werte.indexOf(eingabe) !== -1 ? eingabe : regel.werte[0];
    }
    // Leer, ungültig oder 0 -> Ersatzwert (wie bisher: parseInt(...) || ersatz)
    let n = parseInt(eingabe, 10) || regel.ersatz || 0;
    if (regel.min !== undefined) n = Math.max(regel.min, n);
    if (regel.max !== undefined) n = Math.min(regel.max, n);
    return n;
  }

  async function einstellungSpeichern(s, feld) {
    const pfad = feld.getAttribute("data-einstellung");
    const regel = EINSTELLUNGEN[pfad];
    if (!regel) return;
    const wert = wertPruefen(regel, feld.value);
    wertSetzen(s, pfad, wert);
    await Store.saveSettings(s);
    feld.value = String(wert);   // korrigierten Wert zeigen (z. B. 140 -> 100)
    if (regel.danach) regel.danach();
    if (regel.meldung) UI.toast(regel.meldung);
  }

  // Zahl-Feld in einer Zeile (Beschriftung links, Feld rechts)
  function zahlZeile(label, pfad, s, hinweis) {
    return '<div class="form-row" style="align-items:center">' +
      '<div class="grow"><strong>' + UI.esc(label) + "</strong>" +
        (hinweis ? '<div class="hint">' + UI.esc(hinweis) + "</div>" : "") + "</div>" +
      zahlFeld(pfad, s) +
    "</div>";
  }
  function zahlFeld(pfad, s, placeholder) {
    return '<input type="number" inputmode="numeric" style="width:110px" id="f-' + pfad.replace(/\./g, "-") + '"' +
      ' data-einstellung="' + pfad + '" value="' + UI.esc(wertLesen(s, pfad)) + '"' +
      (placeholder ? ' placeholder="' + UI.esc(placeholder) + '"' : "") + ">";
  }
  // Auswahl- oder Zahlfeld mit Beschriftung über UI.field
  function einstellungFeld(label, pfad, s, opts) {
    return UI.field(label, pfad, wertLesen(s, pfad),
      Object.assign({}, opts, { attrs: 'data-einstellung="' + pfad + '"' }));
  }

  // =========================================================================
  //  EINSTELLUNGEN
  // =========================================================================
  // Reiter der Einstellungen; der gewählte gilt nur bis zum Neuladen
  // (state.einstellungenReiter, Action „einstellungen-reiter“)
  const EINSTELLUNGS_REITER = [
    { id: "allgemein", label: "Allgemein" },
    { id: "noten", label: "Noten" },
    { id: "mitarbeit", label: "Mitarbeit & Tracker" },
    { id: "stundenplan", label: "Stundenplan" },
    { id: "daten", label: "Daten" },
    { id: "ueber", label: "Über & Hilfe" }
  ];

  async function ViewEinstellungen() {
    const s = state.settings;
    // Gewählter Export-Ordner (File System Access API) – nur Name lesen,
    // keine Berechtigungsabfrage beim Anzeigen.
    const ordnerApi = !!window.showDirectoryPicker;
    const ordnerHandle = ordnerApi ? await CSV.exportOrdner() : null;
    const papierkorb = await Store.Papierkorb.alle();
    const punkte = Store.EVENT_TYPES.map((t) => zahlZeile(t.label, "mitarbeitPunkte." + t.id, s)).join("");
    const dateien = await Store.Dateien.alle();
    const mitInhalt = dateien.filter((d) => d.daten);
    const belegt = mitInhalt.reduce((n, d) => n + (d.groesse || 0), 0);
    const heatpunkte = Store.EVENT_TYPES.filter((t) => t.heatSetting)
      .map((t) => zahlZeile(t.label, t.heatSetting, s)).join("");

    const topbar =
      '<button class="iconbtn plain" data-action="home" title="Zurück">‹</button>' +
      '<div class="title-wrap"><h1 class="main">Einstellungen</h1></div>';

    // Karten je Reiter (EINSTELLUNGS_REITER); gezeigt wird nur der aktive
    const karten = {
      allgemein: [
        '<div class="card"><h2>Quartal</h2>' +
          einstellungFeld("Aktuelles Quartal", "aktuellesQuartal", s, { type: "select", options: [
            { value: "1", label: "1. Quartal" },
            { value: "2", label: "2. Quartal" },
            { value: "3", label: "3. Quartal" },
            { value: "4", label: "4. Quartal" }
          ], hint: "Neue Noten, Stunden und Mitarbeits-Ereignisse werden diesem Quartal zugeordnet." }) +
        "</div>",
        '<div class="card"><h2>Darstellung</h2>' +
          einstellungFeld("Reihenfolge der Schüler/innen", "schuelerSortierung", s, { type: "select", options: [
            { value: "nachname", label: "Alphabetisch (Nachname)" },
            { value: "manuell", label: "Manuell (▲/▼ im Schüler-Tab)" }
          ], hint: "Gilt für alle Listen: Noten, Tracker, Sitzplan, Besprechung und CSV-Exporte. Die manuelle Reihenfolge bleibt gespeichert und ist jederzeit wieder abrufbar." }) +
        "</div>"
      ],
      noten: [
        '<div class="card"><h2>Notenschlüssel für Rohpunkte</h2>' +
          '<p class="muted">Vorschlag für Spalten mit der Bewertung „Rohpunkte“ (z. B. Klassen- und Kursarbeiten): ab wie viel Prozent ' +
          "der Höchstpunktzahl es welche Note bzw. wie viele MSS-Punkte gibt. Die Punktgrenzen werden kaufmännisch auf halbe Punkte " +
          "gerundet. Jede neue Spalte bekommt eine Kopie, die du dort anpassen kannst – eine Änderung hier verändert keine " +
          "schon vergebenen Noten.</p>" +
          '<div id="ns-global">' + schluesselFelderHTML(s.notenschluessel, null) + "</div>" +
          '<div class="btn-row" style="margin-top:10px"><button class="btn small" data-action="notenschluessel-standard">Vorschlag wiederherstellen</button></div>' +
        "</div>"
      ],
      mitarbeit: [
        '<div class="card"><h2>Mitarbeit – Punkte je Ereignistyp</h2>' + punkte +
          einstellungFeld("Vergessene Hausaufgaben werten", "haModus", s, { type: "select", options: [
            { value: "punkte", label: "Punkteabzug in der Mitarbeit" },
            { value: "note6", label: "Ab der 3. je eine Note 6 (Mündliche Mitarbeit)" }
          ], hint: "Bei „Note 6“ geben vergessene Hausaufgaben keine Punkte; je drei vergessene HA im Quartal kommt eine zusätzliche Stundennote 6 in den Notenvorschlag – eine eigene Notenspalte entsteht dabei nicht." }) +
          zahlZeile("Eltern informieren ab … Mal keine HA/kein Material", "elternHinweisHA", s,
            "Der Tracker erinnert beim 3., 6., 9. … Mal im Schuljahr (bei Einstellung 3). 0 = keine Erinnerung.") +
        "</div>",
        '<div class="card"><h2>Mitarbeit – Notenschwellen</h2>' +
          '<p class="muted">Übersetzt die Punkte einer einzelnen Stunde in eine Stundennote; der Vorschlag für die Mitarbeitsnote ist der Ø aller Stundennoten. Einzelne Klassen können eigene Schwellen bekommen (Klasse → Auswertung → Schwellen), z. B. weil eine Biologiestunde andere Mitarbeit ermöglicht als eine Deutschstunde.</p>' +
          '<div id="schwellen-global">' + schwellenFelderHTML(s.mitarbeitSchwellen) + "</div>" +
        "</div>",
        '<div class="card"><h2>Heatmap</h2>' + heatpunkte +
          '<div class="field" style="margin-top:14px">' + einstellungFeld("Default-Wert für neue / zurückgesetzte Heatmap", "heatStartWert", s, { type: "number", inputmode: "numeric", hint: "Wertebereich: 0 bis 100" }) + "</div>" +
          '<div class="form-row" style="align-items:center">' +
            '<div class="grow"><strong>Y Heatmap-Punkte verfallen pro X Minuten</strong><div class="hint">Bezogen auf eine 45-Minuten-Stunde; der Tracker skaliert auf die tatsächliche Stundendauer.</div></div>' +
            zahlFeld("heatVerfallPunkte", s) + zahlFeld("heatVerfallMinuten", s, "X Minuten") +
          "</div>" +
        "</div>",
        '<div class="card"><h2>Sitzplan</h2>' +
          einstellungFeld("Sitzplan: Kacheln höchstens so klein wie bei … Spalten", "sitzplanKachelSpalten", s, { type: "number", inputmode: "numeric",
            hint: "Gilt für Tracker und Reiter Sitzplan. Hat ein Sitzplan mehr Spalten, bleiben die Kacheln so groß und das Raster lässt sich seitlich wischen. Wertebereich: 6 bis 15 (bei 15 wird nie gescrollt)." }) +
        "</div>"
      ],
      stundenplan: [
        '<div class="card"><h2>Stundenzeiten</h2>' +
          '<p class="muted">Beginn und Ende der Stunden und Pausen – gilt für jeden Schultag gleich. ' +
          "Der Tracker erkennt damit die laufende Stunde, ihre Restzeit und Doppelstunden. " +
          "Pausen und sonstige Zeiten (z. B. Frühaufsicht) zählen nicht als Unterricht.</p>" +
          stundenzeitenHTML(s) +
        "</div>",
        '<div class="card"><h2>Dateien der Stundenplanung</h2>' +
          '<p class="muted">Angehängte Dateien werden als <strong>Kopie</strong> in der App gespeichert – das Original bleibt, ' +
          "wo es war. Sie liegen dadurch doppelt auf dem Gerät und belegen Speicherplatz. Deshalb entfernt die App ihren Inhalt " +
          "automatisch, sobald die letzte Stunde, in der eine Datei vorkommt, länger als die Frist zurückliegt. Mit 📌 markierte " +
          "Dateien bleiben. Name und Größe bleiben im Fahrplan stehen – die Datei lässt sich dann neu hinzufügen.</p>" +
          '<div class="form-row">' +
            einstellungFeld("Inhalt automatisch entfernen", "dateiAufbewahrung", s, { type: "select", options: [
              { value: "frist", label: "nach der Frist" }, { value: "nie", label: "nie" }] }) +
            einstellungFeld("Frist (Tage nach der Stunde)", "dateiFristTage", s, { type: "number", inputmode: "numeric", hint: "Standard: 14 Tage" }) +
          "</div>" +
          '<p class="hint">Belegt: ' + Views.groesseText(belegt) + " in " + mitInhalt.length + (mitInhalt.length === 1 ? " Datei" : " Dateien") + ".</p>" +
          (mitInhalt.length ? '<div class="btn-row"><button class="btn danger" data-action="dateien-entfernen">Inhalt aller Dateien jetzt entfernen</button></div>' : "") +
        "</div>"
      ],
      daten: [
        '<div class="card"><h2>Datensicherung</h2><p class="muted">Alle Daten bleiben lokal im Browser. Sicherung als JSON-Datei empfohlen.</p>' +
          '<div class="btn-row">' +
            '<button class="btn" data-action="backup-export">Backup exportieren (JSON)</button>' +
            '<button class="btn" data-action="backup-import">Backup importieren</button>' +
            '<button class="btn" data-action="reset-demo">Demo-Daten neu laden</button>' +
          "</div>" +
        "</div>",
        '<div class="card"><h2>Export-Ordner</h2>' +
          '<p class="muted">Exporte (CSV/JSON) direkt in einen Ordner auf diesem Gerät speichern. ' +
          'Funktioniert in Chrome/Edge; auf dem iPad läuft der Export stattdessen über das Teilen-Blatt („In Dateien sichern“).</p>' +
          (!ordnerApi
            ? '<p class="hint">Auf diesem Gerät/Browser nicht verfügbar – Exporte laufen über das Teilen-Blatt oder den Downloads-Ordner.</p>'
            : '<p class="hint">' + (ordnerHandle
                ? "Gewählter Ordner: <strong>" + UI.esc(ordnerHandle.name) + "</strong>"
                : "Kein Ordner gewählt.") + "</p>" +
              '<div class="btn-row">' +
                '<button class="btn" data-action="export-ordner-waehlen">Ordner wählen</button>' +
                (ordnerHandle ? '<button class="btn" data-action="export-ordner-vergessen">Entfernen</button>' : "") +
              "</div>") +
        "</div>",
        '<div class="card"><h2>Papierkorb</h2>' +
          '<p class="muted">Gelöschte Klassen bleiben hier ' + Store.Papierkorb.TAGE + " Tage und lassen sich vollständig " +
          "wiederherstellen – mit Noten, Mitarbeit, Stundenplan-Einträgen, Terminen und Planungen. Danach werden sie " +
          "beim Start der App endgültig entfernt. Der Papierkorb ist nicht Teil des Backups.</p>" +
          (papierkorb.length
            ? papierkorb.map((e) => '<div class="pk-zeile"><div class="grow"><strong>' + UI.esc(e.name || "(ohne Namen)") + "</strong>" +
                '<div class="hint">gelöscht am ' + UI.esc(e.geloeschtAm.split("-").reverse().join(".")) + " · noch " +
                Store.Papierkorb.restTage(e) + " Tage</div></div>" +
                '<button class="btn small primary" data-action="papierkorb-zurueck" data-id="' + UI.esc(e.id) + '">Wiederherstellen</button>' +
                '<button class="btn small danger" data-action="papierkorb-weg" data-id="' + UI.esc(e.id) + '">Endgültig löschen</button></div>').join("")
            : '<p class="hint">Der Papierkorb ist leer.</p>') +
        "</div>",
        '<div class="card"><h2>Beispielklassen</h2>' +
          '<p class="muted">Zwei Klassen mit einem komplett durchgespielten Schuljahr zum Ausprobieren: ' +
          '„9a (Beispiel)“ mit Schulnoten und „Mathematik LK 12 (Beispiel)“ mit MSS-Punkten. ' +
          "In beiden sind das 1.–3. Quartal abgeschlossen, das 4. Quartal läuft noch. " +
          "Gibt es noch keinen Stundenplan, entsteht ein Beispiel-Stundenplan mit Planungen für die nächsten vier Wochen " +
          "(zum Ausprobieren von Rücken und ⇥). " +
          "Deine eigenen Klassen bleiben unverändert; löschen kannst du die Beispiele jederzeit über die Klasse → Bearbeiten.</p>" +
          '<div class="btn-row">' +
            '<button class="btn" data-action="seed-beispielklassen">Beispielklassen anlegen</button>' +
          "</div>" +
        "</div>",
        // Bewusst ganz unten und getrennt von „Backup exportieren“ (Action „delete-all“)
        '<div class="card gefahrzone"><h3>Alle Daten löschen</h3>' +
          '<p class="hint">Löscht alle Klassen mit Noten und Mitarbeit, Stundenplan, Termine, Planungen, Einstellungen und den ' +
          "Papierkorb von diesem Gerät. Vorher wird automatisch ein Backup als Datei gespeichert (ohne die Dateien der " +
          "Stundenplanung); damit lässt sich über „Backup importieren“ alles zurückholen.</p>" +
          '<button class="btn danger" data-action="delete-all">Alle Daten löschen …</button></div>'
      ],
      ueber: [
        '<div class="card"><h2>Was ist neu?</h2>' +
          '<p class="muted">Die Neuerungen aller Versionen ab 1.16 auf einen Blick. Nach einem Update erscheinen sie einmal von selbst.</p>' +
          '<div class="btn-row"><button class="btn" data-action="neuigkeiten">Was ist neu?</button></div>' +
        "</div>",
        '<div class="card"><h2>Hilfe &amp; Rechtliches</h2>' +
          '<p class="muted">Anleitung, Funktionsübersicht, Datenschutzerklärung, Impressum und Lizenz findest du auf der Infoseite.</p>' +
          '<p class="hint">Noten sind personenbezogene Schülerdaten: Für die Nutzung auf einem privaten Gerät ist in der Regel ' +
            "eine Genehmigung der Schulleitung nötig (Einzelheiten regelt jedes Bundesland). Die Daten liegen nur auf diesem Gerät – " +
            "exportiere deshalb regelmäßig ein Backup.</p>" +
          '<div class="btn-row"><a class="btn" href="info.html">Infoseite öffnen</a></div>' +
        "</div>",
        '<div class="card"><h2>Über</h2><p class="muted">Noten-Fritze · Version ' + APP_VERSION +
          " · lokale PWA · keine Cloud, keine Konten.</p>" +
          '<p class="hint">DB-Schema ' + DB.DB_VERSION + " · Daten-Version " + Store.SCHEMA_VERSION + ".</p>" +
          // Normaler Link, öffnet PayPal erst beim Antippen; die App selbst lädt nichts von dort.
          '<p class="muted">Noten-Fritze ist kostenlos und bleibt es. Wenn du die Weiterentwicklung unterstützen möchtest, ' +
            "freue ich mich über einen freiwilligen Beitrag.</p>" +
          '<div class="btn-row"><a class="btn" href="https://paypal.me/notenfritze" target="_blank" rel="noopener">☕ Per PayPal unterstützen</a></div></div>'
      ]
    };
    const aktiv = EINSTELLUNGS_REITER.some((r) => r.id === state.einstellungenReiter) ? state.einstellungenReiter : "allgemein";
    const body = '<div class="tabs">' + EINSTELLUNGS_REITER.map((r) =>
        '<button class="tab' + (r.id === aktiv ? " active" : "") + '" data-action="einstellungen-reiter" data-reiter="' + r.id + '">' +
        r.label + "</button>").join("") + "</div>" +
      karten[aktiv].join("");

    return { topbar, body, mount: () => {
      // Einfache Einstellungen: alle nach dem Bauplan (EINSTELLUNGEN)
      UI.$all("[data-einstellung]").forEach((feld) =>
        feld.addEventListener("change", () => einstellungSpeichern(s, feld)));
      // Zusammengesetzte Einstellungen: Notenschwellen und Stundenzeiten
      const schwellenBox = UI.$("#schwellen-global");
      if (schwellenBox) UI.$all("[data-schwelle]", schwellenBox).forEach((inp) => inp.addEventListener("change", async () => {
        const liste = schwellenAusFormular(schwellenBox);
        if (!liste.length) { UI.toast("Mindestens eine Schwelle angeben"); return; }
        s.mitarbeitSchwellen = liste;
        await Store.saveSettings(s); UI.toast("Notenschwellen gespeichert");
      }));
      const nsBox = UI.$("#ns-global");
      if (nsBox) UI.$all("[data-schluessel]", nsBox).forEach((inp) => inp.addEventListener("change", async () => {
        const neu = schluesselAusFormular(nsBox, s.notenschluessel);
        if (!neu) { UI.toast("Die Prozente müssen von unten nach oben steigen (0–100)"); return; }
        s.notenschluessel = neu;
        await Store.saveSettings(s); UI.toast("Notenschlüssel gespeichert");
      }));
      UI.$all("[data-sz-feld]").forEach((inp) => inp.addEventListener("change", () => stundenzeitFeldGeaendert(inp)));
    }};
  }

  // ---- Was ist neu? (neuigkeiten.js) ---------------------------------------
  // eintraege: Auswahl aus NEUIGKEITEN (nach einem Update nur die ungesehenen);
  // ohne Angabe alle. nachUpdate: Titel „Neu in …“ und Knopf „Alle Neuigkeiten“.
  function neuigkeitenDialog(eintraege, nachUpdate) {
    const alle = global.NEUIGKEITEN || [];
    const liste = eintraege || alle;
    const html = liste.map((n) =>
      '<div class="card" style="margin:0 0 12px"><h3 style="margin:0">Version ' + UI.esc(n.version) +
        (n.titel ? " · " + UI.esc(n.titel) : "") + "</h3>" +
        '<div class="hint">' + UI.esc(String(n.datum || "").split("-").reverse().join(".")) + "</div>" +
        '<ul style="margin:8px 0 0;padding-left:20px">' +
          (n.punkte || []).map((p) => '<li style="margin:4px 0">' + UI.esc(p) + "</li>").join("") +
        "</ul></div>").join("");
    const buttons = [];
    if (nachUpdate && liste.length < alle.length) {
      buttons.push({ label: "Alle Neuigkeiten", onClick: (close) => { close(); neuigkeitenDialog(null, false); } });
    }
    buttons.push({ label: nachUpdate ? "Alles klar" : "Schließen", className: "primary" });
    UI.modal({
      title: nachUpdate ? "Neu in Noten-Fritze " + APP_VERSION : "Was ist neu?",
      bodyHTML: html || '<p class="muted">Keine Einträge.</p>',
      buttons
    });
  }

  Object.assign(global.Views, {
    ViewEinstellungen, neuigkeitenDialog, schwellenFelderHTML, schwellenAusFormular, EINSTELLUNGEN, stundenzeitenAktion,
    schluesselFelderHTML, schluesselAusFormular, schluesselPunkteZeigen
  });
})(window);
