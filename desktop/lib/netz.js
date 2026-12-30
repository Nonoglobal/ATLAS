'use strict';
// Netzzugriff über die Electron-Sitzung (nimmt den Proxy von Windows), benutzt vom Programm und vom Hintergrundlauf.
function netz(net, ses) {
  return {
    fetch: (url, opts) => ses.fetch(url, { ...opts, cache: 'no-store', bypassCustomProtocolHandlers: true }),
    // Weiterleitung nur ermitteln, nicht folgen (sonst ginge der Zugang mit)
    locate: (url, headers) => new Promise((resolve, reject) => {
      const req = net.request({ url, session: ses, redirect: 'manual', useSessionCookies: false });
      for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
      let done = false;
      req.on('redirect', (status, method, redirectUrl) => { done = true; resolve(redirectUrl); req.abort(); });
      req.on('response', (res) => { if (!done) { done = true; resolve(null); } res.on('data', () => {}); res.on('error', () => {}); });
      req.on('error', (err) => { if (!done) { done = true; reject(err); } });
      req.on('abort', () => { if (!done) { done = true; resolve(null); } });
      req.end();
    }),
  };
}
module.exports = { netz };
