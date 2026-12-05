# Erstellt den privaten Einladungslink aus einladung.json (wird NICHT mit hochgeladen).
# Aufruf: Rechtsklick > "Mit PowerShell ausführen" oder: powershell -ExecutionPolicy Bypass -File link-erstellen.ps1
$ErrorActionPreference = "Stop"
$configPath = Join-Path $PSScriptRoot "einladung.json"
if (-not (Test-Path $configPath)) {
  Copy-Item (Join-Path $PSScriptRoot "einladung.beispiel.json") $configPath
  Write-Host "einladung.json wurde angelegt. Trag dort die Namen ein und starte das Skript erneut."
  exit 1
}
$config = Get-Content $configPath -Raw -Encoding UTF8 | ConvertFrom-Json

# Muss zu CONFIG.pbkdf2Iterations und normalizeName() in script.js passen.
$iterations = 300000
$name = $config.eingeladenePerson.Normalize([Text.NormalizationForm]::FormC).Trim().ToLower([Globalization.CultureInfo]::GetCultureInfo("de-DE"))
if (-not $name) { throw "In einladung.json fehlt 'eingeladenePerson'." }

function ConvertTo-Base64Url([byte[]]$bytes) {
  [Convert]::ToBase64String($bytes).Replace("+", "-").Replace("/", "_").TrimEnd("=")
}

$salt = New-Object byte[] 16
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($salt)
$kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes(([Text.Encoding]::UTF8.GetBytes($name)), $salt, $iterations, [Security.Cryptography.HashAlgorithmName]::SHA256)
$hash = $kdf.GetBytes(32)

$fragment = "k=" + (ConvertTo-Base64Url $salt) + "." + (ConvertTo-Base64Url $hash)
if ($config.deinName) { $fragment += "&von=" + [Uri]::EscapeDataString($config.deinName.Trim()) }
$link = $config.seitenUrl.TrimEnd("#") + "#" + $fragment

Write-Host ""
Write-Host "Dein privater Einladungslink:"
Write-Host $link
try { Set-Clipboard -Value $link; Write-Host "(in die Zwischenablage kopiert)" } catch {}
