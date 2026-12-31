'use strict';
// Im Test kommen Maus und Tastatur nur in den Seiten an. Für Windows ist der Test-PC darum im Leerlauf, und nach
// 10 Minuten seit dem Hochfahren sperrt sich TransOil von selbst (lockMinutes): Fenster versteckt, Bildschirmfotos
// hängen, Anfragen der Seiten werden abgelehnt. Hier gilt der PC deshalb immer als benutzt.
// Die Sperre selbst wird über das Ereignis „lock-screen“ geprüft.
// Die Tests prüfen die Bewegungen. Darum gilt jeder Test-PC als stark, außer ein Test verlangt etwas anderes (lib/leistung.js).
process.env.TRANSOIL_PC = process.env.TRANSOIL_PC || 'stark';
module.exports = (app) => app.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleTime = () => 0; });
