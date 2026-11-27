#!/bin/bash
# Party Fighter menu bar app helper. The Swift app calls this for everything that touches
# the server, Node, git or the AI command line tools.
#   server.sh check online|lan   game-night check, one "OK|WARN|FAIL<TAB>what<TAB>detail" line each
#   server.sh start online|lan   start the server in the background, wait until it answers
#   server.sh stop               stop whatever Party Fighter server listens on the port
#   server.sh update             git pull --ff-only, then install packages if anything changed
#   server.sh ai                 AI login lines only (same format as check)
# Env: FP_PROJECT (the repo root; default: the folder that holds Party Fighter.app), PORT.

# Finder does not give apps Terminal's PATH: add the usual places and the login shell's PATH.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.volta/bin:$HOME/.npm-global/bin:$PATH"
login_path="$(/bin/zsh -lc 'printf %s "$PATH"' 2>/dev/null)"
[[ -n "$login_path" ]] && export PATH="$PATH:$login_path"

here="$(cd "$(dirname "$0")" && pwd -P)"
# tools/menubar/server.sh is two folders down; the copy in Party Fighter.app/Contents/Resources is three.
if [[ -d "$here/../../packages/server" ]]; then default_project="$(cd "$here/../.." && pwd -P)"
else default_project="$(cd "$here/../../.." && pwd -P)"; fi
project="${FP_PROJECT:-$default_project}"
server="$project/packages/server"
port="${PORT:-3030}"
base_url="http://localhost:$port"
log="$server/data/launcher.log"
tab=$'\t'

say() { printf '%s\t%s\t%s\n' "$1" "$2" "$3"; }
with_timeout() { local secs="$1"; shift; /usr/bin/perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; }

running() {
  /usr/bin/curl --max-time 1 --fail --silent "$base_url/api/health" | /usr/bin/grep -q '"game":"party-fighter"'
}

