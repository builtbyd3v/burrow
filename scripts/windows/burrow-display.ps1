# Make Dev's vertical or 1440p screen the primary display. Work Mode: portrait. Performance Mode: landscape.
#   burrow-display.ps1 portrait|landscape [-DryRun]
# Changes nothing unless exactly two displays are active, one portrait and one landscape (Apollo's virtual display
# or a sleeping monitor make it skip). Never fails the caller: problems are logged and it exits 0.
# Display settings belong to the signed-in session. From SSH (session 0) it reruns itself in that session through a
# one-shot task as the signed-in user; with nobody signed in it skips.
# Log: C:\ProgramData\Burrow\display.log. Copy with: scp burrow-display.ps1 dev-win:burrow-display.ps1
param([Parameter(Mandatory)][ValidateSet('portrait', 'landscape')][string]$Primary, [switch]$DryRun, [switch]$InSession)
$ErrorActionPreference = 'Stop'
$dir = 'C:\ProgramData\Burrow'
$log = "$dir\display.log"
$task = 'BurrowDisplay'
function Write-Log($m) { New-Item -ItemType Directory -Force $dir | Out-Null; Add-Content $log "$(Get-Date -Format s) [$Primary] $m"; $m }

if ([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -and -not $InSession) {
  $user = (Get-CimInstance Win32_ComputerSystem).UserName
  if (-not $user) { Write-Log 'nobody signed in, display unchanged'; exit 0 }
  $dry = if ($DryRun) { ' -DryRun' } else { '' }
  $act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Primary $Primary -InSession$dry"
  $who = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive
  $before = (Get-Content $log -ErrorAction SilentlyContinue | Measure-Object).Count
  try {
    Register-ScheduledTask -TaskName $task -Action $act -Principal $who -Force | Out-Null
    Start-ScheduledTask -TaskName $task
    $end = (Get-Date).AddSeconds(15)
    do { Start-Sleep -Milliseconds 300 } while ((Get-ScheduledTask -TaskName $task).State -eq 'Running' -and (Get-Date) -lt $end)
  } catch { Write-Log "could not run in $user's session: $_" | Out-Null }
  finally { Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue }
  Get-Content $log -ErrorAction SilentlyContinue | Select-Object -Skip $before
  exit 0
}

try {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
// CCD API (QueryDisplayConfig / SetDisplayConfig), what Settings uses. ChangeDisplaySettingsEx failed with -1 when
// making the rotated screen primary. The primary display is the source whose desktop position is 0,0.
public static class BurrowDisplay {
  [StructLayout(LayoutKind.Explicit, Size = 72)] struct PATH {                                  // DISPLAYCONFIG_PATH_INFO
    [FieldOffset(12)] public uint sourceModeIdx; [FieldOffset(40)] public int rotation; }         // rotation: 2 = 90, 4 = 270 degrees
  [StructLayout(LayoutKind.Explicit, Size = 64)] struct MODE {                                  // DISPLAYCONFIG_MODE_INFO
    [FieldOffset(0)] public int infoType; [FieldOffset(4)] public uint id;
    [FieldOffset(16)] public uint width; [FieldOffset(20)] public uint height;                 // source mode: desktop size
    [FieldOffset(28)] public int x; [FieldOffset(32)] public int y; }                           // source mode: desktop position
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint np, [Out] PATH[] p, ref uint nm, [Out] MODE[] m, IntPtr topo);
  [DllImport("user32.dll")] static extern int SetDisplayConfig(uint np, PATH[] p, uint nm, MODE[] m, uint flags);
  public class Screen { public string Name; public int Index, X, Y, W, H; public bool Primary { get { return X == 0 && Y == 0; } } public bool Portrait { get { return H > W; } } }
  static PATH[] paths; static MODE[] modes;
  public static List<Screen> Active() {
    uint np, nm; int r = GetDisplayConfigBufferSizes(2, out np, out nm);   // QDC_ONLY_ACTIVE_PATHS
    if (r != 0) throw new Exception("GetDisplayConfigBufferSizes failed: " + r);
    paths = new PATH[np]; modes = new MODE[nm];
    r = QueryDisplayConfig(2, ref np, paths, ref nm, modes, IntPtr.Zero);
    if (r != 0) throw new Exception("QueryDisplayConfig failed: " + r);
    Array.Resize(ref paths, (int)np); Array.Resize(ref modes, (int)nm);
    var list = new List<Screen>();
    foreach (var p in paths) {
      int i = (int)p.sourceModeIdx;
      if (i >= modes.Length || modes[i].infoType != 1 || list.Exists(d => d.Index == i)) continue;   // DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE
      bool turned = p.rotation == 2 || p.rotation == 4;   // the source mode is the size before rotation
      int w = (int)modes[i].width, h = (int)modes[i].height;
      list.Add(new Screen { Name = "source " + modes[i].id, Index = i, X = modes[i].x, Y = modes[i].y, W = turned ? h : w, H = turned ? w : h });
    }
    return list;
  }
  public static string Describe(List<Screen> s) {
    var parts = new List<string>();
    foreach (var d in s) parts.Add(d.W + "x" + d.H + " at " + d.X + "," + d.Y + (d.Primary ? " primary" : ""));
    return string.Join("; ", parts.ToArray());
  }
  // Shift every source so the target sits at 0,0, then apply and save in one call.
  public static string MakePrimary(List<Screen> s, Screen target) {
    int dx = target.X, dy = target.Y;
    foreach (var d in s) { modes[d.Index].x -= dx; modes[d.Index].y -= dy; }
    // SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG | SDC_SAVE_TO_DATABASE | SDC_ALLOW_CHANGES
    int r = SetDisplayConfig((uint)paths.Length, paths, (uint)modes.Length, modes, 0x80 | 0x20 | 0x200 | 0x400);
    return r == 0 ? "applied" : "SetDisplayConfig failed with " + r;
  }
}
'@
  $screens = [BurrowDisplay]::Active()
  $now = [BurrowDisplay]::Describe($screens)
  $want = @($screens | Where-Object { $_.Portrait -eq ($Primary -eq 'portrait') })
  if ($screens.Count -ne 2 -or $want.Count -ne 1) { Write-Log "skipped, need one portrait and one landscape display: $now"; exit 0 }
  if ($want[0].Primary) { Write-Log "already primary: $now"; exit 0 }
  if ($DryRun) { Write-Log "dry run, would make $($want[0].Name) primary: $now"; exit 0 }
  $r = [BurrowDisplay]::MakePrimary($screens, $want[0])
  Write-Log "$r, now $([BurrowDisplay]::Describe([BurrowDisplay]::Active()))"
} catch { Write-Log "error: $_" }
exit 0
