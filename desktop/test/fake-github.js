'use strict';
// Kleiner Ersatz für die GitHub-Contents-API (für Tests).
const crypto = require('crypto');

function fakeGitHub(token) {
  const files = new Map(); // path -> {content: Buffer, sha}
  const calls = [];
  async function fetch(url, opts = {}) {
    const u = new URL(url);
    const m = /^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/.exec(u.pathname);
    calls.push({ method: opts.method || 'GET', path: m && decodeURIComponent(m[3]) });
    const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
    if ((opts.headers || {}).Authorization !== 'Bearer ' + token) return res(401, { message: 'Bad credentials' });
    if (!m) return res(404, {});
    const p = m[3].split('/').map(decodeURIComponent).join('/');
    if ((opts.method || 'GET') === 'GET') {
      const f = files.get(p);
      return f ? res(200, { content: f.content.toString('base64').replace(/(.{60})/g, '$1\n'), sha: f.sha }) : res(404, { message: 'Not Found' });
    }
    if (opts.method === 'PUT') {
      const body = JSON.parse(opts.body);
      const f = files.get(p);
      if (f && body.sha !== f.sha) return res(409, { message: 'sha mismatch' });
      if (!f && body.sha) return res(422, { message: 'sha given' });
      const content = Buffer.from(body.content, 'base64');
      const sha = crypto.createHash('sha1').update(content).digest('hex');
      files.set(p, { content, sha });
      return res(f ? 200 : 201, { content: { sha } });
    }
    return res(405, {});
  }
  return { fetch, files, calls };
}

module.exports = { fakeGitHub };
