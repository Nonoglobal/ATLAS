'use strict';
// Startet das echte Programm mit einem nachgebauten GitHub: Passwort, Mindmap, Code ändern, übertragen, freigeben, Schlüssel, Pause, Pflicht.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const { fakeGithub, git, HAUPT } = require('./fake-github');
const S = require('../gemeinsam/steuerung');
const signing = require('../gemeinsam/signing');
const fassungKey = require('crypto').generateKeyPairSync('ed25519').privateKey;

// Eigenes Passwort nur für diesen Test
const HASH = require('crypto').scryptSync('XYZ', 'transoil-terminal-dev', 32, { N: 1 << 15, r: 8, p: 1, maxmem: 1 << 27 }).toString('base64');
const BILDER = process.env.E2E_SHOTS || path.join(os.tmpdir(), 'terminal-bilder');
const lies = (p) => fs.readFileSync(path.join(HAUPT, p), 'utf8').replace(/\r\n/g, '\n');
let schlecht = 0;
const pruefe = (name, ok, info = '') => { console.log((ok ? 'OK      ' : 'FEHLER  ') + name + (ok ? '' : ' ' + info)); if (!ok) schlecht++; };
async function bis(fn, ms = 20000) { const t = Date.now(); for (;;) { const r = await fn(); if (r) return r; if (Date.now() - t > ms) return null; await new Promise((x) => setTimeout(x, 150)); } }

