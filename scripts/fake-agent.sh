#!/usr/bin/env bash
# Test fixture: hc terminals that report agent status over OSC 7501, for exercising the deck without real agents.
#
#   fake-agent.sh [start] <name> <state> [kind|-] [msg] [options]   start a fake (a root unless --parent)
#   fake-agent.sh set   <name> <state> [kind|-] [msg]                report a new status
#   fake-agent.sh done  <name> [msg]                                 finish a turn: working -> done (turn + 1)
#   fake-agent.sh title <name> <text>                                set the terminal title (what agents set)
#   fake-agent.sh ls                                                 list fakes
#   fake-agent.sh clean                                              kill and remove the fakes started from this HERDR_FAKE_DIR
#
# state: idle working done blocked error clear    kind (blocked only): permission question auth
# start options:
#   --app <app>        reported app (default: fake)
#   --title <text>     initial terminal title
#   --parent <t>       start as a child of terminal <t> (dies with it)
#   --pane <tab-id>    give it a pane in that Herdr tab (shows in the window and in agents())
#   --pane new         give it a pane in a new scratch space of its own
#   --label <k=v>      extra label, repeatable (e.g. deck.task=..., deck.reviewed=3)
# Fakes carry the label deck.fake=1. A paned fake that blocks or finishes triggers Herdr's real toast and sound.
# Env: HERDR_FAKE_DIR (control FIFOs; default ${TMPDIR:-/tmp}/herdr-fake-agents; / and "" are refused).
#   start records each name in its .fake-agent-names; clean touches only those fakes and their <name>.fifo/.app.
set -euo pipefail

SELF=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")
TMP=${TMPDIR:-/tmp}
DIR=${HERDR_FAKE_DIR:-${TMP%/}/herdr-fake-agents}
while [[ $DIR == */ ]]; do DIR=${DIR%/}; done
MANIFEST=$DIR/.fake-agent-names
NAME_RE='^[a-z0-9_-]{1,32}$'
STATES=" idle working done blocked error clear "
KINDS=" permission question auth "

die() { echo "fake-agent.sh: $*" >&2; exit 1; }
[[ -n $DIR ]] || die "HERDR_FAKE_DIR must not be / or empty"
if [[ -d $DIR && $(cd -P "$DIR" && pwd -P) == / ]]; then die "HERDR_FAKE_DIR must not resolve to /"; fi
owned() { [[ -f $MANIFEST ]] && grep -qxF "$1" "$MANIFEST"; }
usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$SELF"; }
flat() { printf %s "$1" | tr '\n\t\r' '   '; }
b64() { printf %s "$1" | base64 | tr -d '\n'; }
json_field() { python3 -c "$PY_FIELD" "$1"; }

PY_FIELD=$(cat <<'EOF'
import json, sys
v = json.load(sys.stdin)
for k in sys.argv[1].split("."):
    v = v.get(k) if isinstance(v, dict) else None
print("" if v is None else v)
EOF
)

PY_SUMMARY=$(cat <<'EOF'
import json, sys
d = json.load(sys.stdin)
s = d.get("status") or {}
out = f"{d.get('name') or d['address']} {d['address']}: {s.get('state', 'none')}"
if s.get("kind"):
    out += f" ({s['kind']})"
if s.get("msg"):
    out += f" msg={s['msg']!r}"
out += f" app={s.get('app')} turn={d.get('turn')} parent={d.get('parent')}"
if "herdr.space" in d.get("labels", {}):
    out += f" pane-space={d['labels']['herdr.space']}"
print(out)
EOF
)

PY_MATCH=$(cat <<'EOF'
import json, sys
d = json.load(sys.stdin)
state, kind, msg, min_turn = sys.argv[1:5]
s = d.get("status") or {}
ok = (s.get("state") == state and (s.get("kind") or "") == kind
      and (s.get("msg") or "") == msg and d.get("turn", 0) >= int(min_turn))
print(f"{s.get('state') or 'none'} turn {d.get('turn')}")
sys.exit(0 if ok else 1)
EOF
)

PY_LS=$(cat <<'EOF'
import json, sys
for t in json.load(sys.stdin)["terminals"]:
    print("\t".join([t.get("name") or "-", t["address"], t["state"], t.get("status") or "-",
                     f"turn={t.get('turn')}", f"parent={t.get('parent') or '-'}"]))
EOF
)

payload() {
  local state=$1 kind=$2 msg=$3 app=$4
  [[ $STATES == *" $state "* ]] || die "state must be one of:$STATES"
  [[ $state == clear ]] && { echo "state=clear"; return; }
  local p="state=$state:app=$app"
  if [[ -n $kind && $kind != - ]]; then
    [[ $KINDS == *" $kind "* ]] || die "kind must be one of:$KINDS"
    [[ $state == blocked ]] || die "kind only goes with blocked"
    p+=":kind=$kind"
  fi
  [[ -n $msg ]] && p+=":msg=$(b64 "$(flat "$msg")")"
  echo "$p"
}

