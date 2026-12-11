# Sign in at the Windows lock or logon screen with the Windows Hello PIN, so a remote boot or wake lands on a desktop.
#   unlock : (default) read the PIN from stdin and type it into LogonUI. Prints Signed in. or Already signed in.
#   lock   : lock the signed-in user's screen (LockWorkStation, run in their session by a one-shot task). Prints Locked. or Already locked.
#   status : locked while LogonUI.exe runs, unlocked when a user is signed in, else starting (fresh boot).
#   system / worker : internal stages, run by the one-shot BurrowSignin task.
# How: SSH runs in session 0 and cannot reach the lock screen. A one-shot SYSTEM task copies its own token into the
# console session and starts the worker on the WinSta0\Winlogon desktop, where SendInput reaches LogonUI.
# The PIN never touches a command line: stdin -> SYSTEM-only file in C:\ProgramData\Burrow\signin -> worker, deleted in finally.
# Run elevated (the dev-win / minidev-win SSH sessions are). Copy with: scp burrow-signin.ps1 <host>:burrow-signin.ps1
param([ValidateSet('unlock', 'lock', 'status', 'system', 'worker')][string]$Action = 'unlock')
$ErrorActionPreference = 'Stop'
$dir = 'C:\ProgramData\Burrow\signin'
$pinFile = "$dir\pin"
$log = "$dir\signin.log"
$task = 'BurrowSignin'
$lockTask = 'BurrowLock'
function Test-Locked { [bool](Get-Process LogonUI -ErrorAction SilentlyContinue) }
function Write-Log($m) { Add-Content $log "$(Get-Date -Format s) [$Action] $m" }
$system = [Security.Principal.SecurityIdentifier]'S-1-5-18'
$admins = [Security.Principal.SecurityIdentifier]'S-1-5-32-544'

