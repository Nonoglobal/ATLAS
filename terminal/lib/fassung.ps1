# TransOil Terminal Dev: neue Fassung einspielen, sobald das Programm beendet ist (gestartet von lib/fassung.js).
# Umgebungsvariablen: TD_SETUP, TD_APP, TD_PID, TD_BEREIT, TD_ABBRUCH, TD_LAEUFT, TD_OEFFNEN, TD_VERSION, TD_FENSTER
$ErrorActionPreference = 'SilentlyContinue'
$f = $null
if ($env:TD_FENSTER) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $f = New-Object System.Windows.Forms.Form
  $f.FormBorderStyle = 'None'
  $f.StartPosition = 'CenterScreen'
  $f.ClientSize = New-Object System.Drawing.Size(420, 150)
  $f.BackColor = [System.Drawing.Color]::FromArgb(38, 39, 43)
  $f.TopMost = $true
  $f.Text = 'TransOil Terminal Dev'
  $t = New-Object System.Windows.Forms.Label
  $t.Text = 'Fassung ' + $env:TD_VERSION + ' wird eingespielt ' + [char]0x2026
  $t.ForeColor = [System.Drawing.Color]::White
  $t.Font = New-Object System.Drawing.Font('Segoe UI', [single]12)
  $t.TextAlign = 'MiddleCenter'
  $t.Size = New-Object System.Drawing.Size(420, 30)
  $t.Location = New-Object System.Drawing.Point(0, 34)
  $f.Controls.Add($t)
  $i = New-Object System.Windows.Forms.Label
  $i.Text = 'Das Terminal Dev geht danach von selbst wieder auf.'
  $i.ForeColor = [System.Drawing.Color]::FromArgb(188, 191, 201)
  $i.Font = New-Object System.Drawing.Font('Segoe UI', [single]9.5)
  $i.TextAlign = 'MiddleCenter'
  $i.Size = New-Object System.Drawing.Size(420, 24)
  $i.Location = New-Object System.Drawing.Point(0, 66)
  $f.Controls.Add($i)
  $spur = New-Object System.Windows.Forms.Panel
  $spur.BackColor = [System.Drawing.Color]::FromArgb(68, 70, 77)
  $spur.Size = New-Object System.Drawing.Size(300, 4)
  $spur.Location = New-Object System.Drawing.Point(60, 112)
  $f.Controls.Add($spur)
  $balken = New-Object System.Windows.Forms.Panel
  $balken.BackColor = [System.Drawing.Color]::FromArgb(236, 237, 241)
  $balken.Size = New-Object System.Drawing.Size(70, 4)
  $spur.Controls.Add($balken)
  $f.Show()
  [System.Windows.Forms.Application]::DoEvents()
}
$script:x = -70
function Schritt {
  if ($f) { $script:x += 5; if ($script:x -gt 300) { $script:x = -70 }; $balken.Left = $script:x; [System.Windows.Forms.Application]::DoEvents() }
  Start-Sleep -Milliseconds 16
}
Set-Content -LiteralPath $env:TD_BEREIT -Value 'ok'

# Warten, bis das Programm wirklich beendet ist
$alt = Get-Process -Id ([int]$env:TD_PID)
$ende = [DateTime]::Now.AddSeconds(30)
while ($alt -and -not $alt.HasExited -and [DateTime]::Now -lt $ende) { Schritt }
if (Test-Path -LiteralPath $env:TD_ABBRUCH) { if ($f) { $f.Close() }; exit }

$p = Start-Process -FilePath $env:TD_SETUP -ArgumentList '--updated /S' -PassThru
if ($p) { while (-not $p.HasExited) { Schritt } }

# Erst ab jetzt darf das Programm wieder aufgehen
Remove-Item -LiteralPath $env:TD_LAEUFT -Force
if (Test-Path -LiteralPath $env:TD_OEFFNEN) {
  Remove-Item -LiteralPath $env:TD_OEFFNEN -Force
  Start-Process -FilePath $env:TD_APP
  $ende = [DateTime]::Now.AddMilliseconds(2500)
  while ($f -and [DateTime]::Now -lt $ende) { Schritt }
}
if ($f) { $f.Close() }
