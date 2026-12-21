#!/usr/bin/env bash
set -eo pipefail -ux

# packages

sudo pacman -S --noconfirm \
  tesseract \
  tesseract-data-eng tesseract-data-pol

# cleanup

"${BASH_SOURCE%/*}"/packages.sh
