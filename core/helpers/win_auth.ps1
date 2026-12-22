# Checks that the person at this computer is its user. Mode "hello": Windows Hello (fingerprint, face or PIN).
# Mode "password": the account's password, read from stdin and checked with LogonUser. Exit 0 = accepted, 1 = refused,
# 2 = this way of checking is not available here.
param([string]$Mode = 'password', [string]$Reason = 'WitMesh')
$ErrorActionPreference = 'Stop'
if ($Mode -eq 'hello') {
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [void][Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
    function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
    $avail = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
    if ("$avail" -ne 'Available') { exit 2 }
    $res = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($Reason)) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
    if ("$res" -eq 'Verified') { exit 0 } else { exit 1 }
  } catch { exit 2 }
}
try {
  $pw = [Console]::In.ReadLine()
  Add-Type -Namespace WitMesh -Name Logon -MemberDefinition @'
[DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
public static extern bool LogonUser(string user, string domain, string password, int type, int provider, out System.IntPtr token);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(System.IntPtr h);
'@
  $id = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $domain, $user = if ($id.Contains('\')) { $id.Split('\', 2) } else { '.', $id }
  $tok = [IntPtr]::Zero
  $ok = [WitMesh.Logon]::LogonUser($user, $domain, $pw, 3, 0, [ref]$tok)
  if ($ok) { [void][WitMesh.Logon]::CloseHandle($tok); exit 0 } else { exit 1 }
} catch { exit 2 }
