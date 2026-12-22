# Installs WitMesh for the current user on Windows. No administrator rights needed (on an organisation's computer the
# first-run screen asks for an administrator). Files go to %LOCALAPPDATA%\Programs\WitMesh. Nothing is downloaded.
# Usage (PowerShell, from the unpacked folder):   powershell -ExecutionPolicy Bypass -File install\install.ps1 [-Service]
param([switch]$Service)
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot
$app = Join-Path $env:LOCALAPPDATA 'Programs\WitMesh'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Write-Host 'WitMesh needs Node.js 22 or newer. Install it (for example: winget install OpenJS.NodeJS.LTS), open a new PowerShell window and run this again.'; exit 1 }
$major = [int](& node -p 'process.versions.node.split(".")[0]')
if ($major -lt 22) { Write-Host "Node.js $(& node -v) is too old; 22 or newer is needed."; exit 1 }
New-Item -ItemType Directory -Force -Path $app, (Join-Path $app 'net\bin') | Out-Null
foreach ($d in 'bin', 'core', 'ui') { if (Test-Path (Join-Path $app $d)) { Remove-Item -Recurse -Force (Join-Path $app $d) }; Copy-Item -Recurse (Join-Path $src $d) (Join-Path $app $d) }
Copy-Item (Join-Path $src 'package.json') $app -Force
$net = Join-Path $src 'net\bin\witmesh-net-windows-amd64.exe'
if (Test-Path $net) { Copy-Item $net (Join-Path $app 'net\bin') -Force } else { Write-Host 'Note: the network component is missing; one device works without it.' }
Set-Content -Path (Join-Path $app 'witmesh.cmd') -Value "@echo off`r`nnode `"%~dp0bin\witmesh.mjs`" %*" -Encoding ASCII
$path = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($path -split ';') -notcontains $app) { [Environment]::SetEnvironmentVariable('Path', ($path.TrimEnd(';') + ';' + $app), 'User'); Write-Host "Added $app to your PATH (open a new window to use the 'witmesh' command)." }
Write-Host "Installed to $app"
if ($Service) { & node (Join-Path $app 'bin\witmesh.mjs') service install; Write-Host 'WitMesh starts when you sign in.' }
Write-Host 'Start it:  witmesh start     then open it:  witmesh open'
