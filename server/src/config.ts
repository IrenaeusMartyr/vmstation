// Server settings, from the .env files at the repository root (see .env for every setting and what it does)
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA = path.join(ROOT, "server/data");

export type AdminRank = "mentor" | "moderator" | "admin" | "developer" | "superadmin" | "gamemaster";

export interface AppSettings {
  server: {
    name: string; port: number; publicUrl: string; tabTitle: string; maxPlayers: number;
    /** TRUST_PROXY: "" (the socket's address), "cloudflare" (CF-Connecting-IP) or "proxy" (X-Real-IP / X-Forwarded-For) */
    trustProxy: string;
    /** VMSTATION_HOST: the address to listen on. Unset, it is 127.0.0.1 behind a proxy and outside production, and every interface otherwise */
    host: string;
    /** VMSTATION_CLOUDFLARE_RANGES: the networks CF-Connecting-IP is believed from, replacing the built-in list of Cloudflare's */
    cloudflareRanges: string[];
    /** VMSTATION_TRUSTED_PROXIES: with TRUST_PROXY=proxy, the addresses or networks the proxy's header is believed from
     *  besides this machine (a proxy on another machine) */
    trustedProxies: string[];
    /** VMSTATION_PROXY_HEADER: with TRUST_PROXY=proxy, the one header the address is read from: x-real-ip (the last
     *  entry of x-forwarded-for when there is none, as before) or x-forwarded-for (its last entry, the one the proxy wrote) */
    proxyHeader: string;
    tickRate: number;
    /** FORCE_MAP: always load this station (a key of the map table in game/index.ts); empty loads data/next_map.json */
    map: string;
    /** Not in the original: which game this server runs. "frontier" is ships, crews and worlds (game/frontier); "station" the station */
    game: "frontier" | "station";
    lobbyCountdownSeconds: number; motd: string;
    /** ROUND_END_COUNTDOWN: seconds between the round end report and the reboot */
    roundEndCountdown: number;
    /** ROUNDSTATSURL / GAMELOGURL: where the reboot message points players for the round's statistics or logs */
    roundStatsUrl: string;
    gameLogUrl: string;
  };
  auth: { discord: { clientId: string; redirectPath: string;
    /** DISCORD_GUILD: only members of this Discord server (its id) may sign in; GUILD_INVITE its invite link for the
     *  sign-in page; GUILD_ROLE a role (its id) they must also have. All empty: anyone with a Discord account */
    guild: { id: string; invite: string; role: string };
      /** DISCORD_MIN_ACCOUNT_DAYS: how old a Discord account must be to sign in (0: any age) */
      minAccountDays: number }; devLogin: boolean; devLoginRank: AdminRank | null;
    /** IPINTEL_*: the proxy and VPN check at getipintel.net. Off without an email */
    ipintel: { email: string; domain: string; ratingBad: number; saveGoodHours: number; saveBadHours: number };
    /** ANNOUNCE_ALTS: tell the players, and not only the admins, when somebody seems to be an alternate account */
    announceAlts: boolean;
    /** WHITELIST (USEWHITELIST and whitelist.txt): with anybody on it, only they and the admins may connect */
    whitelist: string[] };
  admins: { users: Record<string, AdminRank>; ranks?: Partial<Record<AdminRank, string>>;
    /** ANNOUNCE_ADMIN_LOGOUT / ANNOUNCE_ADMIN_LOGIN: tell the other admins when an admin leaves or joins mid-round */
    announceAdminLogout: boolean; announceAdminLogin: boolean;
    /** ADMIN_LEGACY_SYSTEM: admins and ranks come from the settings only, not the admin and admin_ranks tables */
    legacySystem: boolean;
    /** PROTECT_LEGACY_ADMINS / PROTECT_LEGACY_RANKS: the Permissions Panel can't edit the settings' admins' ranks, or their ranks' flags */
    protectLegacyAdmins: boolean; protectLegacyRanks: boolean;
    /** LOAD_LEGACY_RANKS_ONLY: ranks only from the settings, synced to the db */
    loadLegacyRanksOnly: boolean };
  database: { enabled: boolean; host: string; port: number; user: string; database: string; prefix: string;
    /** DB_RETENTION_DAYS and DB_RETENTION_ROUNDS: past either, old rounds' database records and log folders are deleted; 0 keeps them */
    retentionDays: number; retentionRounds: number };
  links: Record<string, string>;
  logs: {
    /** LOG_ROUND_MAX_MB: the most one round may write to its log folder; 0 for no limit */
    roundMaxMb: number;
  };
  /** comms.txt: the servers this one talks to (the key they share is secret("commsKey")) */
  comms: {
    /** CROSS_SERVER: name=address pairs of the allied servers */
    crossServer: Record<string, string>;
    /** CROSS_COMMS_NAME: what this server calls itself to them */
    crossCommsName: string;
    /** LOG_WORLD_TOPIC: write the world topics received to the log */
    logWorldTopic: boolean;
  };
  game: { enforceHumanAuthority: boolean; disableHumanMood: boolean; disableSecborg: boolean; disablePeaceborg: boolean; silentBorg: boolean; ghostInteraction: boolean; bombCap: { devastation: number; heavy: number; light: number; flash: number }; pollMinimumHours: number; allowedRandomEvents: boolean;
    /** ALLOW_AI: the AI job can be chosen */
    allowAi: boolean;
    /** NORESPAWN: no respawning */
    norespawn: boolean;
    /** GUEST_BAN: guests may not connect */
    guestBan: boolean;
    /** PANIC_BUNKER: never before seen players may not connect */
    panicBunker: boolean;
    /** PANIC_BUNKER_MESSAGE */
    panicBunkerMessage: string;
    /** FORBID_SINGULO_POSSESSION: admins may not possess the singularity and the like */
    forbidSinguloPossession: boolean;
    /** INVOKE_YOUTUBEDL: the youtube-dl command Play Internet Sound runs */
    invokeYoutubedl: string;
    /** YOUTUBEDL_PROXY: the proxy youtube-dl goes out through (--proxy), so the sites it fetches see that address and not the server's */
    youtubedlProxy: string;
    /** MUSIC_HOSTS: the hosts admin music may be played from (a leading *. for every subdomain); empty for any */
    musicHosts: string[];
    /** NEAR_DEATH_EXPERIENCE: carbons unconscious and very close to death hear the dead */
    nearDeathExperience: boolean;
    /** SILENT_AI: the AI can't speak aloud */
    silentAi: boolean;
    /** SECOND_CLICK_LIMIT and MINUTE_CLICK_LIMIT: clicks past these are ignored, except an admin's; 0 for no limit */
    secondClickLimit: number; minuteClickLimit: number;
    /** KICK_INACTIVE and AFK_PERIOD: disconnect players who've done nothing for this many seconds, once the round is on */
    kickInactive: boolean;
    afkPeriod: number;
    /** ALLOW_HOLIDAYS: celebrate real-world holidays (greetings, Christmas trees, holiday events) */
    allowHolidays?: boolean;
    /** LOG_TWITTER: export Poly's phrases to a JSON file of tweet sized lines */
    logTwitter: boolean;
    /** USE_EXP_TRACKING: record playtime by job and role */
    useExpTracking: boolean;
    /** USE_AGE_RESTRICTION_FOR_JOBS: jobs and antagonists ask for a number of days since the player's first connection */
    useAgeRestrictionForJobs: boolean;
    /** USE_ACCOUNT_AGE_FOR_JOBS: go by the age of the player's Discord account instead */
    useAccountAgeForJobs: boolean;
    /** NOTIFY_NEW_PLAYER_AGE: admins are told of players newer than this many days; -1 not even of first connections */
    notifyNewPlayerAge: number;
    /** SHUTTLE_REFUEL_DELAY: how long into the round before the shuttle can be called */
    shuttleRefuelDelay: number;
    /** ID_CONSOLE_JOBSLOT_DELAY: seconds an ID console waits between opening or closing job slots */
    idConsoleJobslotDelay: number;
    /** ARRIVALS_SHUTTLE_DOCK_WINDOW: from a late joiner spawning aboard the arrivals shuttle to it docking (at least 30) */
    arrivalsShuttleDockWindow: number;
    /** ARRIVALS_SHUTTLE_REQUIRE_UNDOCKED: late joiners wait for the arrivals shuttle to be in flight */
    arrivalsShuttleRequireUndocked: boolean;
    /** ARRIVALS_SHUTTLE_REQUIRE_SAFE_LATEJOIN: no late joining while the arrivals shuttle is depressurised */
    arrivalsShuttleRequireSafeLatejoin: boolean;
    /** EMERGENCY_SHUTTLE_AUTOCALL_THRESHOLD: the share of the crew left alive at which the shuttle calls itself */
    emergencyShuttleAutocallThreshold: number;
    /** USE_EXP_RESTRICTIONS_HEADS: heads of staff and the AI need playtime */
    useExpRestrictionsHeads: boolean;
    /** USE_EXP_RESTRICTIONS_HEADS_HOURS: replaces the heads' own requirements with this many hours (0 keeps them) */
    useExpRestrictionsHeadsHours: number;
    /** USE_EXP_RESTRICTIONS_HEADS_DEPARTMENT: heads need the time in their department rather than as crew */
    useExpRestrictionsHeadsDepartment: boolean;
    /** USE_EXP_RESTRICTIONS_OTHER: the other jobs with requirements need playtime */
    useExpRestrictionsOther: boolean;
    /** USE_EXP_RESTRICTIONS_ADMIN_BYPASS: admins can take any job */
    useExpRestrictionsAdminBypass: boolean;
    /** FORCE_RANDOM_NAMES: every new character gets a random name */
    forceRandomNames: boolean;
    /** FORCE_RANDOM_NAMES_AND_APPEARANCES: every new character is entirely random */
    forceRandomNamesAndAppearances: boolean;
    /** Away mission maps (paths under server/data/maps), one gets picked each boot. Empty = no gateway trips */
    awayMissions: string[]; gatewayDelayMinutes: number;
    /** ROUNDSTART_RACES: species ids selectable in character setup */
    roundstartRaces: string[];
    /** STATIONNAME: a fixed station name instead of a random one each round */
    stationName: string;
    /** LAVALAND_BUDGET / SPACE_BUDGET: how much ruin each gets (ruins have a cost) */
    lavalandBudget: number;
    spaceBudget: number;
    /** Not in the original: the points for off-station ghost roles, lavaland's and the overmap's */
    ghostRoleBudget: number;
    /** Not in the original: the seed ship comes, when the ghost role budget covers its twenty sleepers */
    seedShip: boolean;
    /** Not in the original: the influence that wins a frontier round, and how many minutes one may last */
    frontierInfluence: number;
    frontierMinutes: number;
    /** Not in the original: how many minutes after dying a player may sign on with a frontier crew again */
    frontierRespawnMinutes: number;
    /** Not in the original: a frontier faction nobody is playing has a crew of its own that flies, claims and fights */
    frontierRivals: boolean;
    /** Not in the original: a crewed frontier ship's reactor burns fuel and heats up, and things go wrong aboard her */
    frontierUpkeep: boolean;
    /** Not in the original: Snuffers make camp on frontier worlds, and markers there pay less until they are cleared out */
    frontierCamps: boolean;
    /** Not in the original: random events and stowaways come to frontier ships, as they do to the station */
    frontierTrouble: boolean;
    /** Not in the original: now and then one of a frontier crew is somebody else's */
    frontierTurncoats: boolean;
    /** Not in the original: being out of doors on a frontier world without the right thing on brings on its own sickness */
    frontierAilments: boolean;
    /** Not in the original, for debugging: every off-station ghost role and ship comes, whatever the budget */
    allGhostRoles: boolean;
    /** ROUNDSTART_NO_HARD_CHECK: species that existing characters keep even when they're no longer selectable */
    roundstartNoHardCheck: string[];
    /** ROUNDSTART_TRAITS: characters can take quirks */
    roundstartTraits: boolean;
    /** JOIN_WITH_MUTANT_HUMANS: humans can have cat ears, tails and wings */
    joinWithMutantHumans: boolean;
    /** HUMANS_NEED_SURNAMES: a human with one name is given a surname */
    humansNeedSurnames: boolean;
    /** ALLOW_ADMIN_ASAYCOLOR: admins can colour their asay */
    allowAdminAsaycolor: boolean;
    /** AUTO_DEADMIN_PLAYERS / ANTAGONISTS / HEADS / SECURITY / SILICONS: admins are deadminned on taking these roles */
    autoDeadminPlayers: boolean;
    autoDeadminAntagonists: boolean;
    autoDeadminHeads: boolean;
    autoDeadminSecurity: boolean;
    autoDeadminSilicons: boolean;
    /** REVIVAL_POD_PLANTS: replica pods can grow dead people back as podpeople */
    revivalPodPlants: boolean;
    /** HARD_POPCAP / EXTREME_POPCAP: with either set, round start jobs stop once that many players have one, and
     * latejoiners queue once that many are alive (0 is unset) */
    hardPopcap: number;
    extremePopcap: number;
    /** SOFT_POPCAP: past this many living players, new arrivals are warned with SOFT_POPCAP_MESSAGE */
    softPopcap: number;
    softPopcapMessage: string;
    /** HARD_POPCAP_MESSAGE: told to latejoiners who are queued */
    hardPopcapMessage: string;
    /** MINIMAL_ACCESS_THRESHOLD: with at least this many players ready, jobs get minimal access (0 disables the toggle) */
    minimalAccessThreshold: number;
    /** JOBS_HAVE_MINIMAL_ACCESS: jobs get only their minimal access, when the threshold doesn't decide it */
    jobsHaveMinimalAccess: boolean;
    /** ASSISTANTS_HAVE_MAINT_ACCESS, SECURITY_HAS_MAINT_ACCESS, EVERYONE_HAS_MAINT_ACCESS */
    assistantsHaveMaintAccess: boolean;
    securityHasMaintAccess: boolean;
    everyoneHasMaintAccess: boolean;
    /** SEC_START_BRIG: officers start in the brig rather than at their department's checkpoint */
    secStartBrig: boolean;
    /** SECURITY_SCALING_COEFF: players per open security officer slot */
    securityScalingCoeff: number;
    /** GREY_ASSISTANTS: assistants wear grey rather than a random colour */
    greyAssistants: boolean;
    /** SERVERSQLNAME: short server name stored with each note, memo and message */
    serverSqlName: string;
    /** SEE_OWN_NOTES: players can read their own non-secret notes (View Admin Remarks) */
    seeOwnNotes: boolean;
    /** AUTOMUTE_ON: repeating the same message enough times mutes the sender */
    automuteOn: boolean;
    /** ALLOW_ADMIN_OOCCOLOR: admins' OOC messages are drawn in their own colour */
    allowAdminOoccolor: boolean;
    /** ALLOW_VOTE_RESTART / ALLOW_VOTE_MODE / ALLOW_VOTE_MAP: players may start these votes */
    allowVoteRestart: boolean;
    allowVoteMode: boolean;
    allowVoteMap: boolean;
    /** VOTE_DELAY / VOTE_PERIOD, in deciseconds: the wait between votes, and how long one runs */
    voteDelay: number;
    votePeriod: number;
    /** NO_DEAD_VOTE: the dead can't vote. DEFAULT_NO_VOTE: non-voters aren't counted for the default option */
    noDeadVote: boolean;
    defaultNoVote: boolean;
    /** MAPROTATION: the next map may be picked at random late in the round, MAPROTATIONCHANCEDELTA the chance per
     * minute played. PREFERENCE_MAP_VOTING: the pick is weighted by players' preferred maps */
    maprotation: boolean;
    maprotateChanceDelta: number;
    preferenceMapVoting: boolean;
    /** NOTE_FRESH_DAYS / NOTE_STALE_DAYS: notes fade out between these ages, and stale ones are hidden by default */
    noteFreshDays: number;
    noteStaleDays: number;
    /** DEFAULT_LAWS: 0 Asimov, 1 the custom laws file, 2 random from randomLaws, 3 weighted by lawWeights */
    defaultLaws: number;
    /** silicon_laws.txt: the custom laws */
    siliconLawsFile: string;
    /** RANDOM_LAWS: the lawset ids a random lawset is picked from */
    randomLaws: string[];
    /** LAW_WEIGHT: lawset id to weight */
    lawWeights: Record<string, number>;
    /** SILICON_MAX_LAW_AMOUNT */
    siliconMaxLawAmount: number;
    /** MAX_LAW_LEN */
    maxLawLen: number };
  /** Songs are urls (direct .ogg/.mp3 or youtube). We can't ship copyrighted music, so bring your own */
}

