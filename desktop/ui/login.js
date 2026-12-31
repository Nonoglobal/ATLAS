'use strict';
(function () {
  const api = window.transoilAuth;
  const view = document.getElementById('view');
  const konto = location.hash === '#konto';
  const sicherheit = location.hash === '#sicherheit';
  const updatePage = location.hash === '#update';
  const newsPage = location.hash === '#neu';
  let st = null;

  // kleines DOM-Hilfsmittel (kein innerHTML mit Benutzertext)
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === 'class') el.className = v;
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }

  function render(...nodes) {
    view.replaceChildren(...nodes);
    const f = view.querySelector('input:not([type=checkbox])');
    if (f) f.focus();
  }

  function msgEl() { return h('div', { class: 'msg', role: 'status' }); }
  function setMsg(el, text, ok) { el.textContent = text || ''; el.className = 'msg ' + (ok ? 'success' : 'error'); }

  async function busy(btn, fn) {
    const old = btn.textContent;
    btn.disabled = true; btn.textContent = 'Bitte warten …';
    try { return await fn(); } finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = old; } }
  }

  function pwField(id, label, autocomplete) {
    return [h('label', { for: id }, label), h('input', { id, type: 'password', autocomplete: autocomplete || 'current-password' })];
  }

  const val = (id) => document.getElementById(id).value;

  function form(onSubmit, ...kids) {
    return h('form', { on: { submit: (e) => { e.preventDefault(); onSubmit(e); } } }, ...kids);
  }

  const link = (text, fn) => h('button', { class: 'link', type: 'button', on: { click: fn } }, text);

  function notConfigured() {
    render(
      h('h1', {}, 'Login-Speicher nicht eingerichtet'),
      h('p', {}, 'Diese Version des Programms hat keinen Zugang zum Login-Speicher. Bitte die aktuelle Version installieren.'),
    );
  }

  // Nach der Anmeldung: noch etwas zu tun?
  function next(r) {
    if (r.need === 'grant') grantView();
    else if (r.need === 'restore') restoreView(r.error);
    else if (r.legacy) legacyView();
  }

  // ---------- Anmelden ----------
  function loginView(note, name) {
    if (!st.configured) return notConfigured();
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Anmelden');
    const nodes = [
      h('h1', {}, st.paused ? 'Gesperrt' : 'Anmelden'),
      h('p', { class: 'small' }, st.paused ? 'TransOil hat sich in der Pause gesperrt. Alles Offene ist noch da.' : 'Mit Ihrem TransOil-Login.'),
      form(async () => {
        await busy(btn, async () => {
          const r = await api.login(val('user'), val('pw'));
          if (!r.ok) { setMsg(m, r.error); const f = document.getElementById('pw'); if (f) { f.value = ''; f.focus(); } return; }
          next(r);
        });
      },
      h('label', { for: 'user' }, 'Nutzername'),
      h('input', { id: 'user', type: 'text', autocomplete: 'username', value: name || st.lastUser || '', spellcheck: 'false' }),
      ...pwField('pw', 'Passwort'), btn),
    ];
    if (st.helloUser) {
      const hb = h('button', { class: 'btn alt', type: 'button', on: { click: () => busy(hb, async () => {
        setMsg(m, 'Bitte im Windows-Hello-Fenster bestätigen …', true);
        const r = await api.helloLogin();
        if (!r.ok) return setMsg(m, r.error);
        setMsg(m, '');
        next(r);
      }) } }, h('span', { class: 'ico' }, '☺'), 'Windows Hello (' + st.helloUser + ')');
      nodes.push(hb);
    }
    nodes.push(m, h('div', { class: 'links' }, link('Login anlegen', createView), link('Passwort vergessen?', recoverView)));
    render(...nodes);
    // Fokus aufs Passwort, wenn der Name schon da ist
    if (val('user')) document.getElementById('pw').focus();
    if (note) setMsg(m, note, true);
  }

  // ---------- Pause und „erst updaten, dann arbeiten“ (gesteuert vom TransOil Terminal Dev) ----------
  let gesperrt = '';
  function sperreView(s) {
    const kenn = JSON.stringify(s);
    if (kenn === gesperrt) return;
    gesperrt = kenn;
    if (s.art === 'pflicht') return pflichtView(s);
    const bis = new Date(s.bis), heute = bis.toDateString() === new Date().toDateString();
    render(
      h('div', { class: 'ruhe', 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {}), h('b', {})),
      h('div', { class: 'mitte' },
        h('h1', {}, 'TransOil macht kurz Pause'),
        h('p', {}, s.text || 'Das Programm wird gerade aktualisiert.'),
        h('p', { class: 'small' }, 'Voraussichtlich bis ' + (heute ? '' : bis.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' }) + ', ') + bis.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }) + ' Uhr. Es geht von selbst weiter.'),
        st.paused ? h('p', { class: 'small' }, 'Alles, was offen war, ist noch da.') : null),
    );
  }

  function pflichtView(s) {
    const m = msgEl();
    const bar = h('div', { class: 'bar' }, h('span', {}));
    const prog = h('div', { class: 'prog hidden' }, bar, h('div', { class: 'small pct' }, ''));
    const go = h('button', { class: 'btn', type: 'button' }, 'Jetzt aktualisieren');
    go.addEventListener('click', async () => {
      go.disabled = true; go.textContent = 'Wird heruntergeladen …';
      prog.classList.remove('hidden');
      setMsg(m, '');
      const r = await api.updateInstall();
      if (!r.ok) { go.disabled = false; go.textContent = 'Nochmal versuchen'; prog.classList.add('hidden'); return setMsg(m, r.error); }
      go.textContent = 'Wird installiert …';
      setMsg(m, 'TransOil schließt sich jetzt, installiert Version ' + r.version + ' und startet von selbst neu.', true);
    });
    api.onUpdateProgress((pct) => { bar.firstChild.style.width = pct + '%'; prog.querySelector('.pct').textContent = pct + ' %'; });
    render(
      h('h1', {}, 'Zuerst kurz aktualisieren'),
      h('p', {}, 'Auf diesem PC fehlen wichtige Updates. Es ist nur ein Schritt: Die neueste Version bringt alle auf einmal mit.'),
      h('div', { class: 'upd' }, h('b', {}, 'Version ' + s.version), ' statt ' + st.version + (s.size ? ' · ' + Math.round(s.size / 1048576) + ' MB' : '')),
      h('p', { class: 'small' }, 'Deine Daten und Logins bleiben erhalten. Danach startet TransOil von selbst neu.' + (st.paused ? ' Rechnungen, die in der Ablage offen sind, gehen dabei verloren.' : '')),
      go, prog, m);
  }

  api.onSperre(async () => {
    if (konto || sicherheit || updatePage || newsPage) return;
    st = await api.status();
    if (st.sperre) sperreView(st.sperre);
    else if (gesperrt) { gesperrt = ''; if (st.legacyPending) legacyView(); else loginView(); }
  });

  // ---------- Login an diesem PC freischalten ----------
  function grantView() {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Freischalten');
    render(
      h('h1', {}, 'PC freischalten'),
      h('p', {}, 'Die Daten auf diesem PC sind verschlüsselt, und Ihr Login hat hier noch keinen Zugang. Das ist nur einmal nötig.'),
      h('p', { class: 'small' }, 'Entweder das Notfall-Passwort eingeben und den Nutzernamen leer lassen. Oder jemand, der an diesem PC schon arbeitet, gibt seinen Login ein.'),
      form(async () => {
        await busy(btn, async () => {
          const r = await api.grant(val('gu'), val('gp'));
          if (!r.ok) return setMsg(m, r.error);
          next(r);
        });
      },
      h('label', { for: 'gu' }, 'Nutzername (leer bei Notfall-Passwort)'),
      h('input', { id: 'gu', type: 'text', autocomplete: 'off', spellcheck: 'false' }),
      ...pwField('gp', 'Passwort', 'off'), btn, m),
      link('Zurück zur Anmeldung', async () => { await api.cancelWaiting(); st = await api.status(); loginView(); }),
    );
  }

  // ---------- Daten nicht lesbar: leer neu anfangen ----------
  function restoreView(why) {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'button', on: { click: () => busy(btn, async () => {
      const r = await api.startEmpty();
      if (!r.ok) return setMsg(m, r.error);
      next(r);
    }) } }, 'Leer neu anfangen');
    render(
      h('h1', {}, 'Daten nicht lesbar'),
      h('p', {}, String(why || '') + ' Die jetzigen Dateien werden nicht gelöscht, sondern zur Seite gelegt. Hast du im Heizöl-Lager eine Sicherung heruntergeladen, kannst du sie danach dort wieder importieren.'),
      btn, m,
      link('Zurück zur Anmeldung', async () => { await api.cancelWaiting(); st = await api.status(); loginView(); }),
    );
  }

  // ---------- Login anlegen ----------
  function createView() {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Login anlegen');
    render(
      h('h1', {}, 'Login anlegen'),
      h('p', { class: 'small' }, 'Neue Nutzer brauchen das Login-Genehmigungspasswort. Ist noch keines festgelegt, gilt das Notfall-Passwort.'),
      form(async () => {
        if (val('pw1') !== val('pw2')) return setMsg(m, 'Die Passwörter stimmen nicht überein.');
        await busy(btn, async () => {
          const r = await api.createUser(val('user'), val('full'), val('pw1'), val('appr'));
          if (!r.ok) return setMsg(m, r.error);
          loginView('Login „' + r.name + '“ angelegt. Jetzt anmelden.', r.name);
        });
      },
      h('label', { for: 'full' }, 'Vor- und Nachname (steht auf der Liefernotiz)'),
      h('input', { id: 'full', type: 'text', autocomplete: 'name', maxlength: '80' }),
      h('label', { for: 'user' }, 'Nutzername'),
      h('input', { id: 'user', type: 'text', autocomplete: 'off', maxlength: '40', spellcheck: 'false' }),
      ...pwField('pw1', 'Passwort (mindestens ' + st.minLength + ' Zeichen)', 'new-password'),
      ...pwField('pw2', 'Passwort wiederholen', 'new-password'),
      h('div', { class: 'sep' }),
      ...pwField('appr', 'Login-Genehmigungspasswort', 'off'),
      btn, m),
      link('Zurück zur Anmeldung', () => loginView()),
    );
  }

  // ---------- Passwort vergessen ----------
  function recoverView() {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Neues Passwort speichern');
    render(
      h('h1', {}, 'Passwort vergessen'),
      h('p', { class: 'small' }, 'Mit dem Notfall-Passwort ein neues Passwort für Ihren Login festlegen.'),
      form(async () => {
        if (val('pw1') !== val('pw2')) return setMsg(m, 'Die neuen Passwörter stimmen nicht überein.');
        await busy(btn, async () => {
          const r = await api.recover(val('user'), val('rec'), val('pw1'));
          if (!r.ok) return setMsg(m, r.error);
          next(r);
        });
      },
      h('label', { for: 'user' }, 'Nutzername'),
      h('input', { id: 'user', type: 'text', autocomplete: 'username', value: st.lastUser || '', spellcheck: 'false' }),
      ...pwField('rec', 'Notfall-Passwort', 'off'),
      ...pwField('pw1', 'Neues Passwort (mindestens ' + st.minLength + ' Zeichen)', 'new-password'),
      ...pwField('pw2', 'Neues Passwort wiederholen', 'new-password'),
      btn, m),
      link('Zurück zur Anmeldung', () => loginView()),
    );
  }

  // ---------- Daten aus der Vorversion ----------
  function legacyView() {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Daten übernehmen');
    render(
      h('h1', {}, 'Daten aus der Vorversion'),
      h('p', {}, 'Auf diesem PC liegen noch Daten aus der ersten Version (z. B. Lager-Buchungen). Zum Übernehmen bitte das damalige Passwort oder das Notfall-Passwort eingeben.'),
      form(async () => {
        await busy(btn, async () => {
          const r = await api.legacyImport(val('old'));
          if (!r.ok) setMsg(m, r.error);
        });
      }, ...pwField('old', 'Damaliges Passwort oder Notfall-Passwort', 'off'), btn, m),
      link('Später', async () => { const r = await api.legacySkip(); if (!r.ok) setMsg(m, r.error); }),
    );
  }

  // ---------- Darstellung: leichter Modus für schwächere PCs (lib/leistung.js) ----------
  function tempoTeil() {
    const m = msgEl(), text = h('p', { class: 'small' }), wahl = h('div', { class: 'wahl', role: 'group', 'aria-label': 'Darstellung' });
    const zeigen = (l) => {
      text.textContent = l.wahl === 'auto'
        ? (l.leicht ? 'TransOil läuft auf diesem PC im leichten Modus (' + l.grund + ').' : 'TransOil zeigt auf diesem PC alle Bewegungen. Ruckelt es, schaltet es von selbst auf den leichten Modus.')
        : (l.leicht ? 'Ohne Bewegungen und Ladevideo, Seiten sind sofort da.' : 'Immer alle Bewegungen, auch wenn der PC damit langsamer wird.');
      wahl.replaceChildren(...[['auto', 'Automatisch'], ['leicht', 'Leicht'], ['voll', 'Voll']].map(([k, name]) => h('button', {
        type: 'button', class: k === l.wahl ? 'an' : '', 'aria-pressed': String(k === l.wahl), 'data-wahl': k,
        on: { click: async () => {
          const r = await api.setLeistung(k);
          if (!r.ok) return setMsg(m, r.error);
          st.leistung = r.leistung; zeigen(r.leistung);
          setMsg(m, 'Gespeichert. Offene Seiten wechseln, sobald du sie neu öffnest.', true);
        } },
      }, name)));
    };
    zeigen(st.leistung);
    return [h('div', { class: 'sep' }), h('h1', {}, 'Darstellung', h('span', { class: 'badge' }, 'nur dieser PC')), text, wahl, m];
  }

  // ---------- Konto-Einstellungen (aus dem Menü) ----------
  function kontoView() {
    const m1 = msgEl(), m2 = msgEl();
    const helloMine = !!st.helloUser && st.helloUser.toLowerCase() === String(st.user).toLowerCase();
    const save = h('button', { class: 'btn', type: 'submit' }, 'Passwort ändern');
    const nodes = [
      h('h1', {}, st.fullName || st.user || 'Konto'),
      h('p', { class: 'small' }, 'Angemeldet als ' + st.user + '. Das Passwort gilt auf allen PCs.'),
      form(async () => {
        if (val('n1') !== val('n2')) return setMsg(m1, 'Die neuen Passwörter stimmen nicht überein.');
        await busy(save, async () => {
          const r = await api.changePassword(val('old'), val('n1'));
          if (!r.ok) return setMsg(m1, r.error);
          ['old', 'n1', 'n2'].forEach((id) => { document.getElementById(id).value = ''; });
          setMsg(m1, 'Passwort geändert.', true);
        });
      },
      ...pwField('old', 'Bisheriges Passwort'),
      ...pwField('n1', 'Neues Passwort', 'new-password'),
      ...pwField('n2', 'Neues Passwort wiederholen', 'new-password'),
      save, m1),
      h('div', { class: 'sep' }),
      h('h1', {}, 'Windows Hello', h('span', { class: 'badge' + (helloMine ? ' on' : '') }, helloMine ? 'aktiv' : 'aus')),
    ];
    if (!st.helloAvailable && !helloMine) {
      nodes.push(h('p', { class: 'small' }, 'Auf diesem Gerät ist Windows Hello (Fingerabdruck, Gesicht oder PIN) nicht eingerichtet. Das geht in den Windows-Einstellungen unter Konten › Anmeldeoptionen.'));
    } else if (helloMine) {
      const off = h('button', { class: 'btn alt', type: 'button', on: { click: () => busy(off, async () => {
        const r = await api.helloDisable();
        if (!r.ok) return setMsg(m2, r.error);
        st = await api.status(); kontoView();
      }) } }, 'Windows Hello ausschalten');
      nodes.push(h('p', { class: 'small' }, 'Anmeldung mit Fingerabdruck, Gesicht oder Windows-PIN ist aktiv.'), off, m2);
    } else {
      const on = h('button', { class: 'btn', type: 'button', on: { click: () => busy(on, async () => {
        setMsg(m2, 'Bitte im Windows-Hello-Fenster bestätigen …', true);
        const r = await api.helloEnable();
        if (!r.ok) return setMsg(m2, r.error);
        st = await api.status(); kontoView();
      }) } }, 'Windows Hello einschalten');
      nodes.push(h('p', { class: 'small' }, 'An diesem PC zusätzlich mit Fingerabdruck, Gesicht oder Windows-PIN anmelden.' +
        (st.helloUser ? ' (Ersetzt Windows Hello von ' + st.helloUser + '.)' : '')), on, m2);
    }
    nodes.push(...tempoTeil());
    nodes.push(h('button', { class: 'link', type: 'button', on: { click: () => api.close() } }, 'Schließen'));
    nodes.push(h('div', { class: 'foot' }, 'TransOil ' + st.version + ' · Daten verschlüsselt in ' + st.dataDir));
    render(...nodes);
  }

  // ---------- Sicherheit: Notfall- und Genehmigungspasswort ----------
  const two = (a, b, m) => (val(a) === val(b) ? true : (setMsg(m, 'Die neuen Passwörter stimmen nicht überein.'), false));
  const clear = (...ids) => ids.forEach((id) => { document.getElementById(id).value = ''; });

  async function securityView() {
    const sec = await api.securityStatus();
    const min = '(mindestens ' + st.minLength + ' Zeichen)';
    const nodes = [];

    // 1. Notfall-Passwort
    const m2 = msgEl();
    const rec = h('button', { class: 'btn', type: 'submit' }, 'Notfall-Passwort ändern');
    // 2. Genehmigungspasswort
    const m3 = msgEl();
    const app = h('button', { class: 'btn', type: 'submit' }, sec.approvalSet ? 'Genehmigungspasswort ändern' : 'Genehmigungspasswort festlegen');
    if (!sec.online) nodes.push(h('h1', {}, 'Sicherheit'), h('p', { class: 'small' }, 'Notfall- und Genehmigungspasswort lassen sich nur mit Internet ändern.'));
    else {
      nodes.push(
        h('h1', {}, 'Notfall-Passwort', h('span', { class: 'badge' + (sec.recoverySet ? ' on' : '') }, sec.recoverySet ? 'neu festgelegt' : 'bitte ändern')),
        h('p', { class: 'small' }, 'Hilft, wenn ein Passwort vergessen wurde. Bitte auf Papier an einem sicheren Ort aufbewahren: Sind Login- und Notfall-Passwort weg, kann niemand die Daten öffnen.'),
        form(async () => {
          if (!two('r1', 'r2', m2)) return;
          await busy(rec, async () => {
            const r = await api.setRecovery(val('r0'), val('r1'));
            if (!r.ok) return setMsg(m2, r.error);
            clear('r0', 'r1', 'r2'); setMsg(m2, 'Neues Notfall-Passwort gilt ab sofort auf allen PCs.', true);
          });
        }, ...pwField('r0', 'Bisheriges Notfall-Passwort', 'off'), ...pwField('r1', 'Neues Notfall-Passwort ' + min, 'new-password'),
        ...pwField('r2', 'Wiederholen', 'new-password'), rec, m2),
        h('div', { class: 'sep' }),
        h('h1', {}, 'Genehmigungspasswort', h('span', { class: 'badge' + (sec.approvalSet ? ' on' : '') }, sec.approvalSet ? 'festgelegt' : 'fehlt')),
        h('p', { class: 'small' }, 'Damit lassen sich neue Logins anlegen. Das alte gilt nicht mehr.'),
        form(async () => {
          if (!two('a1', 'a2', m3)) return;
          await busy(app, async () => {
            const r = await api.setApproval(val('a0'), val('a1'));
            if (!r.ok) return setMsg(m3, r.error);
            clear('a0', 'a1', 'a2'); setMsg(m3, 'Genehmigungspasswort gespeichert.', true);
          });
        }, ...pwField('a0', 'Notfall-Passwort', 'off'), ...pwField('a1', 'Neues Genehmigungspasswort ' + min, 'new-password'),
        ...pwField('a2', 'Wiederholen', 'new-password'), app, m3));
    }

    nodes.push(h('button', { class: 'link', type: 'button', on: { click: () => api.close() } }, 'Schließen'));
    render(...nodes);
    window.scrollTo(0, 0);
  }

  // ---------- Programm-Update ----------
  function fmtDate(iso) {
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  }

  async function updateView(r) {
    const m = msgEl();
    const close = h('button', { class: 'link', type: 'button', on: { click: () => api.close() } }, 'Schließen');
    if (!r) {
      render(h('h1', {}, 'Programm-Update'), h('p', { class: 'small' }, 'Suche nach Updates …'));
      try { r = await api.updateCheck(); } catch (err) { r = { ok: false, error: String(err && err.message || err) }; }
    }
    const head = [h('h1', {}, 'Programm-Update'), h('p', { class: 'small' }, 'Installiert: Version ' + st.version)];
    if (!r.ok) {
      const again = h('button', { class: 'btn alt', type: 'button', on: { click: () => updateView() } }, 'Erneut prüfen');
      render(...head, again, m, close);
      return setMsg(m, r.error);
    }
    if (!r.configured) {
      render(...head, h('p', {}, 'Diese Version kann noch nicht selbst aktualisieren.'), close);
      return;
    }
    if (!r.latest) {
      const again = h('button', { class: 'btn alt', type: 'button', on: { click: () => updateView() } }, 'Erneut prüfen');
      render(...head, h('div', { class: 'upd ok' }, h('b', {}, 'Alles aktuell.'), ' Du hast die neueste Version.'), again, close);
      return;
    }
    const bar = h('div', { class: 'bar' }, h('span', {}));
    const prog = h('div', { class: 'prog hidden' }, bar, h('div', { class: 'small pct' }, ''));
    const go = h('button', { class: 'btn', type: 'button' }, 'Jetzt aktualisieren');
    const date = fmtDate(r.latest.date);
    const mb = r.latest.size ? ' · ' + Math.round(r.latest.size / 1048576) + ' MB' : '';
    go.addEventListener('click', async () => {
      go.disabled = true; go.textContent = 'Wird heruntergeladen …';
      close.disabled = true;
      prog.classList.remove('hidden');
      setMsg(m, '');
      const res = await api.updateInstall();
      if (!res.ok) {
        go.disabled = false; go.textContent = 'Nochmal versuchen'; close.disabled = false;
        prog.classList.add('hidden');
        return setMsg(m, res.error);
      }
      go.textContent = 'Wird installiert …';
      setMsg(m, 'TransOil schließt sich jetzt, installiert Version ' + res.version + ' und startet von selbst neu.', true);
    });
    api.onUpdateProgress((pct) => {
      bar.firstChild.style.width = pct + '%';
      prog.querySelector('.pct').textContent = pct + ' %';
    });
    render(...head,
      h('div', { class: 'upd' }, h('b', {}, 'Version ' + r.latest.version + ' ist da.'), (date ? ' Vom ' + date : '') + mb),
      h('p', { class: 'small' }, 'Das Update wird über die installierte Version gespielt. Deine Daten, Logins und Windows Hello bleiben erhalten. Das Programm schließt sich kurz und startet danach von selbst neu.'),
      go, prog, m, close);
  }

  // ---------- Was ist neu (nach einem Update) ----------
  async function newsView() {
    const r = await api.news();
    if (!r.ok || !r.entries.length) return api.close();
    const nodes = [h('h1', {}, 'Neu in TransOil'), h('p', { class: 'small' }, 'Version ' + r.version + ' ist installiert.')];
    for (const e of r.entries.slice().reverse()) {
      nodes.push(h('div', { class: 'news' },
        h('div', { class: 'nd' }, fmtDate(e.datum)),
        h('b', {}, String(e.titel || '')),
        h('ul', {}, (Array.isArray(e.punkte) ? e.punkte : []).map((p) => h('li', {}, String(p))))));
    }
    const ok = h('button', { class: 'btn', type: 'button', on: { click: () => api.close() } }, 'Alles klar');
    nodes.push(ok);
    render(...nodes);
    ok.focus();
  }

  async function init() {
    st = await api.status();
    if (newsPage) {
      document.title = 'Was ist neu – TransOil';
      if (st.loggedIn) newsView(); else api.close();
      return;
    }
    if (updatePage) {
      document.title = 'Update – TransOil';
      if (st.loggedIn) updateView(); else api.close();
      return;
    }
    if (sicherheit) {
      document.title = 'Sicherheit – TransOil';
      if (st.loggedIn) securityView(); else api.close();
      return;
    }
    if (konto) {
      document.title = 'Konto – TransOil';
      if (st.loggedIn) kontoView(); else api.close();
      return;
    }
    if (st.sperre) sperreView(st.sperre);
    else if (st.legacyPending) legacyView();
    else loginView();
  }

  init();
})();
