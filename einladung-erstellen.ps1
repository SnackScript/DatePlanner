# Erzeugt einladung.public.json aus deiner lokalen einladung.json.
# einladung.json (mit Klartext-Namen) wird NICHT hochgeladen.
# einladung.public.json enthält nur einen Hash des Vornamens und deinen Namen verschlüsselt.
# Aufruf: powershell -ExecutionPolicy Bypass -File einladung-erstellen.ps1
$ErrorActionPreference = "Stop"
$configPath = Join-Path $PSScriptRoot "einladung.json"
$outputPath = Join-Path $PSScriptRoot "einladung.public.json"
if (-not (Test-Path $configPath)) {
  Copy-Item (Join-Path $PSScriptRoot "einladung.beispiel.json") $configPath
  Write-Host "einladung.json wurde angelegt. Trag dort die Namen ein und starte das Skript erneut."
  exit 1
}
$config = Get-Content $configPath -Raw -Encoding UTF8 | ConvertFrom-Json

# Muss zu CONFIG.pbkdf2Iterations und normalizeName() in script.js passen.
$iterations = 300000
$name = "$($config.eingeladenePerson)".Normalize([Text.NormalizationForm]::FormC).Trim().ToLower([Globalization.CultureInfo]::GetCultureInfo("de-DE"))
if (-not $name) { throw "In einladung.json fehlt 'eingeladenePerson'." }
$sender = "$($config.deinName)".Trim()

function ConvertTo-Base64Url([byte[]]$bytes) {
  [Convert]::ToBase64String($bytes).Replace("+", "-").Replace("/", "_").TrimEnd("=")
}

$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$salt = New-Object byte[] 16; $rng.GetBytes($salt)
$iv = New-Object byte[] 16; $rng.GetBytes($iv)

$kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes(([Text.Encoding]::UTF8.GetBytes($name)), $salt, $iterations, [Security.Cryptography.HashAlgorithmName]::SHA256)
$bits = $kdf.GetBytes(64)
$check = $bits[0..31]
$key = [byte[]]$bits[32..63]

$encrypted = ""
if ($sender) {
  $aes = [Security.Cryptography.Aes]::Create()
  $aes.Mode = "CBC"; $aes.Padding = "PKCS7"; $aes.Key = $key; $aes.IV = $iv
  $plain = [Text.Encoding]::UTF8.GetBytes($sender)
  $encrypted = ConvertTo-Base64Url ($aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length))
}

$json = [ordered]@{
  salt  = ConvertTo-Base64Url $salt
  check = ConvertTo-Base64Url $check
  iv    = ConvertTo-Base64Url $iv
  von   = $encrypted
} | ConvertTo-Json
[IO.File]::WriteAllText($outputPath, $json + "`n", (New-Object Text.UTF8Encoding($false)))

Write-Host "einladung.public.json wurde aktualisiert. Jetzt committen und pushen:"
Write-Host "  git add einladung.public.json; git commit -m `"Einladung aktualisiert`"; git push"
Write-Host ""
Write-Host "Link zum Versenden: $($config.seitenUrl)"
