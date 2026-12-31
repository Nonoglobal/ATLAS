'use strict';
// TransOil Desktop – Hauptprozess (Electron)
const { app, BrowserWindow, Menu, ipcMain, protocol, session, shell, dialog, safeStorage, screen, net, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const config = require('./config');
const { Vault } = require('./lib/vault');
const { DataVault } = require('./lib/datavault');
const { LoginStore, nameKey, offlineLogin } = require('./lib/logins');
const secrets = require('./lib/secrets');
const hello = require('./lib/hello');
const { Updater } = require('./lib/updater');
const { Seiten } = require('./lib/seiten');
const { setupKalk } = require('./lib/kalk-abgleich');
const { setupThg } = require('./lib/thg');
const { setupSteuerung } = require('./lib/steuerung');
const { Leistung, ruhigCss, ruhigHtml } = require('./lib/leistung');
const { Fenster, center, atPoint, displayOf, settle } = require('./lib/fenster');
const { netz } = require('./lib/netz');
const hintergrund = require('./lib/hintergrund');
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
// Nur beim Entwickeln und Testen
if (process.env.TRANSOIL_USER_DATA && !app.isPackaged) app.setPath('userData', process.env.TRANSOIL_USER_DATA);

if (process.argv.includes('--hintergrund')) {
  imHintergrund();
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function steuerKeys() { return (!app.isPackaged && process.env.TRANSOIL_STEUER_PUB && JSON.parse(process.env.TRANSOIL_STEUER_PUB)) || require('./steuerung.json'); }
function loginStore(sec, n) {
  return new LoginStore({
    ...config.logins, token: sec.token, fileKey: sec.fileKey, apiBase: sec.apiBase,
    recoveryPub: (!app.isPackaged && process.env.TRANSOIL_RECOVERY_PUB) || config.recovery.publicKey, fetch: n.fetch,
  });
}
function programmUpdater(sec, n, ordner) {
  return new Updater({
    owner: config.logins.owner, repo: config.logins.repo, token: sec.token, apiBase: sec.apiBase,
    publicKey: sec.updateKey, channels: [sec.channel, config.updates.channel], current: app.getVersion(),
    dir: path.join(app.getPath('temp'), ordner), ...n,
  });
}

/** Aufruf aus der Aufgabenplanung: ohne Fenster nachsehen, still installieren, beenden (lib/hintergrund.js) */
function imHintergrund() {
  const dir = app.getPath('userData');
  // Eigenes Profil: so kommt sich nichts in die Quere, wenn jemand TransOil währenddessen öffnet
  app.setPath('userData', path.join(app.getPath('temp'), 'TransOil-Hintergrund-Profil'));
  app.disableHardwareAcceleration();
  setTimeout(() => app.exit(1), 50 * 60e3);
  app.whenReady().then(async () => {
    const sec = secrets.load(!app.isPackaged), n = netz(net, session.fromPartition(PARTITION)), dry = !app.isPackaged && process.env.TRANSOIL_UPDATE_DRYRUN;
    const r = await hintergrund.einmal({
      keys: steuerKeys(), dir, version: app.getVersion(), programmDir: path.dirname(process.execPath),
      store: loginStore(sec, n), updater: programmUpdater(sec, n, 'TransOil-Hintergrund'),
      offen: () => hintergrund.offen(process.execPath, () => [process.pid, ...app.getAppMetrics().map((m) => m.pid)]),
      installieren: dry ? (file) => fs.writeFileSync(dry, JSON.stringify({ file, args: ['--updated', '/S'] })) : hintergrund.installieren,
    });
    console.log('Hintergrund: ' + r);
  }).catch((e) => { console.log('Hintergrund: ' + e.message); }).finally(() => app.exit(0));
}

function start() {
  const DATA_DIR = path.join(app.getPath('userData'), 'daten');
  const LEGACY_DIR = path.join(app.getPath('userData'), 'tresor'); // Version 1.0/1.1 (ein Konto pro PC)
  const OLD_HELLO_FILE = path.join(DATA_DIR, 'hello.json'); // bis Version 2.1 (nur Ja/Nein-Prüfung)
  const LAST_FILE = path.join(DATA_DIR, 'zuletzt.json');
  const NEWS_FILE = path.join(DATA_DIR, 'neuigkeiten.json'); // welche Änderungen an diesem PC schon gezeigt wurden
  let data = null;        // verschlüsselte Programmdaten auf diesem PC
  let store = null;       // Login-Daten im Repo
  let currentUser = null; // angemeldeter Nutzer { key, name, fullName }
  let sess = null;        // Sitzung mit privatem Schlüssel des Nutzers (nur im Arbeitsspeicher)
  let waiting = null;     // Sitzung, deren Login an diesem PC noch freigeschaltet werden muss
  let softLocked = false; // gesperrt, Fenster nur versteckt (Pause), damit nichts Offenes verloren geht
  let lockedAt = 0;       // seit wann gesperrt
  let lockedByPause = false;
  let hiddenWins = [];
  let pendingLegacy = false;
  const ready = () => !!(currentUser && data && data.isOpen() && !pendingLegacy);
  const active = () => ready() && !softLocked;
  let loginWin = null;
  let kontoWin = null;
  let updateWin = null;
  let newsWin = null;
  let newsToShow = [];
  let updater = null;     // sucht neue Programmversionen
  let seiten = null;      // kleine Updates ohne Neustart
  const version = () => (seiten ? seiten.stand : app.getVersion()); // mit kleinen Updates
  let updateInfo = null;  // gefundene neuere Version oder null
  let updateTimer = null;
  let noticeFor = null;     // Version, für die das Hinweisfenster fällig ist
  let noticeSeen = null;    // Version, deren Hinweis schon gezeigt wurde
  let installing = false;
  let mainWin = null;
  const lagerWins = new Set(); // aus dem Heizöl-Lager herausgezogene Reiter (eigene Fenster)
  // Wo die Fenster zuletzt waren (nur Koordinaten)
  const fenster = new Fenster({ file: path.join(app.getPath('userData'), 'fenster.json'), screen });
  let ablageWin = null;
  let locking = false;
  const contentWindows = new Set();
  const navState = new Map();      // webContents-ID -> { prev, cur }
  const animatedPages = new Set(); // Bereiche, die in diesem Programmlauf schon aufgebaut wurden
  let failed = 0;

  // ---------- Leichter Modus für schwächere PCs (lib/leistung.js) ----------
  // Ob die Grafikkarte hilft, weiß Electron erst nach „gpu-info-update“
  let grafikBekannt = false;
  app.on('gpu-info-update', () => { grafikBekannt = true; });
  const TEST_PC = !app.isPackaged && process.env.TRANSOIL_PC; // im Test: 'stark' oder 'schwach', egal worauf er läuft
  const leistung = new Leistung({
    file: path.join(app.getPath('userData'), 'leistung.json'),
    technik: () => (TEST_PC ? { kerne: TEST_PC === 'schwach' ? 2 : 16, ram: 0, grafik: '' }
      : { kerne: os.cpus().length, ram: os.totalmem(), grafik: grafikBekannt ? app.getGPUFeatureStatus().gpu_compositing : '' }),
  });

  // ---------- Seiten ausliefern ----------
  const SHIM = fs.readFileSync(path.join(UI_DIR, 'shim.js'), 'utf8');
  const SHIM_HASH = "'sha256-" + crypto.createHash('sha256').update(SHIM, 'utf8').digest('base64') + "'";

  function injectShim(html) {
    if (leistung.leicht) html = ruhigHtml(html);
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
      // Kleine Updates ohne Neustart liegen über den eingebauten Seiten (lib/seiten.js)
      let buf = base === WEB_DIR && seiten ? seiten.lesen(path.relative(base, file).split(path.sep).join('/')) : null;
      if (!buf) { try { buf = await fs.promises.readFile(file); } catch (e) { return notFound(); } }
      if (base === WEB_DIR && ext === '.html') buf = Buffer.from(injectShim(buf.toString('utf8')), 'utf8');
      if (ext === '.css' && leistung.leicht) buf = Buffer.from(ruhigCss(buf.toString('utf8')), 'utf8');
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
  /** Fenster dort öffnen, wo es zuletzt war, sonst mittig auf dem Bildschirm des Programms */
  function openAt(kind, opts, max = false, bounds = null) {
    const p = bounds ? { bounds, max } : fenster.place(kind, { width: opts.width, height: opts.height, fixed: opts.resizable === false, near: fenster.displayFor('main') });
    const win = new BrowserWindow({ ...opts, ...p.bounds, show: false });
    settle(win, p.bounds);
    fenster.track(win, kind);
    win.once('ready-to-show', () => { if (max || p.max) win.maximize(); win.show(); });
    return win;
  }

  /** Kleine Fenster (Konto, Update …) gehen auf dem Bildschirm auf, auf dem man gerade arbeitet */
  function openDialog(opts, from) {
    const parent = from && !from.isDestroyed() ? from : mainWin;
    const bounds = center(parent ? screen.getDisplayMatching(parent.getBounds()) : fenster.displayFor('main'), opts.width, opts.height);
    const win = new BrowserWindow({ ...opts, ...bounds, parent: parent || undefined, modal: !!parent, show: false });
    settle(win, bounds);
    win.once('ready-to-show', () => win.show());
    return win;
  }

  function showLogin() {
    if (loginWin && !loginWin.isDestroyed()) { loginWin.show(); loginWin.focus(); return; }
    // Auf dem Bildschirm, auf dem das Programm ist bzw. zuletzt war
    const here = fenster.displayFor('main');
    const at = fenster.place('login', { width: 480, height: 780, fixed: true, near: here }).bounds;
    const on = displayOf(at, fenster.displays());
    const win = openAt('login', {
      width: 480, height: 780, resizable: false, maximizable: false, fullscreenable: false,
      title: 'TransOil – Anmeldung', icon: ICON, backgroundColor: '#000000',
      ...FRAME, webPreferences: webPrefs(),
    }, false, on && on.id === here.id ? at : center(here, 480, 780));
    loginWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html');
    win.on('closed', () => {
      if (loginWin === win) loginWin = null;
      if ((!mainWin || softLocked) && !locking) app.quit();
    });
  }

  function openKonto(view = 'konto', from = null) {
    if (!active()) return;
    if (kontoWin && !kontoWin.isDestroyed()) {
      if (kontoWin.webContents.getURL().endsWith('#' + view)) { kontoWin.focus(); return; }
      kontoWin.destroy();
    }
    const win = openDialog({
      width: 500, height: 720, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      title: 'Konto – TransOil', icon: ICON, backgroundColor: '#000000', ...FRAME, webPreferences: webPrefs(),
    }, from);
    kontoWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html#' + view);
    win.on('closed', () => { if (kontoWin === win) kontoWin = null; });
  }

  function openUpdate(from = null) {
    if (!active()) return;
    if (updateWin && !updateWin.isDestroyed()) { updateWin.focus(); return; }
    const win = openDialog({
      width: 500, height: 560, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      title: 'Update – TransOil', icon: ICON, backgroundColor: '#000000', ...FRAME, webPreferences: webPrefs(),
    }, from);
    updateWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html#update');
    win.on('closed', () => { if (updateWin === win) updateWin = null; });
  }

  // ---------- „Was ist neu“ nach einem Update ----------
  function changelog() {
    try {
      const list = (seiten && seiten.akt && seiten.akt.aenderungen) || JSON.parse(fs.readFileSync(path.join(__dirname, 'aenderungen.json'), 'utf8'));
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
    writeJson(NEWS_FILE, { nr: latest, version: version() });
    setTimeout(openNews, 1200);
  }

  function openNews() {
    if (!active() || !newsToShow.length) return;
    if (newsWin && !newsWin.isDestroyed()) { newsWin.focus(); return; }
    const win = openDialog({
      width: 520, height: 640, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      title: 'Was ist neu – TransOil', icon: ICON, backgroundColor: '#000000', ...FRAME, webPreferences: webPrefs(),
    });
    newsWin = win;
    win.removeMenu();
    guardNavigation(win);
    win.loadURL(ORIGIN + '/__app/login.html#neu');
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
    if (!updater || !updater.configured()) return { current: version(), latest: null };
    const liste = await updater.liste();
    updater.current = await seiten.abgleichen(liste);
    const r = await updater.check(liste);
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
    fenster.flush();
    wait.then(() => {
      locking = true; // verhindert Dialoge beim Schließen
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy();
      app.quit();
    });
  }

  function openMain() {
    if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); return; }
    const win = openAt('main', {
      width: 1440, height: 900, minWidth: 960, minHeight: 600, title: 'TransOil', icon: ICON,
      backgroundColor: '#000000', ...FRAME, webPreferences: webPrefs(),
    }, !fenster.saved.main); // beim allerersten Start groß
    mainWin = win;
    win.on('closed', () => {
      if (mainWin === win) { mainWin = null; if (!locking) app.quit(); }
    });
    setupContent(win);
    win.loadURL(ORIGIN + '/index.html');
  }

  function ablageOptions() {
    const opts = {
      width: 1000, height: 720, minWidth: 640, minHeight: 480, title: 'Ablage – TransOil', icon: ICON,
      backgroundColor: '#000000', ...FRAME, webPreferences: webPrefs(),
    };
    const p = fenster.place('ablage', { width: opts.width, height: opts.height, near: fenster.displayFor('main') });
    if (p.known) return { ...opts, ...p.bounds };
    // Beim ersten Mal: gibt es einen zweiten Bildschirm, öffnet die Ablage dort.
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
    if (!active()) return;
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
      lagerWins.delete(win);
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
      setupContent(child);
      if (new URL(details.url).pathname !== '/ablage.html') return;
      ablageWin = child;
      const p = fenster.place('ablage', { width: 1000, height: 720, near: fenster.displayFor('main') });
      if (p.known) settle(child, p.bounds);
      if (p.max) child.maximize();
      fenster.track(child, 'ablage');
    });
    // Seiten, die beim Schließen warnen (z. B. Ablage mit Rechnungen), fragen hier nach.
    wc.on('will-prevent-unload', (e) => {
      const opts = {
        type: 'question', buttons: ['Trotzdem schließen', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true,
        title: 'TransOil', message: 'Dieses Fenster enthält noch Inhalte, die nicht gespeichert werden.',
        detail: 'Zum Beispiel Rechnungen in der Ablage. Trotzdem schließen?',
      };
      const choice = win.isVisible() ? dialog.showMessageBoxSync(win, opts) : dialog.showMessageBoxSync(opts);
      if (choice === 0) e.preventDefault(); else { locking = false; if (softLocked) showLogin(); }
    });
  }

  // ---------- Heizöl-Lager: Reiter aus dem Fenster ziehen ----------
  // Beim Ziehen folgt ein kleines Schild dem Mauszeiger über alle Bildschirme. Losgelassen außerhalb des Fensters
  // öffnet sich das Lager dort ein zweites Mal mit dem gezogenen Reiter (Ziehen erkennt ui/shim.js).
  const REITER = { dashboard: 'Übersicht', purchase: 'Einkauf', sale: 'Verkauf', dispo: 'Disposition', orders: 'Vorbestellungen', ledger: 'Buchungen', settings: 'Einstellungen & Daten' };
  const isRunning = (w) => !!w && !w.isDestroyed();
  let drag = null; // { win, page, sign, timer }

  function dragOutside() {
    const p = screen.getCursorScreenPoint(), b = drag.win.getBounds();
    return p.x < b.x || p.x >= b.x + b.width || p.y < b.y || p.y >= b.y + b.height;
  }

  function dragStart(win, page) {
    dragStop();
    const size = { width: 250, height: 64 };
    const sign = new BrowserWindow({
      ...size, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false,
      alwaysOnTop: true, show: false, title: 'TransOil', webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    sign.setAlwaysOnTop(true, 'screen-saver');
    sign.setIgnoreMouseEvents(true);
    guardNavigation(sign);
    const d = drag = { win, page, sign, timer: null };
    let out = null;
    const follow = () => {
      if (drag !== d) return;
      if (!isRunning(win) || !isRunning(sign)) { dragStop(); return; }
      const p = screen.getCursorScreenPoint();
      sign.setBounds({ x: p.x + 14, y: p.y + 12, ...size });
      if (out === dragOutside()) return;
      out = !out;
      sign.webContents.executeJavaScript('zeige(' + JSON.stringify(REITER[page]) + ',' + out + ')').catch(() => {});
    };
    sign.loadURL(ORIGIN + '/__app/ziehen.html').then(() => {
      if (drag !== d) return;
      out = !dragOutside();
      follow();
      sign.showInactive();
      d.timer = setInterval(follow, 16);
    }).catch(() => {});
  }

  function dragStop() {
    const d = drag;
    drag = null;
    if (!d) return;
    clearInterval(d.timer);
    if (isRunning(d.sign)) d.sign.destroy();
  }

  function dragDrop() {
    if (!drag) return;
    const { win, page } = drag;
    const open = active() && isRunning(win) && dragOutside();
    dragStop();
    if (open) openLager(page, screen.getCursorScreenPoint());
  }

  function openLager(page, point) {
    const last = fenster.saved.lager; // Größe wie beim letzten Mal
    const bounds = atPoint(screen.getDisplayNearestPoint(point), point, last ? last.width : 1280, last ? last.height : 860);
    const win = openAt('lager', {
      width: bounds.width, height: bounds.height, minWidth: 640, minHeight: 480, title: REITER[page] + ' · Heizöl-Lager', icon: ICON,
      backgroundColor: '#000000', ...FRAME, webPreferences: webPrefs(),
    }, false, bounds);
    lagerWins.add(win);
    setupContent(win);
    win.loadURL(ORIGIN + '/heizoel-lager.html?fenster#reiter=' + page);
  }

  const fromLager = (e) => {
    try { return fromContent(e) && active() && new URL(e.senderFrame.url).pathname === '/heizoel-lager.html'; } catch (err) { return false; }
  };
  ipcMain.on('reiter:start', (e, page) => { if (fromLager(e) && Object.hasOwn(REITER, page)) dragStart(BrowserWindow.fromWebContents(e.sender), page); });
  ipcMain.on('reiter:ende', (e, ok) => {
    if (!drag || !isRunning(drag.win) || e.sender !== drag.win.webContents) return;
    if (ok === true) dragDrop(); else dragStop();
  });

  // ---------- Liefernotiz drucken (Vorbestellungen eines Liefertags) ----------
  let noteWin = null;
  const LAGER_KEY = 'transoil-heizoel-v1';
  const isNoteUrl = (url) => typeof url === 'string' && url.startsWith(ORIGIN + '/__app/liefernotiz.html');

  function openNote() {
    if (!active()) return;
    if (noteWin && !noteWin.isDestroyed()) { noteWin.reload(); noteWin.focus(); return; }
    const win = openAt('liefernotiz', {
      width: 1200, height: 920, minWidth: 900, minHeight: 600, title: 'Liefernotiz – TransOil', icon: ICON,
      backgroundColor: '#2a2b30', ...FRAME, webPreferences: webPrefs(),
    });
    noteWin = win;
    guardNavigation(win);
    shortcuts(win);
    win.loadURL(ORIGIN + '/__app/liefernotiz.html');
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

  // ---------- Gespeicherte Kalkulationswerte abgleichen (lib/kalk-abgleich.js) ----------
  const kalk = setupKalk({
    config, ready, kalkModul: () => seiten.modul('kalk.js'),
    getStore: () => store, getData: () => data, contentWindows: () => contentWindows,
  });

  // ---------- THG-Portal: kWh eintragen, für alle gespeichert (lib/thg.js) ----------
  const thg = setupThg({
    config, ipcMain, origin: ORIGIN, active, getStore: () => store, getData: () => data, user: () => currentUser,
    backupDir, melden: (m) => { meldung = m; if (isRunning(mainWin)) mainWin.webContents.send('meldung'); },
    fetch: (url, opts) => netz(net, session.fromPartition(PARTITION)).fetch(url, opts), formularTest: (!app.isPackaged && process.env.TRANSOIL_FORMULAR_TEST) || '',
    formularSekunden: (!app.isPackaged && Number(process.env.TRANSOIL_FORMULAR_SEKUNDEN)) || 0,
  });

  // Kleine Meldung unten rechts im Hauptfenster (ui/shim.js). Bleibt liegen, bis eine Seite sie abholt.
  let meldung = null;
  function backupDir() {
    return (!app.isPackaged && process.env.TRANSOIL_BACKUP_DIR) || path.join(app.getPath('documents'), 'TransOil', 'THG-Backup');
  }
  ipcMain.on('meldung:holen', (e) => {
    const m = fromContent(e) && active() && isRunning(mainWin) && e.sender === mainWin.webContents ? meldung : null;
    if (m) meldung = null;
    e.returnValue = m;
  });

  // Die Startseite misst, ob die Bewegungen flüssig sind (ui/shim.js)
  ipcMain.on('leistung:messung', (e, ms) => {
    if (!fromContent(e) || !active() || !isRunning(mainWin) || e.sender !== mainWin.webContents || !leistung.messung(Number(ms))) return;
    meldung = { ok: true, titel: 'Leichter Modus ist an', text: 'Die Bewegungen haben auf diesem PC geruckelt. Ab der nächsten Seite läuft TransOil ohne sie. Ändern kannst du das im Konto.', knopf: 'konto' };
    mainWin.webContents.send('meldung');
  });

  // ---------- Kleine Updates ohne Neustart (lib/seiten.js) ----------
  /** Neue Seiten gelten sofort für jede Seite, die ab jetzt geöffnet wird. Offene Seiten entscheidet ui/shim.js. */
  function seitenNeu(info) {
    if (steuerung && currentUser) steuerung.pcMelden(currentUser.name);
    seitenInfo = { ...info, nr: ++seitenNr };
    for (const w of contentWindows) if (!w.isDestroyed()) w.webContents.send('seiten:neu', seitenInfo);
  }
  let seitenInfo = null, seitenNr = 0;
  ipcMain.on('seiten:holen', (e) => {
    const m = fromContent(e) && active() && isRunning(mainWin) && e.sender === mainWin.webContents ? seitenInfo : null;
    if (m) seitenInfo = null;
    e.returnValue = m;
  });

  // ---------- Pause und Update-Pflicht aus dem Terminal Dev (lib/steuerung.js) ----------
  const PAUSE_FRIST = (!app.isPackaged && Number(process.env.TRANSOIL_PAUSE_FRIST)) || 60000; // so lange darf man bei einer Pause noch fertig tippen
  let pauseTimer = null;
  const steuerung = setupSteuerung({
    keys: steuerKeys(),
    dir: app.getPath('userData'), version, getStore: () => store,
    onSchau: () => { checkUpdates().catch(() => {}); },
    updateDa: async () => (updater && updater.configured() ? (await checkUpdates()).latest : null),
    onChange: steuerungNeu,
    // Nur das installierte Programm trägt sich in die Aufgabenplanung ein
    onStill: (an) => { if (app.isPackaged && process.platform === 'win32') (an ? hintergrund.aufgabeAn(process.execPath) : hintergrund.aufgabeAus()).catch(() => {}); },
  });

  /** Was sperrt gerade die Anmeldung? Pause geht vor Update-Pflicht. */
  function sperre() {
    const s = steuerung.status();
    if (s.pause) return { art: 'pause', bis: s.pause.bis, text: s.pause.text };
    // Nach einer kurzen Pausen-Sperre erst weiterarbeiten lassen (offene Rechnungen in der Ablage gingen sonst verloren)
    if (s.pflicht && (!softLocked || lockedByPause || Date.now() - lockedAt > 4 * 3600e3)) return { art: 'pflicht', version: s.pflicht.version, size: s.pflicht.size, date: s.pflicht.date };
    return null;
  }

  function frei() {
    const s = sperre();
    if (s) throw new Error(s.art === 'pause' ? 'TransOil ist gerade in Pause.' : 'Bitte zuerst das Update installieren.');
  }

  function steuerungNeu(s) {
    if (loginWin && !loginWin.isDestroyed()) loginWin.webContents.send('auth:sperre');
    if (!s.pause) { clearTimeout(pauseTimer); pauseTimer = null; return; }
    if (softLocked) lockedByPause = true;
    if (!active() || pauseTimer) return;
    const sek = Math.round(PAUSE_FRIST / 1000);
    meldung = { ok: true, pause: true, titel: 'TransOil geht in ' + sek + ' Sekunden in Pause', text: (s.pause.text ? s.pause.text + ' ' : '') + 'Offenes bleibt erhalten.' };
    if (isRunning(mainWin)) mainWin.webContents.send('meldung');
    pauseTimer = setTimeout(() => { pauseTimer = null; if (steuerung.status().pause) softLock(); }, PAUSE_FRIST);
  }

  // ---------- Sperren ----------
  /** Pause: Fenster nur verstecken und nach Passwort oder Windows Hello fragen. Offene Arbeit bleibt erhalten. */
  function softLock() {
    if (!active() || locking || installing) return;
    softLocked = true;
    lockedAt = Date.now();
    lockedByPause = !!steuerung.status().pause;
    dragStop();
    fenster.flush();
    try { data.flush(); } catch (e) { if (data.onError) data.onError(e); }
    for (const w of [kontoWin, updateWin, newsWin]) if (w && !w.isDestroyed()) w.destroy();
    hiddenWins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible()).map((w) => ({ w, min: w.isMinimized() }));
    for (const { w } of hiddenWins) w.hide();
    showLogin();
  }

  function softUnlock() {
    softLocked = false;
    for (const { w, min } of hiddenWins) if (!w.isDestroyed()) { if (min) w.minimize(); else w.show(); }
    hiddenWins = [];
    if (mainWin && !mainWin.isDestroyed() && !mainWin.isMinimized()) mainWin.focus();
  }

  /** Ein anderer Nutzer meldet sich an einem gesperrten Programm an: vorherige Fenster schließen. */
  function dropSession() {
    locking = true;
    softLocked = false;
    hiddenWins = [];
    mainWin = null;
    for (const w of BrowserWindow.getAllWindows()) if (w !== loginWin && !w.isDestroyed()) w.destroy();
    endSession();
    locking = false;
  }

  function endSession() {
    if (data) data.lock();
    for (const s of [sess, waiting]) if (s) for (const k of [s.priv, s.recPriv]) if (k) k.fill(0);
    sess = null;
    waiting = null;
    currentUser = null;
    pendingLegacy = false;
  }

  function watchIdle() {
    const limit = Math.max(1, Number(config.lockMinutes) || 10) * 60;
    setInterval(() => { try { if (active() && powerMonitor.getSystemIdleTime() >= limit) softLock(); } catch (e) { /* egal */ } }, 15000);
    powerMonitor.on('lock-screen', softLock);
    powerMonitor.on('suspend', softLock);
  }

  function lock() {
    if (!active() || locking) return;
    locking = true;
    dragStop();
    fenster.flush();
    if (kontoWin && !kontoWin.isDestroyed()) kontoWin.destroy();
    if (updateWin && !updateWin.isDestroyed() && !installing) updateWin.destroy();
    if (newsWin && !newsWin.isDestroyed()) newsWin.destroy();
    if (noteWin && !noteWin.isDestroyed()) noteWin.destroy();
    const others = [...contentWindows].filter((w) => w !== mainWin);
    if (others.length) others.forEach((w) => w.close()); else continueLock();
  }

  function continueLock() {
    if (!locking) return;
    const others = [...contentWindows].filter((w) => w !== mainWin && !w.isDestroyed());
    if (others.length) return;
    const m = mainWin;
    mainWin = null;
    endSession();
    showLogin();
    if (m && !m.isDestroyed()) m.destroy();
    locking = false;
  }

  function about() {
    dialog.showMessageBox(mainWin || undefined, {
      type: 'info', title: 'Über TransOil', message: 'TransOil Desktop ' + version(),
      detail: 'Angemeldet: ' + (currentUser ? currentUser.fullName + ' (' + currentUser.name + ')' : '–') +
        '\nDaten verschlüsselt gespeichert (AES-256-GCM) in:\n' + DATA_DIR,
    });
  }

  // Kein Windows-Menü mehr: die Funktionen liegen als Symbole oben rechts in der Seite (ui/shim.js),
  // dazu Tastenkürzel.
  const PAGES = { 1: 'dieselkalkulation.html', 2: 'heizoel.html', 3: 'heizoel-lager.html', 4: 'thg.html', 5: 'bitumen.html' };
  function go(page) {
    if (mainWin) { mainWin.loadURL(ORIGIN + '/' + page); mainWin.show(); mainWin.focus(); }
  }

  function uiAction(action, win) {
    switch (action) {
      case 'ablage': return openAblage();
      case 'konto': return openKonto('konto', win);
      case 'update': return openUpdate(win);
      case 'liefernotiz': return openNote();
      case 'sicherheit': return openKonto('sicherheit', win);
      case 'lock': return lock();
      case 'thg-backup': if (currentUser && currentUser.key === config.thg.backup.user) shell.openPath(backupDir()); return undefined;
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
    if (!isAppUrl(url) || !active()) return;
    uiAction(String(action), BrowserWindow.fromWebContents(e.sender));
  });

  // ---------- Speicher (statt localStorage) ----------
  const fromContent = (e) => isContentUrl(e.senderFrame && e.senderFrame.url);

  ipcMain.on('store:load', (e) => { e.returnValue = fromContent(e) && ready() ? data.getAll() : {}; });
  const maySet = (e, k, v) => fromContent(e) && ready() && typeof k === 'string' && typeof v === 'string' && v.length <= MAX_VALUE && !kalk.isProtected(k);
  const stored = (k) => { const all = data.getAll(); return Object.hasOwn(all, k) ? all[k] : null; };
  /** Speichern und den anderen offenen Fenstern den neuen Wert geben */
  function put(e, k, v) {
    const same = stored(k) === v;
    data.set(k, v);
    if (same) return;
    for (const w of contentWindows) if (!w.isDestroyed() && w.webContents !== e.sender) w.webContents.send('store:changed', k, v);
  }
  ipcMain.on('store:set', (e, k, v) => { if (maySet(e, k, v)) put(e, k, v); });
  // Lager-Daten: immer den neuesten Stand lesen und nur schreiben, wenn inzwischen kein anderes Fenster gespeichert hat
  ipcMain.on('store:get', (e, k) => { e.returnValue = fromContent(e) && ready() && typeof k === 'string' ? { v: stored(k) } : null; });
  ipcMain.on('store:swap', (e, k, before, v) => {
    if (!maySet(e, k, v)) { e.returnValue = 'nein'; return; }
    const now = stored(k);
    if (now !== null && now !== before) { e.returnValue = 'veraltet'; return; }
    put(e, k, v);
    e.returnValue = 'ok';
  });
  ipcMain.on('store:remove', (e, k) => { if (fromContent(e) && ready() && typeof k === 'string' && !kalk.isProtected(k)) data.remove(k); });
  ipcMain.on('store:clear', (e) => { if (fromContent(e) && ready()) kalk.keep(() => data.clear()); });
  // Angemeldeter Nutzer (für den Namen auf Rechnungen)
  // Aufbau-Animation: nur beim Wechsel von der Startseite in einen Bereich, je Bereich einmal pro Programmstart
  const ANIM_PAGES = /^\/(dieselkalkulation|benzin|bitumen|heizoel|heizoel-lager|thg)\.html$/;
  // Achtung: Electron antwortet beim ersten Setzen von returnValue – daher nur einmal setzen.
  ipcMain.on('anim:should', (e) => {
    let ok = false;
    try {
      const st = fromContent(e) && ready() && !lagerWins.has(BrowserWindow.fromWebContents(e.sender)) ? navState.get(e.sender.id) : null;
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
  let ersteBefehle = Promise.resolve();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const str = (v) => (typeof v === 'string' ? v : '');

  function handle(name, fn) {
    ipcMain.handle('auth:' + name, async (e, ...args) => {
      const u = e.senderFrame && e.senderFrame.url;
      if (!isAuthUrl(u) || isNoteUrl(u)) return { ok: false, error: 'Nicht erlaubt.' };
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
    kalk.start();
    thg.start();
    maybeShowNews();
    // Bis Nr. 24 gab es eine tägliche Sicherung: ihre Einstellungen samt Schlüssel nicht weiter aufheben
    if (data.intern.backup) data.setIntern('backup', undefined);
    closeLogin(e);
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
          data.importAll(lv.getAll());
          lv.lock();
          const d = new Date().toISOString().slice(0, 10);
          try { fs.renameSync(LEGACY_DIR, LEGACY_DIR + '-uebernommen-' + d); } catch (e) { /* egal */ }
          return true;
        } catch (e) { /* nächster Versuch */ }
      }
    }
    return false;
  }

  const locked = (e) => ['no-access', 'broken'].includes(e.code);

  /** Nach geprüftem Passwort: Daten öffnen und Programm zeigen. */
  async function finishLogin(e, s, secretsToTry) {
    frei(); // eine Pause kann auch während der Anmeldung begonnen haben
    if (softLocked) {
      if (currentUser && s.user.key === currentUser.key) { sess = { ...sess, ...s }; currentUser = s.user; afterUnlock(e, s); return { ok: true }; }
      const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender), {
        type: 'question', buttons: ['Nutzer wechseln', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true, title: 'TransOil',
        message: currentUser.fullName + ' ist an diesem PC noch angemeldet.',
        detail: 'Buchungen sind gespeichert. Nicht Gespeichertes, zum Beispiel Rechnungen in der Ablage, geht beim Wechseln verloren.',
      });
      if (r.response !== 0) return { ok: false, error: 'Abgebrochen.' };
      dropSession();
    }
    try { data.open({ key: s.user.key, priv: s.priv, recPriv: s.recPriv }, s.offline ? null : s); } catch (err) {
      if (!locked(err)) throw new Error('Die Daten auf diesem PC konnten nicht geöffnet werden: ' + err.message);
      waiting = s;
      return { ok: true, need: err.code === 'broken' ? 'restore' : 'grant', error: err.message };
    }
    return opened(e, s, secretsToTry);
  }

  async function opened(e, s, secretsToTry) {
    waiting = null;
    sess = s;
    currentUser = s.user;
    steuerung.pcMelden(s.user.name);
    if (!s.offline) data.remember(s.record);
    writeJson(LAST_FILE, { user: s.user.name });
    dropOldHello();
    pendingLegacy = !(await tryLegacy(secretsToTry || []));
    if (pendingLegacy) return { ok: true, legacy: true };
    enterApp(e);
    return { ok: true };
  }

  function afterUnlock(e, s) {
    if (!s.offline) { data.syncAccess(s); data.remember(s.record); }
    softUnlock();
    closeLogin(e);
  }

  function closeLogin(e) {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && w === loginWin) { loginWin = null; w.close(); }
  }

  // Windows Hello aus Version 2.1 war nur eine Prüfung ohne Schlüssel: muss neu eingeschaltet werden
  function dropOldHello() {
    const old = readJson(OLD_HELLO_FILE);
    if (!old) return;
    try { fs.unlinkSync(OLD_HELLO_FILE); } catch (e) { /* egal */ }
    if (old.accountId) hello.remove(old.accountId);
  }

  /** Mit Internet anmelden; ist der Speicher nicht erreichbar, mit dem gemerkten Eintrag dieses PCs. */
  async function withOffline(name, online, offline) {
    try { return await online(); } catch (err) {
      if (err.code !== 'offline') throw err;
      let c = null;
      try { c = data.remembered(nameKey(name)); } catch (e) { /* Schlüsselbund nicht lesbar */ }
      const age = c ? Date.now() - c.at : Infinity;
      if (!(age >= 0 && age < config.offlineDays * 86400000)) throw err;
      return offline(c.record);
    }
  }

  handle('status', async () => {
    // Beim Start kurz auf die Befehle aus dem Terminal Dev warten, ohne Internet geht es gleich weiter
    await Promise.race([ersteBefehle, sleep(4000)]);
    const h = data.hello();
    const last = readJson(LAST_FILE);
    return {
      ok: true,
      configured: store.configured(),
      lastUser: softLocked ? currentUser.name : (last && last.user ? last.user : ''),
      paused: softLocked,
      sperre: active() ? null : sperre(),
      loggedIn: active(),
      user: active() ? currentUser.name : '',
      fullName: active() ? currentUser.fullName : '',
      legacyPending: pendingLegacy,
      helloAvailable: hello.available(),
      helloUser: h ? h.name : '',
      minLength: config.minPasswordLength,
      lockMinutes: config.lockMinutes,
      version: version(),
      dataDir: active() ? DATA_DIR : '',
      leistung: leistung.status(),
    };
  });

  const wrongCounts = async (fn) => {
    await throttle();
    try { const r = await fn(); failed = 0; return r; } catch (err) { if (err.code === 'wrong') failed++; throw err; }
  };

  handle('login', async (e, name, pw) => {
    frei();
    const s = await wrongCounts(() => withOffline(str(name), () => store.login(str(name), str(pw)), (rec) => offlineLogin(rec, str(pw))));
    return finishLogin(e, s, [str(pw)]);
  });

  handle('createUser', async (e, name, fullName, pw, approval) => {
    checkNewPassword(str(pw));
    await wrongCounts(() => store.approve(str(approval)));
    const u = await store.addUser(str(name), str(fullName), str(pw));
    return { ok: true, name: u.name };
  });

  handle('recover', async (e, name, fallback, newPw) => {
    frei();
    checkNewPassword(str(newPw));
    const s = await wrongCounts(() => store.recover(str(name), str(fallback), str(newPw)));
    return finishLogin(e, s, [str(fallback)]);
  });

  // Neuer Login an einem PC, der schon Daten hat: einmal mit dem Notfall-Passwort oder einem Login freischalten,
  // der hier schon Zugang hat.
  handle('grant', async (e, name, secret) => {
    frei();
    if (!waiting) throw new Error('Nicht erlaubt.');
    const w = waiting;
    if (w.offline) throw new Error('Zum Freischalten ist Internet nötig.');
    const creds = await wrongCounts(async () => {
      if (!str(name).trim()) return { recPriv: await store.recoveryKey(await store.load(), str(secret)) };
      const o = await store.login(str(name), str(secret));
      return { key: o.user.key, priv: o.priv };
    });
    data.open(creds, w);
    return opened(e, w, []);
  });

  handle('cancelWaiting', async () => { if (waiting) endSession(); return { ok: true }; });

  // Daten auf diesem PC nicht lesbar: leer neu anfangen. Die unlesbaren Dateien bleiben in einem eigenen Ordner liegen.
  handle('startEmpty', async (e) => {
    frei();
    if (!waiting) throw new Error('Nicht erlaubt.');
    if (waiting.offline) throw new Error('Dafür ist Internet nötig.');
    const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender), {
      type: 'warning', buttons: ['Leer neu anfangen', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true, title: 'TransOil',
      message: 'Leer neu anfangen?', detail: 'TransOil startet dann ohne Buchungen. Die unlesbaren Dateien werden nicht gelöscht, sondern in einen eigenen Ordner verschoben.',
    });
    if (r.response !== 0) return { ok: false, error: '' };
    if (fs.existsSync(DATA_DIR)) data.setAside();
    const w = waiting;
    data.open({ key: w.user.key, priv: w.priv }, w);
    return opened(e, w, []);
  });

  // ---------- Sicherheit: Notfall- und Genehmigungspasswort ----------
  handle('securityStatus', async () => {
    if (!active()) throw new Error('Gesperrt.');
    try { return { ok: true, online: true, ...(await store.status()) }; } catch (err) { return { ok: true, online: false }; }
  });

  handle('setApproval', async (e, recovery, pw) => {
    if (!active()) throw new Error('Gesperrt.');
    checkNewPassword(str(pw));
    await wrongCounts(() => store.setApproval(str(recovery), str(pw)));
    return { ok: true };
  });

  handle('setRecovery', async (e, oldPw, pw) => {
    if (!active()) throw new Error('Gesperrt.');
    checkNewPassword(str(pw));
    if (str(pw) === str(oldPw)) throw new Error('Das neue Notfall-Passwort muss anders sein als das bisherige.');
    const pub = await wrongCounts(() => store.setRecovery(str(oldPw), str(pw)));
    sess.recoveryPub = pub;
    data.syncAccess(sess);
    return { ok: true };
  });

  handle('legacyImport', async (e, secret) => {
    frei();
    if (!currentUser || !pendingLegacy) throw new Error('Nicht erlaubt.');
    await throttle();
    if (!(await tryLegacy([str(secret)]))) { failed++; throw new Error('Passwort passt nicht zu den alten Daten.'); }
    failed = 0;
    pendingLegacy = false;
    enterApp(e);
    return { ok: true };
  });

  handle('legacySkip', async (e) => {
    frei();
    if (!currentUser || !pendingLegacy) throw new Error('Nicht erlaubt.');
    pendingLegacy = false;
    enterApp(e);
    return { ok: true };
  });

  handle('changePassword', async (e, oldPw, newPw) => {
    if (!active()) throw new Error('Gesperrt.');
    checkNewPassword(str(newPw));
    const s = await wrongCounts(() => store.changePassword(currentUser.name, str(oldPw), str(newPw)));
    sess = s;
    data.syncAccess(s);
    data.remember(s.record);
    return { ok: true };
  });

  handle('helloLogin', async (e) => {
    frei();
    const h = data.hello();
    if (!h) throw new Error('Windows Hello ist nicht eingerichtet.');
    let priv;
    try { priv = await hello.unlock(h); } catch (err) { throw new Error(hello.friendlyError(err)); }
    const s = await withOffline(h.name, () => store.loginWithKey(h.name, priv), (rec) => ({ user: { key: rec.key, name: rec.name, fullName: rec.fullName }, priv, record: rec, offline: true }));
    failed = 0;
    return finishLogin(e, s, []);
  });

  handle('helloEnable', async () => {
    if (!active()) throw new Error('Gesperrt.');
    const old = data.hello();
    let slot;
    try { slot = await hello.enroll('TransOil-Desktop-' + crypto.randomBytes(6).toString('hex'), sess.priv); } catch (err) { throw new Error(hello.friendlyError(err)); }
    data.setHello({ ...slot, userKey: currentUser.key, name: currentUser.name });
    if (old && old.accountId) await hello.remove(old.accountId);
    return { ok: true };
  });

  handle('helloDisable', async () => {
    if (!active()) throw new Error('Gesperrt.');
    const old = data.hello();
    data.setHello(null);
    if (old && old.accountId) await hello.remove(old.accountId);
    return { ok: true };
  });

  // Leicht, voll oder automatisch. Offene Seiten behalten ihre Eingaben und wechseln beim nächsten Öffnen, die Startseite sofort.
  handle('setLeistung', async (e, wahl) => {
    if (!active()) throw new Error('Gesperrt.');
    const vorher = leistung.leicht;
    leistung.waehlen(str(wahl));
    if (leistung.leicht !== vorher && isRunning(mainWin) && new URL(mainWin.webContents.getURL()).pathname === '/index.html') mainWin.webContents.reload();
    return { ok: true, leistung: leistung.status() };
  });

  handle('close', async (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && (w === kontoWin || w === newsWin || (w === updateWin && !installing))) w.close();
    return { ok: true };
  });

  handle('news', async () => {
    if (!active()) throw new Error('Gesperrt.');
    return { ok: true, version: version(), entries: newsToShow };
  });

  handle('updateCheck', async () => {
    if (!active()) throw new Error('Gesperrt.');
    if (!updater.configured()) return { ok: true, configured: false, current: version(), latest: null };
    const r = await checkUpdates();
    return { ok: true, configured: true, current: r.current, latest: r.latest && { version: r.latest.version, size: r.latest.size, date: r.latest.date } };
  });

  handle('updateInstall', async (e) => {
    // Auch vor der Anmeldung erlaubt, wenn das Terminal Dev das Update für diesen PC verlangt
    const verlangt = sperre();
    if (!active() && !(verlangt && verlangt.art === 'pflicht')) throw new Error('Gesperrt.');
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
    const w = softLocked ? loginWin : (mainWin || loginWin);
    if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
  });

  app.on('window-all-closed', () => { if (!locking) app.quit(); });
  app.on('before-quit', () => {
    dragStop();
    fenster.flush(); if (data) { try { data.flush(); } catch (e) { /* schon gemeldet */ } } });
  app.on('will-quit', () => { try { endSession(); } catch (e) { /* schon gemeldet */ } });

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
      encrypt: (buf) => {
        // Ohne Windows-Schutz lieber gar nicht speichern als ungeschützt
        if (!safeStorage.isEncryptionAvailable()) throw new Error('Der Windows-Datenschutz (DPAPI) ist nicht verfügbar.');
        return safeStorage.encryptString(buf.toString('base64'));
      },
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
    const n = netz(net, ses);
    store = loginStore(sec, n);
    updater = programmUpdater(sec, n, 'TransOil-Update');
    let bau = {};
    try { bau = JSON.parse(fs.readFileSync(path.join(__dirname, 'bau.json'), 'utf8')); } catch (e) { /* beim Entwickeln */ }
    seiten = new Seiten({
      dir: path.join(app.getPath('userData'), 'seiten'), web: WEB_DIR, version: app.getVersion(), publicKey: sec.updateKey, updater, neu: seitenNeu,
      programm: (!app.isPackaged && process.env.TRANSOIL_PROGRAMM) || bau.programm || '',
    });
    updater.current = seiten.stand;
    updater.cleanup();
    checkUpdates().catch(() => {}); // kleine Updates gelten so schon ab der ersten Seite
    ersteBefehle = steuerung.holen().then(() => { steuerung.pcMelden(''); }).catch(() => {});
    steuerung.start((!app.isPackaged && Number(process.env.TRANSOIL_STEUER_SEKUNDEN)) || config.steuerung.syncSeconds);
    registerProtocol(ses);
    ses.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
    Menu.setApplicationMenu(null);
    watchIdle();
    showLogin();
  });
}
