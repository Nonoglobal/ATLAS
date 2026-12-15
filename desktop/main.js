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
const { spawn } = require('child_process');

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
  let data = null;        // verschlüsselte Programmdaten auf diesem PC
  let store = null;       // Login-Daten im Repo
  let currentUser = null; // angemeldeter Nutzer { name, fullName }
  let pendingLegacy = false;
  const ready = () => !!(currentUser && data && data.isOpen() && !pendingLegacy);
  let loginWin = null;
  let kontoWin = null;
  let updateWin = null;
  let updater = null;     // sucht neue Programmversionen
  let updateInfo = null;  // gefundene neuere Version oder null
  let updateTimer = null;
  let installing = false;
  let mainWin = null;
  let ablageWin = null;
  let locking = false;
  const contentWindows = new Set();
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
    return r;
  }

  function scheduleUpdateChecks() {
    if (updateTimer) return;
    setTimeout(() => { checkUpdates().catch(() => {}); }, 8000);
    updateTimer = setInterval(() => { if (ready()) checkUpdates().catch(() => {}); }, 4 * 60 * 60 * 1000);
  }

  function runInstaller(file) {
    if (process.env.TRANSOIL_UPDATE_DRYRUN && !app.isPackaged) {
      fs.writeFileSync(process.env.TRANSOIL_UPDATE_DRYRUN, JSON.stringify({ file, args: ['--updated', '/S', '--force-run'] }));
    } else if (process.platform === 'win32') {
      // still installieren (über die bestehende Version) und danach das Programm wieder starten
      const child = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      throw new Error('Updates werden nur unter Windows installiert.');
    }
    // Daten sichern und beenden, damit der Installer die Dateien ersetzen kann
    if (data) data.flush();
    setTimeout(() => {
      locking = true; // verhindert Dialoge beim Schließen
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy();
      app.quit();
    }, 600);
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

  // ---------- Rechnung drucken ----------
  let invoiceSnap = null;
  let invoiceWin = null;
  const FIRMA_KEY = 'transoil-desktop-firma';
  const NR_KEY = 'transoil-desktop-rechnungsnr';
  const isInvoiceUrl = (url) => typeof url === 'string' && url.startsWith(ORIGIN + '/__app/rechnung.html');

  function cleanSnap(x) {
    if (!x || typeof x !== 'object') return null;
    const rows = (a) => (Array.isArray(a) ? a.slice(0, 40).filter(Array.isArray).map((r) => [String(r[0] ?? '').slice(0, 80), String(r[1] ?? '').slice(0, 80)]) : []);
    return { kind: ['diesel', 'heizoel'].includes(x.kind) ? x.kind : '', title: String(x.title || '').slice(0, 120), inputs: rows(x.inputs), results: rows(x.results) };
  }

  function openInvoice(snap) {
    if (!ready()) return;
    invoiceSnap = snap;
    if (invoiceWin && !invoiceWin.isDestroyed()) { invoiceWin.reload(); invoiceWin.focus(); return; }
    const win = new BrowserWindow({
      width: 1240, height: 920, minWidth: 900, minHeight: 600, title: 'Rechnung – TransOil', icon: ICON,
      backgroundColor: '#2a2b30', show: false, ...FRAME, webPreferences: webPrefs(),
    });
    invoiceWin = win;
    guardNavigation(win);
    shortcuts(win);
    win.loadURL(ORIGIN + '/__app/rechnung.html');
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { if (invoiceWin === win) invoiceWin = null; });
  }

  function nextInvoiceNr() {
    const y = new Date().getFullYear();
    let last = null;
    try { last = JSON.parse(data.getAll()[NR_KEY] || 'null'); } catch (e) { /* egal */ }
    const n = last && last.year === y ? last.n + 1 : 1;
    return y + '-' + String(n).padStart(4, '0');
  }

  function rememberInvoiceNr(nr) {
    const m = /^(\d{4})-(\d{1,6})$/.exec(String(nr || '').trim());
    if (!m) return;
    const y = Number(m[1]);
    const n = Number(m[2]);
    let last = null;
    try { last = JSON.parse(data.getAll()[NR_KEY] || 'null'); } catch (e) { /* egal */ }
    if (!last || last.year !== y || n > last.n) data.set(NR_KEY, JSON.stringify({ year: y, n }));
  }

  ipcMain.on('invoice:open', (e, snap) => {
    if (isContentUrl(e.senderFrame && e.senderFrame.url) && ready()) openInvoice(cleanSnap(snap));
  });

  function invHandle(name, fn) {
    ipcMain.handle('inv:' + name, async (e, ...args) => {
      if (!isInvoiceUrl(e.senderFrame && e.senderFrame.url) || !ready()) return { ok: false, error: 'Nicht angemeldet.' };
      try { return await fn(e, ...args); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    });
  }

  invHandle('init', async () => {
    let firma = {};
    try { firma = JSON.parse(data.getAll()[FIRMA_KEY] || '{}'); } catch (e) { /* egal */ }
    return { ok: true, user: { name: currentUser.name, fullName: currentUser.fullName }, firma, snap: invoiceSnap, nextNr: nextInvoiceNr() };
  });

  invHandle('saveFirma', async (e, f) => {
    const o = {};
    for (const k of ['fAdr', 'fTel', 'fMail', 'fUid', 'fIban']) o[k] = String((f && f[k]) || '').slice(0, 200);
    data.set(FIRMA_KEY, JSON.stringify(o));
    return { ok: true };
  });

  invHandle('print', (e, nr) => new Promise((resolve) => {
    e.sender.print({ printBackground: true, pageSize: 'A4', margins: { marginType: 'none' } }, (success, reason) => {
      if (success) { rememberInvoiceNr(nr); resolve({ ok: true }); } else if (/cancel/i.test(String(reason))) resolve({ ok: true, canceled: true });
      else resolve({ ok: false, error: 'Drucken hat nicht geklappt (' + reason + ').' });
    });
  }));

  invHandle('pdf', async (e, nr, kunde) => {
    const safe = (t) => String(t || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const name = ['Rechnung', safe(nr), safe(kunde)].filter(Boolean).join(' ') + '.pdf';
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      title: 'Rechnung als PDF speichern', defaultPath: path.join(app.getPath('documents'), name),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePath) return { ok: true, canceled: true };
    const pdf = await e.sender.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } });
    fs.writeFileSync(r.filePath, pdf);
    rememberInvoiceNr(nr);
    shell.showItemInFolder(r.filePath);
    return { ok: true };
  });

  // ---------- Sperren ----------
  function lock() {
    if (!ready() || locking) return;
    locking = true;
    if (kontoWin && !kontoWin.isDestroyed()) kontoWin.destroy();
    if (updateWin && !updateWin.isDestroyed() && !installing) updateWin.destroy();
    if (invoiceWin && !invoiceWin.isDestroyed()) invoiceWin.destroy();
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
  const PAGES = { 1: 'dieselkalkulation.html', 2: 'heizoel.html', 3: 'heizoel-lager.html', 4: 'thg.html' };
  function go(page) {
    if (mainWin) { mainWin.loadURL(ORIGIN + '/' + page); mainWin.show(); mainWin.focus(); }
  }

  function uiAction(action, win) {
    switch (action) {
      case 'ablage': return openAblage();
      case 'konto': return openKonto();
      case 'update': return openUpdate();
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
    if (fromContent(e) && ready() && typeof k === 'string' && typeof v === 'string' && v.length <= MAX_VALUE) data.set(k, v);
  });
  ipcMain.on('store:remove', (e, k) => { if (fromContent(e) && ready() && typeof k === 'string') data.remove(k); });
  ipcMain.on('store:clear', (e) => { if (fromContent(e) && ready()) data.clear(); });
  // Angemeldeter Nutzer (für den Namen auf Rechnungen)
  ipcMain.on('update:get', (e) => { e.returnValue = fromContent(e) && ready() ? updateState() : { available: false }; });
  ipcMain.on('user:get', (e) => { e.returnValue = fromContent(e) && ready() ? { name: currentUser.name, fullName: currentUser.fullName } : null; });

  // ---------- Anmeldung ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const str = (v) => (typeof v === 'string' ? v : '');

  function handle(name, fn) {
    ipcMain.handle('auth:' + name, async (e, ...args) => {
      const u = e.senderFrame && e.senderFrame.url;
      if (!isAuthUrl(u) || isInvoiceUrl(u)) return { ok: false, error: 'Nicht erlaubt.' };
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
    if (w && (w === kontoWin || (w === updateWin && !installing))) w.close();
    return { ok: true };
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
      runInstaller(file);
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