/** Keys that came from the .env files (not the real environment), so a reload can update them */
const fromFiles = new Set<string>();

/**
 * Loads .env, then .env.<environment>, then .env.local from the repository root into process.env, the way
 * dotenv-flow does it: later files win, and a variable set in the real environment beats every file.
 */
export function loadEnvFiles(environment: string, root = ROOT) {
  const merged: Record<string, string> = {};
  for (const name of [".env", `.env.${environment}`, ".env.local", `.env.${environment}.local`]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    try {
      Object.assign(merged, parseEnv(fs.readFileSync(file, "utf8")));
    } catch (e) {
      throw new Error(`The settings file ${file} could not be read: ${(e as Error).message}`);
    }
  }
  // A setting taken out of the files since they were last read is gone again, not kept at its old value (a removed
  // comms key or proxy address would otherwise stay in force until a restart)
  for (const k of fromFiles) {
    if (k in merged) continue;
    delete process.env[k];
    fromFiles.delete(k);
  }
  for (const [k, v] of Object.entries(merged)) {
    if (process.env[k] !== undefined && !fromFiles.has(k)) continue;
    process.env[k] = v;
    fromFiles.add(k);
  }
  if (fs.existsSync(path.join(ROOT, "config/appsettings.local.json"))) console.warn("[config] config/appsettings.local.json is no longer read; move its settings into .env.local");
}

