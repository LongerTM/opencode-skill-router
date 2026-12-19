#!/usr/bin/env bash
set -euo pipefail

# Install skill-router plugin for OpenCode
# Copies the local skill-router.js file to the OpenCode plugins directory

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DEST="$HOME/.config/opencode/plugins/skill-router.js"

# Create plugins directory if it doesn't exist
mkdir -p "$(dirname "$DEST")"

# Copy skill-router.js to the plugins directory
SRC="$SOURCE_DIR/skill-router.js"
if [ ! -f "$SRC" ]; then
    echo "Error: skill-router.js not found at $SRC"
    exit 1
fi

cp "$SRC" "$DEST"
echo "Installed skill-router to $DEST. Restart OpenCode to load it."