(async () => {
  fs.mkdirSync(BILDER, { recursive: true });
  const extra = Object.fromEntries(git('ls-files', '-mo', '--exclude-standard').trim().split('\n').filter((p) => /\.(js|json|html|css)$/.test(p) && fs.existsSync(path.join(HAUPT, p))).map((p) => [p, lies(p)]));
  const g = await fakeGithub({ extra: { ...extra, 'terminal/karte.json': lies('terminal/karte.json') } }), ud = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-e2e-'));
  const starten = async () => {
    const app = await _electron.launch({ executablePath: require('electron'), args: ['--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] : []), path.join(__dirname, '..')], env: { ...process.env, TERMINAL_API: g.url, TERMINAL_USER_DATA: ud, TERMINAL_TAKT: '1500', TERMINAL_HASH: HASH, TERMINAL_UPDATE_KEY: signing.publicKeyOf(fassungKey) } });
    const w = await app.firstWindow(), fehler = [];
    w.on('pageerror', (e) => fehler.push(e.message)); w.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 860));
    await w.waitForSelector('#pw', { state: 'attached' }); await w.waitForTimeout(300);
    return { app, w, fehler, bild: (n) => w.screenshot({ path: path.join(BILDER, n + '.png') }) };
  };
  const karteDa = (w) => bis(() => w.evaluate(() => window.__karte.an && window.__karte.knoten.size > 50 && !window.__karte.wachsen), 60000);

  let { app, w, fehler, bild } = await starten();
  pruefe('Vor dem Passwort gibt es keine Daten', !(await w.evaluate(() => window.dev.stand())).ok);
  await w.keyboard.type('xyz'); await w.waitForTimeout(700);
  pruefe('Kleingeschrieben geht nicht auf', (await w.textContent('#schloss p')).includes('Großbuchstaben'));
  await w.waitForTimeout(400); await w.keyboard.type('XYZ');
  pruefe('Das Passwort öffnet die Mindmap', await karteDa(w)); await w.waitForTimeout(600); await bild('1-mindmap');
  // Direkt geschriebene Schrift rastet auf ganzen Bildpunkten ein und ruckelt den Blasen hinterher (ui/mindmap.js, schild)
  const schrift = await w.evaluate(() => new Promise((fertig) => {
    const g = window.__karte.x, zahl = { direkt: 0, bilder: 0 }, namen = [...window.__karte.knoten.values()];
    g.fillText = g.strokeText = () => { zahl.direkt++; }; const alt = g.drawImage;
    g.drawImage = function (b, ...r) { if (namen.some((k) => k.schild && k.schild.bild === b)) zahl.bilder++; return alt.call(this, b, ...r); };
    setTimeout(() => { delete g.fillText; delete g.strokeText; delete g.drawImage; fertig(zahl); }, 400);
  }));
  pruefe('Die Namen hängen als Bild fest an den Blasen', schrift.direkt === 0 && schrift.bilder > 50);

  // Mindmap im Raum: Ziehen dreht die Ansicht, ohne Grafikkarte bleibt sie flach gezeichnet, aber genauso bedienbar
  const blick = () => w.evaluate(() => { const k = window.__karte; return { az: k.ziel.az, ne: k.ziel.ne, raum: !!k.gl }; }), vorher = await blick();
  await w.mouse.move(760, 640); await w.mouse.down(); await w.mouse.move(860, 610, { steps: 6 }); await w.mouse.up(); const nachher = await blick();
  pruefe('Ziehen dreht die Mindmap im Raum', Math.abs(nachher.az - vorher.az) > .05 && nachher.ne !== vorher.ne, JSON.stringify([vorher, nachher])); console.log('        Zeichnung: ' + (nachher.raum ? '3D-Szene' : 'ohne Grafikkarte'));
  pruefe('Alle Blasen stehen innerhalb der Firewall', await w.evaluate(() => { const k = window.__karte, e = k.mauer; return !!e && [...k.knoten.values()].every((b) => ((b.zx - e.x) / e.rx) ** 2 + ((b.zz - e.z) / e.rz) ** 2 < 1); }));
  await w.click('[data-z="0"]'); await w.waitForTimeout(500);

  // Zwei veröffentlichte Versionen, eine kleine und eine große warten
  const neuste = g.laeufe.filter((l) => l.conclusion === 'success').map((l) => '2.2.' + l.run_number), [v0, v1, v2] = [neuste[2], neuste[1], neuste[0]];
  g.version(v0, 'aaaaaaaaaaaa', 'sig'); g.version(v1, 'aaaaaaaaaaaa', 'wartet');

  // Verbinden
  await w.click('[data-tafel=verbindung]'); await w.fill('#tafel input[type=password]', 'test_falsch1'); await w.click('#tafel form button');
  pruefe('Falscher GitHub-Zugang wird abgelehnt', await bis(async () => /gilt nicht mehr/.test(await w.textContent('#meldung'))));
  await w.fill('#tafel input[type=password]', g.token); await w.click('#tafel form button');
  pruefe('Verbinden klappt', await bis(() => w.locator('#tafel .schritt.ok').count()));
  pruefe('Zugang liegt nicht im Klartext auf dem PC', process.platform !== 'win32' || !fs.readdirSync(path.join(ud, 'terminal')).some((f) => fs.statSync(path.join(ud, 'terminal', f)).isFile() && fs.readFileSync(path.join(ud, 'terminal', f), 'latin1').includes(g.token)));

  // Groß über den ganzen Bildschirm: gilt für alle vier Tafeln und den Verlauf, die Mindmap ruht so lange
  const breite = () => w.evaluate(() => document.querySelector('#tafel').getBoundingClientRect().width / innerWidth);
  await w.click('.voll-knopf'); const breiten = []; for (const t of ['updates', 'pcs', 'pause', 'verbindung']) { await w.click('[data-tafel=' + t + ']'); await w.waitForTimeout(700); breiten.push(await breite()); await bild('2-gross-' + t); }
  pruefe('Updates, PCs, Pause und Verbindung gehen groß auf', breiten.every((b) => b > .99), JSON.stringify(breiten));
  pruefe('Die Mindmap ruht dahinter', await bis(() => w.evaluate(() => window.__karte.verdeckt === true), 3000));
  await w.click('.voll-knopf'); await w.waitForTimeout(700); pruefe('Und wieder klein, die Mindmap läuft weiter', await breite() < .6 && !(await w.evaluate(() => window.__karte.verdeckt)));
  await w.click('.zu-knopf'); await w.waitForTimeout(800); await w.click('#verlaufGross'); await w.waitForTimeout(800);
  pruefe('Der Verlauf geht groß auf und zeigt alle Änderungen', await breite() > .99 && await w.locator('.eintrag').count() === await w.locator('#zeit li').count() && await w.locator('.eintrag').count() > 0); await bild('2-gross-verlauf');

  // Warteliste: klein veröffentlichen, danach eine große, dann zurücknehmen
  const name = (re) => g.assets.map((a) => a.name).filter((n) => re.test(n)).join(' ');
  await w.click('[data-tafel=updates]'); await w.waitForSelector('.frei .gross');
  pruefe('Wartendes Update steht in der Liste', (await w.textContent('.frei .gross')) === v1); await w.waitForTimeout(700); await bild('2-warteliste');
  await w.click('.wege button:has-text("Klein veröffentlichen")'); await w.waitForTimeout(500);
  pruefe('Einmal drücken veröffentlicht noch nichts', name(/wartet/).includes('Setup-' + v1));
  await w.click('#tafel button:has-text("Wirklich an alle PCs?")');
  pruefe('Kleines Update ist freigegeben', await bis(() => name(/\.sig$/).includes('TransOil-Seiten-' + v1) && name(/\.sig$/).includes('Setup-' + v1)));
  g.version(v2, 'bbbbbbbbbbbb', 'wartet');
  pruefe('Änderung am Windows-Programm geht nur normal', await bis(async () => (await w.locator('.frei .gross').count()) && (await w.textContent('.frei .gross')) === v2 && await w.locator('.wege button:has-text("Klein veröffentlichen")').isDisabled())); await bild('2-warteliste-gross');
  await w.click('.wege button:has-text("Normal veröffentlichen")'); await w.click('#tafel button:has-text("Wirklich an alle PCs?")');
  pruefe('Normales Update ist freigegeben', await bis(() => name(/\.sig$/).includes('Setup-' + v2) && !name(/\.sig$/).includes('Seiten-' + v2)));
  await w.click('.version >> text=Zurücknehmen'); await w.click('#tafel button:has-text("Wirklich an alle PCs?")');
  pruefe('Zurücknehmen klappt', await bis(() => name(/zurueck$/).includes('Setup-' + v2))); await w.waitForTimeout(500);
  await w.click('[data-tafel=verbindung]'); await w.waitForTimeout(400);

  // Schlüssel hinterlegen und freigeben
  await w.click('button:has-text("Schlüssel erstellen")');
  const pr1 = await bis(() => g.pulls[0]); const pub = JSON.parse(g.dateiVon(pr1.sha, 'desktop/steuerung.json'));
  pruefe('Nur der öffentliche Schlüssel geht hinaus', pub.sign.length === 44 && pub.box.length === 44 && Object.keys(pub).length === 2);
  const fertig = (pr) => { const l = g.laeufe.find((x) => x.head_sha === pr.sha); l.status = 'completed'; l.conclusion = 'success'; };
  fertig(pr1); await w.click('.zu-knopf');
  await w.waitForSelector('#vorgaenge .knopf:has-text("Übernehmen")', { timeout: 40000 }); await bild('2-freigeben');
  await w.click('#vorgaenge .knopf:has-text("Übernehmen")'); await w.waitForTimeout(300); await w.click('#vorgaenge .knopf:has-text("Wirklich übernehmen")');
  pruefe('Freigegeben erst nach zweimal Drücken und grüner Prüfung', await bis(() => pr1.merged));
  pruefe('Terminal merkt, dass der Schlüssel im Programm ist', await bis(() => w.evaluate(async () => { const s = (await window.dev.stand()).stand; return s.verbunden && s.verbunden.aktiv; }), 30000));

  // Code ändern
  await w.waitForTimeout(800); await w.keyboard.press('Control+k'); await w.keyboard.type('Rückmeldungen'); await w.waitForTimeout(200); await w.keyboard.press('Enter');
  await w.waitForSelector('.cm-line', { timeout: 15000 }); await w.waitForTimeout(700); await w.locator('.stueck .cm-line').first().click(); await w.keyboard.press('End'); await w.keyboard.type(' // Probe');
  await w.waitForSelector('.senden input[type=text]'); await w.waitForTimeout(600); await bild('3-code');
  await w.fill('.senden input[type=text]', 'Kommentar zur Probe'); await w.click('.senden button[type=submit]');
  const pr2 = await bis(() => g.pulls[1]);
  pruefe('Kleine Änderung wird als Pull Request übertragen', pr2 && pr2.title === 'Kommentar zur Probe' && Object.entries(g.commits.get(pr2.sha).baum).filter(([k, v]) => g.commits.get(g.commits.get(pr2.sha).parents[0].sha).baum[k] !== v).length === 1, pr2 && JSON.stringify([pr2.title, pr2.body]));

  // Eigene Dateien hochladen
  await w.click('[data-tafel=updates]'); await w.click('text=Eigene Dateien hochladen');
  await w.setInputFiles('input[type=file]', [{ name: 'ort.js', mimeType: 'text/javascript', buffer: Buffer.from(g.dateiVon(g.refs.main, 'ort.js') + '\n// hochgeladen\n') }, { name: 'foto-neu.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 0, 255]) }, { name: 'Setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }]);
  pruefe('Hochladen zeigt, was sich ändert, und lehnt Programme ab', await bis(async () => (await w.locator('.datei').count()) === 3 && (await w.locator('.datei.schlecht').count()) === 1 && !(await w.locator('form.block').count())));
  await w.click('.datei.schlecht >> text=Weg'); await w.waitForSelector('form.block'); await w.waitForTimeout(400); await bild('3-hochladen');
  await w.fill('form.block input[type=text]', 'Neues Foto zur Probe'); await w.click('form.block button[type=submit]');
  const pr3 = await bis(() => g.pulls[2]);
  pruefe('Hochgeladene Dateien gehen in die Windows-Prüfung', pr3 && pr3.title === 'Neues Foto zur Probe' && g.dateiVon(pr3.sha, 'ort.js').endsWith('// hochgeladen\n') && Buffer.from(g.dateiVon(pr3.sha, 'bilder/foto-neu.png')).length === 6);

  // Im Hintergrund veröffentlichen: gibt das Setup frei und schaltet das stille Holen ein
  const befehle = () => { const f = g.speicher.get(S.BEFEHLE); return f && S.pruefen(pub.sign, JSON.parse(Buffer.from(f.content, 'base64'))); };
  const v3 = '2.2.900'; g.version(v3, 'cccccccccccc', 'wartet');
  await w.click('[data-tafel=updates]'); await bis(async () => (await w.locator('.frei .gross').count()) && (await w.textContent('.frei .gross')) === v3); await bild('4-hintergrund');
  await w.click('.wege button:has-text("Im Hintergrund veröffentlichen")'); await w.waitForTimeout(400); pruefe('Einmal drücken schaltet noch nichts still', !(befehle() || {}).still && name(/wartet/).includes('Setup-' + v3));
  await w.click('#tafel button:has-text("Wirklich an alle PCs?")'); pruefe('Im Hintergrund veröffentlichen gibt frei und schaltet das stille Holen ein', await bis(() => name(/\.sig$/).includes('Setup-' + v3) && befehle().still));
  pruefe('Das Terminal weiß danach, dass es eingeschaltet ist', await bis(async () => { await w.click('[data-tafel=pcs]'); await w.waitForTimeout(500); if (await w.locator('.schalter:has-text("Im Hintergrund aktualisieren") input').isChecked()) return true; await w.click('[data-tafel=updates]'); }));
  await w.click('.schalter:has-text("Im Hintergrund aktualisieren")'); pruefe('Der Schalter unter PCs schaltet es wieder aus', await bis(() => !befehle().still));
  await w.click('.zu-knopf'); await w.waitForTimeout(500);

  // PCs, Pause, Pflicht
  const id = '11111111-2222-3333-4444-555555555555', keys = require('../gemeinsam/keys');
  pruefe('Schlüsselmodul da', !!keys);
  await w.click('[data-tafel=pcs]'); await w.waitForSelector('.pc', { timeout: 15000 });
  await w.locator('.pc').first().locator('input').click();
  pruefe('Update-Pflicht für alle kommt an', await bis(() => { const b = befehle(); return b && S.pflichtFuer(b, id, '2.2.1'); })); await bild('4-pcs');
  await w.click('.schalter:has-text("Im Hintergrund aktualisieren")'); pruefe('Stille Updates lassen sich einschalten, die Pflicht bleibt', await bis(() => { const b = befehle(); return b.still && S.pflichtFuer(b, id, '2.2.1'); })); await bild('4-pcs-still');
  await w.click('[data-tafel=pause]'); await w.waitForSelector('.halten'); await w.waitForTimeout(700);
  const r = await w.locator('.halten').boundingBox(); await w.mouse.move(r.x + 40, r.y + 20); await w.mouse.down(); await w.waitForTimeout(400); await w.mouse.up(); await w.waitForTimeout(1400);
  pruefe('Kurz drücken löst keine Pause aus', !S.pauseFuer(befehle(), id));
  await w.mouse.down(); pruefe('Lange drücken hält alle PCs an', await bis(() => S.pauseFuer(befehle(), id), 6000)); await w.mouse.up(); await w.waitForTimeout(500); await bild('5-pause');
  await w.click('#tafel button:has-text("Pause beenden")'); pruefe('Pause lässt sich beenden', await bis(() => !S.pauseFuer(befehle(), id)));
  // Der Prüfrechner hat keine Grafikkarte. Darum hier ein einzelnes kleines Bild der 3D-Szene: Grafikprogramme übersetzt, Gelände und Firewall gezeichnet
  const raum = await w.evaluate(async () => {
    const k = window.__karte, c = document.createElement('canvas'), warnung = [], alt = console.error; console.error = (...x) => warnung.push(x.join(' ').slice(0, 600));
    try {
      if (!document.createElement('canvas').getContext('webgl2')) return { fehlt: true };
      const s = new k.Szene(c), A = k.A, m = k.kam, l = [...k.knoten.values()]; s.groesse(480, 300, 1);
      for (const t of [1000, 9000]) s.zeichnen({ knoten: l, kanten: k.kanten, wellen: [], t, halt: 0, da: 1, ruhig: false, mitte: [240, 150], mauer: k.mauer, gedimmt: 1, kam: { pos: [m.x + A.d[0] * m.ab, m.h + A.d[1] * m.ab, m.z + A.d[2] * m.ab], ziel: [m.x, m.h, m.z], abstand: m.ab } });
      const g = s.r.getContext(), b = new Uint8Array(480 * 300 * 4); g.readPixels(0, 0, 480, 300, g.RGBA, g.UNSIGNED_BYTE, b); let voll = 0, hell = 0; for (let i = 0; i < b.length; i += 4) { if (b[i + 3] > 40) voll++; if (b[i] > 200) hell++; }
      const e = { voll, hell, aufrufe: s.r.info.render.calls, warnung }; s.r.dispose(); return e;
    } catch (e) { return { warnung: [String(e), ...warnung] }; } finally { console.error = alt; }
  });
  if (raum.fehlt) console.log('        3D-Szene hier nicht prüfbar, kein WebGL'); else pruefe('3D-Szene mit Firewall wird gezeichnet', !raum.warnung.length && raum.voll > 40000 && raum.hell > 100, JSON.stringify(raum));
  pruefe('Keine Fehler im Fenster', !fehler.length, [...new Set(fehler)].join(' | '));
  await app.close();

  ({ app, w, fehler, bild } = await starten());
  await w.keyboard.type('XYZ'); pruefe('Nach dem Neustart ist alles noch eingerichtet', await karteDa(w) && await w.evaluate(async () => (await window.dev.stand()).stand.verbunden.aktiv));
  // Neue Fassung: Laden lässt das Fenster offen, eingespielt wird erst beim Schließen
  const setup = Buffer.alloc(200000, 7), info = { version: '99.0.1', size: setup.length, sha256: require('crypto').createHash('sha256').update(setup).digest('hex') }, sig = Buffer.from(JSON.stringify(signing.sign(fassungKey, info)));
  g.fassungen.push({ id: 901, name: 'TransOil-Terminal-Dev-Setup-99.0.1.exe', size: setup.length, inhalt: setup }, { id: 902, name: 'TransOil-Terminal-Dev-Setup-99.0.1.exe.sig', size: sig.length, inhalt: sig });
  const probe = path.join(ud, 'terminal', 'probe.json'), knopf = w.locator('#fassung');
  await w.evaluate(() => window.dev.sperren()); await w.evaluate(() => window.dev.oeffnen('XYZ'));
  pruefe('Neue Fassung wird angeboten', await bis(() => knopf.isVisible())); await knopf.click();
  pruefe('Neue Fassung ist geladen', await bis(async () => (await knopf.textContent()) === 'Jetzt neu starten')); await w.waitForTimeout(1500); await bild('6-fassung');
  pruefe('Das Fenster bleibt beim Laden offen, nichts wird eingespielt', !w.isClosed() && await knopf.isVisible() && !fs.existsSync(probe));
  const proz = app.process();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {});
  const p1 = await bis(() => fs.existsSync(probe) && JSON.parse(fs.readFileSync(probe, 'utf8')));
  pruefe('Eingespielt wird beim Schließen, ohne das Programm wieder zu öffnen', p1 && p1.version === '99.0.1' && !p1.neu, JSON.stringify(p1));
  await bis(() => proz.exitCode !== null || proz.signalCode); fs.rmSync(probe, { force: true });
  ({ app, w, fehler, bild } = await starten()); await w.keyboard.type('XYZ'); await karteDa(w);
  const knopf2 = w.locator('#fassung'); await bis(() => knopf2.isVisible()); await knopf2.click(); await bis(async () => (await knopf2.textContent()) === 'Jetzt neu starten'); await knopf2.click().catch(() => {});
  const p2 = await bis(() => fs.existsSync(probe) && JSON.parse(fs.readFileSync(probe, 'utf8')));
  pruefe('„Jetzt neu starten“ öffnet danach wieder', p2 && p2.neu === true, JSON.stringify(p2));
  await app.close().catch(() => {}); g.zu(); fs.rmSync(ud, { recursive: true, force: true });
  console.log(schlecht ? schlecht + ' Fehler' : 'Alles OK'); process.exit(schlecht ? 1 : 0);
})().catch((e) => { console.error('FEHLER', e); process.exit(1); });
