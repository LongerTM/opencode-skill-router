#!/usr/bin/env bash
set -euo pipefail

# Install skill-router plugin for OpenCode from GitHub.
# Safe to pipe: curl -fsSL .../scripts/install-remote.sh | bash

DEST="$HOME/.config/opencode/plugins/skill-router.js"
URL="https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/skill-router.js"

mkdir -p "$(dirname "$DEST")"
curl -fsSL "$URL" -o "$DEST"

echo "Installed skill-router to $DEST. Restart OpenCode to load it."
