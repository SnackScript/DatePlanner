# Fragt nach den neuen Namen, aktualisiert die Einladung und lädt sie auf GitHub hoch.
# Start: Doppelklick auf namen-aendern.cmd
# oder: powershell -ExecutionPolicy Bypass -File namen-aendern.ps1
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$configPath = Join-Path $root "einladung.json"

function Wait-AndExit([int]$code) {
  Write-Host ""
  Read-Host "Zum Beenden Enter drücken" | Out-Null
  exit $code
}

try {
  # Aktuelle Werte laden (oder Beispiel als Vorlage)
  $source = if (Test-Path $configPath) { $configPath } else { Join-Path $root "einladung.beispiel.json" }
  $config = Get-Content $source -Raw -Encoding UTF8 | ConvertFrom-Json

  Write-Host ""
  Write-Host "=== Date Planner: Namen ändern ===" -ForegroundColor Magenta
  Write-Host "Einfach Enter drücken, um den aktuellen Wert zu behalten."
  Write-Host ""

  $newSender = Read-Host "Dein Name (wird angezeigt) [$($config.deinName)]"
  if ($newSender.Trim()) { $config.deinName = $newSender.Trim() }

  $newRecipient = Read-Host "Vorname der eingeladenen Person (muss eingegeben werden) [$($config.eingeladenePerson)]"
  if ($newRecipient.Trim()) { $config.eingeladenePerson = $newRecipient.Trim() }

  if (-not "$($config.eingeladenePerson)".Trim()) { throw "Der Vorname der eingeladenen Person darf nicht leer sein." }
  if ("$($config.deinName)".Length -gt 40) { throw "Dein Name ist zu lang (max. 40 Zeichen)." }

  Write-Host ""
  Write-Host "Neu:  Dein Name:        $($config.deinName)"
  Write-Host "      Eingeladen:       $($config.eingeladenePerson)"
  $ok = Read-Host "Passt das? (j/n)"
  if ($ok -notmatch '^(j|ja|y|yes)$') { Write-Host "Abgebrochen, nichts geändert."; Wait-AndExit 0 }

  # Lokale Datei speichern (wird nicht hochgeladen)
  $json = [ordered]@{
    seitenUrl         = $config.seitenUrl
    deinName          = $config.deinName
    eingeladenePerson = $config.eingeladenePerson
  } | ConvertTo-Json
  [IO.File]::WriteAllText($configPath, $json + "`n", (New-Object Text.UTF8Encoding($false)))

  # Öffentliche Datei erzeugen
  Write-Host ""
  Write-Host "Erzeuge einladung.public.json ..."
  & (Join-Path $root "einladung-erstellen.ps1") | Out-Null

  # Sicherheitscheck: Klartext-Namen dürfen nicht in der öffentlichen Datei stehen
  $public = Get-Content (Join-Path $root "einladung.public.json") -Raw -Encoding UTF8
  foreach ($n in @($config.deinName, $config.eingeladenePerson)) {
    if ($n -and $public.ToLower().Contains("$n".ToLower())) { throw "Abbruch: Ein Name steht im Klartext in einladung.public.json." }
  }

  # Hochladen
  $push = Read-Host "Jetzt auf GitHub hochladen? (j/n)"
  if ($push -notmatch '^(j|ja|y|yes)$') {
    Write-Host "Lokal gespeichert, aber nicht hochgeladen."
    Wait-AndExit 0
  }

  git -C $root add einladung.public.json
  if ($LASTEXITCODE -ne 0) { throw "git add ist fehlgeschlagen." }
  git -C $root diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { Write-Host "Keine Änderung zum Hochladen."; Wait-AndExit 0 }
  git -C $root commit -q -m "Einladung aktualisiert"
  if ($LASTEXITCODE -ne 0) { throw "git commit ist fehlgeschlagen." }
  git -C $root push
  if ($LASTEXITCODE -ne 0) { throw "git push ist fehlgeschlagen." }

  Write-Host ""
  Write-Host "Fertig! In 1-2 Minuten ist die neue Einladung online:" -ForegroundColor Green
  Write-Host $config.seitenUrl
  Wait-AndExit 0
}
catch {
  Write-Host ""
  Write-Host "Fehler: $($_.Exception.Message)" -ForegroundColor Red
  Wait-AndExit 1
}
