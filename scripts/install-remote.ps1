# Install skill-router plugin from remote source (GitHub)
# Downloads the latest version and copies it to the OpenCode plugins directory

$sourceDir = Join-Path "$PSScriptRoot" ".."
$pluginPath = Join-Path $env:USERPROFILE ".config\opencode\plugins"
$targetFile = Join-Path $pluginPath "skill-router.js"

# Create plugins directory if it doesn't exist
if (-not (Test-Path $pluginPath)) {
    New-Item -ItemType Directory -Force -Path $pluginPath | Out-Null
    Write-Host "Created directory: $($pluginPath)"
}

# Download skill-router.js from GitHub using Invoke-WebRequest
try {
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/skill-router.js" -OutFile $targetFile -UseBasicParsing
    Write-Host "Installed skill-router from remote to $($targetFile)"
    Write-Host "Restart OpenCode to load it."
} catch {
    Write-Error "Failed to download skill-router.js: $_"
    exit 1
}