const env = (k: string, fallback = "") => process.env[`VMSTATION_${k}`] ?? fallback;
const num = (k: string, fallback: number) => {
  const v = Number(env(k, String(fallback)));
  return Number.isFinite(v) ? v : fallback;
};
/** How many whole days or rounds something is kept; 0 for no limit */
const limit = (k: string) => Math.max(0, Math.ceil(num(k, 0)));
const bool = (k: string, fallback: boolean) => {
  const v = env(k, String(fallback)).trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
};
const list = (k: string) => env(k).split(",").map((x) => x.trim()).filter(Boolean);
export const RANKS: AdminRank[] = ["mentor", "moderator", "admin", "developer", "superadmin", "gamemaster"];

export const ENVIRONMENT = process.env.VMSTATION_ENV ?? (process.env.NODE_ENV === "production" ? "production" : "development");
export const IS_PRODUCTION = process.env.NODE_ENV === "production" || ENVIRONMENT === "production";

export function loadSettings(): AppSettings {
  loadEnvFiles(ENVIRONMENT);
  // VMSTATION_MIMIC_PRODUCTION: keep the testing settings files but turn off the testing shortcuts. Every
  // `process.env.VMSTATION_ENV === "testing"` check reads false from here on (ENVIRONMENT, and so which
  // .env.<environment> file a reload reads, stays as it was)
  if (bool("MIMIC_PRODUCTION", false) && process.env.VMSTATION_ENV === "testing") {
    process.env.VMSTATION_ENV = "mimic-production";
    console.log("[config] VMSTATION_MIMIC_PRODUCTION is on. Testing shortcuts are off");
  }
  const port = num("PORT", 13130);
  const users: Record<string, AdminRank> = {};
  for (const pair of list("ADMINS")) {
    const i = pair.lastIndexOf(":");
    const rank = pair.slice(i + 1).trim() as AdminRank;
    if (i > 0 && RANKS.includes(rank)) users[pair.slice(0, i).trim()] = rank;
    else console.warn(`[config] VMSTATION_ADMINS: "${pair}" should be name:rank`);
  }
  const ranks: Partial<Record<AdminRank, string>> = {};
  for (const r of RANKS) if (process.env[`VMSTATION_RANK_${r.toUpperCase()}`] !== undefined) ranks[r] = env(`RANK_${r.toUpperCase()}`);
  const devRank = env("DEV_LOGIN_RANK").trim() as AdminRank;
  const cfg: AppSettings = {
    server: {
      name: env("SERVER_NAME", "/vm/station"),
      port,
      // A port given on its own (VMSTATION_PORT=3190 for a second copy) moves the public url along with it
      publicUrl: env("PUBLIC_URL", `http://localhost:${port}`).replace(/:\d+(?=\/?$)/, `:${port}`),
      tabTitle: env("TAB_TITLE", "/vm/station 13"),
      trustProxy: env("TRUST_PROXY").trim().toLowerCase(),
      host: env("HOST").trim() || (env("TRUST_PROXY").trim() || !IS_PRODUCTION ? "127.0.0.1" : ""),
      cloudflareRanges: list("CLOUDFLARE_RANGES"),
      trustedProxies: list("TRUSTED_PROXIES"),
      proxyHeader: env("PROXY_HEADER", "x-real-ip").trim().toLowerCase(),
      maxPlayers: num("MAX_PLAYERS", 60),
      tickRate: num("TICK_RATE", 20),
      map: env("MAP"),
      game: env("GAME", "station").trim().toLowerCase() === "frontier" ? "frontier" : "station",
      lobbyCountdownSeconds: num("LOBBY_SECONDS", 180),
      motd: env("MOTD"),
      roundEndCountdown: num("ROUND_END_COUNTDOWN", 90),
      roundStatsUrl: env("ROUNDSTATSURL"),
      gameLogUrl: env("GAMELOGURL"),
    },
    auth: {
      discord: { clientId: env("DISCORD_CLIENT_ID"), redirectPath: env("DISCORD_REDIRECT_PATH", "/auth/discord/callback"),
        guild: { id: env("DISCORD_GUILD"), invite: env("DISCORD_GUILD_INVITE"), role: env("DISCORD_GUILD_ROLE") },
        minAccountDays: Math.max(0, num("DISCORD_MIN_ACCOUNT_DAYS", 0)) },
      devLogin: bool("DEV_LOGIN", false),
      devLoginRank: RANKS.includes(devRank) ? devRank : null,
      ipintel: { email: env("IPINTEL_EMAIL").trim(), domain: env("IPINTEL_DOMAIN").trim() || "check.getipintel.net", ratingBad: num("IPINTEL_RATING_BAD", 0.9), saveGoodHours: num("IPINTEL_SAVE_GOOD", 12), saveBadHours: num("IPINTEL_SAVE_BAD", 3) },
      announceAlts: bool("ANNOUNCE_ALTS", true),
      whitelist: list("WHITELIST").map((key) => key.toLowerCase()),
    },
    admins: {
      users, ranks, announceAdminLogout: bool("ANNOUNCE_ADMIN_LOGOUT", true), announceAdminLogin: bool("ANNOUNCE_ADMIN_LOGIN", false),
      legacySystem: bool("ADMIN_LEGACY_SYSTEM", true), protectLegacyAdmins: bool("PROTECT_LEGACY_ADMINS", false), protectLegacyRanks: bool("PROTECT_LEGACY_RANKS", false), loadLegacyRanksOnly: bool("LOAD_LEGACY_RANKS_ONLY", false),
    },
    comms: {
      crossServer: Object.fromEntries(list("CROSS_SERVER").map((pair) => [pair.slice(0, pair.indexOf("=")).trim(), pair.slice(pair.indexOf("=") + 1).trim()]).filter(([name, address]) => name && address)),
      crossCommsName: env("CROSS_COMMS_NAME"),
      logWorldTopic: bool("LOG_WORLD_TOPIC", false),
    },
    database: {
      enabled: bool("DB_ENABLED", false),
      host: env("DB_HOST", "127.0.0.1"),
      port: num("DB_PORT", 3306),
      user: env("DB_USER", "vmstation"),
      database: env("DB_NAME", "vmstation"),
      prefix: env("DB_PREFIX", "SS13_"),
      retentionDays: limit("DB_RETENTION_DAYS"), retentionRounds: limit("DB_RETENTION_ROUNDS"),
    },
    logs: { roundMaxMb: Math.max(0, num("LOG_ROUND_MAX_MB", 512)) },
    links: { wiki: env("LINK_WIKI"), sourceCode: env("LINK_SOURCE_CODE"), bugReport: env("LINK_BUG_REPORT"), rules: env("LINK_RULES"), discord: env("LINK_DISCORD"), xmr: env("XMR_WALLET") },
    game: {
      logTwitter: bool("LOG_TWITTER", false),
      useExpTracking: bool("USE_EXP_TRACKING", false),
      useAgeRestrictionForJobs: bool("USE_AGE_RESTRICTION_FOR_JOBS", false),
      useAccountAgeForJobs: bool("USE_ACCOUNT_AGE_FOR_JOBS", false),
      notifyNewPlayerAge: num("NOTIFY_NEW_PLAYER_AGE", 0),
      shuttleRefuelDelay: num("SHUTTLE_REFUEL_DELAY", 12000),
      idConsoleJobslotDelay: Math.max(0, num("ID_CONSOLE_JOBSLOT_DELAY", 30)),
      arrivalsShuttleDockWindow: Math.max(30, num("ARRIVALS_SHUTTLE_DOCK_WINDOW", 55)),
      arrivalsShuttleRequireUndocked: bool("ARRIVALS_SHUTTLE_REQUIRE_UNDOCKED", false),
      arrivalsShuttleRequireSafeLatejoin: bool("ARRIVALS_SHUTTLE_REQUIRE_SAFE_LATEJOIN", false),
      emergencyShuttleAutocallThreshold: num("EMERGENCY_SHUTTLE_AUTOCALL_THRESHOLD", 0),
      useExpRestrictionsHeads: bool("USE_EXP_RESTRICTIONS_HEADS", false),
      useExpRestrictionsHeadsHours: num("USE_EXP_RESTRICTIONS_HEADS_HOURS", 0),
      useExpRestrictionsHeadsDepartment: bool("USE_EXP_RESTRICTIONS_HEADS_DEPARTMENT", false),
      useExpRestrictionsOther: bool("USE_EXP_RESTRICTIONS_OTHER", false),
      useExpRestrictionsAdminBypass: bool("USE_EXP_RESTRICTIONS_ADMIN_BYPASS", false),
      enforceHumanAuthority: bool("ENFORCE_HUMAN_AUTHORITY", true),
      disableHumanMood: bool("DISABLE_HUMAN_MOOD", false), nearDeathExperience: bool("NEAR_DEATH_EXPERIENCE", true),
      silentAi: bool("SILENT_AI", false),
      secondClickLimit: num("SECOND_CLICK_LIMIT", 15), minuteClickLimit: num("MINUTE_CLICK_LIMIT", 400),
      kickInactive: bool("KICK_INACTIVE", false),
      afkPeriod: num("AFK_PERIOD", 600),
      disableSecborg: bool("DISABLE_SECBORG", false),
      disablePeaceborg: bool("DISABLE_PEACEBORG", false),
      silentBorg: bool("SILENT_BORG", false),
      ghostInteraction: bool("GHOST_INTERACTION", false),
      bombCap: { devastation: num("BOMB_CAP_DEVASTATION", 20), heavy: num("BOMB_CAP_HEAVY", 40), light: num("BOMB_CAP_LIGHT", 80), flash: num("BOMB_CAP_FLASH", 80) },
      pollMinimumHours: num("POLL_MINIMUM_HOURS", 5),
      allowedRandomEvents: bool("RANDOM_EVENTS", true),
      allowAi: bool("ALLOW_AI", true),
      norespawn: bool("NORESPAWN", true),
      guestBan: bool("GUEST_BAN", true),
      panicBunker: bool("PANIC_BUNKER", false),
      forbidSinguloPossession: bool("FORBID_SINGULO_POSSESSION", false),
      invokeYoutubedl: env("INVOKE_YOUTUBEDL"),
      youtubedlProxy: env("YOUTUBEDL_PROXY"),
      musicHosts: list("MUSIC_HOSTS").map((h) => h.toLowerCase()),
      panicBunkerMessage: process.env.PANIC_BUNKER_MESSAGE ?? "Sorry but the server is currently not accepting connections from never before seen players.",
      allowHolidays: bool("ALLOW_HOLIDAYS", true),
      forceRandomNames: bool("FORCE_RANDOM_NAMES", false),
      forceRandomNamesAndAppearances: bool("FORCE_RANDOM_NAMES_AND_APPEARANCES", false),
      awayMissions: list("AWAY_MISSIONS"),
      gatewayDelayMinutes: num("GATEWAY_DELAY_MINUTES", 20),
      roundstartRaces: list("ROUNDSTART_RACES"),
      stationName: env("STATIONNAME"),
      lavalandBudget: num("LAVALAND_BUDGET", 60),
      spaceBudget: num("SPACE_BUDGET", 16),
      ghostRoleBudget: num("GHOST_ROLE_BUDGET", 20),
      seedShip: bool("SEED_SHIP", true),
      frontierInfluence: num("FRONTIER_INFLUENCE", 1000),
      frontierMinutes: num("FRONTIER_MINUTES", 150),
      frontierRespawnMinutes: num("FRONTIER_RESPAWN_MINUTES", 3),
      frontierRivals: bool("FRONTIER_RIVALS", true),
      frontierUpkeep: bool("FRONTIER_UPKEEP", true),
      frontierCamps: bool("FRONTIER_CAMPS", true),
      frontierTrouble: bool("FRONTIER_TROUBLE", true),
      frontierTurncoats: bool("FRONTIER_TURNCOATS", true),
      frontierAilments: bool("FRONTIER_AILMENTS", true),
      allGhostRoles: bool("ALL_GHOST_ROLES", false),
      roundstartNoHardCheck: list("ROUNDSTART_NO_HARD_CHECK"),
      roundstartTraits: bool("ROUNDSTART_TRAITS", true),
      joinWithMutantHumans: bool("JOIN_WITH_MUTANT_HUMANS", false),
      humansNeedSurnames: bool("HUMANS_NEED_SURNAMES", false),
      allowAdminAsaycolor: bool("ALLOW_ADMIN_ASAYCOLOR", true),
      autoDeadminPlayers: bool("AUTO_DEADMIN_PLAYERS", false),
      autoDeadminAntagonists: bool("AUTO_DEADMIN_ANTAGONISTS", false),
      autoDeadminHeads: bool("AUTO_DEADMIN_HEADS", false),
      autoDeadminSecurity: bool("AUTO_DEADMIN_SECURITY", false),
      autoDeadminSilicons: bool("AUTO_DEADMIN_SILICONS", false),
      revivalPodPlants: bool("REVIVAL_POD_PLANTS", true),
      hardPopcap: num("HARD_POPCAP", 0),
      extremePopcap: num("EXTREME_POPCAP", 0),
      softPopcap: num("SOFT_POPCAP", 0),
      softPopcapMessage: env("SOFT_POPCAP_MESSAGE", "Be warned that the server is currently serving a high number of users, consider using alternative game servers."),
      hardPopcapMessage: env("HARD_POPCAP_MESSAGE", "The server is currently serving a high number of users, You cannot currently join. You may wait for the number of living crew to decline, observe, or find alternative servers."),
      minimalAccessThreshold: num("MINIMAL_ACCESS_THRESHOLD", 20),
      jobsHaveMinimalAccess: bool("JOBS_HAVE_MINIMAL_ACCESS", false),
      assistantsHaveMaintAccess: bool("ASSISTANTS_HAVE_MAINT_ACCESS", false),
      securityHasMaintAccess: bool("SECURITY_HAS_MAINT_ACCESS", false),
      everyoneHasMaintAccess: bool("EVERYONE_HAS_MAINT_ACCESS", false),
      secStartBrig: bool("SEC_START_BRIG", true),
      securityScalingCoeff: num("SECURITY_SCALING_COEFF", 8),
      greyAssistants: bool("GREY_ASSISTANTS", false),
      serverSqlName: env("SERVERSQLNAME"),
      seeOwnNotes: bool("SEE_OWN_NOTES", false),
      automuteOn: bool("AUTOMUTE_ON", false),
      allowAdminOoccolor: bool("ALLOW_ADMIN_OOCCOLOR", true),
      allowVoteRestart: bool("ALLOW_VOTE_RESTART", true),
      allowVoteMode: bool("ALLOW_VOTE_MODE", true),
      allowVoteMap: bool("ALLOW_VOTE_MAP", true),
      voteDelay: num("VOTE_DELAY", 6000),
      votePeriod: num("VOTE_PERIOD", 600),
      noDeadVote: bool("NO_DEAD_VOTE", false),
      defaultNoVote: bool("DEFAULT_NO_VOTE", false),
      maprotation: bool("MAPROTATION", true),
      maprotateChanceDelta: num("MAPROTATIONCHANCEDELTA", 0.75),
      preferenceMapVoting: bool("PREFERENCE_MAP_VOTING", true),
      noteFreshDays: num("NOTE_FRESH_DAYS", 91.31055),
      noteStaleDays: num("NOTE_STALE_DAYS", 365.2422),
      defaultLaws: num("DEFAULT_LAWS", 0),
      siliconLawsFile: env("SILICON_LAWS_FILE", "server/data/original-config/silicon_laws.txt"),
      randomLaws: list("RANDOM_LAWS"),
      lawWeights: Object.fromEntries(list("LAW_WEIGHTS").map((p) => p.split(":")).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), Number(v) || 0])),
      siliconMaxLawAmount: num("SILICON_MAX_LAW_AMOUNT", 12),
      maxLawLen: num("MAX_LAW_LEN", 1024),
    },
  };
  // NO dev login in prod. Not even if you ask nicely. Not even if your config says so
  if (IS_PRODUCTION && cfg.auth.devLogin) {
    console.warn("[config] devLogin is not allowed in production; disabling it");
    cfg.auth.devLogin = false;
  }
  const secrets: Secrets = {
    session: env("SESSION_SECRET"),
    discordClient: env("DISCORD_CLIENT_SECRET"),
    databasePassword: env("DB_PASSWORD"),
    // comms_key/ValidateAndSet(): not the sample password, and longer than six characters
    commsKey: ((k) => (k !== "default_pwd" && k.length > 6 ? k : ""))(env("COMMS_KEY")),
  };
  const weak = weakSessionSecret(secrets.session);
  if (weak && IS_PRODUCTION) {
    // Every session is signed with this. A secret anyone can read or guess lets anyone sign in as anyone, admins included
    throw new Error(`VMSTATION_SESSION_SECRET ${weak}. Put a random one in .env.local (openssl rand -hex 32, or run python3 tools/setup_env.py)`);
  }
  if (!secrets.session) {
    // Outside production: one for this run, so nothing is ever signed with an empty secret
    secrets.session = devSecret ??= randomBytes(32).toString("hex");
    console.warn("[config] VMSTATION_SESSION_SECRET is not set: using a random one for this run (sessions end when the server restarts)");
  }
  for (const old of ["LOG_RETENTION_DAYS", "LOG_RETENTION_ROUNDS"])
    if (limit(old)) console.warn(`[config] VMSTATION_${old} is no longer read: VMSTATION_${old.replace("LOG", "DB")} is for the logs and the database both`);
  if (cfg.auth.devLogin) console.warn(`[config] DEV LOGIN IS ON: anyone who can reach this server signs in under any name${cfg.auth.devLoginRank ? `, as ${cfg.auth.devLoginRank}` : ""}. Never on a public address`);
  if (IS_PRODUCTION && !Object.keys(users).length) console.warn("[config] VMSTATION_ADMINS is empty: nobody is an admin. Name yourself by Discord user id in .env.local (id:gamemaster)");
  for (const name of Object.keys(users)) {
    if (IS_PRODUCTION && !/^\d+$/.test(name)) console.warn(`[config] VMSTATION_ADMINS: "${name}" is a Discord username. Usernames can change hands; name admins by Discord user id`);
  }
  if (cfg.server.trustProxy && /^http:/i.test(cfg.server.publicUrl) && IS_PRODUCTION) {
    console.warn("[config] VMSTATION_TRUST_PROXY is set but VMSTATION_PUBLIC_URL is http: players behind the proxy use https, so set the https address");
  }
  secretStore = secrets;
  return cfg;
}

/**
 * The secrets are kept out of `settings`: SDQL2's CFG and View Variables walk that object, so whoever holds DEBUG
 * reads everything in it. Here they are reachable only by the modules that import this function
 */
interface Secrets {
  /** VMSTATION_SESSION_SECRET: signs the session tokens */
  session: string;
  /** VMSTATION_DISCORD_CLIENT_SECRET */
  discordClient: string;
  /** VMSTATION_DB_PASSWORD */
  databasePassword: string;
  /** COMMS_KEY: the password world topics from other servers must give */
  commsKey: string;
}
let secretStore: Secrets;
export function secret(name: keyof Secrets): string {
  return secretStore[name];
}

/** Why a session secret must not be used, or null */
export function weakSessionSecret(secret: string): string | null {
  if (!secret) return "is not set";
  if (/^change-me/i.test(secret)) return "is still the placeholder";
  if (secret.length < 32) return "is shorter than 32 characters";
  return null;
}
let devSecret: string | undefined;

export let settings = loadSettings();
export function reloadSettings() {
  settings = loadSettings();
  return settings;
}
