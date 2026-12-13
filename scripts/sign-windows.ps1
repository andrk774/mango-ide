param(
  [ValidateSet('Validate', 'Sign', 'Verify')][string]$Mode = 'Validate',
  [string]$Path,
  [string]$Report
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:MANGO_SIGN_WINDOWS -ne '1') { throw 'Signing must be explicitly enabled.' }
if ($env:MANGO_SIGN_CERT_SHA1 -notmatch '^[a-fA-F0-9]{40}$') { throw 'Missing certificate thumbprint.' }
$store = $env:MANGO_SIGN_STORE
if ($store -notin @('CurrentUser', 'LocalMachine')) { throw 'Invalid certificate store.' }
if ($env:MANGO_SIGN_TIMESTAMP_URL -notmatch '^https?://[a-zA-Z0-9.-]+(:\d+)?(/[a-zA-Z0-9._/-]*)?$') { throw 'Invalid timestamp URL.' }
$certificate = Get-Item -LiteralPath "Cert:\$store\My\$($env:MANGO_SIGN_CERT_SHA1)"
if (-not $certificate.HasPrivateKey) { throw 'Certificate has no accessible private key.' }
if ($certificate.Subject -eq $certificate.Issuer) { throw 'A self-signed certificate is not a release signing identity.' }
$now = Get-Date
if ($certificate.NotBefore -gt $now -or $certificate.NotAfter -le $now) { throw 'Certificate is outside its validity period.' }
$eku = @($certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } | ForEach-Object { $_.EnhancedKeyUsages } | ForEach-Object { $_.Value })
if ('1.3.6.1.5.5.7.3.3' -notin $eku) { throw 'Certificate must permit code signing.' }
$signtool = (Get-Command signtool.exe -ErrorAction Stop).Source
if ($Mode -eq 'Validate') { Write-Host 'Code-signing identity and SDK tool are available.'; exit 0 }
if (-not $Path) { throw 'A signing target is required.' }
$target = Get-Item -LiteralPath $Path
if ($target.PSIsContainer) {
  $files = @(Get-ChildItem -LiteralPath $target.FullName -Recurse -File | Where-Object { $_.Extension -in @('.exe', '.dll', '.node') })
} else { $files = @($target) }
if ($files.Count -eq 0) { throw 'No Windows binaries found.' }
$records = @()
foreach ($file in $files) {
  if (($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Signing symbolic links is not supported.' }
  if ($Mode -eq 'Sign') {
    $arguments = @('sign', '/fd', 'SHA256', '/td', 'SHA256', '/tr', $env:MANGO_SIGN_TIMESTAMP_URL, '/sha1', $certificate.Thumbprint, '/s', 'My')
    if ($store -eq 'LocalMachine') { $arguments += '/sm' }
    & $signtool @arguments $file.FullName
    if ($LASTEXITCODE -ne 0) { throw "SignTool failed for $($file.Name)." }
  }
  & $signtool verify /pa /all /tw $file.FullName
  if ($LASTEXITCODE -ne 0) { throw "SignTool verification failed for $($file.Name)." }
  $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
  if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate -or $signature.SignerCertificate.Thumbprint -ne $certificate.Thumbprint -or $null -eq $signature.TimeStamperCertificate) {
    throw "Missing, invalid, unexpected or untimestamped signature: $($file.Name)."
  }
  $relative = if ($target.PSIsContainer) { $file.FullName.Substring($target.FullName.TrimEnd('\').Length + 1) } else { $file.Name }
  $records += @{ file = $relative.Replace('\', '/'); sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash.ToLowerInvariant() }
}
if ($Report) {
  @{ status = 'verified'; checkedAt = [DateTime]::UtcNow.ToString('o'); certificateThumbprint = $certificate.Thumbprint; timestampRequired = $true; files = @($records) } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Report -Encoding UTF8
}
Write-Host "Verified $($files.Count) Windows signatures."
