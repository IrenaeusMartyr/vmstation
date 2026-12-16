#!/usr/bin/env bash
# Updates a server that build/installation-wizard.sh set up, without cutting a round short:
#
#   sudo ~vmserver/vmstation/build/update-server.sh            download the newest version and install it at the round's end
#   sudo ~vmserver/vmstation/build/update-server.sh --now      install it at once, which ends the round
#   sudo ~vmserver/vmstation/build/update-server.sh --cancel   call off an update that is waiting
#
# The version comes from VMSTATION_GIT_REPO (.env, or .env.local), on the branch that the checkout is on. It is built
# in the checkout first, so a version that doesn't build never gets near the running server. The players are told
# through the server's console (`vmstation announceupdate`). The wait for the round's end is a systemd unit of its own,
# so this window can be closed. If the new version doesn't start, the one before it is put back.
#
# It expects the wizard's places (the checkout in /home/vmserver/vmstation, the game in /opt/vmstation, the vmstation
# service) and says what is missing, and which of the wizard's steps puts it there.
set -Eeuo pipefail

SELF="$(readlink -f "$0")"
WIZARD="$(dirname "$SELF")/installation-wizard.sh"
if [ ! -f "$WIZARD" ]; then
  echo "installation-wizard.sh isn't beside this script: the checkout isn't whole. Download the game again with the wizard." >&2
  exit 1
fi
# The places, and the tools to work with them: setting(), git_in(), install_game() and the rest
# shellcheck source=installation-wizard.sh
source "$WIZARD"

UNIT="vmstation-update"
SERVICE_FILE="/etc/systemd/system/vmstation.service"
# There while files are being replaced: the update can't be called off then
INSTALLING="/run/vmstation-update.installing"
# How often the server is looked at, and how long nobody may be on before a round counts as over, in seconds
LOOK_EVERY="${LOOK_EVERY:-2}"
EMPTY_FOR="${EMPTY_FOR:-300}"

PROBLEMS=()
REPAIRS=""
# problem "what is wrong" [the wizard's step that puts it right]
problem() {
  PROBLEMS+=("$1")
  if [ -n "${2:-}" ] && [[ ",$REPAIRS," != *",$2,"* ]]; then REPAIRS+="${REPAIRS:+,}$2"; fi
}
report_problems() {
  [ ${#PROBLEMS[@]} -gt 0 ] || return 0
  warn "This server isn't set up the way the installation wizard leaves it, so the update wasn't started."
  printf '  - %s\n' "${PROBLEMS[@]}" >&2
  if [ -n "$REPAIRS" ]; then
    printf "The wizard's part in putting that right:\\n  sudo bash %s --steps %s\\n" "$WIZARD" "$REPAIRS" >&2
  fi
  exit 1
}

check_server() {
  local command
  id "$ADMIN_USER" >/dev/null 2>&1 || problem "There is no $ADMIN_USER account." user
  id vmstation >/dev/null 2>&1 || problem "There is no vmstation account, which the game runs as." service
  for command in git python3 rsync curl sudo runuser pgrep systemctl systemd-run journalctl; do
    command -v "$command" >/dev/null || problem "The command '$command' is missing." system
  done
  if ! command -v npm >/dev/null || [ "$(node_major)" -lt "$NODE_OLDEST" ]; then
    problem "Node.js $NODE_OLDEST or newer, with npm, isn't installed (found: $(node -v 2>/dev/null || echo none))." node
  fi
  if [ ! -d "$CHECKOUT/.git" ]; then
    problem "There is no git checkout of the game in $CHECKOUT." code
  elif [ ! -f "$CHECKOUT/build/install-service.sh" ] || [ ! -f "$CHECKOUT/package.json" ]; then
    problem "The checkout in $CHECKOUT isn't whole." code
  elif [ "$(stat -c %U "$CHECKOUT/.git")" != "$ADMIN_USER" ]; then
    problem "$CHECKOUT belongs to $(stat -c %U "$CHECKOUT/.git") and not to $ADMIN_USER: sudo chown -R $ADMIN_USER:$ADMIN_USER $CHECKOUT"
  fi
  [ -f "$INSTALLED/build/run.sh" ] || problem "The game isn't installed in $INSTALLED." service
  [ -f "$SERVICE_FILE" ] || problem "There is no vmstation service ($SERVICE_FILE)." service
  command -v vmstation >/dev/null || problem "The 'vmstation' command is missing." service
  # What follows reads the checkout
  report_problems

  settings_from_service
  [ "$(setting SESSION_SECRET | wc -c)" -gt 32 ] || problem "There are no settings: .env.local has no session secret." settings
  [ -n "$(setting GIT_REPO)" ] || problem "VMSTATION_GIT_REPO is empty: there is nowhere to update from." code
  [ -n "$(git_in branch --show-current)" ] || problem "The checkout isn't on a branch, so there is no telling which one to follow." code
  case "$(setting DB_ENABLED) $(setting DB_HOST)" in
    "true 127.0.0.1"|"true localhost")
      mariadb "$(setting DB_NAME)" -e 'SELECT 1' >/dev/null 2>&1 || problem "The settings use a database on this machine, and it doesn't answer." database
      ;;
  esac
  if [ -n "$(git_in status --porcelain --untracked-files=no)" ]; then
    problem "Files in $CHECKOUT were changed on this machine. Commit them, or put them aside with 'git stash' there:
$(git_in status --short --untracked-files=no | head -n 10 | sed 's/^/      /')"
  fi
  local free
  # They may be on different disks
  free="$(df --output=avail -BM "$INSTALLED" "$CHECKOUT" | tail -n 2 | tr -d ' M' | sort -n | head -n 1)"
  [ "$free" -ge 1500 ] || problem "Only $free MB is free on the disk, and an update needs about 1500."
  if systemctl is-active --quiet vmstation && ! console_answers; then
    problem "The game is running, but its console doesn't answer. See 'sudo vmstation logs'."
  fi
  report_problems
}

# One command on the running server's console
console() { timeout 15 vmstation "$@" 2>/dev/null; }
# Between two rounds the server is loading the station, and answers when it is done
console_answers() {
  local tries
  for tries in {1..40}; do
    if console status >/dev/null; then return 0; fi
    [ "$tries" -ne 1 ] || say "The server is starting. Waiting for it..."
    sleep 3
  done
  return 1
}
tell_players() {
  local said
  said="$(console announceupdate || true)"
  case "$said" in
    "told the players"*) ;;
    # A version from before that command
    *) console say "The server will be updated when this round ends. It will be down for a few minutes." >/dev/null || warn "The players couldn't be told." ;;
  esac
}
# The running server. A round's end ends it, and build/run.sh starts another
game_process() { pgrep -o -u vmstation -f 'server/src/index\.ts' || true; }

