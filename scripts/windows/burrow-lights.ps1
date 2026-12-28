# Turn all Dev hardware lighting off or restore it (at every Windows start: burrow-rgb-restore.ps1).
#   burrow-lights.ps1 off|on [-Profile test]
# Covers every OpenRGB controller via the OpenRGB service (127.0.0.1:6742) and the NZXT Kraken Elite
# (VID_1E71&PID_300C) LCD backlight over Win32 HID (same report format as liquidctl kraken3.py).
# Saves the pre-off Kraken LCD brightness to C:\ProgramData\Burrow\kraken-brightness.txt and preserves orientation.
# Problems are logged to C:\ProgramData\Burrow\lights.log. Both parts are always tried; exits 1 if either failed.
# Copy with: scp burrow-lights.ps1 dev-win:burrow-lights.ps1
param(
  [Parameter(Mandatory)][ValidateSet('off', 'on')][string]$State,
  [string]$Profile = 'test'
)
$ErrorActionPreference = 'Stop'
$dir = 'C:\ProgramData\Burrow'
$log = "$dir\lights.log"
$savedFile = "$dir\kraken-brightness.txt"
$openRgb = 'C:\Program Files\OpenRGB\OpenRGB.exe'
$openRgbCfg = 'C:\Users\Dev\AppData\Roaming\OpenRGB'
$profilePath = "$openRgbCfg\$Profile.orp"
$failed = $false

function Write-Log($m) {
  New-Item -ItemType Directory -Force $dir | Out-Null
  Add-Content $log "$(Get-Date -Format s) [$State] $m"
  $m
}

# 1. OpenRGB (RAM, GPU, motherboard Aura, NZXT RGB & Fan controllers)
try {
  if (-not (Test-Path $openRgb)) {
    Write-Log "OpenRGB missing at $openRgb"
    $failed = $true
  } elseif ($State -eq 'off') {
    $p = Start-Process -FilePath $openRgb -ArgumentList '--client 127.0.0.1:6742 --mode direct --color 000000' -NoNewWindow -PassThru
    $null = $p.Handle
    if (-not $p.WaitForExit(15000)) { $p.Kill(); throw 'OpenRGB timed out' }
    if ($p.ExitCode -ne 0) { throw "OpenRGB exit $($p.ExitCode)" }
    Write-Log "OpenRGB off (exit $($p.ExitCode))"
  } else {
    if (-not (Test-Path $profilePath)) { throw "profile missing: $profilePath" }
    $p = Start-Process -FilePath $openRgb -ArgumentList "--config `"$openRgbCfg`" --profile `"$Profile`"" -NoNewWindow -PassThru
    $null = $p.Handle
    if (-not $p.WaitForExit(15000)) { $p.Kill(); throw 'OpenRGB timed out' }
    if ($p.ExitCode -ne 0) { throw "OpenRGB exit $($p.ExitCode)" }
    Write-Log "OpenRGB profile '$Profile' restored (exit $($p.ExitCode))"
  }
} catch {
  Write-Log "OpenRGB error: $_"
  $failed = $true
}

