#!/usr/bin/env bash
set -eo pipefail -ux

# update self

pushd "${BASH_SOURCE%/*}" && git pull && popd
[[ ${PULLED:-} ]] || PULLED=1 exec "$BASH" "$0" "$@"
unset PULLED

# prep

pushd ~/code/dot && git pull && ./repos.sh && popd
sudo pacman -Sy

# bat

bat cache --build

# claude

if [[ $HOST == 'worker' ]]; then

  MANIFEST=com.anthropic.claude_code_browser_extension.json

  mkdir -p "$XDG_CONFIG_HOME"/BraveSoftware/Brave-Origin/NativeMessagingHosts
  ln -sf ~/code/dot/claude/claude/"$MANIFEST" \
    "$XDG_CONFIG_HOME"/BraveSoftware/Brave-Origin/NativeMessagingHosts/"$MANIFEST"

fi

# nvidia

# if [[ $HOST =~ ^(player|worker)$ ]]; then
#
#   pacman -Q nvidia-open nvidia-open-lts &> /dev/null ||
#     sudo pacman --noconfirm --needed -S nvidia-open nvidia-open-lts
#
# fi

# teams

if [[ $HOST == 'worker' ]]; then

  cp /usr/share/applications/teams-for-linux.desktop "$XDG_DATA_HOME"/applications
  sed -i \
    -e 's/^Name=.*/Name=Teams/' \
    "$XDG_DATA_HOME"/applications/teams-for-linux.desktop

fi

# tiddl

uv tool install --force git+https://github.com/GrzegorzKozub/tiddl

# cleanup

"${BASH_SOURCE%/*}"/packages.sh
"${BASH_SOURCE%/*}"/clean.sh
