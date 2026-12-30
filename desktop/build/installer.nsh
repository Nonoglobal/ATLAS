; Beim Entfernen (nicht beim Update) auch die Aufgabe für stille Updates löschen
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec 'schtasks /Delete /TN "TransOil Update" /F'
  ${endIf}
!macroend
