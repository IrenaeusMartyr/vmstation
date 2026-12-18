#!/usr/bin/env bash
# Sets up a Debian 13 machine as a /vm/station server, and updates one later.
#
# On a new machine, as root. The file is all it needs; it downloads the rest, the build that .github/workflows/build.yml
# publishes for a branch (the release build-<branch> of the repository):
#
#   bash installation-wizard.sh
#
# On a machine it has set up before:
#
#   sudo ~vmserver/vmstation/build/install/installation-wizard.sh            choose the steps from a list
#   sudo ~vmserver/vmstation/build/install/installation-wizard.sh --game     download and install the newest version
#   sudo ~vmserver/vmstation/build/install/installation-wizard.sh --deps     Debian's packages, Node.js and the npm packages
#
# Every step can be run again: it keeps what is there and changes what is out of date. Two accounts come out of it.
# vmserver is yours: it logs in, may use sudo and owns the downloaded game. vmstation runs the game, can't log in and
# can't change the game's code (build/install/install-service.sh).
#
# build/install/update-server.sh is the way to update a server with people on it: it waits for the round to end.
# build/uninstall.sh takes away again what this has set up.
#
# From the environment: REPO (the GitHub repository it suggests), BRANCH (the branch whose build it suggests), NODE_MAJOR (the Node.js release line), ACME_SERVER (another
# certificate authority, such as Let's Encrypt's staging server for a rehearsal).
set -Eeuo pipefail

ADMIN_USER="vmserver"
ADMIN_HOME="/home/$ADMIN_USER"
CHECKOUT="$ADMIN_HOME/vmstation"
INSTALLED="${VMSTATION_PREFIX:-/opt/vmstation}"
DEFAULT_REPO="https://github.com/IrenaeusMartyr/vmstation"
DEFAULT_BRANCH="main"
NODE_MAJOR="${NODE_MAJOR:-26}"
NODE_OLDEST=26
SERVICE_FILE="/etc/systemd/system/vmstation.service"
# An update that is waiting for the round's end, and the file that is there while it replaces the game
UPDATE_UNIT="vmstation-update"
UPDATE_INSTALLING="/run/vmstation-update.installing"
BUILD_LOG="/var/log/vmstation-update-build.log"
ANSWERS="/etc/vmstation-wizard.conf"
SITE="/etc/nginx/sites-available/vmstation"
WEBROOT="/var/www/letsencrypt"
CF_CREDENTIALS="/etc/letsencrypt/cloudflare.ini"
CF_API="${CF_API:-https://api.cloudflare.com/client/v4}"
# https://www.cloudflare.com/ips/, for when that page can't be reached
CF_RANGES="173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 108.162.192.0/18 190.93.240.0/20
188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22
2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32"

# In the order they run
STEPS=(system updates swap user firewall node code settings database dns https service)
declare -A TITLE=(
  [system]="Bring Debian up to date"
  [updates]="Install Debian's updates by itself every day"
  [swap]="Swap space, if there is none"
  [user]="The $ADMIN_USER account, with sudo"
  [firewall]="Firewall: only SSH and the website"
  [node]="Node.js, installed or updated"
  [code]="Download the game's build, or its newest one"
  [settings]="Settings (.env.local): name, Discord sign-in, VPN detection, admins"
  [database]="MariaDB database"
  [dns]="DNS records, for Cloudflare or any other host"
  [https]="Website: nginx and a Let's Encrypt certificate"
  [service]="Install the game and run it as a service"
)
declare -A CHOSEN=()

# The answers kept between runs
DOMAIN=""
ALIASES=""
CLOUDFLARE=""

CURRENT=""
REPLY_TEXT=""

# ---- talking ----
if [ -t 1 ]; then
  BOLD=$'\e[1m' DIM=$'\e[2m' RED=$'\e[31m' GREEN=$'\e[32m' YELLOW=$'\e[33m' PLAIN=$'\e[0m'
else
  BOLD="" DIM="" RED="" GREEN="" YELLOW="" PLAIN=""
fi
say() { printf '%s\n' "$*"; }
note() { printf '%s%s%s\n' "$DIM" "$*" "$PLAIN"; }
good() { printf '%s%s%s\n' "$GREEN" "$*" "$PLAIN"; }
warn() { printf '%s%s%s\n' "$YELLOW" "$*" "$PLAIN" >&2; }
die() {
  printf '%s%s%s\n' "$RED" "$*" "$PLAIN" >&2
  stopped
  exit 1
}
stopped() {
  if [ -z "$CURRENT" ] || [ "$BASH_SUBSHELL" -gt 0 ]; then return 0; fi
  printf '\nThe step "%s" did not finish. The steps before it are done. To carry on from here:\n' "${TITLE[$CURRENT]}" >&2
  local left="" step found=""
  for step in "${STEPS[@]}"; do
    [ "$step" = "$CURRENT" ] && found=1
    [ -n "$found" ] && [ -n "${CHOSEN[$step]:-}" ] && left+="${left:+,}$step"
  done
  printf '  sudo bash %s --steps %s\n' "$(script_path)" "$left" >&2
  CURRENT=""
}
script_path() { [ -f "$0" ] && readlink -f "$0" || echo installation-wizard.sh; }

# ask VARIABLE "question" [default] [regular expression the answer must match]
ask() {
  local answer default="${3:-}"
  while true; do
    read -rp "$2${default:+ [$default]}: " answer || die "No answer."
    answer="${answer:-$default}"
    if [ -z "${4:-}" ] || [[ "$answer" =~ $4 ]]; then break; fi
    say "  That doesn't look right. Try again."
  done
  printf -v "$1" '%s' "$answer"
}
# yes "question" [y|n]: whether the answer is yes
yes() {
  local answer hint="y/N"
  [ "${2:-n}" = y ] && hint="Y/n"
  while true; do
    read -rp "$1 [$hint]: " answer || die "No answer."
    case "${answer:-${2:-n}}" in
      [Yy]|[Yy]es) return 0 ;;
      [Nn]|[Nn]o) return 1 ;;
    esac
  done
}

