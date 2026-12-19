#!/usr/bin/env bash
# Takes away what build/install/installation-wizard.sh set up: the game, its service, website, certificate, database
# and settings.
#
#   sudo ~vmserver/vmstation/build/uninstall.sh               look, ask, keep a backup and uninstall
#   sudo ~vmserver/vmstation/build/uninstall.sh --no-backup   the same without the backup
#
# It says what it found and asks before it deletes anything. The backup goes to /root: the settings, what the server
# remembers between rounds, its logs and the database. Asked about one by one, and kept unless you say otherwise: the
# software (Node.js, nginx, certbot, MariaDB), the swap space and the vmserver account.
#
# Left alone: Debian's own updates, the firewall with its rules for SSH, the DNS records, and whatever on this machine
# isn't the game's. It can be run again if something stopped it, and also removes a game that was installed with
# build/install/install-service.sh alone.
set -Eeuo pipefail

SELF="$(readlink -f "$0")"
WIZARD="$(dirname "$SELF")/install/installation-wizard.sh"
if [ ! -f "$WIZARD" ]; then
  echo "install/installation-wizard.sh isn't beside this script: the checkout isn't whole. Download the game again first." >&2
  exit 1
fi
# The places, and the tools to work with them: setting(), ask(), yes(), git_in() and the rest
# shellcheck source=install/installation-wizard.sh
source "$WIZARD"

SWAP_SETTINGS="/etc/sysctl.d/90-vmstation.conf"
NGINX_LINK="/etc/nginx/sites-enabled/vmstation"
# What to do, found out by look() and plan()
BACKUP=1
DATABASE="" DATABASE_USER=""
DELETE_CHECKOUT="" DELETE_SOFTWARE="" DELETE_SWAP="" DELETE_ACCOUNT=""
KEPT=()

