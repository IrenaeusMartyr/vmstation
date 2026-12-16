-- /vm/station database schema (MariaDB 10.5+ / MySQL 8)
-- adapted from the og tgstation_schema.sql. byond-only stuff (computerid, byond_key) is gone,
-- discord ids are in, ips are stored as text now (ipv6 exists, its not 2003 anymore)
--
-- import with:   mariadb -u root -p < server/database/schema.sql
-- or run:        build/setup-db.sh
-- revision 1.3 renamed every ckey column to userkey (the ALTERs after each table bring older databases along)
-- and gave bans the Discord ID they follow
-- table prefix is configurable in appsettings (database.prefix) but this file uses the default SS13_

CREATE DATABASE IF NOT EXISTS `vmstation` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `vmstation`;

CREATE TABLE IF NOT EXISTS `SS13_schema_revision` (
  `major` TINYINT(3) UNSIGNED NOT NULL,
  `minor` TINYINT(3) UNSIGNED NOT NULL,
  `date` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`major`, `minor`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO `SS13_schema_revision` (`major`, `minor`) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS `SS13_player` (
  `userkey` VARCHAR(32) NOT NULL,
  `discord_id` VARCHAR(32) NOT NULL,
  `display_name` VARCHAR(64) NOT NULL,
  `firstseen` DATETIME NOT NULL,
  `firstseen_round_id` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  `lastseen` DATETIME NOT NULL,
  `lastseen_round_id` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  `ip` VARCHAR(45) NOT NULL DEFAULT '',
  `lastadminrank` VARCHAR(32) NOT NULL DEFAULT 'Player',
  `flags` SMALLINT(5) UNSIGNED NOT NULL DEFAULT 0,
  `preferences` MEDIUMTEXT NULL,
  PRIMARY KEY (`userkey`),
  UNIQUE KEY `idx_player_discord` (`discord_id`),
  KEY `idx_player_ip_userkey` (`ip`, `userkey`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_player` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NOT NULL;

-- kind: 'server' (cant join), 'role' (cant be a job/antag, role column says which), 'cluwne' (forced to be a cluwne)
-- expiration_time NULL = permanent
CREATE TABLE IF NOT EXISTS `SS13_ban` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `bantime` DATETIME NOT NULL,
  `round_id` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  `kind` ENUM('server', 'role', 'cluwne') NOT NULL DEFAULT 'server',
  `role` VARCHAR(64) NULL DEFAULT NULL,
  `expiration_time` DATETIME NULL DEFAULT NULL,
  `applies_to_admins` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  `reason` VARCHAR(2048) NOT NULL,
  `userkey` VARCHAR(32) NULL DEFAULT NULL,
  `ip` VARCHAR(45) NULL DEFAULT NULL,
  `a_userkey` VARCHAR(32) NOT NULL,
  `edits` TEXT NULL DEFAULT NULL,
  `unbanned_datetime` DATETIME NULL DEFAULT NULL,
  `unbanned_userkey` VARCHAR(32) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ban_isbanned` (`userkey`, `kind`, `role`, `unbanned_datetime`, `expiration_time`),
  KEY `idx_ban_ip` (`ip`, `unbanned_datetime`, `expiration_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_ban` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NULL DEFAULT NULL;
ALTER TABLE `SS13_ban` CHANGE COLUMN IF EXISTS `a_ckey` `a_userkey` VARCHAR(32) NOT NULL;
ALTER TABLE `SS13_ban` CHANGE COLUMN IF EXISTS `unbanned_ckey` `unbanned_userkey` VARCHAR(32) NULL DEFAULT NULL;

CREATE TABLE IF NOT EXISTS `SS13_round` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `initialize_datetime` DATETIME NOT NULL,
  `start_datetime` DATETIME NULL,
  `shutdown_datetime` DATETIME NULL,
  `end_datetime` DATETIME NULL,
  `server_name` VARCHAR(64) NOT NULL DEFAULT '',
  `commit_hash` CHAR(40) NULL,
  `game_mode` VARCHAR(32) NULL,
  `game_mode_result` VARCHAR(64) NULL,
  `end_state` VARCHAR(64) NULL,
  `shuttle_name` VARCHAR(64) NULL,
  `map_name` VARCHAR(32) NULL,
  `station_name` VARCHAR(80) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SS13_connection_log` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `datetime` DATETIME NOT NULL,
  `round_id` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  `userkey` VARCHAR(32) NOT NULL,
  `ip` VARCHAR(45) NOT NULL DEFAULT '',
  PRIMARY KEY (`id`),
  KEY `idx_connection_userkey` (`userkey`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_connection_log` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NOT NULL;

-- playtime per job. "Living" and "Ghost" are special rows that add up everything
CREATE TABLE IF NOT EXISTS `SS13_role_time` (
  `userkey` VARCHAR(32) NOT NULL,
  `job` VARCHAR(64) NOT NULL,
  `minutes` INT(10) UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`userkey`, `job`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_role_time` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NOT NULL;

CREATE TABLE IF NOT EXISTS `SS13_death` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `round_id` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  `tod` DATETIME NOT NULL,
  `pod` VARCHAR(64) NOT NULL,
  `x_coord` SMALLINT(5) UNSIGNED NOT NULL,
  `y_coord` SMALLINT(5) UNSIGNED NOT NULL,
  `z_coord` SMALLINT(5) UNSIGNED NOT NULL,
  `name` VARCHAR(96) NOT NULL,
  `job` VARCHAR(64) NOT NULL,
  `special` VARCHAR(64) NULL,
  `byondkey` VARCHAR(32) NOT NULL,
  `laname` VARCHAR(96) NULL,
  `lakey` VARCHAR(32) NULL,
  `bruteloss` SMALLINT(5) UNSIGNED NOT NULL,
  `brainloss` SMALLINT(5) UNSIGNED NOT NULL,
  `fireloss` SMALLINT(5) UNSIGNED NOT NULL,
  `oxyloss` SMALLINT(5) UNSIGNED NOT NULL,
  `toxloss` SMALLINT(5) UNSIGNED NOT NULL,
  `cloneloss` SMALLINT(5) UNSIGNED NOT NULL,
  `staminaloss` SMALLINT(5) UNSIGNED NOT NULL,
  `last_words` VARCHAR(255) NULL,
  `suicide` TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- admin notes, messages, watchlist entries, memos. same idea as the og
CREATE TABLE IF NOT EXISTS `SS13_messages` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `type` ENUM('memo', 'message', 'message sent', 'note', 'watchlist entry') NOT NULL,
  `targetuserkey` VARCHAR(32) NOT NULL,
  `adminuserkey` VARCHAR(32) NOT NULL,
  `text` VARCHAR(2048) NOT NULL,
  `timestamp` DATETIME NOT NULL,
  `round_id` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  `secret` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  `server` VARCHAR(32) NULL,
  `expire_timestamp` DATETIME NULL,
  `severity` ENUM('high', 'medium', 'minor', 'none') NULL,
  `lasteditor` VARCHAR(32) NULL,
  `edits` TEXT NULL,
  `deleted` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  `deleted_userkey` VARCHAR(32) NULL,
  PRIMARY KEY (`id`),
  KEY `idx_msg_userkey_time` (`targetuserkey`, `timestamp`, `deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_messages` CHANGE COLUMN IF EXISTS `targetckey` `targetuserkey` VARCHAR(32) NOT NULL;
ALTER TABLE `SS13_messages` CHANGE COLUMN IF EXISTS `adminckey` `adminuserkey` VARCHAR(32) NOT NULL;
ALTER TABLE `SS13_messages` CHANGE COLUMN IF EXISTS `deleted_ckey` `deleted_userkey` VARCHAR(32) NULL;
-- revision 1.1: the columns the message system (sql_message_system.dm) edits
ALTER TABLE `SS13_messages` ADD COLUMN IF NOT EXISTS `server` VARCHAR(32) NULL AFTER `round_id`;
ALTER TABLE `SS13_messages` ADD COLUMN IF NOT EXISTS `lasteditor` VARCHAR(32) NULL AFTER `severity`;
ALTER TABLE `SS13_messages` ADD COLUMN IF NOT EXISTS `edits` TEXT NULL AFTER `lasteditor`;
ALTER TABLE `SS13_messages` ADD COLUMN IF NOT EXISTS `deleted_userkey` VARCHAR(32) NULL AFTER `deleted`;
INSERT IGNORE INTO `SS13_schema_revision` (`major`, `minor`) VALUES (1, 1);

-- the library. books persist across rounds. markdown now instead of byond html soup
CREATE TABLE IF NOT EXISTS `SS13_library` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `author` VARCHAR(64) NOT NULL,
  `title` VARCHAR(128) NOT NULL,
  `content` MEDIUMTEXT NOT NULL,
  `category` ENUM('Any', 'Fiction', 'Non-Fiction', 'Adult', 'Reference', 'Religion') NOT NULL DEFAULT 'Any',
  `userkey` VARCHAR(32) NOT NULL DEFAULT 'LEGACY',
  `datetime` DATETIME NOT NULL,
  `deleted` TINYINT(1) UNSIGNED NULL DEFAULT NULL,
  `round_id_created` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `deleted_idx` (`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_library` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NOT NULL DEFAULT 'LEGACY';

CREATE TABLE IF NOT EXISTS `SS13_poll_question` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `polltype` ENUM('OPTION', 'TEXT', 'NUMVAL', 'MULTICHOICE', 'IRV') NOT NULL,
  `created_datetime` DATETIME NOT NULL,
  `starttime` DATETIME NOT NULL,
  `endtime` DATETIME NOT NULL,
  `question` VARCHAR(255) NOT NULL,
  `subtitle` VARCHAR(255) NULL,
  `adminonly` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  `multiplechoiceoptions` INT(2) NULL,
  `createdby_userkey` VARCHAR(32) NOT NULL,
  `createdby_ip` VARCHAR(45) NULL,
  `dontshow` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  `allow_revoting` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  -- vm/station: you need this many hours of playtime to vote (from the issue list, default 5h)
  `minimum_playtime` INT(11) UNSIGNED NOT NULL DEFAULT 300,
  `deleted` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_poll_question` CHANGE COLUMN IF EXISTS `createdby_ckey` `createdby_userkey` VARCHAR(32) NOT NULL;

CREATE TABLE IF NOT EXISTS `SS13_poll_option` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `pollid` INT(11) UNSIGNED NOT NULL,
  `text` VARCHAR(255) NOT NULL,
  `minval` INT(3) NULL,
  `maxval` INT(3) NULL,
  `descmin` VARCHAR(32) NULL,
  `descmid` VARCHAR(32) NULL,
  `descmax` VARCHAR(32) NULL,
  `default_percentage_calc` TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  `deleted` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_pop_pollid` (`pollid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SS13_poll_vote` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `datetime` DATETIME NOT NULL,
  `pollid` INT(11) UNSIGNED NOT NULL,
  `optionid` INT(11) UNSIGNED NOT NULL,
  `userkey` VARCHAR(32) NOT NULL,
  `ip` VARCHAR(45) NULL,
  `adminrank` VARCHAR(32) NOT NULL DEFAULT 'Player',
  `rating` INT(2) NULL,
  `deleted` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_pvote_pollid_userkey` (`pollid`, `userkey`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_poll_vote` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NOT NULL;

CREATE TABLE IF NOT EXISTS `SS13_poll_textreply` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `datetime` DATETIME NOT NULL,
  `pollid` INT(11) UNSIGNED NOT NULL,
  `userkey` VARCHAR(32) NOT NULL,
  `ip` VARCHAR(45) NULL,
  `replytext` MEDIUMTEXT NOT NULL,
  `adminrank` VARCHAR(32) NOT NULL DEFAULT 'Player',
  `deleted` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_ptext_pollid_userkey` (`pollid`, `userkey`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_poll_textreply` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NOT NULL;

ALTER TABLE `SS13_poll_question` ADD COLUMN IF NOT EXISTS `createdby_ip` VARCHAR(45) NULL AFTER `createdby_userkey`;
ALTER TABLE `SS13_poll_question` ADD COLUMN IF NOT EXISTS `allow_revoting` TINYINT(1) UNSIGNED NOT NULL DEFAULT 0 AFTER `dontshow`;
ALTER TABLE `SS13_poll_vote` ADD COLUMN IF NOT EXISTS `ip` VARCHAR(45) NULL AFTER `userkey`;
ALTER TABLE `SS13_poll_vote` ADD COLUMN IF NOT EXISTS `adminrank` VARCHAR(32) NOT NULL DEFAULT 'Player' AFTER `ip`;
ALTER TABLE `SS13_poll_textreply` ADD COLUMN IF NOT EXISTS `ip` VARCHAR(45) NULL AFTER `userkey`;
ALTER TABLE `SS13_poll_textreply` ADD COLUMN IF NOT EXISTS `adminrank` VARCHAR(32) NOT NULL DEFAULT 'Player' AFTER `replytext`;

CREATE TABLE IF NOT EXISTS `SS13_admin` (
  `userkey` VARCHAR(32) NOT NULL,
  `rank` VARCHAR(32) NOT NULL,
  PRIMARY KEY (`userkey`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_admin` CHANGE COLUMN IF EXISTS `ckey` `userkey` VARCHAR(32) NOT NULL;

CREATE TABLE IF NOT EXISTS `SS13_admin_ranks` (
  `rank` VARCHAR(32) NOT NULL,
  `flags` SMALLINT(5) UNSIGNED NOT NULL,
  `exclude_flags` SMALLINT(5) UNSIGNED NOT NULL,
  `can_edit_flags` SMALLINT(5) UNSIGNED NOT NULL,
  PRIMARY KEY (`rank`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SS13_admin_log` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `datetime` DATETIME NOT NULL,
  `round_id` INT(11) UNSIGNED NOT NULL DEFAULT 0,
  `adminuserkey` VARCHAR(32) NOT NULL,
  `operation` VARCHAR(64) NOT NULL,
  `target` VARCHAR(64) NOT NULL,
  `log` VARCHAR(1000) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE `SS13_admin_log` CHANGE COLUMN IF EXISTS `adminckey` `adminuserkey` VARCHAR(32) NOT NULL;
ALTER TABLE `SS13_admin_log` ADD COLUMN IF NOT EXISTS `adminip` VARCHAR(45) NULL AFTER `adminuserkey`;

CREATE TABLE IF NOT EXISTS `SS13_feedback` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `datetime` DATETIME NOT NULL,
  `round_id` INT(11) UNSIGNED NOT NULL,
  `key_name` VARCHAR(32) NOT NULL,
  `key_type` ENUM('text', 'amount', 'tally', 'nested tally', 'associative') NOT NULL,
  `version` TINYINT(3) UNSIGNED NOT NULL,
  `json` JSON NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `SS13_legacy_population` (
  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
  `playercount` INT(11) NULL,
  `admincount` INT(11) NULL,
  `time` DATETIME NOT NULL,
  `server_port` SMALLINT(5) UNSIGNED NOT NULL,
  `round_id` INT(11) UNSIGNED NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- revision 1.2: the columns the ban system (sql_ban_system.dm) records
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `computerid` VARCHAR(32) NULL AFTER `ip`;
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `a_ip` VARCHAR(45) NULL AFTER `a_userkey`;
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `a_computerid` VARCHAR(32) NULL AFTER `a_ip`;
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `who` VARCHAR(2048) NULL AFTER `a_computerid`;
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `adminwho` VARCHAR(2048) NULL AFTER `who`;
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `unbanned_ip` VARCHAR(45) NULL AFTER `unbanned_userkey`;
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `unbanned_computerid` VARCHAR(32) NULL AFTER `unbanned_ip`;
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `unbanned_round_id` INT(11) UNSIGNED NULL AFTER `unbanned_computerid`;
INSERT IGNORE INTO `SS13_schema_revision` (`major`, `minor`) VALUES (1, 2);

-- revision 1.3: every ckey column is now userkey (each table's CHANGE COLUMN above), and bans follow the banned player's Discord account
ALTER TABLE `SS13_ban` ADD COLUMN IF NOT EXISTS `discord_id` VARCHAR(32) NULL DEFAULT NULL AFTER `userkey`;
CREATE INDEX IF NOT EXISTS `idx_ban_discord` ON `SS13_ban` (`discord_id`, `kind`, `role`, `unbanned_datetime`, `expiration_time`);
UPDATE `SS13_ban` b JOIN `SS13_player` p ON p.`userkey` = b.`userkey` SET b.`discord_id` = p.`discord_id` WHERE b.`discord_id` IS NULL;
INSERT IGNORE INTO `SS13_schema_revision` (`major`, `minor`) VALUES (1, 3);

-- revision 1.4: what getipintel.net says of the addresses that connect
CREATE TABLE IF NOT EXISTS `SS13_ipintel` (
  `ip` VARCHAR(45) NOT NULL,
  `date` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `intel` DOUBLE NOT NULL DEFAULT 0,
  PRIMARY KEY (`ip`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO `SS13_schema_revision` (`major`, `minor`) VALUES (1, 4);
