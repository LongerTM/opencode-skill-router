#!/usr/bin/env bash
set -euo pipefail

# Install skill-router plugin from remote source (GitHub)
# Downloads the latest version using curl and copies it to OpenCode plugins directory

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DEST="$HOME/.config/opencode/plugins/skill-router.js"

# Create plugins directory if it doesn't exist
mkdir -p "$(dirname "$DEST")"

# Download skill-router.js from GitHub using curl
curl -fsSL "https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/skill-router.js" -o "$DEST"

echo "Installed skill-router to $DEST. Restart OpenCode to load it."
