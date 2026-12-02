/* =========================================================================
   views.stundenplan.js – Stundenplan auf der Startseite (Wochenansicht)
   - Wochenraster Mo–Fr × Stundenzeiten; Pausenzeilen nur mit Eintrag
     (im Bearbeiten-Modus alle), heute und laufende Stunde hervorgehoben
   - Kalender: der tatsächliche Tag (Ferien, Ausfall, Verschiebung, Hinweis,
     Termine) laut Calc.tagesPlan; ganztägige Termine in eigener Zeile
   - Wochen blättern, A/B-Woche anzeigen und umstellen, Umschalter Woche · Monat
   - Bearbeiten: Zelle antippen -> Klasse oder Freitext, jede Woche oder A/B
   - Versionen: „Neuer Stundenplan ab …“, ältere Pläne im Archiv (nur lesbar)
   - Notiz je Woche (Wochenende / ToDos), darunter die nächsten Termine
   - Checkliste „✓ Vorbereitung“ je Tag über der 1. Stunde (Kopien, Versuche …):
     abhaken, Punkt direkt in der Zelle anlegen, Tipp auf den Text = ändern/löschen;
     offene Punkte vergangener Tage rot; Tipp auf „✓ Vorbereitung“ = Menü:
     als Datei oder Text importieren (an mehrere Tage anhängen, mit Vorschau),
     Woche als Datei speichern, Anleitung für die KI (kiAnleitungDialog, auch
     von views.reihen.js benutzt)
   - Tipp auf eine Klassenstunde öffnet die Stundenplanung als Fenster rechts
     neben dem Plan (views.planung.js, statt Notiz/Terminen), langes Drücken /
     Rechtsklick das Menü (Ausfall, Verschieben, Rücken, Hinweis, Termin)
   Monat, Termin- und Änderungs-Dialoge liegen in views.kalender.js, die
   Rechnungen (Wochen, A/B, Versionen, Tagesplan) in calc.stundenplan.js.
   ========================================================================= */
