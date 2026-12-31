'use strict';
// TransOil Terminal Dev – Hauptprozess. Eigenes Programm nur für den Entwickler-PC.
const { app, BrowserWindow, Menu, ipcMain, protocol, session, shell, safeStorage, clipboard, powerMonitor, screen, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Quelle } = require('./lib/quelle');
const { Steuern, rueckstand } = require('./lib/steuern');
const U = require('./lib/uebertragen');
const Hoch = require('./lib/hochladen');
const S = require('./gemeinsam/steuerung');
const F = require('./gemeinsam/freigabe');
const { scrypt } = require('./gemeinsam/vault');
const { Updater, compareVersions } = require('./gemeinsam/updater');
const Fassung = require('./lib/fassung');

const DEV = !app.isPackaged;
const HAUPT = { owner: 'Nonoglobal', repo: 'ATLAS', branch: 'main', speicher: 'TransOil-Speicher', kanal: 'desktop-update' };
const ORIGIN = 'app://terminal';
const FERTIG = path.join(__dirname, 'fertig');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2' };
// Bildschirmsperre beim Öffnen. Was wirklich etwas auslöst (GitHub-Zugang, Schlüssel), schützt Windows (DPAPI) auf diesem PC.
const SPERRE = { salt: 'transoil-terminal-dev', hash: 'MhjPpF8PtMYoumOvJcSMeka1bsPhsAtlOH551P5Y68k=' };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.setAppUserModelId('at.transoil.terminaldev');
app.commandLine.appendSwitch('lang', 'de-AT');
if (DEV && process.env.TERMINAL_USER_DATA) app.setPath('userData', process.env.TERMINAL_USER_DATA);
const DIR = path.join(app.getPath('userData'), 'terminal');
if (!app.requestSingleInstanceLock() || Fassung.geradeDran(DIR, app.getVersion())) app.quit(); else start();