find_node() {
  node="$(command -v node)"
  if [[ -z "$node" ]]; then
    for candidate in "$HOME"/.nvm/versions/node/*/bin/node; do
      [[ -x "$candidate" ]] && node="$candidate"
    done
  fi
  [[ -n "$node" ]] && "$node" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)'
}

check_ai() {
  local settings="$server/data/ai-settings.json" info
  info="$("$node" -e '
    const fs = require("fs");
    let s = {};
    try { s = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch {}
    if (s.enabled === false) { console.log("off"); process.exit(0); }
    const chain = [s.primary || "claude-cli", ...(s.fallbacks || [])].filter((p, i, a) => a.indexOf(p) === i);
    for (const p of chain) {
      const cmd = p === "claude-cli" ? (s.claudeCli?.command || "claude") : p === "codex-cli" ? (s.codexCli?.command || "codex")
        : p === "anthropic-api" ? (s.anthropicApi?.apiKey ? "key" : "nokey") : (s.openaiApi?.apiKey ? "key" : "nokey");
      console.log(p + "\t" + cmd);
    }' "$settings" 2>/dev/null)"
  if [[ "$info" == off ]]; then
    say WARN "AI" "Switched off in AI settings. Games use random fighters and backup questions."
    return
  fi
  local first=1 any_ok=0 lines=() id cmd path out
  while IFS="$tab" read -r id cmd; do
    [[ -z "$id" ]] && continue
    local label status detail
    case "$id" in
      claude-cli)
        label="Claude Code"
        path="$(command -v "$cmd")"
        if [[ -z "$path" ]]; then status=FAIL; detail="Not installed (no \"$cmd\" command)."
        else
          out="$(with_timeout 20 /usr/bin/env -u ANTHROPIC_API_KEY -u CLAUDE_CODE_OAUTH_TOKEN "$path" auth status 2>&1)"
          if [[ "$out" =~ \"loggedIn\"[[:space:]]*:[[:space:]]*true ]]; then status=OK; detail="Logged in."
          elif [[ "$out" =~ \"loggedIn\"[[:space:]]*:[[:space:]]*false ]]; then status=FAIL; detail="Not logged in. Run: claude auth login"
          else status=OK; detail="Installed (could not read login status)."; fi
        fi ;;
      codex-cli)
        label="Codex"
        path="$(command -v "$cmd")"
        if [[ -z "$path" ]]; then status=FAIL; detail="Not installed (no \"$cmd\" command)."
        else
          out="$(with_timeout 20 /usr/bin/env -u OPENAI_API_KEY -u CODEX_API_KEY "$path" login status 2>&1)"
          if [[ "$out" =~ [Nn]ot\ logged\ in ]]; then status=FAIL; detail="Not signed in. Run: codex login"
          elif [[ "$out" =~ [Ll]ogged\ in ]]; then status=OK; detail="$(printf '%s' "$out" | head -1)"
          else status=OK; detail="Installed (could not read login status)."; fi
        fi ;;
      anthropic-api) label="Anthropic API key"; [[ "$cmd" == key ]] && { status=OK; detail="Key saved."; } || { status=FAIL; detail="No key saved in AI settings."; } ;;
      *) label="OpenAI API key"; [[ "$cmd" == key ]] && { status=OK; detail="Key saved."; } || { status=FAIL; detail="No key saved in AI settings."; } ;;
    esac
    if [[ $first == 1 ]]; then label="$label (main AI)"; else label="$label (backup AI)"; fi
    [[ $status == OK ]] && any_ok=1
    lines+=("$status$tab$label$tab$detail")
    first=0
  done <<<"$info"
  for l in "${lines[@]}"; do
    # A broken backup is only a warning while something else works.
    if [[ $any_ok == 1 && "$l" == FAIL* ]]; then l="WARN${l#FAIL}"; fi
    printf '%s\n' "$l"
  done
  if [[ ${#lines[@]} == 0 ]]; then say WARN "AI" "Could not read AI settings."; fi
}

cmd_check() {
  local mode="$1"
  if find_node; then say OK "Node.js" "$("$node" --version)"
  else say FAIL "Node.js" "Needs Node.js 22.13 or newer."; return; fi
  if [[ -f "$server/src/index.ts" && -f "$server/node_modules/tsx/dist/loader.mjs" ]]; then say OK "Game files" "Installed in $project"
  else say FAIL "Game files" "Packages are missing. Use Update game, or run: npx -y pnpm@10 install"; fi

  local listener pid name
  listener="$(/usr/sbin/lsof -nP -iTCP:"$port" -sTCP:LISTEN -Fpc 2>/dev/null)"
  if [[ -z "$listener" ]]; then say OK "Port $port" "Free."
  elif running; then say OK "Port $port" "Party Fighter is already running there."
  else
    pid="$(printf '%s\n' "$listener" | sed -n 's/^p//p' | head -1)"
    name="$(printf '%s\n' "$listener" | sed -n 's/^c//p' | head -1)"
    say FAIL "Port $port" "In use by $name (process $pid). Quit it first."
  fi

  if [[ "$mode" == online ]]; then
    local cf=""
    if command -v cloudflared >/dev/null; then cf="$(command -v cloudflared)"
    else cf="$(ls "$server"/node_modules/cloudflared/bin/cloudflared 2>/dev/null)"; fi
    local code
    code="$(/usr/bin/curl -sS -o /dev/null -w '%{http_code}' --max-time 8 https://api.trycloudflare.com/ 2>/dev/null)"
    if [[ "$code" == 000 || -z "$code" ]]; then say FAIL "Online link" "Can't reach Cloudflare. Check the internet, or use Same Wi-Fi."
    elif [[ -z "$cf" ]]; then say WARN "Online link" "Cloudflare is reachable; the tunnel tool downloads on first start."
    else say OK "Online link" "Cloudflare is reachable. The link is tested again once the server is up."; fi
  else
    local ip
    ip="$(/usr/sbin/ipconfig getifaddr en0 2>/dev/null || /usr/sbin/ipconfig getifaddr en1 2>/dev/null)"
    if [[ -n "$ip" ]]; then say OK "Same Wi-Fi" "Phones join at http://$ip:$port"
    else say FAIL "Same Wi-Fi" "This Mac has no network address. Connect to Wi-Fi or Ethernet."; fi
  fi
  check_ai
}

cmd_stop() {
  local pids
  pids="$(/usr/sbin/lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null)"
  [[ -z "$pids" ]] && return 0
  running || { echo "Port $port is used by another program, not Party Fighter." >&2; return 1; }
  # SIGTERM lets the server save rooms and close the tunnel first.
  kill $pids 2>/dev/null
  for ((i = 0; i < 50; i++)); do running || return 0; sleep 0.2; done
  kill -9 $pids 2>/dev/null
  sleep 0.5
  running && { echo "The server on port $port did not stop." >&2; return 1; }
  return 0
}

cmd_start() {
  local mode="$1"
  running && { echo "Already running."; return 0; }
  find_node || { echo "Party Fighter needs Node.js 22.13 or newer." >&2; return 1; }
  [[ -f "$server/node_modules/tsx/dist/loader.mjs" ]] || { echo "Packages are missing. Use Update game first." >&2; return 1; }
  local args=(--no-open --port "$port")
  [[ "$mode" != online ]] && args+=(--no-tunnel)
  mkdir -p "$server/data" || return 1
  cd "$server" || return 1
  printf '\n=== %s: started from the menu bar app (%s) ===\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$mode" >>"$log"
  /usr/bin/nohup "$node" --import ./node_modules/tsx/dist/loader.mjs src/index.ts "${args[@]}" </dev/null >>"$log" 2>&1 &
  local pid=$!
  for ((i = 0; i < 100; i++)); do
    running && return 0
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.2
  done
  echo "The server could not start. Last lines of the log:" >&2
  tail -n 8 "$log" >&2
  return 1
}

cmd_update() {
  cd "$project" || return 1
  command -v git >/dev/null || { echo "git is not installed." >&2; return 1; }
  local before after
  before="$(git rev-parse HEAD)" || return 1
  if ! git pull --ff-only 2>&1; then
    echo "The update stopped. Nothing was changed. (Usually: your own changes touch the same files, or the branch has local commits.)" >&2
    return 1
  fi
  after="$(git rev-parse HEAD)"
  if [[ "$before" == "$after" ]]; then echo "UPTODATE"; return 0; fi
  if git diff --name-only "$before" "$after" | grep -qE '(^|/)(package\.json|pnpm-lock\.yaml)$'; then
    find_node || { echo "Node.js 22.13 or newer is needed to install packages." >&2; return 1; }
    local npx; npx="$(dirname "$node")/npx"
    "$npx" -y pnpm@10 install 2>&1 || { echo "Installing packages failed." >&2; return 1; }
  fi
  echo "UPDATED $(git rev-list --count "$before..$after")"
}

case "$1" in
  check) cmd_check "${2:-lan}" ;;
  ai) find_node || { say WARN "AI" "Node.js missing, can't read AI settings."; exit 0; }; check_ai ;;
  start) cmd_start "${2:-lan}" ;;
  stop) cmd_stop ;;
  update) cmd_update ;;
  *) echo "usage: server.sh check|ai|start|stop|update" >&2; exit 2 ;;
esac
