#!/usr/bin/env bash
# sets up the mariadb database. usage: build/setup-db.sh [db user] [db password]
# makes the database + a user and imports server/database/schema.sql
#
# The game's user may read and write rows and nothing else: it cannot create, alter or drop tables. The schema is
# imported here as the database's root, so run this script again after an update that changes schema.sql.
set -euo pipefail
cd "$(dirname "$0")/.."
USER_NAME="${1:-vmstation}"
PASS="${2:-$(head -c 24 /dev/urandom | base64 | tr -dc a-zA-Z0-9)}"
# The name and password go into SQL text below: only what cannot end a quoted string is let through
if ! [[ "$USER_NAME" =~ ^[A-Za-z0-9_]{1,32}$ ]]; then
  echo "the database user's name may hold letters, digits and _ only (32 at most)" >&2
  exit 1
fi
if ! [[ "$PASS" =~ ^[A-Za-z0-9_.@%+=:,/-]{8,128}$ ]]; then
  echo "the password may hold letters, digits and _ . @ % + = : , / - only (8 to 128 characters)" >&2
  exit 1
fi
echo "creating database 'vmstation' and user '$USER_NAME' (you'll be asked for the mariadb root password)"
sudo mariadb <<SQL
CREATE DATABASE IF NOT EXISTS vmstation CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$USER_NAME'@'localhost' IDENTIFIED BY '$PASS';
ALTER USER '$USER_NAME'@'localhost' IDENTIFIED BY '$PASS';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM '$USER_NAME'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON vmstation.* TO '$USER_NAME'@'localhost';
FLUSH PRIVILEGES;
SQL
sudo mariadb vmstation < server/database/schema.sql
echo
echo "done! put this in .env.local:"
echo "VMSTATION_DB_ENABLED=true"
echo "VMSTATION_DB_USER=$USER_NAME"
echo "VMSTATION_DB_PASSWORD=$PASS"
