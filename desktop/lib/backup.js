'use strict';
// Verschlüsselte Sicherung, die sich auf JEDEM PC wiederherstellen lässt.
//
// Beim Einrichten entsteht ein zufälliger Sicherungsschlüssel. In jeder Sicherungsdatei liegt er eingepackt
// mit dem Sicherungs-Passwort und versiegelt für das Notfall-Passwort. So kann das Programm täglich sichern,
// ohne nach dem Passwort zu fragen, und die Datei allein verrät nichts.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { seal, open, b64, unb64 } = require('./vault');
const { sealTo, openSealed, wrapSecret, unwrapSecret, recoveryPrivate, publicOf } = require('./keys');
const { writeRetry } = require('./datavault');

const TYPE = 'transoil-sicherung';
const AAD = 'transoil:sicherung';
const INFO = 'transoil:sicherungsschluessel';
const KEEP = 30;
const EXT = '.transoil';

const pcName = () => (os.hostname() || 'PC').replace(/[^A-Za-z0-9-]/g, '-').slice(0, 30) || 'PC';
const localDay = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const fileName = (day) => 'TransOil-Sicherung-' + pcName() + '-' + day + EXT;

/** Einstellungen für die Sicherung (liegen verschlüsselt bei den Daten). */
async function createConfig(password, dir) {
  const key = crypto.randomBytes(32);
  return { dir, key: b64(key), pw: await wrapSecret(password, key, INFO), last: '', lastError: '' };
}

function build(cfg, data, recoveryPub) {
  const key = unb64(cfg.key);
  return JSON.stringify({
    typ: TYPE, v: 1, erstellt: new Date().toISOString(), pc: pcName(), pw: cfg.pw,
    rec: recoveryPub ? sealTo(recoveryPub, key, INFO) : null,
    box: seal(key, Buffer.from(JSON.stringify(data), 'utf8'), AAD),
  });
}

/** Schreibt die Sicherung des Tages in einen Ordner und räumt alte Sicherungen DIESES PCs auf. */
function write(dir, cfg, data, recoveryPub) {
  if (!fs.existsSync(dir)) throw new Error('Der Sicherungs-Ordner ist nicht erreichbar: ' + dir);
  const file = path.join(dir, fileName(localDay()));
  const content = build(cfg, data, recoveryPub);
  writeRetry(file, content);
  if (fs.readFileSync(file, 'utf8') !== content) throw new Error('Die Sicherung wurde nicht richtig geschrieben.');
  const prefix = 'TransOil-Sicherung-' + pcName() + '-';
  const mine = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith(EXT) && /^\d{4}-\d{2}-\d{2}$/.test(f.slice(prefix.length, -EXT.length))).sort();
  for (const f of mine.slice(0, -KEEP)) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* egal */ } }
  return file;
}

/** Öffnet eine Sicherung mit dem Sicherungs-Passwort oder dem Notfall-Passwort. */
async function read(content, secret) {
  let f;
  try { f = JSON.parse(content); } catch (e) { f = null; }
  if (!f || f.typ !== TYPE || f.v !== 1 || !f.pw || !f.box) throw new Error('Das ist keine TransOil-Sicherung.');
  let key = null;
  try { key = await unwrapSecret(secret, f.pw, INFO); } catch (e) { /* vielleicht das Notfall-Passwort */ }
  if (!key && f.rec) {
    const priv = await recoveryPrivate(secret);
    if (publicOf(priv) === f.rec.pub) key = openSealed(priv, f.rec, INFO);
  }
  if (!key) throw new Error('Passwort passt nicht zu dieser Sicherung.');
  let data;
  try { data = JSON.parse(open(key, f.box, AAD).toString('utf8')); } catch (e) { throw new Error('Die Sicherung ist beschädigt.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Die Sicherung ist beschädigt.');
  return { data, created: f.erstellt, pc: f.pc };
}

module.exports = { createConfig, write, read, localDay, EXT, KEEP };
