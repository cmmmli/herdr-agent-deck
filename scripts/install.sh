#!/usr/bin/env bash
# Install the agent-deck mod into the Herdr app home by copying (hot reload does not follow symlinks).
# Usage: install.sh [--no-keys]
# Env: HERDR_APP_HOME (default ~/.config/herdr-app), AGENT_DECK_SRC (default <repo>/mods/agent-deck).
set -euo pipefail

MOD=agent-deck
CHORD=cmd-shift-a
ACTION="mod.open:$MOD"
SCRIPTS=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SRC=${AGENT_DECK_SRC:-$SCRIPTS/../mods/$MOD}
APP_HOME=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
DEST=$APP_HOME/mods/$MOD
KEYS=$APP_HOME/keys.json
with_keys=1

for arg in "$@"; do
  case $arg in
    --no-keys) with_keys=0 ;;
    -h|--help) sed -n '2,4p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "install.sh: unknown argument: $arg" >&2; exit 2 ;;
  esac
done

[[ -f $SRC/main.js ]] || { echo "install.sh: no mod at $SRC (main.js missing)" >&2; exit 1; }
[[ -d $APP_HOME ]] || { echo "install.sh: no Herdr app home at $APP_HOME" >&2; exit 1; }
[[ -L $DEST ]] && { echo "install.sh: $DEST is a symlink; remove it first (hot reload does not follow symlinks)" >&2; exit 1; }

SRC=$(cd "$SRC" && pwd)
mkdir -p "$DEST"
changes=$(rsync -a --delete --delete-excluded --itemize-changes --exclude tests/ --exclude "*.test.js" --exclude NOTES.md --exclude .DS_Store --exclude jsconfig.json --exclude "*.d.ts" "$SRC/" "$DEST/")
if [[ -n $changes ]]; then
  echo "copied $SRC -> $DEST:"
  sed 's/^/  /' <<<"$changes"
else
  echo "mod up to date at $DEST"
fi

if (( with_keys )); then
  if [[ ! -f $KEYS ]]; then
    echo "keys: $KEYS not found; binding skipped (Herdr writes it on start)"
  else
    holders=$(python3 "$SCRIPTS/keys-json.py" holder "$KEYS" "$CHORD")
    if [[ -z $holders ]]; then
      backup="$KEYS.$MOD-$(date +%Y%m%d-%H%M%S).bak"
      cp -p "$KEYS" "$backup"
      python3 "$SCRIPTS/keys-json.py" add "$KEYS" global "$CHORD" "$ACTION"
      echo "keys: bound $CHORD -> $ACTION in global (backup: $backup)"
    elif [[ $holders == $'global\t'"$CHORD"$'\t'"$ACTION" ]]; then
      echo "keys: $CHORD already bound to $ACTION"
    else
      echo "keys: $CHORD is taken, binding skipped. Held by:"
      while IFS=$'\t' read -r section chord action; do
        echo "  [$section] $chord -> $action"
      done <<<"$holders"
    fi
  fi
else
  echo "keys: skipped (--no-keys)"
fi

if [[ -f $APP_HOME/keys.error ]]; then
  echo "warning: $APP_HOME/keys.error exists:" >&2
  sed 's/^/  /' "$APP_HOME/keys.error" >&2
fi

if command -v herdr-app >/dev/null; then
  herdr-app check "$DEST"
else
  echo "herdr-app not on PATH; check skipped" >&2
fi
