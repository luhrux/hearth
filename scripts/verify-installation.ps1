<#
.SYNOPSIS
  Checks every part of the Hearth installation by using it. Changes nothing. The exit code is the number of failed checks.
.PARAMETER Quick
  Skip the checks that load the model.
#>
param([switch]$Quick)
. "$PSScriptRoot\common.ps1"
$script:Failed = 0
function Check($Name, [scriptblock]$Test) {
  try { $r = & $Test; if ($r) { Write-Ok "${Name}: $r" } else { $script:Failed++; Write-Bad $Name } } catch { $script:Failed++; Write-Bad "${Name}: $($_.Exception.Message)" }
}

Write-Step 'Computer'
Check 'Windows' { $o = Get-CimInstance Win32_OperatingSystem; "$($o.Caption) build $($o.BuildNumber)" }
Check 'Graphics card' { (@(Get-CimInstance Win32_VideoController) | ForEach-Object { "$($_.Name), driver $($_.DriverVersion)" }) -join '; ' }

Write-Step 'Tools'
Check 'Node.js' { & node --version }
Check 'npm' { & npm.cmd --version }
Check 'Git' { & git --version }
Check 'Python' { $p = Find-Python; if ($p) { "$(& $p --version) at $p" } }

Write-Step 'Project'
Check 'npm packages' { if ((Test-Path "$Root\node_modules\electron\dist\electron.exe") -and (Test-Path "$Root\node_modules\react")) { 'installed' } }
Check 'Playwright browser' {
  $c = Get-ChildItem "$BrowsersDir\chromium-*\chrome-win*\chrome.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { $c.FullName }
}

Write-Step 'Local AI'
Check 'Ollama program' { if (Test-Path $OllamaExe) { $OllamaExe } }
$server = $null
try {
  $server = Start-HearthOllama
  Check 'Ollama server' { Test-Ollama }
  Check 'Reachable from this PC only' {
    $l = @(Get-NetTCPConnection -State Listen -LocalPort $OllamaPort | Select-Object -ExpandProperty LocalAddress -Unique)
    if ($l.Count -and -not ($l | Where-Object { $_ -notin '127.0.0.1', '::1' })) { $l -join ', ' } else { throw "listening on $($l -join ', ')" }
  }
  $have = @((Invoke-RestMethod "$OllamaUrl/api/tags").models | ForEach-Object { $_.name }); $e = Get-HearthEnv
  $model = if ($e -and $have -contains $e.model) { $e.model } else { $have | Select-Object -First 1 }
  if ($model) { Write-Ok "Model: $model" } else { Write-Note 'No model is installed yet. Hearth recommends one when you start it.' }
  if ($model -and -not $Quick) {
    $script:T = $null
    Check 'Model answers' { $script:T = Test-HearthModel $model; if ($T.Answer) { "$($T.Speed) tokens per second" } }
    Check 'Model calls tools' { if ($T.Tools) { 'yes' } }
    if ($T) { if ($T.Gpu -gt 0) { Write-Ok "Graphics card is used for $($T.Gpu)% of the model" } else { Write-Note 'The model runs on the processor only. That works, but a supported graphics card is much faster.' } }
    Check 'Context length' { if ($T.Context -ge 32768) { "$($T.Context) tokens" } else { throw "only $($T.Context)" } }
  }
} catch { $script:Failed++; Write-Bad $_.Exception.Message } finally { Stop-HearthOllama $server }

Write-Step 'Application'
Check 'Hearth' { $x = Get-HearthExe; if ($x) { "$((Get-Item $x).VersionInfo.ProductVersion) at $x" } }
Check 'Desktop shortcut' { $l = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Hearth.lnk'; if (Test-Path $l) { $l } }

if ($Failed) { Write-Host "`nFailed checks: $Failed. Run scripts\install.ps1 to repair the installation." -ForegroundColor Red } else { Write-Host "`nEverything works." -ForegroundColor Green }
exit $Failed
