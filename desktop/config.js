'use strict';
// Einstellungen des Desktopprogramms.
module.exports = {
  appName: 'TransOil',
  // Notfall-Zugang bei vergessenem Passwort:
  //  'fixed' = festes Notfall-Passwort. Hier steht NICHT das Passwort, sondern nur ein daraus
  //            abgeleiteter öffentlicher Schlüssel. Neues Notfall-Passwort: node scripts/notfall-schluessel.js
  //  'code'  = beim Einrichten wird einmal ein persönlicher Wiederherstellungscode angezeigt
  recovery: { type: 'fixed', publicKey: 'i0e1HY0fSTFN9PJG+W4mbWdBfbFkpIx0pRDu/+HNjW0=' },
  // Mindestlänge für das Login-Passwort
  minPasswordLength: 8,
};
