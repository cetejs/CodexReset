[CmdletBinding()]
param(
  [string]$NodeExecutable
)

$ErrorActionPreference = 'Stop'

function Get-Sha256Hex([string]$Path) {
  $stream = [IO.File]::OpenRead($Path)
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try {
    return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '')
  } finally {
    $algorithm.Dispose()
    $stream.Dispose()
  }
}

$projectRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$distRoot = Join-Path $projectRoot 'dist'
$outputDirectory = Join-Path $distRoot 'CodexReset-win-x64'
$archivePath = Join-Path $distRoot 'CodexReset-win-x64.zip'
$persistentRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'CodexReset\data'
$legacyDataRoot = Join-Path $outputDirectory '.data'

if (Test-Path -LiteralPath $legacyDataRoot) {
  New-Item -ItemType Directory -Path $persistentRoot -Force | Out-Null
  foreach ($legacyName in @('codex-reset.db', 'codex-reset.db-wal', 'codex-reset.db-shm', 'codex-reset.db.x-token.dpapi')) {
    $legacyPath = Join-Path $legacyDataRoot $legacyName
    $persistentPath = Join-Path $persistentRoot $legacyName
    if ((Test-Path -LiteralPath $legacyPath) -and -not (Test-Path -LiteralPath $persistentPath)) {
      Copy-Item -LiteralPath $legacyPath -Destination $persistentPath
    }
  }
}

New-Item -ItemType Directory -Path $distRoot -Force | Out-Null
$resolvedDist = [IO.Path]::GetFullPath($distRoot).TrimEnd('\') + '\'
foreach ($target in @($outputDirectory, $archivePath)) {
  $resolvedTarget = [IO.Path]::GetFullPath($target)
  if (-not $resolvedTarget.StartsWith($resolvedDist, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Packaging target is outside dist: $resolvedTarget"
  }
  if (Test-Path -LiteralPath $resolvedTarget) {
    Remove-Item -LiteralPath $resolvedTarget -Recurse -Force
  }
}

if (-not $NodeExecutable) {
  $workspaceNode = 'C:\Users\admin\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
  if (Test-Path -LiteralPath $workspaceNode) {
    $NodeExecutable = $workspaceNode
  } else {
    $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCommand) { $NodeExecutable = $nodeCommand.Source }
  }
}
if (-not $NodeExecutable -or -not (Test-Path -LiteralPath $NodeExecutable)) {
  throw 'Node.js 24 or newer is required to build the Windows package.'
}

New-Item -ItemType Directory -Path (Join-Path $outputDirectory 'runtime') -Force | Out-Null
$include = @(
  'config', 'data', 'docs', 'installer', 'public', 'scripts', 'src', 'tests',
  'package.json', 'README.md', 'Build-CodexReset.bat', 'Start-CodexReset.ps1', 'Start-CodexReset.cmd', '.gitignore'
)
foreach ($item in $include) {
  Copy-Item -LiteralPath (Join-Path $projectRoot $item) -Destination $outputDirectory -Recurse
}
Copy-Item -LiteralPath $NodeExecutable -Destination (Join-Path $outputDirectory 'runtime\node.exe')

$packagedNode = Join-Path $outputDirectory 'runtime\node.exe'
& $packagedNode --test (Join-Path $outputDirectory 'tests\**\*.test.ts')
if ($LASTEXITCODE -ne 0) { throw 'Packaged tests failed.' }
$packagedTestData = Join-Path $outputDirectory '.data'
if (Test-Path -LiteralPath $packagedTestData) {
  Remove-Item -LiteralPath $packagedTestData -Recurse -Force
}

$windowsPowerShell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$launcherPath = Join-Path $outputDirectory 'Start-CodexReset.ps1'
$parseCommand = @"
`$tokens = `$null
`$errors = `$null
[void][System.Management.Automation.Language.Parser]::ParseFile('$launcherPath', [ref]`$tokens, [ref]`$errors)
if (`$errors.Count) { exit 1 }
"@
& $windowsPowerShell -NoProfile -Command $parseCommand
if ($LASTEXITCODE -ne 0) { throw 'Packaged launcher failed Windows PowerShell 5.1 parsing.' }

Compress-Archive -LiteralPath $outputDirectory -DestinationPath $archivePath -CompressionLevel Optimal
[pscustomobject]@{
  Path = $archivePath
  SizeMB = [math]::Round((Get-Item -LiteralPath $archivePath).Length / 1MB, 2)
  SHA256 = Get-Sha256Hex $archivePath
} | ConvertTo-Json
