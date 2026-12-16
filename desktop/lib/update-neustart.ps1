# TransOil: Update installieren und danach neu starten, dazwischen ein Ladefenster.
# Wird vom Programm in den Temp-Ordner geschrieben und mit Umgebungsvariablen gestartet:
#   TO_SETUP, TO_SETUP_ARGS, TO_APP, TO_APP_ARGS, TO_LOGO, TO_READY, TO_VERSION
$ErrorActionPreference = 'SilentlyContinue'
if ($env:TO_LOG) { $ErrorActionPreference = 'Continue'; Start-Transcript -LiteralPath $env:TO_LOG -Force | Out-Null }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$gelb = [System.Drawing.Color]::FromArgb(247, 246, 53)
$f = New-Object System.Windows.Forms.Form
$f.FormBorderStyle = 'None'
$f.StartPosition = 'CenterScreen'
$f.ClientSize = New-Object System.Drawing.Size(480, 250)
$f.BackColor = [System.Drawing.Color]::Black
$f.TopMost = $true
$f.Text = 'TransOil Update'

if ($env:TO_LOGO -and (Test-Path -LiteralPath $env:TO_LOGO)) {
  $pb = New-Object System.Windows.Forms.PictureBox
  $pb.Image = [System.Drawing.Image]::FromFile($env:TO_LOGO)
  $pb.SizeMode = 'Zoom'
  $pb.Size = New-Object System.Drawing.Size(300, 48)
  $pb.Location = New-Object System.Drawing.Point(90, 42)
  $f.Controls.Add($pb)
}

$titel = New-Object System.Windows.Forms.Label
$titel.Text = 'Update wird installiert ' + [char]0x2026
if ($env:TO_VERSION) { $titel.Text = 'Version ' + $env:TO_VERSION + ' wird installiert ' + [char]0x2026 }
$titel.ForeColor = [System.Drawing.Color]::White
$fett = [Enum]::Parse(('System.Drawing.FontStyle' -as [type]), 'Bold')
$titel.Font = New-Object System.Drawing.Font('Segoe UI', [single]13, $fett)
$titel.TextAlign = 'MiddleCenter'
$titel.Size = New-Object System.Drawing.Size(480, 32)
$titel.Location = New-Object System.Drawing.Point(0, 116)
$f.Controls.Add($titel)

$info = New-Object System.Windows.Forms.Label
$info.Text = 'TransOil startet danach von selbst neu. Deine Daten bleiben erhalten.'
$info.ForeColor = [System.Drawing.Color]::FromArgb(157, 162, 179)
$info.Font = New-Object System.Drawing.Font('Segoe UI', [single]9.5)
$info.TextAlign = 'MiddleCenter'
$info.Size = New-Object System.Drawing.Size(480, 24)
$info.Location = New-Object System.Drawing.Point(0, 150)
$f.Controls.Add($info)

$spur = New-Object System.Windows.Forms.Panel
$spur.BackColor = [System.Drawing.Color]::FromArgb(45, 45, 48)
$spur.Size = New-Object System.Drawing.Size(360, 6)
$spur.Location = New-Object System.Drawing.Point(60, 198)
$f.Controls.Add($spur)
$balken = New-Object System.Windows.Forms.Panel
$balken.BackColor = $gelb
$balken.Size = New-Object System.Drawing.Size(90, 6)
$balken.Location = New-Object System.Drawing.Point(-90, 0)
$spur.Controls.Add($balken)

$f.Show()
[System.Windows.Forms.Application]::DoEvents()
if ($env:TO_READY) { Set-Content -LiteralPath $env:TO_READY -Value 'ok' }

$x = -90
function Weiter([int]$ms) {
  $ende = [DateTime]::Now.AddMilliseconds($ms)
  while ([DateTime]::Now -lt $ende) { Schritt }
}
function Schritt {
  $script:x += 6
  if ($script:x -gt 360) { $script:x = -90 }
  $balken.Left = $script:x
  [System.Windows.Forms.Application]::DoEvents()
  Start-Sleep -Milliseconds 16
}

# kurz warten, bis TransOil sich beendet hat
Weiter 1200

# Programm hat inzwischen selbst den Installer gestartet (Ladefenster kam zu spät)
if ($env:TO_ABORT -and (Test-Path -LiteralPath $env:TO_ABORT)) { $f.Close(); if ($env:TO_LOG) { Stop-Transcript | Out-Null }; exit }

$setupArgs = '--updated /S'
if ($env:TO_SETUP_ARGS) { $setupArgs = $env:TO_SETUP_ARGS }
$p = Start-Process -FilePath $env:TO_SETUP -ArgumentList $setupArgs -PassThru
if ($p) { while (-not $p.HasExited) { Schritt } }

$titel.Text = 'Fertig ' + [char]0x2013 + ' TransOil startet ' + [char]0x2026
Weiter 500
$appArgs = '--nach-update'
if ($env:TO_APP_ARGS) { $appArgs = $env:TO_APP_ARGS }
Start-Process -FilePath $env:TO_APP -ArgumentList $appArgs
Weiter 2500
$f.Close()
if ($env:TO_LOG) { Stop-Transcript | Out-Null }
