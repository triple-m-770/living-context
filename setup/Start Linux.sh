#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ -f app/setup/server.cjs ]; then cd app/setup; fi
ready() { command -v node >/dev/null 2>&1 && node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)"; }
if ! ready; then
  echo 'Living Context needs Node.js 18 or newer.'
  if command -v apt-get >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
    printf 'Install Node.js with your system package manager? [y/N] '
    read -r choice
    case "$choice" in y|Y|yes|Yes) sudo apt-get install nodejs ;; *) exit 0 ;; esac
  fi
  ready || { echo 'Install Node.js 18 or newer from https://nodejs.org/en/download and reopen setup.'; exit 1; }
fi
exec node server.cjs
