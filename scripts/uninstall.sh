#!/usr/bin/env bash
set -euo pipefail

# Uninstall skill-router plugin for OpenCode
# Removes the skill-router.js file from the OpenCode plugins directory

DEST="$HOME/.config/opencode/plugins/skill-router.js"

# Remove the skill-router.js file if it exists
if [ -f "$DEST" ]; then
    rm -f "$DEST"
    echo "Removed skill-router from $DEST"
else
    echo "Skill-router is already uninstalled."
fi

echo "Note: Your data files in ~/.config/opencode/skill-router have been preserved. You can delete them manually if desired."
echo "Restart OpenCode to complete the uninstallation."