# Returns when the round is over: the server restarted or stopped, no round had begun, or nobody has been on for a while
wait_for_round_end() {
  local before status looked=0 empty=0
  before="$(game_process)"
  while [ -n "$before" ] && [ "$(game_process)" = "$before" ]; do
    if [ $((looked % 30)) -lt "$LOOK_EVERY" ]; then
      status="$(console status || true)"
      if [[ "$status" =~ ^round\ [0-9]+\ \(lobby\) ]]; then
        say "No round has begun."
        # Time to read the notice
        sleep 10
        return
      fi
      if [[ "$status" =~ \(0\ connected\) ]]; then
        if [ "$empty" -ge "$EMPTY_FOR" ]; then
          say "Nobody has been on for $((EMPTY_FOR / 60)) minutes."
          return
        fi
        empty=$((empty + 30))
      else
        empty=0
      fi
    fi
    sleep "$LOOK_EVERY"
    looked=$((looked + LOOK_EVERY))
  done
  say "The round is over."
}

# The second half, in the background. $1 is the commit that was installed, $2 "now" to not wait
apply() {
  local before="$1"
  rm -f "$INSTALLING"
  if [ "${2:-}" = now ]; then
    console say "The server is being updated now. It will be down for a few minutes." >/dev/null || true
    sleep 5
  else
    trap 'console announceupdate cancel >/dev/null || true; say "Called off."; exit 0' TERM INT
    tell_players
    say "The players have been told. Waiting for the round to end."
    wait_for_round_end
  fi
  trap '' TERM INT
  trap 'rm -f "$INSTALLING"' EXIT
  touch "$INSTALLING"
  # They may have been changed during the wait
  settings_from_service
  if install_game; then
    good "The update is installed and the game is up: $(git_in log -1 --format='%h %s')"
    return
  fi
  warn "The new version didn't start. Putting $before back."
  git_in reset -q --keep "$before"
  if install_game; then
    warn "The version from before the update is running again. The update wasn't installed."
    exit 1
  fi
  die "That one didn't start either. See 'sudo vmstation logs'."
}

