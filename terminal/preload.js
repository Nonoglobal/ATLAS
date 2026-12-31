'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const AUFRUFE = ['oeffnen', 'sperren', 'stand', 'laden', 'code', 'unterschied', 'merken', 'gemerkt', 'kopieren', 'link', 'pruefen', 'uebertragen', 'hochladenAnsehen', 'hochladen', 'vorgaenge', 'freigeben', 'verwerfen', 'verbinden', 'trennen', 'schluessel', 'pcs', 'pause', 'pauseEnde', 'pflicht', 'still', 'veroeffentlichen', 'fassung', 'fassungStarten'];
const api = Object.fromEntries(AUFRUFE.map((n) => [n, (...a) => ipcRenderer.invoke('t:' + n, ...a)]));
for (const k of ['stand', 'laden', 'gesperrt', 'fassung', 'fassungLaden', 'fassungGeladen']) api['bei' + k[0].toUpperCase() + k.slice(1)] = (cb) => { ipcRenderer.on(k, (_e, x) => cb(x)); };
contextBridge.exposeInMainWorld('dev', api);
