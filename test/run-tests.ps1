<#
  Runs the six self-tests: two that need only Node (static, pack) and four that
  compare against the installed DSH (parity, logic, client, smoke).

  Electron on Windows is a GUI-subsystem executable: with ELECTRON_RUN_AS_NODE=1 it
  behaves like node, but its stdout does not reach a console reliably, so each test
  writes to a temp file first and that file is printed afterwards.

  Every path can be overridden through the environment; the defaults match the
  machine the plugin was built on.
#>

$ErrorActionPreference = 'Stop'

# The executable and the installation are discovered from each other, so a fresh
# clone runs without editing this file. Override either through the environment.
$node = $env:DSH_NODE_EXECUTABLE
if (-not $node) {
  $node = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe'),
    (Join-Path $env:ProgramFiles 'DeepSeek Harness\DeepSeek Harness.exe')
  ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
}
if (-not $node) { throw 'set DSH_NODE_EXECUTABLE to the DeepSeek Harness executable' }
if (-not (Test-Path -LiteralPath $node)) { throw "missing path: $node" }

if (-not $env:DSH_INSTALL_DIR) {
  $root = Split-Path -Parent $node
  $candidates = @(
    (Join-Path $root 'resources\app.asar\dsh\node_modules\@deepseek-ai\dsh'),
    (Join-Path $root 'resources\app\dsh\node_modules\@deepseek-ai\dsh')
  )
  # app.asar is a single archive, so Test-Path cannot look inside it; the packaged
  # layout is therefore assumed first and the unpacked one is used when it exists.
  $env:DSH_INSTALL_DIR = $candidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'package.json') } | Select-Object -First 1
  if (-not $env:DSH_INSTALL_DIR) { $env:DSH_INSTALL_DIR = $candidates[0] }
}
if (-not $env:DSH_PROFILE_DIR) {
  $candidate = Join-Path $env:USERPROFILE '.dsh\profiles\desktop'
  # logic.js and client.js also run against a bare fixture, so a machine without
  # a profile is not an error here; parity.js and smoke.js report their own needs.
  if (Test-Path -LiteralPath $candidate) { $env:DSH_PROFILE_DIR = $candidate }
}
$env:ELECTRON_RUN_AS_NODE = '1'

if ($env:DSH_PROFILE_DIR -and -not (Test-Path -LiteralPath $env:DSH_PROFILE_DIR)) {
  throw "missing path: $env:DSH_PROFILE_DIR"
}

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$failed = 0

foreach ($name in @('static.js', 'pack.js', 'parity.js', 'logic.js', 'client.js', 'smoke.js')) {
  $stdout = Join-Path $env:TEMP "compat-guard-$name.txt"
  $stderr = Join-Path $env:TEMP "compat-guard-$name.err.txt"
  Start-Process -FilePath $node -ArgumentList @((Join-Path $here $name)) `
    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -Wait -NoNewWindow
  $out = @(Get-Content -LiteralPath $stdout -ErrorAction SilentlyContinue)
  $err = @(Get-Content -LiteralPath $stderr -ErrorAction SilentlyContinue)

  # Electron reports no exit code from the GUI subsystem, so failure is read from the output.
  "===== $name ====="
  $out
  if ($err.Count -gt 0) { '--- stderr ---'; $err }
  if (($out | Select-String -Pattern '^(FAIL|MISMATCH)').Count -gt 0 -or $err.Count -gt 0) { $failed++ }
}

if ($failed -gt 0) { "FAILED: $failed test file(s)"; exit 1 }
'all six self-tests passed'
