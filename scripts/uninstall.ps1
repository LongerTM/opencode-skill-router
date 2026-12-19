# Uninstall skill-router plugin for OpenCode
# Removes the skill-router.js file from the plugins directory

$pluginPath = Join-Path $env:USERPROFILE ".config\opencode\plugins"
$targetFile = Join-Path $pluginPath "skill-router.js"

# Remove the skill-router.js file if it exists
if (Test-Path $targetFile) {
    Remove-Item -Path $targetFile -Force
    Write-Host "Removed skill-router from $($targetFile)"
} else {
    Write-Host "Skill-router is already uninstalled."
}

Write-Host "Note: Your data files in ~/.config/opencode/skill-router have been preserved. You can delete them manually if desired."
Write-Host "Restart OpenCode to complete the uninstallation."
