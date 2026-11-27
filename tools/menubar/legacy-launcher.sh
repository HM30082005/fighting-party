#!/bin/bash
# Finder does not inherit Terminal's PATH.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.volta/bin:$PATH"
project="$(cd "$(dirname "$0")/../../.." && pwd -P)" || exit 1
server="$project/packages/server"
port="${PORT:-3030}"
base_url="http://localhost:$port"
log="$server/data/launcher.log"

alert() {
  if [[ "${FP_LAUNCH_NO_OPEN:-}" == 1 ]]; then
    printf '%s\n' "$1" >&2
  else
    /usr/bin/osascript - "$1" <<'APPLESCRIPT'
on run argv
  display alert "Party Fighter" message (item 1 of argv) as warning
end run
APPLESCRIPT
  fi
}

running() {
  /usr/bin/curl --max-time 1 --fail --silent "$base_url/api/health" | /usr/bin/grep -q '"game":"party-fighter"'
}

open_host() {
  if [[ "${FP_LAUNCH_NO_OPEN:-}" != 1 ]]; then /usr/bin/open "$base_url/host"; fi
}

stop_server() {
  local pids
  pids="$(/usr/sbin/lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null)"
  [[ -z "$pids" ]] && return 0
  # SIGTERM lets the server save rooms and close the tunnel first.
  kill $pids 2>/dev/null
  for ((attempt = 0; attempt < 50; attempt++)); do
    running || return 0
    sleep 0.2
  done
  kill -9 $pids 2>/dev/null
  sleep 0.5
}

# Already running: ask what to do instead of silently reusing the old server.
if running; then
  if [[ "${FP_LAUNCH_NO_OPEN:-}" == 1 ]]; then exit 0; fi
  action="$(/usr/bin/osascript <<'APPLESCRIPT'
set choice to display dialog "Party Fighter is already running." with title "Party Fighter" buttons {"Stop server", "Restart server", "Open host page"} default button "Open host page"
return button returned of choice
APPLESCRIPT
)" || exit 0
  case "$action" in
    "Open host page")
      open_host
      exit $?
      ;;
    "Stop server")
      stop_server
      if running; then alert "The server on port $port did not stop."; exit 1; fi
      /usr/bin/osascript -e 'display notification "The game server has stopped." with title "Party Fighter"' 2>/dev/null
      exit 0
      ;;
    "Restart server")
      stop_server
      if running; then alert "The server on port $port did not stop."; exit 1; fi
      ;;
    *) exit 0 ;;
  esac
fi

node="$(command -v node)"
if [[ -z "$node" ]]; then
  # Try the version-manager paths that Finder normally cannot see.
  for candidate in "$HOME"/.nvm/versions/node/*/bin/node; do
    [[ -x "$candidate" ]] && node="$candidate"
  done
fi
if [[ -z "$node" ]] || ! "$node" -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 13)) process.exit(1)'; then
  alert "Party Fighter needs Node.js 22.13 or newer. Install Node.js and open the launcher again."
  exit 1
fi
if [[ ! -f "$server/src/index.ts" || ! -f "$server/node_modules/tsx/dist/loader.mjs" ]]; then
  alert "Keep Party Fighter.app in the project folder and install the project dependencies before launching."
  exit 1
fi

mode="${FP_LAUNCH_MODE:-}"
if [[ -z "$mode" ]]; then
  mode="$(/usr/bin/osascript <<'APPLESCRIPT'
set choice to display dialog "Choose how players will join." with title "Party Fighter" buttons {"Cancel", "Online", "Same Wi-Fi"} default button "Same Wi-Fi" cancel button "Cancel"
if button returned of choice is "Online" then
  return "online"
else
  return "lan"
end if
APPLESCRIPT
)" || exit 0
fi
args=(--no-open --port "$port")
if [[ "${FP_LAUNCH_NO_OPEN:-}" == 1 ]]; then args+=(--no-ai-check); fi
if [[ "$mode" != online ]]; then args+=(--no-tunnel); fi

mkdir -p "$server/data" || exit 1
cd "$server" || exit 1
/usr/bin/nohup "$node" --import ./node_modules/tsx/dist/loader.mjs src/index.ts "${args[@]}" </dev/null >>"$log" 2>&1 &
pid=$!
for ((attempt = 0; attempt < 50; attempt++)); do
  if running; then
    open_host
    exit $?
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 0.2
done
alert "The server could not start on port $port. See $log for details."
exit 1
