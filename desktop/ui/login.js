'use strict';
(function () {
  const api = window.transoilAuth;
  const view = document.getElementById('view');
  const konto = location.hash === '#konto';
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

  // ---------- Erstes Einrichten ----------
  function setupView() {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Konto anlegen');
    render(
      h('h1', {}, 'Willkommen bei TransOil'),
      h('p', {}, 'Auf diesem PC wird genau ein Konto eingerichtet. Danach ist das Programm nur mit diesem Passwort zugänglich, alle Daten werden verschlüsselt gespeichert.'),
      form(async () => {
        if (val('pw1') !== val('pw2')) return setMsg(m, 'Die Passwörter stimmen nicht überein.');
        await busy(btn, async () => {
          const r = await api.setup(val('name'), val('pw1'));
          if (!r.ok) return setMsg(m, r.error);
          st = await api.status();
          if (r.recoveryCode) codeView(r.recoveryCode, () => afterSetup());
          else afterSetup();
        });
      },
      h('label', { for: 'name' }, 'Name'),
      h('input', { id: 'name', type: 'text', autocomplete: 'name', maxlength: '60' }),
      ...pwField('pw1', 'Passwort (mindestens ' + st.minLength + ' Zeichen)', 'new-password'),
      ...pwField('pw2', 'Passwort wiederholen', 'new-password'),
      btn, m),
    );
  }

  function afterSetup() {
    if (st.helloAvailable) helloOfferView(); else finish();
  }

  async function finish() {
    const r = await api.finish();
    if (r && !r.ok) render(h('p', { class: 'msg error' }, r.error));
  }

  // ---------- Wiederherstellungscode anzeigen (nur im Code-Modus) ----------
  function codeView(code, next) {
    const btn = h('button', { class: 'btn', type: 'button', disabled: true, on: { click: next } }, 'Weiter');
    const cb = h('input', { type: 'checkbox', id: 'ok', on: { change: () => { btn.disabled = !cb.checked; } } });
    const copy = h('button', { class: 'btn alt', type: 'button', on: { click: async () => {
      try { await navigator.clipboard.writeText(code); copy.textContent = 'Kopiert ✓'; } catch (e) { copy.textContent = 'Kopieren nicht möglich'; }
    } } }, 'Code kopieren');
    render(
      h('h1', {}, 'Ihr Wiederherstellungscode'),
      h('p', {}, 'Falls Sie Ihr Passwort vergessen, kommen Sie nur mit diesem Code wieder an Ihre Daten. Bitte aufschreiben und sicher aufbewahren. Er wird nur jetzt angezeigt.'),
      h('div', { class: 'code' }, code),
      copy,
      h('label', { class: 'check' }, cb, 'Ich habe den Code sicher notiert.'),
      btn,
    );
  }

  // ---------- Windows Hello anbieten ----------
  function helloOfferView() {
    const m = msgEl();
    const yes = h('button', { class: 'btn', type: 'button', on: { click: () => busy(yes, async () => {
      setMsg(m, 'Bitte im Windows-Hello-Fenster bestätigen …', true);
      const r = await api.helloEnable();
      if (!r.ok) return setMsg(m, r.error);
      setMsg(m, 'Windows Hello ist eingerichtet.', true);
      setTimeout(finish, 600);
    }) } }, h('span', { class: 'ico' }, '☺'), 'Windows Hello einrichten');
    render(
      h('h1', {}, 'Schneller anmelden?'),
      h('p', {}, 'Dieser PC unterstützt Windows Hello. Sie können sich dann auch mit Fingerabdruck, Gesichtserkennung oder Windows-PIN anmelden. Das Passwort funktioniert weiterhin.'),
      yes,
      h('button', { class: 'btn alt', type: 'button', on: { click: finish } }, 'Später'),
      m,
    );
  }

  // ---------- Anmelden ----------
  function loginView(note) {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Anmelden');
    const initial = (st.user || '?').trim().charAt(0).toUpperCase();
    const nodes = [
      h('div', { class: 'user' }, h('div', { class: 'avatar' }, initial), h('div', {}, h('h1', {}, st.user || 'Anmeldung'), h('p', { class: 'small', style: false }, 'Bitte anmelden'))),
      form(async () => {
        await busy(btn, async () => {
          const r = await api.login(val('pw'));
          if (!r.ok) { setMsg(m, r.error); const f = document.getElementById('pw'); if (f) { f.value = ''; f.focus(); } return; }
          if (r.recoveryCode) { st = await api.status(); codeView(r.recoveryCode, finish); }
        });
      }, ...pwField('pw', 'Passwort'), btn),
    ];
    if (st.helloEnrolled) {
      const hb = h('button', { class: 'btn alt', type: 'button', on: { click: () => busy(hb, async () => {
        setMsg(m, 'Bitte im Windows-Hello-Fenster bestätigen …', true);
        const r = await api.helloLogin();
        if (!r.ok) setMsg(m, r.error);
      }) } }, h('span', { class: 'ico' }, '☺'), 'Mit Windows Hello anmelden');
      nodes.push(hb);
    }
    nodes.push(m, h('button', { class: 'link', type: 'button', on: { click: recoverView } }, 'Passwort vergessen?'));
    render(...nodes);
    if (note) setMsg(m, note, true);
  }

  // ---------- Passwort vergessen ----------
  function recoverView() {
    const m = msgEl();
    const isCode = st.recoveryType === 'code';
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Weiter');
    render(
      h('h1', {}, 'Passwort vergessen'),
      h('p', {}, isCode ? 'Geben Sie Ihren Wiederherstellungscode ein. Danach legen Sie ein neues Passwort fest.'
        : 'Geben Sie das Notfall-Passwort ein. Danach legen Sie ein neues Passwort fest.'),
      form(async () => {
        await busy(btn, async () => {
          const r = await api.recover(val('rec'));
          if (!r.ok) return setMsg(m, r.error);
          newPasswordView();
        });
      },
      h('label', { for: 'rec' }, isCode ? 'Wiederherstellungscode' : 'Notfall-Passwort'),
      h('input', { id: 'rec', type: isCode ? 'text' : 'password', autocomplete: 'off', spellcheck: 'false' }),
      btn, m),
      h('button', { class: 'link', type: 'button', on: { click: () => loginView() } }, 'Zurück zur Anmeldung'),
    );
  }

  function newPasswordView() {
    const m = msgEl();
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Passwort speichern');
    render(
      h('h1', {}, 'Neues Passwort festlegen'),
      h('p', {}, 'Bitte ein neues Passwort wählen. Ab jetzt gilt nur noch dieses.'),
      form(async () => {
        if (val('pw1') !== val('pw2')) return setMsg(m, 'Die Passwörter stimmen nicht überein.');
        await busy(btn, async () => {
          const r = await api.setNewPassword(val('pw1'));
          if (!r.ok) return setMsg(m, r.error);
          if (r.recoveryCode) codeView(r.recoveryCode, finish);
        });
      },
      ...pwField('pw1', 'Neues Passwort (mindestens ' + st.minLength + ' Zeichen)', 'new-password'),
      ...pwField('pw2', 'Neues Passwort wiederholen', 'new-password'),
      btn, m),
    );
  }

  // ---------- Konto-Einstellungen (aus dem Menü) ----------
  function kontoView() {
    const m1 = msgEl(), m2 = msgEl(), m3 = msgEl();
    const save = h('button', { class: 'btn', type: 'submit' }, 'Passwort ändern');
    const nodes = [
      h('h1', {}, 'Konto: ' + (st.user || '')),
      h('p', { class: 'small' }, 'Alle Daten liegen verschlüsselt auf diesem PC.'),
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
      h('h1', {}, 'Windows Hello', h('span', { class: 'badge' + (st.helloEnrolled ? ' on' : '') }, st.helloEnrolled ? 'aktiv' : 'aus')),
    ];
    if (!st.helloAvailable && !st.helloEnrolled) {
      nodes.push(h('p', { class: 'small' }, 'Auf diesem Gerät ist Windows Hello (Fingerabdruck, Gesicht oder PIN) nicht eingerichtet. Das geht in den Windows-Einstellungen unter Konten › Anmeldeoptionen.'));
    } else if (st.helloEnrolled) {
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
      nodes.push(h('p', { class: 'small' }, 'Zusätzlich zum Passwort mit Fingerabdruck, Gesicht oder Windows-PIN anmelden.'), on, m2);
    }
    if (st.recoveryType === 'code') {
      const renew = h('button', { class: 'btn alt', type: 'submit' }, 'Neuen Wiederherstellungscode erzeugen');
      nodes.push(h('div', { class: 'sep' }), h('h1', {}, 'Wiederherstellungscode'),
        h('p', { class: 'small' }, 'Der alte Code wird dabei ungültig.'),
        form(async () => {
          await busy(renew, async () => {
            const r = await api.renewRecovery(val('rpw'));
            if (!r.ok) return setMsg(m3, r.error);
            codeView(r.recoveryCode, () => kontoView());
          });
        }, ...pwField('rpw', 'Passwort zur Bestätigung'), renew, m3));
    }
    nodes.push(h('button', { class: 'link', type: 'button', on: { click: () => api.close() } }, 'Schließen'));
    nodes.push(h('div', { class: 'foot' }, 'TransOil ' + st.version + ' · Daten verschlüsselt in ' + st.dataDir));
    render(...nodes);
  }

  async function init() {
    st = await api.status();
    if (konto) {
      document.title = 'Konto – TransOil';
      if (st.unlocked) kontoView(); else api.close();
      return;
    }
    if (!st.exists) setupView();
    else if (st.unlocked && st.mustSetPassword) newPasswordView();
    else loginView();
  }

  init();
})();
