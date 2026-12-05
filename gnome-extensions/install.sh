#!/usr/bin/env bash
set -e

# 1. Install gnome-extensions-cli if missing (requires pipx or pip)
if ! command -v gext &> /dev/null; then
    echo "Installing gnome-extensions-cli..."
    pipx install gnome-extensions-cli || pip install --user gnome-extensions-cli
    export PATH="$HOME/.local/bin:$PATH"
fi

# 2. Install each extension from the saved list
echo "Installing extensions..."
while IFS= read -r uuid; do
    [ -z "$uuid" ] && continue
    echo "-> Installing $uuid"
    gext install "$uuid" || echo "Warning: Failed to install $uuid (may not support this GNOME version)"
done < ./gnome-extensions-list.txt

# 3. Load saved dconf settings
echo "Restoring extension settings..."
dconf load /org/gnome/shell/extensions/ < ./gnome-extension-settings.dconf

echo "Done! Log out and log back in to activate all extensions."