describe() { flat "$1${2:+ ($2)}${3:+: $3}" | sed 's/ (-)//'; echo; }

run_loop() {
  local fifo=$1 title=$2 first=$3 human=$4 line kind rest
  stty -echo 2>/dev/null || true
  exec 3<>"$fifo"
  [[ -n $title ]] && printf '\033]2;%s\007' "$title"
  printf '\033]7501;%s\007' "$first"
  printf '[fake] %s\n' "$human"
  while IFS= read -r line <&3; do
    kind=${line%%$'\t'*}
    rest=${line#*$'\t'}
    case $kind in
      R) printf '\033]7501;%s\007' "${rest%%$'\t'*}"; printf '[fake] %s\n' "${rest#*$'\t'}" ;;
      T) printf '\033]2;%s\007' "$rest" ;;
      Q) exit 0 ;;
    esac
  done
}

get() { hc get "$1" --json 2>/dev/null; }

require_live() {
  local name=$1 j
  j=$(get "$name") || die "no terminal named $name"
  [[ $(json_field state <<<"$j") == live ]] || die "$name is not live"
  python3 -c 'import json,sys; sys.exit(json.load(sys.stdin)["labels"].get("deck.fake") != "1")' <<<"$j" \
    || die "$name is not a fake (no deck.fake=1 label)"
  [[ -p $DIR/$name.fifo ]] || die "control FIFO $DIR/$name.fifo is gone; clean and start again"
}

send_line() { printf '%s\n' "$2" 1<>"$DIR/$1.fifo"; }

wait_for() {
  local name=$1 state=$2 kind=$3 msg=$4 min_turn=$5 i j now=""
  [[ $kind == - ]] && kind=""
  for i in $(seq 1 30); do
    j=$(get "$name")
    if now=$(python3 -c "$PY_MATCH" "$state" "$kind" "$msg" "$min_turn" <<<"$j"); then
      echo "$j"
      return 0
    fi
    sleep 0.1
  done
  die "$name did not report $state${kind:+ ($kind)}${msg:+ msg=$msg} at turn >= $min_turn (now: $now)"
}

summary() { python3 -c "$PY_SUMMARY"; }

verified() {
  local j
  j=$(wait_for "$@")
  summary <<<"$j"
}

report() {
  local name=$1 state=$2 kind=${3:-} msg=${4:-} app p turn
  app=$(cat "$DIR/$name.app" 2>/dev/null || echo fake)
  p=$(payload "$state" "$kind" "$msg" "$app")
  turn=$(json_field turn <<<"$(get "$name")")
  send_line "$name" "R"$'\t'"$p"$'\t'"$(describe "$state" "$kind" "$msg")"
  if [[ $state == clear ]]; then
    sleep 0.3
    get "$name" | summary
  else
    verified "$name" "$state" "$kind" "$(flat "$msg")" "$turn"
  fi
}

