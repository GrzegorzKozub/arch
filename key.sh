#!/usr/bin/env bash
set -eo pipefail -ux

SCHEMA=org.gnome.settings-daemon.plugins.media-keys
DIR=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/${2// /-}/

gsettings set "$SCHEMA.custom-keybinding:$DIR" binding "$1"
gsettings set "$SCHEMA.custom-keybinding:$DIR" name "$2"
gsettings set "$SCHEMA.custom-keybinding:$DIR" command "$3"

KEYS=$(gsettings get $SCHEMA custom-keybindings)

if [[ $KEYS != *"'$DIR'"* ]]; then
  [[ $KEYS == '@as []' ]] && KEYS="['$DIR']" || KEYS="${KEYS%]}, '$DIR']"
  gsettings set $SCHEMA custom-keybindings "$KEYS"
fi
