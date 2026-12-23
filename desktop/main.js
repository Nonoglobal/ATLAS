'use strict';
// TransOil Desktop – Hauptprozess (Electron)
const { app, BrowserWindow, Menu, ipcMain, protocol, session, shell, dialog, safeStorage, screen, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const config = require('./config');
const { Vault, fallbackPublicKey, scrypt } = require('./lib/vault');
const { DataVault } = require('./lib/datavault');
const { LoginStore } = require('./lib/logins');
const secrets = require('./lib/secrets');
const hello = require('./lib/hello');
const { Updater } = require('./lib/updater');
const { setupDev } = require('./lib/dev');
const { startUpdateRestart, waitForFile, giveUp } = require('./lib/restart');

const ORIGIN = 'app://transoil';
// Ohne "persist:" bleibt der Browser-Speicher nur im Arbeitsspeicher – nichts Unverschlüsseltes auf der Platte.
const PARTITION = 'transoil';
const WEB_DIR = path.join(__dirname, 'web');
const UI_DIR = path.join(__dirname, 'ui');
const ICON = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const MAX_VALUE = 50 * 1024 * 1024;
// Rahmenloses Fenster: keine Windows-Titelleiste, die Fensterknöpfe liegen durchsichtig über der Seite.
const BAR_HEIGHT = 36;
const FRAME = {
  titleBarStyle: 'hidden',
  titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: BAR_HEIGHT },
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json', '.mp4': 'video/mp4', '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

app.setAppUserModelId('at.transoil.desktop');
app.commandLine.appendSwitch('lang', 'de-AT'); // Datumsfelder usw. auf Deutsch
if (process.env.TRANSOIL_USER_DATA) app.setPath('userData', process.env.TRANSOIL_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  const DATA_DIR = path.join(app.getPath('userData'), 'daten');
  const LEGACY_DIR = path.join(app.getPath('userData'), 'tresor'); // Version 1.0/1.1 (ein Konto pro PC)
  const HELLO_FILE = path.join(DATA_DIR, 'hello.json');
  const LAST_FILE = path.join(DATA_DIR, 'zuletzt.json');
  const NEWS_FILE = path.join(DATA_DIR, 'neuigkeiten.json'); // welche Änderungen an diesem PC schon gezeigt wurden
  let data = null;        // verschlüsselte Programmdaten auf diesem PC
  let store = null;       // Login-Daten im Repo
  let currentUser = null; // angemeldeter Nutzer { name, fullName }
  let pendingLegacy = false;
  const ready = () => !!(currentUser && data && data.isOpen() && !pendingLegacy);
  let loginWin = null;
  let kontoWin = null;
  let updateWin = null;
  let newsWin = null;
  let newsToShow = [];
  let updater = null;     // sucht neue Programmversionen
  let updateInfo = null;  // gefundene neuere Version oder null
  let updateTimer = null;
  let noticeFor = null;     // Version, für die das Hinweisfenster fällig ist
  let noticeSeen = null;    // Version, deren Hinweis schon gezeigt wurde
  let installing = false;
  let mainWin = null;
  let ablageWin = null;
  let locking = false;
  const contentWindows = new Set();
  const navState = new Map();      // webContents-ID -> { prev, cur }
  const animatedPages = new Set(); // Bereiche, die in diesem Programmlauf schon aufgebaut wurden
  let failed = 0;

  // ---------- Seiten ausliefern ----------
  const SHIM = fs.readFileSync(path.join(UI_DIR, 'shim.js'), 'utf8');
  const SHIM_HASH = "'sha256-" + crypto.createHash('sha256').update(SHIM, 'utf8').digest('base64') + "'";

  function injectShim(html) {
    html = html.replace(/(<meta[^>]+Content-Security-Policy[^>]+content=")([^"]*)(")/i,
      (m, a, csp, z) => a + csp.replace(/script-src\s/i, 'script-src ' + SHIM_HASH + ' ') + z);
    return html.replace(/<head(\s[^>]*)?>/i, (m) => m + '<script>' + SHIM + '</script>');
  }

  const notFound = () => new Response('Nicht gefunden', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

  function registerProtocol(ses) {
    ses.protocol.handle('app', async (req) => {
      const u = new URL(req.url);
      if (u.host !== 'transoil') return notFound();
      let p = decodeURIComponent(u.pathname);
      let base = WEB_DIR;
      if (p.startsWith('/__app/')) { base = UI_DIR; p = p.slice('/__app'.length); }
      if (p === '/' || p === '') p = '/index.html';
      const file = path.normalize(path.join(base, p));
      if (!file.startsWith(base + path.sep)) return notFound();
      const ext = path.extname(file).toLowerCase();
      // Programmseiten erst nach der Anmeldung
      if (base === WEB_DIR && ext === '.html' && !ready()) {
        return new Response('Gesperrt', { status: 403 });
      }
      let buf;
      try { buf = await fs.promises.readFile(file); } catch (e) { return notFound(); }
      if (base === WEB_DIR && ext === '.html') buf = Buffer.from(injectShim(buf.toString('utf8')), 'utf8');
      return new Response(buf, { status: 200, headers: { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' } });
    });
  }

  const isAppUrl = (url) => typeof url === 'string' && url.startsWith(ORIGIN + '/');
  const isContentUrl = (url) => isAppUrl(url) && !url.startsWith(ORIGIN + '/__app/');
  const isAuthUrl = (url) => typeof url === 'string' && url.startsWith(ORIGIN + '/__app/');

  function webPrefs() {
    return {
      partition: PARTITION,
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    };
  }

  // ---------- Fenster ----------
  function showLogin() {
    if (loginWin && !loginWin.isDestroyed()) { loginWin.show(); loginWin.focus(); return; }
    const win = new BrowserWindow({
      width: 480, height: 780, resizable: false, maximizable: false, fullscreenable: false,
      title: 'TransOil – Anmeldung', icon: ICON, backgroundColor: '#000000', show: false,
      ...FRAME, webPreferences: webPrefs(),
    });
    loginWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html');
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => {
      if (loginWin === win) loginWin = null;
      if (!mainWin && !locking) app.quit();
    });
  }

  function openKonto() {
    if (!ready()) return;
    if (kontoWin && !kontoWin.isDestroyed()) { kontoWin.focus(); return; }
    const win = new BrowserWindow({
      width: 500, height: 720, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      parent: mainWin || undefined, modal: !!mainWin, title: 'Konto – TransOil', icon: ICON,
      backgroundColor: '#000000', show: false, ...FRAME, webPreferences: webPrefs(),
    });
    kontoWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html#konto');
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { if (kontoWin === win) kontoWin = null; });
  }

  function openUpdate() {
    if (!ready()) return;
    if (updateWin && !updateWin.isDestroyed()) { updateWin.focus(); return; }
    const win = new BrowserWindow({
      width: 500, height: 560, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      parent: mainWin || undefined, modal: !!mainWin, title: 'Update – TransOil', icon: ICON,
      backgroundColor: '#000000', show: false, ...FRAME, webPreferences: webPrefs(),
    });
    updateWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html#update');
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { if (updateWin === win) updateWin = null; });
  }

  // ---------- „Was ist neu“ nach einem Update ----------
  function changelog() {
    try {
      const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'aenderungen.json'), 'utf8'));
      return Array.isArray(list) ? list.filter((x) => x && Number.isInteger(x.nr)).sort((a, b) => a.nr - b.nr) : [];
    } catch (e) { return []; }
  }

  function maybeShowNews() {
    const list = changelog();
    if (!list.length) return;
    const latest = list[list.length - 1].nr;
    const seen = readJson(NEWS_FILE);
    // Ohne Vermerk (erste Version mit diesem Fenster): nur den neuesten Eintrag zeigen
    newsToShow = seen && Number.isInteger(seen.nr) ? list.filter((x) => x.nr > seen.nr) : [list[list.length - 1]];
    if (!newsToShow.length) return;
    writeJson(NEWS_FILE, { nr: latest, version: app.getVersion() });
    setTimeout(openNews, 1200);
  }

  function openNews() {
    if (!ready() || !newsToShow.length) return;
    if (newsWin && !newsWin.isDestroyed()) { newsWin.focus(); return; }
    const win = new BrowserWindow({
      width: 520, height: 640, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      parent: mainWin || undefined, modal: !!mainWin, title: 'Was ist neu – TransOil', icon: ICON,
      backgroundColor: '#000000', show: false, ...FRAME, webPreferences: webPrefs(),
    });
    newsWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html#neu');
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { if (newsWin === win) newsWin = null; });
  }

  // ---------- Updates ----------
  function updateState() {
    return updateInfo ? { available: true, version: updateInfo.version } : { available: false };
  }

  function broadcastUpdate() {
    const s = updateState();
    for (const w of contentWindows) if (!w.isDestroyed()) w.webContents.send('update:state', s);
  }

  async function checkUpdates() {
    if (!updater || !updater.configured()) return { current: app.getVersion(), latest: null };
    const r = await updater.check();
    updateInfo = r.latest;
    broadcastUpdate();
    if (updateInfo && updateInfo.version !== noticeFor) {
      // Neue Version: einmal das kleine Hinweisfenster oben zeigen (geladen wird erst nach Bestätigung)
      noticeFor = updateInfo.version;
      for (const w of contentWindows) if (!w.isDestroyed()) w.webContents.send('update:notice', { version: noticeFor });
    }
    return r;
  }

  function scheduleUpdateChecks() {
    if (updateTimer) return;
    setTimeout(() => { checkUpdates().catch(() => {}); }, 8000);
    const every = Math.max(1, Number(config.updates.checkMinutes) || 30) * 60 * 1000;
    updateTimer = setInterval(() => { if (ready() && !installing) checkUpdates().catch(() => {}); }, every);
  }

  function runInstaller(file, version) {
    let wait = Promise.resolve();
    if (process.env.TRANSOIL_UPDATE_DRYRUN && !app.isPackaged) {
      fs.writeFileSync(process.env.TRANSOIL_UPDATE_DRYRUN, JSON.stringify({ file, args: ['--updated', '/S'], app: process.execPath }));
    } else if (process.platform === 'win32') {
      // Ladefenster zeigen, still installieren und danach TransOil wieder starten
      let logo = null;
      try { logo = fs.readFileSync(path.join(WEB_DIR, 'Asset 2@1x.png')); } catch (e) { /* ohne Logo */ }
      const r = startUpdateRestart({ dir: path.dirname(file), setup: file, app: process.execPath, logo, version });
      wait = waitForFile(r.ready, 6000).then((ok) => { if (!ok) giveUp(r, file); });
    } else {
      throw new Error('Updates werden nur unter Windows installiert.');
    }
    // Daten sichern und beenden, damit der Installer die Dateien ersetzen kann
    if (data) data.flush();
    wait.then(() => {
      locking = true; // verhindert Dialoge beim Schließen
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy();
      app.quit();
    });
  }

  function openMain() {
    if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); return; }
    const win = new BrowserWindow({
      width: 1440, height: 900, minWidth: 960, minHeight: 600, title: 'TransOil', icon: ICON,
      backgroundColor: '#000000', show: false, ...FRAME, webPreferences: webPrefs(),
    });
    mainWin = win;
    win.on('closed', () => {
      if (mainWin === win) { mainWin = null; if (!locking) app.quit(); }
    });
    setupContent(win);
    win.loadURL(ORIGIN + '/index.html');
    win.once('ready-to-show', () => { win.maximize(); win.show(); });
  }

  function ablageOptions() {
    const opts = {
      width: 1000, height: 720, minWidth: 640, minHeight: 480, title: 'Ablage – TransOil', icon: ICON,
      backgroundColor: '#000000', ...FRAME, webPreferences: webPrefs(),
    };
    // Gibt es einen zweiten Bildschirm, öffnet die Ablage dort.
    try {
      const displays = screen.getAllDisplays();
      if (displays.length > 1 && mainWin) {
        const here = screen.getDisplayMatching(mainWin.getBounds());
        const other = displays.find((d) => d.id !== here.id);
        if (other) {
          const wa = other.workArea;
          opts.x = Math.round(wa.x + Math.max(0, (wa.width - opts.width) / 2));
          opts.y = Math.round(wa.y + Math.max(0, (wa.height - opts.height) / 2));
        }
      }
    } catch (e) { /* egal */ }
    return opts;
  }

  function openAblage() {
    if (ablageWin && !ablageWin.isDestroyed()) { ablageWin.show(); ablageWin.focus(); return; }
    if (!mainWin) return;
    mainWin.webContents.executeJavaScript(
      "window.open('ablage.html','transoil-ablage','popup,width=1000,height=720')", true).catch(() => {});
  }

  function guardNavigation(win) {
    const wc = win.webContents;
    wc.on('will-navigate', (e, url) => {
      if (!isAppUrl(url)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); }
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  }

  function setupContent(win) {
    contentWindows.add(win);
    shortcuts(win);
    // für die Aufbau-Animation merken, von welcher Seite man kommt
    const wcId = win.webContents.id;
    win.webContents.on('did-start-navigation', (details) => {
      if (!details || !details.isMainFrame || details.isSameDocument) return;
      navState.set(wcId, { prev: win.webContents.getURL() || '', cur: details.url });
    });
    win.on('closed', () => navState.delete(wcId));
    win.on('close', () => { if (data && data.isOpen()) { try { data.flush(); } catch (e) { if (data.onError) data.onError(e); } } });
    win.on('session-end', () => { if (data && data.isOpen()) { try { data.flush(); } catch (e) { /* Windows fährt herunter */ } } });
    win.on('closed', () => {
      contentWindows.delete(win);
      if (ablageWin === win) ablageWin = null;
      setImmediate(continueLock);
    });
    const wc = win.webContents;
    wc.on('will-navigate', (e, url) => {
      if (!isAppUrl(url)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); }
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (isContentUrl(url)) {
        const u = new URL(url);
        if (u.pathname === '/ablage.html') {
          if (ablageWin && !ablageWin.isDestroyed()) { ablageWin.show(); ablageWin.focus(); return { action: 'deny' }; }
          return { action: 'allow', overrideBrowserWindowOptions: ablageOptions() };
        }
        wc.loadURL(url);
        return { action: 'deny' };
      }
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('did-create-window', (child, details) => {
      try { if (new URL(details.url).pathname === '/ablage.html') ablageWin = child; } catch (e) { /* egal */ }
      setupContent(child);
    });
    // Seiten, die beim Schließen warnen (z. B. Ablage mit Rechnungen), fragen hier nach.
    wc.on('will-prevent-unload', (e) => {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['Trotzdem schließen', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true,
        title: 'TransOil', message: 'Dieses Fenster enthält noch Inhalte, die nicht gespeichert werden.',
        detail: 'Zum Beispiel Rechnungen in der Ablage. Trotzdem schließen?',
      });
      if (choice === 0) e.preventDefault(); else locking = false;
    });
  }

  // ---------- Liefernotiz drucken (Vorbestellungen eines Liefertags) ----------
  let noteWin = null;
  const LAGER_KEY = 'transoil-heizoel-v1';
  const isNoteUrl = (url) => typeof url === 'string' && url.startsWith(ORIGIN + '/__app/liefernotiz.html');

  function openNote() {
    if (!ready()) return;
    if (noteWin && !noteWin.isDestroyed()) { noteWin.reload(); noteWin.focus(); return; }
    const win = new BrowserWindow({
      width: 1200, height: 920, minWidth: 900, minHeight: 600, title: 'Liefernotiz – TransOil', icon: ICON,
      backgroundColor: '#2a2b30', show: false, ...FRAME, webPreferences: webPrefs(),
    });
    noteWin = win;
    guardNavigation(win);
    shortcuts(win);
    win.loadURL(ORIGIN + '/__app/liefernotiz.html');
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { if (noteWin === win) noteWin = null; });
  }

  // Vorbestellungen aus den Lager-Daten, nach Liefertag gruppiert
  function ordersByDay() {
    let d = null;
    try { d = JSON.parse(data.getAll()[LAGER_KEY] || 'null'); } catch (e) { /* egal */ }
    if (!d || !Array.isArray(d.orders)) return [];
    const delivered = new Set((d.transactions || []).filter((t) => t && t.orderId !== undefined && t.orderId !== null).map((t) => t.orderId));
    const days = new Map();
    for (const o of d.orders) {
      if (!o || typeof o.day !== 'string' || !Number.isFinite(Number(o.qty))) continue;
      const price = Number.isFinite(o.grossUnit) ? o.grossUnit : (Number.isFinite(o.unit) ? o.unit * (1 + (Number(o.vat) || 0) / 100) : 0);
      if (!days.has(o.day)) days.set(o.day, []);
      const txt = (v) => (typeof v === 'string' ? v : '');
      days.get(o.day).push({
        id: o.id, ref: String(o.ref || ''), qty: Number(o.qty), price, net: Number.isFinite(o.netQuote) ? o.netQuote : null,
        custNo: txt(o.custNo), place: txt(o.place), note: txt(o.note), delivered: delivered.has(o.id),
      });
    }
    return [...days.entries()].sort((x, y) => x[0].localeCompare(y[0]))
      .map(([day, orders]) => ({ day, orders: orders.sort((p, q) => (p.id || 0) - (q.id || 0)) }));
  }

  function noteHandle(name, fn) {
    ipcMain.handle('note:' + name, async (e, ...args) => {
      if (!isNoteUrl(e.senderFrame && e.senderFrame.url) || !ready()) return { ok: false, error: 'Nicht angemeldet.' };
      try { return await fn(e, ...args); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    });
  }

  // Druckstil (Standard oder Anduril) liegt im selben verschlüsselten Speicher wie die Seiten-Daten
  const PRINT_STYLE_KEY = 'transoil-druckstil';
  const printStyle = () => (data.getAll()[PRINT_STYLE_KEY] === 'anduril' ? 'anduril' : 'standard');

  noteHandle('init', async () => ({ ok: true, user: { name: currentUser.name, fullName: currentUser.fullName }, days: ordersByDay(), druckstil: printStyle() }));

  noteHandle('stil', async (e, v) => {
    const val = v === 'anduril' ? 'anduril' : 'standard';
    data.set(PRINT_STYLE_KEY, val);
    // offene Seiten (z. B. Heizöl-Lager) sollen den neuen Wert sofort kennen
    for (const w of contentWindows) if (!w.isDestroyed()) w.webContents.send('store:changed', PRINT_STYLE_KEY, val);
    return { ok: true };
  });

  noteHandle('print', (e) => new Promise((resolve) => {
    e.sender.print({ printBackground: true, pageSize: 'A4' }, (success, reason) => {
      if (success) resolve({ ok: true }); else if (/cancel/i.test(String(reason))) resolve({ ok: true, canceled: true });
      else resolve({ ok: false, error: 'Drucken hat nicht geklappt (' + reason + ').' });
    });
  }));

  noteHandle('pdf', async (e, day) => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(day)) ? String(day).split('-').reverse().join('.') : '';
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      title: 'Liefernotiz als PDF speichern', defaultPath: path.join(app.getPath('documents'), 'Liefernotiz ' + d + '.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePath) return { ok: true, canceled: true };
    const pdf = await e.sender.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
    fs.writeFileSync(r.filePath, pdf);
    shell.showItemInFolder(r.filePath);
    return { ok: true };
  });

  // ---------- DEV-Bereich: Kalkulationen ändern (lib/dev.js) ----------
  const dev = setupDev({
    config, ipcMain, BrowserWindow, dialog, ready, origin: ORIGIN, kalkFile: path.join(WEB_DIR, 'kalk.js'),
    getStore: () => store, getData: () => data, contentWindows: () => contentWindows,
    windowOptions: () => ({ icon: ICON, ...FRAME, webPreferences: webPrefs() }), guard: guardNavigation, shortcuts,
  });

  // ---------- Sperren ----------
  function lock() {
    if (!ready() || locking) return;
    locking = true;
    if (kontoWin && !kontoWin.isDestroyed()) kontoWin.destroy();
    if (updateWin && !updateWin.isDestroyed() && !installing) updateWin.destroy();
    if (newsWin && !newsWin.isDestroyed()) newsWin.destroy();
    if (noteWin && !noteWin.isDestroyed()) noteWin.destroy();
    dev.destroy();
    const others = [...contentWindows].filter((w) => w !== mainWin);
    if (others.length) others.forEach((w) => w.close()); else continueLock();
  }

  function continueLock() {
    if (!locking) return;
    const others = [...contentWindows].filter((w) => w !== mainWin && !w.isDestroyed());
    if (others.length) return;
    const m = mainWin;
    mainWin = null;
    data.lock();
    currentUser = null;
    pendingLegacy = false;
    showLogin();
    if (m && !m.isDestroyed()) m.destroy();
    locking = false;
  }

  // ---------- Sicherung ----------
  async function backup() {
    if (!ready()) return;
    data.flush();
    const r = await dialog.showOpenDialog(mainWin, {
      title: 'Ordner für die verschlüsselte Sicherung wählen', properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return;
    const d = new Date();
    const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const target = path.join(r.filePaths[0], 'TransOil-Sicherung-' + stamp);
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(data.keyFile, path.join(target, 'schluessel.dpapi'));
    if (fs.existsSync(data.dataFile)) fs.copyFileSync(data.dataFile, path.join(target, 'daten.enc'));
    fs.writeFileSync(path.join(target, 'LIESMICH.txt'),
      'Verschlüsselte Sicherung von TransOil (' + stamp + ').\r\n\r\n' +
      'Wiederherstellen: TransOil beenden, beide Dateien (schluessel.dpapi, daten.enc) in den Ordner\r\n' +
      DATA_DIR + '\r\nkopieren und TransOil neu starten.\r\n' +
      'Der Schlüssel ist an das Windows-Benutzerkonto dieses PCs gebunden: die Sicherung lässt sich nur dort wiederherstellen.\r\n');
    dialog.showMessageBox(mainWin, { type: 'info', title: 'TransOil', message: 'Sicherung gespeichert.', detail: target });
  }

  function about() {
    dialog.showMessageBox(mainWin || undefined, {
      type: 'info', title: 'Über TransOil', message: 'TransOil Desktop ' + app.getVersion(),
      detail: 'Angemeldet: ' + (currentUser ? currentUser.fullName + ' (' + currentUser.name + ')' : '–') +
        '\nDaten verschlüsselt gespeichert (AES-256-GCM) in:\n' + DATA_DIR,
    });
  }

  // Kein Windows-Menü mehr: die Funktionen liegen als Symbole oben rechts in der Seite (ui/shim.js),
  // dazu Tastenkürzel.
  const PAGES = { 1: 'dieselkalkulation.html', 2: 'heizoel.html', 3: 'heizoel-lager.html', 4: 'thg.html', 5: 'benzin.html' };
  function go(page) {
    if (mainWin) { mainWin.loadURL(ORIGIN + '/' + page); mainWin.show(); mainWin.focus(); }
  }

  function uiAction(action, win) {
    switch (action) {
      case 'ablage': return openAblage();
      case 'konto': return openKonto();
      case 'update': return openUpdate();
      case 'liefernotiz': return openNote();
      case 'dev': return dev.open();
      case 'backup': return backup();
      case 'lock': return lock();
      case 'about': return about();
      case 'home': return go('index.html');
      case 'print': if (win && !win.isDestroyed()) win.webContents.print(); return undefined;
      default: return undefined;
    }
  }

  function shortcuts(win) {
    const wc = win.webContents;
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const c = input.control || input.meta;
      const k = String(input.key || '').toLowerCase();
      let hit = true;
      if (c && !input.shift && k === 'l') lock();
      else if (c && input.shift && k === 'a') openAblage();
      else if (c && input.shift && k === 'h') go('index.html');
      else if (c && !input.shift && PAGES[k]) go(PAGES[k]);
      else if (c && !input.shift && k === 'p') wc.print();
      else if (k === 'f11') win.setFullScreen(!win.isFullScreen());
      else if (k === 'f5' || (c && k === 'r')) wc.reload();
      else if (c && (k === '+' || k === '=')) wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4));
      else if (c && k === '-') wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3));
      else if (c && k === '0') wc.setZoomLevel(0);
      else if (k === 'f12' && !app.isPackaged) wc.toggleDevTools();
      else hit = false;
      if (hit) e.preventDefault();
    });
  }

  ipcMain.on('ui:action', (e, action) => {
    const url = e.senderFrame && e.senderFrame.url;
    if (!isAppUrl(url) || !ready()) return;
    uiAction(String(action), BrowserWindow.fromWebContents(e.sender));
  });

  // ---------- Speicher (statt localStorage) ----------
  const fromContent = (e) => isContentUrl(e.senderFrame && e.senderFrame.url);

  ipcMain.on('store:load', (e) => { e.returnValue = fromContent(e) && ready() ? data.getAll() : {}; });
  ipcMain.on('store:set', (e, k, v) => {
    if (fromContent(e) && ready() && typeof k === 'string' && typeof v === 'string' && v.length <= MAX_VALUE && !dev.isProtected(k)) data.set(k, v);
  });
  ipcMain.on('store:remove', (e, k) => { if (fromContent(e) && ready() && typeof k === 'string' && !dev.isProtected(k)) data.remove(k); });
  ipcMain.on('store:clear', (e) => { if (fromContent(e) && ready()) dev.keep(() => data.clear()); });
  // Angemeldeter Nutzer (für den Namen auf Rechnungen)
  // Aufbau-Animation: nur beim Wechsel von der Startseite in einen Bereich, je Bereich einmal pro Programmstart
  const ANIM_PAGES = /^\/(dieselkalkulation|benzin|heizoel|heizoel-lager|thg)\.html$/;
  // Achtung: Electron antwortet beim ersten Setzen von returnValue – daher nur einmal setzen.
  ipcMain.on('anim:should', (e) => {
    let ok = false;
    try {
      const st = fromContent(e) && ready() ? navState.get(e.sender.id) : null;
      if (st) {
        const page = new URL(st.cur).pathname;
        const prev = new URL(st.prev || 'app://transoil/').pathname;
        if (ANIM_PAGES.test(page) && (prev === '/index.html' || prev === '/') && !animatedPages.has(page)) {
          animatedPages.add(page);
          ok = true;
        }
      }
    } catch (err) { ok = false; }
    e.returnValue = ok;
  });
  ipcMain.on('update:get', (e) => { e.returnValue = fromContent(e) && ready() ? updateState() : { available: false }; });
  // Hinweisfenster „Update verfügbar“: pro neuer Version nur einmal
  ipcMain.on('update:notice-pending', (e) => {
    e.returnValue = fromContent(e) && ready() && !installing && updateInfo && noticeFor === updateInfo.version && noticeSeen !== noticeFor ? noticeFor : '';
  });
  ipcMain.on('update:notice-seen', (e, v) => { if (fromContent(e)) noticeSeen = String(v || ''); });
  ipcMain.on('user:get', (e) => { e.returnValue = fromContent(e) && ready() ? { name: currentUser.name, fullName: currentUser.fullName } : null; });

  // ---------- Anmeldung ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const str = (v) => (typeof v === 'string' ? v : '');

  function handle(name, fn) {
    ipcMain.handle('auth:' + name, async (e, ...args) => {
      const u = e.senderFrame && e.senderFrame.url;
      if (!isAuthUrl(u) || isNoteUrl(u) || dev.isUrl(u)) return { ok: false, error: 'Nicht erlaubt.' };
      try { return await fn(e, ...args); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    });
  }

  function checkNewPassword(pw) {
    if (pw.length < config.minPasswordLength) throw new Error('Das Passwort muss mindestens ' + config.minPasswordLength + ' Zeichen haben.');
  }

  async function throttle() {
    if (failed >= 3) await sleep(Math.min(30000, 1000 * 2 ** (failed - 3)));
  }

  function enterApp(e) {
    openMain();
    scheduleUpdateChecks();
    dev.start();
    maybeShowNews();
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && w === loginWin) { loginWin = null; w.close(); }
  }

  // Genehmigungspasswort und Notfall-Passwort stehen nicht im Programm, nur Hashes/Schlüssel.
  async function approvalOk(input) {
    const h = await scrypt(String(input || ''), Buffer.from(config.approval.salt, 'utf8'));
    const want = Buffer.from(config.approval.hash, 'base64');
    return h.length === want.length && crypto.timingSafeEqual(h, want);
  }
  async function fallbackOk(input) {
    const got = Buffer.from(await fallbackPublicKey(String(input || '')), 'base64');
    const want = Buffer.from(config.recovery.publicKey, 'base64');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }

  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); };

  // Daten aus Version 1.0/1.1 (ein Konto pro PC) übernehmen
  function legacyVault() {
    if (!fs.existsSync(path.join(LEGACY_DIR, 'konto.json'))) return null;
    try { return new Vault(LEGACY_DIR, { recovery: config.recovery }); } catch (e) { return null; }
  }
  async function tryLegacy(secretsToTry) {
    const lv = legacyVault();
    if (!lv) return true;
    for (const s of secretsToTry.filter(Boolean)) {
      for (const how of ['unlockWithPassword', 'unlockWithRecovery']) {
        try {
          await lv[how](s);
          data.importAll(lv.getAll(), false);
          lv.lock();
          const d = new Date().toISOString().slice(0, 10);
          try { fs.renameSync(LEGACY_DIR, LEGACY_DIR + '-uebernommen-' + d); } catch (e) { /* egal */ }
          return true;
        } catch (e) { /* nächster Versuch */ }
      }
    }
    return false;
  }

  async function finishLogin(e, user, secretsToTry) {
    try { data.open(); } catch (err) {
      throw new Error('Die Daten auf diesem PC konnten nicht geöffnet werden: ' + err.message);
    }
    currentUser = user;
    writeJson(LAST_FILE, { user: user.name });
    pendingLegacy = !(await tryLegacy(secretsToTry));
    if (pendingLegacy) return { ok: true, legacy: true };
    enterApp(e);
    return { ok: true };
  }

  handle('status', async () => {
    const h = readJson(HELLO_FILE);
    const last = readJson(LAST_FILE);
    return {
      ok: true,
      configured: store.configured(),
      lastUser: last && last.user ? last.user : '',
      loggedIn: ready(),
      user: currentUser ? currentUser.name : '',
      fullName: currentUser ? currentUser.fullName : '',
      legacyPending: pendingLegacy,
      helloAvailable: hello.available(),
      helloUser: h && h.user ? h.user : '',
      minLength: config.minPasswordLength,
      version: app.getVersion(),
      dataDir: ready() ? DATA_DIR : '',
    };
  });

  handle('login', async (e, name, pw) => {
    await throttle();
    let user;
    try { user = await store.verify(str(name), str(pw)); } catch (err) {
      if (err.code === 'wrong') failed++;
      throw err;
    }
    failed = 0;
    return finishLogin(e, user, [str(pw)]);
  });

  handle('createUser', async (e, name, fullName, pw, approval) => {
    await throttle();
    if (!(await approvalOk(str(approval)))) { failed++; throw new Error('Login-Genehmigungspasswort falsch.'); }
    failed = 0;
    checkNewPassword(str(pw));
    const u = await store.addUser(str(name), str(fullName), str(pw));
    return { ok: true, name: u.name };
  });

  handle('recover', async (e, name, fallback, newPw) => {
    await throttle();
    if (!(await fallbackOk(str(fallback)))) { failed++; throw new Error('Notfall-Passwort falsch.'); }
    failed = 0;
    checkNewPassword(str(newPw));
    await store.setPassword(str(name), str(newPw));
    const user = await store.exists(str(name));
    return finishLogin(e, user, [str(fallback)]);
  });

  handle('legacyImport', async (e, secret) => {
    if (!currentUser || !pendingLegacy) throw new Error('Nicht erlaubt.');
    await throttle();
    if (!(await tryLegacy([str(secret)]))) { failed++; throw new Error('Passwort passt nicht zu den alten Daten.'); }
    failed = 0;
    pendingLegacy = false;
    enterApp(e);
    return { ok: true };
  });

  handle('legacySkip', async (e) => {
    if (!currentUser || !pendingLegacy) throw new Error('Nicht erlaubt.');
    pendingLegacy = false;
    enterApp(e);
    return { ok: true };
  });

  handle('changePassword', async (e, oldPw, newPw) => {
    if (!ready()) throw new Error('Gesperrt.');
    await throttle();
    try { await store.verify(currentUser.name, str(oldPw)); } catch (err) {
      if (err.code === 'wrong') { failed++; throw new Error('Bisheriges Passwort falsch.'); }
      throw err;
    }
    failed = 0;
    checkNewPassword(str(newPw));
    await store.setPassword(currentUser.name, str(newPw));
    return { ok: true };
  });

  handle('helloLogin', async (e) => {
    const h = readJson(HELLO_FILE);
    if (!h || !h.user) throw new Error('Windows Hello ist nicht eingerichtet.');
    try { await hello.verify(h.accountId, Buffer.from(h.pub, 'base64')); } catch (err) { throw new Error(hello.friendlyError(err)); }
    const user = await store.exists(h.user); // Nutzer muss im Login-Speicher noch existieren
    if (!user) throw new Error('Diesen Nutzer gibt es nicht mehr.');
    failed = 0;
    return finishLogin(e, user, []);
  });

  handle('helloEnable', async () => {
    if (!ready()) throw new Error('Gesperrt.');
    const old = readJson(HELLO_FILE);
    const accountId = 'TransOil-Desktop-' + crypto.randomBytes(6).toString('hex');
    let pub;
    try { pub = await hello.enroll(accountId); } catch (err) { throw new Error(hello.friendlyError(err)); }
    writeJson(HELLO_FILE, { user: currentUser.name, accountId, pub: pub.toString('base64') });
    if (old && old.accountId) await hello.remove(old.accountId);
    return { ok: true };
  });

  handle('helloDisable', async () => {
    if (!ready()) throw new Error('Gesperrt.');
    const old = readJson(HELLO_FILE);
    try { fs.unlinkSync(HELLO_FILE); } catch (e) { /* egal */ }
    if (old && old.accountId) await hello.remove(old.accountId);
    return { ok: true };
  });

  handle('close', async (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && (w === kontoWin || w === newsWin || (w === updateWin && !installing))) w.close();
    return { ok: true };
  });

  handle('news', async () => {
    if (!ready()) throw new Error('Gesperrt.');
    return { ok: true, version: app.getVersion(), entries: newsToShow };
  });

  handle('updateCheck', async () => {
    if (!ready()) throw new Error('Gesperrt.');
    if (!updater.configured()) return { ok: true, configured: false, current: app.getVersion(), latest: null };
    const r = await checkUpdates();
    return { ok: true, configured: true, current: r.current, latest: r.latest && { version: r.latest.version, size: r.latest.size, date: r.latest.date } };
  });

  handle('updateInstall', async (e) => {
    if (!ready()) throw new Error('Gesperrt.');
    if (installing) throw new Error('Das Update läuft bereits.');
    const r = await checkUpdates();
    if (!r.latest) throw new Error('Es gibt kein neueres Update.');
    installing = true;
    try {
      let last = -1;
      const file = await updater.download(r.latest, (got, total) => {
        const pct = total ? Math.floor((got / total) * 100) : 0;
        if (pct !== last && !e.sender.isDestroyed()) { last = pct; e.sender.send('update:progress', pct); }
      });
      runInstaller(file, r.latest.version);
      return { ok: true, version: r.latest.version };
    } catch (err) {
      installing = false;
      throw err;
    }
  });

  // ---------- Start ----------
  app.on('second-instance', () => {
    const w = mainWin || loginWin;
    if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
  });

  app.on('window-all-closed', () => { if (!locking) app.quit(); });
  app.on('before-quit', () => { if (data) { try { data.flush(); } catch (e) { /* schon gemeldet */ } } });
  app.on('will-quit', () => { if (data) data.lock(); });

  app.on('web-contents-created', (ev, wc) => {
    wc.on('will-attach-webview', (e) => e.preventDefault());
    // keine sichtbare Scrollleiste am Fensterrand – Scrollen mit Mausrad/Touchpad bleibt
    wc.on('dom-ready', () => { wc.insertCSS('html,body{scrollbar-width:none}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none}', { cssOrigin: 'user' }).catch(() => {}); });
  });

  app.whenReady().then(() => {
    // Unter Windows schützt DPAPI den Datenschlüssel. Nur zum Entwickeln unter Linux ohne Schlüsselbund:
    if (process.platform === 'linux' && !app.isPackaged && !safeStorage.isEncryptionAvailable() && safeStorage.setUsePlainTextEncryption) {
      safeStorage.setUsePlainTextEncryption(true);
    }
    data = new DataVault(DATA_DIR, {
      encrypt: (buf) => safeStorage.encryptString(buf.toString('base64')),
      decrypt: (buf) => Buffer.from(safeStorage.decryptString(buf), 'base64'),
    });
    let saveWarned = false;
    data.onError = (err) => {
      if (saveWarned) return;
      saveWarned = true;
      dialog.showMessageBox(mainWin || undefined, {
        type: 'error', title: 'TransOil', message: 'Speichern auf diesem PC hat nicht geklappt.',
        detail: String((err && err.message) || err) + '\n\nOrdner: ' + DATA_DIR,
      }).finally(() => { saveWarned = false; });
    };
    const sec = secrets.load(!app.isPackaged);
    const ses = session.fromPartition(PARTITION);
    store = new LoginStore({
      ...config.logins, token: sec.token, fileKey: sec.fileKey, apiBase: sec.apiBase,
      fetch: (url, opts) => ses.fetch(url, { ...opts, cache: 'no-store', bypassCustomProtocolHandlers: true }),
    });
    updater = new Updater({
      owner: config.logins.owner, repo: config.logins.repo, token: sec.token, apiBase: sec.apiBase,
      channels: [sec.channel, config.updates.channel], current: app.getVersion(),
      dir: path.join(app.getPath('temp'), 'TransOil-Update'),
      fetch: (url, opts) => ses.fetch(url, { ...opts, cache: 'no-store', bypassCustomProtocolHandlers: true }),
      // Weiterleitung nur ermitteln, nicht folgen (sonst ginge der Zugang mit)
      locate: (url, headers) => new Promise((resolve, reject) => {
        const req = net.request({ url, session: ses, redirect: 'manual', useSessionCookies: false });
        for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
        let done = false;
        req.on('redirect', (status, method, redirectUrl) => { done = true; resolve(redirectUrl); req.abort(); });
        req.on('response', (res) => { if (!done) { done = true; resolve(null); } res.on('data', () => {}); res.on('error', () => {}); });
        req.on('error', (err) => { if (!done) { done = true; reject(err); } });
        req.on('abort', () => { if (!done) { done = true; resolve(null); } });
        req.end();
      }),
    });
    updater.cleanup();
    registerProtocol(ses);
    ses.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
    Menu.setApplicationMenu(null);
    showLogin();
  });
}
