# Runs WitMesh's own tests on this Windows computer, from the unpacked folder, and writes the result to
# witmesh-selftest.txt beside this script's parent folder. Nothing is installed and nothing leaves the computer.
#   powershell -ExecutionPolicy Bypass -File install\selftest.ps1
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$out = Join-Path $root 'witmesh-selftest.txt'
"WitMesh self-test  $(Get-Date -Format s)  $([Environment]::OSVersion.VersionString)  node $(& node -v)" | Tee-Object -FilePath $out
& node --test "tests/unit.test.mjs" "tests/agent.test.mjs" "tests/platform.test.mjs" 2>&1 | Tee-Object -FilePath $out -Append
"exit code: $LASTEXITCODE" | Tee-Object -FilePath $out -Append
Write-Host "`nResult saved to $out"
