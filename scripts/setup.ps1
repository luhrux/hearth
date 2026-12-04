<#
.SYNOPSIS
  Tests the AI model, builds Hearth, installs it for the current user and creates a desktop shortcut.
  Run scripts\install.ps1 first. Safe to run again. Conversations and settings are kept.
.PARAMETER Model
  Ollama model to download and use as default. Without it nothing is downloaded, and Hearth recommends a model for this computer when it starts.
.PARAMETER SkipBuild
  Only prepare the model.
#>
param([string]$Model, [switch]$SkipBuild)
. "$PSScriptRoot\common.ps1"
$chosen = [bool]$Model; $e = Get-HearthEnv; if (-not $chosen -and $e) { $Model = $e.model }

Write-Step 'AI model'
$server = Start-HearthOllama
try {
  $have = @((Invoke-RestMethod "$OllamaUrl/api/tags").models | ForEach-Object { $_.name })
  if (-not $chosen -and (-not $Model -or $have -notcontains $Model)) { Write-Note 'No model is downloaded now. Hearth recommends one for this computer when you start it.'; $Model = '' }
  if ($Model -and $have -notcontains $Model) {
    Write-Host '  Downloading. This can take a long time, and continues where it stopped when you run the script again.'
    $env:OLLAMA_HOST = "127.0.0.1:$OllamaPort"
    Invoke-Native $OllamaExe @('pull', $Model)
  }
  if ($Model) { Write-Ok "$Model is downloaded" }
  if ($Model) {
  $r = Test-HearthModel $Model
  if (-not $r.Answer) { throw 'The model does not answer.' }
  Write-Ok "Answers at $($r.Speed) tokens per second"
  if (-not $r.Tools) { throw 'The model does not call tools correctly. Choose another one with -Model.' }
  Write-Ok 'Calls tools correctly'
  Write-Ok "$($r.Gpu)% on the graphics card, $($r.Context) tokens of context"
  Set-HearthEnv @{ model = $Model }
  }
} finally { Stop-HearthOllama $server }
if ($SkipBuild) { return }

Write-Step 'Building Hearth'
Push-Location $Root
try { Invoke-Native 'npm.cmd' @('run', 'dist') } finally { Pop-Location }
$version = (Get-Content (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json).version
$setup = Join-Path $Root "release\Hearth-Setup-$version.exe"
if (-not (Test-Path $setup)) { throw 'The installer was not created.' }
Write-Ok $setup

Write-Step 'Installing Hearth'
if (Get-Process Hearth -ErrorAction SilentlyContinue) { throw 'Hearth is running. Close it, then run this script again.' }
$p = Start-Process $setup -ArgumentList '/S', '/currentuser' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "The installer ended with exit code $($p.ExitCode)" }
$exe = Get-HearthExe
if (-not $exe) { throw 'Hearth was not found after the installation.' }
Write-Ok $exe
$link = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Hearth.lnk'
if (-not (Test-Path $link)) {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
  $s.TargetPath = $exe; $s.WorkingDirectory = Split-Path $exe; $s.Save()
}
Write-Ok "Desktop shortcut: $link"
