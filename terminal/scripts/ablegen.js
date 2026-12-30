'use strict';
// Legt das fertige Setup vom Terminal Dev samt Unterschrift in einen Release-Entwurf dieses Repos. Entwürfe sieht nur,
// wer am Repo mitarbeitet. Das installierte Terminal Dev holt sich neue Fassungen von dort.
//   node scripts/ablegen.js schluessel            schreibt den öffentlichen Schlüssel nach update.json
//   node scripts/ablegen.js <Setup.exe> <Kanal>   lädt hoch
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { privateKeyFrom, publicKeyOf, sign } = require('../gemeinsam/signing');

const [datei, kanal] = process.argv.slice(2), repo = process.env.GITHUB_REPOSITORY, BEHALTEN = 3;
async function ruf(url, o = {}) {
  const r = await fetch(url.startsWith('http') ? url : 'https://api.github.com/repos/' + repo + url, { ...o, headers: { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...o.headers } });
  if (!r.ok) throw new Error((o.method || 'GET') + ' ' + url.replace(/\?.*/, '') + ': Fehler ' + r.status);
  return r.status === 204 ? null : r.json();
}

(async () => {
  const priv = await privateKeyFrom((process.env.UPDATE_SIGN_KEY || '').trim());
  if (datei === 'schluessel') return fs.writeFileSync(path.join(__dirname, '..', 'update.json'), JSON.stringify({ schluessel: publicKeyOf(priv) }));
  const name = path.basename(datei), m = /^TransOil-Terminal-Dev-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(name), exe = fs.readFileSync(datei);
  if (!m || !/^terminal-dev(-test)?$/.test(kanal)) throw new Error('Aufruf: ablegen.js <TransOil-Terminal-Dev-Setup-x.y.z.exe> <Kanal>');
  const sig = sign(priv, { version: m[1], size: exe.length, sha256: crypto.createHash('sha256').update(exe).digest('hex') });
  let rel = (await ruf('/releases?per_page=100')).find((r) => r.tag_name === kanal && r.draft);
  if (!rel) rel = await ruf('/releases', { method: 'POST', body: JSON.stringify({ tag_name: kanal, name: 'TransOil Terminal Dev' + (kanal.endsWith('test') ? ' (Test)' : ''), draft: true, body: 'Nur für den Entwickler-PC. Bitte als Entwurf lassen.' }) });
  for (const [n, inhalt] of [[name, exe], [name + '.sig', Buffer.from(JSON.stringify(sig))]]) {
    const alt = rel.assets && rel.assets.find((a) => a.name === n);
    if (alt) await ruf('/releases/assets/' + alt.id, { method: 'DELETE' });
    await ruf('https://uploads.github.com/repos/' + repo + '/releases/' + rel.id + '/assets?name=' + encodeURIComponent(n), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: inhalt });
  }
  // Nur die letzten Fassungen aufheben
  const alle = (await ruf('/releases/' + rel.id + '/assets?per_page=100')).filter((a) => a.name.endsWith('.exe')).sort((a, b) => a.created_at < b.created_at ? 1 : -1);
  for (const a of alle.slice(BEHALTEN)) for (const x of (await ruf('/releases/' + rel.id + '/assets?per_page=100')).filter((y) => y.name === a.name || y.name === a.name + '.sig')) await ruf('/releases/assets/' + x.id, { method: 'DELETE' });
  console.log(name + ' liegt im Entwurf „' + kanal + '“.');
})().catch((e) => { console.error('::error::' + e.message); process.exit(1); });
