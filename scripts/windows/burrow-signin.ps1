# Sign in at the Windows lock or logon screen with the Windows Hello PIN, so a remote boot or wake lands on a desktop.
#   unlock : (default) read the PIN from stdin and type it into LogonUI. Prints Signed in. or Already signed in.
#   lock   : lock the signed-in user's screen (LockWorkStation, run in their session by a one-shot task). Prints Locked. or Already locked.
#   status : locked while LogonUI.exe runs, unlocked when a user is signed in, else starting (fresh boot).
#   op-unlock : read the PIN from stdin and start the 1Password step below on its own. unlock starts it after typing the PIN.
#   system / worker : internal stages, run by the one-shot BurrowSignin task.
#   op-system / op-worker : internal stages of the 1Password step, run by the BurrowOnePassword task. Detached: for up to
#     2 min after sign-in it waits for 1Password's lock screen with its Windows Hello prompt, types the same PIN once, then
#     closes the 1Password window (like its X), so 1Password keeps running in the tray. Never types into any other window.
#     If the lock screen shows only the password box (1Password skipped its own Hello request, seen 2026-12-15 on
#     MiniDev), it clicks the lock screen's Windows Hello button through UI Automation, which types nothing.
# How: SSH runs in session 0 and cannot reach the lock screen. A one-shot SYSTEM task copies its own token into the
# console session and starts the worker on the WinSta0\Winlogon desktop, where SendInput reaches LogonUI.
# The PIN never touches a command line: stdin -> SYSTEM-only file in C:\ProgramData\Burrow\signin -> worker, deleted in finally.
# Run elevated (the dev-win / minidev-win SSH sessions are). Copy with: scp burrow-signin.ps1 <host>:burrow-signin.ps1
param([ValidateSet('unlock', 'lock', 'status', 'op-unlock', 'system', 'worker', 'op-system', 'op-worker')][string]$Action = 'unlock')
$ErrorActionPreference = 'Stop'
$dir = 'C:\ProgramData\Burrow\signin'
$pinFile = "$dir\pin"
$opPinFile = "$dir\op-pin"
$log = "$dir\signin.log"
$task = 'BurrowSignin'
$lockTask = 'BurrowLock'
$opTask = 'BurrowOnePassword'
function Test-Locked { [bool](Get-Process LogonUI -ErrorAction SilentlyContinue) }
function Write-Log($m) { Add-Content $log "$(Get-Date -Format s) [$Action] $m" }
$system = [Security.Principal.SecurityIdentifier]'S-1-5-18'
$admins = [Security.Principal.SecurityIdentifier]'S-1-5-32-544'
function Read-Pin {
  $p = [Console]::In.ReadToEnd().Trim()
  if ($p -notmatch '^[0-9]{4,}$') { Write-Error 'PIN on stdin must be 4 or more digits.'; exit 2 }
  $p
}
# Directory: SYSTEM and Administrators only. PIN file: SYSTEM only, set at create time so no readable window exists.
function Write-Secret($path, $pin) {
  New-Item -ItemType Directory -Force $dir | Out-Null
  $da = New-Object Security.AccessControl.DirectorySecurity
  $da.SetAccessRuleProtection($true, $false)
  foreach ($s in $system, $admins) { $da.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))) }
  Set-Acl $dir $da
  $fa = New-Object Security.AccessControl.FileSecurity
  $fa.SetAccessRuleProtection($true, $false)
  $fa.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($system, 'FullControl', 'Allow')))
  Remove-Item $path -Force -ErrorAction SilentlyContinue
  $f = [IO.File]::Create($path, 64, [IO.FileOptions]::None, $fa)
  try { $b = [Text.Encoding]::ASCII.GetBytes($pin); $f.Write($b, 0, $b.Length) } finally { $f.Dispose() }
}
# Fire and forget: the task outlives this SSH call. The task holds no secret; op-worker deletes op-pin on read.
function Start-OnePassword($pin) {
  Write-Secret $opPinFile $pin
  $act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Action op-system"
  $who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 4)
  try {
    Register-ScheduledTask -TaskName $opTask -Action $act -Principal $who -Settings $set -Force | Out-Null
    Start-ScheduledTask -TaskName $opTask
  } catch { Remove-Item $opPinFile -Force -ErrorAction SilentlyContinue; throw }
}

