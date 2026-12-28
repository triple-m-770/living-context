#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ -f app/setup/server.cjs ]; then cd app/setup; fi
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
ready() { command -v node >/dev/null 2>&1 && node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)"; }
if ! ready; then
  echo 'Living Context needs Node.js 18 or newer.'
  if command -v brew >/dev/null 2>&1; then
    printf 'Install Node.js with Homebrew? [y/N] '
    read -r choice
    case "$choice" in y|Y|yes|Yes) brew install node ;; *) exit 0 ;; esac
  else
    echo 'Install Node.js LTS from the official page, then reopen this file.'
    open https://nodejs.org/en/download
    exit 0
  fi
fi
ready || { echo 'Check your Node.js version and try again.'; exit 1; }
exec node server.cjs
