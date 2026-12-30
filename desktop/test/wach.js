'use strict';
// Im Test kommen Maus und Tastatur nur in den Seiten an. Für Windows ist der Test-PC darum im Leerlauf, und nach
// 10 Minuten seit dem Hochfahren sperrt sich TransOil von selbst (lockMinutes): Fenster versteckt, Bildschirmfotos
// hängen, Anfragen der Seiten werden abgelehnt. Hier gilt der PC deshalb immer als benutzt.
// Die Sperre selbst wird über das Ereignis „lock-screen“ geprüft.
module.exports = (app) => app.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleTime = () => 0; });
