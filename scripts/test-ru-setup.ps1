# Native acceptance for the disposable GitHub-hosted Windows machine only.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or -not [Environment]::Is64BitProcess) {
    throw 'Refusing to install outside a GitHub-hosted Windows x64 runner'
}

$root = Split-Path $PSScriptRoot -Parent
$packages = Join-Path $root 'artifacts\win32-x64'
$setup = Join-Path $packages 'Mango-IDESetup.exe'
$manifest = Get-Content -LiteralPath (Join-Path $packages 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$entry = @($manifest.packages | Where-Object { $_.file -eq 'Mango-IDESetup.exe' })
$digest = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
if ($entry.Count -ne 1 -or $digest -ne $entry[0].sha256 -or $manifest.mangoCommit -ne $env:GITHUB_SHA) {
    throw 'The Windows setup package must match this run and its manifest'
}

$uninstallPath = 'Microsoft\Windows\CurrentVersion\Uninstall'
$userId = '{618DE8DB-161D-4AF9-89AD-5080FBD40F41}_is1'
$systemId = '{64ED57D9-22F4-4CC0-875A-43A65EC8B992}_is1'
$registration = "HKCU:\Software\$uninstallPath\$userId"
foreach ($hive in @('HKCU:\Software', 'HKLM:\Software', 'HKLM:\Software\WOW6432Node')) {
    foreach ($appId in @($userId, $systemId)) {
        if (Test-Path -LiteralPath "$hive\$uninstallPath\$appId") { throw 'Mango IDE is already registered' }
    }
}
foreach ($base in @("$env:LOCALAPPDATA\Programs", $env:ProgramFiles)) {
    if (Test-Path -LiteralPath (Join-Path $base 'Mango IDE')) { throw 'Existing Mango IDE folder found' }
}

$id = 'ru-' + [Guid]::NewGuid().ToString('N').Substring(0,12)
$work = [IO.Path]::GetFullPath((Join-Path $root ".runtime\$id"))
$evidence = Join-Path $root 'evidence'
$app = Join-Path $work 'app'
$binary = Join-Path $app 'Mango IDE.exe'
$uninstaller = Join-Path $app 'unins000.exe'
New-Item -ItemType Directory -Path $work | Out-Null
$summary = [ordered]@{
    status = 'FAIL'
    commit = $manifest.mangoCommit
    setupSha256 = $digest
    installPath = $app
    language = $null
    smoke = $null
    uninstalled = $false
}

function Assert-IsolatedInstall {
    $installed = (Get-ItemProperty -LiteralPath $registration).InstallLocation
    if (-not $installed -or $installed.TrimEnd('\') -ne $app) {
        throw 'Unexpected registry target. Refusing to run or uninstall.'
    }
    foreach ($item in @($work, $app, $uninstaller, $binary)) {
        if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Unexpected reparse point in the isolated installation'
        }
    }
}

function Test-LocalVsix {
    # A data-only snippet extension. No activation code, dependencies or marketplace.
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $vsix = Join-Path $work 'local-probe.vsix'
    $parts = @{
        'extension/package.json' = '{"name":"local-probe","publisher":"mango-test","version":"1.0.0","engines":{"vscode":"^1.90.0"},"contributes":{"snippets":[{"language":"plaintext","path":"./snippets.json"}]}}'
        'extension/snippets.json' = '{"Probe":{"prefix":"mango-probe","body":["test"]}}'
        '[Content_Types].xml' = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>'
        'extension.vsixmanifest' = '<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="local-probe" Version="1.0.0" Publisher="mango-test"/><DisplayName>Local probe</DisplayName><Description>Offline snippet test</Description></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>'
    }
    $zip = [IO.Compression.ZipFile]::Open($vsix, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in $parts.Keys) {
            $stream = $zip.CreateEntry($name).Open()
            try {
                $bytes = [Text.Encoding]::UTF8.GetBytes($parts[$name])
                $stream.Write($bytes, 0, $bytes.Length)
            } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }

    $cli = Join-Path $app 'bin\mango-ide.cmd'
    $profile = Join-Path $work 'cli-profile'
    $extensions = Join-Path $work 'cli-extensions'
    function Invoke-MangoCli([string[]]$Options) {
        $lines = & $cli --user-data-dir $profile --extensions-dir $extensions @Options
        if ($LASTEXITCODE -ne 0) { throw "Mango CLI failed ($LASTEXITCODE): $Options $lines" }
        return $lines
    }
    $identifier = 'mango-test.local-probe'
    $listing = @('--list-extensions', '--show-versions')
    if (@(Invoke-MangoCli $listing) -match '^mango-test\.local-probe@') { throw 'Expected isolated profile' }
    Invoke-MangoCli @('--install-extension', $vsix)
    if (@(Invoke-MangoCli $listing) -notcontains "$identifier@1.0.0") { throw 'Installed VSIX missing from list' }
    Invoke-MangoCli @('--uninstall-extension', $identifier)
    if (@(Invoke-MangoCli $listing) -match '^mango-test\.local-probe@') { throw 'Uninstalled VSIX still listed' }
    Write-Output 'PASS: local snippet VSIX installation, listing, uninstall and removal verification.'
}

function Wait-GalleryProcess([Diagnostics.Process]$Process, [int]$TimeoutMs) {
    $null = $Process.Handle
    if (-not $Process.WaitForExit($TimeoutMs)) {
        # Only the child process launched for this disposable profile and its descendants.
        if (-not $Process.HasExited) {
            & "$env:SystemRoot\System32\taskkill.exe" /T /F /PID $Process.Id | Out-Null
        }
        if (-not $Process.WaitForExit(15000)) { throw 'Isolated probe did not stop' }
        throw 'Isolated probe timed out'
    }
    if ($Process.ExitCode -ne 0) { throw "Isolated probe exit $($Process.ExitCode)" }
}

function Test-OpenVsx {
    # Separate from the mandatory offline VSIX round trip. This external service
    # can be unavailable. No sign-in or user data.
    $cli = Join-Path $app 'bin\mango-ide.cmd'
    $profile = Join-Path $work 'gallery-profile'
    $extensions = Join-Path $work 'gallery-extensions'
    $result = @{}
    $assistants = @('anthropic.claude-code','openai.chatgpt','saoudrizwan.claude-dev')
    function Invoke-GalleryCli([string]$Options, [int]$TimeoutMs = 90000) {
        # Drain both pipes in memory. Never persist or print raw gallery diagnostics.
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.FileName = $env:ComSpec
        $info.Arguments = '/d /s /c ""' + $cli + '" --user-data-dir "' + $profile + '" --extensions-dir "' + $extensions + '" ' + $Options + '"'
        $info.UseShellExecute = $false
        $info.CreateNoWindow = $true
        $info.RedirectStandardOutput = $true
        $info.RedirectStandardError = $true
        $child = [Diagnostics.Process]::Start($info)
        $stdout = $child.StandardOutput.ReadToEndAsync()
        $stderr = $child.StandardError.ReadToEndAsync()
        try {
            Wait-GalleryProcess $child $TimeoutMs
            if (-not $stdout.Wait(2000)) { throw 'CLI output timed out' }
            return $stdout.Result -split '\r?\n'
        } catch {
            if ($item -ne 'openai.chatgpt') { throw }
            $reason = 'cli-error'
            if ($_.Exception.Message -match 'timed out|did not stop') { $reason = 'timeout' }
            elseif ($child.HasExited) {
                $details = ''
                foreach ($pipe in @($stdout,$stderr)) {
                    if ($pipe.Wait(1000)) { $details += $pipe.Result }
                }
                switch -Regex ($details) {
                    'ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up' { $reason = 'network'; break }
                    'ENOSPC|disk full' { $reason = 'disk-full'; break }
                    'signature|certificate' { $reason = 'verification'; break }
                    'not compatible|incompatible' { $reason = 'incompatible'; break }
                    'not found|404' { $reason = 'not-found'; break }
                    '429|too many requests' { $reason = 'rate-limit'; break }
                }
                $diagnostic.exitCode = $child.ExitCode
            }
            $diagnostic.reason = $reason
            throw
        } finally { $child.Dispose() }
    }
    foreach ($item in (@('esbenp.prettier-vscode') + $assistants)) {
        $result[$item] = 'UNVERIFIED'
        $timeoutMs = 90000
        if ($item -eq 'openai.chatgpt') {
            $timeoutMs = 240000
            $diagnostic = @{ stage = 'install'; reason = 'launch-error'; timeoutMs = $timeoutMs }
            $clock = [Diagnostics.Stopwatch]::StartNew()
        }
        try {
            $null = Invoke-GalleryCli "--install-extension $item --do-not-include-pack-dependencies" $timeoutMs
            if ($item -eq 'openai.chatgpt') {
                $diagnostic = @{ stage = 'list'; reason = 'missing-id'; timeoutMs = 90000 }
                $clock.Restart()
            }
            $listing = Invoke-GalleryCli '--list-extensions --show-versions'
            $found = @($listing | Where-Object { $_ -like "$item@*" })
            if ($found.Count -ne 1) { throw 'ID missing from isolated profile' }
            $result[$item] = $found[0]
            Write-Output ("PASS: Open VSX install and list " + $found[0])
        } catch {
            if ($item -eq 'openai.chatgpt') {
                $diagnostic.elapsedMs = $clock.ElapsedMilliseconds
                $summary['codexCli'] = $diagnostic
                Write-Warning ('UNVERIFIED: openai.chatgpt ' + ($diagnostic | ConvertTo-Json -Compress))
            } else {
                Write-Warning ("UNVERIFIED: Open VSX installation for " + $item + " (" + $_.Exception.Message + ")")
            }
        }
    }
    $summary['openVsx'] = $result
    # Observe activation separately, without any user accounts, project files or prompts.
    if (@($assistants | Where-Object { $result[$_] -ne 'UNVERIFIED' }).Count -gt 0) {
        $blank = Join-Path $work 'empty'
        $probe = Join-Path $work 'probe'
        New-Item -ItemType Directory -Path $blank,$probe | Out-Null
        Set-Content -Path (Join-Path $probe 'package.json') -Encoding Ascii -Value '{"name":"mango-probe","publisher":"mango-test","version":"0.0.1","engines":{"vscode":"^1.100.0"},"main":"extension.js"}'
        Set-Content -Path (Join-Path $probe 'extension.js') -Encoding Ascii -Value 'exports.activate=()=>{};'
        $launch = New-Object System.Diagnostics.ProcessStartInfo
        $launch.FileName = $binary
        $launch.UseShellExecute = $false
        $launch.WorkingDirectory = $blank
        $launch.Arguments = '--new-window --skip-welcome --skip-release-notes --disable-workspace-trust ' +
            ('--user-data-dir="' + $profile + '" --extensions-dir="' + $extensions + '" ') +
            ('--extensionDevelopmentPath="' + $probe + '" --extensionTestsPath="' + $PSScriptRoot + '\native-assistants.cjs" "' + $blank + '"')
        $launch.EnvironmentVariables.Clear()
        foreach ($name in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramFiles','ComSpec','PATH','USERNAME','HOMEDRIVE','HOMEPATH','PATHEXT','PROCESSOR_ARCHITECTURE')) {
            $value = [Environment]::GetEnvironmentVariable($name)
            if ($value) { $launch.EnvironmentVariables[$name] = $value }
        }
        $p = [Diagnostics.Process]::Start($launch)
        $file = Join-Path $blank 'assistant-results.json'
        try {
            Wait-GalleryProcess $p 210000
        } finally {
            if (Test-Path -LiteralPath $file) {
                $summary['assistants'] = Get-Content -Raw -Encoding UTF8 -LiteralPath $file | ConvertFrom-Json
                Write-Output ('Assistants probe ' + ($summary['assistants'] | ConvertTo-Json -Compress -Depth 4))
            }
        }
        foreach ($id in $assistants) {
            $record = $summary['assistants'].$id
            if ($record.status -ne 'command completed' -or -not $record.active -or
                $result[$id] -ne "$id@$($record.version)") { throw "Missing or incomplete assistant result for $id" }
        }
        $summary['assistantCommands'] = 'PASS'
    } else {
        Write-Warning 'UNVERIFIED: no assistants installed.'
    }
}

function Invoke-Inno([string]$Executable, [string[]]$Options) {
    $p = Start-Process -FilePath $Executable -ArgumentList $Options -WindowStyle Hidden -PassThru
    $null = $p.Handle
    if (-not $p.WaitForExit(240000)) { throw "Inno timeout: $Executable" }
    if ($p.ExitCode -ne 0) { throw "Inno failed ($($p.ExitCode)): $Executable" }
}

Write-Output "Mango-IDESetup.exe SHA256 $digest"
Write-Output "Isolated install path: $app"
$quiet = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
$installedByTest = $false
try {
    try {
        # No /LANG override: inspect the actual language chosen by Inno on first installation.
        Invoke-Inno $setup ($quiet + @('/NOICONS', ('/DIR="' + $app + '"'),
            '/MERGETASKS="!desktopicon,!quicklaunchicon,!addcontextmenufiles,!addcontextmenufolders,!associatewithfiles,!addtopath,!runcode"',
            ('/LOG="' + $work + '\setup.log"')))
        $installedByTest = $true
        Assert-IsolatedInstall
        $summary.language = (Get-ItemProperty -LiteralPath $registration).'Inno Setup: Language'
        if ($summary.language -ne 'russian') { throw 'Unexpected default setup language' }

        # The package probe allocates its test profile using second-resolution timestamps.
        $previous = @(Get-ChildItem -LiteralPath $evidence -Directory -Filter 'package-smoke-*' -Name)
        Start-Sleep -Milliseconds 1100
        & (Join-Path $PSScriptRoot 'test-windows-package.ps1') -Binary $binary -Runs 1
        $fresh = @(Get-ChildItem -LiteralPath $evidence -Directory -Filter 'package-smoke-*' -Name |
            Where-Object { $_ -notin $previous })
        if ($fresh.Count -ne 1) { throw 'Expected a fresh installed application smoke report' }
        $summary.smoke = $fresh[0]
        Write-Output 'PASS: Installed desktop smoke test on a fresh profile.'
        $env:MANGO_VERIFY_RUSSIAN = '1'
        try {
            & (Join-Path $PSScriptRoot 'test-windows-panel.ps1') -InstalledBinary $binary
        } finally {
            $env:MANGO_VERIFY_RUSSIAN = $null
        }
        $summary['panel'] = 'PASS'
        Test-LocalVsix
        $summary['localVsix'] = 'PASS'
        $summary['assistantCommands'] = 'UNVERIFIED'
        try { Test-OpenVsx } catch { Write-Warning ('UNVERIFIED: ' + $_.Exception.Message) }
        # External gallery failures are recorded separately from the offline checks.
        $global:LASTEXITCODE = 0
    } finally {
        if ($installedByTest) {
            Assert-IsolatedInstall
            Invoke-Inno $uninstaller ($quiet + @('/LOG="' + $work + '\uninstall.log"'))
            if ((Test-Path -LiteralPath $registration) -or (Test-Path -LiteralPath $binary)) {
                throw 'Isolated uninstall incomplete'
            }
            $summary.uninstalled = $true
        }
    }
    $summary.status = 'PASS'
} catch {
    $summary['error'] = $_.Exception.Message
    throw
} finally {
    $summary | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $evidence 'windows-ru-setup.json') -Encoding UTF8
}
Write-Output "PASS: default Russian setup, installed application ($($summary.smoke)), isolated uninstall."
