'use strict';
// Brücke zwischen den Seiten und dem Programm. Die Seiten bekommen keinen Zugriff auf Node/Dateien,
// nur auf diese wenigen Funktionen.
const { contextBridge, ipcRenderer } = require('electron');

const isApp = location.protocol === 'app:' && location.host === 'transoil';
const isNotePage = isApp && location.pathname === '/__app/liefernotiz.html';
const isAuthPage = isApp && location.pathname.startsWith('/__app/') && !isNotePage;

if (isNotePage) {
  const call = (name, ...args) => ipcRenderer.invoke('note:' + name, ...args);
  contextBridge.exposeInMainWorld('transoilNote', {
    init: () => call('init'),
    print: () => call('print'),
    pdf: (day) => call('pdf', String(day || '')),
    setStil: (v) => call('stil', v === 'anduril' ? 'anduril' : 'standard'),
  });
} else if (isAuthPage) {
  const call = (name, ...args) => ipcRenderer.invoke('auth:' + name, ...args);
  contextBridge.exposeInMainWorld('transoilAuth', {
    status: () => call('status'),
    login: (name, password) => call('login', name, password),
    createUser: (name, fullName, password, approval) => call('createUser', name, fullName, password, approval),
    recover: (name, fallback, newPassword) => call('recover', name, fallback, newPassword),
    legacyImport: (secret) => call('legacyImport', secret),
    legacySkip: () => call('legacySkip'),
    grant: (name, secret) => call('grant', name, secret),
    cancelWaiting: () => call('cancelWaiting'),
    startEmpty: () => call('startEmpty'),
    securityStatus: () => call('securityStatus'),
    setApproval: (recovery, password) => call('setApproval', recovery, password),
    setRecovery: (oldPassword, newPassword) => call('setRecovery', oldPassword, newPassword),
    changePassword: (oldPassword, newPassword) => call('changePassword', oldPassword, newPassword),
    helloLogin: () => call('helloLogin'),
    helloEnable: () => call('helloEnable'),
    helloDisable: () => call('helloDisable'),
    close: () => call('close'),
    setLeistung: (wahl) => call('setLeistung', String(wahl)),
    news: () => call('news'),
    updateCheck: () => call('updateCheck'),
    updateInstall: () => call('updateInstall'),
    onSperre: (cb) => { ipcRenderer.on('auth:sperre', () => cb()); },
    onUpdateProgress: (cb) => { ipcRenderer.on('update:progress', (_e, pct) => cb(Number(pct) || 0)); },
  });
} else if (isApp) {
  contextBridge.exposeInMainWorld('transoilDesktop', {
    isDesktop: true,
    ui: { action: (a) => ipcRenderer.send('ui:action', String(a)) },
    reiter: { start: (page) => ipcRenderer.send('reiter:start', String(page)), ende: (ok) => ipcRenderer.send('reiter:ende', ok === true) },
    user: () => ipcRenderer.sendSync('user:get'),
    anim: () => ipcRenderer.sendSync('anim:should'),
    update: {
      state: () => ipcRenderer.sendSync('update:get'),
      onState: (cb) => { ipcRenderer.on('update:state', (_e, st) => cb({ available: !!(st && st.available), version: String((st && st.version) || '') })); },
      pendingNotice: () => String(ipcRenderer.sendSync('update:notice-pending') || ''),
      onNotice: (cb) => { ipcRenderer.on('update:notice', (_e, n) => cb(String((n && n.version) || ''))); },
      noticeSeen: (v) => ipcRenderer.send('update:notice-seen', String(v || '')),
    },
    // Kleine Meldung des Programms (z. B. Backup gespeichert)
    meldung: { holen: () => ipcRenderer.sendSync('meldung:holen'), onNeu: (cb) => { ipcRenderer.on('meldung', () => cb()); } },
    // Startseite: mittlerer Bildabstand in ms (lib/leistung.js)
    messung: (ms) => ipcRenderer.send('leistung:messung', Number(ms)),
    // Kleines Update: neue Seiten ohne Neustart
    seiten: { holen: () => ipcRenderer.sendSync('seiten:holen'), onNeu: (cb) => { ipcRenderer.on('seiten:neu', (_e, x) => cb({ titel: String((x && x.titel) || ''), zurueck: !!(x && x.zurueck) })); } },
    // Nur für thg.html, geprüft im Hauptprozess
    thg: {
      load: () => ipcRenderer.invoke('thg:load'),
      save: (entry, stand) => ipcRenderer.invoke('thg:save', {
        id: String(entry.id), wer: String(entry.wer), kwh: Number(entry.kwh), art: String(entry.art), halter: String(entry.halter || ''), ort: String(entry.ort || ''), jahr: Number(entry.jahr),
        schaetz: entry.schaetz === true, ab: String(entry.ab || ''),
      }, String(stand || '')),
      remove: (id, stand) => ipcRenderer.invoke('thg:remove', String(id), String(stand || '')),
      // Google-Formular fürs Handy (lib/thg-formular.js)
      formular: {
        stand: () => ipcRenderer.invoke('thg:formularStand'),
        vorlage: () => ipcRenderer.invoke('thg:formularVorlage'),
        verbinden: (url, jahre) => ipcRenderer.invoke('thg:formularVerbinden', String(url), [].concat(jahre || []).map(Number)),
        holen: () => ipcRenderer.invoke('thg:formularHolen'),
        trennen: () => ipcRenderer.invoke('thg:formularTrennen'),
      },
      ziel: (z) => ipcRenderer.invoke('thg:ziel', { kwh: Number(z.kwh), halb: Number(z.halb), oeff: Number(z.oeff) }),
    },
    storage: {
      load: () => ipcRenderer.sendSync('store:load'),
      set: (k, v) => ipcRenderer.send('store:set', String(k), String(v)),
      get: (k) => ipcRenderer.sendSync('store:get', String(k)),
      swap: (k, before, v) => ipcRenderer.sendSync('store:swap', String(k), before === null ? null : String(before), String(v)),
      remove: (k) => ipcRenderer.send('store:remove', String(k)),
      clear: () => ipcRenderer.send('store:clear'),
      onChange: (cb) => { ipcRenderer.on('store:changed', (_e, k, v) => cb(String(k), String(v))); },
    },
  });
}
