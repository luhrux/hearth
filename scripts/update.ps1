<#
.SYNOPSIS
  Updates npm packages within their allowed versions, the Playwright browser and the model, runs the tests, then rebuilds and reinstalls Hearth.
  When a test fails, nothing is installed and the old package list is restored. User data is not touched.
.PARAMETER OllamaVersion
  Also install this Ollama release, for example v0.41.0.
#>
param([string]$OllamaVersion, [switch]$SkipModel)
. "$PSScriptRoot\common.ps1"
if (Get-Process Hearth -ErrorAction SilentlyContinue) { throw 'Hearth is running. Close it, then run this script again.' }
if ($OllamaVersion) { & "$PSScriptRoot\install.ps1" -OllamaVersion $OllamaVersion -SkipSetup }

Push-Location $Root
$backup = Join-Path $env:TEMP "hearth-lock-$(Get-Date -Format yyyyMMddHHmmss).json"
Copy-Item 'package-lock.json' $backup
try {
  Write-Step 'Updating packages'
  Invoke-Native 'npm.cmd' @('update', '--no-fund', '--no-audit')
  Invoke-Native 'npx.cmd' @('install-electron')
  $env:PLAYWRIGHT_BROWSERS_PATH = $BrowsersDir
  Invoke-Native 'npx.cmd' @('playwright', 'install', 'chromium')
  Write-Step 'Testing'
  Invoke-Native 'npm.cmd' @('run', 'typecheck')
  Invoke-Native 'npm.cmd' @('test')
} catch {
  Write-Bad "$($_.Exception.Message). Restoring the earlier packages."
  Copy-Item $backup 'package-lock.json' -Force
  & npm.cmd ci --no-fund --no-audit
  & npx.cmd install-electron
  throw 'The update was undone. The installed app was not changed.'
} finally { Pop-Location }

if (-not $SkipModel) {
  Write-Step 'Updating the model'
  $e = Get-HearthEnv; $model = if ($e) { $e.model }
  $server = Start-HearthOllama
  try { $env:OLLAMA_HOST = "127.0.0.1:$OllamaPort"; if ($model -and @((Invoke-RestMethod "$OllamaUrl/api/tags").models | ForEach-Object { $_.name }) -contains $model) { Invoke-Native $OllamaExe @('pull', $model) } else { Write-Note 'No model to update.' } } finally { Stop-HearthOllama $server }
}
& "$PSScriptRoot\setup.ps1"
