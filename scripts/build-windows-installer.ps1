[CmdletBinding()]
param()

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
$packageDirectory = Join-Path $distRoot 'CodexReset-win-x64'
$payloadPath = Join-Path $distRoot 'CodexReset-payload.zip'
$setupPath = Join-Path $distRoot 'CodexReset-Setup.exe'
$iconPath = Join-Path $distRoot 'CodexReset.ico'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path -LiteralPath $compiler)) {
  throw '.NET Framework C# compiler was not found.'
}

& (Join-Path $projectRoot 'scripts\package-windows.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Windows package build failed.' }

$iconBuilderPath = Join-Path $distRoot 'CodexResetIconBuilder.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ /reference:System.dll `
  /reference:System.Drawing.dll /out:$iconBuilderPath `
  (Join-Path $projectRoot 'installer\CodexResetIconBuilder.cs')
if ($LASTEXITCODE -ne 0) { throw 'Icon builder compilation failed.' }
& $iconBuilderPath $iconPath
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $iconPath)) { throw 'Icon generation failed.' }
Remove-Item -LiteralPath $iconBuilderPath -Force

$launcherSource = Join-Path $projectRoot 'installer\CodexResetLauncher.cs'
$launcherPath = Join-Path $packageDirectory 'CodexReset.exe'
$launcherOutputArgument = "/out:$launcherPath"
& $compiler /nologo /target:winexe /platform:x64 /optimize+ `
  /reference:System.dll /reference:System.Drawing.dll /reference:System.Management.dll /reference:System.Windows.Forms.dll `
  /win32icon:$iconPath `
  $launcherOutputArgument $launcherSource
if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed.' }

$packageArchive = Join-Path $distRoot 'CodexReset-win-x64.zip'
if (Test-Path -LiteralPath $packageArchive) { Remove-Item -LiteralPath $packageArchive -Force }
Compress-Archive -LiteralPath $packageDirectory -DestinationPath $packageArchive -CompressionLevel Optimal

if (Test-Path -LiteralPath $payloadPath) { Remove-Item -LiteralPath $payloadPath -Force }
Compress-Archive -Path (Join-Path $packageDirectory '*') -DestinationPath $payloadPath -CompressionLevel Optimal

$installerSource = Join-Path $projectRoot 'installer\CodexResetInstaller.cs'
if (Test-Path -LiteralPath $setupPath) { Remove-Item -LiteralPath $setupPath -Force }
$resourceArgument = "/resource:$payloadPath,CodexResetPayload"
$setupOutputArgument = "/out:$setupPath"
& $compiler /nologo /target:winexe /platform:x64 /optimize+ `
  /reference:System.dll /reference:System.Core.dll /reference:System.Windows.Forms.dll /reference:Microsoft.CSharp.dll `
  /reference:System.Management.dll `
  /win32icon:$iconPath `
  /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll `
  $resourceArgument $setupOutputArgument $installerSource
if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }

Remove-Item -LiteralPath $payloadPath -Force
[pscustomobject]@{
  Path = $setupPath
  SizeMB = [math]::Round((Get-Item -LiteralPath $setupPath).Length / 1MB, 2)
  SHA256 = Get-Sha256Hex $setupPath
} | ConvertTo-Json