switch ($Action) {
  'status' { if (Test-Locked) { 'locked' } elseif ((Get-CimInstance Win32_ComputerSystem).UserName) { 'unlocked' } else { 'starting' } }
  'unlock' {
    if (-not (Test-Locked)) {
      if ((Get-CimInstance Win32_ComputerSystem).UserName) { 'Already signed in.'; return }
      Write-Error 'Logon screen is not up yet (no LogonUI, nobody signed in).'; exit 3
    }
    $pin = Read-Pin
    try {
      Write-Secret $pinFile $pin
      $act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Action system"
      $who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
      Register-ScheduledTask -TaskName $task -Action $act -Principal $who -Force | Out-Null
      Start-ScheduledTask -TaskName $task
      $end = (Get-Date).AddSeconds(40)
      do { Start-Sleep -Milliseconds 500 } while ((Get-ScheduledTask -TaskName $task).State -eq 'Running' -and (Get-Date) -lt $end)
      $end = (Get-Date).AddSeconds(8)
      while ((Test-Locked) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 500 }
      if (Test-Locked) { Write-Error "Still locked after typing the PIN. Worker log: $log"; exit 1 }
      try { Start-OnePassword $pin } catch { Write-Log "1Password step not started: $_" }
      'Signed in.'
    } finally {
      Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
      Remove-Item $pinFile -Force -ErrorAction SilentlyContinue
    }
  }
  'op-unlock' {
    if (-not (Get-CimInstance Win32_ComputerSystem).UserName) { Write-Error 'Nobody is signed in.'; exit 3 }
    Start-OnePassword (Read-Pin)
    'Started the 1Password unlock. Log: ' + $log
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
  { $_ -in 'system', 'op-system' } {
    # SYSTEM in session 0: start the worker as SYSTEM in the console session. The PIN worker goes on the Winlogon
    # desktop (LogonUI), the 1Password worker on Default (the signed-in desktop).
    $op = $Action -eq 'op-system'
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
  public static string Run(string app, string cmd, string desktop, uint waitMs) {
    bool was;
    foreach (int p in new[] { 3, 5, 7 }) RtlAdjustPrivilege(p, true, false, out was);   // AssignPrimaryToken, IncreaseQuota, Tcb
    uint session = WTSGetActiveConsoleSessionId();
    IntPtr tok, dup;
    Check(OpenProcessToken(GetCurrentProcess(), 0x2000000, out tok), "OpenProcessToken");                    // MAXIMUM_ALLOWED
    Check(DuplicateTokenEx(tok, 0x2000000, IntPtr.Zero, 2, 1, out dup), "DuplicateTokenEx");                // impersonation level, primary token
    Check(SetTokenInformation(dup, 12, ref session, 4), "SetTokenInformation(TokenSessionId)");
    var si = new SI { cb = Marshal.SizeOf(typeof(SI)), desktop = desktop };
    PI pi;
    Check(CreateProcessAsUser(dup, app, new StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref si, out pi), "CreateProcessAsUser");   // CREATE_NO_WINDOW
    uint code = 259;
    if (WaitForSingleObject(pi.proc, waitMs) == 0) GetExitCodeProcess(pi.proc, out code);
    CloseHandle(pi.proc); CloseHandle(pi.thread); CloseHandle(dup); CloseHandle(tok);
    return "session " + session + ", worker exit " + code;
  }
}
'@
      $ps = "$PSHOME\powershell.exe"
      $stage, $desk, $wait = if ($op) { 'op-worker', 'WinSta0\Default', 180000 } else { 'worker', 'WinSta0\Winlogon', 40000 }
      Write-Log ([BurrowSpawn]::Run($ps, "`"$ps`" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Action $stage", $desk, $wait))
    } catch { Write-Log "error: $_" } finally { Remove-Item ($(if ($op) { $opPinFile } else { $pinFile })) -Force -ErrorAction SilentlyContinue }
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
  'op-worker' {
    # SYSTEM in the console session on the Default desktop. Never logs the PIN.
    try {
      $pin = ([IO.File]::ReadAllText($opPinFile)).Trim()
      Remove-Item $opPinFile -Force
      Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
      $uia = [Windows.Automation.AutomationElement].Assembly.Location, [Windows.Automation.ControlType].Assembly.Location
      Add-Type -ReferencedAssemblies $uia -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
public static class BurrowOnePassword {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; long pad; }   // pad: INPUT is sized by MOUSEINPUT, its largest member
  [StructLayout(LayoutKind.Sequential)] struct IN { public uint type; public KI ki; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] inputs, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  static string Title(IntPtr h) { var b = new StringBuilder(256); GetWindowText(h, b, 256); return b.ToString(); }
  static string Proc(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; } }
  // First visible top-level window of that process whose title passes the test.
  static IntPtr Find(string proc, Func<string, bool> title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { if (IsWindowVisible(h) && Proc(h) == proc && title(Title(h))) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  static IntPtr Lock() { return Find("1Password", t => t.StartsWith("Lock Screen") && t.EndsWith("1Password")); }
  static IntPtr App() { return Find("1Password", t => t.EndsWith("1Password")); }
  static IntPtr Hello() { return Find("CredentialUIBroker", t => t == "Windows Security"); }
  static void Key(ushort vk, uint up) {
    ushort sc = (ushort)MapVirtualKey(vk, 0);
    SendInput(1, new[] { new IN { type = 1, ki = new KI { vk = vk, scan = sc, flags = up } } }, Marshal.SizeOf(typeof(IN)));
  }
  static void Tap(ushort vk) { Key(vk, 0); Thread.Sleep(30); Key(vk, 2); Thread.Sleep(60); }   // KEYEVENTF_KEYUP = 2
  // Click the lock screen's Windows Hello button. Electron builds its accessibility tree on the first UIA query, so retry.
  static string AskHello(IntPtr lockWin) {
    var names = new List<string>();
    for (int i = 0; i < 6; i++) {
      names.Clear();
      var buttons = AutomationElement.FromHandle(lockWin).FindAll(TreeScope.Descendants,
        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button));
      foreach (AutomationElement b in buttons) {
        string n = b.Current.Name ?? "";
        names.Add(n);
        object pat;
        if (n.IndexOf("Hello", StringComparison.OrdinalIgnoreCase) >= 0 && b.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) {
          ((InvokePattern)pat).Invoke();
          return "clicked '" + n + "'";
        }
      }
      Thread.Sleep(500);
    }
    return "no Windows Hello button (buttons: " + string.Join(" | ", names.ToArray()) + ")";
  }
  static string Foreground() { IntPtr f = GetForegroundWindow(); return Proc(f) + " '" + Title(f) + "'"; }
  public static string Run(string pin, int waitS) {
    IntPtr lockWin = IntPtr.Zero, hello = IntPtr.Zero;
    var end = DateTime.UtcNow.AddSeconds(waitS);
    int unlockedPolls = 0;   // a window seen once may not have its Lock Screen title yet
    DateTime lockSeen = DateTime.MaxValue;
    var asked = new List<string>();
    for (;;) {
      lockWin = Lock(); hello = Hello();
      if (lockWin != IntPtr.Zero && hello != IntPtr.Zero) break;
      unlockedPolls = App() != IntPtr.Zero && lockWin == IntPtr.Zero ? unlockedPolls + 1 : 0;
      if (unlockedPolls >= 3) return "1Password already unlocked, nothing typed";
      if (lockWin != IntPtr.Zero && lockSeen == DateTime.MaxValue) lockSeen = DateTime.UtcNow;
      // 1Password normally asks Hello within 2 s of showing its lock screen. Ask for it at 10 s and again at 40 s.
      if (lockWin != IntPtr.Zero && asked.Count < 2 && DateTime.UtcNow > lockSeen.AddSeconds(asked.Count == 0 ? 10 : 40)) {
        try { asked.Add(AskHello(lockWin)); } catch (Exception e) { asked.Add("UI Automation error: " + e.Message); }
      }
      if (DateTime.UtcNow > end) {
        string saw = lockWin != IntPtr.Zero ? "lock screen up" : App() != IntPtr.Zero ? "1Password window without lock screen" : "no 1Password window";
        return "no 1Password Windows Hello prompt within " + waitS + " s (" + saw + ", foreground " + Foreground()
          + (asked.Count > 0 ? ", " + string.Join("; ", asked.ToArray()) : "") + "), nothing typed";
      }
      Thread.Sleep(500);
    }
    string pre = asked.Count > 0 ? string.Join("; ", asked.ToArray()) + ", " : "";
    Thread.Sleep(1500);   // the prompt shows a spinner before the PIN box takes input
    if (GetForegroundWindow() != hello) { Tap(0x12); SetForegroundWindow(hello); Thread.Sleep(300); }   // Alt lets SetForegroundWindow through
    if (GetForegroundWindow() != hello) return "could not focus the Windows Hello prompt, nothing typed";
    foreach (char c in pin) Tap((ushort)c);   // '0'..'9' are VK 0x30..0x39
    var log = pre + "typed the PIN";
    Thread.Sleep(3000);   // Hello PIN submits itself on the last digit
    if (IsWindow(hello) && IsWindowVisible(hello) && GetForegroundWindow() == hello) { Tap(0x0D); log += ", pressed Enter"; }
    end = DateTime.UtcNow.AddSeconds(12);
    while (Lock() != IntPtr.Zero && DateTime.UtcNow < end) Thread.Sleep(500);
    if (Lock() != IntPtr.Zero) return log + ", 1Password still locked";
    Thread.Sleep(1000);
    IntPtr main = App();
    if (main == IntPtr.Zero) return log + ", unlocked, no window to close";
    PostMessage(main, 0x0010, IntPtr.Zero, IntPtr.Zero);   // WM_CLOSE, same as its X: 1Password stays in the tray
    Thread.Sleep(2000);
    return log + ", unlocked, closed the window (" + Process.GetProcessesByName("1Password").Length + " 1Password processes still running)";
  }
}
'@
      Write-Log ([BurrowOnePassword]::Run($pin, 120))
    } catch { Write-Log "error: $_" } finally { Remove-Item $opPinFile -Force -ErrorAction SilentlyContinue }
  }
}
