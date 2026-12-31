'use strict';
// Kleiner Ersatz für Google Apps Script: führt die echte Vorlage lib/google-formular.gs aus (für Tests).
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function googleErsatz(formUrl = 'https://docs.google.com/forms/d/e/test/viewform') {
  const props = new Map(), formulare = new Map();
  const kette = (o) => new Proxy(o, { get: (t, k) => (k in t || typeof k === 'symbol' || k[0] === '_' ? t[k] : (...a) => { t['_' + k] = a[0]; return t.p; }) });
  const neu = (o) => { o.p = kette(o); return o.p; };
  function item(typ, id) { return neu({ typ, getId: () => id }); }
  function form(titel) {
    const f = { titel, items: [], antworten: [], getId: () => 'F1', getPublishedUrl: () => formUrl, getEditUrl: () => formUrl.replace('viewform', 'edit'), veroeffentlicht: false, abfragen: [] };
    for (const t of ['TextItem', 'MultipleChoiceItem', 'DateItem']) f['add' + t] = () => { const i = item(t, 100 + f.items.length); f.items.push(i); return i; };
    f.supportsAdvancedResponderPermissions = () => true;
    f.isPublished = () => f.veroeffentlicht;
    f.setPublished = (v) => { f.veroeffentlicht = v; return f.p; };
    f.getResponses = (seit) => { f.abfragen.push(seit); return f.antworten.filter((a) => !seit || a.getTimestamp() >= seit); };
    neu(f); formulare.set('F1', f); return f.p;
  }
  const valid = () => { const v = neu({}); v.build = () => v; return v; };
  const ctx = vm.createContext({
    JSON, String, Number, Date,
    FormApp: { create: form, openById: (id) => formulare.get(id).p, createTextValidation: valid },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (props.has(k) ? props.get(k) : null), setProperty: (k, v) => props.set(k, String(v)), deleteProperty: (k) => props.delete(k),
      getProperties: () => Object.fromEntries(props), setProperties: (o) => Object.keys(o).forEach((k) => props.set(k, String(o[k]))),
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { DigestAlgorithm: { SHA_256: 1 }, computeDigest: (a, t) => [...crypto.createHash('sha256').update(t).digest()].map((b) => (b > 127 ? b - 256 : b)) },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../lib/google-formular.gs'), 'utf8'), ctx);
  return {
    props, ctx,
    form: () => formulare.get('F1'),
    post: (text) => { ctx.e = { postData: { contents: text } }; return vm.runInContext('doPost(e).t', ctx); },
    /** Jemand füllt das Formular aus. werte: { Titel der Frage: Antwort } */
    ausfuellen(werte, zeit = new Date()) {
      const f = formulare.get('F1'), id = 'antwort-' + f.antworten.length;
      const r = f.items.filter((i) => werte[i._setTitle] !== undefined).map((i) => {
        if (i._setChoiceValues && ![...i._setChoiceValues].includes(werte[i._setTitle])) throw new Error('Auswahl gibt es nicht: ' + werte[i._setTitle]);
        return { getItem: () => i, getResponse: () => werte[i._setTitle] };
      });
      const fehlt = f.items.find((i) => i._setRequired && werte[i._setTitle] === undefined);
      if (fehlt) throw new Error('Pflichtfrage fehlt: ' + fehlt._setTitle);
      f.antworten.push({ getId: () => id, getTimestamp: () => zeit, getItemResponses: () => r });
    },
  };
}
module.exports = { googleErsatz };
