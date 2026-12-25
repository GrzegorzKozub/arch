#!/usr/bin/env bash
set -eo pipefail -ux

# packages

yay --aur --noconfirm --answerdiff=None -S \
  voxtype-bin

# links

for APP in \
  voxtype-configure \
  voxtype-meetings; do
  cp /usr/share/applications/$APP.desktop "$XDG_DATA_HOME"/applications
  sed -i '2iNoDisplay=true' "$XDG_DATA_HOME"/applications/$APP.desktop
done

# cleanup

"${BASH_SOURCE%/*}"/packages.sh

# dotfiles

~/code/dot/voxtype.sh

# config (after dotfiles)

sudo voxtype setup gpu --enable

voxtype setup --download # --model medium.en
voxtype setup lard
voxtype setup systemd

# keyboard shortcut

[[ $XDG_CURRENT_DESKTOP == 'GNOME' ]] &&
  "${BASH_SOURCE%/*}"/key.sh '<Control><Super>v' 'voxtype' 'voxtype record toggle'
