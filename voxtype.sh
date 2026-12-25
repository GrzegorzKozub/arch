#!/usr/bin/env bash
set -eo pipefail -ux

# packages

yay --aur --noconfirm --answerdiff=None -S \
  voxtype-bin

# config

sudo voxtype setup gpu --enable

voxtype setup --download # --model medium.en
voxtype setup lard

# links

cp /usr/share/applications/voxtype-configure.desktop "$XDG_DATA_HOME"/applications
sed -i 's/^NoDisplay=false/NoDisplay=true/' "$XDG_DATA_HOME"/applications/voxtype-configure.desktop

cp /usr/share/applications/voxtype-meetings.desktop "$XDG_DATA_HOME"/applications
sed -i '2iNoDisplay=true' "$XDG_DATA_HOME"/applications/voxtype-meetings.desktop

# gnome keyboard shortcut

[[ $XDG_CURRENT_DESKTOP == 'GNOME' ]] &&
  "${BASH_SOURCE%/*}"/key.sh '<Control><Super>v' 'voxtype' 'voxtype record toggle'

# cleanup

"${BASH_SOURCE%/*}"/packages.sh

# dotfiles

~/code/dot/voxtype.sh