# 2. NZXT Kraken Elite LCD backlight (HID\VID_1E71&PID_300C&MI_01)
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BurrowKraken {
  [StructLayout(LayoutKind.Sequential)] struct SP_DEV_IFACE { public uint cbSize; public Guid Guid; public uint Flags; public IntPtr Reserved; }
  [DllImport("hid.dll")] static extern void HidD_GetHidGuid(out Guid g);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern IntPtr SetupDiGetClassDevsW(ref Guid g, string e, IntPtr h, uint f);
  [DllImport("setupapi.dll")] static extern bool SetupDiEnumDeviceInterfaces(IntPtr h, IntPtr d, ref Guid g, uint i, ref SP_DEV_IFACE o);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInterfaceDetailW(IntPtr h, ref SP_DEV_IFACE d, IntPtr buf, uint sz, out uint req, IntPtr info);
  [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFileW(string p, uint acc, uint share, IntPtr sec, uint disp, uint flags, IntPtr tpl);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteFile(IntPtr h, byte[] b, uint n, out uint w, IntPtr ov);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadFile(IntPtr h, byte[] b, uint n, out uint r, IntPtr ov);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

  static string FindPath() {
    Guid g; HidD_GetHidGuid(out g);
    IntPtr h = SetupDiGetClassDevsW(ref g, null, IntPtr.Zero, 0x12);
    if (h == new IntPtr(-1)) return null;
    try {
      var d = new SP_DEV_IFACE { cbSize = (uint)Marshal.SizeOf(typeof(SP_DEV_IFACE)) };
      for (uint i = 0; SetupDiEnumDeviceInterfaces(h, IntPtr.Zero, ref g, i, ref d); i++) {
        uint req; SetupDiGetDeviceInterfaceDetailW(h, ref d, IntPtr.Zero, 0, out req, IntPtr.Zero);
        IntPtr buf = Marshal.AllocHGlobal((int)req);
        try {
          Marshal.WriteInt32(buf, IntPtr.Size == 8 ? 8 : 6);
          if (SetupDiGetDeviceInterfaceDetailW(h, ref d, buf, req, out req, IntPtr.Zero)) {
            string p = Marshal.PtrToStringUni(new IntPtr(buf.ToInt64() + 4));
            if (p != null && p.ToLowerInvariant().Contains("vid_1e71&pid_300c")) return p;
          }
        } finally { Marshal.FreeHGlobal(buf); }
      }
      return null;
    } finally { SetupDiDestroyDeviceInfoList(h); }
  }

  static bool ReadInfo(IntPtr h, out int brightness, out int orientation) {
    brightness = -1; orientation = 0;
    byte[] q = new byte[64]; q[0] = 0x30; q[1] = 0x01;
    uint n; if (!WriteFile(h, q, 64, out n, IntPtr.Zero)) return false;
    byte[] inp = new byte[64];
    for (int i = 0; i < 16; i++) {
      if (!ReadFile(h, inp, 64, out n, IntPtr.Zero)) return false;
      if (n >= 0x1b && inp[0] == 0x31 && inp[1] == 0x01) { brightness = inp[0x18]; orientation = inp[0x1a]; return true; }
    }
    return false;
  }

  public static int[] SetBrightness(int target) {
    string path = FindPath();
    if (path == null) throw new Exception("Kraken Elite HID (VID_1E71&PID_300C) not found");
    IntPtr h = CreateFileW(path, 0xC0000000u, 3u, IntPtr.Zero, 3u, 0u, IntPtr.Zero);
    if (h == new IntPtr(-1)) throw new Exception("CreateFile failed: " + Marshal.GetLastWin32Error());
    try {
      int cur, ori;
      if (!ReadInfo(h, out cur, out ori)) throw new Exception("could not read LCD info");
      if (target >= 0) {
        byte[] cmd = new byte[64];
        cmd[0] = 0x30; cmd[1] = 0x02; cmd[2] = 0x01; cmd[3] = (byte)target; cmd[6] = 0x01; cmd[7] = (byte)ori;
        uint w; if (!WriteFile(h, cmd, 64, out w, IntPtr.Zero)) throw new Exception("WriteFile failed: " + Marshal.GetLastWin32Error());
        int after, ori2;
        if (ReadInfo(h, out after, out ori2)) return new int[] { cur, after, ori2 };
      }
      return new int[] { cur, cur, ori };
    } finally { CloseHandle(h); }
  }
}
'@
  $info = [BurrowKraken]::SetBrightness(-1)
  $cur = $info[0]
  if ($State -eq 'off') {
    if ($cur -gt 0) {
      New-Item -ItemType Directory -Force $dir | Out-Null
      Set-Content -Path $savedFile -Value $cur -Encoding ASCII
    }
    $res = [BurrowKraken]::SetBrightness(0)
    Write-Log "Kraken LCD $($res[0])% -> $($res[1])% (orientation $($res[2] * 90) deg)"
  } else {
    $want = 80
    if (Test-Path $savedFile) {
      $raw = (Get-Content $savedFile -ErrorAction SilentlyContinue | Select-Object -First 1)
      if ($raw -match '^\d+$' -and [int]$raw -gt 0 -and [int]$raw -le 100) { $want = [int]$raw }
    }
    $res = [BurrowKraken]::SetBrightness($want)
    Write-Log "Kraken LCD $($res[0])% -> $($res[1])% (orientation $($res[2] * 90) deg)"
  }
} catch {
  Write-Log "Kraken LCD error: $_"
  $failed = $true
}
if ($failed) { exit 1 }
exit 0