# ---- what is there ----
# The game's folder, as its service says: the one it was installed to may not be the usual one
find_game() {
  local folder
  if [ -f "$SERVICE_FILE" ]; then
    folder="$(sed -n 's/^WorkingDirectory=//p' "$SERVICE_FILE" | head -n 1)"
    [ -z "$folder" ] || INSTALLED="$folder"
  fi
}
is_game() {
  # An uninstall that was cut short may have left half of it
  if [ "$1" = /opt/vmstation ] && [ -d "$1" ]; then return 0; fi
  [ "$1" != / ] && [ -f "$1/build/run.sh" ] && [ -f "$1/server/src/index.ts" ]
}
# One setting as the server had it: the installed copy, or the checkout's if the game was never installed
game_setting() {
  local CHECKOUT="$CHECKOUT"
  if [ -f "$INSTALLED/.env" ]; then CHECKOUT="$INSTALLED"; fi
  setting "$1"
}
sql() { mariadb --batch --skip-column-names -e "$1"; }
# The game's database, if it is on this machine and holds nothing else
find_database() {
  local name user others
  case "$(game_setting DB_ENABLED) $(game_setting DB_HOST)" in
    "true 127.0.0.1"|"true localhost") ;;
    true*) KEPT+=("The database is on $(game_setting DB_HOST) and not on this machine: it was left alone."); return 0 ;;
    *) return 0 ;;
  esac
  command -v mariadb >/dev/null || return 0
  systemctl is-active --quiet mariadb || systemctl start mariadb || die "MariaDB doesn't start, so the game's database can't be saved or deleted. Nothing was changed."
  name="$(game_setting DB_NAME)"
  user="$(game_setting DB_USER)"
  if ! [[ "$name" =~ ^[A-Za-z0-9_]{1,64}$ ]]; then return 0; fi
  if [ -n "$(sql "SELECT 1 FROM information_schema.schemata WHERE schema_name = '$name'")" ]; then
    # shellcheck disable=SC1003 # LIKE's escape for the underscore
    others="$(sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$name' AND table_name NOT LIKE 'SS13\\_%'")"
    if [ "$others" != 0 ]; then
      KEPT+=("The database '$name' holds $others tables that aren't the game's: it was left alone.")
      return 0
    fi
    DATABASE="$name"
  fi
  if [[ "$user" =~ ^[A-Za-z0-9_]{1,32}$ ]] && [[ ! "$user" =~ ^(root|mysql)$ ]]; then DATABASE_USER="$user"; fi
}
# nginx's other sites. Debian's welcome page isn't one
other_sites() {
  find /etc/nginx/sites-enabled /etc/nginx/conf.d -mindepth 1 ! -name vmstation ! -name default 2>/dev/null | head -n 1
}
# A certificate that another program or site uses as well stays
certificate_used_elsewhere() {
  [ -n "$(grep -rlsF "/etc/letsencrypt/live/$DOMAIN/" /etc/nginx /etc/apache2 /etc/postfix /etc/dovecot /etc/haproxy | grep -vxF -e "$SITE" -e "$NGINX_LINK")" ]
}
found() { printf '  - %s\n' "$1"; FOUND=1; }
FOUND=""
look() {
  say "This is on the machine, and will be deleted:"
  if [ -f "$SERVICE_FILE" ]; then found "The vmstation service, with the 'vmstation' command"; fi
  if is_game "$INSTALLED"; then found "The game in $INSTALLED, with its settings, saved characters and logs"; fi
  if [ -n "$DATABASE" ]; then found "The database '$DATABASE', with the players, bans, notes and statistics"; fi
  if [ -d "$CHECKOUT/.git" ]; then found "The git checkout in $CHECKOUT"; fi
  if [ -f "$CHECKOUT/BUILD" ]; then found "The game's download in $CHECKOUT, with the build before it"; fi
  if [ -e "$SITE" ] || [ -L "$NGINX_LINK" ]; then found "The website in nginx${DOMAIN:+ ($DOMAIN)}"; fi
  if [ -n "$DOMAIN" ] && [ -f "$(certificate)" ]; then found "The certificate for $DOMAIN"; fi
  if id vmstation >/dev/null 2>&1; then found "The vmstation account, which the game runs as"; fi
  if [ -z "$FOUND" ] && [ ! -f "$ANSWERS" ] && [ ! -f "$SWAP_SETTINGS" ] && ! id "$ADMIN_USER" >/dev/null 2>&1; then
    say "  nothing. The game isn't installed here."
    exit 0
  fi
  [ -n "$FOUND" ] || say "  nothing. What is left of the installation is asked about next."
}

