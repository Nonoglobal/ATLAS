// TransOil: THG-Kunden am Handy eintragen.
// Dieses Skript gehört ins Google-Konto von Trans-Oil (script.google.com). Beim Verbinden legt es das Formular
// „THG-Kunde eintragen“ an und gibt neue Antworten an TransOil weiter. TransOil fragt alle paar Minuten nach.
//  - Hier steht kein Passwort. Den Schlüssel macht TransOil beim Verbinden, er liegt nur in den Skripteigenschaften.
//  - Das Skript darf nur Formulare bearbeiten, sonst nichts im Google-Konto.
//  - Neu verbinden (z. B. Schlüssel verloren): oben die Funktion „trennen“ auswählen und „Ausführen“ drücken.

var TITEL = 'THG-Kunde eintragen';
var ARTEN = ['E-Auto, Privatperson', 'E-Auto, Firma (Firmenwagen)', 'Halböffentliche Ladestelle', 'Öffentliche Ladestelle'];
var WERT = ['Tatsächlicher Wert', 'Schätzung (geeichter Zähler)'];
var TAG = 24 * 60 * 60 * 1000;

function doGet() {
  return ContentService.createTextOutput('TransOil Handy-Formular: Das Skript läuft. Kopiere die Adresse dieser Seite in TransOil.');
}

function doPost(e) {
  var antwort;
  try {
    antwort = bearbeiten(JSON.parse(e.postData.contents));
  } catch (err) {
    antwort = { ok: false, code: 'skript', fehler: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(antwort)).setMimeType(ContentService.MimeType.JSON);
}

function bearbeiten(d) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var p = PropertiesService.getScriptProperties(), key = p.getProperty('schluessel');
    var gesendet = String(d.schluessel || '');
    if (d.aktion === 'verbinden') {
      if (gesendet.length < 32) return { ok: false, code: 'schluessel' };
      if (key && key !== gesendet) return { ok: false, code: 'belegt' };
      var form = formular(d.jahre);
      // Neue Formulare sind erst nach dem Veröffentlichen ausfüllbar
      if (form.supportsAdvancedResponderPermissions && form.supportsAdvancedResponderPermissions() && !form.isPublished()) form.setPublished(true);
      p.setProperty('schluessel', gesendet);
      return { ok: true, formular: form.getPublishedUrl(), bearbeiten: form.getEditUrl() };
    }
    if (!key || key !== gesendet) return { ok: false, code: 'schluessel' };
    if (d.aktion === 'holen') return { ok: true, eintraege: offene() };
    if (d.aktion === 'fertig') { abhaken(d.ids || []); return { ok: true }; }
    if (d.aktion === 'trennen') { p.deleteProperty('schluessel'); return { ok: true }; }
    return { ok: false, code: 'aktion' };
  } finally {
    lock.releaseLock();
  }
}

/** Von Hand ausführen, wenn TransOil neu verbunden werden soll. Formular und Antworten bleiben. */
function trennen() {
  PropertiesService.getScriptProperties().deleteProperty('schluessel');
}

/** Öffnet das Formular oder legt es beim ersten Mal an. */
function formular(jahre) {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('formular');
  if (id) return FormApp.openById(id);
  var form = FormApp.create(TITEL);
  form.setDescription('Nur für Trans-Oil. Der Eintrag erscheint nach ein paar Minuten im THG-Portal von TransOil, sobald dort jemand angemeldet ist.')
    .setCollectEmail(false).setAllowResponseEdits(false).setShowLinkToRespondAgain(true)
    .setConfirmationMessage('Gespeichert. TransOil holt den Kunden automatisch ab.');
  var f = {};
  var name = FormApp.createTextValidation().setHelpText('Mindestens 2 Zeichen.').requireTextLengthGreaterThanOrEqualTo(2).build();
  f.wer = form.addTextItem().setTitle('Kunde').setHelpText('Name oder Firma').setRequired(true).setValidation(name).getId();
  f.art = form.addMultipleChoiceItem().setTitle('Art').setChoiceValues(ARTEN).setRequired(true).getId();
  f.ort = form.addTextItem().setTitle('Ort').setHelpText('Postleitzahl und Ort, z. B. 9601 Arnoldstein').setRequired(true).getId();
  f.jahr = form.addMultipleChoiceItem().setTitle('Für welches Jahr?').setChoiceValues((jahre && jahre.length ? jahre : [2026, 2027]).map(String)).setRequired(true).getId();
  f.kwh = form.addTextItem().setTitle('Wie viele kWh?').setHelpText('Ganze Zahl, z. B. 12.500. E-Auto ohne Zähler: 1500').setRequired(true)
    .setValidation(FormApp.createTextValidation().setHelpText('Bitte eine ganze Zahl über 0, z. B. 12.500').requireTextMatchesPattern('^ *[1-9][0-9]{0,2}([. ]?[0-9]{3})* *$|^ *[1-9][0-9]* *$').build()).getId();
  f.wert = form.addMultipleChoiceItem().setTitle('Tatsächlicher Wert oder Schätzung?').setHelpText('Eine Schätzung wächst in TransOil jeden Tag bis 31.12.').setChoiceValues(WERT).setRequired(true).getId();
  f.ab = form.addDateItem().setTitle('Zähler angemeldet ab').setHelpText('Nur bei einer Schätzung. Leer zählt ab 1. Jänner.').getId();
  f.von = form.addTextItem().setTitle('Wer trägt ein?').setHelpText('Dein Name').setRequired(true).setValidation(name).getId();
  p.setProperties({ formular: form.getId(), felder: JSON.stringify(f) });
  return form;
}

/** Kurze feste Nummer je Antwort. TransOil benutzt sie als Nummer des Eintrags, so entsteht nie einer doppelt. */
function nummer(id) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, id).slice(0, 16)
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

/** Antworten, die TransOil noch nicht übernommen hat, älteste zuerst. */
function offene() {
  var p = PropertiesService.getScriptProperties(), alle = p.getProperties();
  if (!alle.formular) return [];
  var felder = JSON.parse(alle.felder), form = FormApp.openById(alle.formular), seit = Number(alle.seit) || 0, out = [];
  var antworten = seit ? form.getResponses(new Date(seit)) : form.getResponses();
  for (var i = 0; i < antworten.length && out.length < 50; i++) {
    var id = nummer(antworten[i].getId());
    if (alle['ok_' + id]) continue;
    var e = { id: id, zeit: antworten[i].getTimestamp().getTime() };
    antworten[i].getItemResponses().forEach(function (r) {
      var itemId = r.getItem().getId();
      for (var k in felder) if (felder[k] === itemId) e[k] = String(r.getResponse());
    });
    out.push(e);
  }
  // Alles übernommen: beim nächsten Mal nur noch die letzten Tage durchsehen
  if (!out.length && antworten.length) p.setProperty('seit', String(antworten[antworten.length - 1].getTimestamp().getTime() - TAG));
  return out;
}

function abhaken(ids) {
  var neu = {};
  ids.slice(0, 50).forEach(function (id) { if (/^[0-9a-f]{32}$/.test(id)) neu['ok_' + id] = '1'; });
  PropertiesService.getScriptProperties().setProperties(neu);
}
