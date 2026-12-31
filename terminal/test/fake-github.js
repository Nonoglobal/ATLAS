'use strict';
// Nachgebautes GitHub für die Tests: der Code kommt aus diesem Git-Repo, alles Neue bleibt im Speicher.
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { execFileSync } = require('child_process');

const HAUPT = path.join(__dirname, '..', '..');
const git = (...a) => execFileSync('git', a, { cwd: HAUPT, encoding: 'utf8', maxBuffer: 1 << 28 });
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const GEMERKT = new Map();
const blobSha = (t) => sha1(Buffer.concat([Buffer.from('blob ' + Buffer.byteLength(t) + '\0'), Buffer.from(t)]));

/** @param {object} o { token, basis: Commit für main, extra: Dateien, die auf main dazukommen } */
function fakeGithub({ token = 'test_abcdef', basis = 'HEAD', extra = {}, langsam = 0 } = {}) {
  const S = { token, commits: new Map(), blobs: new Map(), refs: {}, pulls: [], laeufe: [], speicher: new Map(), assets: [], fassungen: [], anfragen: [], baeume: new Map() };
  const baumVon = (sha) => {
    if (S.commits.has(sha)) return S.commits.get(sha).baum;
    if (!S.baeume.has(sha)) S.baeume.set(sha, Object.fromEntries(git('ls-tree', '-r', '-z', sha).split('\0').filter(Boolean).map((z) => { const [m, p] = z.split('\t'); return [p, m.split(' ')[2]]; })));
    return S.baeume.get(sha);
  };
  const inhalt = (blob) => { if (S.blobs.has(blob)) return S.blobs.get(blob); if (!GEMERKT.has(blob)) GEMERKT.set(blob, git('cat-file', 'blob', blob)); return GEMERKT.get(blob); };
  const neuerCommit = (eltern, dateien, message, datum = new Date().toISOString()) => {
    const baum = { ...baumVon(eltern) };
    for (const [p, t] of Object.entries(dateien)) { const b = blobSha(t); S.blobs.set(b, t); baum[p] = b; }
    const sha = sha1(eltern + message + JSON.stringify(baum) + datum);
    S.commits.set(sha, { sha, parents: [{ sha: eltern }], message, baum, datum });
    return sha;
  };
  let kopf = git('rev-parse', basis).trim(), nr = 100;
  if (Object.keys(extra).length) kopf = neuerCommit(kopf, extra, 'Steuerung für das Terminal Dev');
  S.refs.main = kopf;
  const lauf = (sha, conclusion = 'success', event = 'push') => { const l = { run_number: nr++, head_sha: sha, conclusion, status: conclusion ? 'completed' : 'in_progress', event, path: '.github/workflows/desktop-windows.yml', html_url: 'https://github.com/x/y/actions/runs/' + nr }; S.laeufe.unshift(l); return l; };
  const liste = () => {
    const out = []; let s = S.refs.main;
    for (; S.commits.has(s); s = S.commits.get(s).parents[0].sha) { const c = S.commits.get(s); out.push({ sha: s, parents: c.parents, commit: { message: c.message, committer: { date: c.datum } } }); }
    for (const z of git('log', '-100', '--format=%H%x1f%P%x1f%cI%x1f%B%x1e', s).split('\x1e')) { const [h, p, d, m] = z.trim().split('\x1f'); if (h) out.push({ sha: h, parents: p.split(' ').filter(Boolean).map((x) => ({ sha: x })), commit: { message: m, committer: { date: d } } }); }
    return out.slice(0, 100);
  };
  for (const c of liste().filter((x) => x.commit.message.startsWith('Merge')).slice(0, 12).reverse()) lauf(c.sha);
  lauf(kopf);
  const prJson = (p) => ({ number: p.number, title: p.title, state: p.state, merged: !!p.merged, html_url: 'https://github.com/Nonoglobal/ATLAS/pull/' + p.number, created_at: p.created_at, body: p.body, head: { ref: p.ref, sha: p.sha, repo: { full_name: 'Nonoglobal/ATLAS' } } });
  Object.assign(S, { neuerCommit, lauf, dateiVon: (sha, p) => inhalt(baumVon(sha)[p]),
    /** Fertig gebaute Version im Speicher: art 'sig' (veröffentlicht) oder 'wartet' */
    version(v, programm, art) { for (const n of ['TransOil-Seiten-' + v + '-' + programm + '.gz', 'TransOil-Setup-' + v + '.exe']) for (const e of ['', '.' + (n.endsWith('.gz') ? 'wartet' : art)]) S.assets.push({ id: S.assets.length + 1, name: n + e, size: e ? 300 : n.endsWith('.gz') ? 3.4e6 : 98e6, created_at: new Date().toISOString() }); },
    pull(title, ref, dateien) { const sha = neuerCommit(S.refs.main, dateien, title); S.refs[ref] = sha; const p = { number: 200 + S.pulls.length, title, ref, sha, state: 'open', created_at: new Date().toISOString() }; S.pulls.push(p); return p; } });

  function antwort(m, p, q, b) {
    let x;
    const speicher = p.startsWith('/repos/Nonoglobal/TransOil-Speicher');
    p = p.replace(/^\/repos\/Nonoglobal\/(ATLAS|TransOil-Speicher)/, '');
    if (p === '') return [200, { full_name: 'x', permissions: { push: true } }];
    if (speicher) {
      if (p === '/releases') return [200, [{ tag_name: 'desktop-update', assets: S.assets }]];
      if ((x = /^\/releases\/assets\/(\d+)$/.exec(p)) && m === 'PATCH') { const a = S.assets.find((y) => y.id === Number(x[1])); if (!a) return [404, { message: 'Not Found' }]; a.name = b.name; return [200, a]; }
      const f = p.replace('/contents/', '');
      if (m === 'PUT') { const alt = S.speicher.get(f); if ((alt && alt.sha) !== b.sha) return [409, { message: 'conflict' }]; S.speicher.set(f, { content: b.content, sha: sha1(b.content + Math.random()) }); return [200, {}]; }
      if (S.speicher.has(f)) return [200, { path: f, ...S.speicher.get(f) }];
      const l = [...S.speicher].filter(([k]) => k.startsWith(f + '/')).map(([k, v]) => ({ path: k, name: k.split('/').pop(), sha: v.sha }));
      return l.length ? [200, l] : [404, { message: 'Not Found' }];
    }
    if (p === '/releases') return [200, [{ tag_name: 'terminal-dev', assets: S.fassungen.map(({ inhalt: _, ...a }) => a) }]];
    if (p === '/commits') return [200, liste()];
    if ((x = /^\/git\/trees\/(\w+)$/.exec(p))) return [200, { tree: Object.entries(baumVon(x[1])).map(([k, v]) => ({ path: k, sha: v, type: 'blob' })) }];
    if (p === '/pulls' && m === 'GET') return [200, S.pulls.filter((y) => y.state === 'open').map(prJson)];
    if (p === '/pulls') { const y = { number: 200 + S.pulls.length, title: b.title, body: b.body, ref: b.head, sha: S.refs[b.head], state: 'open', created_at: new Date().toISOString() }; S.pulls.push(y); lauf(y.sha, null, 'pull_request'); return [201, prJson(y)]; }
    if ((x = /^\/pulls\/(\d+)(\/merge)?$/.exec(p))) {
      const y = S.pulls.find((z) => z.number === Number(x[1]));
      if (x[2]) { if (b.sha !== y.sha) return [409, { message: 'Head branch was modified' }]; y.merged = true; y.state = 'closed'; const c = S.commits.get(y.sha), neu = neuerCommit(S.refs.main, Object.fromEntries(Object.entries(c.baum).filter(([k, v]) => baumVon(c.parents[0].sha)[k] !== v).map(([k, v]) => [k, inhalt(v)])), 'Merge pull request #' + y.number + ' from x\n\n' + y.title); S.refs.main = neu; lauf(neu, null); return [200, { merged: true }]; }
      if (m === 'PATCH') y.state = b.state;
      return [200, prJson(y)];
    }
    if ((x = /^\/compare\/main\.\.\.(\w+)$/.exec(p))) return [200, { merge_base_commit: { sha: S.commits.get(x[1]).parents[0].sha } }];
    if (/\/runs$/.test(p)) return [200, { workflow_runs: q.get('head_sha') ? S.laeufe.filter((l) => l.head_sha === q.get('head_sha')) : S.laeufe }];
    if (p === '/git/ref/heads/main') return [200, { object: { sha: S.refs.main } }];
    if (p === '/git/blobs') { const roh = Buffer.from(b.content, b.encoding), id = blobSha(roh); S.blobs.set(id, roh); return [201, { sha: id }]; }
    if (p === '/git/trees') { const d = {}; for (const t of b.tree) d[t.path] = t.sha ? S.blobs.get(t.sha) : t.content; const id = sha1(JSON.stringify(b)); S.baeume.set(id, { von: b.base_tree, d }); return [201, { sha: id }]; }
    if (p === '/git/commits') return [201, { sha: neuerCommit(b.parents[0], S.baeume.get(b.tree).d, b.message) }];
    if (p === '/git/refs') { S.refs[b.ref.replace('refs/heads/', '')] = b.sha; return [201, {}]; }
    if ((x = /^\/git\/refs\/heads\/(.+)$/.exec(p)) && m === 'DELETE') { delete S.refs[x[1]]; return [204]; }
    return [404, { message: 'Not Found' }];
  }

  const server = http.createServer((req, res) => {
    const teile = []; req.on('data', (d) => teile.push(d)); req.on('end', () => setTimeout(() => {
      const u = new URL(req.url, 'http://x'), roh = /^\/raw\/Nonoglobal\/ATLAS\/(\w+)\/(.+)$/.exec(u.pathname);
      if (roh) { const b = baumVon(roh[1])[decodeURIComponent(roh[2])]; if (!b) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(inhalt(b)); }
      const f = /^\/repos\/Nonoglobal\/ATLAS\/releases\/assets\/(\d+)$/.exec(u.pathname), fa = f && S.fassungen.find((a) => a.id === Number(f[1]));
      if (fa) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(fa.inhalt); }
      const auth = req.headers.authorization, body = teile.length ? JSON.parse(Buffer.concat(teile)) : null;
      S.anfragen.push(req.method + ' ' + u.pathname);
      const privat = req.method !== 'GET' || u.pathname.includes('TransOil-Speicher');
      let [code, json] = auth && auth !== 'Bearer ' + S.token ? [401, { message: 'Bad credentials' }] : privat && !auth ? [404, { message: 'Not Found' }] : antwort(req.method, u.pathname, u.searchParams, body);
      const text = json === undefined ? '' : JSON.stringify(json), etag = '"' + sha1(text) + '"';
      if (req.method === 'GET' && code === 200 && req.headers['if-none-match'] === etag) { code = 304; }
      res.writeHead(code, { 'content-type': 'application/json', etag }); res.end(code === 304 ? '' : text);
    }, langsam));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => { S.url = 'http://127.0.0.1:' + server.address().port; server.unref(); S.zu = () => { server.closeAllConnections(); server.close(); }; r(S); }));
}
module.exports = { fakeGithub, git, HAUPT };