# ---- the questions ----
# Whether somebody could still log in and become root without vmserver
other_way_in() {
  [ ! -s /root/.ssh/authorized_keys ] || return 0
  [ "$(passwd -S root | cut -d' ' -f2)" != P ] || return 0
  [ -n "$(getent group sudo | cut -d: -f4 | tr , '\n' | grep -vxF "$ADMIN_USER")" ]
}
# A git checkout from before the game came as builds
git_in() { as_admin git -C "$CHECKOUT" "$@"; }
plan() {
  # A download holds nothing of anybody's: the settings in it are in the backup
  if [ -f "$CHECKOUT/BUILD" ]; then DELETE_CHECKOUT=1; fi
  if [ -d "$CHECKOUT/.git" ]; then
    DELETE_CHECKOUT=1
    local own
    # Changes that aren't in the repository it came from: they would be gone for good
    own="$({ git_in status --short && git_in log --format='  %h %s' --branches --not --remotes && git_in stash list; } 2>/dev/null || echo "  (git can't read it)")"
    if [ -n "$own" ]; then
      say
      warn "$CHECKOUT holds changes of your own:"
      head -n 15 <<< "$own"
      yes "Delete them too?" n || { DELETE_CHECKOUT=""; KEPT+=("$CHECKOUT was left as it was."); }
    fi
  fi
  say
  if [ -f /etc/apt/sources.list.d/nodesource.sources ] || installed nginx || installed certbot || installed mariadb-server; then
    say "Node.js, nginx, certbot and MariaDB may be used by something else. Those with another website, certificate or"
    say "database in them are kept in any case."
    if yes "Remove them too?" n; then DELETE_SOFTWARE=1; else KEPT+=("Node.js, nginx, certbot and MariaDB are still installed, as far as they were."); fi
  fi
  if [ -f "$SWAP_SETTINGS" ]; then
    if yes "Remove the swap space that the wizard set up?" n; then DELETE_SWAP=1; else KEPT+=("The swap space is still in use."); fi
  fi
  if id "$ADMIN_USER" >/dev/null 2>&1; then
    if [ "${SUDO_USER:-}" = "$ADMIN_USER" ] || pgrep -u "$ADMIN_USER" >/dev/null; then
      KEPT+=("The $ADMIN_USER account is logged in, so it was kept. To delete it, log in as someone else: deluser --remove-home $ADMIN_USER")
    elif ! other_way_in; then
      KEPT+=("The $ADMIN_USER account was kept: no other account here can log in and become root.")
    elif [ -d "$CHECKOUT/.git" ] && [ -z "$DELETE_CHECKOUT" ]; then
      KEPT+=("The $ADMIN_USER account was kept, because $CHECKOUT is in its home.")
    elif yes "Delete the $ADMIN_USER account, with everything in $ADMIN_HOME?" n; then
      DELETE_ACCOUNT=1
    else
      KEPT+=("The $ADMIN_USER account was kept.")
    fi
  fi
  say
  if [ -n "$BACKUP" ]; then
    say "A backup is made first, in /root."
  else
    warn "No backup is made. What the server knows about its players is gone for good."
  fi
  if systemctl is-active --quiet vmstation; then
    say "The game is running. This ends the round:"
    timeout 10 vmstation who 2>/dev/null || true
  fi
  yes "Uninstall the game?" n || { say "Nothing was changed."; exit 0; }
}

# ---- the work ----
stop_game() {
  if systemctl is-active --quiet "$UPDATE_UNIT"; then
    [ ! -e "$UPDATE_INSTALLING" ] || die "An update is being installed at the moment. Try again when it is done: journalctl -fu $UPDATE_UNIT"
    systemctl stop "$UPDATE_UNIT"
  fi
  if [ -f "$SERVICE_FILE" ]; then systemctl stop vmstation; fi
}
# Nothing is deleted before this has succeeded
back_up() {
  local file folder parts=()
  folder="$(mktemp -d /root/.vmstation-backup.XXXXXX)"
  # shellcheck disable=SC2064 # the folder is known now and not later
  trap "rm -rf '$folder'" EXIT
  local from="$INSTALLED" part
  is_game "$from" || from="$CHECKOUT"
  for part in .env .env.local server/data/runtime logs; do if [ -e "$from/$part" ]; then parts+=("$part"); fi; done
  if [ -n "$DATABASE" ]; then
    mariadb-dump --single-transaction "$DATABASE" > "$folder/database.sql" || no_backup "The database couldn't be saved."
  fi
  if [ ${#parts[@]} -eq 0 ] && [ ! -f "$folder/database.sql" ]; then
    rm -rf "$folder"
    return 0
  fi
  file="/root/vmstation-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
  say "Saving the settings, the characters, the logs and the database..."
  (umask 077 && tar -czf "$file" -C "$from" ${parts[@]+"${parts[@]}"} -C "$folder" $([ ! -f "$folder/database.sql" ] || echo database.sql)) || { rm -f "$file"; no_backup "The backup couldn't be written."; }
  rm -rf "$folder"
  good "The backup is $file ($(du -h "$file" | cut -f1))"
}
no_backup() {
  warn "$1 Is the disk full?"
  die "Nothing was deleted. Start the game again with 'sudo vmstation start', or uninstall without a backup: sudo $SELF --no-backup"
}

remove_website() {
  if [ -e "$SITE" ] || [ -L "$NGINX_LINK" ]; then
    rm -f "$NGINX_LINK" "$SITE"
    # It stays as it runs if what is left has a fault of its own
    if systemctl is-active --quiet nginx && nginx -t -q; then systemctl reload nginx; fi
    good "The website is gone from nginx."
  fi
  if [ -n "$DOMAIN" ] && [ -f "$(certificate)" ] && command -v certbot >/dev/null; then
    if certificate_used_elsewhere; then
      KEPT+=("The certificate for $DOMAIN was kept: another site or program here uses it.")
    else
      certbot delete --quiet --non-interactive --cert-name "$DOMAIN"
      good "The certificate for $DOMAIN is deleted."
    fi
  fi
  # Other certificates may be renewed through these
  if [ -f "$CF_CREDENTIALS" ] && ! grep -rqsF "$CF_CREDENTIALS" /etc/letsencrypt/renewal; then
    rm -f "$CF_CREDENTIALS"
    KEPT+=("Cloudflare still knows the API token that was used. Delete it at dash.cloudflare.com/profile/api-tokens")
  fi
  if [ -d "$WEBROOT" ] && ! grep -rqsF "$WEBROOT" /etc/letsencrypt/renewal; then rm -rf "$WEBROOT"; fi
  command -v ufw >/dev/null || return 0
  if [ -n "$(other_sites)" ]; then
    KEPT+=("The firewall still lets ports 80 and 443 through, for the other websites here.")
  else
    remove_website_rules
  fi
  if [[ "$(ufw status)" == "Status: active"* ]]; then KEPT+=("The firewall is still on, and lets SSH through."); fi
}

remove_database() {
  if [ -n "$DATABASE" ]; then
    sql "DROP DATABASE \`$DATABASE\`"
    good "The database '$DATABASE' is deleted."
  fi
  if [ -n "$DATABASE_USER" ]; then sql "DROP USER IF EXISTS '$DATABASE_USER'@'localhost'"; fi
}

remove_game() {
  local there=""
  if [ -f "$SERVICE_FILE" ] || is_game "$INSTALLED"; then there=1; fi
  if [ -f "$SERVICE_FILE" ]; then
    systemctl disable --quiet vmstation
    rm -f "$SERVICE_FILE"
    systemctl daemon-reload
    systemctl reset-failed vmstation 2>/dev/null || true
  fi
  if [ "$(readlink /usr/local/bin/vmstation || true)" = /usr/local/lib/vmstation/vmstation.mjs ]; then rm -f /usr/local/bin/vmstation; fi
  rm -rf /usr/local/lib/vmstation
  if is_game "$INSTALLED"; then rm -rf "$INSTALLED"; fi
  if id vmstation >/dev/null 2>&1; then userdel vmstation; fi
  # It stays behind while vmserver is in it
  if getent group vmstation >/dev/null; then groupdel vmstation; fi
  [ -z "$there" ] || good "The game and its service are gone."
}

remove_software() {
  local packages=() package
  if [ -z "$(other_sites)" ]; then packages+=(nginx nginx-common); else KEPT+=("nginx was kept: it has other sites."); fi
  if [ -z "$(find /etc/letsencrypt/renewal -name '*.conf' -print -quit 2>/dev/null)" ]; then
    packages+=(certbot python3-certbot-dns-cloudflare)
  else
    KEPT+=("certbot was kept: it looks after other certificates.")
  fi
  if command -v mariadb >/dev/null && installed mariadb-server; then
    if [ "$(sql "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')" || echo unknown)" = 0 ]; then
      packages+=(mariadb-server)
      KEPT+=("MariaDB leaves its own folder behind, /var/lib/mysql. No other database is in it.")
    else
      KEPT+=("MariaDB was kept: it has other databases.")
    fi
  fi
  if [ -f /etc/apt/sources.list.d/nodesource.sources ]; then packages+=(nodejs); fi
  local there=()
  for package in "${packages[@]}"; do if installed "$package"; then there+=("$package"); fi; done
  if [ ${#there[@]} -gt 0 ]; then
    note "Removing ${there[*]}..."
    apt_quiet purge --autoremove "${there[@]}"
  fi
  # The wizard's source of Node.js, and the setting that updates it from there
  rm -f /etc/apt/sources.list.d/nodesource.sources /etc/apt/keyrings/nodesource.asc /etc/apt/apt.conf.d/52vmstation
  good "The software is removed."
}

remove_swap() {
  local line device partition=""
  # The lines as use_swap() writes them, which the Debian installer's don't look like
  while read -r line; do
    device="${line%% *}"
    case "$device" in
      /swapfile) ;;
      UUID=*) device="$(blkid -U "${device#UUID=}" || true)"; partition="$device" ;;
    esac
    if [ -n "$device" ] && [[ $'\n'"$(swapon --noheadings --show=NAME)"$'\n' == *$'\n'"$device"$'\n'* ]]; then
      swapoff "$device" || { KEPT+=("The swap space is still in use: there isn't enough memory to do without it just now."); return 0; }
    fi
    sed -i "\\|^$line\$|d" /etc/fstab
    [ "$device" != /swapfile ] || rm -f /swapfile
  done < <(grep -E '^(/swapfile|UUID=[0-9a-fA-F-]+) none swap sw 0 0$' /etc/fstab)
  rm -f "$SWAP_SETTINGS"
  systemctl daemon-reload
  [ -z "$partition" ] || KEPT+=("The partition $partition was used for swap and is now unused. It wasn't deleted.")
  good "The swap space is gone."
}

remove_rest() {
  if [ -n "$DELETE_CHECKOUT" ]; then
    rm -rf "$CHECKOUT" "$CHECKOUT.previous" "$CHECKOUT.failed" "$ADMIN_HOME/.npm/_cacache"
    good "The game's download is deleted."
  fi
  if [ -n "$DELETE_ACCOUNT" ]; then
    userdel --remove "$ADMIN_USER" 2>/dev/null
    good "The $ADMIN_USER account is deleted."
  fi
  rm -f "$ANSWERS" "$BUILD_LOG" "$APT_LOG"
}

main() {
  case "${1:-}" in
    "") ;;
    --no-backup) BACKUP="" ;;
    -h|--help) sed -n '2,/^set /{/^set /d;s/^# \{0,1\}//;p}' "$SELF"; exit 0 ;;
    *) echo "usage: uninstall.sh [--no-backup]" >&2; exit 2 ;;
  esac
  if [ "$(id -u)" -ne 0 ]; then
    echo "Run this as root: sudo $SELF" >&2
    exit 1
  fi
  # sudo may leave out the folders of the system's tools, and this folder is about to go
  export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  cd /
  trap 'warn "This stopped before it was done. Run it again to go on: what is gone already is passed over."' ERR

  printf '%sUninstalling /vm/station%s\n' "$BOLD" "$PLAIN"
  load_answers
  find_game
  find_database
  look
  plan

  say
  stop_game
  [ -z "$BACKUP" ] || back_up
  remove_website
  remove_database
  remove_game
  [ -z "$DELETE_SOFTWARE" ] || remove_software
  [ -z "$DELETE_SWAP" ] || remove_swap
  local domain="$DOMAIN"
  remove_rest

  say
  printf '%s== Uninstalled ==%s\n' "$BOLD" "$PLAIN"
  [ -z "$domain" ] || KEPT+=("The DNS records for $domain $ALIASES still lead to this machine. Delete them where the domain is.")
  if [ ${#KEPT[@]} -gt 0 ]; then printf '  - %s\n' "${KEPT[@]}"; fi
}

# The whole file has been read by the time this runs, as it deletes itself
main "$@"
exit
