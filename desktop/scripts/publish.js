'use strict';
// Legt die gebaute Setup-Datei samt digitaler Unterschrift in ein Release des privaten Speicher-Repos.
// Aufruf (GitHub Actions): node scripts/publish.js <Setup-Datei> <Release-Tag>
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const { privateKeyFrom, publicKeyOf, sign, verify, SEITEN } = require('../lib/signing');
const steuerung = require('../steuerung.json');

const [file, tag] = process.argv.slice(2);
const token = (process.env.TRESOR_TOKEN || '').trim();
const { owner, repo } = config.logins;
const base = 'https://api.github.com/repos/' + owner + '/' + repo;

async function call(url, opts = {}, okStatus = []) {
  const res = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) } });
  if (!res.ok && !okStatus.includes(res.status)) throw new Error((opts.method || 'GET') + ' ' + new URL(url).pathname + ': Fehler ' + res.status);
  return res;
}

async function findRelease() {
  const list = await (await call(base + '/releases?per_page=100')).json();
  return list.find((r) => r.tag_name === tag) || null;
}

async function upload(rel, name, body) {
  const old = (rel.assets || []).find((a) => a.name === name);
  if (old) await call(base + '/releases/assets/' + old.id, { method: 'DELETE' });
  await call('https://uploads.github.com/repos/' + owner + '/' + repo + '/releases/' + rel.id + '/assets?name=' + encodeURIComponent(name),
    { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
}

(async () => {
  const name = path.basename(file);
  const m = /^TransOil-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(name);
  if (!m || !tag || !token) throw new Error('Aufruf: publish.js <TransOil-Setup-x.y.z.exe> <Release-Tag>, dazu TRESOR_TOKEN und UPDATE_SIGN_KEY');
  // Der Speicher muss privat sein: in der Setup-Datei steckt sein Zugang
  const info = await (await call(base)).json();
  if (!info.private) throw new Error('Das Speicher-Repo ' + owner + '/' + repo + ' ist nicht privat. Es wird nichts hochgeladen.');
  const exe = fs.readFileSync(file);
  const priv = await privateKeyFrom((process.env.UPDATE_SIGN_KEY || '').trim());
  const sig = sign(priv, { version: m[1], size: exe.length, sha256: crypto.createHash('sha256').update(exe).digest('hex') });
  if (!verify(publicKeyOf(priv), sig)) throw new Error('Unterschrift lässt sich nicht prüfen.');
  let rel = await findRelease();
  if (!rel) {
    rel = await (await call(base + '/releases', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag_name: tag, name: tag === config.updates.channel ? 'TransOil für Windows – Updates' : 'TEST ' + tag, draft: true, body: 'Installierte Programme holen sich neue Versionen von hier.' }) })).json();
  }
  // Sobald das Terminal Dev eingerichtet ist (Schlüssel in steuerung.json), warten neue Versionen dort auf „Veröffentlichen“.
  // Mit „.wartet“ statt „.sig“ sieht sie kein installiertes Programm (lib/freigabe.js).
  const wartet = tag === config.updates.channel && !!steuerung.sign;
  // Das Seiten-Paket für kleine Updates wird nie von selbst freigegeben
  const ordner = path.join(__dirname, '..', 'paket'), paket = (fs.existsSync(ordner) ? fs.readdirSync(ordner) : []).find((f) => f.startsWith('TransOil-Seiten-' + m[1] + '-'));
  if (paket) {
    const b = fs.readFileSync(path.join(ordner, paket));
    await upload(rel, paket, b);
    await upload(rel, paket + '.wartet', Buffer.from(JSON.stringify(sign(priv, { version: m[1], size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }, SEITEN))));
  }
  // Erst die Setup-Datei, dann die Unterschrift: ohne Unterschrift bietet kein Programm das Update an
  await upload(rel, name, exe);
  await upload(rel, name + (wartet ? '.wartet' : '.sig'), Buffer.from(JSON.stringify(sig)));
  console.log(name + ' mit Unterschrift abgelegt in ' + owner + '/' + repo + ', Release „' + tag + '“' + (wartet ? ', wartet auf Veröffentlichen.' : '.'));
})().catch((e) => { console.error('::error::' + e.message); process.exit(1); });
