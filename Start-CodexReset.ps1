[CmdletBinding()]
param(
  [string]$XBearerToken,
  [switch]$NonInteractiveLauncher
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$persistentRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'CodexReset\data'
$databasePath = Join-Path $persistentRoot 'codex-reset.db'
$legacyDataRoot = Join-Path $projectRoot '.data'
New-Item -ItemType Directory -Path $persistentRoot -Force | Out-Null
if (-not (Test-Path -LiteralPath $databasePath)) {
  foreach ($legacyName in @('codex-reset.db', 'codex-reset.db-wal', 'codex-reset.db-shm', 'codex-reset.db.x-token.dpapi')) {
    $legacyPath = Join-Path $legacyDataRoot $legacyName
    if (Test-Path -LiteralPath $legacyPath) {
      Copy-Item -LiteralPath $legacyPath -Destination (Join-Path $persistentRoot $legacyName) -Force
    }
  }
}
$compatibility = Get-Content -Raw (Join-Path $projectRoot 'config\compatibility.json') | ConvertFrom-Json
$codexPackage = Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1
$forceStandalone = $false

function Get-CodexMainProcess {
  @(Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and $_.CommandLine -notmatch '--type='
  })
}

$codexMainProcesses = @(Get-CodexMainProcess)
$debugArgument = "--remote-debugging-port=$($compatibility.debugPort)"
$debugEnabled = @($codexMainProcesses | Where-Object { $_.CommandLine -like "*$debugArgument*" }).Count -gt 0

if ($codexMainProcesses.Count -gt 0 -and -not $debugEnabled) {
  if ($NonInteractiveLauncher) {
    Add-Type -AssemblyName System.Windows.Forms
    $restartPrompt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(
      'Q29kZXgg5bey57uP5Zyo6L+Q6KGM77yM5L2G5pys5qyh5ZCv5Yqo5LiN5pSv5oyB5bWM5YWl6YeN572u6aKE5rWL44CCDQoNCuWFs+mXreW5tumHjeaWsOWQr+WKqCBDb2RleCDku6XlkK/nlKjlhoXnva7kvqfmoI/lkJfvvJ/mraPlnKjov5DooYznmoTku7vliqHkvJrlgZzmraLjgII='
    ))
    $restartChoice = [System.Windows.Forms.MessageBox]::Show(
      $restartPrompt,
      'Codex Reset',
      [System.Windows.Forms.MessageBoxButtons]::YesNo,
      [System.Windows.Forms.MessageBoxIcon]::Question
    )
    $restartAnswer = if ($restartChoice -eq [System.Windows.Forms.DialogResult]::Yes) { 'y' } else { 'n' }
  } else {
    Write-Host ''
    Write-Host 'Codex is already running without sidebar integration support.' -ForegroundColor Yellow
    Write-Host 'Restarting Codex will stop tasks currently running in its windows.' -ForegroundColor Yellow
    $restartAnswer = Read-Host 'Close and restart Codex now? [y/N]'
  }
  if ($restartAnswer -match '^(y|yes)$') {
    foreach ($processInfo in $codexMainProcesses) {
      $process = Get-Process -Id $processInfo.ProcessId -ErrorAction SilentlyContinue
      if ($process) { [void]$process.CloseMainWindow() }
    }
    $deadline = (Get-Date).AddSeconds(12)
    do {
      Start-Sleep -Milliseconds 250
      $codexMainProcesses = @(Get-CodexMainProcess)
    } while ($codexMainProcesses.Count -gt 0 -and (Get-Date) -lt $deadline)

    if ($codexMainProcesses.Count -gt 0) {
      if ($NonInteractiveLauncher) {
        $forcePrompt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(
          'Q29kZXgg5pyq6IO95q2j5bi45YWz6Zet44CC5piv5ZCm5by65Yi25YWz6ZetIENvZGV4IOS4u+i/m+eoi++8nw=='
        ))
        $forceChoice = [System.Windows.Forms.MessageBox]::Show(
          $forcePrompt,
          'Codex Reset',
          [System.Windows.Forms.MessageBoxButtons]::YesNo,
          [System.Windows.Forms.MessageBoxIcon]::Warning
        )
        $forceAnswer = if ($forceChoice -eq [System.Windows.Forms.DialogResult]::Yes) { 'y' } else { 'n' }
      } else {
        $forceAnswer = Read-Host 'Codex did not close. Force close the main process? [y/N]'
      }
      if ($forceAnswer -match '^(y|yes)$') {
        foreach ($processInfo in $codexMainProcesses) {
          Stop-Process -Id $processInfo.ProcessId -ErrorAction SilentlyContinue
        }
        Start-Sleep -Milliseconds 750
        $codexMainProcesses = @(Get-CodexMainProcess)
      }
    }
    if ($codexMainProcesses.Count -gt 0) {
      throw 'Codex is still running. Close it manually, then run this launcher again.'
    }
  } else {
    $forceStandalone = $true
  }
}

if ($codexMainProcesses.Count -eq 0 -and $codexPackage) {
  $manifest = Get-AppxPackageManifest -Package $codexPackage
  $application = @($manifest.Package.Applications.Application | Where-Object {
    $_.Executable -like '*ChatGPT.exe'
  }) | Select-Object -First 1
  if (-not $application) {
    throw 'The Codex MSIX application entry could not be found.'
  }
  $appUserModelId = "$($codexPackage.PackageFamilyName)!$($application.Id)"
  $activatorSource = Join-Path $projectRoot 'scripts\MsixActivator.cs'
  Add-Type -Path $activatorSource
  $activationArguments = "$debugArgument --remote-debugging-address=127.0.0.1"
  $activatedProcessId = [CodexReset.MsixActivator]::Activate($appUserModelId, $activationArguments)
  Write-Host "Codex activated through MSIX (PID $activatedProcessId)."
}

$bundledNode = Join-Path $projectRoot 'runtime\node.exe'
$nodeExecutable = if (Test-Path -LiteralPath $bundledNode) {
  $bundledNode
} else {
  (Get-Command node -ErrorAction SilentlyContinue).Source
}
if (-not $nodeExecutable) {
  throw 'Node.js 24 or newer is required.'
}
$nodeVersion = (& $nodeExecutable -p "Number(process.versions.node.split('.')[0])")
if ([int]$nodeVersion -lt 24) {
  throw 'The detected Node.js version is older than 24.'
}

if ($XBearerToken) { $env:X_BEARER_TOKEN = $XBearerToken }
$env:CODEX_DEBUG_PORT = [string]$compatibility.debugPort
$installedVersion = if ($codexPackage) { $codexPackage.Version.ToString() } else { '' }
$embedDisabled = $env:CODEX_RESET_DISABLE_EMBED -eq '1'
$env:CODEX_RESET_ALLOW_EMBED = if (-not $embedDisabled -and -not $forceStandalone -and $installedVersion -in $compatibility.codexPackageVersions) { '1' } else { '0' }

Push-Location $projectRoot
try {
  & $nodeExecutable 'src\cli\import-seed.ts' $databasePath
  & $nodeExecutable 'src\cli\embed.ts' $databasePath
} finally {
  Pop-Location
}
