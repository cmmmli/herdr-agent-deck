#!/usr/bin/env bash
# Remove the agent-deck mod, its localStorage, and its key binding (only while it still opens agent-deck).
# Usage: uninstall.sh [--labels]   --labels also removes every deck.* label (except deck.fake) from live local terminals.
# Env: HERDR_APP_HOME (default ~/.config/herdr-app).
set -euo pipefail

MOD=agent-deck
CHORD=cmd-shift-a
ACTION="mod.open:$MOD"
SCRIPTS=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APP_HOME=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
KEYS=$APP_HOME/keys.json
with_labels=0

for arg in "$@"; do
  case $arg in
    --labels) with_labels=1 ;;
    -h|--help) sed -n '2,4p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "uninstall.sh: unknown argument: $arg" >&2; exit 2 ;;
  esac
done

for path in "$APP_HOME/mods/$MOD" "$APP_HOME/data/$MOD"; do
  if [[ -L $path || -e $path ]]; then
    rm -rf "$path"
    echo "removed $path"
  else
    echo "absent  $path"
  fi
done

if [[ -f $KEYS ]] && python3 - "$KEYS" "$CHORD" "$ACTION" <<'EOF'
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))
sys.exit(0 if isinstance(d.get("global"), dict) and d["global"].get(sys.argv[2]) == sys.argv[3] else 1)
EOF
then
  backup="$KEYS.$MOD-$(date +%Y%m%d-%H%M%S).bak"
  cp -p "$KEYS" "$backup"
  python3 "$SCRIPTS/keys-json.py" remove "$KEYS" global "$CHORD" "$ACTION" >/dev/null
  echo "keys: removed $CHORD -> $ACTION (backup: $backup)"
else
  echo "keys: no $CHORD -> $ACTION binding; left as is"
fi

if (( with_labels )); then
  listing=$(hc ls --json) || { echo "uninstall.sh: hc ls failed; deck.* labels were not removed" >&2; exit 1; }
  targets=$(python3 -c '
import json, subprocess, sys
for t in json.load(sys.stdin)["terminals"]:
    if "/" in t["address"]:
        continue
    r = subprocess.run(["hc", "get", t["address"], "--json"], capture_output=True, text=True)
    if r.returncode != 0:
        if "\"not_found\"" in r.stdout + r.stderr:
            continue
        sys.exit("hc get " + t["address"] + " failed: " + (r.stderr or r.stdout).strip())
    keys = [k for k in json.loads(r.stdout).get("labels", {}) if k.startswith("deck.") and k != "deck.fake"]
    if keys:
        print(t["address"] + "\t" + " ".join(keys))
' <<<"$listing") || { echo "uninstall.sh: could not list terminals; deck.* labels were not removed" >&2; exit 1; }
  removed=0
  failed=0
  while IFS=$'\t' read -r address keys; do
    [[ -n $address ]] || continue
    args=()
    for k in $keys; do args+=("$k="); done
    if hc label "$address" "${args[@]}" >/dev/null; then
      echo "labels: $address: removed $keys"
      removed=$((removed + 1))
    else
      echo "labels: $address: hc label failed; still has $keys" >&2
      failed=$((failed + 1))
    fi
  done <<<"$targets"
  echo "labels: cleaned $removed terminal(s); fixtures keep deck.fake (use fake-agent.sh clean)"
  if ((failed)); then
    echo "uninstall.sh: $failed terminal(s) still carry deck.* labels" >&2
    exit 1
  fi
fi
