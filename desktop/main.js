'use strict';
// TransOil Desktop – Hauptprozess (Electron)
const { app, BrowserWindow, Menu, ipcMain, protocol, session, shell, dialog, safeStorage, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const config = require('./config');
const { Vault } = require('./lib/vault');
const hello = require('./lib/hello');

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
if (process.env.TRANSOIL_USER_DATA) app.setPath('userData', process.env.TRANSOIL_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  const DATA_DIR = path.join(app.getPath('userData'), 'tresor');
  let vault = null;
  let loginWin = null;
  let kontoWin = null;
  let mainWin = null;
  let ablageWin = null;
  let locking = false;
  const contentWindows = new Set();
  const pending = { mustSetPassword: false, recoveryCode: null };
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
      if (base === WEB_DIR && ext === '.html' && !(vault && vault.isUnlocked() && !pending.mustSetPassword)) {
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
      width: 480, height: 680, resizable: false, maximizable: false, fullscreenable: false,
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
    if (!vault || !vault.isUnlocked()) return;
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

  // ---------- Sperren ----------
  function lock() {
    if (!vault || !vault.isUnlocked() || locking) return;
    locking = true;
    if (kontoWin && !kontoWin.isDestroyed()) kontoWin.destroy();
    const others = [...contentWindows].filter((w) => w !== mainWin);
    if (others.length) others.forEach((w) => w.close()); else continueLock();
  }

  function continueLock() {
    if (!locking) return;
    const others = [...contentWindows].filter((w) => w !== mainWin && !w.isDestroyed());
    if (others.length) return;
    const m = mainWin;
    mainWin = null;
    vault.lock();
    pending.mustSetPassword = false;
    pending.recoveryCode = null;
    showLogin();
    if (m && !m.isDestroyed()) m.destroy();
    locking = false;
  }

  // ---------- Sicherung ----------
  async function backup() {
    if (!vault || !vault.isUnlocked()) return;
    vault.flush();
    const r = await dialog.showOpenDialog(mainWin, {
      title: 'Ordner für die verschlüsselte Sicherung wählen', properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return;
    const d = new Date();
    const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const target = path.join(r.filePaths[0], 'TransOil-Sicherung-' + stamp);
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(vault.accountFile, path.join(target, 'konto.json'));
    if (fs.existsSync(vault.dataFile)) fs.copyFileSync(vault.dataFile, path.join(target, 'daten.enc'));
    fs.writeFileSync(path.join(target, 'LIESMICH.txt'),
      'Verschlüsselte Sicherung von TransOil (' + stamp + ').\r\n\r\n' +
      'Wiederherstellen: TransOil beenden, beide Dateien (konto.json, daten.enc) in den Ordner\r\n' +
      DATA_DIR + '\r\nkopieren und TransOil neu starten. Anmeldung mit dem Passwort, das zum Zeitpunkt der Sicherung galt.\r\n');
    dialog.showMessageBox(mainWin, { type: 'info', title: 'TransOil', message: 'Sicherung gespeichert.', detail: target });
  }

  function about() {
    dialog.showMessageBox(mainWin || undefined, {
      type: 'info', title: 'Über TransOil', message: 'TransOil Desktop ' + app.getVersion(),
      detail: 'Angemeldet: ' + (vault && vault.userName() ? vault.userName() : '–') +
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
    if (!isAppUrl(url) || !vault || !vault.isUnlocked() || pending.mustSetPassword) return;
    uiAction(String(action), BrowserWindow.fromWebContents(e.sender));
  });

  // ---------- Speicher (statt localStorage) ----------
  const fromContent = (e) => isContentUrl(e.senderFrame && e.senderFrame.url);
  const ready = () => vault && vault.isUnlocked() && !pending.mustSetPassword;

  ipcMain.on('store:load', (e) => { e.returnValue = fromContent(e) && ready() ? vault.getAll() : {}; });
  ipcMain.on('store:set', (e, k, v) => {
    if (fromContent(e) && ready() && typeof k === 'string' && typeof v === 'string' && v.length <= MAX_VALUE) vault.set(k, v);
  });
  ipcMain.on('store:remove', (e, k) => { if (fromContent(e) && ready() && typeof k === 'string') vault.remove(k); });
  ipcMain.on('store:clear', (e) => { if (fromContent(e) && ready()) vault.clear(); });

  // ---------- Anmeldung ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const str = (v) => (typeof v === 'string' ? v : '');

  function handle(name, fn) {
    ipcMain.handle('auth:' + name, async (e, ...args) => {
      if (!isAuthUrl(e.senderFrame && e.senderFrame.url)) return { ok: false, error: 'Nicht erlaubt.' };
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
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && w === loginWin) { loginWin = null; w.close(); }
  }

  handle('status', async (e) => ({
    ok: true,
    exists: vault.exists(),
    user: vault.userName(),
    unlocked: vault.isUnlocked(),
    mustSetPassword: pending.mustSetPassword,
    recoveryCode: pending.recoveryCode,
    recoveryType: config.recovery.type,
    helloAvailable: hello.available(),
    helloEnrolled: !!vault.helloInfo(),
    minLength: config.minPasswordLength,
    version: app.getVersion(),
    dataDir: vault.isUnlocked() ? DATA_DIR : '',
  }));

  handle('setup', async (e, user, pw) => {
    user = str(user).trim(); pw = str(pw);
    if (vault.exists()) throw new Error('Auf diesem PC ist bereits ein Konto eingerichtet.');
    if (!user) throw new Error('Bitte einen Namen eingeben.');
    checkNewPassword(pw);
    const r = await vault.create(user, pw);
    pending.recoveryCode = r.recoveryCode;
    return { ok: true, recoveryCode: r.recoveryCode, helloAvailable: hello.available() };
  });

  handle('login', async (e, pw) => {
    await throttle();
    try { await vault.unlockWithPassword(str(pw)); } catch (err) {
      failed++;
      throw new Error('Passwort falsch.');
    }
    failed = 0;
    const code = await vault.syncRecoveryType();
    if (code) { pending.recoveryCode = code; return { ok: true, recoveryCode: code }; }
    enterApp(e);
    return { ok: true };
  });

  handle('recover', async (e, secret) => {
    await throttle();
    try { await vault.unlockWithRecovery(str(secret)); } catch (err) {
      failed++;
      throw new Error(config.recovery.type === 'code' ? 'Wiederherstellungscode falsch.' : 'Notfall-Passwort falsch.');
    }
    failed = 0;
    pending.mustSetPassword = true;
    return { ok: true };
  });

  handle('setNewPassword', async (e, pw) => {
    pw = str(pw);
    if (!vault.isUnlocked() || !pending.mustSetPassword) throw new Error('Nicht erlaubt.');
    checkNewPassword(pw);
    await vault.setPassword(pw);
    pending.mustSetPassword = false;
    // Ein benutzter Wiederherstellungscode wird ersetzt.
    if (config.recovery.type === 'code') {
      pending.recoveryCode = await vault.renewRecovery();
      return { ok: true, recoveryCode: pending.recoveryCode };
    }
    await vault.syncRecoveryType();
    enterApp(e);
    return { ok: true };
  });

  handle('changePassword', async (e, oldPw, newPw) => {
    if (!ready()) throw new Error('Gesperrt.');
    await throttle();
    if (!(await vault.verifyPassword(str(oldPw)))) { failed++; throw new Error('Bisheriges Passwort falsch.'); }
    failed = 0;
    checkNewPassword(str(newPw));
    await vault.setPassword(str(newPw));
    return { ok: true };
  });

  handle('renewRecovery', async (e, pw) => {
    if (!ready()) throw new Error('Gesperrt.');
    if (config.recovery.type !== 'code') throw new Error('Nicht verfügbar.');
    await throttle();
    if (!(await vault.verifyPassword(str(pw)))) { failed++; throw new Error('Passwort falsch.'); }
    failed = 0;
    return { ok: true, recoveryCode: await vault.renewRecovery() };
  });

  handle('helloLogin', async (e) => {
    try { await hello.unlock(vault, safeStorage); } catch (err) { throw new Error(hello.friendlyError(err)); }
    failed = 0;
    enterApp(e);
    return { ok: true };
  });

  handle('helloEnable', async () => {
    if (!vault.isUnlocked()) throw new Error('Gesperrt.');
    try { await hello.enroll(vault, safeStorage); } catch (err) { throw new Error(hello.friendlyError(err)); }
    return { ok: true };
  });

  handle('helloDisable', async () => {
    if (!vault.isUnlocked()) throw new Error('Gesperrt.');
    await hello.disable(vault);
    return { ok: true };
  });

  handle('finish', async (e) => {
    if (!vault.isUnlocked() || pending.mustSetPassword) throw new Error('Nicht erlaubt.');
    pending.recoveryCode = null;
    enterApp(e);
    return { ok: true };
  });

  handle('close', async (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && w === kontoWin) w.close();
    return { ok: true };
  });

  // ---------- Start ----------
  app.on('second-instance', () => {
    const w = mainWin || loginWin;
    if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
  });

  app.on('window-all-closed', () => { if (!locking) app.quit(); });
  app.on('before-quit', () => { if (vault) vault.flush(); });
  app.on('will-quit', () => { if (vault) vault.lock(); });

  app.on('web-contents-created', (ev, wc) => {
    wc.on('will-attach-webview', (e) => e.preventDefault());
  });

  app.whenReady().then(() => {
    try {
      vault = new Vault(DATA_DIR, { recovery: config.recovery });
    } catch (err) {
      dialog.showErrorBox('TransOil', 'Die Kontodaten konnten nicht gelesen werden.\n\n' + err.message + '\n\nOrdner: ' + DATA_DIR);
      app.quit();
      return;
    }
    const ses = session.fromPartition(PARTITION);
    registerProtocol(ses);
    ses.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
    Menu.setApplicationMenu(null);
    showLogin();
  });
}