function start() {
  fs.mkdirSync(DIR, { recursive: true });
  const datei = (n) => path.join(DIR, n);
  const lesen = (n, ersatz) => { try { return JSON.parse(fs.readFileSync(datei(n), 'utf8')); } catch (e) { return ersatz; } };
  const schreiben = (n, o) => { const f = datei(n); fs.writeFileSync(f + '.neu', JSON.stringify(o)); fs.renameSync(f + '.neu', f); };

  // ---------- Geheimes (GitHub-Zugang, Schlüssel): nur verschlüsselt mit dem Windows-Konto ----------
  let geheim = null;
  const tresor = () => {
    if (geheim) return geheim;
    try { geheim = JSON.parse(safeStorage.decryptString(fs.readFileSync(datei('geheim.enc')))); } catch (e) { geheim = {}; }
    return geheim;
  };
  function tresorSetzen(aenderung) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Der Windows-Datenschutz ist nicht verfügbar. Es wurde nichts gespeichert.');
    const neu = { ...tresor(), ...aenderung };
    fs.writeFileSync(datei('geheim.enc.neu'), safeStorage.encryptString(JSON.stringify(neu)));
    fs.renameSync(datei('geheim.enc.neu'), datei('geheim.enc'));
    geheim = neu;
  }

  let win = null, offen = false, falsch = 0;
  const karte = JSON.parse(fs.readFileSync(path.join(__dirname, 'fertig', 'karte.json'), 'utf8'));
  const quelle = new Quelle({ ...HAUPT, dir: datei('speicher'), token: () => tresor().token || '',
    ...(DEV && process.env.TERMINAL_API ? { apiBase: process.env.TERMINAL_API, rawBase: process.env.TERMINAL_API + '/raw' } : {}),
    fetch: (url, o) => session.defaultSession.fetch(url, { ...o, cache: 'no-store', credentials: 'omit' }) });
  const steuern = new Steuern({ quelle, speicher: HAUPT.speicher, kanal: HAUPT.kanal, geheim: () => tresor().schluessel || null });
  const senden = (k, ...a) => { if (win && !win.isDestroyed() && offen) win.webContents.send(k, ...a); };

  // ---------- Stand laden und von selbst aktuell halten ----------
  let stand = null, laeuft = null, fehler = '', timer = null;
  function laden() {
    if (laeuft) return laeuft;
    laeuft = (async () => {
      try {
        const neu = await quelle.laden(karte, (t) => senden('laden', t));
        fehler = '';
        // Mit Verbindung zählt, was wirklich veröffentlicht ist, nicht nur, was fertig gebaut wurde
        neu.warten = [];
        if (tresor().token) {
          try {
            const l = await steuern.warteliste(), frei = F.freigegeben(l), nach = new Map(neu.verlauf.map((v) => [v.version, v]));
            if (frei) {
              neu.warten = l.map((v) => { const x = nach.get(v.version); return { version: v.version, setup: v.setup, seiten: v.seiten, klein: F.gehtKlein(v, l), am: v.am, groesse: v.groesse, paket: v.klein || 0, titel: x ? x.titel : '', blasen: x ? [...x.neu, ...x.geaendert] : [], neuer: compareVersions(v.version, frei.version) > 0 }; }).slice(0, 30);
              neu.version = frei.version; neu.versionen = l.filter((v) => v.setup === 'sig').map((v) => v.version);
            }
          } catch (e) { neu.wartenFehler = e.message; }
        }
        stand = neu;
        senden('stand', fuerFenster());
      } catch (e) { fehler = e.message; senden('stand', fuerFenster()); } finally { laeuft = null; planen(); }
      return stand;
    })();
    return laeuft;
  }
  function planen() {
    clearTimeout(timer);
    timer = setTimeout(() => { if (offen && win && !win.isDestroyed() && !win.isMinimized()) laden(); else planen(); }, (DEV && Number(process.env.TERMINAL_TAKT)) || (tresor().token ? 45e3 : 10 * 60e3));
  }

  const verbunden = () => ({ token: !!tresor().token, schluessel: !!tresor().schluessel, wer: tresor().wer || '',
    aktiv: !!(tresor().schluessel && stand && stand.steuerung && stand.steuerung.sign === S.oeffentlich(tresor().schluessel).sign) });
  function fuerFenster() {
    const basis = { fehler, verbunden: verbunden(), pc: os.hostname(), fassung: app.getVersion() };
    if (!stand) return { ...basis, leer: true };
    // Der Code selbst kommt erst beim Öffnen einer Blase
    return { ...basis, ...stand, blasen: stand.blasen.map(({ stellen, ...b }) => ({ ...b, zeilen: stellen.reduce((s, x) => s + x.ende - x.start, 0), dateien: [...new Set(stellen.map((x) => x.datei))] })) };
  }

  // ---------- Aufrufe aus dem Fenster ----------
  function handle(name, fn, vorher = false) {
    ipcMain.handle('t:' + name, async (e, ...a) => {
      if (!e.senderFrame || !e.senderFrame.url.startsWith(ORIGIN + '/') || (!offen && !vorher)) return { ok: false, error: 'Gesperrt.' };
      try { return { ok: true, ...(await fn(...a)) }; } catch (err) { return { ok: false, error: (err && err.message) || String(err), code: err && err.code }; }
    });
  }
  handle('oeffnen', async (pw) => {
    if (falsch >= 3) await new Promise((r) => setTimeout(r, Math.min(20000, 1000 * 2 ** (falsch - 3))));
    const h = await scrypt(String(pw || ''), Buffer.from(SPERRE.salt), { N: 1 << 15, r: 8, p: 1 });
    if (!crypto.timingSafeEqual(h, Buffer.from((DEV && process.env.TERMINAL_HASH) || SPERRE.hash, 'base64'))) { falsch++; throw new Error('Falsches Passwort.'); }
    falsch = 0; offen = true;
    laden(); fassungSuchen();
    return {};
  }, true);
  handle('sperren', async () => { offen = false; return {}; });
  handle('stand', async () => ({ stand: fuerFenster() }));
  handle('laden', async () => { await laden(); if (fehler) throw new Error(fehler); return {}; });
  handle('code', async (id) => {
    if (!stand) throw new Error('Noch nicht geladen.');
    const b = stand.blasen.find((x) => x.id === id);
    if (!b) throw new Error('Diese Blase gibt es nicht mehr.');
    return { stellen: b.stellen.map((s) => ({ ...s, nurLesen: U.nurLesen(s.datei) })), fehler: b.fehler };
  });
  handle('unterschied', async (id, vor, nach) => ({ teile: await quelle.unterschied(String(id), String(vor), String(nach), karte) }));

  // Eigene Notizen und angefangene Änderungen bleiben auf diesem PC
  const LADE = { notizen: {}, entwuerfe: {}, ansicht: {} };
  handle('merken', async (was, wert) => { if (!Object.hasOwn(LADE, was)) throw new Error('Unbekannt.'); schreiben(was + '.json', wert); return {}; });
  handle('gemerkt', async (was) => { if (!Object.hasOwn(LADE, was)) throw new Error('Unbekannt.'); return { wert: lesen(was + '.json', LADE[was]) }; });
  handle('kopieren', async (t) => { clipboard.writeText(String(t)); return {}; });
  handle('link', async (u) => { if (!/^https:\/\/github\.com\//.test(String(u))) throw new Error('Nicht erlaubt.'); await shell.openExternal(String(u)); return {}; });

  // ---------- Code übertragen ----------
  const brauchtToken = () => { if (!tresor().token) throw Object.assign(new Error('Dafür bitte einmal unter „Verbindung“ mit GitHub verbinden.'), { code: 'verbinden' }); };
  handle('pruefen', async (aend) => { await U.vorbereiten(quelle, aend); return {}; });
  handle('uebertragen', async (aend, opt) => {
    brauchtToken();
    const r = await U.uebertragen(quelle, aend, opt || {});
    laden();
    return { vorgang: r };
  });
  handle('hochladenAnsehen', async (dateien) => Hoch.fuerAnzeige(await Hoch.ansehen(quelle, dateien)));
  handle('hochladen', async (dateien, opt) => { brauchtToken(); const r = await Hoch.hochladen(quelle, dateien, opt || {}); laden(); return { vorgang: r }; });
  handle('vorgaenge', async () => {
    const offenePrs = (stand ? stand.arbeiten : []).filter((a) => /^dev\//.test(a.branch));
    return { liste: await Promise.all(offenePrs.map(async (a) => ({ pr: a.pr, titel: a.titel, link: a.link, blasen: [...a.neu, ...a.geaendert], ...(await quelle.pruefung(a.sha).then((p) => ({ pruefung: p.stand, pruefLink: p.link }))) }))) };
  });
  handle('freigeben', async (nr) => { brauchtToken(); const r = await U.freigeben(quelle, Number(nr)); laden(); return r; });
  handle('verwerfen', async (nr) => { brauchtToken(); const r = await U.verwerfen(quelle, Number(nr)); laden(); return r; });

  // ---------- Verbindung ----------
  handle('verbinden', async (token) => {
    token = String(token || '').trim();
    if (!/^(github_pat_|ghp_|test)[A-Za-z0-9_]{4,}$/.test(token)) throw new Error('Das sieht nicht wie ein GitHub-Zugang aus. Er beginnt mit „github_pat_“.');
    const probe = new Quelle({ ...HAUPT, dir: datei('speicher'), apiBase: quelle.apiBase, rawBase: quelle.rawBase, fetch: quelle.fetch, token: () => token });
    for (const repo of [HAUPT.repo, HAUPT.speicher]) {
      let r;
      try { r = await probe.api('', { repo }); } catch (e) { if (e.code === 'fehlt') throw new Error('Der Zugang gilt nicht für ' + repo + '. Bitte beim Anlegen beide Repos auswählen.'); throw e; }
      if (!r.permissions || !r.permissions.push) throw new Error('Für ' + repo + ' fehlt das Recht „Contents: Read and write“.');
    }
    tresorSetzen({ token, wer: HAUPT.owner });
    laden(); fassungSuchen();
    return { verbunden: verbunden() };
  });
  handle('trennen', async () => { tresorSetzen({ token: '', wer: '' }); return { verbunden: verbunden() }; });
  // Schlüssel entsteht auf diesem PC und verlässt ihn nie. Ins Hauptprogramm kommt nur der öffentliche Teil.
  handle('schluessel', async () => {
    brauchtToken();
    if (!tresor().schluessel) tresorSetzen({ schluessel: S.neueSchluessel().geheim });
    const pub = JSON.stringify(S.oeffentlich(tresor().schluessel), null, 2) + '\n';
    const kopf = (await quelle.api('/git/ref/heads/main')).object.sha, baum = await quelle.baum(kopf), blob = baum['desktop/steuerung.json'];
    if (!blob) throw new Error('Das Hauptprogramm kennt die Steuerung noch nicht. Bitte erst das Update mit der Steuerung freigeben.');
    const alt = await quelle.datei(kopf, 'desktop/steuerung.json', blob);
    if (alt === pub) return { schonDa: true };
    const r = await U.uebertragen(quelle, [{ datei: 'desktop/steuerung.json', alt, neu: pub }], { titel: 'Schlüssel des Terminal Dev hinterlegen', text: 'Öffentlicher Schlüssel des TransOil Terminal Dev. Damit nehmen die PCs Pause und Update-Pflicht nur von diesem Entwickler-PC an.' });
    laden();
    return { vorgang: r };
  });

  handle('veroeffentlichen', async (version, art) => {
    brauchtToken();
    if (!['klein', 'normal', 'still', 'zurueck'].includes(art)) throw new Error('Unbekannt.');
    await steuern.veroeffentlichen(String(version), art);
    await laden();
    return {};
  });

  // ---------- PCs, Pause, Update-Pflicht ----------
  handle('pcs', async () => {
    brauchtToken();
    const [{ befehle }, liste] = await Promise.all([steuern.lesen(), steuern.pcs()]);
    return { befehle, liste: liste.map((p) => ({ ...p, fehlt: stand ? rueckstand(p.version, stand.versionen) : 0, dieser: p.name === os.hostname() })) };
  });
  handle('pause', async (o) => { brauchtToken(); return { befehle: await steuern.pause(o || {}) }; });
  handle('pauseEnde', async (o) => { brauchtToken(); return { befehle: await steuern.pauseEnde({ version: o && o.alleUpdaten && stand ? stand.version : '' }) }; });
  handle('still', async (an) => { brauchtToken(); return { befehle: await steuern.still(!!an) }; });
  handle('pflicht', async (id, an) => {
    brauchtToken();
    if (an && !(stand && stand.version)) throw new Error('Die neueste Version ist gerade nicht bekannt. Bitte gleich nochmal versuchen.');
    return { befehle: await steuern.pflicht(String(id), an ? stand.version : '') };
  });

  // ---------- Neue Fassung vom Terminal Dev selbst (nur mit gültiger Unterschrift) ----------
  let updater = null, neueFassung = null, geladen = null, laedt = false, spielt = false, wiederAuf = false, abmelden = false;
  function updaterStarten() {
    let pub = '';
    if (DEV && process.env.TERMINAL_UPDATE_KEY) pub = process.env.TERMINAL_UPDATE_KEY;
    else try { pub = JSON.parse(fs.readFileSync(path.join(__dirname, 'update.json'), 'utf8')).schluessel; } catch (e) { return; } // beim Entwickeln gibt es keine
    const o = { owner: HAUPT.owner, repo: HAUPT.repo, publicKey: pub, name: 'TransOil-Terminal-Dev-Setup', channels: ['terminal-dev'], current: app.getVersion(), dir: path.join(app.getPath('temp'), 'TransOil-Terminal-Update'), fetch: quelle.fetch, apiBase: quelle.apiBase,
      // Weiterleitung nur ermitteln, sonst ginge der Zugang an den Download-Server mit
      locate: (url, headers) => new Promise((ja, nein) => {
        const req = net.request({ url, redirect: 'manual', useSessionCookies: false }); let da = false;
        for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
        req.on('redirect', (st, m, ziel) => { da = true; ja(ziel); req.abort(); });
        req.on('response', (r) => { if (!da) { da = true; ja(null); } r.on('data', () => {}); r.on('error', () => {}); });
        req.on('error', (e) => { if (!da) { da = true; nein(e); } }); req.on('abort', () => { if (!da) { da = true; ja(null); } });
        req.end();
      }) };
    updater = () => new Updater({ ...o, token: tresor().token });
    updater().cleanup();
  }
  async function fassungSuchen() {
    if (!updater || !tresor().token || laedt) return;
    if (geladen) return senden('fassungGeladen', geladen.version);
    try { neueFassung = (await updater().check()).latest; if (neueFassung) senden('fassung', neueFassung.version); } catch (e) { /* nächstes Mal */ }
  }
  // Laden stört nicht. Eingespielt wird erst, wenn der Nutzer das Fenster zumacht oder „neu starten“ wählt.
  handle('fassung', async () => {
    if (geladen) return { version: geladen.version };
    if (!updater || !neueFassung || laedt) throw new Error('Es gibt gerade keine neuere Fassung.');
    laedt = true;
    try {
      const f = neueFassung, setup = await updater().download(f, (n, g) => senden('fassungLaden', Math.round(n / g * 100)));
      geladen = { version: f.version, sha256: f.sha256, setup };
      return { version: f.version };
    } finally { laedt = false; }
  });
  handle('fassungStarten', async () => {
    if (!geladen) throw new Error('Es ist noch keine neue Fassung geladen.');
    wiederAuf = true; setImmediate(() => app.quit());
    return {};
  });
  app.on('will-quit', (e) => {
    if (!geladen || abmelden) return; // Beim Herunterfahren kein Setup anfangen, die Fassung kommt dann später wieder
    e.preventDefault(); if (spielt) return;
    spielt = true;
    const g = geladen;
    (async () => {
      if (!await Fassung.heil(g.setup, g.sha256)) return;
      const o = { dir: DIR, setup: g.setup, app: process.execPath, version: g.version, pid: process.pid, neu: wiederAuf };
      if (DEV) return fs.writeFileSync(datei('probe.json'), JSON.stringify(o)); // beim Entwickeln und Testen kein echtes Setup
      await Fassung.einspielen(o);
    })().catch(() => {}).finally(() => { geladen = null; app.quit(); });
  });

  // ---------- Fenster ----------
  function fenster() {
    const alt = lesen('fenster.json', null), flaeche = alt && screen.getDisplayMatching(alt).workArea;
    const passt = flaeche && alt.x < flaeche.x + flaeche.width - 100 && alt.y >= flaeche.y - 10 && alt.y < flaeche.y + flaeche.height - 60 && alt.x + alt.width > flaeche.x + 100;
    win = new BrowserWindow({ width: 1440, height: 900, ...(passt ? { x: alt.x, y: alt.y, width: alt.width, height: alt.height } : {}), minWidth: 980, minHeight: 620, show: false, title: 'TransOil Terminal Dev', backgroundColor: '#2b2d32',
      icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'), titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#e6e8ee', height: 44 },
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, devTools: DEV } });
    win.on('session-end', () => { abmelden = true; }); win.on('query-session-end', () => { abmelden = true; setTimeout(() => { abmelden = false; }, 60e3); });
    win.once('ready-to-show', () => { if (alt && alt.max) win.maximize(); win.show(); });
    win.on('close', () => { try { schreiben('fenster.json', { ...win.getNormalBounds(), max: win.isMaximized() }); } catch (e) { /* egal */ } });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.loadURL(ORIGIN + '/index.html');
  }
  const sperren = () => { if (!offen) return; if (win && !win.isDestroyed()) win.webContents.send('gesperrt'); offen = false; };

  app.on('second-instance', () => { if (spielt) { wiederAuf = true; return Fassung.oeffnen(DIR); } if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    if (process.platform === 'linux' && DEV && !safeStorage.isEncryptionAvailable() && safeStorage.setUsePlainTextEncryption) safeStorage.setUsePlainTextEncryption(true);
    protocol.handle('app', async (req) => {
      const u = new URL(req.url), f = path.normalize(path.join(FERTIG, decodeURIComponent(u.pathname)));
      if (u.host !== 'terminal' || !f.startsWith(FERTIG + path.sep) || !MIME[path.extname(f)]) return new Response('', { status: 404 });
      try { return new Response(await fs.promises.readFile(f), { headers: { 'content-type': MIME[path.extname(f)] } }); } catch (e) { return new Response('', { status: 404 }); }
    });
    session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(false));
    Menu.setApplicationMenu(null);
    powerMonitor.on('lock-screen', sperren);
    updaterStarten(); setInterval(fassungSuchen, 30 * 60e3);
    fenster();
  });
}
