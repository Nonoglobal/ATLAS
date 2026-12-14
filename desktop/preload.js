'use strict';
// Brücke zwischen den Seiten und dem Programm. Die Seiten bekommen keinen Zugriff auf Node/Dateien,
// nur auf diese wenigen Funktionen.
const { contextBridge, ipcRenderer } = require('electron');

const isApp = location.protocol === 'app:' && location.host === 'transoil';
const isAuthPage = isApp && location.pathname.startsWith('/__app/');

if (isAuthPage) {
  const call = (name, ...args) => ipcRenderer.invoke('auth:' + name, ...args);
  contextBridge.exposeInMainWorld('transoilAuth', {
    status: () => call('status'),
    setup: (user, password) => call('setup', user, password),
    login: (password) => call('login', password),
    recover: (secret) => call('recover', secret),
    setNewPassword: (password) => call('setNewPassword', password),
    changePassword: (oldPassword, newPassword) => call('changePassword', oldPassword, newPassword),
    renewRecovery: (password) => call('renewRecovery', password),
    helloLogin: () => call('helloLogin'),
    helloEnable: () => call('helloEnable'),
    helloDisable: () => call('helloDisable'),
    finish: () => call('finish'),
    close: () => call('close'),
  });
} else if (isApp) {
  contextBridge.exposeInMainWorld('transoilDesktop', {
    isDesktop: true,
    ui: { action: (a) => ipcRenderer.send('ui:action', String(a)) },
    storage: {
      load: () => ipcRenderer.sendSync('store:load'),
      set: (k, v) => ipcRenderer.send('store:set', String(k), String(v)),
      remove: (k) => ipcRenderer.send('store:remove', String(k)),
      clear: () => ipcRenderer.send('store:clear'),
    },
  });
}
