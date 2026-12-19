# Install skill-router plugin for OpenCode
# Creates the plugins directory and copies the local skill-router.js file

$sourceDir = Join-Path "$PSScriptRoot" ".."
$pluginPath = Join-Path $env:USERPROFILE ".config\opencode\plugins"
$targetFile = Join-Path $pluginPath "skill-router.js"

# Create plugins directory if it doesn't exist
if (-not (Test-Path $pluginPath)) {
    New-Item -ItemType Directory -Force -Path $pluginPath | Out-Null
    Write-Host "Created directory: $($pluginPath)"
}

# Copy skill-router.js to the plugins directory
$sourceFile = Join-Path $sourceDir "skill-router.js"
if (Test-Path $sourceFile) {
    Copy-Item -Path $sourceFile -Destination $targetFile -Force
    Write-Host "Installed skill-router to $($targetFile)"
    Write-Host "Restart OpenCode to load it."
} else {
    Write-Error "skill-router.js not found at $sourceFile"
    exit 1
}
