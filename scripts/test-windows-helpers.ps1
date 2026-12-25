# Tries the three Windows helpers on a real window with highlighted text. Takes over the keyboard focus
# for a few seconds. Run it in Windows PowerShell after a build: ./scripts/test-windows-helpers.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Native {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
$failed = $false
function Check($name, $ok, $detail) {
  if ($ok) { Write-Host "ok    $name" } else { Write-Host "FAIL  $name ($detail)"; $script:failed = $true }
}
# Keeps the test window responsive while waiting, as a real app would be.
function Pump($ms) {
  $until = [DateTime]::Now.AddMilliseconds($ms)
  while ([DateTime]::Now -lt $until) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 10 }
}
function Key($vk, $up) { [Native]::keybd_event($vk, 0, $(if ($up) { 2 } else { 0 }), [UIntPtr]::Zero) }
function Tap($vk) { Key $vk $false; Pump 40; Key $vk $true }
function Start-Helper($name, $arguments) {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = (Resolve-Path "bin/$name.exe").Path
  $info.Arguments = $arguments
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true
  $info.RedirectStandardOutput = $true
  $info.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  [System.Diagnostics.Process]::Start($info)
}
# Closing its input is how a helper learns that the app has quit.
function Stop-Helper($name, $process) {
  $process.StandardInput.Close()
  Check "$name exits with the app" ($process.WaitForExit(3000)) 'still running'
  if (-not $process.HasExited) { $process.Kill() }
  $process.StandardOutput.ReadToEnd()
}

$chinese = -join [char[]](0x6211, 0x559C, 0x6B22) # wo xihuan, written this way so the file's encoding can't matter
$form = New-Object System.Windows.Forms.Form
$form.TopMost = $true
$box = New-Object System.Windows.Forms.TextBox
$box.Width = 250
$box.Text = "xx $chinese yy"
$form.Controls.Add($box)
$form.Show()
Tap 0xE8 # a key that does nothing: Windows only gives focus to a process that had the last input
[void][Native]::SetForegroundWindow($form.Handle)
[void]$box.Focus()
Pump 500
Check 'the test window has focus' ([Native]::GetForegroundWindow() -eq $form.Handle) 'another window is in front'

$box.Select(3, 3)
$watcher = Start-Helper 'selection-watcher' ''
Pump 2500
$box.PasswordChar = '*'
Pump 1000
$out = Stop-Helper 'selection-watcher' $watcher
$lines = @($out -split "`n" | Where-Object { $_ })
Check 'selection-watcher reads highlighted Chinese' ($lines.Count -gt 0 -and $lines[0] -eq "`"$chinese`"") $out
Check 'selection-watcher ignores password fields' ($lines[-1] -eq '""') $out
$box.PasswordChar = [char]0
[void]$box.Focus()
$box.Select(3, 3)

[System.Windows.Forms.Clipboard]::SetText('keep me')
$grab = Start-Helper 'clipboard-grab' ''
for ($i = 0; $i -lt 40 -and -not $grab.HasExited; $i++) { Pump 100 }
$out = $grab.StandardOutput.ReadToEnd()
Check 'clipboard-grab copies the selection' ($out -eq $chinese) $out
$now = [System.Windows.Forms.Clipboard]::GetText()
Check 'clipboard-grab restores the clipboard' ($now -eq 'keep me') $now

$tapper = Start-Helper 'modifier-tap' "control $PID"
Pump 700
Tap 0x11; Pump 100; Tap 0x11 # double tap
Pump 900
Key 0x11 $false; Tap 0x41; Key 0x11 $true # Ctrl+A isn't a tap
Pump 900
Tap 0x11; Pump 50; Tap 0x41 # a tap, then typing
Pump 300
$out = (Stop-Helper 'modifier-tap' $tapper) -replace "\r?\n", ' '
Check 'modifier-tap reports taps only' ($out.Trim() -eq 'tap tap tap cancel') $out

$form.Close()
if ($failed) { exit 1 }
