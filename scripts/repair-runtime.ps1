<#
.SYNOPSIS
  Repair the desktop runtime link after a DSH update.

.DESCRIPTION
  The desktop build spawns pnpm from
  <install>\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs.
  Some desktop updates leave resources\runtime empty while the real payload
  stays in %USERPROFILE%\.dsh\dsh-runtimes\<runtime>. Installing or uninstalling
  any plugin then fails with

    Error: Cannot find module '...\resources\runtime\primary-runtime\
    dependencies\pnpm\bin\pnpm.mjs'

  This script points the install-side path at the real payload with a directory
  junction. It never touches the payload itself, never deletes a directory that
  has content, and is safe to run while DSH is open (the link is resolved per
  child process, not cached).

.EXAMPLE
  .\scripts\repair-runtime.ps1

.EXAMPLE
  .\scripts\repair-runtime.ps1 -InstallDir 'D:\tools\DeepSeek Harness'
#>
[CmdletBinding()]
param(
  [string]$InstallDir,
  [string]$RuntimeDir
)

$ErrorActionPreference = 'Stop'
$pnpmRelative = 'dependencies\pnpm\bin\pnpm.mjs'

if (-not $InstallDir -and $env:DSH_INSTALL_DIR) {
  # DSH hands out <install>\resources\app.asar\dsh, which PowerShell cannot stat;
  # the install root is everything before \resources\.
  $fromEnv = $env:DSH_INSTALL_DIR
  $marker = $fromEnv.IndexOf('\resources\', [System.StringComparison]::OrdinalIgnoreCase)
  if ($marker -gt 0) { $fromEnv = $fromEnv.Substring(0, $marker) }
  $InstallDir = $fromEnv
}
if (-not $InstallDir) {
  # Prefer the running app: it knows where it was started from, wherever that is.
  $running = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path } |
    Select-Object -First 1
  if ($running) { $InstallDir = Split-Path $running.Path }
}
if (-not $InstallDir -or -not (Test-Path (Join-Path $InstallDir 'DeepSeek Harness.exe'))) {
  $InstallDir = $null
  foreach ($candidate in @(
      (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness'),
      (Join-Path $env:ProgramFiles 'DeepSeek Harness')
    )) {
    if (Test-Path (Join-Path $candidate 'DeepSeek Harness.exe')) { $InstallDir = $candidate; break }
  }
}
if (-not $InstallDir) {
  throw 'cannot locate the DSH install directory; pass -InstallDir'
}

if (-not $RuntimeDir) {
  $runtimes = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes'
  $found = Get-ChildItem $runtimes -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName $pnpmRelative) } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($found) { $RuntimeDir = $found.FullName }
}
if (-not $RuntimeDir -or -not (Test-Path (Join-Path $RuntimeDir $pnpmRelative))) {
  throw "runtime payload not found; pass -RuntimeDir (expected <dir>\$pnpmRelative)"
}

$link = Join-Path $InstallDir 'resources\runtime\primary-runtime'
$target = Join-Path $link $pnpmRelative

if (Test-Path $target) {
  Write-Host "ok: pnpm already reachable at $target"
  exit 0
}

# A broken junction makes Get-Item unreliable, so probe it defensively: only a
# link or an empty directory may be replaced.
$item = Get-Item $link -Force -ErrorAction SilentlyContinue
if ($item) {
  $isLink = [bool]($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)
  $hasContent = [bool](Get-ChildItem $link -Force -ErrorAction SilentlyContinue | Select-Object -First 1)
  if (-not ($isLink -or -not $hasContent)) {
    throw "$link exists with content; refusing to replace it (remove it by hand if it is stale)"
  }
  if ($isLink) { cmd /c rmdir $link | Out-Null }
  else { Remove-Item $link -Force -Recurse }
}

New-Item -ItemType Directory -Force -Path (Split-Path $link) | Out-Null
cmd /c "mklink /J `"$link`" `"$RuntimeDir`"" | Out-Null

if (-not (Test-Path $target)) { throw "link created but $target is still missing" }
Write-Host "ok: $link -> $RuntimeDir"
Write-Host "    pnpm now resolves at $target"
