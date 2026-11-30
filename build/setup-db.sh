#!/usr/bin/env bash
# sets up the mariadb database. usage: build/setup-db.sh [db user] [db password]
# makes the database + a user and imports server/database/schema.sql
set -euo pipefail
cd "$(dirname "$0")/.."
USER_NAME="${1:-vmstation}"
PASS="${2:-$(head -c 12 /dev/urandom | base64 | tr -dc a-zA-Z0-9)}"
echo "creating database 'vmstation' and user '$USER_NAME' (you'll be asked for the mariadb root password)"
sudo mariadb <<SQL
CREATE DATABASE IF NOT EXISTS vmstation CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$USER_NAME'@'localhost' IDENTIFIED BY '$PASS';
GRANT ALL PRIVILEGES ON vmstation.* TO '$USER_NAME'@'localhost';
FLUSH PRIVILEGES;
SQL
sudo mariadb vmstation < server/database/schema.sql
echo
echo "done! put this in config/appsettings.local.json:"
echo "  \"database\": { \"enabled\": true, \"user\": \"$USER_NAME\", \"password\": \"$PASS\" }"
