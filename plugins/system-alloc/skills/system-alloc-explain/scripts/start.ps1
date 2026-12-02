<#
  system-alloc launcher.
  Starts the System Allocation collector in the background (if it isn't already running) and opens
  the view in its own app window: no address bar or tabs, its own taskbar icon.

    .\start.ps1                   start if needed, then open the app window on the Blob view
    .\start.ps1 -View orb         open on another view: blob (the default), orb (Orbit), blox
    .\start.ps1 -Admin            start in admin mode (Windows asks you to approve); measures every process
    .\start.ps1 -Browser          open it as a tab in your default browser instead of its own window
    .\start.ps1 -LowPower         open in low power (still drawings, redrawn twice a second); -LowPower:$false turns it off
    .\start.ps1 -NoOpen           start if needed, open nothing (Claude uses this)
    .\start.ps1 -Status           say whether it's running
    .\start.ps1 -Stop             stop the collector this launcher started
    .\start.ps1 -Port 8766        use another port (each port is its own collector)
    .\start.ps1 -InstallShortcut  add "System Allocation" to your desktop and Start menu
    .\start.ps1 -RemoveShortcut   remove those shortcuts
#>
param(
    [int]$Port = 8765,
    [ValidateSet('blob', 'orb', 'blox')][string]$View = 'blob',
    [switch]$Admin,
    [switch]$Browser,
    [switch]$LowPower,
    [Alias('NoBrowser')][switch]$NoOpen,
    [switch]$Status,
    [switch]$Stop,
    [switch]$InstallShortcut,
    [switch]$RemoveShortcut
)
$ErrorActionPreference = 'Stop'

$collector = Join-Path $PSScriptRoot 'collector.ps1'
$pidFile = Join-Path ([IO.Path]::GetTempPath()) "system-alloc-$Port.pid"
$url = "http://localhost:$Port/"
$shortcutName = 'System Allocation.lnk'
$shortcutDirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))

function Get-Live {
    try { return Invoke-RestMethod -Uri "${url}api/stats" -TimeoutSec 4 -UseBasicParsing }
    catch { return $null }
}
function Get-Shell {
    $s = (Get-Command pwsh -ErrorAction SilentlyContinue).Source
    if (-not $s) { $s = (Get-Command powershell -ErrorAction Stop).Source }
    return $s
}
function Open-AppWindow([string]$u) {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")
    $exe = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    if (-not $exe) { Write-Host 'Edge or Chrome not found, so it opens in your default browser instead.'; Start-Process $u; return }
    # A profile of its own keeps the window separate from your browser: its own taskbar icon, no tabs or sign-in.
    $dataDir = Join-Path $env:LOCALAPPDATA 'system-alloc\window'
    New-Item -ItemType Directory -Force $dataDir | Out-Null
    Start-Process -FilePath $exe -ArgumentList @("--app=$u", "--user-data-dir=`"$dataDir`"", '--window-size=1440,960', '--no-first-run', '--no-default-browser-check')
}

if ($InstallShortcut) {
    $ws = New-Object -ComObject WScript.Shell
    foreach ($dir in $shortcutDirs) {
        $lnk = $ws.CreateShortcut((Join-Path $dir $shortcutName))
        # Windows PowerShell has a fixed path; PowerShell 7's path changes with every update.
        $lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
        $lnk.Arguments = "-NoProfile -WindowStyle Hidden -File `"$PSCommandPath`" -Port $Port"
        $lnk.WorkingDirectory = $PSScriptRoot
        $lnk.IconLocation = "$env:SystemRoot\System32\perfmon.exe,0"
        $lnk.Description = 'System Allocation: live memory, CPU and disk by app'
        $lnk.WindowStyle = 7
        $lnk.Save()
        Write-Host "Added $($lnk.FullName)"
    }
    Write-Host 'If the plugin moves or updates to a new version, run -InstallShortcut again.'
    return
}
if ($RemoveShortcut) {
    foreach ($dir in $shortcutDirs) {
        $f = Join-Path $dir $shortcutName
        if (Test-Path $f) { Remove-Item $f; Write-Host "Removed $f" }
    }
    return
}

if ($Stop) {
    if (-not (Test-Path $pidFile)) { Write-Host "No collector started by this launcher on port $Port."; return }
    $id = [int](Get-Content $pidFile -Raw)
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (-not $p) { Write-Host 'The collector had already stopped.' }
    else {
        try { Stop-Process -Id $id -Force; Write-Host "Stopped the collector on port $Port." }
        catch { Write-Host "Couldn't stop it (it's probably running as admin). Run this from an admin PowerShell, or end process $id in Task Manager."; return }
    }
    Remove-Item $pidFile -ErrorAction SilentlyContinue
    return
}

$live = Get-Live
if ($Status) {
    if ($live) { Write-Host ("Running at $url" + $(if ($live.admin) { ' (admin mode)' } else { '' })) }
    else { Write-Host "Not running on port $Port." }
    return
}

try {
    if ($live) {
        Write-Host ("Already running at $url" + $(if ($live.admin) { ' (admin mode)' } else { '' }))
        if ($Admin -and -not $live.admin) { Write-Host 'It is not in admin mode. Run start.ps1 -Stop, then start.ps1 -Admin.' }
    }
    else {
        $spArgs = @{
            FilePath     = Get-Shell
            ArgumentList = @('-NoProfile', '-WindowStyle', 'Hidden', '-File', "`"$collector`"", '-Port', $Port)
            WindowStyle  = 'Hidden'
            PassThru     = $true
        }
        if ($Admin) { $spArgs.Verb = 'RunAs' }
        $proc = Start-Process @spArgs
        Set-Content -Path $pidFile -Value $proc.Id
        $deadline = (Get-Date).AddSeconds(25)
        while (-not ($live = Get-Live)) {
            if ($proc.HasExited) { Remove-Item $pidFile -ErrorAction SilentlyContinue; throw "The collector stopped right away (exit code $($proc.ExitCode)). Run collector.ps1 directly to see why." }
            if ((Get-Date) -gt $deadline) { throw "The collector didn't answer within 25 seconds. Run collector.ps1 directly to see why." }
            Start-Sleep -Milliseconds 400
        }
        Write-Host ("Started at $url" + $(if ($live.admin) { ' (admin mode)' } else { '' }))
    }
    if ($NoOpen) { return }
    $query = if ($PSBoundParameters.ContainsKey('LowPower')) { if ($LowPower) { '?low=1' } else { '?low=0' } } else { '' }
    $viewUrl = if ($View -eq 'blob') { "$url$query" } else { "$url$query#$View" }
    if ($Browser) { Start-Process $viewUrl } else { Open-AppWindow $viewUrl }
}
catch {
    # Started from the shortcut there is no console to read, so show the problem in a dialog too.
    if (-not $NoOpen) {
        try { Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show($_.Exception.Message, 'System Allocation') } catch { }
    }
    throw
}
