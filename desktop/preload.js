'use strict';
// Brücke zwischen den Seiten und dem Programm. Die Seiten bekommen keinen Zugriff auf Node/Dateien,
// nur auf diese wenigen Funktionen.
const { contextBridge, ipcRenderer } = require('electron');

const isApp = location.protocol === 'app:' && location.host === 'transoil';
const isInvoicePage = isApp && location.pathname === '/__app/rechnung.html';
const isAuthPage = isApp && location.pathname.startsWith('/__app/') && !isInvoicePage;

if (isInvoicePage) {
  const call = (name, ...args) => ipcRenderer.invoke('inv:' + name, ...args);
  contextBridge.exposeInMainWorld('transoilInvoice', {
    init: () => call('init'),
    saveFirma: (f) => call('saveFirma', f),
    print: (nr) => call('print', String(nr || '')),
    pdf: (nr, kunde) => call('pdf', String(nr || ''), String(kunde || '')),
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
    changePassword: (oldPassword, newPassword) => call('changePassword', oldPassword, newPassword),
    helloLogin: () => call('helloLogin'),
    helloEnable: () => call('helloEnable'),
    helloDisable: () => call('helloDisable'),
    close: () => call('close'),
    updateCheck: () => call('updateCheck'),
    updateInstall: () => call('updateInstall'),
    onUpdateProgress: (cb) => { ipcRenderer.on('update:progress', (_e, pct) => cb(Number(pct) || 0)); },
  });
} else if (isApp) {
  contextBridge.exposeInMainWorld('transoilDesktop', {
    isDesktop: true,
    ui: { action: (a) => ipcRenderer.send('ui:action', String(a)) },
    user: () => ipcRenderer.sendSync('user:get'),
    update: {
      state: () => ipcRenderer.sendSync('update:get'),
      onState: (cb) => { ipcRenderer.on('update:state', (_e, st) => cb({ available: !!(st && st.available), version: String((st && st.version) || '') })); },
    },
    invoice: (snap) => ipcRenderer.send('invoice:open', snap),
    storage: {
      load: () => ipcRenderer.sendSync('store:load'),
      set: (k, v) => ipcRenderer.send('store:set', String(k), String(v)),
      remove: (k) => ipcRenderer.send('store:remove', String(k)),
      clear: () => ipcRenderer.send('store:clear'),
    },
  });
}
