$ErrorActionPreference = 'Stop'
$conf = 'C:\Program Files\Apollo\config\sunshine.conf'
$scope = @('100.64.0.0/10','192.168.0.0/16')
# 1. headless_mode = enabled (keep every other line)
$lines = @(Get-Content $conf | ? { $_ -notmatch '^\s*headless_mode\s*=' })
$before = Get-Content -Raw $conf
$new = ($lines + 'headless_mode = enabled') -join "`r`n"
if ($before.Trim() -ne $new.Trim()) {
  [IO.File]::WriteAllText($conf, $new + "`r`n", (New-Object Text.UTF8Encoding $false))
  Restart-Service ApolloService; "config changed, ApolloService restarted"
} else { "config unchanged" }
# 2. Firewall: drop installer's any-address rules, add scoped TCP+UDP rules
Get-NetFirewallRule -DisplayName 'Apollo' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
$name = 'Apollo Streaming (Tailscale + LAN)'
Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort 47984,47989,47990,48010 -RemoteAddress $scope -Profile Any | Out-Null
New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol UDP -LocalPort '47998-48000',48002,48010 -RemoteAddress $scope -Profile Any | Out-Null
# 3. Report
'--- conf'; Get-Content $conf
'--- service'; Get-CimInstance Win32_Service -Filter "Name='ApolloService'" | % { "{0} {1} {2}" -f $_.Name,$_.State,$_.StartMode }
'--- SudoVDA'; Get-PnpDevice -ErrorAction SilentlyContinue | ? { $_.FriendlyName -match 'SudoVDA|Virtual Display' } | % { "{0} | {1} | {2}" -f $_.FriendlyName,$_.Status,$_.Class }
'--- rules touching Apollo ports or program'
Get-NetFirewallRule -Direction Inbound -Enabled True | % {
  $p = $_ | Get-NetFirewallPortFilter; $ap = $_ | Get-NetFirewallApplicationFilter
  $ports = ($p.LocalPort -join ',')
  if ($ap.Program -match 'Apollo|sunshine' -or $ports -match '4798|4799|4800') {
    $a = $_ | Get-NetFirewallAddressFilter
    "{0} | {1} | {2} | remote={3}" -f $_.DisplayName,$p.Protocol,$ports,($a.RemoteAddress -join ',')
  } }
'--- listening'; Get-NetTCPConnection -State Listen -LocalPort 47984,47989,47990,48010 -ErrorAction SilentlyContinue | % { "{0}:{1}" -f $_.LocalAddress,$_.LocalPort } | sort -Unique
