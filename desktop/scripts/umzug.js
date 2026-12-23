'use strict';
// Einmaliger Umzug der Login-Daten (und der Kalkulations-Werte) aus dem öffentlichen ATLAS-Repo in das
// private Speicher-Repo, dabei neu verschlüsselt mit TRESOR_KEY. Läuft beim Bauen auf main; was im neuen
// Speicher schon liegt, wird nie überschrieben.
const config = require('../config');
const { LoginStore } = require('../lib/logins');
const { fileKeyFrom } = require('../lib/secrets');
const { seal, open } = require('../lib/vault');

const FILES = [
  { path: 'logins/logins.enc', aad: 'transoil:logins', check: (d) => Array.isArray(d.users) && d.users.length > 0 },
  { path: 'logins/kalkulation.enc', aad: 'transoil:kalkulation', check: (d) => !!d && typeof d === 'object' },
];

async function move(from, to, log = console.log) {
  for (const f of FILES) {
    if (await to.getFile(f.path)) { log(f.path + ': liegt schon im neuen Speicher.'); continue; }
    const old = await from.getFile(f.path);
    if (!old) { log(f.path + ': im alten Repo nicht vorhanden.'); continue; }
    const outer = JSON.parse(old.content.toString('utf8'));
    const plain = open(from.fileKey, outer.box, f.aad);
    if (!f.check(JSON.parse(plain.toString('utf8')))) throw new Error(f.path + ': unerwarteter Inhalt, nichts übernommen.');
    const next = { ...outer, box: seal(to.fileKey, plain, f.aad) };
    await to.putFile(f.path, Buffer.from(JSON.stringify(next, null, 1), 'utf8'), null, 'TransOil: Umzug in den privaten Speicher');
    const back = await to.getFile(f.path);
    if (!back || !open(to.fileKey, JSON.parse(back.content.toString('utf8')).box, f.aad).equals(plain)) throw new Error(f.path + ': Kontrolle nach dem Umzug fehlgeschlagen.');
    log(f.path + ': umgezogen und geprüft.');
  }
}

if (require.main === module) {
  const env = (n) => (process.env[n] || '').trim();
  const mk = (repo, token, key) => new LoginStore({ ...config.logins, repo, token, fileKey: fileKeyFrom(key), fetch: (...a) => fetch(...a) });
  move(mk('ATLAS', env('ALT_TOKEN'), env('LOGIN_FILE_KEY')), mk(config.logins.repo, env('TRESOR_TOKEN'), env('TRESOR_KEY')))
    .catch((e) => { console.error('::error::' + e.message); process.exit(1); });
}
module.exports = { move };
