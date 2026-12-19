# Install skill-router plugin for OpenCode from GitHub.
# Safe to run via: irm https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/scripts/install-remote.ps1 | iex

$pluginPath = Join-Path $env:USERPROFILE ".config\opencode\plugins"
$targetFile = Join-Path $pluginPath "skill-router.js"
$url = "https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/skill-router.js"

if (-not (Test-Path $pluginPath)) {
    New-Item -ItemType Directory -Force -Path $pluginPath | Out-Null
    Write-Host "Created directory: $($pluginPath)"
}

try {
    Invoke-WebRequest -Uri $url -OutFile $targetFile -UseBasicParsing
    Write-Host "Installed skill-router from remote to $($targetFile)"
    Write-Host "Restart OpenCode to load it."
} catch {
    Write-Error "Failed to download skill-router.js: $_"
    exit 1
}