(function (global) {
  "use strict";

  const { state, go, render, homeUmschalterHTML, homeInfoHTML } = global.Views;
  const api = global.Views;   // views.kalender.js lädt später
  const TAGE = ["Mo", "Di", "Mi", "Do", "Fr"];

  function tagMonat(datum) {
    return datum.slice(8, 10) + "." + datum.slice(5, 7) + ".";
  }
  function datumLang(datum) {
    return tagMonat(datum) + datum.slice(0, 4);
  }
  // „Do 01.10.“
  function tagKurz(datum) {
    const p = datum.split("-");
    const wt = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)).getDay()];
    return wt + " " + tagMonat(datum);
  }
  // Name eines Blocks der Stundenzeiten („3. Std“ bzw. Pausenname)
  function blockName(blockId, kurz) {
    const b = state.settings.stundenzeiten.find((x) => x.id === blockId);
    if (!b) return "?";
    return b.art === "stunde" ? b.nr + (kurz ? ". Std" : ". Stunde") : b.name;
  }

  // Termin: Symbol + Titel (sonst Art) + Klasse; Farbe der Klasse bzw. der Art
  function terminText(t, klassen) {
    const art = Store.TERMIN_ART_MAP[t.art] || Store.TERMIN_ART_MAP.sonstiges;
    const k = t.klasseId && klassen[t.klasseId];
    return art.icon + " " + (t.titel || art.label) + (k ? " · " + (k.name || "") : "");
  }
  function terminFarbe(t, klassen) {
    const k = t.klasseId && klassen[t.klasseId];
    return k ? Calc.klassenFarbe(k) : (Store.TERMIN_ART_MAP[t.art] || Store.TERMIN_ART_MAP.sonstiges).farbe;
  }
  function terminChipHTML(t, klassen) {
    return '<div class="sp-termin" style="background:' + terminFarbe(t, klassen) + '">' + UI.esc(terminText(t, klassen)) + "</div>";
  }

  // Montag der angezeigten Woche ("" = aktuelle Woche)
  function angezeigterMontag() {
    return state.stundenplanWoche || Calc.montagVon(Store.datumLokal());
  }

  // Block, der gerade läuft (Stunde oder Pause), sonst null
  function laufenderBlockId(bloecke) {
    const d = new Date(Store.now());
    const min = d.getHours() * 60 + d.getMinutes();
    const b = bloecke.find((x) => min >= Store.hhmmZuMinuten(x.start) && min < Store.hhmmZuMinuten(x.ende));
    return b ? b.id : null;
  }

  // =========================================================================
  //  ANSICHT
  // =========================================================================
  async function ViewStundenplan() {
    const s = state.settings;
    const [versionen, klassenListe, termine, planungenListe] = await Promise.all([
      Store.Stundenplan.alle(), Store.Klassen.all(), Store.Termine.alle(), Store.Planungen.alle()
    ]);
    // Planungen der Stunden: Thema und Anhänge im Raster
    const planungen = {};
    planungenListe.forEach((p) => { planungen[p.klasseId + "|" + p.datum + "|" + p.blockId] = p; });
    const klassen = {};
    klassenListe.forEach((k) => { klassen[k.id] = k; });
    // Sitzpläne (Räume) je Klasse – für „7c (315)“ in den Kacheln
    for (const k of klassenListe) klassen[k.id] = Object.assign({}, k, { sitzplaene: await Store.Sitzplan.alle(k.id) });
    const heute = Store.datumLokal();
    const montag = angezeigterMontag();
    const version = Calc.versionFuer(versionen, montag);
    const archiv = !!(version && Calc.versionArchiviert(versionen, version, heute));
    const bearbeiten = !!(state.stundenplanBearbeiten && version && !archiv);
    const monat = state.stundenplanAnsicht === "monat" && !bearbeiten;

    const topbar =
      '<div class="title-wrap"><h1 class="main">Noten-Fritze</h1><span class="sub">Stundenplan</span></div>' +
      homeUmschalterHTML("stundenplan") +
      '<div class="grow"></div>' +
      '<button class="iconbtn" data-action="settings" title="Einstellungen">⚙️</button>' +
      (bearbeiten ? "" : '<button class="btn" data-action="termin-neu">＋ Termin</button>') +
      '<button class="btn" data-action="sp-archiv">🗂 Pläne</button>' +
      (version && !archiv && !monat
        ? '<button class="btn' + (bearbeiten ? " primary" : "") + '" data-action="sp-bearbeiten">' + (bearbeiten ? "✓ Fertig" : "✏️ Bearbeiten") + "</button>"
        : "");
    const ansichtTabs = bearbeiten ? "" : '<div class="tabs sp-ansicht">' +
      [["woche", "Woche"], ["monat", "Monat"]].map(([id, l]) =>
        '<button class="tab' + ((monat ? "monat" : "woche") === id ? " active" : "") + '" data-action="sp-ansicht" data-ansicht="' + id + '">' + l + "</button>"
      ).join("") + "</div>";

    if (monat) {
      return { topbar, body: api.monatHTML(termine, klassen, ansichtTabs) +
        homeInfoHTML() };
    }

    // Planungsfenster (views.planung.js) statt Notiz und Terminen, solange eine Stunde offen ist
    const panel = state.planungSlot && !bearbeiten ? await api.planungPanel() : null;
    const offen = panel ? state.planung : null;

    const woche = Calc.abWoche(s.abWochen, montag);
    const laufend = montag === Calc.montagVon(heute) ? laufenderBlockId(s.stundenzeiten) : null;
    const heuteTag = montag === Calc.montagVon(heute) ? ((new Date().getDay() + 6) % 7) + 1 : 0;
    const daten = TAGE.map((t, i) => Calc.datumPlusTage(montag, i));

    // Beim Bearbeiten der reine Plan, sonst der tatsächliche Tag (Kalender)
    const eintraege = bearbeiten ? (version.eintraege || []) : [];
    const tage = bearbeiten ? [] : daten.map((d) => Calc.tagesPlan(versionen, s.abWochen, termine, d));

    // Zeilen: alle Stunden; Pausen nur mit Eintrag (beim Bearbeiten alle)
    const genutzt = {};
    eintraege.forEach((e) => { genutzt[e.blockId] = true; });
    tage.forEach((p) => Object.keys(p.zellen).forEach((id) => { if (p.zellen[id].length) genutzt[id] = true; }));
    const bloecke = s.stundenzeiten.filter((b) => b.art === "stunde" || bearbeiten || genutzt[b.id]);

    const kopf = "<tr><th></th>" + TAGE.map((t, i) => {
      const frei = tage[i] && tage[i].frei;
      return '<th class="' + (i + 1 === heuteTag ? "heute" : "") + (frei ? " frei" : "") + '">' + t +
        ' <span class="muted">' + tagMonat(daten[i]) + "</span>" +
        (frei ? '<span class="sp-frei-name">🌴 ' + UI.esc(frei.titel || "frei") + "</span>" : "") + "</th>";
    }).join("") + "</tr>";

    // Checkliste „Vorbereitung“ je Tag (Kopien, Versuche …) ganz oben
    const checklisten = bearbeiten ? {} : await Store.Wochennotizen.checklisten(montag);
    const vorbereitung = bearbeiten ? "" : '<tr class="checkliste"><th class="sp-zeit">' +
      '<button class="ck-menue" data-action="ck-menue" title="Importieren, als Datei speichern, Anleitung für die KI">' +
        "<strong>✓ Vorbereitung</strong> <span class=\"ck-mehr\">⋯</span></button></th>" +
      daten.map((d, i) => '<td class="sp-check' + (i + 1 === heuteTag ? " heute" : "") + '" data-ck-datum="' + d + '">' +
        (checklisten[d] || []).map((x) => checkPunktHTML(x, d < heute)).join("") +
        '<button class="ck-neu" data-action="ck-neu" title="Punkt hinzufügen">＋</button></td>').join("") + "</tr>";

    // Ganztägige Termine in eigener Zeile über der 1. Stunde
    const ganztags = tage.some((p) => p.ganztags.length)
      ? '<tr class="ganztags"><th class="sp-zeit"><strong>Ganztägig</strong></th>' + tage.map((p, i) =>
          '<td class="sp-zelle' + (i + 1 === heuteTag ? " heute" : "") + (p.frei ? " frei" : "") + '">' +
            p.ganztags.map((t) => '<div data-action="termin-bearbeiten" data-id="' + UI.esc(t.id) + '">' + terminChipHTML(t, klassen) + "</div>").join("") +
          "</td>").join("") + "</tr>"
      : "";

    const zeilen = bloecke.map((b) => {
      const label = b.art === "stunde"
        ? "<strong>" + b.nr + ".</strong>"
        : "<strong>" + UI.esc(b.name) + "</strong>";
      const zellen = TAGE.map((t, i) => {
        const tag = i + 1;
        const klasse = "sp-zelle" + (tag === heuteTag ? " heute" : "") + (b.id === laufend && tag === heuteTag ? " jetzt" : "");
        if (bearbeiten) {
          const inhalt = Calc.eintraegeDerZelle(eintraege, tag, b.id).map((e) => eintragHTML(e, klassen)).join("");
          return '<td class="' + klasse + ' bearbeiten" data-action="sp-zelle" data-tag="' + tag + '" data-block="' + UI.esc(b.id) + '">' + inhalt + "</td>";
        }
        const p = tage[i];
        const inhalt = (p.zellen[b.id] || []).map((item) => itemHTML(item, klassen,
          item.klasseId ? planungen[item.klasseId + "|" + daten[i] + "|" + b.id] : null)).join("");
        const geoeffnet = offen && offen.datum === daten[i] && offen.blockIds.indexOf(b.id) !== -1;
        return '<td class="' + klasse + (p.frei ? " frei" : "") + (geoeffnet ? " offen" : "") + '" data-action="sp-zelle" data-datum="' + daten[i] +
          '" data-block="' + UI.esc(b.id) + '">' + inhalt + "</td>";
      }).join("");
      return '<tr class="' + (b.art === "stunde" ? "" : "pause") + '"><th class="sp-zeit">' + label +
        '<span class="muted">' + b.start + "–" + b.ende + "</span></th>" + zellen + "</tr>";
    }).join("");

    const kw = Calc.kalenderwoche(montag);
    const wochenKopf =
      '<div class="sp-wochenkopf">' +
        '<button class="iconbtn" data-action="sp-woche" data-schritt="-1" title="Vorige Woche">◀</button>' +
        '<div class="sp-wochentitel"><strong>KW ' + kw + "</strong> · " + tagMonat(montag) + "–" +
          datumLang(Calc.datumPlusTage(montag, 4)) +
          (woche ? ' · <button class="btn small" data-action="sp-ab" title="A/B-Woche umstellen">' + woche + "-Woche</button>" : "") +
        "</div>" +
        '<button class="iconbtn" data-action="sp-woche" data-schritt="1" title="Nächste Woche">▶</button>' +
        (montag !== Calc.montagVon(heute) ? '<button class="btn small" data-action="sp-woche" data-schritt="0">Heute</button>' : "") +
        '<div class="grow"></div>' +
        '<button class="btn small" data-action="krank" title="Alle Stunden eines Zeitraums fallen aus, Planungen rücken weiter">🤒 Ich bin krank</button>' +
        ansichtTabs +
      "</div>";

    let hinweis = "";
    if (!version) {
      hinweis = '<div class="hint-box">Für diese Woche gibt es noch keinen Stundenplan.</div>';
    } else if (archiv) {
      const bis = Calc.versionBis(versionen, version);
      hinweis = '<div class="hint-box"><strong>Archiv:</strong> Dieser Stundenplan galt ' +
        (version.gueltigAb ? "vom " + datumLang(version.gueltigAb) + " " : "") + (bis ? "bis " + datumLang(bis) : "") +
        " und lässt sich nur noch ansehen.</div>";
    } else if (bearbeiten) {
      hinweis = '<div class="hint-box"><strong>Bearbeiten:</strong> Zelle antippen, um eine Klasse oder einen Freitext ' +
        "(z. B. Aufsicht) einzutragen. " +
        (version.gueltigAb ? "Dieser Plan gilt ab " + datumLang(version.gueltigAb) + ". " : "") +
        "Für einen Wechsel (z. B. zum Halbjahr) „Neuer Stundenplan ab …“ wählen – der bisherige bleibt dann im Archiv.</div>";
    }

    const notiz = panel ? "" : await Store.Wochennotizen.get(montag);
    const body = hinweis + wochenKopf +
      '<div class="sp-layout' + (panel ? " mit-planung" : "") + '">' +
        '<div class="table-wrap sp-wrap"><table class="sp-tabelle' + (bearbeiten ? " bearbeiten" : "") + '"><thead>' + kopf + "</thead><tbody>" +
          vorbereitung + ganztags + zeilen + "</tbody></table></div>" +
        (panel
          ? '<div class="sp-seite pl-seite">' + panel.html + "</div>"
          : '<div class="sp-seite">' +
              '<div class="card sp-notiz"><h3>Wochenende &amp; ToDos</h3>' +
                '<textarea id="sp-notiz" placeholder="Notizen für diese Woche …">' + UI.esc(notiz) + "</textarea>" +
                '<div class="hint">Gehört zur KW ' + kw + ", wird automatisch gespeichert.</div></div>" +
              naechsteTermineHTML(termine, klassen, heute) +
            "</div>") +
      "</div>" +
      homeInfoHTML();

    return { topbar, body, fullWidth: !!panel, mount: () => {
      if (panel) panel.mount();
      // Langes Drücken / Rechtsklick: Menü der Zelle (Ausfall, Verschieben, …)
      if (!bearbeiten) UI.langDruck(UI.$(".sp-tabelle"), ".sp-zelle[data-datum]", (el) =>
        api.zellenMenue(el.getAttribute("data-datum"), el.getAttribute("data-block")));
      const feld = UI.$("#sp-notiz");
      if (feld) feld.addEventListener("change", async () => {
        await Store.Wochennotizen.save(montag, feld.value);
        UI.toast("Notiz gespeichert");
      });
    }};
  }

  // Ein Punkt der Checkliste; vorbei: der Tag ist vorüber (offene Punkte rot)
  function checkPunktHTML(x, vorbei) {
    return '<div class="ck-punkt' + (x.erledigt ? " erledigt" : vorbei ? " ueberfaellig" : "") + '" data-ck-id="' + UI.esc(x.id) + '">' +
      '<button class="ck-box" data-action="ck-toggle" title="' + (x.erledigt ? "Wieder offen" : "Erledigt") + '">' + (x.erledigt ? "✓" : "") + "</button>" +
      '<span class="ck-text" data-action="ck-bearbeiten">' + UI.esc(x.text) + "</span></div>";
  }

  // ---- Checkliste „Vorbereitung“ -------------------------------------------------
  function checkOrt(el) {
    const td = el.closest("[data-ck-datum]");
    const punkt = el.closest("[data-ck-id]");
    return { td, datum: td.getAttribute("data-ck-datum"), id: punkt ? punkt.getAttribute("data-ck-id") : null };
  }
  // Änderungen nacheinander (Kette) – schnelles Antippen mehrerer Kästchen
  // würde sonst gleichzeitig lesen und einen Haken überschreiben.
  let checkKette = Promise.resolve();
  function checkNacheinander(fn) {
    checkKette = checkKette.catch(() => {}).then(fn);
    return checkKette;
  }
  async function checkListe(datum) {
    return ((await Store.Wochennotizen.checklisten(Calc.montagVon(datum)))[datum] || []).map((x) => Object.assign({}, x));
  }
  // Abhaken: nur den Punkt im DOM umstellen (kein render – geht schneller und
  // lässt das Planungsfenster in Ruhe)
  function checkToggle(el) {
    const o = checkOrt(el);
    return checkNacheinander(async () => {
      const liste = await checkListe(o.datum);
      const x = liste.find((y) => y.id === o.id);
      if (!x) return;
      x.erledigt = !x.erledigt;
      await Store.Wochennotizen.checklisteSetzen(Calc.montagVon(o.datum), o.datum, liste);
      const alt = o.td.querySelector('[data-ck-id="' + o.id + '"]');
      if (alt) alt.outerHTML = checkPunktHTML(x, o.datum < Store.datumLokal());
    });
  }
  // Neuer Punkt direkt in der Zelle: Enter speichert und öffnet das nächste
  // Feld, Esc oder ein leeres Feld beim Verlassen schließt.
  function checkNeu(el) {
    const o = checkOrt(el);
    if (o.td.querySelector(".ck-eingabe")) { o.td.querySelector(".ck-eingabe").focus(); return; }
    const feld = document.createElement("input");
    feld.type = "text";
    feld.className = "ck-eingabe";
    feld.placeholder = "z. B. Kopien 9a";
    o.td.insertBefore(feld, el);
    feld.focus();
    let fertig = false;
    const sichern = () => {
      const text = feld.value.trim();
      if (!text) return Promise.resolve(false);
      feld.value = "";
      return checkNacheinander(async () => {
        const liste = await checkListe(o.datum);
        const x = { id: Store.uid(), text, erledigt: false };
        liste.push(x);
        await Store.Wochennotizen.checklisteSetzen(Calc.montagVon(o.datum), o.datum, liste);
        feld.insertAdjacentHTML("beforebegin", checkPunktHTML(x, o.datum < Store.datumLokal()));
        return true;
      });
    };
    feld.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); sichern().catch(UI.fehlerMelden); }
      else if (ev.key === "Escape") { fertig = true; feld.remove(); }
    });
    feld.addEventListener("blur", () => {
      if (fertig) return;
      fertig = true;
      sichern().then(() => feld.remove()).catch(UI.fehlerMelden);
    });
  }
  // Tipp auf den Text: ändern oder löschen
  async function checkBearbeiten(el) {
    const o = checkOrt(el);
    const liste = await checkListe(o.datum);
    const x = liste.find((y) => y.id === o.id);
    if (!x) return;
    const speichern = async (neu) => { await Store.Wochennotizen.checklisteSetzen(Calc.montagVon(o.datum), o.datum, neu); render(); };
    UI.modal({
      title: "Vorbereitung · " + tagKurz(o.datum),
      bodyHTML: UI.field("Punkt", "text", x.text, { placeholder: "z. B. Kopien 9a" }) +
        '<div class="field"><label class="hstack"><input type="checkbox" id="ck-erledigt" style="width:auto;min-height:auto"' +
          (x.erledigt ? " checked" : "") + "> Erledigt</label></div>",
      buttons: [
        { label: "Löschen", className: "danger", onClick: async (close) => { close(); await speichern(liste.filter((y) => y !== x)); } },
        { label: "Abbrechen" },
        { label: "Speichern", className: "primary", onClick: async (close, box) => {
          const text = box.querySelector('[name="text"]').value.trim();
          x.erledigt = box.querySelector("#ck-erledigt").checked;
          close();
          await speichern(text ? liste.map((y) => (y === x ? Object.assign(x, { text }) : y)) : liste.filter((y) => y !== x));
        }}
      ]
    });
  }

  // ---- Checkliste: Import, Datei, Anleitung für die KI ----------------------------
  // Menü hinter „✓ Vorbereitung“. Die Dateiauswahl muss direkt im Tipp
  // aufgehen (input.click() synchron), sonst blockt iOS.
  function checkMenue() {
    const montag = angezeigterMontag();
    const knopf = (id, text, hint) => '<button class="btn ck-menue-knopf" id="' + id + '">' + text + "</button>" +
      '<div class="hint" style="margin:2px 0 12px">' + hint + "</div>";
    UI.modal({
      title: "✓ Vorbereitung",
      bodyHTML:
        '<p class="muted">Die Checkliste kann auch aus einer Datei kommen – zum Beispiel von einer KI, mit der du ' +
          "deine Stunden planst. Importierte Punkte werden angehängt; was schon dasteht, bleibt, und doppelte Punkte " +
          "werden übersprungen.</p>" +
        knopf("ck-m-datei", "Datei importieren …", "Eine JSON-Datei mit Punkten für einen oder mehrere Tage.") +
        knopf("ck-m-text", "Text einfügen …", "Wenn die KI das JSON nur als Text liefert: kopieren und hier einfügen.") +
        knopf("ck-m-speichern", "Diese Woche als Datei speichern", "Die Punkte von Mo–Fr mit Datum, ohne Haken – zum Aufheben oder Weitergeben.") +
        knopf("ck-m-ki", "Anleitung für die KI", "Ein Text, der der KI das Dateiformat erklärt. Einfach in den Chat mit der KI kopieren.") +
        '<input type="file" id="ck-datei" accept=".json,application/json" hidden>',
      buttons: [{ label: "Schließen" }],
      onMount: (box) => {
        const datei = box.querySelector("#ck-datei");
        const schliessen = () => { const b = box.querySelector(".actions .btn"); if (b) b.click(); };
        box.querySelector("#ck-m-datei").addEventListener("click", () => datei.click());
        datei.addEventListener("change", () => {
          const f = datei.files && datei.files[0];
          if (!f) return;
          schliessen();
          dateiAlsText(f).then((text) => checkImportText(text, montag)).catch(UI.fehlerMelden);
        });
        box.querySelector("#ck-m-text").addEventListener("click", () => { schliessen(); checkTextDialog(montag); });
        box.querySelector("#ck-m-speichern").addEventListener("click", () => { schliessen(); checkWocheSpeichern(montag).catch(UI.fehlerMelden); });
        box.querySelector("#ck-m-ki").addEventListener("click", () => {
          schliessen();
          kiAnleitungDialog("Anleitung für die KI · Checkliste", checkKiAnleitung());
        });
      }
    });
  }
  function dateiAlsText(datei) {
    return new Promise((resolve, reject) => {
      const leser = new FileReader();
      leser.onload = () => resolve(String(leser.result || ""));
      leser.onerror = () => reject(leser.error);
      leser.readAsText(datei);
    });
  }
  function checkTextDialog(montag) {
    UI.modal({
      title: "Checkliste als Text einfügen",
      bodyHTML: '<p class="muted">Das JSON aus dem Chat mit der KI hier einfügen.</p>' +
        '<textarea id="ck-json" rows="10" style="width:100%;font-family:monospace;font-size:13px" placeholder=\'{ "app": "noten-fritze-checkliste", "tage": [ … ] }\'></textarea>',
      buttons: [
        { label: "Abbrechen" },
        { label: "Weiter", className: "primary", onClick: (close, box) => {
          const text = box.querySelector("#ck-json").value;
          if (!text.trim()) { UI.toast("Bitte zuerst den Text einfügen"); return; }
          close();
          checkImportText(text, montag).catch(UI.fehlerMelden);
        }}
      ]
    });
  }
  // JSON lesen; KI-Antworten stehen oft in ```json … ``` – das wird abgeschnitten.
  function jsonAusText(text) {
    let t = String(text || "").trim();
    const block = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (block) t = block[1].trim();
    try { return JSON.parse(t); } catch (e) {
      throw new Error("Der Text ist kein gültiges JSON. Bitte die Datei bzw. den ganzen Text der KI übernehmen.");
    }
  }
  // Prüfen, Vorschau zeigen, anhängen. Punkte ohne Datum: Tag der angezeigten Woche wählen.
  async function checkImportText(text, montag) {
    const datei = Calc.checklisteAusDatei(jsonAusText(text));
    const heute = Store.datumLokal();
    const wochenTage = [0, 1, 2, 3, 4].map((i) => Calc.datumPlusTage(montag, i));
    const ohneDatum = datei.tage.find((t) => !t.datum);
    const mitDatum = datei.tage.filter((t) => t.datum);
    const tageFuer = (zielTag) => mitDatum.concat(ohneDatum ? [{ datum: zielTag, punkte: ohneDatum.punkte }] : []);
    const vorhandenLaden = async (tage) => {
      const montage = [];
      tage.forEach((t) => { const m = Calc.montagVon(t.datum); if (montage.indexOf(m) === -1) montage.push(m); });
      const listen = await Promise.all(montage.map((m) => Store.Wochennotizen.checklisten(m)));
      return listen.reduce((o, l) => Object.assign(o, l), {});
    };
    const vorschauHTML = (plan) =>
      '<ul class="ck-vorschau">' + plan.map((p) => "<li>" + (p.wochenende
        ? '<span class="danger-text">' + tagKurz(p.datum) + " liegt am Wochenende und wird nicht übernommen (" + p.anzahl + (p.anzahl === 1 ? " Punkt" : " Punkte") + ").</span>"
        : "<strong>" + tagKurz(p.datum) + "</strong> " + p.datum.slice(0, 4) + ": " +
          (p.neu.length ? p.neu.length + (p.neu.length === 1 ? " neuer Punkt" : " neue Punkte") : "nichts Neues") +
          (p.doppelt ? ' <span class="muted">(' + p.doppelt + " schon vorhanden, wird übersprungen)</span>" : "") +
          (p.neu.length ? '<div class="hint">' + p.neu.map((x) => UI.esc(x)).join(" · ") + "</div>" : "")) +
        "</li>").join("") + "</ul>" +
      (datei.falscheDaten.length ? '<p class="danger-text">Nicht übernommen, weil das Datum nicht stimmt: ' +
        datei.falscheDaten.map((d) => UI.esc(d)).join(", ") + " (erwartet JJJJ-MM-TT).</p>" : "");
    let zielTag = wochenTage.indexOf(heute) >= 0 ? heute : montag;
    let plan = [];
    const aktualisieren = async (box) => {
      const tage = tageFuer(zielTag);
      plan = Calc.checklisteImportPlan(tage, await vorhandenLaden(tage));
      box.querySelector("#ck-plan").innerHTML = vorschauHTML(plan);
    };
    UI.modal({
      title: "Checkliste importieren",
      bodyHTML:
        (ohneDatum
          ? UI.field(ohneDatum.punkte.length + (ohneDatum.punkte.length === 1 ? " Punkt" : " Punkte") + " ohne Datum – an welchen Tag?", "zieltag", zielTag, {
              type: "select", options: wochenTage.map((d) => ({ value: d, label: tagKurz(d) + d.slice(0, 4) })) })
          : "") +
        '<div id="ck-plan"><p class="muted">Einen Moment …</p></div>',
      onMount: (box) => {
        const wahl = box.querySelector('[name="zieltag"]');
        if (wahl) wahl.addEventListener("change", () => { zielTag = wahl.value; aktualisieren(box).catch(UI.fehlerMelden); });
        aktualisieren(box).catch(UI.fehlerMelden);
      },
      buttons: [
        { label: "Abbrechen" },
        { label: "Anhängen", className: "primary", onClick: async (close) => {
          const neu = plan.reduce((n, p) => n + p.neu.length, 0);
          if (!neu) { UI.toast("Es gibt nichts Neues zum Anhängen"); return; }
          close();
          const anzahl = await Store.Wochennotizen.checklistenAnhaengen(tageFuer(zielTag));
          const erster = plan.find((p) => p.neu.length);
          state.stundenplanWoche = Calc.montagVon(erster.datum);
          await render();
          UI.toast(anzahl + (anzahl === 1 ? " Punkt" : " Punkte") + " in die Vorbereitung übernommen");
        }}
      ]
    });
  }
  async function checkWocheSpeichern(montag) {
    const datei = Calc.checklisteDatei(await Store.Wochennotizen.checklisten(montag));
    if (!datei.tage.length) { UI.toast("In dieser Woche steht noch nichts in der Vorbereitung"); return; }
    const status = await CSV.speichern("vorbereitung_" + montag + ".json", JSON.stringify(datei, null, 2), "application/json");
    if (status !== "abgebrochen") UI.toast("Vorbereitung der Woche gespeichert");
  }
  // „Mi 02.12.2026“
  function heuteText() {
    const h = Store.datumLokal();
    return tagKurz(h) + h.slice(0, 4);
  }
  function checkKiAnleitung() {
    return [
      "Erstelle mir zusätzlich eine Checkliste „Vorbereitung“ für die App Noten-Fritze als JSON " +
        "(Datei mit der Endung .json oder als Codeblock).",
      "Sie enthält, was ich an einem Schultag VOR der ersten Stunde vorbereiten muss: z. B. Kopien (mit Anzahl), " +
        "Material, Geräte, Räume, Absprachen.",
      "",
      "Format:",
      "{",
      '  "app": "noten-fritze-checkliste",',
      '  "tage": [',
      '    { "datum": "2026-12-07", "punkte": ["Arbeitsblatt Brüche für 9a kopieren (28×)", "Beamer in Raum 204 testen"] },',
      '    { "datum": "2026-12-08", "punkte": ["Versuchsmaterial für LK 12 aus der Sammlung holen"] }',
      "  ]",
      "}",
      "",
      "Regeln:",
      "- Datum im Format JJJJ-MM-TT, nur Montag bis Freitag. Heute ist " + heuteText() + ".",
      "- Ein Eintrag in \"tage\" je Schultag; ein Punkt = eine kurze, konkrete Aufgabe (höchstens 300 Zeichen).",
      "- Keine weiteren Felder, keine Kommentare im JSON."
    ].join("\n");
  }
  // Anleitung für die KI anzeigen und kopieren (Zwischenablage, sonst markieren)
  function kiAnleitungDialog(titel, text) {
    UI.modal({
      title: titel,
      bodyHTML: '<p class="muted">Diesen Text in den Chat mit deiner KI kopieren und darunter schreiben, worum es geht ' +
          "(z. B. die geplanten Stunden). Die Antwort dann hier importieren – als Datei oder über „Text einfügen“. " +
          "Noten-Fritze schickt dabei selbst nichts ins Internet.</p>" +
        '<textarea id="ki-text" rows="14" readonly style="width:100%;font-family:monospace;font-size:12px">' + UI.esc(text) + "</textarea>",
      buttons: [
        { label: "Schließen" },
        { label: "Kopieren", className: "primary", onClick: (close, box) => {
          const feld = box.querySelector("#ki-text");
          const markieren = () => { feld.focus(); feld.select(); feld.setSelectionRange(0, feld.value.length); };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => { UI.toast("Anleitung kopiert"); close(); },
              () => { markieren(); UI.toast("Text ist markiert – jetzt kopieren"); });
          } else {
            markieren();
            UI.toast("Text ist markiert – jetzt kopieren");
          }
        }}
      ]
    });
  }

  // Die nächsten 14 Tage (ab heute) unter der Wochennotiz
  function naechsteTermineHTML(termine, klassen, heute) {
    const liste = Calc.naechsteTermine(termine, heute, 14);
    return '<div class="card sp-naechste"><h3>Nächste Termine</h3>' +
      (liste.length
        ? liste.map((t) => '<div class="sp-naechster" data-action="termin-bearbeiten" data-id="' + UI.esc(t.id) + '">' +
            '<span class="muted">' + (t.art === "ferien"
              ? (t.datum < heute ? "bis " : tagKurz(t.datum) + " – ") + tagKurz(t.bis || t.datum)
              : tagKurz(t.datum)) +
            (t.blockId ? " · " + UI.esc(blockName(t.blockId, true)) : "") + "</span>" +
            terminChipHTML(t, klassen) + "</div>").join("")
        : '<p class="hint">In den nächsten 14 Tagen steht nichts an.</p>') +
      "</div>";
  }

  // Raum einer Stunde: der Sitzplan, auf den der Tracker beim Start umschaltet –
  // der des Plan-Eintrags, sonst der zuletzt benutzte, sonst der erste
  // (wie trackerStartDialog). Ergebnis: „ (315)“ oder "".
  function raumHTML(k, sitzplanId) {
    const sp = k && k.sitzplaene;
    if (!sp || !sp.plaene.length) return "";
    const plan = sp.plaene.find((p) => p.id === sitzplanId) || sp.plaene.find((p) => p.id === sp.aktivId) || sp.plaene[0];
    return plan && plan.name ? ' <span class="sp-raum">(' + UI.esc(plan.name) + ")</span>" : "";
  }

  // Eintrag des Plans (Bearbeiten-Modus): Klasse oder Freitext, A/B-Kennung
  function eintragHTML(e, klassen) {
    const ab = e.woche !== "alle" ? '<span class="sp-ab">' + e.woche + "</span>" : "";
    if (e.klasseId) {
      const k = klassen[e.klasseId];
      if (!k) return "";
      return '<div class="sp-eintrag" style="background:' + Calc.klassenFarbe(k) + '">' + ab +
        '<span class="nm">' + UI.esc(k.name || "(ohne Namen)") + raumHTML(k, e.sitzplanId) + "</span>" +
        (k.fach ? '<span class="fach">' + UI.esc(k.fach) + "</span>" : "") + "</div>";
    }
    return '<div class="sp-eintrag frei">' + ab + '<span class="nm">' + UI.esc(e.titel || "") + "</span></div>";
  }

  // Eintrag des tatsächlichen Tages (Ansicht): Stunde mit Änderung oder Termin;
  // planung: Fahrplan dieser Stunde (Thema, 📎 bei Links/Dateien) oder null
  function itemHTML(item, klassen, planung) {
    if (item.typ === "termin") return terminChipHTML(item.termin, klassen);
    const k = item.klasseId ? klassen[item.klasseId] : null;
    if (item.klasseId && !k) return "";
    const a = item.aenderung;
    const weg = a && (a.aenderung === "ausfall" || a.aenderung === "verschoben");
    let zusatz = "";
    if (a && a.aenderung === "ausfall") zusatz = '<span class="sp-vermerk">fällt aus' + (a.notiz ? ": " + UI.esc(a.notiz) : "") + "</span>";
    else if (a && a.aenderung === "verschoben") zusatz = '<span class="sp-vermerk">→ ' + tagKurz(a.nachDatum) + " " + UI.esc(blockName(a.nachBlockId, true)) + "</span>";
    else if (a && a.notiz) zusatz = '<span class="sp-vermerk">ℹ︎ ' + UI.esc(a.notiz) + "</span>";
    if (item.verschobenVon) {
      const v = item.verschobenVon;
      zusatz = '<span class="sp-vermerk">↪ von ' + tagKurz(v.datum) + " " + UI.esc(blockName(v.blockId, true)) + "</span>" +
        (v.notiz ? '<span class="sp-vermerk">ℹ︎ ' + UI.esc(v.notiz) + "</span>" : "");
    }
    const cls = "sp-eintrag" + (k ? "" : " frei") + (weg ? " weg" : "") + (item.verschobenVon ? " hergeschoben" : "");
    const anhaenge = planung && !weg ? (planung.bausteine || []).filter((x) => x.typ === "link" || x.typ === "datei").length : 0;
    const reihe = planung && !weg && planung.reihe ? '<span class="sp-reihe">' + UI.esc(planung.reihe) + "</span>" : "";
    const thema = reihe + (planung && !weg && planung.thema
      ? '<span class="sp-thema">' + UI.esc(planung.thema) + (anhaenge ? " 📎" : "") + "</span>"
      : (anhaenge ? '<span class="sp-thema">📎</span>' : ""));
    return '<div class="' + cls + '"' + (k ? ' style="background:' + Calc.klassenFarbe(k) + '"' : "") + ">" +
      '<span class="nm">' + UI.esc(k ? (k.name || "(ohne Namen)") : item.titel) + (k ? raumHTML(k, item.sitzplanId) : "") + "</span>" +
      (k && k.fach && !zusatz && !thema ? '<span class="fach">' + UI.esc(k.fach) + "</span>" : "") + thema + zusatz + "</div>";
  }

  // =========================================================================
  //  AKTIONEN
  // =========================================================================
  async function stundenplanEinrichten() {
    const versionen = await Store.Stundenplan.alle();
    if (!versionen.length) await Store.Stundenplan.neu(null);
    await ansichtSetzen("stundenplan");
    state.stundenplanWoche = "";
    state.stundenplanAnsicht = "woche";
    state.stundenplanBearbeiten = true;
    render();
  }

  // Startseite: Klassen, Stundenplan oder Reihen (wird gemerkt)
  async function ansichtSetzen(ansicht) {
    const s = await Store.getSettings();
    s.startAnsicht = ansicht === "stundenplan" || ansicht === "reihen" ? ansicht : "klassen";
    await Store.saveSettings(s);
    if (ansicht !== "stundenplan") state.stundenplanBearbeiten = false;
  }

  function wocheBlaettern(schritt) {
    const n = parseInt(schritt, 10) || 0;
    state.stundenplanWoche = n === 0 ? "" : Calc.datumPlusTage(angezeigterMontag(), 7 * n);
    render();
  }

  // Ansicht: Tipp auf eine Klassenstunde öffnet die Stundenplanung, sonst das
  // Menü der Zelle (leere Zelle: neuer Termin). Bearbeiten: Zelle belegen.
  async function stundenplanZelle(el) {
    if (!state.stundenplanBearbeiten) {
      const datum = el.getAttribute("data-datum"), blockId = el.getAttribute("data-block");
      const [versionen, termine] = await Promise.all([Store.Stundenplan.alle(), Store.Termine.alle()]);
      const plan = Calc.tagesPlan(versionen, state.settings.abWochen, termine, datum);
      const items = plan.zellen[blockId] || [];
      const stunde = state.settings.stundenzeiten.some((b) => b.id === blockId && b.art === "stunde");
      // Eine Stunde, die hier (noch) liegt – auch ausgefallen, nicht weggeschoben
      const klassenStunde = stunde && items.find((i) => i.typ === "stunde" && i.klasseId &&
        !(i.aenderung && i.aenderung.aenderung === "verschoben"));
      if (klassenStunde) {
        state.planungSlot = { klasseId: klassenStunde.klasseId, datum, blockId };
        return render();
      }
      if (!items.length) return api.terminDialog(null, { datum, blockId });
      return api.zellenMenue(datum, blockId);
    }
    const versionen = await Store.Stundenplan.alle();
    const version = Calc.versionFuer(versionen, angezeigterMontag());
    if (!version) return;
    zelleDialog(version, parseInt(el.getAttribute("data-tag"), 10), el.getAttribute("data-block"));
  }

  // Dialog einer Zelle: jede Woche ein Eintrag oder A/B getrennt; Eintrag =
  // Klasse (optional mit Raum) oder Freitext.
  async function zelleDialog(version, tag, blockId) {
    const s = state.settings;
    const block = s.stundenzeiten.find((b) => b.id === blockId);
    if (!block) return;
    const klassen = (await Store.Klassen.all()).sort((a, b) => String(a.name).localeCompare(String(b.name), "de"));
    const raeume = {};
    for (const k of klassen) {
      const alle = await Store.Sitzplan.alle(k.id);
      if (alle.plaene.length > 1) raeume[k.id] = alle.plaene;
    }
    const vorhanden = Calc.eintraegeDerZelle(version.eintraege, tag, blockId);
    const abModus = vorhanden.some((e) => e.woche !== "alle");
    const stunden = s.stundenzeiten.filter((b) => b.art === "stunde");
    const folge = block.art === "stunde" ? stunden[stunden.indexOf(block) + 1] : null;

    const optionen = '<option value="">– frei –</option>' +
      klassen.map((k) => '<option value="k:' + UI.esc(k.id) + '">' + UI.esc(k.name || "(ohne Namen)") +
        (k.fach ? " · " + UI.esc(k.fach) : "") + "</option>").join("") +
      '<option value="t">Freitext (z. B. Aufsicht, AG) …</option>';
    const slotHTML = (slot, label) => {
      const e = vorhanden.find((x) => x.woche === slot) || null;
      const wert = e ? (e.klasseId ? "k:" + e.klasseId : "t") : "";
      return '<div class="sp-slot" data-slot="' + slot + '">' +
        (label ? "<h4>" + label + "</h4>" : "") +
        '<select data-feld="was">' + optionen.replace('value="' + UI.esc(wert) + '"', 'value="' + UI.esc(wert) + '" selected') + "</select>" +
        '<input type="text" data-feld="titel" placeholder="z. B. Pausenaufsicht Hof" value="' + UI.esc(e && !e.klasseId ? e.titel : "") + '">' +
        '<select data-feld="raum" data-vorwahl="' + UI.esc((e && e.sitzplanId) || "") + '"></select>' +
      "</div>";
    };
    const bodyHTML =
      '<div class="seg sp-modus"><button type="button" data-modus="alle"' + (abModus ? "" : ' class="active"') + ">Jede Woche</button>" +
        '<button type="button" data-modus="ab"' + (abModus ? ' class="active"' : "") + ">A/B unterschiedlich</button></div>" +
      '<div class="sp-slots" data-modus="alle">' + slotHTML("alle", "") + "</div>" +
      '<div class="sp-slots" data-modus="ab">' + slotHTML("A", "A-Woche") + slotHTML("B", "B-Woche") + "</div>" +
      (folge ? '<div class="field"><label class="hstack"><input type="checkbox" id="sp-doppel" style="width:auto;min-height:auto"> Auch die ' +
        folge.nr + ". Stunde (Doppelstunde)</label></div>" : "");

    const titel = TAGE[tag - 1] + " · " + (block.art === "stunde" ? block.nr + ". Stunde" : block.name) +
      " (" + block.start + "–" + block.ende + ")";
    UI.modal({
      title: titel, bodyHTML,
      buttons: [
        { label: "Abbrechen" },
        { label: "Leeren", onClick: async (close) => {
          close();
          await Store.Stundenplan.zelleSetzen(version, tag, blockId, []);
          render();
        }},
        { label: "Speichern", className: "primary", onClick: async (close, box) => {
          const ab = box.querySelector(".sp-modus .active").getAttribute("data-modus") === "ab";
          const slots = ab ? ["A", "B"] : ["alle"];
          const liste = [];
          for (const slot of slots) {
            const el = box.querySelector('.sp-slot[data-slot="' + slot + '"]');
            const was = el.querySelector('[data-feld="was"]').value;
            if (!was) continue;
            if (was === "t") {
              const t = el.querySelector('[data-feld="titel"]').value.trim();
              if (!t) { UI.toast("Bitte einen Text eingeben"); return; }
              liste.push({ woche: slot, titel: t });
            } else {
              const raum = el.querySelector('[data-feld="raum"]');
              liste.push({ woche: slot, klasseId: was.slice(2), sitzplanId: (raum && raum.value) || null });
            }
          }
          const doppel = box.querySelector("#sp-doppel");
          close();
          await Store.Stundenplan.zelleSetzen(version, tag, blockId, liste);
          if (doppel && doppel.checked) await Store.Stundenplan.zelleSetzen(version, tag, folge.id, liste);
          if (ab && liste.length && !Calc.abWoche(s.abWochen, angezeigterMontag())) await abWocheDialog(true);
          render();
        }}
      ],
      onMount: (box) => {
        const zeigen = () => {
          const modus = box.querySelector(".sp-modus .active").getAttribute("data-modus");
          UI.$all(".sp-slots", box).forEach((x) => { x.style.display = x.getAttribute("data-modus") === modus ? "" : "none"; });
          UI.$all(".sp-slot", box).forEach((slot) => {
            const was = slot.querySelector('[data-feld="was"]').value;
            const titelFeld = slot.querySelector('[data-feld="titel"]');
            titelFeld.style.display = was === "t" ? "" : "none";
            const raum = slot.querySelector('[data-feld="raum"]');
            const plaene = was.indexOf("k:") === 0 ? raeume[was.slice(2)] : null;
            if (!plaene) { raum.style.display = "none"; raum.innerHTML = ""; return; }
            const vorwahl = raum.value || raum.getAttribute("data-vorwahl");
            raum.innerHTML = '<option value="">Raum: zuletzt benutzter</option>' + plaene.map((p) =>
              '<option value="' + UI.esc(p.id) + '"' + (p.id === vorwahl ? " selected" : "") + ">Raum: " + UI.esc(p.name) + "</option>").join("");
            raum.style.display = "";
          });
        };
        UI.$all(".sp-modus button", box).forEach((btn) => btn.addEventListener("click", () => {
          UI.$all(".sp-modus button", box).forEach((x) => x.classList.toggle("active", x === btn));
          zeigen();
        }));
        UI.$all('[data-feld="was"]', box).forEach((sel) => sel.addEventListener("change", zeigen));
        zeigen();
      }
    });
  }

  // A/B-Woche der angezeigten Woche festlegen; ab dort wechseln die Wochen ab.
  function abWocheDialog(ersteinrichtung) {
    const montag = angezeigterMontag();
    const aktuell = Calc.abWoche(state.settings.abWochen, montag);
    return new Promise((resolve) => {
      // onClose meldet sonst schon beim Schließen „abgebrochen“
      let gewaehlt = false;
      const setzen = (woche) => async (close) => {
        gewaehlt = true;
        close();
        const s = await Store.getSettings();
        s.abWochen = Calc.abWocheSetzen(s.abWochen, montag, woche);
        await Store.saveSettings(s);
        UI.toast("KW " + Calc.kalenderwoche(montag) + " ist eine " + woche + "-Woche – ab hier wechseln die Wochen ab");
        resolve(woche);
      };
      UI.modal({
        title: ersteinrichtung ? "A/B-Wochen einrichten" : "A/B-Woche umstellen",
        bodyHTML: "<p>Ist die Woche vom " + datumLang(montag) + " (KW " + Calc.kalenderwoche(montag) + ") eine A- oder B-Woche?</p>" +
          '<p class="muted">Ab dieser Woche wechseln A und B jede Woche. Frühere Wochen bleiben, wie sie waren.</p>',
        onClose: () => { if (!gewaehlt) resolve(null); },
        buttons: [
          { label: "Abbrechen", onClick: (close) => { close(); resolve(null); } },
          { label: "A-Woche", className: aktuell === "A" ? "primary" : "", onClick: setzen("A") },
          { label: "B-Woche", className: aktuell === "B" ? "primary" : "", onClick: setzen("B") }
        ]
      });
    });
  }
  async function abWocheUmstellen() {
    if (await abWocheDialog(false)) render();
  }

  // Übersicht der Pläne: aktuell, geplant, Archiv; neuer Plan ab einem Montag.
  async function plaeneDialog() {
    const versionen = await Store.Stundenplan.alle();
    const heute = Store.datumLokal();
    const aktuell = Calc.versionFuer(versionen, heute);
    const zeilen = versionen.slice().reverse().map((v) => {
      const bis = Calc.versionBis(versionen, v);
      const status = aktuell && v.id === aktuell.id ? "aktuell"
        : Calc.versionArchiviert(versionen, v, heute) ? "Archiv" : "geplant";
      const zeitraum = (v.gueltigAb ? "ab " + datumLang(v.gueltigAb) : "von Anfang an") + (bis ? " bis " + datumLang(bis) : "");
      return '<div class="undo-zeile">' +
        '<span class="chip' + (status === "aktuell" ? " accent" : "") + '">' + status + "</span>" +
        '<span class="nm">' + zeitraum + ' <span class="muted">· ' + (v.eintraege || []).length + " Einträge</span></span>" +
        '<button class="btn small" data-zeigen="' + UI.esc(v.id) + '">Anzeigen</button>' +
        (status !== "Archiv" && versionen.length > 1 ? '<button class="iconbtn plain danger-text" data-weg="' + UI.esc(v.id) + '" title="Plan löschen">🗑</button>' : "") +
      "</div>";
    }).join("");
    const vorschlag = Calc.datumPlusTage(Calc.montagVon(heute), 7);
    const m = UI.modal({
      title: "Stundenpläne",
      bodyHTML: '<div class="undo-liste">' + (zeilen || '<p class="muted">Noch kein Stundenplan.</p>') + "</div>" +
        "<h4>Neuer Stundenplan ab …</h4>" +
        '<p class="muted">Z. B. zum Halbjahreswechsel: Der neue Plan startet als Kopie und gilt ab der Woche des gewählten Tages. ' +
        "Der bisherige bleibt für die Wochen davor erhalten und wandert ins Archiv, sobald der neue gilt.</p>" +
        '<div class="form-row" style="align-items:center"><input type="date" id="sp-neu-ab" value="' + vorschlag + '" style="max-width:200px">' +
        '<button class="btn primary" id="sp-neu-btn">Anlegen</button></div>',
      buttons: [{ label: "Schließen" }]
    });
    const box = m.box;
    const zeigen = (v) => {
      m.close();
      state.stundenplanWoche = v.gueltigAb || Calc.montagVon(Calc.versionBis(versionen, v) || heute);
      state.stundenplanBearbeiten = false;
      state.stundenplanAnsicht = "woche";
      render();
    };
    UI.$all("[data-zeigen]", box).forEach((b) => b.addEventListener("click", () =>
      zeigen(versionen.find((v) => v.id === b.getAttribute("data-zeigen")))));
    UI.$all("[data-weg]", box).forEach((b) => b.addEventListener("click", async () => {
      const v = versionen.find((x) => x.id === b.getAttribute("data-weg"));
      const ok = await UI.confirmDialog("Stundenplan löschen?",
        "Der Plan " + (v.gueltigAb ? "ab " + datumLang(v.gueltigAb) : "von Anfang an") + " wird gelöscht. " +
        "Für seine Wochen gilt dann der vorherige Plan.");
      if (!ok) return;
      // Der erste Plan gilt „von Anfang an“ – das übernimmt dann der nächste
      if (!v.gueltigAb) {
        const naechster = versionen.find((x) => x.id !== v.id);
        naechster.gueltigAb = null;
        await Store.Stundenplan.save(naechster);
      }
      await Store.Stundenplan.remove(v.id);
      m.close();
      render();
    }));
    box.querySelector("#sp-neu-btn").addEventListener("click", async () => {
      const wert = box.querySelector("#sp-neu-ab").value;
      if (!wert) { UI.toast("Bitte ein Datum wählen"); return; }
      const ab = Calc.montagVon(wert);
      if (versionen.some((v) => v.gueltigAb === ab)) { UI.toast("Ab dieser Woche gibt es schon einen Plan"); return; }
      await Store.Stundenplan.neu(ab, Calc.versionFuer(versionen, ab));
      m.close();
      state.stundenplanWoche = ab;
      state.stundenplanBearbeiten = true;
      render();
      UI.toast("Neuer Stundenplan ab " + datumLang(ab) + " angelegt");
    });
  }

  Object.assign(global.Views, {
    ViewStundenplan, stundenplanEinrichten, ansichtSetzen, wocheBlaettern,
    stundenplanZelle, abWocheUmstellen, plaeneDialog, checkToggle, checkNeu, checkBearbeiten, checkMenue,
    kiAnleitungDialog, jsonAusText,
    // Bausteine für views.kalender.js
    terminText, terminFarbe, terminChipHTML, tagMonat, datumLang, tagKurz, blockName, angezeigterMontag
  });
})(window);
