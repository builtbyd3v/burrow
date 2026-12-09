# Private mode: nobody at the desk sees or drives this PC while you are away.
# A guard process in the desktop session blocks physical keyboard and mouse input with low-level hooks and blanks
# the monitors every minute. Injected input passes, so Moonlight (Apollo) and Synergy keep working.
# Windows will not disable a USB keyboard device ("Not supported"), hence hooks instead of drivers.
#   on     : start the guard now and at every logon.
#   off    : stop the guard and wake the monitors.
#   status : prints on only while the guard process runs, else off.
#   guard  : the guard itself (run by the BurrowPrivateGuard task).
#   wake   : wake the monitors in the desktop session (after a stream ends). Skipped while private.
# Escape at the desk (tailnet or SSH down): hold Ctrl+Alt+Shift and press F12. The guard deletes the flag and exits.
# Run elevated (the dev-win / minidev-win SSH sessions are). Copy with: scp burrow-private.ps1 <host>:burrow-private.ps1
param([Parameter(Mandatory)][ValidateSet('on', 'off', 'status', 'guard', 'wake', 'wakenow')][string]$Action)
$ErrorActionPreference = 'Stop'
$flag = 'C:\ProgramData\Burrow\private.on'
$task = 'BurrowPrivateGuard'
function Get-Guard { Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'burrow-private\.ps1.*\bguard\b' } }
# SSH runs in session 0, so wake the monitors from the desktop session with a one-shot interactive task.
function Invoke-Wake {
  $user = (Get-CimInstance Win32_ComputerSystem).UserName
  if (-not $user) { return 'Nobody signed in: nothing to wake.' }
  $act = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" wakenow"
  Register-ScheduledTask -TaskName BurrowWake -Action $act -Principal (New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive) -Force | Out-Null
  Start-ScheduledTask -TaskName BurrowWake
  Start-Sleep -Seconds 4
  Unregister-ScheduledTask -TaskName BurrowWake -Confirm:$false
  'Monitors woken.'
}
function Stop-Guard {
  Remove-Item $flag -ErrorAction SilentlyContinue
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  # Stopping the task ends conhost but not its PowerShell child, so end the guard itself.
  Get-Guard | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
}

switch ($Action) {
  'status' { if ((Test-Path $flag) -and (Get-Guard)) { 'on' } else { 'off' } }
  'guard' {
    if (-not (Test-Path $flag)) { return }
    Add-Type -ReferencedAssemblies System.Windows.Forms, System.Core -TypeDefinition @'
using System;
using System.IO;
using System.Linq;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class BurrowGuard {
  delegate IntPtr Hook(int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Hook fn, IntPtr mod, uint thread);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
  static string Flag;
  static int Held;   // physical Ctrl/Alt/Shift bits, tracked here because blocked keys never reach the key state
  static IntPtr OnKey(int c, IntPtr w, IntPtr l) {
    if (c < 0 || (Marshal.ReadInt32(l, 8) & 0x10) != 0) return CallNextHookEx(IntPtr.Zero, c, w, l);   // KBDLLHOOKSTRUCT.flags, LLKHF_INJECTED
    int vk = Marshal.ReadInt32(l, 0), bit = vk == 0xA2 || vk == 0xA3 ? 1 : vk == 0xA4 || vk == 0xA5 ? 2 : vk == 0xA0 || vk == 0xA1 ? 4 : 0;
    bool down = (int)w == 0x100 || (int)w == 0x104;
    if (bit != 0) Held = down ? Held | bit : Held & ~bit;
    if (down && vk == 0x7B && Held == 7) { try { File.Delete(Flag); } catch { } Application.Exit(); }   // Ctrl+Alt+Shift+F12
    return (IntPtr)1;
  }
  static readonly Hook Keys = OnKey;
  static readonly Hook Mouse = (c, w, l) => c >= 0 && (Marshal.ReadInt32(l, 12) & 0x1) == 0 ? (IntPtr)1 : CallNextHookEx(IntPtr.Zero, c, w, l); // MSLLHOOKSTRUCT.flags, LLMHF_INJECTED
  // A Moonlight session holds Apollo's UDP ports; Apollo's ensure_only_display already darkens the monitors then.
  static bool Streaming() { return IPGlobalProperties.GetIPGlobalProperties().GetActiveUdpListeners().Any(p => p.Port >= 47998 && p.Port <= 48000); }
  static void Blank() { if (!Streaming()) PostMessage((IntPtr)0xFFFF, 0x0112, (IntPtr)0xF170, (IntPtr)2); }   // SC_MONITORPOWER off
  public static void Run(string flag) {
    Flag = flag;
    IntPtr mod = GetModuleHandle(null);
    if (SetWindowsHookEx(13, Keys, mod, 0) == IntPtr.Zero || SetWindowsHookEx(14, Mouse, mod, 0) == IntPtr.Zero) return;   // no hooks: exit, so status reads off
    var t = new Timer { Interval = 60000 };
    t.Tick += (s, e) => { if (!File.Exists(flag)) Application.Exit(); else Blank(); };
    t.Start();
    Blank();
    Application.Run();
  }
}
'@
    [BurrowGuard]::Run($flag)
  }
  'on' {
    New-Item -ItemType Directory -Force (Split-Path $flag) | Out-Null
    Set-Content $flag (Get-Date -Format o)
    # conhost --headless: no console window on the desktop.
    $act = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" guard"
    $who = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest
    $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
    Register-ScheduledTask -TaskName $task -Action $act -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME) -Principal $who -Settings $set -Force | Out-Null
    Start-ScheduledTask -TaskName $task
    Start-Sleep -Seconds 4
    # Roll back on failure, or the flag and logon task would lock the desk at the next sign-in while the UI says off.
    if (-not (Get-Guard)) { Stop-Guard; throw 'Guard did not start (is anyone signed in on this PC?). Private stays off.' }
    'Private on: physical keyboard and mouse blocked, monitors blanking.'
  }
  'off' {
    Stop-Guard
    Invoke-Wake | Out-Null
    'Private off: keyboard, mouse and monitors back.'
  }
  'wake' {
    if (Test-Path $flag) { 'Private is on: monitors stay dark.'; return }
    Invoke-Wake
  }
  'wakenow' {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BurrowWake {
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  public static void Run() {
    IntPtr r; SendMessageTimeout((IntPtr)0xFFFF, 0x0112, (IntPtr)0xF170, (IntPtr)(-1), 2, 1000, out r);   // SC_MONITORPOWER on
    mouse_event(1, 1, 0, 0, UIntPtr.Zero); mouse_event(1, -1, 0, 0, UIntPtr.Zero);                    // 1 px jiggle wakes DPMS
  }
}
'@
    [BurrowWake]::Run()
  }
}
