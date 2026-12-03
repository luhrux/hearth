<#
.SYNOPSIS
  Removes the Hearth app. Conversations, models and the runtime stay unless you ask for them to be removed, and each removal is confirmed.
  Node.js, Git, Python and files made by the assistant are never removed.
.PARAMETER RemoveModels
  Also delete the downloaded models.
.PARAMETER RemoveRuntime
  Also delete the private Ollama copy and the Playwright browser in the runtime folder.
.PARAMETER RemoveUserData
  Also delete conversations, memories, settings and undo copies.
#>
param([switch]$RemoveModels, [switch]$RemoveRuntime, [switch]$RemoveUserData)
. "$PSScriptRoot\common.ps1"
if (Get-Process Hearth -ErrorAction SilentlyContinue) { throw 'Hearth is running. Close it, then run this script again.' }

function Remove-Confirmed($Path, $What) {
  if (-not (Test-Path $Path)) { Write-Note "$What not found"; return }
  if ((Read-Host "Permanently delete $What in $Path ? Type yes to confirm") -ne 'yes') { Write-Note "$What kept"; return }
  Remove-Item $Path -Recurse -Force
  Write-Ok "$What removed"
}

Write-Step 'Application'
$models = Get-ModelsDir
$exe = Get-HearthExe
if ($exe) {
  $un = Join-Path (Split-Path $exe) 'Uninstall Hearth.exe'
  if (-not (Test-Path $un)) { throw "The uninstaller is missing: $un" }
  Start-Process $un -ArgumentList '/S', '/currentuser' -Wait
  for ($i = 0; $i -lt 60 -and (Test-Path $exe); $i++) { Start-Sleep -Milliseconds 500 }
  if (Test-Path $exe) { throw 'Hearth could not be removed.' }
  Write-Ok 'Hearth removed'
} else { Write-Note 'Hearth is not installed' }

if ($RemoveModels) {
  # Only a folder that looks like an Ollama model store is deleted.
  if ((Test-Path "$models\manifests") -and (Test-Path "$models\blobs")) { Remove-Confirmed "$models\manifests" 'the model list'; if (-not (Test-Path "$models\manifests")) { Remove-Confirmed "$models\blobs" 'the model files' } }
  else { Write-Note "No models found in $models" }
}
if ($RemoveRuntime) { Remove-Confirmed $RuntimeDir 'the Ollama runtime and browser' }
if ($RemoveUserData) { Remove-Confirmed $DataDir 'your conversations, memories and settings' }
Write-Host "`nDone." -ForegroundColor Green