cmd_start() {
  local app=fake title="" parent="" pane="" labels=() pos=()
  while (($#)); do
    case $1 in
      --app) app=$2; shift 2 ;;
      --title) title=$2; shift 2 ;;
      --parent) parent=$2; shift 2 ;;
      --pane) pane=$2; shift 2 ;;
      --label) labels+=(--label "$2"); shift 2 ;;
      -h|--help) usage; exit 0 ;;
      --*) die "unknown option $1" ;;
      *) pos+=("$1"); shift ;;
    esac
  done
  ((${#pos[@]} >= 2)) || { usage >&2; exit 2; }
  local name=${pos[0]} state=${pos[1]} kind=${pos[2]:-} msg=${pos[3]:-}
  [[ $name =~ $NAME_RE ]] || die "name must be 1-32 of a-z 0-9 - _"
  [[ $state != clear ]] || die "start with a real state"
  local first human
  first=$(payload "$state" "$kind" "$msg" "$app")
  human=$(describe "$state" "$kind" "$msg")

  local args=(--bg --json --no-notify --name "$name" --label deck.fake=1 ${labels[@]+"${labels[@]}"})
  if [[ -n $parent ]]; then args+=(--parent "$parent"); else args+=(--no-parent); fi
  if [[ $pane == new ]]; then
    local id
    id=$(printf '%04x%04x%04x' "$RANDOM" "$RANDOM" "$RANDOM")
    args+=(--label "herdr.space=spdeckfake$id" --label "herdr.tab=tbdeckfake$id")
  elif [[ -n $pane ]]; then
    local space
    space=$(herdr-app ls | python3 -c 'import json,sys
tab = sys.argv[1]
print(next((s["id"] for s in json.load(sys.stdin)["spaces"] if any(t["id"] == tab for t in s["tabs"])), ""))' "$pane")
    [[ -n $space ]] || die "no tab $pane in herdr-app ls"
    args+=(--label "herdr.space=${space#*/}" --label "herdr.tab=${pane#*/}")
  fi

  if [[ $(json_field state <<<"$(get "$name" || echo '{}')") == live ]]; then
    die "a live terminal is already named $name"
  fi
  mkdir -p "$DIR"
  if ! owned "$name"; then
    [[ ! -e $DIR/$name.fifo && ! -L $DIR/$name.fifo && ! -e $DIR/$name.app && ! -L $DIR/$name.app ]] \
      || die "$DIR/$name.fifo or $name.app exists and was not made by fake-agent.sh; pick another name or HERDR_FAKE_DIR"
    printf '%s\n' "$name" >>"$MANIFEST"
  fi
  rm -f "$DIR/$name.fifo" "$DIR/$name.app"
  mkfifo "$DIR/$name.fifo"
  printf '%s\n' "$app" >"$DIR/$name.app"
  hc run "${args[@]}" -- bash "$SELF" __run "$DIR/$name.fifo" "$title" "$first" "$human" >/dev/null \
    || { rm -f "$DIR/$name.fifo" "$DIR/$name.app"; die "hc run failed"; }
  verified "$name" "$state" "$kind" "$(flat "$msg")" 0
}

cmd_done() {
  local name=$1 msg=${2:-} st
  require_live "$name"
  st=$(json_field status.state <<<"$(get "$name")")
  [[ $st == working ]] || report "$name" working "" "$msg" >/dev/null
  local before
  before=$(json_field turn <<<"$(get "$name")")
  local app p
  app=$(cat "$DIR/$name.app" 2>/dev/null || echo fake)
  p=$(payload done "" "$msg" "$app")
  send_line "$name" "R"$'\t'"$p"$'\t'"$(describe done "" "$msg")"
  verified "$name" done "" "$(flat "$msg")" $((before + 1))
}

cmd_ls() { hc ls --all --label deck.fake=1 --json | python3 -c "$PY_LS"; }

remove_files() {
  local name=$1
  [[ $name =~ $NAME_RE ]] || return 0
  if [[ -p $DIR/$name.fifo ]]; then rm -f "$DIR/$name.fifo"; fi
  if [[ -f $DIR/$name.app && ! -L $DIR/$name.app ]]; then rm -f "$DIR/$name.app"; fi
}

cmd_clean() {
  local addrs a name n=0 failed=0
  addrs=$(hc ls --all --label deck.fake=1 --json | python3 -c 'import json,sys
for t in json.load(sys.stdin)["terminals"]: print(t["address"], t.get("name") or "")')
  while read -r a name; do
    [[ -n $a && $name =~ $NAME_RE ]] || continue
    owned "$name" || continue
    if [[ -p $DIR/$name.fifo ]]; then send_line "$name" "Q" 2>/dev/null || true; fi
    hc kill "$a" >/dev/null 2>&1 || true
    if hc rm "$a" >/dev/null 2>&1; then
      echo "removed $a ($name)"
      n=$((n + 1))
      remove_files "$name"
    else
      echo "could not remove $a ($name)" >&2
      failed=$((failed + 1))
    fi
  done <<<"$addrs"
  if [[ -f $MANIFEST ]] && ((failed == 0)); then
    while IFS= read -r name; do remove_files "$name"; done <"$MANIFEST"
    rm -f "$MANIFEST"
    rmdir "$DIR" 2>/dev/null || true
  fi
  echo "clean: $n fake(s) removed from $DIR"
  ((failed == 0)) || die "$failed fake(s) could not be removed; their control files are kept"
}

case ${1:-} in
  __run) shift; run_loop "$@" ;;
  ""|-h|--help) usage ;;
  set) shift; (($# >= 2)) || die "usage: set <name> <state> [kind|-] [msg]"; require_live "$1"; report "$@" ;;
  done) shift; (($# >= 1)) || die "usage: done <name> [msg]"; cmd_done "$@" ;;
  title) shift; (($# == 2)) || die "usage: title <name> <text>"; require_live "$1"; send_line "$1" "T"$'\t'"$2"; sleep 0.3; echo "$1 title=$(json_field title <<<"$(get "$1")")" ;;
  ls) cmd_ls ;;
  clean) cmd_clean ;;
  start) shift; cmd_start "$@" ;;
  *) cmd_start "$@" ;;
esac
