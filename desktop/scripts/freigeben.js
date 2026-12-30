'use strict';
// Ersatzweg zum Veröffentlichen, falls das Terminal Dev einmal nicht geht (Workflow „Version veröffentlichen“).
// Aufruf: node scripts/freigeben.js <Version> normal|klein|zurueck
const config = require('../config');
const F = require('../lib/freigabe');

const [version, art] = process.argv.slice(2), { owner, repo } = config.logins, base = 'https://api.github.com/repos/' + owner + '/' + repo;
async function ruf(p, o = {}) {
  const r = await fetch(base + p, { ...o, headers: { Authorization: 'Bearer ' + (process.env.TRESOR_TOKEN || '').trim(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
  if (!r.ok) throw new Error((o.method || 'GET') + ' ' + p + ': Fehler ' + r.status);
  return r.json();
}
const umbenennen = (id, name) => ruf('/releases/assets/' + id, { method: 'PATCH', body: JSON.stringify({ name }) });
(async () => {
  if (!/^\d+\.\d+\.\d+$/.test(version || '') || !['normal', 'klein', 'zurueck'].includes(art)) throw new Error('Aufruf: freigeben.js <Version> normal|klein|zurueck');
  const l = F.versionen(await ruf('/releases?per_page=50'), config.updates.channel);
  if (art === 'zurueck') await F.zuruecknehmen(l, version, umbenennen); else await F.veroeffentlichen(l, version, art === 'klein', umbenennen);
  console.log('Version ' + version + (art === 'zurueck' ? ' zurückgenommen.' : ' veröffentlicht (' + art + ').'));
})().catch((e) => { console.error('::error::' + e.message); process.exit(1); });
