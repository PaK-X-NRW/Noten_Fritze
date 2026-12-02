/* =========================================================================
   store.transfer.js – Export und Import
   Erweitert den Store-Namespace um das Gesamt-Backup (exportAll/importAll,
   alle Klassen als JSON) und den Export/Import einer einzelnen Klasse
   (exportKlasse/importKlasse, z. B. zur Übergabe an Kolleg/innen).
   Beide leiten bei Dateien aus älteren Versionen die Spalten (Leistungen)
   aus den Noten ab, prüfen die Datei vor dem Schreiben und schreiben in
   einer einzigen Transaktion (alles oder nichts).
   Dazu Store.Papierkorb: Eine gelöschte Klasse liegt 30 Tage als
   Schnappschuss im Store „papierkorb“ und lässt sich vollständig zurückholen.
   ========================================================================= */
(function (global) {
  "use strict";

  const {
    uid, now, datumLokal, Klassen, getSettings, klassenAbhaengige, kaskade,
    normalisiereSchuelerHeat, leistungenAusNoten, sitzplaeneNormalisieren,
    SCHEMA_VERSION, migrateSchema
  } = global.Store;

  // Datensatz-Listen eines Backups und ihr Schlüsselfeld
  const DATEN_STORES = {
    klassen: "id", schueler: "id", kategorien: "id", leistungen: "id", noten: "id",
    sitzplaene: "klasseId", ereignisse: "id", abwesenheiten: "id", stunden: "id",
    stundenplaene: "id", wochennotizen: "montag", termine: "id", planungen: "id", dateien: "id"
  };
  // Datei-Inhalte (ArrayBuffer) im JSON als Base64 – nur auf Wunsch im Backup
  function zuBase64(buf) {
    const b = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function ausBase64(text) {
    const s = atob(text);
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b.buffer;
  }
  // Prüft eine Liste aus einer Import-Datei, bevor irgendetwas geschrieben
  // wird: fehlt sie, ist sie leer; ist sie kaputt, bricht der Import ab.
  function pruefeListe(d, name, schluessel, was) {
    const liste = d[name];
    if (liste === undefined || liste === null) return [];
    if (!Array.isArray(liste)) throw new Error(was + " ist beschädigt: „" + name + "“ ist keine Liste.");
    liste.forEach((x) => {
      if (!x || typeof x !== "object" || x[schluessel] === undefined || x[schluessel] === null) {
        throw new Error(was + " ist beschädigt: „" + name + "“ enthält einen Eintrag ohne Kennung.");
      }
    });
    return liste;
  }

  // ---- Backup (Gesamt-Export/Import als JSON) ------------------------------
  //   opts.mitDateien: Inhalte der Anhänge mitsichern (sonst nur Name/Größe)
  async function exportAll(opts) {
    const mitDateien = !!(opts && opts.mitDateien);
    const [klassen, schueler, kategorien, leistungen, noten, sitzplaene, ereignisse, abwesenheiten, stunden,
      stundenplaene, wochennotizen, termine, planungen, settings] = await Promise.all([
      DB.getAll("klassen"), DB.getAll("schueler"), DB.getAll("kategorien"),
      DB.getAll("leistungen"),
      DB.getAll("noten"), DB.getAll("sitzplaene"), DB.getAll("ereignisse"),
      DB.getAll("abwesenheiten"), DB.getAll("stunden"),
      DB.getAll("stundenplaene"), DB.getAll("wochennotizen"), DB.getAll("termine"), DB.getAll("planungen"), getSettings()
    ]);
    const dateien = (await DB.getAll("dateien")).map((d) => {
      const x = Object.assign({}, d, { daten64: mitDateien && d.daten ? zuBase64(d.daten) : null });
      delete x.daten;
      return x;
    });
    return {
      app: "noten-fritze", appVersion: APP_VERSION,
      // dbVersion = Struktur der Datenbank, schemaVersion = Form der Datensätze.
      // (Ältere Backups trugen hier fälschlich die dbVersion; beim Import zählt
      // deshalb die schemaVersion in den Einstellungen.)
      dbVersion: DB.DB_VERSION, schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: { klassen, schueler, kategorien, leistungen, noten, sitzplaene, ereignisse, abwesenheiten, stunden,
        stundenplaene, wochennotizen, termine, planungen, dateien, settings }
    };
  }

  // Spielt ein Backup ein. Ablauf: erst die ganze Datei prüfen, dann alles in
  // EINER Transaktion schreiben (bei replace vorher leeren) – bricht etwas ab,
  // bleibt der bisherige Datenstand vollständig erhalten. Danach werden die
  // Daten sofort auf den aktuellen Stand migriert (ältere Backups).
  async function importAll(backup, { replace }) {
    if (!backup || !backup.data || typeof backup.data !== "object") throw new Error("Ungültiges Backup-Format.");
    const d = backup.data;
    const was = "Das Backup";
    const daten = {};
    Object.keys(DATEN_STORES).forEach((name) => { daten[name] = pruefeListe(d, name, DATEN_STORES[name], was); });
    const backupSettings = d.settings && typeof d.settings === "object" ? d.settings : null;
    // Datenform des Backups; fehlt sie, laufen alle Migrationen (sie sind wiederholbar).
    const version = parseInt(backupSettings && backupSettings.schemaVersion, 10) || 1;
    if (version > SCHEMA_VERSION) {
      throw new Error("Dieses Backup stammt aus einer neueren Version von Noten-Fritze. " +
        "Bitte zuerst die App aktualisieren (Seite neu laden) und dann erneut importieren.");
    }

    const settingsAktuell = await getSettings();
    daten.schueler = daten.schueler.map((s) => normalisiereSchuelerHeat(Object.assign({}, s), settingsAktuell));
    // Backup aus einer älteren Version: Spalten aus den Noten ableiten
    daten.noten = daten.noten.map((n) => Object.assign({}, n));
    if (!daten.leistungen.length && daten.noten.some((n) => !n.leistungId)) {
      daten.leistungen = leistungenAusNoten(daten.noten);
    }
    // Einstellungen aus dem Backup, sonst die bisherigen – jeweils mit der
    // Datenform des Backups, damit die Migration danach weiß, wo sie anfängt.
    const settings = Object.assign({}, backupSettings || settingsAktuell, { key: "app", schemaVersion: version });
    // Anhänge: Inhalt aus Base64; fehlt er im Backup, bleibt ein vorhandener
    // Inhalt auf diesem Gerät erhalten, sonst gilt die Datei als entfernt.
    const lokal = {};
    (await DB.getAll("dateien")).forEach((x) => { lokal[x.id] = x; });
    daten.dateien = daten.dateien.map((x) => {
      const d = Object.assign({}, x);
      const inhalt = x.daten64 ? ausBase64(x.daten64) : (lokal[x.id] && lokal[x.id].daten) || null;
      delete d.daten64;
      d.daten = inhalt;
      if (!inhalt && !d.entferntAm) d.entferntAm = "Backup ohne Dateien";
      return d;
    });

    const stores = Object.keys(DATEN_STORES).concat("einstellungen");
    await DB.atomar(stores, (os) => {
      if (replace) stores.forEach((name) => os(name).clear());
      Object.keys(DATEN_STORES).forEach((name) => daten[name].forEach((x) => os(name).put(x)));
      os("einstellungen").put(settings);
    });
    await migrateSchema();
  }

  // ---- Klassen-Export/-Import (einzelne Klasse als JSON) -------------------
  // Alle Datensätze einer Klasse (z. B. zur Übergabe an Kolleg/innen).
  async function exportKlasse(klasseId) {
    const [klasse, schueler, kategorien, leistungen, noten, ereignisse, stunden, abwesenheiten, sitzplan] = await Promise.all([
      Klassen.get(klasseId),
      DB.getAllByIndex("schueler", "klasseId", klasseId),
      DB.getAllByIndex("kategorien", "klasseId", klasseId),
      DB.getAllByIndex("leistungen", "klasseId", klasseId),
      DB.getAllByIndex("noten", "klasseId", klasseId),
      DB.getAllByIndex("ereignisse", "klasseId", klasseId),
      DB.getAllByIndex("stunden", "klasseId", klasseId),
      DB.getAllByIndex("abwesenheiten", "klasseId", klasseId),
      DB.get("sitzplaene", klasseId)
    ]);
    return {
      app: "noten-fritze-klasse", appVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      data: {
        klasse, schueler, kategorien, leistungen, noten, ereignisse, stunden, abwesenheiten,
        sitzplan: sitzplan || null
      }
    };
  }
  // modus "ersetzen": vorhandene Klasse mit gleicher ID kaskadierend löschen,
  //   dann die Datensätze unverändert einfügen (ID unbekannt -> einfach importieren).
  //   Beides passiert in einer Transaktion: Bricht der Import ab, bleibt die
  //   vorhandene Klasse unverändert.
  // modus "kopie":   alle IDs neu vergeben und Referenzen ummappen,
  //   Name wird um „ (Kopie)" ergänzt.
  // Rückgabe: die importierte Klasse.
  async function importKlasse(payload, { modus }) {
    if (!payload || payload.app !== "noten-fritze-klasse" || !payload.data || !payload.data.klasse) {
      throw new Error("Ungültiges Klassen-Export-Format.");
    }
    const d = payload.data;
    const was = "Der Klassen-Export";
    if (!d.klasse.id) throw new Error(was + " ist beschädigt: Die Klasse hat keine Kennung.");
    let klasse = d.klasse;
    let schueler = pruefeListe(d, "schueler", "id", was);
    let kategorien = pruefeListe(d, "kategorien", "id", was);
    let leistungen = pruefeListe(d, "leistungen", "id", was);
    let noten = pruefeListe(d, "noten", "id", was);
    let ereignisse = pruefeListe(d, "ereignisse", "id", was);
    let stunden = pruefeListe(d, "stunden", "id", was);
    let abwesenheiten = pruefeListe(d, "abwesenheiten", "id", was);
    // Ältere Exporte enthalten nur einen Sitzplan – er wird zum Plan „Klassenraum".
    let sitzplan = sitzplaeneNormalisieren(d.sitzplan || null);

    // Export aus einer älteren Version (vor dem Spaltenmodell): Spalten aus
    // den Noten ableiten, sonst wären sie in der Notenübersicht unsichtbar.
    if (!leistungen.length && noten.some((n) => !n.leistungId)) {
      noten = noten.map((n) => Object.assign({}, n));
      leistungen = leistungenAusNoten(noten);
    }

    if (modus === "kopie") {
      const klasseIdNeu = uid();
      const schuelerMap = {}, kategorienMap = {}, stundenMap = {}, leistungenMap = {};
      schueler.forEach((s) => { schuelerMap[s.id] = uid(); });
      kategorien.forEach((c) => { kategorienMap[c.id] = uid(); });
      stunden.forEach((st) => { stundenMap[st.id] = uid(); });
      leistungen.forEach((l) => { leistungenMap[l.id] = uid(); });
      klasse = Object.assign({}, klasse, { id: klasseIdNeu, name: (klasse.name || "") + " (Kopie)" });
      schueler = schueler.map((s) => Object.assign({}, s, { id: schuelerMap[s.id], klasseId: klasseIdNeu }));
      kategorien = kategorien.map((c) => Object.assign({}, c, { id: kategorienMap[c.id], klasseId: klasseIdNeu }));
      leistungen = leistungen.map((l) => Object.assign({}, l, {
        id: leistungenMap[l.id], klasseId: klasseIdNeu,
        kategorieId: kategorienMap[l.kategorieId] || l.kategorieId
      }));
      noten = noten.map((n) => Object.assign({}, n, {
        id: uid(), klasseId: klasseIdNeu,
        schuelerId: schuelerMap[n.schuelerId] || n.schuelerId,
        kategorieId: kategorienMap[n.kategorieId] || n.kategorieId,
        leistungId: leistungenMap[n.leistungId] || n.leistungId
      }));
      ereignisse = ereignisse.map((e) => Object.assign({}, e, {
        id: uid(), klasseId: klasseIdNeu,
        schuelerId: schuelerMap[e.schuelerId] || e.schuelerId,
        stundeId: stundenMap[e.stundeId] || e.stundeId
      }));
      stunden = stunden.map((st) => Object.assign({}, st, { id: stundenMap[st.id], klasseId: klasseIdNeu }));
      abwesenheiten = abwesenheiten.map((a) => {
        const sid = schuelerMap[a.schuelerId] || a.schuelerId;
        return Object.assign({}, a, { id: sid + "_" + a.datum, klasseId: klasseIdNeu, schuelerId: sid });
      });
      if (sitzplan) {
        sitzplan = Object.assign({}, sitzplan, {
          klasseId: klasseIdNeu,
          plaene: sitzplan.plaene.map((p) => Object.assign({}, p, {
            klasseId: klasseIdNeu,
            seats: (p.seats || []).map((seat) => Object.assign({}, seat, {
              schuelerId: seat.schuelerId ? (schuelerMap[seat.schuelerId] || null) : null
            }))
          })),
          // Plan-IDs bleiben gleich, deshalb gelten feste Plätze (planId) weiter
          regeln: (sitzplan.regeln || []).filter((r) => schuelerMap[r.a] && (!r.b || schuelerMap[r.b]))
            .map((r) => Object.assign({}, r, { id: uid(), a: schuelerMap[r.a], b: r.b ? schuelerMap[r.b] : r.b }))
        });
      }
    }
    // „ersetzen": Die vorhandene Klasse samt Daten wird in derselben
    // Transaktion gelöscht, in der die neuen Daten geschrieben werden.
    const ersetzen = modus !== "kopie" && !!(await Klassen.get(klasse.id));

    const settings = await getSettings();
    klasse = Object.assign({}, klasse, { updatedAt: now() });
    const schreiben = [["klassen", klasse]];
    schueler.forEach((s) => schreiben.push(["schueler", normalisiereSchuelerHeat(Object.assign({}, s), settings)]));
    kategorien.forEach((x) => schreiben.push(["kategorien", x]));
    leistungen.forEach((x) => schreiben.push(["leistungen", x]));
    noten.forEach((x) => schreiben.push(["noten", x]));
    ereignisse.forEach((x) => schreiben.push(["ereignisse", x]));
    stunden.forEach((x) => schreiben.push(["stunden", x]));
    abwesenheiten.forEach((x) => schreiben.push(["abwesenheiten", x]));
    if (sitzplan) schreiben.push(["sitzplaene", sitzplan]);
    await kaskade(
      ersetzen ? klassenAbhaengige(klasse.id) : [],
      ersetzen ? [["sitzplaene", klasse.id]] : [],
      schreiben);
    return klasse;
  }

  // ---- Umzug-Vermerk -------------------------------------------------------
  // Wann zuletzt Daten von der alten Adresse übernommen wurden. Eigener
  // Datensatz einstellungen/key "umzug" (wie "export"), nicht im Settings-
  // Objekt und nicht im Backup. importAll mit replace leert ihn – deshalb
  // erst nach dem Import setzen.
  async function umzugVermerk() {
    const r = await DB.get("einstellungen", "umzug");
    return r && r.am ? r.am : null;
  }
  function umzugVermerken() {
    return DB.put("einstellungen", { key: "umzug", am: new Date().toISOString() });
  }

  // ---- Unterrichtsreihe als Paket ---------------------------------------------
  // Datei { app: "noten-fritze-reihe", name, stunden: [{ thema, bausteine,
  // einheit }], dateien: [{ id, name, mime, groesse, daten64 }] } – ohne Datum
  // und Klasse (Calc.reiheVorlage). Datei-Inhalte nur auf Wunsch.
  async function reihePaket(name, vorlage, mitDateien) {
    const ids = [];
    vorlage.forEach((st) => (st.bausteine || []).forEach((x) => {
      if (x.typ === "datei" && x.dateiId && ids.indexOf(x.dateiId) === -1) ids.push(x.dateiId);
    }));
    const dateien = mitDateien
      ? (await Promise.all(ids.map((id) => DB.get("dateien", id)))).filter((d) => d && d.daten)
          .map((d) => ({ id: d.id, name: d.name, mime: d.mime, groesse: d.groesse, daten64: zuBase64(d.daten) }))
      : [];
    return { app: "noten-fritze-reihe", appVersion: APP_VERSION, exportedAt: new Date().toISOString(), name, stunden: vorlage, dateien };
  }
  // Paket prüfen und vorbereiten: Dateien mit Inhalt bekommen neue IDs, die
  // Bausteine zeigen darauf. Rückgabe: { name, vorlage, dateien (Datensätze) }
  function reiheAusPaket(paket) {
    // Auch von Hand oder per KI erzeugte Pakete: "app" darf fehlen, Stunden
    // dürfen reine Themen sein, Bausteine werden bereinigt (Calc.bausteinAusDatei).
    if (!paket || (paket.app && paket.app !== "noten-fritze-reihe") || !Array.isArray(paket.stunden) || !paket.stunden.length) {
      throw new Error("Das ist keine Reihen-Datei von Noten-Fritze.");
    }
    const neu = {}, dateien = [];
    (paket.dateien || []).forEach((d) => {
      if (!d || !d.id || !d.daten64) return;
      neu[d.id] = uid();
      dateien.push({ id: neu[d.id], name: d.name || "Datei", mime: d.mime || "application/octet-stream",
        groesse: d.groesse || 0, daten: ausBase64(d.daten64), behalten: false, entferntAm: null, erstelltAm: now() });
    });
    const vorlage = paket.stunden.map((st) => {
      if (typeof st === "string") st = { thema: st };
      const bausteine = Array.isArray(st && st.bausteine) ? st.bausteine : [];
      return {
        thema: String((st && st.thema) || "").trim(), einheit: st && st.einheit,
        bausteine: bausteine.map((x) => global.Calc.bausteinAusDatei(x)).filter(Boolean).map((x) =>
          x.typ === "datei" ? Object.assign(x, { dateiId: neu[x.dateiId] || x.dateiId || null }) : x)
      };
    });
    return { name: String(paket.name || ""), vorlage, dateien };
  }

  // ---- Papierkorb (gelöschte Klassen) ----------------------------------------
  // Löschen einer Klasse legt vorher einen Schnappschuss ab: den Klassen-Export
  // (Schüler, Noten, Mitarbeit, Stunden, Sitzpläne …) und zusätzlich, was der
  // Export bewusst nicht enthält – ihre Stundenplan-Einträge (je Version),
  // Termine, Planungen und deren Dateien. Wiederherstellen spielt alles zurück.
  // Nach PAPIERKORB_TAGE räumt aufraeumen() beim App-Start endgültig auf.
  // Datensatz: { id, klasseId, name, geloeschtAm ("YYYY-MM-DD"), export,
  //              stundenplan: [{ versionId, eintraege }], termine, planungen, dateien }
  const PAPIERKORB_TAGE = 30;
  const TAG_MS = 86400000;
  function tageSeit(datum, heute) {
    const d = (x) => new Date(x + "T12:00:00").getTime();
    return Math.round((d(heute) - d(datum)) / TAG_MS);
  }
  const Papierkorb = {
    TAGE: PAPIERKORB_TAGE,
    alle: () => DB.getAll("papierkorb").then((l) => l.sort((a, b) => (a.geloeschtAm < b.geloeschtAm ? 1 : -1))),
    // Noch verbleibende Tage bis zum endgültigen Löschen
    restTage: (eintrag, heute) => Math.max(0, PAPIERKORB_TAGE - tageSeit(eintrag.geloeschtAm, heute || datumLokal())),
    // Klasse in den Papierkorb: erst den Schnappschuss sichern, dann
    // kaskadierend löschen (Klassen.remove). Scheitert das Löschen, wird der
    // Schnappschuss wieder entfernt.
    async klasseLoeschen(klasseId) {
      const [exp, versionen, termine, planungen] = await Promise.all([
        exportKlasse(klasseId), DB.getAll("stundenplaene"),
        DB.getAllByIndex("termine", "klasseId", klasseId), DB.getAllByIndex("planungen", "klasseId", klasseId)
      ]);
      if (!exp.data.klasse) throw new Error("Klasse nicht gefunden");
      const dateiIds = [];
      planungen.forEach((p) => (p.bausteine || []).forEach((x) => {
        if (x.typ === "datei" && x.dateiId && dateiIds.indexOf(x.dateiId) === -1) dateiIds.push(x.dateiId);
      }));
      const dateien = (await Promise.all(dateiIds.map((id) => DB.get("dateien", id)))).filter(Boolean);
      const eintrag = {
        id: uid(), klasseId, name: exp.data.klasse.name || "", geloeschtAm: datumLokal(), export: exp,
        stundenplan: versionen.map((v) => ({ versionId: v.id, eintraege: (v.eintraege || []).filter((e) => e.klasseId === klasseId) }))
          .filter((x) => x.eintraege.length),
        termine, planungen, dateien
      };
      await DB.put("papierkorb", eintrag);
      try {
        await Klassen.remove(klasseId);
      } catch (e) {
        await DB.del("papierkorb", eintrag.id);
        throw e;
      }
      return eintrag;
    },
    // Vollständig zurückholen. Gibt es die Klasse (gleiche Kennung) wieder,
    // etwa aus einem Backup, wird abgebrochen statt überschrieben.
    async wiederherstellen(id) {
      const e = await DB.get("papierkorb", id);
      if (!e) throw new Error("Nicht mehr im Papierkorb");
      if (await Klassen.get(e.klasseId)) throw new Error("„" + e.name + "“ gibt es bereits – nichts überschrieben.");
      await importKlasse(e.export, { modus: "ersetzen" });
      // Stundenplan-Einträge in ihre (noch vorhandenen) Versionen zurück,
      // Termine, Planungen und Dateien – zusammen mit dem Entfernen aus dem Papierkorb
      const versionen = await DB.getAll("stundenplaene");
      await DB.atomar(["stundenplaene", "termine", "planungen", "dateien", "papierkorb"], (os) => {
        (e.stundenplan || []).forEach((x) => {
          const v = versionen.find((y) => y.id === x.versionId);
          if (!v) return;
          const da = (v.eintraege || []).map((y) => y.id);
          os("stundenplaene").put(Object.assign({}, v, {
            eintraege: (v.eintraege || []).concat(x.eintraege.filter((y) => da.indexOf(y.id) === -1)), updatedAt: now()
          }));
        });
        (e.termine || []).forEach((t) => os("termine").put(t));
        (e.planungen || []).forEach((p) => os("planungen").put(p));
        (e.dateien || []).forEach((d) => os("dateien").put(d));
        os("papierkorb").delete(e.id);
      });
      return e;
    },
    endgueltigLoeschen: (id) => DB.del("papierkorb", id),
    // Beim App-Start: was länger als PAPIERKORB_TAGE drin liegt, endgültig löschen
    async aufraeumen(heute) {
      const alt = (await DB.getAll("papierkorb")).filter((e) => tageSeit(e.geloeschtAm, heute) >= PAPIERKORB_TAGE);
      for (const e of alt) await DB.del("papierkorb", e.id);
      return alt.length;
    }
  };

  Object.assign(global.Store, { exportAll, importAll, exportKlasse, importKlasse, umzugVermerk, umzugVermerken, Papierkorb,
    reihePaket, reiheAusPaket });
})(window);