# ---- small tools ----
as_admin() { runuser -u "$ADMIN_USER" -- env HOME="$ADMIN_HOME" USER="$ADMIN_USER" LOGNAME="$ADMIN_USER" "$@"; }
APT_LOG="/var/log/vmstation-wizard-apt.log"
apt_quiet() {
  if ! apt-get -y -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@" >> "$APT_LOG" 2>&1; then
    tail -n 25 "$APT_LOG" >&2
    die "apt-get $1 failed. The whole of it is in $APT_LOG."
  fi
}
export DEBIAN_FRONTEND=noninteractive
APT_FRESH=""
apt_refresh() {
  [ -n "$APT_FRESH" ] || apt_quiet update
  APT_FRESH=1
}
installed() { [ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null)" = installed ]; }
need() {
  local missing=() package
  for package in "$@"; do installed "$package" || missing+=("$package"); done
  [ ${#missing[@]} -gt 0 ] || return 0
  apt_refresh
  note "Installing ${missing[*]}..."
  apt_quiet install "${missing[@]}"
}
has_ipv6() { [ -s /proc/net/if_inet6 ]; }

# One setting, as the game reads it: .env, then .env.local over it
setting() {
  python3 - "$CHECKOUT/.env" "$CHECKOUT/.env.local" "VMSTATION_$1" <<'PY'
import os, re, sys
value = ""
for path in sys.argv[1:3]:
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$", line)
            if m and m.group(1) == sys.argv[3]:
                value = m.group(2)
                if len(value) > 1 and value[0] == value[-1] and value[0] in "'\"`":
                    value = value[1:-1]
print(value)
PY
}
# KEY=value lines on standard input go into .env.local
change_settings() {
  as_admin python3 "$CHECKOUT/tools/setup_env.py" --stdin
  settings_to_service
}
# The service reads its own copy, which the hosting guide says to edit. An edit made there since is the newer one
settings_from_service() {
  local theirs="$INSTALLED/.env.local" ours="$CHECKOUT/.env.local"
  [ -f "$theirs" ] || return 0
  if [ -f "$ours" ] && { cmp -s "$theirs" "$ours" || [ "$ours" -nt "$theirs" ]; }; then return 0; fi
  install -m 0600 -o "$ADMIN_USER" -g "$ADMIN_USER" "$theirs" "$ours"
  note "Took the settings from $theirs, which were the newest."
}
settings_to_service() {
  if [ -n "${CHOSEN[service]:-}" ] || [ ! -f "$INSTALLED/.env.local" ]; then return 0; fi
  install -m 0640 -o root -g vmstation "$CHECKOUT/.env.local" "$INSTALLED/.env.local"
  SETTINGS_CHANGED=1
}
SETTINGS_CHANGED=""

need_code() { [ -f "$CHECKOUT/build/install/install-service.sh" ] || die "The game isn't in $CHECKOUT yet. Run the 'code' step first."; }
need_admin_user() { id "$ADMIN_USER" >/dev/null 2>&1 || die "There is no $ADMIN_USER account yet. Run the 'user' step first."; }

load_answers() {
  [ -f "$ANSWERS" ] || return 0
  local key value
  while IFS='=' read -r key value; do
    case "$key" in DOMAIN|ALIASES|CLOUDFLARE) printf -v "$key" '%s' "$value" ;; esac
  done < "$ANSWERS"
}
save_answers() {
  printf '%s\n' "# What build/install/installation-wizard.sh was told" "DOMAIN=$DOMAIN" "ALIASES=$ALIASES" "CLOUDFLARE=$CLOUDFLARE" > "$ANSWERS"
  chmod 0644 "$ANSWERS"
}

NAME='([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]'
# The address, asked once, by the first step that needs it
ASKED_ADDRESS=""
ask_address() {
  [ -z "$ASKED_ADDRESS" ] || return 0
  ASKED_ADDRESS=1
  local before="$DOMAIN/$ALIASES/$CLOUDFLARE" step depend=()
  for step in settings firewall dns https service; do
    if is_done "$step" && [ -z "${CHOSEN[$step]:-}" ]; then depend+=("$step"); fi
  done
  say "The address players will open, such as ss13.example.org. The name has to be yours: buy one from any registrar."
  ask DOMAIN "Address, without https:// (empty if you have none yet)" "$DOMAIN" "^($NAME)?$"
  if [ -n "$DOMAIN" ]; then
    say "Other names that should lead there, with spaces between them (example.org for a game at www.example.org)."
    ask ALIASES "Other names (- for none)" "${ALIASES:--}" "^(-|$NAME( $NAME)*)$"
    [ "$ALIASES" = - ] && ALIASES=""
    say "Cloudflare's proxy (free) hides this machine's address and takes the DDoS attacks."
    if yes "Is the domain on Cloudflare, with its proxy in front?" "${CLOUDFLARE:-y}"; then CLOUDFLARE=y; else CLOUDFLARE=n; fi
  else
    ALIASES="" CLOUDFLARE=""
    warn "Without an address only this machine can sign in to the game. Run the settings, dns and https steps again once you have one."
  fi
  save_answers
  if [ "$before" = // ] || [ "$before" = "$DOMAIN/$ALIASES/$CLOUDFLARE" ]; then return 0; fi
  for step in ${depend[@]+"${depend[@]}"}; do warn "The address changed, so run this step again too: ${TITLE[$step]}"; done
}

# This machine's public address: its own, or the one a NAT gives it. $1 is 4 or 6
public_address() {
  local address
  if [ "$1" = 6 ]; then
    address="$(ip -6 route get 2606:4700:4700::1111 2>/dev/null | grep -oP ' src \K\S+' || true)"
  else
    address="$(ip -4 route get 1.1.1.1 2>/dev/null | grep -oP ' src \K\S+' || true)"
  fi
  if [ -n "$address" ] && python3 -c 'import ipaddress, sys; sys.exit(not ipaddress.ip_address(sys.argv[1]).is_global)' "$address"; then
    echo "$address"
    return
  fi
  [ -n "$address" ] || return 0
  curl -"$1" -fsS -m 10 https://www.cloudflare.com/cdn-cgi/trace 2>/dev/null | sed -n 's/^ip=//p' || true
}
# What the world's DNS says, past this machine's cache. $1 the name, $2 A or AAAA
lookup() {
  curl -fsS -m 10 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$1&type=$2" 2>/dev/null |
    python3 -c 'import json, sys
kind = {"A": 1, "AAAA": 28}[sys.argv[1]]
print(" ".join(a["data"] for a in json.load(sys.stdin).get("Answer", []) if a["type"] == kind))' "$2" 2>/dev/null || true
}
cloudflare_ranges() {
  local v4 v6
  if v4="$(curl -fsS -m 10 https://www.cloudflare.com/ips-v4 2>/dev/null)" && v6="$(curl -fsS -m 10 https://www.cloudflare.com/ips-v6 2>/dev/null)" &&
    printf '%s\n%s\n' "$v4" "$v6" | python3 -c 'import ipaddress, sys
nets = [ipaddress.ip_network(x) for x in sys.stdin.read().split()]
sys.exit(len(nets) < 10)' 2>/dev/null; then
    printf '%s\n%s\n' "$v4" "$v6"
  else
    tr ' ' '\n' <<< "$CF_RANGES"
  fi
}

# ---- the steps ----
step_system() {
  apt_refresh
  note "Updating every package. This can take a few minutes..."
  apt_quiet full-upgrade
  apt_quiet autoremove --purge
  need sudo curl ca-certificates rsync python3 openssl iproute2 systemd-timesyncd
  timedatectl set-ntp true 2>/dev/null || true
  local zone
  zone="$(timedatectl show -p Timezone --value)"
  say "The machine's time zone is $zone. The logs and the nightly updates go by it."
  while true; do
    ask REPLY_TEXT "Time zone, such as Europe/London" "$zone"
    [ "$REPLY_TEXT" = "$zone" ] && break
    timedatectl set-timezone "$REPLY_TEXT" && break
  done
}

step_updates() {
  need unattended-upgrades
  cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
  # On top of Debian's 50unattended-upgrades, which covers Debian itself and its security updates
  cat > /etc/apt/apt.conf.d/52vmstation <<'EOF'
Unattended-Upgrade::Origins-Pattern {
  "origin=Debian,codename=${distro_codename}-updates";
  "site=deb.nodesource.com";
};
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
Unattended-Upgrade::Automatic-Reboot "false";
EOF
  systemctl enable --now apt-daily.timer apt-daily-upgrade.timer unattended-upgrades.service
  unattended-upgrade --dry-run >/dev/null
  good "Debian updates itself every day. What it did is in /var/log/unattended-upgrades."
}

step_swap() {
  need util-linux fdisk
  if [ -n "$(swapon --noheadings --show=NAME)" ]; then
    good "There is swap already:"
    swapon --show
    return
  fi
  if systemd-detect-virt --container --quiet; then
    warn "This machine is a container: its host decides about swap. Nothing to do here."
    return
  fi
  local unused
  unused="$(blkid -t TYPE=swap -o device | head -n 1 || true)"
  if [ -n "$unused" ] && yes "$unused is a swap partition that isn't in use. Use it?" y; then
    use_swap "UUID=$(blkid -s UUID -o value "$unused")" "$unused"
    return
  fi
  local memory default=2
  memory="$(awk '/^MemTotal/ { print int($2 / 1024 / 1024 + 0.5) }' /proc/meminfo)"
  [ "$memory" -lt 4 ] && default=4
  say "There is no swap. With it, running out of memory slows the machine down for a moment; without it, the game is killed."
  ask REPLY_TEXT "Size in GB (this machine has ${memory} GB of memory)" "$default" '^[1-9][0-9]?$'
  local size="$REPLY_TEXT" gap
  gap="$(unpartitioned "$size")"
  if [ -n "$gap" ]; then
    local disk start
    read -r disk start <<< "$gap"
    say "$disk has $size GB or more that belongs to no partition."
    if yes "Make a swap partition there? The existing partitions aren't touched" y; then
      swap_partition "$disk" "$start" "$size"
      return
    fi
  else
    note "No disk has $size GB outside its partitions, so the swap goes in a file. It works the same."
  fi
  local free
  free="$(df --output=avail -BG / | tail -n 1 | tr -dc 0-9)"
  [ "$free" -ge $((size + 4)) ] || die "Only $free GB is free on the disk: too little for $size GB of swap and the game. Choose a smaller size or a bigger disk."
  [ ! -e /swapfile ] || die "There is a /swapfile already that isn't in use. Look at it, then delete it or switch it on."
  if [ "$(stat -f -c %T /)" = btrfs ]; then
    need btrfs-progs
    btrfs filesystem mkswapfile --size "${size}g" /swapfile
  else
    (umask 077 && fallocate -l "${size}G" /swapfile)
    mkswap /swapfile >/dev/null
  fi
  use_swap /swapfile /swapfile
}
# The first disk with $1 GB outside its partitions, and the sector that starts at
unpartitioned() {
  local disk
  while read -r disk; do
    # A disk without a partition table may be in use as a whole: it is left alone
    [ -n "$(blkid -p -s PTTYPE -o value "$disk" 2>/dev/null)" ] || continue
    # Start, end, sectors, bytes
    sfdisk -F --bytes "$disk" 2>/dev/null | awk -v want=$(($1 * 1024 * 1024 * 1024 + 16777216)) -v disk="$disk" '
      $1 ~ /^[0-9]+$/ && $4 >= want && !found { print disk, int(($1 + 2047) / 2048) * 2048; found = 1 }' | grep . && return 0
  done < <(lsblk -dnpo NAME,TYPE,RO,RM | awk '$2 == "disk" && $3 == 0 && $4 == 0 { print $1 }')
  return 0
}
swap_partition() {
  local disk="$1" start="$2" size="$3" before partition sector
  sector="$(blockdev --getss "$disk")"
  # sfdisk counts in the disk's sectors, and the start was rounded for 512 byte ones: still aligned for larger
  local backup
  backup="/root/partitions-$(basename "$disk")-$(date +%Y%m%d%H%M%S).txt"
  sfdisk -d "$disk" > "$backup"
  note "The old partition table is kept in $backup"
  before="$(lsblk -lnpo NAME "$disk")"
  printf 'start=%s, size=%s, type=swap\n' "$start" $((size * 1024 * 1024 * 1024 / sector)) | sfdisk --append --no-reread --force --quiet "$disk"
  partx --update "$disk"
  udevadm settle
  partition="$(lsblk -lnpo NAME "$disk" | grep -vxF "$before" | head -n 1)"
  [ -b "$partition" ] || die "The partition was made, but the system doesn't see it yet. Restart the machine and run this step again."
  mkswap -L vmstation "$partition" >/dev/null
  udevadm settle
  use_swap "UUID=$(blkid -s UUID -o value "$partition")" "$partition"
}
use_swap() {
  grep -qF "$1 " /etc/fstab || printf '%s none swap sw 0 0\n' "$1" >> /etc/fstab
  systemctl daemon-reload
  # Only when memory runs short: a game that has been swapped out stutters
  echo 'vm.swappiness = 10' > /etc/sysctl.d/90-vmstation.conf
  sysctl -q -p /etc/sysctl.d/90-vmstation.conf
  swapon "$2"
  good "Swap is on:"
  swapon --show
}

step_user() {
  need sudo adduser passwd
  if id "$ADMIN_USER" >/dev/null 2>&1; then
    good "The $ADMIN_USER account exists."
  else
    adduser --disabled-password --comment "/vm/station" "$ADMIN_USER"
  fi
  adduser "$ADMIN_USER" sudo
  if [ "$(passwd -S "$ADMIN_USER" | cut -d' ' -f2)" != P ]; then
    say "Choose a password for $ADMIN_USER. sudo asks for it."
    until passwd "$ADMIN_USER"; do say "Try again."; done
  fi
  local keys=/root/.ssh/authorized_keys theirs="$ADMIN_HOME/.ssh/authorized_keys"
  if [ -s "$keys" ] && [ ! -s "$theirs" ] && yes "Let the SSH keys that open root's account open $ADMIN_USER's too?" y; then
    install -d -m 0700 -o "$ADMIN_USER" -g "$ADMIN_USER" "$ADMIN_HOME/.ssh"
    install -m 0600 -o "$ADMIN_USER" -g "$ADMIN_USER" "$keys" "$theirs"
  fi
}

remove_website_rules() {
  local rule
  while rule="$(ufw status numbered | grep -F '# vmstation website' | tail -n 1 | grep -oP '^\[\s*\K[0-9]+')"; do ufw --force delete "$rule" >/dev/null; done
}
step_firewall() {
  need ufw curl python3
  local port ports=()
  mapfile -t ports < <({ sshd -T 2>/dev/null | awk '$1 == "port" { print $2 }'; awk '{ print $4 }' <<< "${SSH_CONNECTION:-}"; } | grep -xE '[0-9]+' | sort -u)
  [ ${#ports[@]} -gt 0 ] || ports=(22)
  for port in "${ports[@]}"; do ufw allow "$port/tcp" comment SSH; done
  # The website's rules, made afresh: the choice and Cloudflare's addresses both change
  remove_website_rules
  if [ "$CLOUDFLARE" = y ]; then
    say "With Cloudflare in front, the website can be closed to everyone else, so nobody can attack this machine around it."
    if yes "Let only Cloudflare reach the website?" y; then
      local range
      for range in $(cloudflare_ranges); do ufw allow proto tcp from "$range" to any port 80,443 comment 'vmstation website' >/dev/null; done
    else
      ufw allow 80,443/tcp comment 'vmstation website'
    fi
  else
    ufw allow 80,443/tcp comment 'vmstation website'
  fi
  ufw default deny incoming
  ufw default allow outgoing
  ufw --force enable
  ufw status
  note "The game's own port stays closed. If your host has a firewall of its own, let ports ${ports[*]}, 80 and 443 through there too."
}

node_major() { node -v 2>/dev/null | grep -oP '^v\K[0-9]+' || echo 0; }
step_node() {
  need curl ca-certificates
  # Debian 13 has Node.js 20, which the game is too new for
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key -o /etc/apt/keyrings/nodesource.asc
  chmod 0644 /etc/apt/keyrings/nodesource.asc
  cat > /etc/apt/sources.list.d/nodesource.sources <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_$NODE_MAJOR.x
Suites: nodistro
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/nodesource.asc
EOF
  APT_FRESH=""
  apt_refresh
  note "Installing Node.js..."
  apt_quiet install nodejs
  hash -r
  [ "$(node_major)" -ge "$NODE_OLDEST" ] || die "Node.js is $(node -v 2>/dev/null || echo missing), and the game needs $NODE_OLDEST or newer. Is another copy in the way? ($(command -v node || true))"
  good "Node.js $(node -v) with npm $(npm -v)"
}

# ---- the game's builds ----
# owner/name of a GitHub repository, from its address (https://github.com/owner/name, with .git or without, or
# git@github.com:owner/name.git) or owner/name itself
github_slug() {
  local slug="$1"
  slug="${slug%/}"
  slug="${slug%.git}"
  slug="${slug#https://github.com/}"
  slug="${slug#http://github.com/}"
  slug="${slug#git@github.com:}"
  [[ "$slug" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || return 1
  printf '%s\n' "$slug"
}
# Where .github/workflows/build.yml publishes a branch's build
build_url() { printf 'https://github.com/%s/releases/download/build-%s/vmstation-%s.tar.gz\n' "$1" "$2" "$2"; }
# What a build says about itself: build_info <folder> <branch|commit|built>
build_info() { sed -n "s/^$2=//p" "$1/BUILD" 2>/dev/null | head -n 1; }

# The download, unpacked: a folder beside the checkout with the build in vmstation/ in it
DOWNLOADED=""
# download_build <repository> <branch>: the newest build of the branch, checked against its checksum. Returns 1 if
# there is none to download
download_build() {
  local slug url dir expected actual
  DOWNLOADED=""
  slug="$(github_slug "$1")" || die "'$1' isn't a GitHub repository (https://github.com/owner/name)."
  url="$(build_url "$slug" "$2")"
  dir="$(as_admin mktemp -d "$ADMIN_HOME/.vmstation-download.XXXXXX")"
  say "Downloading $url"
  if ! as_admin curl -fsSL --retry 3 -o "$dir/build.tar.gz" "$url" || ! as_admin curl -fsSL --retry 3 -o "$dir/build.tar.gz.sha256" "$url.sha256"; then
    rm -rf "$dir"
    return 1
  fi
  expected="$(cut -d ' ' -f 1 "$dir/build.tar.gz.sha256")"
  actual="$(sha256sum "$dir/build.tar.gz" | cut -d ' ' -f 1)"
  if [ "$expected" != "$actual" ]; then
    rm -rf "$dir"
    die "The download is damaged: its checksum doesn't match. Try again."
  fi
  # Unpacked by vmserver, never root, into a folder of its own
  as_admin tar -xzf "$dir/build.tar.gz" -C "$dir" --no-same-owner
  rm -f "$dir/build.tar.gz" "$dir/build.tar.gz.sha256"
  if [ ! -f "$dir/vmstation/BUILD" ] || [ ! -f "$dir/vmstation/build/install/install-service.sh" ]; then
    rm -rf "$dir"
    die "That download isn't a build of the game."
  fi
  DOWNLOADED="$dir"
}
# Puts the downloaded build where the checkout is, with this machine's settings. The build before it is kept as
# vmstation.previous (build/install/update-server.sh goes back to it if the new one doesn't start), unless $1 is
# "discard": a build that was never installed isn't one to go back to. A git checkout from before the builds is kept
# beside it under its date
put_build() {
  local new="$DOWNLOADED/vmstation" file aside
  for file in .env.local .env.local.bak; do
    if [ -f "$CHECKOUT/$file" ]; then install -m 0600 -o "$ADMIN_USER" -g "$ADMIN_USER" "$CHECKOUT/$file" "$new/$file"; fi
  done
  if [ -d "$CHECKOUT/.git" ]; then
    aside="$CHECKOUT.git-$(date +%Y%m%d-%H%M%S)"
    mv "$CHECKOUT" "$aside"
    note "The git checkout from before is kept as $aside. Delete it once the game runs from the build."
  elif [ "${1:-}" = discard ]; then
    rm -rf "$CHECKOUT"
  elif [ -e "$CHECKOUT" ]; then
    rm -rf "$CHECKOUT.previous"
    mv "$CHECKOUT" "$CHECKOUT.previous"
  fi
  mv "$new" "$CHECKOUT"
  rm -rf "$DOWNLOADED"
  DOWNLOADED=""
}
# The commits a build has that the commit $1 didn't, from what the build lists ($2, the build's folder)
whats_new() {
  local short="${1:0:7}" line
  while IFS= read -r line; do
    [ -n "$short" ] && [[ "$line" == "$short"* ]] && break
    printf '  %s\n' "$line"
  done < <(sed -n '/^# The last commits/,$p' "$2/BUILD" | tail -n +2 | head -n 15)
}

step_code() {
  need ca-certificates curl python3
  need_admin_user
  local repo="" branch="" before="" after slug
  if [ -f "$CHECKOUT/.env" ]; then
    settings_from_service
    repo="$(setting GIT_REPO)"
    branch="$(setting BUILD_BRANCH)"
  fi
  if [ -d "$CHECKOUT/.git" ]; then
    # From before the builds: the branch it was on is the one to follow
    branch="$(as_admin git -C "$CHECKOUT" branch --show-current 2>/dev/null || true)"
    say "$CHECKOUT is a git checkout. The game is installed from the builds the repository publishes now, so it will be replaced by one (your settings are kept)."
  elif [ -e "$CHECKOUT" ] && [ ! -f "$CHECKOUT/BUILD" ]; then
    die "$CHECKOUT is there but isn't the game. Move it away first."
  fi
  before="$(cat "$CHECKOUT/VERSION" 2>/dev/null || true)"
  while true; do
    ask REPLY_TEXT "GitHub repository to download the game from" "${REPO:-${repo:-$DEFAULT_REPO}}" '^[^ -][^ ]*$'
    repo="$REPLY_TEXT"
    slug="$(github_slug "$repo")" || { warn "That isn't a GitHub repository: https://github.com/owner/name"; continue; }
    ask REPLY_TEXT "Which branch's build?" "${BRANCH:-${branch:-$DEFAULT_BRANCH}}" '^[A-Za-z0-9._-]+$'
    branch="$REPLY_TEXT"
    download_build "$repo" "$branch" && break
    warn "There is no build of '$branch' to download from $slug. The repository's build workflow (.github/workflows/build.yml) publishes one for every push to main and featurefix, and the repository has to be public for this machine to download it."
  done
  after="$(build_info "$DOWNLOADED/vmstation" commit)"
  if [ -n "$before" ] && [ "$before" = "$after" ] && [ ! -d "$CHECKOUT/.git" ]; then
    rm -rf "$DOWNLOADED"
    DOWNLOADED=""
    good "The game was up to date: ${after:0:7}, built $(build_info "$CHECKOUT" built)."
  else
    [ -z "$before" ] || { say "New:"; whats_new "$before" "$DOWNLOADED/vmstation"; }
    put_build
    good "The game is in $CHECKOUT: ${after:0:7} of $branch, built $(build_info "$CHECKOUT" built)."
  fi
  # build/install/update-server.sh reads them from there
  local changes=""
  [ "$(setting GIT_REPO)" = "$repo" ] || changes+="GIT_REPO=$repo"$'\n'
  [ "$(setting BUILD_BRANCH)" = "$branch" ] || changes+="BUILD_BRANCH=$branch"$'\n'
  if [ -n "$changes" ]; then change_settings <<< "$changes"; fi
}

step_settings() {
  need python3
  need_admin_user
  need_code
  settings_from_service
  local given=()
  # nginx is in front, on this machine, and says who each player is (the https step)
  [ -z "$DOMAIN" ] || given+=(--set "PUBLIC_URL=https://$DOMAIN" --set TRUST_PROXY=proxy)
  [ -z "${CHOSEN[database]:-}" ] || given+=(--set "DB_ENABLED=$(setting DB_ENABLED)")
  as_admin python3 "$CHECKOUT/tools/setup_env.py" "${given[@]}"
  settings_to_service
}

step_database() {
  need sudo openssl python3
  need_admin_user
  need_code
  settings_from_service
  local host user password
  host="$(setting DB_HOST)"
  case "$host" in
    127.0.0.1|localhost|"") ;;
    *)
      [ "$(setting DB_ENABLED)" != true ] || yes "The settings name a database on $host. Use one on this machine in its place?" n || return 0
      ;;
  esac
  need mariadb-server
  systemctl enable --now mariadb
  user="$(setting DB_USER)"
  password="$(setting DB_PASSWORD)"
  [[ "$password" =~ ^[A-Za-z0-9_.@%+=:,/-]{8,128}$ ]] || password="$(openssl rand -hex 24)"
  # It prints the password at the end, for people who run it by hand
  bash "$CHECKOUT/build/setup-db.sh" "${user:-vmstation}" "$password" >/dev/null
  MYSQL_PWD="$password" mariadb -h 127.0.0.1 -u "${user:-vmstation}" vmstation -e 'SELECT 1' >/dev/null || die "The database is set up, but the game's user can't open it."
  change_settings <<EOF
DB_ENABLED=true
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=vmstation
DB_USER=${user:-vmstation}
DB_PASSWORD=$password
EOF
  good "The database is ready, and the game's settings have its password."
}

# Looks for the records ("plan") or makes them ("apply") through Cloudflare's API. The token is in the credentials file
cloudflare_records() {
  python3 - "$1" "$CF_CREDENTIALS" "$CF_API" "$2" "$3" "${@:4}" <<'PY'
import json, sys, urllib.error, urllib.parse, urllib.request

action, credentials, api, v4, v6, *names = sys.argv[1:]
token = open(credentials).read().split("=", 1)[1].strip()


def call(method, path, body=None):
    request = urllib.request.Request(api + path, method=method, data=json.dumps(body).encode() if body else None,
                                     headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=20) as answer:
            return json.load(answer)["result"]
    except urllib.error.HTTPError as e:
        try:
            reason = "; ".join(x["message"] for x in json.load(e)["errors"])
        except Exception:
            reason = str(e)
        sys.exit(f"Cloudflare refused: {reason}")
    except OSError as e:
        sys.exit(f"Cloudflare can't be reached: {e}")


def zone_of(name):
    labels = name.split(".")
    for i in range(len(labels) - 1):
        found = call("GET", "/zones?name=" + urllib.parse.quote(".".join(labels[i:])))
        if found:
            return found[0]["id"]
    sys.exit(f"The token can't see a Cloudflare domain for {name}.")


for name in names:
    zone = zone_of(name)
    records = call("GET", f"/zones/{zone}/dns_records?per_page=100&name=" + urllib.parse.quote(name))
    if any(r["type"] == "CNAME" for r in records):
        sys.exit(f"{name} has a CNAME record, which can't stand beside an address. Delete it at Cloudflare first.")
    for kind, address in (("A", v4), ("AAAA", v6)):
        there = [r for r in records if r["type"] == kind]
        if not address:
            for r in there:
                print(f"  {name} keeps its {kind} record {r['content']}. This machine has no such address: delete it if it is old.")
            continue
        if len(there) > 1:
            sys.exit(f"{name} has {len(there)} {kind} records. Leave one or none at Cloudflare first.")
        wanted = {"type": kind, "name": name, "content": address, "proxied": True, "ttl": 1}
        if there and there[0]["content"] == address and there[0]["proxied"]:
            print(f"  {name} {kind} {address}: right already")
        elif there:
            print(f"  {name} {kind} {address}: in place of {there[0]['content']}")
            if action == "apply":
                call("PUT", f"/zones/{zone}/dns_records/{there[0]['id']}", wanted)
        else:
            print(f"  {name} {kind} {address}: new")
            if action == "apply":
                call("POST", f"/zones/{zone}/dns_records", wanted)
PY
}
step_dns() {
  need curl python3 iproute2
  [ -n "$DOMAIN" ] || { warn "No address was given, so there are no records to make."; return 0; }
  local v4 v6 name proxy="" names
  v4="$(public_address 4)"
  v6="$(public_address 6)"
  [ -n "$v4$v6" ] || die "This machine's public address can't be found. Is it online?"
  [ "$CLOUDFLARE" = y ] && proxy="Proxied (orange cloud)"
  names=("$DOMAIN")
  # shellcheck disable=SC2206 # the names are split on purpose
  names+=($ALIASES)
  say "The DNS records:"
  say
  printf '  %s%-6s %-34s %-40s %s%s\n' "$BOLD" Type Name Content "${proxy:+Proxy status}" "$PLAIN"
  for name in "${names[@]}"; do
    [ -z "$v4" ] || printf '  %-6s %-34s %-40s %s\n' A "$name" "$v4" "$proxy"
    [ -z "$v6" ] || printf '  %-6s %-34s %-40s %s\n' AAAA "$name" "$v6" "$proxy"
  done
  say
  if [ "$CLOUDFLARE" = y ]; then
    say "At dash.cloudflare.com, choose the domain:"
    say "  DNS > Records              the records above, every one with the orange cloud"
    say "  SSL/TLS > Overview         Full (strict)"
    say "  SSL/TLS > Edge Certificates  leave 'Always Use HTTPS' off until this wizard has finished"
    say "Never add a grey cloud record for this machine, not even for another purpose: it would show everyone its address."
    say
    say "The wizard can make the records for you with an API token, and then renews the certificate through Cloudflare too."
    say "Make one at dash.cloudflare.com/profile/api-tokens: Create Token, the 'Edit zone DNS' template, for this domain only."
    if [ -f "$CF_CREDENTIALS" ]; then
      if yes "Use the token from last time?" y; then make_records "$v4" "$v6" "${names[@]}"; fi
    else
      local token
      read -rsp "API token (empty to add the records yourself): " token || die "No answer."
      say
      if [ -n "$token" ]; then
        install -d -m 0755 /etc/letsencrypt
        (umask 077 && printf 'dns_cloudflare_api_token = %s\n' "$token" > "$CF_CREDENTIALS")
        make_records "$v4" "$v6" "${names[@]}"
      fi
    fi
  fi
  check_records "$v4" "$v6" "${names[@]}"
}
make_records() {
  if ! cloudflare_records plan "$@"; then
    rm -f "$CF_CREDENTIALS"
    warn "The token was forgotten. Add the records yourself, or run this step again with another."
    return 0
  fi
  if yes "Save these records at Cloudflare?" y; then
    cloudflare_records apply "$@" >/dev/null
    good "The records are saved."
  fi
}
check_records() {
  local v4="$1" v6="$2" name found a aaaa
  shift 2
  while true; do
    found=1
    for name in "$@"; do
      a="$(lookup "$name" A)"
      aaaa="$(lookup "$name" AAAA)"
      if [ -z "$a$aaaa" ]; then
        warn "$name isn't in the DNS yet."
      elif [ "$CLOUDFLARE" = y ] && [[ " $a $aaaa " == *" ${v4:-none} "* || " $a $aaaa " == *" ${v6:-none} "* ]]; then
        warn "$name shows this machine's own address: turn its cloud orange at Cloudflare."
      elif [ "$CLOUDFLARE" != y ] && { [ "$a" != "$v4" ] || { [ -n "$aaaa" ] && [ "$aaaa" != "$v6" ]; }; }; then
        warn "$name leads to $a $aaaa and not to this machine."
      else
        good "$name is right."
        continue
      fi
      found=""
    done
    [ -z "$found" ] || return 0
    yes "Look again? New records take a few minutes" y || { warn "Going on without it. The certificate can't be made before the names lead here."; return 0; }
  done
}

certificate() { echo "/etc/letsencrypt/live/$DOMAIN/fullchain.pem"; }
# nginx's site, with https once there is a certificate
write_site() {
  local port v6="" names
  port="$(setting PORT)"
  names="$DOMAIN${ALIASES:+ $ALIASES}"
  has_ipv6 && v6=1
  {
    echo "# Written by build/install/installation-wizard.sh, which writes it anew each time its https step is run"
    if [ "$CLOUDFLARE" = y ]; then
      echo "# Players come through Cloudflare, which says who they are. It is believed from its own addresses only"
      cloudflare_ranges | sed 's/.*/set_real_ip_from &;/'
      echo "real_ip_header CF-Connecting-IP;"
    fi
    cat <<EOF

# Whoever asks for this machine by its address, or by a name that isn't its own, is told nothing
server {
    listen 80 default_server;
${v6:+    listen [::]:80 default_server;
}    listen 443 ssl default_server;
${v6:+    listen [::]:443 ssl default_server;
}    ssl_reject_handshake on;
    server_tokens off;
    access_log off;
    return 444;
}

server {
    listen 80;
${v6:+    listen [::]:80;
}    server_name $names;
    server_tokens off;
    access_log off;
    location /.well-known/acme-challenge/ {
        root $WEBROOT;
    }
    location / {
        return 301 https://$DOMAIN\$request_uri;
    }
}
EOF
    if [ -f "$(certificate)" ]; then
      [ -z "$ALIASES" ] || cat <<EOF

server {
    listen 443 ssl;
${v6:+    listen [::]:443 ssl;
}    http2 on;
    server_name $ALIASES;
    server_tokens off;
    access_log off;
    ssl_certificate $(certificate);
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    return 301 https://$DOMAIN\$request_uri;
}
EOF
      cat <<EOF

server {
    listen 443 ssl;
${v6:+    listen [::]:443 ssl;
}    http2 on;
    server_name $DOMAIN;
    server_tokens off;
    ssl_certificate $(certificate);
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_session_cache shared:vmstation:10m;

    # The game keeps players' addresses in a log of its own, for those with BAN rights
    access_log off;
    client_max_body_size 1m;
    gzip on;
    gzip_proxied any;
    gzip_types text/css text/javascript application/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:${port:-13130};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        # The address nginx itself saw, never one that the player's browser claims
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 1h;
    }
}
EOF
    fi
  } > "$SITE"
  ln -sfn "$SITE" /etc/nginx/sites-enabled/vmstation
  # Debian's "Welcome to nginx" page answers for every name
  if [ "$(readlink /etc/nginx/sites-enabled/default || true)" = /etc/nginx/sites-available/default ]; then rm /etc/nginx/sites-enabled/default; fi
  nginx -t -q
  systemctl reload-or-restart nginx
}
step_https() {
  [ -n "$DOMAIN" ] || { warn "A certificate needs an address. Run this step again once you have one."; return 0; }
  need nginx certbot curl python3
  need_code
  systemctl enable --now nginx
  install -d -m 0755 "$WEBROOT/.well-known/acme-challenge"
  write_site
  local name names=() how=() token
  for name in $DOMAIN $ALIASES; do names+=(-d "$name"); done
  if [ "$CLOUDFLARE" = y ] && [ -f "$CF_CREDENTIALS" ]; then
    need python3-certbot-dns-cloudflare
    how=(--dns-cloudflare --dns-cloudflare-credentials "$CF_CREDENTIALS" --dns-cloudflare-propagation-seconds 30)
  else
    how=(--webroot -w "$WEBROOT")
    # Let's Encrypt allows few failures an hour, so try the way it will come first
    token="wizard-$(openssl rand -hex 8)"
    echo "$token" > "$WEBROOT/.well-known/acme-challenge/$token"
    for name in $DOMAIN $ALIASES; do
      until [ "$(curl -fsS -m 15 "http://$name/.well-known/acme-challenge/$token" 2>/dev/null || true)" = "$token" ]; do
        warn "http://$name doesn't lead to this machine yet. The DNS records, a firewall at your host, or 'Always Use HTTPS' at Cloudflare can be the reason."
        yes "Try again?" y || { rm -f "$WEBROOT/.well-known/acme-challenge/$token"; die "No certificate was asked for."; }
      done
    done
    rm -f "$WEBROOT/.well-known/acme-challenge/$token"
  fi
  if [ ! -d /etc/letsencrypt/accounts ] || [ -z "$(find /etc/letsencrypt/accounts -name regr.json -print -quit)" ]; then
    local address
    say "Let's Encrypt's terms are at https://letsencrypt.org/repository/"
    yes "Do you agree to them?" n || die "Let's Encrypt gives no certificate without that."
    ask address "E-mail address for Let's Encrypt (may be empty)" "" '^([^ @]+@[^ @]+\.[^ @]+)?$'
    if [ -n "$address" ]; then how+=(--email "$address" --no-eff-email); else how+=(--register-unsafely-without-email); fi
  fi
  certbot certonly --non-interactive --agree-tos --cert-name "$DOMAIN" --expand --keep-until-expiring \
    ${ACME_SERVER:+--server "$ACME_SERVER"} --deploy-hook "systemctl reload nginx" "${how[@]}" "${names[@]}"
  write_site
  systemctl enable --now certbot.timer
  good "https://$DOMAIN has its certificate. It is renewed by itself."
}

step_service() {
  need sudo rsync curl python3
  need_code
  [ "$(node_major)" -ge "$NODE_OLDEST" ] || die "Node.js $NODE_OLDEST or newer isn't installed. Run the 'node' step first."
  settings_from_service
  [ "$(setting SESSION_SECRET | wc -c)" -gt 32 ] || die "There are no settings yet. Run the 'settings' step first."
  [ -n "$(setting DISCORD_CLIENT_ID)" ] || warn "Discord sign-in isn't set up, so nobody can sign in. Run the 'settings' step again for that."
  if systemctl is-active --quiet vmstation; then
    say "The game is running. Installing stops it, which ends the round:"
    timeout 10 vmstation who 2>/dev/null || true
    yes "Go on?" y || die "Nothing was changed."
  fi
  install_game || die "The game didn't start. What it said is above."
  SETTINGS_CHANGED=""
  if id "$ADMIN_USER" >/dev/null 2>&1; then adduser --quiet "$ADMIN_USER" vmstation; fi
  good "The game is up."
}
# Builds the checkout into place and starts it. build/install/update-server.sh uses it too. Returns whether the game came up
install_game() {
  if systemctl is-active --quiet vmstation; then systemctl stop vmstation || return 1; fi
  # A newer version may add to the database, which the game's own user isn't allowed to
  case "$(setting DB_ENABLED) $(setting DB_HOST)" in
    "true 127.0.0.1"|"true localhost") mariadb "$(setting DB_NAME)" < "$CHECKOUT/server/database/schema.sql" || return 1 ;;
  esac
  # A failed update may go back to a version from before build/install
  local installer="$CHECKOUT/build/install/install-service.sh"
  [ -f "$installer" ] || installer="$CHECKOUT/build/install-service.sh"
  bash "$installer" || return 1
  local port waited=0
  port="$(setting PORT)"
  say "Waiting for the station to load..."
  until curl -fs -m 5 -o /dev/null "http://127.0.0.1:${port:-13130}/signin"; do
    waited=$((waited + 3))
    if [ "$waited" -gt 300 ] || systemctl is-failed --quiet vmstation; then
      journalctl -u vmstation -n 30 --no-pager >&2
      return 1
    fi
    sleep 3
  done
}

# ---- choosing ----
# Whether a step has been done on this machine before
is_done() {
  case "$1" in
    system) installed rsync && installed curl ;;
    updates) [ -f /etc/apt/apt.conf.d/52vmstation ] ;;
    swap) [ -n "$(swapon --noheadings --show=NAME 2>/dev/null)" ] ;;
    user) id "$ADMIN_USER" ;;
    firewall) ufw status | grep -q '^Status: active' ;;
    node) [ "$(node_major)" -ge "$NODE_OLDEST" ] ;;
    code) [ -f "$CHECKOUT/BUILD" ] ;;
    settings) grep -q '^VMSTATION_SESSION_SECRET=.' "$CHECKOUT/.env.local" ;;
    database) grep -q '^VMSTATION_DB_ENABLED=true' "$CHECKOUT/.env.local" ;;
    dns) [ -n "$DOMAIN" ] && [ -n "$(timeout 3 getent ahosts "$DOMAIN")" ] ;;
    https) [ -n "$DOMAIN" ] && [ -f "$(certificate)" ] ;;
    service) systemctl is-active --quiet vmstation ;;
  esac >/dev/null 2>&1
}
choose() {
  local step
  CHOSEN=()
  for step in "$@"; do
    [ -n "${TITLE[$step]:-}" ] || { echo "There is no step called '$step'. The steps are: ${STEPS[*]}" >&2; exit 2; }
    CHOSEN[$step]=1
  done
}
GAME_STEPS=(code service)
DEPS_STEPS=(system node service)
menu() {
  local i step answer word state=()
  # A new machine gets everything. After that, what hasn't been done yet is yours to add
  if [ -f "$INSTALLED/build/run.sh" ]; then choose "${GAME_STEPS[@]}"; else choose "${STEPS[@]}"; fi
  for step in "${STEPS[@]}"; do if is_done "$step"; then state+=("done before"); else state+=(""); fi; done
  while true; do
    say
    for i in "${!STEPS[@]}"; do
      step="${STEPS[$i]}"
      printf '  %2d [%s] %-58s %s%s%s\n' $((i + 1)) "$([ -n "${CHOSEN[$step]:-}" ] && echo x || echo ' ')" "${TITLE[$step]}" "$DIM" "${state[$i]}" "$PLAIN"
    done
    say
    say "Type numbers to switch steps on or off, g to update the game, d to update what it depends on,"
    read -rp "a for all, n for none, q to quit. Enter starts: " answer || exit 1
    [ -n "$answer" ] || { [ ${#CHOSEN[@]} -gt 0 ] && return 0; say "No step is chosen."; continue; }
    for word in ${answer//,/ }; do
      case "$word" in
        a) choose "${STEPS[@]}" ;;
        n) choose ;;
        g) choose "${GAME_STEPS[@]}" ;;
        d) choose "${DEPS_STEPS[@]}" ;;
        q) exit 0 ;;
        *)
          if [[ "$word" =~ ^[0-9]{1,2}$ ]] && [ "$word" -ge 1 ] && [ "$word" -le ${#STEPS[@]} ]; then
            step="${STEPS[$((word - 1))]}"
            if [ -n "${CHOSEN[$step]:-}" ]; then unset "CHOSEN[$step]"; else CHOSEN[$step]=1; fi
          else
            say "There is no '$word'."
          fi
          ;;
      esac
    done
  done
}
usage() {
  cat <<EOF
usage: installation-wizard.sh [--all | --game | --deps | --steps LIST]

  (nothing)      choose the steps from a list
  --all          every step, for a new machine
  --game         download and install the newest version of the game
  --deps         update Debian's packages, Node.js and the npm packages
  --steps LIST   these steps, with commas between them

The steps:
EOF
  local step
  for step in "${STEPS[@]}"; do printf '  %-12s %s\n' "$step" "${TITLE[$step]}"; done
}

finish() {
  say
  printf '%s== Done ==%s\n' "$BOLD" "$PLAIN"
  if systemctl is-active --quiet vmstation 2>/dev/null; then
    if [ -n "$DOMAIN" ] && [ -f "$(certificate)" ]; then say "The game is at https://$DOMAIN"; fi
    say "  sudo vmstation          its console (type help)"
    say "  sudo vmstation logs     what it prints"
    say "  sudo vmstation restart  after changing $INSTALLED/.env.local"
  fi
  if [ -n "${CHOSEN[settings]:-}" ] && [ -n "$DOMAIN" ]; then
    say "The Discord application needs this redirect (discord.com/developers/applications, OAuth2):"
    say "  https://$DOMAIN/auth/discord/callback"
  fi
  if [ -n "${CHOSEN[https]:-}" ] && [ "$CLOUDFLARE" = y ]; then say "At Cloudflare, SSL/TLS must be Full (strict). 'Always Use HTTPS' can stay off: nginx does that."; fi
  if [ -n "${CHOSEN[user]:-}" ]; then say "Log in as $ADMIN_USER from now on, and try it before you close this window."; fi
  if [ -f "$CHECKOUT/build/install/installation-wizard.sh" ]; then
    say "To update the game later, when the round being played has ended:"
    say "  sudo $CHECKOUT/build/install/update-server.sh"
  fi
}

main() {
  local steps=""
  case "${1:-}" in
    "") ;;
    --all) steps="${STEPS[*]}" ;;
    --game) steps="${GAME_STEPS[*]}" ;;
    --deps) steps="${DEPS_STEPS[*]}" ;;
    --steps) steps="${2:-}"; [ -n "$steps" ] || { usage >&2; exit 2; } ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  if [ "$(id -u)" -ne 0 ]; then
    echo "Run this as root: 'sudo bash $(script_path)', or 'su -' first if this machine has no sudo." >&2
    exit 1
  fi
  # Piped in from curl, the script itself is on standard input
  if [ ! -t 0 ] && { : < /dev/tty; } 2>/dev/null; then exec < /dev/tty; fi
  # su without a dash leaves out the folders of the system's tools, and the caller's folder may be closed to vmserver
  export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  cd /

  printf '%s/vm/station installation wizard%s\n' "$BOLD" "$PLAIN"
  # shellcheck source=/dev/null
  if [ "$(. /etc/os-release && echo "${ID:-} ${VERSION_ID:-}")" != "debian 13" ]; then
    warn "This is made for Debian 13, and this machine is $(. /etc/os-release && echo "${PRETTY_NAME:-something else}")."
    yes "Go on anyway?" n || exit 1
  fi
  load_answers
  if [ -n "$steps" ]; then
    # shellcheck disable=SC2086 # the names are split on purpose
    choose ${steps//,/ }
  else
    menu
  fi

  trap 'stopped' ERR
  trap 'echo; stopped; exit 130' INT
  local step count=0
  for step in settings dns https firewall; do
    if [ -n "${CHOSEN[$step]:-}" ] && { [ -z "$DOMAIN" ] || [ "$step" = dns ] || [ "$step" = settings ]; }; then
      say
      ask_address
    fi
  done
  for step in "${STEPS[@]}"; do
    [ -n "${CHOSEN[$step]:-}" ] || continue
    count=$((count + 1))
    say
    printf '%s== %d of %d: %s ==%s\n' "$BOLD" "$count" "${#CHOSEN[@]}" "${TITLE[$step]}" "$PLAIN"
    CURRENT="$step"
    "step_$step"
    CURRENT=""
  done
  if [ -n "$SETTINGS_CHANGED" ] && systemctl is-active --quiet vmstation; then
    say
    if yes "The settings changed. Restart the game now, which ends the round?" n; then systemctl restart vmstation; else note "They count from the next restart: sudo vmstation restart"; fi
  fi
  finish
}

# The whole file has been read by the time this runs, so the code step can replace it. update-server.sh and
# build/uninstall.sh read it for its functions alone; piped in from curl, it has no name
if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  main "$@"
  exit
fi
