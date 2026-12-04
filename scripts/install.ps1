<#
.SYNOPSIS
  Installs everything Hearth needs: Node.js, Git, Python, the Ollama runtime, npm packages and the Playwright browser.
  Safe to run again: anything already present is left alone. Never touches user data.
.PARAMETER ModelsDir
  Where model files are kept (default: the models folder of this project, or the folder chosen earlier).
.PARAMETER SkipSetup
  Only install the components. Do not download the model or build the app.
#>
param([string]$ModelsDir, [string]$OllamaVersion = 'v0.40.19', [switch]$SkipSetup)
. "$PSScriptRoot\common.ps1"

Write-Step 'Checking this computer'
$os = Get-CimInstance Win32_OperatingSystem
if (-not [Environment]::Is64BitOperatingSystem -or [int]$os.BuildNumber -lt 19045) { throw 'Windows 10 22H2 or Windows 11 (64-bit) is required.' }
Write-Ok "$($os.Caption) build $($os.BuildNumber), $([math]::Round($os.TotalVisibleMemorySize / 1MB)) GB RAM"
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi) { Write-Ok "GPU: $(& $smi.Source --query-gpu=name,memory.total,driver_version --format=csv,noheader)" }
else { Write-Note 'No NVIDIA driver found. Models will run on the CPU, which is much slower.' }
$drive = Get-PSDrive ($Root.Substring(0, 1))
$freeGb = [math]::Round($drive.Free / 1GB)
if ($freeGb -lt 15) { throw "Only $freeGb GB free on $($drive.Name):. At least 15 GB is needed, plus the model." }
Write-Ok "$freeGb GB free on $($drive.Name):"

Write-Step 'Developer tools (official packages through winget)'
function Install-Package($Id, $Name, [string[]]$Extra) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw "winget is missing, so $Name cannot be installed. Install 'App Installer' from the Microsoft Store." }
  Write-Host "  Installing $Name. Windows may ask for administrator approval, because the package installs for all users."
  & winget install --id $Id --exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity @Extra
  if ($LASTEXITCODE -ne 0) { throw "winget could not install $Name (exit code $LASTEXITCODE)" }
  Update-SessionPath
}
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -or [int]((& node --version).TrimStart('v').Split('.')[0]) -lt 22) { Install-Package 'OpenJS.NodeJS.LTS' 'Node.js LTS' @() }
Write-Ok "Node.js $(& node --version)"
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Install-Package 'Git.Git' 'Git' @() }
Write-Ok "$(& git --version)"
$python = Find-Python
if (-not $python) { Install-Package 'Python.Python.3.13' 'Python 3.13' @('--scope', 'user'); $python = Find-Python }
if (-not $python) { throw 'Python was installed but cannot be found.' }
Write-Ok "$(& $python --version) at $python"

Write-Step "Ollama runtime $OllamaVersion"
# The standalone build is used on purpose: no administrator rights, no tray app and no autostart.
$have = $null
if (Test-Path $OllamaExe) { $marker = Join-Path $OllamaDir '.version'; if (Test-Path $marker) { $have = (Get-Content $marker -Raw).Trim() } }
if ($have -ne $OllamaVersion) {
  New-Item -ItemType Directory -Force $DownloadDir | Out-Null
  $names = @('ollama-windows-amd64.zip')
  # Graphics cards from AMD need an extra part.
  if (Get-CimInstance Win32_VideoController | Where-Object { $_.PNPDeviceID -match 'VEN_1002' -and $_.Name -match 'RX|Pro|VII' }) { $names += 'ollama-windows-amd64-rocm.zip' }
  $base = "https://github.com/ollama/ollama/releases/download/$OllamaVersion"
  $sums = Join-Path $DownloadDir 'sha256sum.txt'
  Invoke-Native 'curl.exe' @('-fsSL', '-o', $sums, "$base/sha256sum.txt")
  $new = "$OllamaDir.new"
  if (Test-Path $new) { Remove-Item $new -Recurse -Force }
  New-Item -ItemType Directory -Force $new | Out-Null
  foreach ($name in $names) {
    $line = Get-Content $sums | Where-Object { $_ -match ('/' + [regex]::Escape($name) + '$') } | Select-Object -First 1
    if (-not $line) { throw "The official checksum list does not mention $name." }
    $want = $line.Split(' ')[0].ToLower()
    $zip = Join-Path $DownloadDir $name
    if (-not (Test-Path $zip) -or (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $want) {
      Write-Host "  Downloading $name"
      Invoke-Native 'curl.exe' @('-fL', '--retry', '5', '-sS', '-o', $zip, "$base/$name")
    }
    if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $want) { throw 'The Ollama download does not match its official checksum.' }
    Write-Ok "$name matches the official checksum"
    Invoke-Native "$env:SystemRoot\System32\tar.exe" @('-xf', $zip, '-C', $new)
    Remove-Item $zip -Force
  }
  if (-not (Test-Path "$new\ollama.exe")) { throw 'ollama.exe is missing from the download.' }
  Set-Content "$new\.version" $OllamaVersion -Encoding ascii
  if (Test-Path $OllamaDir) { Remove-Item $OllamaDir -Recurse -Force }
  Move-Item $new $OllamaDir
}
Write-Ok "Ollama at $OllamaExe"

if (-not $ModelsDir) { $ModelsDir = Get-ModelsDir }
New-Item -ItemType Directory -Force $ModelsDir | Out-Null
Set-HearthEnv @{ ollamaExe = $OllamaExe; modelsDir = $ModelsDir; browsersDir = $BrowsersDir; pythonExe = $python }
Write-Ok "Models folder: $ModelsDir"

if (Test-Path (Join-Path $Root 'package.json')) {
  Write-Step 'npm packages'
  Push-Location $Root
  try {
    if (Test-Path 'package-lock.json') { Invoke-Native 'npm.cmd' @('ci', '--no-fund', '--no-audit') } else { Invoke-Native 'npm.cmd' @('install', '--no-fund', '--no-audit') }
    # Electron no longer downloads its program by itself.
    Invoke-Native 'npx.cmd' @('install-electron')
    Write-Ok 'Packages installed'
    Write-Step 'Playwright browser'
    $env:PLAYWRIGHT_BROWSERS_PATH = $BrowsersDir
    Invoke-Native 'npx.cmd' @('playwright', 'install', 'chromium')
    Write-Ok "Browser at $BrowsersDir"
  } finally { Pop-Location }
}
if (-not $SkipSetup -and (Test-Path "$PSScriptRoot\setup.ps1")) { & "$PSScriptRoot\setup.ps1" }
Write-Host "`nDone." -ForegroundColor Green