switch ($Action) {
  'status' { if (Test-Locked) { 'locked' } elseif ((Get-CimInstance Win32_ComputerSystem).UserName) { 'unlocked' } else { 'starting' } }
  'unlock' {
    if (-not (Test-Locked)) {
      if ((Get-CimInstance Win32_ComputerSystem).UserName) { 'Already signed in.'; return }
      Write-Error 'Logon screen is not up yet (no LogonUI, nobody signed in).'; exit 3
    }
    $pin = [Console]::In.ReadToEnd().Trim()
    if ($pin -notmatch '^[0-9]{4,}$') { Write-Error 'PIN on stdin must be 4 or more digits.'; exit 2 }
    # Directory: SYSTEM and Administrators only. PIN file: SYSTEM only, set at create time so no readable window exists.
    New-Item -ItemType Directory -Force $dir | Out-Null
    $da = New-Object Security.AccessControl.DirectorySecurity
    $da.SetAccessRuleProtection($true, $false)
    foreach ($s in $system, $admins) { $da.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))) }
    Set-Acl $dir $da
    $fa = New-Object Security.AccessControl.FileSecurity
    $fa.SetAccessRuleProtection($true, $false)
    $fa.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($system, 'FullControl', 'Allow')))
    try {
      Remove-Item $pinFile -Force -ErrorAction SilentlyContinue
      $f = [IO.File]::Create($pinFile, 64, [IO.FileOptions]::None, $fa)
      try { $b = [Text.Encoding]::ASCII.GetBytes($pin); $f.Write($b, 0, $b.Length) } finally { $f.Dispose() }
      $pin = $null
      $act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Action system"
      $who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
      Register-ScheduledTask -TaskName $task -Action $act -Principal $who -Force | Out-Null
      Start-ScheduledTask -TaskName $task
      $end = (Get-Date).AddSeconds(40)
      do { Start-Sleep -Milliseconds 500 } while ((Get-ScheduledTask -TaskName $task).State -eq 'Running' -and (Get-Date) -lt $end)
      $end = (Get-Date).AddSeconds(8)
      while ((Test-Locked) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 500 }
      if (Test-Locked) { Write-Error "Still locked after typing the PIN. Worker log: $log"; exit 1 }
      'Signed in.'
    } finally {
      Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
      Remove-Item $pinFile -Force -ErrorAction SilentlyContinue
    }
  }
  'lock' {
    if (Test-Locked) { 'Already locked.'; return }
    $user = (Get-CimInstance Win32_ComputerSystem).UserName
    if (-not $user) { Write-Error 'No signed-in user session to lock.'; exit 3 }
    try {
      $act = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\rundll32.exe" -Argument 'user32.dll,LockWorkStation'
      $who = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive
      Register-ScheduledTask -TaskName $lockTask -Action $act -Principal $who -Force | Out-Null
      Start-ScheduledTask -TaskName $lockTask
      $end = (Get-Date).AddSeconds(5)
      while (-not (Test-Locked) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 250 }
    } finally {
      Unregister-ScheduledTask -TaskName $lockTask -Confirm:$false -ErrorAction SilentlyContinue
    }
    if (-not (Test-Locked)) { Write-Error 'Screen did not lock.'; exit 1 }
    'Locked.'
  }
  'system' {
    # SYSTEM in session 0: start the worker as SYSTEM in the console session, on the Winlogon desktop.
    try {
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class BurrowSpawn {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI {
    public int cb; public string r, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr proc, thread; public int pid, tid; }
  [DllImport("kernel32.dll")] static extern uint WTSGetActiveConsoleSessionId();
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr tok);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr tok, uint access, IntPtr sa, int level, int type, out IntPtr dup);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr tok, int cls, ref uint val, int len);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr tok, string app, StringBuilder cmd,
    IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref SI si, out PI pi);
  [DllImport("ntdll.dll")] static extern int RtlAdjustPrivilege(int priv, bool enable, bool thread, out bool was);
  static void Check(bool ok, string what) { if (!ok) throw new Exception(what + " failed: " + Marshal.GetLastWin32Error()); }
  public static string Run(string app, string cmd) {
    bool was;
    foreach (int p in new[] { 3, 5, 7 }) RtlAdjustPrivilege(p, true, false, out was);   // AssignPrimaryToken, IncreaseQuota, Tcb
    uint session = WTSGetActiveConsoleSessionId();
    IntPtr tok, dup;
    Check(OpenProcessToken(GetCurrentProcess(), 0x2000000, out tok), "OpenProcessToken");                    // MAXIMUM_ALLOWED
    Check(DuplicateTokenEx(tok, 0x2000000, IntPtr.Zero, 2, 1, out dup), "DuplicateTokenEx");                // impersonation level, primary token
    Check(SetTokenInformation(dup, 12, ref session, 4), "SetTokenInformation(TokenSessionId)");
    var si = new SI { cb = Marshal.SizeOf(typeof(SI)), desktop = "WinSta0\\Winlogon" };
    PI pi;
    Check(CreateProcessAsUser(dup, app, new StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref si, out pi), "CreateProcessAsUser");   // CREATE_NO_WINDOW
    uint code = 259;
    if (WaitForSingleObject(pi.proc, 40000) == 0) GetExitCodeProcess(pi.proc, out code);
    CloseHandle(pi.proc); CloseHandle(pi.thread); CloseHandle(dup); CloseHandle(tok);
    return "session " + session + ", worker exit " + code;
  }
}
'@
      $ps = "$PSHOME\powershell.exe"
      Write-Log ([BurrowSpawn]::Run($ps, "`"$ps`" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Action worker"))
    } catch { Write-Log "error: $_" } finally { Remove-Item $pinFile -Force -ErrorAction SilentlyContinue }
  }
  'worker' {
    # SYSTEM in the console session on the Winlogon desktop. Never logs the PIN.
    try {
      $pin = ([IO.File]::ReadAllText($pinFile)).Trim()
      Remove-Item $pinFile -Force
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class BurrowKeys {
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MI mi; [FieldOffset(0)] public KI ki; }
  [StructLayout(LayoutKind.Sequential)] struct IN { public uint type; public U u; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] inputs, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desk);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desk);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int index, StringBuilder buf, int len, out int need);
  static string InputDesktop() {
    IntPtr d = OpenInputDesktop(0, false, 0x0001);   // DESKTOP_READOBJECTS
    if (d == IntPtr.Zero) return "?";
    var b = new StringBuilder(64); int n; GetUserObjectInformation(d, 2, b, 128, out n); CloseDesktop(d);   // UOI_NAME
    return b.ToString();
  }
  static int Dropped;   // SendInput refusals (wrong desktop, UIPI)
  static void Send(IN i) { if (SendInput(1, new[] { i }, Marshal.SizeOf(typeof(IN))) == 0) Dropped++; }
  static void Move(int dx) { Send(new IN { type = 0, u = new U { mi = new MI { dx = dx, flags = 0x1 } } }); }   // MOUSEEVENTF_MOVE
  static void Key(ushort vk) {   // hardware scan codes: LogonUI ignores virtual-key-only input
    ushort sc = (ushort)MapVirtualKey(vk, 0);
    Send(new IN { type = 1, u = new U { ki = new KI { scan = sc, flags = 0x8 } } });         // KEYEVENTF_SCANCODE
    Thread.Sleep(30);
    Send(new IN { type = 1, u = new U { ki = new KI { scan = sc, flags = 0x8 | 0x2 } } });   // + KEYUP
    Thread.Sleep(60);
  }
  // Follow the input desktop: the Win11 curtain sits on Default, the PIN box on Winlogon. A fresh thread owns no
  // windows, so SetThreadDesktop works on it (it fails on PowerShell's own thread).
  static string Attach() {
    IntPtr d = OpenInputDesktop(0, false, 0x10000000);   // GENERIC_ALL
    return InputDesktop() + (d != IntPtr.Zero && SetThreadDesktop(d) ? "" : "(attach failed)");
  }
  public static string Run(string pin) {
    string log = "";
    var t = new Thread(() => {
      log = "curtain on " + Attach();
      Move(1); Move(-1);                              // wake the display
      Key(0x08); Thread.Sleep(1500);                  // Backspace lifts the lock curtain without typing a character
      log += ", PIN box on " + Attach();
      for (int i = 0; i < pin.Length + 2; i++) Key(0x08);   // clear any stray input in the PIN box
      foreach (char c in pin) Key((ushort)c);         // '0'..'9' are VK 0x30..0x39
      Thread.Sleep(2000);                             // Hello PIN submits itself on the last digit
      if (InputDesktop() == "Winlogon") { Attach(); Key(0x0D); log += ", pressed Enter"; }
    });
    t.Start(); t.Join();
    return log + ", " + Dropped + " inputs refused";
  }
}
'@
      Write-Log ([BurrowKeys]::Run($pin))
    } catch { Write-Log "error: $_" } finally { Remove-Item $pinFile -Force -ErrorAction SilentlyContinue }
  }
}
