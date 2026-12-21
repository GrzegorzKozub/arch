#!/usr/bin/env bash
set -eo pipefail -ux

# update self

pushd "${BASH_SOURCE%/*}" && git pull && popd
[[ ${PULLED:-} ]] || PULLED=1 exec "$BASH" "$0" "$@"
unset PULLED

# prep

pushd ~/code/dot && git pull && ./repos.sh && popd
sudo pacman -Sy

# bottom

sudo pacman -S --noconfirm bottom

# capture

sudo pacman -S --noconfirm gpu-screen-recorder

# cleanup

"${BASH_SOURCE%/*}"/packages.sh
"${BASH_SOURCE%/*}"/clean.sh