# The commit that is installed, found by fetch()
OLD=""
# Downloads and builds in the checkout, where the running server isn't touched
fetch() {
  local branch repo
  branch="$(git_in branch --show-current)"
  repo="$(setting GIT_REPO)"
  say "Looking for a new version in $repo ($branch)"
  git_in remote set-url origin "$repo"
  # It fails where a password would be asked for
  as_admin env GIT_TERMINAL_PROMPT=0 git -C "$CHECKOUT" fetch -q --prune origin || die "The repository can't be reached. Is VMSTATION_GIT_REPO right, and can $ADMIN_USER read it?"
  git_in rev-parse -q --verify "origin/$branch" >/dev/null || die "There is no branch '$branch' in $repo. Choose another: sudo bash $WIZARD --steps code"
  # What is installed, when install-service.sh said so; else what the checkout held
  OLD="$(cat "$INSTALLED/VERSION" 2>/dev/null || true)"
  if [ "$OLD" = "$(git_in rev-parse "origin/$branch")" ]; then
    good "The server has the newest version already."
    exit 0
  fi
  local here
  here="$(git_in rev-parse HEAD)"
  git_in cat-file -e "${OLD:-none}^{commit}" 2>/dev/null || OLD="$here"
  git_in -c advice.diverging=false merge -q --ff-only "origin/$branch" || die "The checkout has commits of its own that origin/$branch doesn't, so it can't be brought up to date by itself. Merge them in $CHECKOUT first."
  say "New:"
  whats_new "$OLD" HEAD
  local log="/var/log/vmstation-update-build.log"
  say "Trying to build it. The running server isn't touched..."
  # Behind the game in line for the processor and the disk
  # shellcheck disable=SC2016 # the inner shell expands it
  if ! as_admin nice -n 19 ionice -c 3 bash -c 'cd "$1" && npm ci --no-audit --no-fund && bash build/build.sh' _ "$CHECKOUT" > "$log" 2>&1; then
    git_in reset -q --keep "$here"
    tail -n 30 "$log" >&2
    die "The new version doesn't build, so it wasn't installed. The whole of it is in $log."
  fi
}

# Shows what the second half says, until it ends. $1 is the commit that should be installed then
follow() {
  local log
  journalctl --unit="$UNIT" --since=-5s --no-tail --follow --output=cat &
  log=$!
  trap 'kill "$log" 2>/dev/null; say; say "The update goes on without this window. Look at it with: journalctl -fu $UNIT"; exit 0' INT
  while systemctl is-active --quiet "$UNIT"; do sleep 2; done
  sleep 1
  kill "$log" 2>/dev/null || true
  [ "$(cat "$INSTALLED/VERSION" 2>/dev/null)" = "$1" ] || exit 1
}

update() {
  local when="${1:-}"
  if systemctl is-active --quiet "$UNIT"; then
    say "An update is waiting or being installed already. Look at it with: journalctl -fu $UNIT"
    say "To call it off: sudo $SELF --cancel"
    exit 1
  fi
  check_server
  fetch
  if ! systemctl is-active --quiet vmstation; then
    say "The game isn't running, so there is no round to wait for."
    when=now
  elif [ "$when" != now ]; then
    say "It will be installed when the round ends."
    say "You can close this window, or press Ctrl+C. To call the update off: sudo $SELF --cancel"
  fi
  local new
  new="$(git_in rev-parse HEAD)"
  # Called off, the script alone gets the signal, and has time to tell the players
  systemd-run --quiet --unit="$UNIT" --collect --property=KillMode=mixed --description="/vm/station update" --setenv=VMSTATION_PREFIX="$INSTALLED" --setenv=LOOK_EVERY="$LOOK_EVERY" --setenv=EMPTY_FOR="$EMPTY_FOR" \
    /bin/bash "$CHECKOUT/build/update-server.sh" --apply "$OLD" "$when"
  follow "$new"
}

cancel() {
  systemctl is-active --quiet "$UNIT" || { say "No update is waiting."; exit 0; }
  [ ! -e "$INSTALLING" ] || { warn "The update is being installed. It is too late to call it off."; exit 1; }
  systemctl stop "$UNIT"
  good "Called off. The version that was downloaded is installed the next time this is run."
}

case "${1:-}" in
  -h|--help)
    sed -n '2,/^set /{/^set /d;s/^# \{0,1\}//;p}' "$SELF"
    exit
    ;;
esac
if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root: sudo $SELF" >&2
  exit 1
fi
# sudo may leave out the folders of the system's tools, and the caller's folder may be closed to vmserver
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
cd /
case "${1:-}" in
  "") update ;;
  --now) update now ;;
  --cancel) cancel ;;
  --apply) apply "$2" "${3:-}" ;;
  *) echo "usage: update-server.sh [--now | --cancel]" >&2; exit 2 ;;
esac
exit
