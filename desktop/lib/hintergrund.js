'use strict';
// Stilles Update, solange TransOil geschlossen ist. Eingeschaltet wird es im Terminal Dev (unterschriebener Befehl „still“).
//  - Windows startet „TransOil.exe --hintergrund“ einmal pro Stunde über die Aufgabenplanung des angemeldeten Nutzers, ohne Fenster.
//  - Installiert wird nur, was veröffentlicht und gültig unterschrieben ist, und nur, wenn TransOil gerade nicht offen ist.
//  - Braucht die Installation Admin-Rechte (Ordner nicht beschreibbar), passiert nichts und das Terminal Dev zeigt es an.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const S = require('./steuerung');

const AUFGABE = 'TransOil Update';
const VERSUCHE = 3; // so oft wird dieselbe Version höchstens still versucht
const sys = (exe) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', exe);
const lauf = (exe, args) => new Promise((ok, nein) => execFile(sys(exe), args, { windowsHide: true, timeout: 20000 }, (e, aus) => (e ? nein(e) : ok(String(aus)))));
const x = (s) => String(s).replace(/[<>&"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

// ---------- Aufgabenplanung ----------
function aufgabeXml(exe, args, jetzt = new Date()) {
  // Jeder PC zu einer anderen Minute, damit nicht alle gleichzeitig laden
  const start = new Date(jetzt.getTime() + 60e3 * (5 + Math.floor(Math.random() * 55))), z = (n) => String(n).padStart(2, '0');
  const wann = start.getFullYear() + '-' + z(start.getMonth() + 1) + '-' + z(start.getDate()) + 'T' + z(start.getHours()) + ':' + z(start.getMinutes()) + ':00';
  const nutzer = (process.env.USERDOMAIN ? process.env.USERDOMAIN + '\\' : '') + (process.env.USERNAME || os.userInfo().username);
  return '<?xml version="1.0" encoding="UTF-16"?>\r\n<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">'
    + '<RegistrationInfo><Description>Hält TransOil aktuell, solange es geschlossen ist.</Description></RegistrationInfo>'
    + '<Triggers><TimeTrigger><Repetition><Interval>PT1H</Interval></Repetition><StartBoundary>' + wann + '</StartBoundary><Enabled>true</Enabled></TimeTrigger></Triggers>'
    + '<Principals><Principal id="Author"><UserId>' + x(nutzer) + '</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>'
    + '<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>'
    + '<StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable><Enabled>true</Enabled><ExecutionTimeLimit>PT1H</ExecutionTimeLimit><Priority>7</Priority></Settings>'
    + '<Actions Context="Author"><Exec><Command>' + x(exe) + '</Command><Arguments>' + x(args) + '</Arguments></Exec></Actions></Task>';
}
async function aufgabeAn(exe, { name = AUFGABE, args = '--hintergrund' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-aufgabe-')), datei = path.join(dir, 'aufgabe.xml');
  try {
    fs.writeFileSync(datei, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(aufgabeXml(exe, args), 'utf16le')]));
    await lauf('schtasks.exe', ['/Create', '/TN', name, '/XML', datei, '/F']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const aufgabeDa = (name = AUFGABE) => lauf('schtasks.exe', ['/Query', '/TN', name]).then(() => true, () => false);
async function aufgabeAus(name = AUFGABE) { if (await aufgabeDa(name)) await lauf('schtasks.exe', ['/Delete', '/TN', name, '/F']); }

/** Läuft TransOil gerade (außer diesem Hintergrundlauf)? Im Zweifel ja, dann wird nichts angefasst. */
async function offen(exe, eigene) {
  if (process.platform !== 'win32') return false;
  try {
    const aus = await lauf('tasklist.exe', ['/FI', 'IMAGENAME eq ' + path.basename(exe), '/FO', 'CSV', '/NH']);
    return pids(aus).some((p) => !eigene().includes(p));
  } catch (e) { return true; }
}
const pids = (csv) => csv.split(/\r?\n/).map((l) => /^"[^"]*","(\d+)"/.exec(l)).filter(Boolean).map((m) => Number(m[1]));

/** Lässt sich der Programmordner ohne Admin-Rechte ändern? */
function beschreibbar(dir) {
  const p = path.join(dir, '.transoil-' + process.pid);
  try { fs.writeFileSync(p, ''); fs.unlinkSync(p); return true; } catch (e) { return false; }
}

// ---------- Ein Lauf ----------
/**
 * @param {object} o { keys, dir: Datenordner des Programms, version, programmDir, store, updater, offen: () => Promise<boolean>, installieren: (datei) => void }
 * @returns {Promise<string>} aus | offen | aktuell | admin | aufgegeben | installiert
 */
async function einmal(o) {
  const lesen = (n) => { try { return JSON.parse(fs.readFileSync(path.join(o.dir, n), 'utf8')); } catch (e) { return {}; } };
  if (!o.keys.sign || !o.keys.box) return 'aus';
  // Befehle: gemerkter Stand des Programms oder neuer aus dem Speicher. Gemerkt wird hier nichts, das macht nur das Programm.
  const mem = lesen('steuerung.json'), stand = lesen('hintergrund.json');
  const datei = await o.store.getFile(S.BEFEHLE);
  const alt = mem.key === o.keys.sign ? S.pruefen(o.keys.sign, mem.datei) : null, neu = datei && S.pruefen(o.keys.sign, JSON.parse(datei.content.toString('utf8')));
  const befehle = neu && (!alt || neu.nr >= alt.nr) ? neu : alt;
  if (!befehle || !befehle.still) return 'aus';
  if (await o.offen()) return 'offen';

  const merken = (n) => { Object.assign(stand, n); fs.writeFileSync(path.join(o.dir, 'hintergrund.json'), JSON.stringify(stand)); };
  const melden = async (hinweis) => {
    const kennung = o.version + '|' + hinweis;
    if (!mem.id || stand.gemeldet === kennung) return;
    await S.pcSchreiben(o.store, o.keys.box, { v: 1, id: mem.id, name: os.hostname().slice(0, 80), user: String(mem.user || '').slice(0, 80), version: o.version, start: mem.start || '', still: true, hinweis });
    merken({ gemeldet: kennung });
  };
  o.updater.cleanup();
  const { latest } = await o.updater.check();
  if (!latest) { await melden(''); return 'aktuell'; }
  if (!beschreibbar(o.programmDir)) { await melden('admin'); return 'admin'; }
  const n = stand.version === latest.version ? stand.versuche || 0 : 0;
  if (n >= VERSUCHE) { await melden('fehler'); return 'aufgegeben'; }
  const setup = await o.updater.download(latest);
  // Inzwischen geöffnet? Dann beim nächsten Mal
  if (await o.offen()) { o.updater.cleanup(); return 'offen'; }
  merken({ version: latest.version, versuche: n + 1 });
  o.installieren(setup);
  return 'installiert';
}

/** Installer ohne Fenster starten. TransOil bleibt danach zu. */
function installieren(setup) {
  const c = spawn(setup, ['--updated', '/S'], { detached: true, stdio: 'ignore', windowsHide: true });
  c.on('error', () => {});
  c.unref();
}

module.exports = { AUFGABE, aufgabeXml, aufgabeAn, aufgabeAus, aufgabeDa, offen, pids, beschreibbar, einmal, installieren };
