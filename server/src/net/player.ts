// a Player is one connected person. What byond called a /client.
// It owns the "what has this person seen" bookkeeping so we only send them what changed.
import type { AdminHelp } from "../admin/ahelp";
import { Trait } from "../engine/traits";
import type { Client as ColyseusClient } from "@colyseus/core";
import { S2C, type Appearance, type LightingPacket, type PictureWindow, PICTURE_OFFSET, type AtomSnapshot, type AtomMove, type ChatMessage, type FramePacket, type FxPacket, type HudPacket, type SoundPacket, type UIWindowPacket, type StatTab, type Overlay, type WeatherOverlay, ChatType, JoblessRole } from "@vmstation/shared";
import { world } from "../engine/world";
import { BLIND, SEE_MOBS, SEE_OBJS, SEE_THRU, SEE_TURFS, type ClickIntercept, type Mob } from "../engine/mob";
import type { Atom } from "../engine/atom";
import type { Turf } from "../engine/turf";
import type { Movable } from "../engine/movable";
import type { AdminRank } from "../config";
import { rightsOf } from "../admin/rights";
import { log, LogCategory } from "../log";
import { game } from "../game/hooks";
import { syncMind } from "../game/mind";
import { soundFile } from "../engine/sound_files";

/** What altClickKey can be: the keys that nothing else uses */
export const ALT_CLICK_KEYS = ["Space", "I", "J", "K", "L", "N", "P", "U", "None"];
/** SAVEFILE_VERSION_MAX: 1, hotkeys on by default */
export const SAVEFILE_VERSION_MAX = 1;
import type { Mind } from "../game/mind";
import type { PictureInPicture } from "../game/picture_in_picture";
import { mirageTurf, TRANSITIONEDGE } from "../game/space_transition";
import { gridOf, TILE_FULLBRIGHT, TILE_MISSING, TILE_OPAQUE, type LevelGrid } from "../engine/grids";
import { traceLights, type LightTrace } from "../engine/kernels/lighting";
import { JobKind, lightingLayout, readLighting, writeLighting } from "../threads/jobs";
import type { PoolJob } from "../threads/pool";
import { TimerId } from "../engine/datum";

/** What besides mobs the data HUDs tag: mechs, electrified airlocks and launchpads */
const HUD_TYPES = ["/obj/mecha", "/obj/machinery/door/airlock", "/obj/machinery/launchpad"];
const hudTypeCache = new Map<string, boolean>();
/** Whether the data HUDs tag a type (HUD_TYPES), kept per type */
function hudTyped(type: string): boolean {
  let hit = hudTypeCache.get(type);
  if (hit === undefined) hudTypeCache.set(type, (hit = HUD_TYPES.some((t) => type.startsWith(t))));
  return hit;
}
export const VIEW_HALF_W = 7; // 15x15 like the original config. DEFAULT_VIEW 15x15
export const VIEW_HALF_H = 7;

interface Known {
  v: number;
  mv: number;
  x: number;
  y: number;
  /** How far off its own tile it was sent: in the view itself, in a picture-in-picture window (PICTURE_OFFSET) or past
   *  the edge of space */
  shift: number;
  shiftY: number;
  /** The last frame it was seen in (Player.frameNo) */
  at: number;
}

/**
 * What a player's frame found on one tile, so that the next frame, if the tile hasn't changed (Turf.viewVersion), need
 * not ask its atoms again. Atoms whose sending can change with nothing on the tile changing are asked every frame:
 * mobs and what the data HUDs tag (their HUD icons) and anything only some can see (visibleTo())
 */
interface TileScan {
  /** The frame it was last scanned or found unchanged in */
  frame: number;
  version: number;
  inSight: boolean;
  /** What was sent and is asked nothing more while the tile is unchanged */
  steady: Known[];
  /** What is asked every frame, in the tile's order */
  asked: Atom[];
  /** Whether anything steady was let through: a tile out of sight shows then */
  shown: boolean;
}

/** The backbag preferences (GLOB.backbaglist) */
export enum Backbag {
  DepartmentBackpack = "Department Backpack",
  DepartmentSatchel = "Department Satchel",
  DepartmentDuffelBag = "Department Duffel Bag",
  GreyBackpack = "Grey Backpack",
  GreySatchel = "Grey Satchel",
  GreyDuffelBag = "Grey Duffel Bag",
  LeatherSatchel = "Leather Satchel",
}

/** The security departments an officer may prefer to be posted to (GLOB.security_depts_prefs) */
export enum SecurityDepartment {
  Random = "Random",
  None = "None",
  Engineering = "Engineering",
  Medical = "Medical",
  Science = "Science",
  Supply = "Supply",
}

/** GLOB.uplink_spawn_loc_list: the items a traitor's uplink can be hidden in */
export enum UplinkSpawnLoc {
  Pda = "PDA",
  Radio = "Radio",
  /** Like a real spy! */
  Pen = "Pen",
}

/** The parallax preference (PARALLAX_INSANE to PARALLAX_DISABLE) */
export enum ParallaxPref {
  Insane = -1,
  High = 0,
  Med = 1,
  Low = 2,
  Disable = 3,
}

/** apply_parallax_pref(): how many of the four layers the preference draws (layer_1, layer_2, the planet, layer_3) */
export function parallaxLayersMax(pref: number | null | undefined): number {
  switch (pref) {
    case ParallaxPref.Insane:
      return 4;
    case ParallaxPref.Med:
      return 2;
    case ParallaxPref.Low:
      return 1;
    case ParallaxPref.Disable:
      return 0;
    default:
      return 3;
  }
}

/** GLOB.available_ui_styles: the HUD icon sets, by name */
export const UI_STYLES: Readonly<Record<string, string>> = {
  Midnight: "icons/mob/screen_midnight",
  Retro: "icons/mob/screen_retro",
  Plasmafire: "icons/mob/screen_plasmafire",
  Slimecore: "icons/mob/screen_slimecore",
  Operative: "icons/mob/screen_operative",
  Clockwork: "icons/mob/screen_clockwork",
};
/** ui_style2icon() */
export const uiStyle2Icon = (style: string | null | undefined): string => (style && UI_STYLES[style]) || UI_STYLES.Midnight;

/** GHOST_ACCS_*: how much of its body a ghost shows */
export enum GhostAccs {
  None = "none",
  Dir = "dir",
  Full = "full",
}
/** GHOST_OTHERS_*: how other people's ghosts look */
export enum GhostOthers {
  Simple = "simple",
  DefaultSprite = "default",
  TheirSetting = "their",
}

/** /datum/preferences: what a player has set, saved between rounds. The character fields are the current slot's */
export interface Preferences {
  /** default_slot: the character slot in use */
  defaultSlot: number;
  /** prefs.lastchangelog: the changelog this player last read (its hash). Empty until they've seen one */
  lastChangelog?: string;
  realName: string;
  /** be_random_name */
  randomName: boolean;
  /** be_random_body */
  randomBody: boolean;
  gender: "male" | "female" | "plural";
  age: number;
  species: string;
  skinTone: string;
  hairStyle: string;
  hairColor: string;
  facialHairStyle: string;
  facialHairColor: string;
  eyeColor: string;
  underwear: string;
  undershirt: string;
  socks: string;
  backpack: Backbag;
  /** features["mcolor"] */
  mutantColor: string;
  /** features: the mutant bodyparts picked, and "ethcolor" */
  features: Record<string, string>;
  /** prefered_security_department */
  preferedSecurityDepartment: SecurityDepartment;
  /** preferred_ai_core_display: the screen the AI core shows (GLOB.ai_core_display_screens, or one of the LLM cores) */
  preferredAiCoreDisplay: string;
  /** uplink_spawn_loc: where a traitor's uplink is hidden */
  uplinkSpawnLoc: UplinkSpawnLoc;
  jobPrefs: Record<string, "high" | "medium" | "low" | "never">;
  /** custom_names: the names picked for roles (the clown, the AI, the chaplain's religion and deity...) */
  customNames?: Record<string, string>;
  joblessRole: JoblessRole;
  quirks: string[];

  beSpecial: string[];
  /** toggles MIDROUND_ANTAG: can be made an antagonist when a round converts to another mode */
  allowMidroundAntag: boolean;
  /** UI_style */
  uiStyle: string;
  /** buttons_locked: new action buttons start locked in place */
  buttonsLocked: boolean;
  /** hotkeys: the Hotkeys macro set instead of typing into the input bar. vmstation: on by default, so a player joins
   *  with the game focused and Tab moves to the chat (the original started off, typing into the input bar) */
  hotkeys: boolean;
  /** vmstation: a key that makes clicks alt-clicks while it's held, for the desktops that keep Alt-click to themselves */
  altClickKey: string;
  /** savefile_version, as far as this port's preferences go: update_preferences() brings older savefiles up to date */
  savefileVersion: number;
  /** tgui_fancy / tgui_lock */
  tguiFancy: boolean;
  tguiLock: boolean;
  /** windowflashing: the window flashes for admin PMs, ghost polls and the round starting */
  windowFlashing: boolean;
  ghostForm: string;
  ghostOrbit: string;
  /** parallax: PARALLAX_INSANE (-1) to PARALLAX_DISABLE (3); null is PARALLAX_HIGH */
  parallax?: number | null;
  /** pda_color: the PDA interface's background */
  pdaColor: string;
  /** pda_style: the PDA interface's font (GLOB.pda_styles) */
  pdaStyle: string;
  ghostAccs: GhostAccs;
  ghostOthers: GhostOthers;
  /** ghost_hud: the ghost's buttons on screen */
  ghostHud: boolean;
  /** inquisitive_ghost: clicking things as a ghost examines them */
  inquisitiveGhost: boolean;
  /** chat_toggles CHAT_GHOSTEARS / SIGHT / WHISPER / RADIO / PDA: hear it everywhere as a ghost */
  ghostEars: boolean;
  ghostSight: boolean;
  ghostWhispers: boolean;
  ghostRadio: boolean;
  ghostPda: boolean;
  /** toggles DISABLE_DEATHRATTLE / DISABLE_ARRIVALRATTLE, stored the right way round */
  deathrattle: boolean;
  arrivalrattle: boolean;
  /** toggles SOUND_MIDI, SOUND_LOBBY, SOUND_INSTRUMENTS, SOUND_AMBIENCE, SOUND_SHIP_AMBIENCE, SOUND_ANNOUNCEMENTS */
  hearMidis: boolean;
  /** The admin music volume, 0 to 100: the chat's slider, and Admin Music Volume in the preferences */
  adminMusicVolume: number;
  lobbyMusic: boolean;
  hearInstruments: boolean;
  hearAmbience: boolean;
  hearShipAmbience: boolean;
  hearAnnouncements: boolean;
  /** toggles MEMBER_PUBLIC: the membership shown in OOC */
  memberPublic: boolean;
  /** toggles INTENT_STYLE: clicking an intent picks it rather than cycling */
  intentStyle: boolean;
  ooccolor: string;
  /** asaycolor: an admin's colour in asay */
  asaycolor: string;
  /** chat_toggles CHAT_OOC, CHAT_DEAD, CHAT_PRAYER, CHAT_RADIO, CHAT_PULLR and CHAT_BANKCARD: seeing OOC; and, for admins,
   * deadchat, prayers and radio chatter; pull request announcements; and the pay notices from your ID */
  listenOoc: boolean;
  listenDeadchat: boolean;
  listenPrayers: boolean;
  listenRadio: boolean;
  seePullRequests: boolean;
  listenBankCard: boolean;
  /** toggles SOUND_ADMINHELP / SOUND_PRAYERS: admins hear a sound when an adminhelp or a chaplain's prayer comes in */
  soundAdminhelp: boolean;
  soundPrayers: boolean;
  /** toggles ANNOUNCE_LOGIN: an admin's login is announced to the other admins */
  announceLogin: boolean;
  /** toggles COMBOHUD_LIGHTING: the combo HUD makes everything full-bright */
  comboHudLighting: boolean;
  /** toggles DEADMIN_ALWAYS, DEADMIN_ANTAGONIST, DEADMIN_POSITION_HEAD / SECURITY / SILICON */
  deadminAlways: boolean;
  deadminAntagonist: boolean;
  deadminHead: boolean;
  deadminSecurity: boolean;
  deadminSilicon: boolean;
  /** The keys whose OOC messages are hidden */
  ignoring: string[];
  /** preferred_map: the map counted for this player in map rotation and map votes they sit out */
  preferredMap: string | null;
  /** chat_on_map, max_chat_length, see_chat_non_mob: runechat over speakers' heads, how long, and for things too */
  chatOnMap: boolean;
  maxChatLength: number;
  seeChatNonMob: boolean;
  /** see_rc_emotes, chat_on_ghosts: runechat for emotes, and for ghosts' (later tgstation's) */
  seeRcEmotes: boolean;
  chatOnGhosts: boolean;
  /** uses_glasses_colour: coloured glasses tint the view. Off by default, toggled by alt-clicking worn glasses */
  usesGlassesColour: boolean;
  /** clientfps: frames a second the client draws, 0 for the server's tick rate */
  clientfps: number;
  /** ambientocclusion: the drop shadow over the game world */
  ambientOcclusion: boolean;
  /** auto_fit_viewport: the map stretches to fit the window */
  autoFitViewport: boolean;
  /** widescreenpref */
  widescreenPref: boolean;
  /** action_buttons_screen_locs: where locked action buttons were moved to, by "name_id" */
  actionButtonsScreenLocs: Record<string, string>;
  /** The pAI personality saved from the recruitment window (the original's separate pai.sav) */
  paiCandidate?: { name: string; description: string; role: string; comments: string };
}

/** The chat's default admin music volume (defaultMusicVolume), in percent */
export const ADMIN_MUSIC_VOLUME_DEFAULT = 25;

export function defaultPreferences(name: string): Preferences {
  return {
    defaultSlot: 1,
    realName: name,
    randomName: false,
    randomBody: false,
    gender: "male",
    age: 30,
    species: "human",
    skinTone: "caucasian1",
    hairStyle: "Bald",
    hairColor: "#000000",
    facialHairStyle: "Shaved",
    facialHairColor: "#000000",
    eyeColor: "#000000",
    underwear: "Nude",
    undershirt: "Nude",
    socks: "Nude",
    backpack: Backbag.DepartmentBackpack,
    mutantColor: "#ffffff",
    features: { ethcolor: "9c3030", tail_lizard: "Smooth", tail_human: "None", snout: "Round", horns: "None", ears: "None", wings: "None", frills: "None", spines: "None", body_markings: "None", legs: "Normal Legs", moth_wings: "Plain", moth_markings: "None" },
    preferedSecurityDepartment: SecurityDepartment.Random,
    preferredAiCoreDisplay: "Blue",
    uplinkSpawnLoc: UplinkSpawnLoc.Pda,
    jobPrefs: {},
    joblessRole: JoblessRole.BeRandomJob,
    quirks: [],
    beSpecial: [],
    allowMidroundAntag: true,
    uiStyle: "Midnight",
    buttonsLocked: false,
    hotkeys: true,
    altClickKey: ALT_CLICK_KEYS[0],
    savefileVersion: SAVEFILE_VERSION_MAX,
    tguiFancy: true,
    tguiLock: true,
    windowFlashing: true,
    ghostForm: "ghost",
    ghostOrbit: "circle",
    pdaColor: "#808000",
    pdaStyle: "Monospaced",
    ghostAccs: GhostAccs.Full,
    ghostOthers: GhostOthers.TheirSetting,
    ghostHud: true,
    inquisitiveGhost: true,
    ghostEars: true,
    ghostSight: true,
    ghostWhispers: true,
    ghostRadio: true,
    ghostPda: true,
    deathrattle: true,
    arrivalrattle: true,
    hearMidis: true,
    adminMusicVolume: ADMIN_MUSIC_VOLUME_DEFAULT,
    lobbyMusic: true,
    hearInstruments: true,
    hearAmbience: true,
    hearShipAmbience: true,
    hearAnnouncements: true,
    memberPublic: true,
    intentStyle: true,
    ooccolor: "#c43b23",
    asaycolor: "#ff4500",
    listenOoc: true,
    listenDeadchat: true,
    listenPrayers: true,
    listenRadio: true,
    seePullRequests: true,
    listenBankCard: true,
    soundAdminhelp: true,
    soundPrayers: true,
    announceLogin: false,
    comboHudLighting: false,
    deadminAlways: false,
    deadminAntagonist: false,
    deadminHead: false,
    deadminSecurity: false,
    deadminSilicon: false,
    ignoring: [],
    preferredMap: null,
    chatOnMap: true,
    maxChatLength: 110,
    seeChatNonMob: true,
    seeRcEmotes: true,
    chatOnGhosts: true,
    usesGlassesColour: false,
    clientfps: 60,
    ambientOcclusion: true,
    autoFitViewport: false,
    widescreenPref: true,
    actionButtonsScreenLocs: {},
  };
}

/** What an atom looks like to one viewer: some things differ from one to the next (other ghosts, hallucinations) */
export function appearanceTo(viewer: Mob, a: Atom): Appearance {
  const own = (a as Atom & { appearanceFor?(m: Mob): Appearance }).appearanceFor?.(viewer) ?? a.appearance();
  return game.viewerAppearance(viewer, a, own);
}

/** A view's lighting block, gathered from the grids, before the trace works out what of it is sent */
export interface LightingJob {
  x0: number;
  y0: number;
  w: number;
  h: number;
  sw: number;
  sh: number;
  op: Uint8Array;
  full: Uint8Array;
  sight: Uint8Array | null;
  sources: LightingPacket["sources"];
}

/** The trace's scratch arrays on this thread, grown to the largest block yet */
let scratch = { n: 0, lit: new Uint8Array(0), needed: new Uint8Array(0), blockers: new Int32Array(0), opaque: new Uint8Array(0), fullbright: new Uint8Array(0) };

/** The trace's input for a job, to run on this thread */
function lightTraceFor(job: LightingJob): LightTrace {
  const n = job.w * job.h;
  if (scratch.n < n) scratch = { n, lit: new Uint8Array(n), needed: new Uint8Array(n), blockers: new Int32Array(n), opaque: new Uint8Array(n), fullbright: new Uint8Array(n) };
  const count = job.sources.length;
  const col = new Int32Array(count);
  const row = new Int32Array(count);
  const range = new Float64Array(count);
  for (let s = 0; s < count; s++) {
    col[s] = job.sources[s].x - job.x0;
    row[s] = job.y0 - job.sources[s].y;
    range[s] = job.sources[s].range;
  }
  return {
    w: job.w, h: job.h, margin: LIGHT_MARGIN, op: job.op, full: job.full, sight: job.sight, sw: job.sw, sh: job.sh,
    count, col, row, range,
    opaqueOut: scratch.opaque, fullbrightOut: scratch.fullbright, keptOut: new Uint8Array(count),
    scratchLit: scratch.lit, scratchNeeded: scratch.needed, scratchBlockers: scratch.blockers,
  };
}

const latin1 = new TextDecoder("latin1");

/** The lighting packet from a job and what its trace worked out */
export function finishLighting(job: LightingJob, opaque: Uint8Array, fullbright: Uint8Array, kept: Uint8Array): LightingPacket {
  const n = job.w * job.h;
  return {
    x0: job.x0, y0: job.y0, w: job.w, h: job.h,
    opaque: latin1.decode(opaque.subarray(0, n)),
    fullbright: latin1.decode(fullbright.subarray(0, n)),
    sources: job.sight ? job.sources.filter((_, s) => kept[s]) : job.sources,
  };
}

/** How far past the view lightingAround() looks for lights and what stops them: the longest light's reach */
const LIGHT_MARGIN = 9;

export class Player {
  /** unique-ish name used for logs, bans, ownership. Like byond's userkey */
  userkey: string;
  /** "Bob" or whatever they typed */
  key: string;
  discordId: string;
  avatar: string | null;
  rank: string | null;
  /** Colyseus connection. Swapped on reconnect */
  conn: ColyseusClient | null = null;
  mob: Mob | null = null;
  /** click_intercept: takes the mob's clicks before anything else (the camera consoles, buildmode) */
  clickIntercept: ClickIntercept | null = null;
  prefs: Preferences;
  /** The IANA time zone of the player's browser, for the server schedule's times */
  timezone = "UTC";
  connectedAt = Date.now();
  /** keys_held: the keys down now (by their BYOND names), each with the world.time it went down */
  keysHeld = new Map<string, number>();
  /** last_turn: the world.time until which a Ctrl+direction turn is refused */
  lastTurn = 0;
  /** client.inactivity: when this player last sent any input */
  lastInput = Date.now();
  /** is_afk(): no input for ten minutes */
  isAfk(duration = 10 * 60_000): boolean {
    return Date.now() - this.lastInput > duration;
  }
  /** prefs.exp: minutes played by job, role and category, loaded from the database */
  exp: Record<string, number> = {};
  /** player_age: the days since this player's first connection; -1 when there's no database to tell */
  playerAge = -1;
  /** prefs.db_flags: the player table's flags (DB_FLAG_EXEMPT) */
  dbFlags = 0;
  /** Minutes played alive */
  get livingMinutes(): number {
    return this.exp.Living ?? 0;
  }
  /** Minutes played as a ghost */
  get ghostMinutes(): number {
    return this.exp.Ghost ?? 0;
  }
  /** Deadminned admins keep the rank here but rank becomes null */
  holdRank: string | null = null;
  /** The Discord username the settings may name an admin by */
  username = "";
  /** holder.fakekey: the key shown in place of theirs in Stealth Mode */
  fakekey: string | null = null;
  /** client.screen: screen objects that belong to the client rather than its mob (build mode's buttons), and what
   *  clicking each does */
  screen = new Map<string, NonNullable<HudPacket["screenObjs"]>[number] & { click(p: Player, mods: { button?: unknown; shift?: unknown; ctrl?: unknown; alt?: unknown }): void }>();
  /** The picture-in-picture windows on the screen */
  pictures = new Set<PictureInPicture>();
  /** client.images: overlays only this client sees, on the atoms they're on */
  images = new Map<Atom, Overlay[]>();
  /** AI_Interact: as an admin ghost, use machines as an AI would */
  aiInteract = false;
  /** muted from ooc etc. Bitflags like the original */
  muted = 0;
  /** current_ticket: the adminhelp ticket open for this client */
  currentTicket: AdminHelp | null = null;
  /** The Adminhelp verb is taken away while this is set, and given back when the timer runs out */
  adminhelpBlocked = false;
  adminhelpTimer: TimerId | null = null;
  /** ban_cache: the roles this client is banned from, built on login */
  banCache: Set<string> | undefined = undefined;
  /** Last time they said something in ooc, for spam checks */
  /** handle_spam_prevention(): messages sent since the count last reset, and when it next resets (world.time) */
  totalMessageCount = 0;
  totalCountReset = 0;
  /** The last message sent, and how many times in a row */
  lastMessage = "";
  lastMessageCount = 0;
  /** They're in the lobby (not in a mob on the map) */
  inLobby = true;
  /** This is an admin's web admin panel (/admin), not a player: it is in world.panels, and its mob is only a camera */
  inPanel = false;
  /** The panel's map is open. Nothing of the map is sent while it isn't */
  watching = false;
  ready = false;
  /** ineligible_for_roles: check_preferences() has told them their job preferences can't get them a role */
  ineligibleForRoles = false;
  /** new_player.mind: the mind a readied player takes into their character at round start */
  mind: Mind | null = null;
  /** Active cluwne ban, if any (forced to be a cluwne until this time) */
  cluwneUntil = 0;
  /** Role bans: role -> expiry ms (0 = forever) */
  roleBans = new Map<string, { until: number; reason: string }>();

  /** is_banned_from(): a role ban that hasn't run out (0 is permanent) */
  isRoleBanned(role: string): boolean {
    const ban = this.roleBans.get(role);
    return !!ban && (ban.until === 0 || ban.until > Date.now());
  }
  ip = "";

  private known = new Map<number, Known>();
  /** buildFrame(): which frame this is, what the last frames found on each tile, and what they were found with */
  private frameNo = 0;
  private tileScans = new Map<number, TileScan>();
  private lastScanKey: string | null = null;
  /** Whether an atom is on this client's map (it was sent and not taken back): what BYOND lets you click */
  onScreen(a: Atom): boolean {
    return this.known.has(a.id);
  }
  /** Last hud icons sent per atom (json), so we only resend when they change */
  private knownHuds = new Map<number, string>();
  private lastEye = "";
  /** buildFrame(): the looping animations of atoms the frame added */
  private pendingAnimations: FxPacket[] = [];
  private lastLightingAlpha = 255;
  private lastLighting = "";
  /** The lighting the worker pool worked out for this tick's frame, and the stamp and sight it was worked out from */
  private preparedLighting: { stamp: string; sight: Uint8Array | null; packet: LightingPacket } | null = null;
  /** lightingStamp() and the sight mask the lighting last sent was worked out with */
  private lastLightingStamp: string | null = null;
  private lastLightingSight: Uint8Array | null = null;
  /** client.view: half the view width. 7 is the normal 15x15, ghosts can look further (View Range) */
  viewRange = VIEW_HALF_W;
  private lastViewRange = VIEW_HALF_W;
  setViewRange(half: number) {
    this.viewRange = half;
  }
  /** client.pixel_x / pixel_y: the camera pushed off the eye, in pixels (binoculars) */
  pixelX = 0;
  pixelY = 0;
  /** active_mousedown_item: what took the last MouseDown, told of the MouseDrag and MouseUp after it */
  activeMousedownItem: import("../engine/item").Item | null = null;
  /** selected_target: what a held press keeps clicking, and where on it */
  selectedTarget: { object: import("../engine/atom").Atom; params: Record<string, number> } | null = null;
  /** mouseParams and mouseObject: where the mouse was at its last press, drag or release */
  mouseParams: Record<string, number> | null = null;
  mouseObject: import("../engine/atom").Atom | null = null;
  private chatQueue: ChatMessage[] = [];
  private hudDirty = true;
  private lastStat = "";
  private lastMaskKey = "";
  private lastPictures: string | null = null;
  private lastStaticKey = "";
  private lastAiDetectKey = "";
  private lastWeatherKey = "";
  statTick = 0;

  constructor(userkey: string, key: string, discordId: string, avatar: string | null, rank: AdminRank | null) {
    this.userkey = userkey;
    this.key = key;
    this.discordId = discordId;
    this.avatar = avatar;
    this.rank = rank;
    this.prefs = defaultPreferences(key);
  }

  get connected() {
    return !!this.conn;
  }

  send(type: string, payload: unknown) {
    try {
      this.conn?.send(type, payload);
    } catch {
      // Socket died mid send. It happens, the leave handler cleans up
    }
  }

  // ---- chat ----
  toChat(html: string, type: ChatType = ChatType.Info) {
    // to_chat(): line breaks become <br>, and a tab eight spaces
    this.chatQueue.push({ html: html.replace(/\n/g, "<br>").replace(/\t/g, "&nbsp;".repeat(8)), type });
    if (this.chatQueue.length > 500) this.chatQueue.shift();
  }

  sendSound(pkt: SoundPacket) {
    if (pkt.file && !pkt.url) pkt = { ...pkt, file: soundFile(pkt.file) };
    this.send(S2C.sound, pkt);
  }

  /** playsound_local(): a sound heard from inside the round, which the deaf don't hear. Stopping one reaches everyone */
  playSoundLocal(pkt: SoundPacket) {
    if (!pkt.stop && this.mob && !this.mob.canHear()) return;
    this.sendSound(pkt);
  }

  /** Effects on something made this tick, which the client hasn't been told about: sent after the frame that adds it */
  private heldFx: FxPacket[] = [];
  sendFx(pkt: FxPacket) {
    const on = pkt.target ?? pkt.id;
    if (on !== undefined && !this.known.has(on)) this.heldFx.push(pkt);
    else this.send(S2C.fx, pkt);
  }

  /** A progress bar over something, `id` telling it from others there; no duration is one that failed */
  sendProgress(target: number, ms: number, id = 0) {
    this.send(S2C.fx, { kind: "flick", id, target, state: "progress", duration: ms });
  }

  private inputRequests = new Map<number, (text: string | null) => void>();
  private nextInputRequest = 1;
  /** winget(client, "input", "text"): the input bar's text, as BYOND's input box reads; null if they don't answer */
  wingetInputText(): Promise<string | null> {
    const id = this.nextInputRequest++;
    return new Promise((resolve) => {
      this.inputRequests.set(id, resolve);
      this.send(S2C.inputGet, { id });
      // a client that never answers (gone, or an old build) reads as an empty box
      setTimeout(() => this.answerInputText(id, null), 2000);
    });
  }
  /** C2S.inputText */
  answerInputText(id: number, text: string | null) {
    const r = this.inputRequests.get(id);
    if (!r) return;
    this.inputRequests.delete(id);
    r(text);
  }
  private pings = new Map<number, number>();
  private nextPing = 1;
  /** client/ping(): how long a message takes to the client and back */
  ping() {
    const id = this.nextPing++;
    this.pings.clear();
    this.pings.set(id, performance.now());
    this.send(S2C.ping, { id });
  }
  /** client/display_ping() */
  answerPing(id: number) {
    const sent = this.pings.get(id);
    if (sent === undefined) return;
    this.pings.delete(id);
    this.toChat(`<span class='notice'>Round trip ping took ${Math.round(performance.now() - sent)}ms</span>`);
  }
  /** winset(client, "input", "text=..."): set the input bar's text */
  winsetInputText(text: string) {
    this.send(S2C.inputSet, { text });
  }

  /** window_flash(): flash the window to get their attention, if their preferences let it (or regardless) */
  windowFlash(ignorePref = false) {
    if (!this.prefs.windowFlashing && !ignorePref) return;
    this.send(S2C.windowFlash, {});
  }

  queueHud() {
    this.hudDirty = true;
  }

  /** mouse_pointer_icon: the icon the map's pointer is drawn with, null for the default */
  private mousePointerIcon: string | null = null;
  /** The pod launcher's pointer, which stands over the mob's own: [mouse_up_icon, mouse_down_icon] */
  private mouseOverrideIcons: [up: string, down: string] | null = null;
  setMousePointer(icon: string | null) {
    if (icon === this.mousePointerIcon) return;
    this.mousePointerIcon = icon;
    if (!this.mouseOverrideIcons) this.send(S2C.mousePointer, { icon });
  }
  setMouseOverride(icons: [up: string, down: string] | null) {
    this.mouseOverrideIcons = icons;
    this.send(S2C.mousePointer, icons ? { icon: icons[0], down: icons[1] } : { icon: this.mousePointerIcon });
  }

  openWindow(pkt: UIWindowPacket) {
    this.send(S2C.uiOpen, pkt);
  }
  updateWindow(id: string, data: unknown) {
    this.send(S2C.uiUpdate, { id, data });
  }
  closeWindow(id: string) {
    this.send(S2C.uiClose, { id });
  }

  /** Where the camera is */
  eyeTurf(): Turf | null {
    if (!this.mob) return null;
    return (this.mob.eye ?? this.mob).getTurf();
  }

  /** holder.admin_signature: who the newscaster and the records consoles take an admin ghost for */
  readonly adminSignature = `Nanotrasen Officer #${Math.floor(Math.random() * 10)}${Math.floor(Math.random() * 10)}${Math.floor(Math.random() * 10)}`;

  /** Holds an admin rank (anything above mentor). Original: client.holder */
  isAdmin(): boolean {
    return !!this.rank && this.rank !== "mentor";
  }
  /** Mentors and every admin can see mentorhelps */
  isMentor(): boolean {
    return !!this.rank;
  }
  /** The original R_* flags this player's rank grants */
  get rights(): number {
    return rightsOf(this.rank);
  }
  /** Original check_rights(): true if any of the flags is held. 0 means any admin */
  checkRights(flags: number): boolean {
    if (!this.isAdmin()) return false;
    return flags === 0 || (this.rights & flags) !== 0;
  }

  /** Forget everything we've sent, used after a reconnect */
  resetView() {
    // Everything is sent afresh. What the new view doesn't hold is still taken off the client's map, by buildFrame()
    for (const k of this.known.values()) k.shift = NaN;
    this.tileScans.clear();
    this.knownHuds.clear();
    this.lastEye = "";
    this.lastLightingAlpha = -1;
    this.lastLighting = "";
    this.lastLightingStamp = null;
    this.lastViewRange = -1;
    this.lastMaskKey = "";
    this.lastPictures = null;
    this.lastStaticKey = "";
    this.lastAiDetectKey = "";
    this.lastWeatherKey = "";
    this.hudDirty = true;
    this.lastStat = "";
  }

  /**
   * The lighting this tick's frame will need, as a job for the worker pool (threads/pool.ts), or null when it needs
   * none or it can't be worked out ahead (by the edge of a level). It reads the view as buildFrame() does; what the
   * pool works out is used only if the frame finds the same stamp and sight
   */
  lightingJob(): PoolJob | null {
    this.preparedLighting = null;
    if (!this.conn || (this.inPanel && !this.watching)) return null;
    const eye = this.eyeTurf();
    const mob = this.mob;
    if (!eye || !mob) return null;
    const sight = mob.viewSight();
    const seeTurfs = (sight & SEE_TURFS) !== 0;
    const seeObjs = (sight & SEE_OBJS) !== 0;
    const seeMobs = (sight & SEE_MOBS) !== 0;
    const half = this.viewRange;
    const mask = world.visibleMask(eye.x, eye.y, eye.z, half, half, (seeTurfs && seeObjs && seeMobs) || (sight & SEE_THRU) !== 0);
    const w = half * 2 + 1;
    const x0 = eye.x - half;
    const yTop = eye.y + half;
    const lightSight = seeTurfs || seeObjs || seeMobs ? null : mask;
    const stamp = this.lightingStamp(x0, yTop, w, eye.z);
    if (stamp === null || (stamp === this.lastLightingStamp && lightSight === this.lastLightingSight)) return null;
    const job = this.gatherLighting(x0, yTop, w, w, eye.z, lightSight);
    const count = job.sources.length;
    return {
      kind: JobKind.Lighting,
      bytes: lightingLayout(job.w, job.h, job.sw, job.sh, count).bytes,
      write: (v, at) =>
        writeLighting(v, at, {
          w: job.w, h: job.h, margin: LIGHT_MARGIN, sw: job.sw, sh: job.sh, op: job.op, full: job.full, sight: job.sight,
          col: job.sources.map((s) => s.x - job.x0),
          row: job.sources.map((s) => job.y0 - s.y),
          range: job.sources.map((s) => s.range),
        }),
      read: (v, at) => {
        const out = readLighting(v, at);
        this.preparedLighting = { stamp, sight: lightSight, packet: finishLighting(job, out.opaque, out.fullbright, out.kept) };
      },
    };
  }

  // ---- the big sync. Runs every tick ----
  flush() {
    if (!this.conn) return;
    if (this.chatQueue.length) {
      this.send(S2C.chat, this.chatQueue);
      this.chatQueue = [];
    }
    const onMap = !this.inPanel || this.watching;
    const frame = onMap ? this.buildFrame() : null;
    if (frame) this.send(S2C.frame, frame);
    if (this.heldFx.length) {
      for (const fx of this.heldFx) if (fx.x !== undefined || this.known.has((fx.target ?? fx.id)!)) this.send(S2C.fx, fx);
      this.heldFx = [];
    }
    for (const fx of this.pendingAnimations) this.sendFx(fx);
    if (this.hudDirty && this.mob && onMap) {
      this.hudDirty = false;
      const hud = this.mob.hudData();
      if (this.screen.size) hud.screenObjs = [...(hud.screenObjs ?? []), ...[...this.screen.values()].map(({ click: _click, ...o }) => o)];
      this.send(S2C.hud, { ...hud, actionToggle: this.mob.actionToggleData(), fullscreens: this.mob.fullscreenData(), hudStyle: this.mob.hudVersion, hotkeyUiHidden: this.mob.hotkeyUiHidden, clientColour: this.mob.clientColours[0]?.colour ?? null } satisfies HudPacket);
    }
    // stat panel every second-ish
    if (++this.statTick % 20 === 0) {
      const tabs: StatTab[] = game.statTabs(this);
      const json = JSON.stringify(tabs);
      if (json !== this.lastStat) {
        this.lastStat = json;
        this.send(S2C.stat, tabs);
      }
    }
    this.preparedLighting = null;
  }

  private buildFrame(): FramePacket | null {
    const eye = this.eyeTurf();
    const frame: FramePacket = {};
    const add: AtomSnapshot[] = [];
    const update: FramePacket["update"] = [];
    const move: AtomMove[] = [];
    const remove: number[] = [];
    // An atom seen this frame has its known entry stamped with it; what isn't stamped by the end is taken back
    const frameNo = ++this.frameNo;
    const mob = this.mob;
    const huds: Record<number, Overlay[]> = {};
    /** The looping animations of what was just added, played once the frame has put it on the map */
    const animations: FxPacket[] = [];

    if (eye && mob) {
      const sight = mob.viewSight();
      // sight's SEE_ flags let a kind of atom through walls (mesons see turfs, thermals mobs); everything else needs
      // line of sight, so nothing out of sight but what the flags allow reaches the client
      const seeTurfs = (sight & SEE_TURFS) !== 0;
      const seeObjs = (sight & SEE_OBJS) !== 0;
      const seeMobs = (sight & SEE_MOBS) !== 0;
      const allSeen = seeTurfs && seeObjs && seeMobs;
      const half = this.viewRange;
      if (half !== this.lastViewRange) {
        this.lastViewRange = half;
        frame.view = { w: half * 2 + 1, h: half * 2 + 1 };
      }
      // Only the view is sent: nothing past what the mob can see reaches the client
      const mask = world.visibleMask(eye.x, eye.y, eye.z, half, half, allSeen || (sight & SEE_THRU) !== 0);
      const w = half * 2 + 1;
      const x0 = eye.x - half;
      const yTop = eye.y + half;
      const seeInvis = mob.viewSeeInvisible();
      // t-ray: underfloor stuff (level 1, hidden under tiles) near us shows up see-thru
      const tray = mob.trayUntil > world.time ? mob.getTurf() : null;
      // orange(distance, viewer): level 1 objs hidden at INVISIBILITY_MAXIMUM or TRAIT_T_RAY_VISIBLE, the viewer aside
      const trayed = (a: Atom) =>
        !!tray && a !== mob && (a as Atom & { level?: number }).level === 1 && (a.invisibility === 101 || !!(a as Atom & { hasTrait?(t: Trait): boolean }).hasTrait?.(Trait.TRayVisible)) && Math.max(Math.abs(a.x - tray.x), Math.abs(a.y - tray.y)) <= mob.trayRange;
      const ghostly = <T extends { invisible?: boolean; alpha?: number }>(snap: T): T => ({ ...snap, invisible: false, alpha: 128 });
      // Anything that gets this far is visible to this viewer (see_invisible already let it through), so it's never
      // sent as invisible: a ghost sees itself and other ghosts
      const look = (a: Atom) => {
        const ap = appearanceTo(mob, a);
        return ap.invisible ? { ...ap, invisible: false } : ap;
      };
      /** Returns whether the atom was sent. shift and shiftY: how far east and north of its tile it is laid out */
      const marks = game.hudImages(mob);
      const consider = (a: Atom, shift = 0, shiftY = 0): boolean => {
        // Some things are only there for certain people (an imaginary friend)
        const only = (a as Atom & { visibleTo?(m: Mob): boolean }).visibleTo;
        if (only && !only.call(a, mob)) return false;
        const piped = mob.pipesShown.has(a);
        // BLIND: nothing but what the SEE_ flags let through (and the client images on the eye)
        if (sight & BLIND && !piped && a !== mob.eye && !(a.isTurf() ? sight & SEE_TURFS : (a as Partial<Mob>).isMob?.() ? sight & SEE_MOBS : sight & SEE_OBJS)) return false;
        const tr = a.invisibility > seeInvis && trayed(a) && !piped;
        if (a.invisibility > seeInvis && !tr && !piped) return false;
        const k = this.known.get(a.id);
        if (k?.at === frameNo) return true;
        // med/sec hud icons, only sent when they change
        const hudded = (a as Partial<Mob>).isMob?.() || hudTyped(a.type);
        if (hudded || marks?.has(a) || this.images.has(a) || this.knownHuds.has(a.id)) {
          const ov = [...((hudded && game.hudOverlays(mob, a)) || []), ...(marks?.get(a) ?? []), ...(this.images.get(a) ?? [])];
          const key = ov.length ? JSON.stringify(ov) : "";
          if ((this.knownHuds.get(a.id) ?? "") !== key) {
            huds[a.id] = ov;
            if (key) this.knownHuds.set(a.id, key);
            else this.knownHuds.delete(a.id);
          }
        }
        // Something that has gone between the view, a picture-in-picture window and the edge of space is sent afresh
        if (!k || k.shift !== shift || k.shiftY !== shiftY) {
          const snap = (tr ? ghostly(look(a)) : look(a)) as AtomSnapshot;
          snap.id = a.id;
          const t = a.getTurf()!;
          snap.x = t.x + shift;
          snap.y = t.y + shiftY;
          snap.z = t.z;
          if (a.isTurf()) snap.turf = true;
          add.push(snap);
          const anim = (a as Atom & { loopAnimation?: FxPacket | null }).loopAnimation;
          if (anim) animations.push(anim);
          this.known.set(a.id, { v: a.appearanceVersion, mv: (a as Movable).moveVersion ?? 0, x: snap.x, y: snap.y, shift, shiftY, at: frameNo });
          return true;
        }
        k.at = frameNo;
        if (k.v !== a.appearanceVersion) {
          k.v = a.appearanceVersion;
          update.push({ id: a.id, ...(tr ? ghostly(look(a)) : look(a)) });
        }
        const mv = (a as Movable).moveVersion;
        if (mv !== undefined && mv !== k.mv) {
          k.mv = mv;
          const t = a.getTurf()!;
          const x = t.x + shift;
          const y = t.y + shiftY;
          k.x = x;
          k.y = y;
          move.push({ id: a.id, x, y, glide: (a as Movable).glideMs, dir: a.dir });
        }
        return true;
      };
      let maskStr = "";
      // The AI's camera static: obscured turfs show static, and nothing on them is sent unless it is the static
      // seen through (obscured_transparent)
      const camStatic = game.cameraStatic(mob);
      const obscured = camStatic?.obscured ?? null;
      let staticStr = "";
      // Only by the edge of a level can a tile show the level beyond (mirageTurf())
      const level = world.level(eye.z);
      const nearEdge = !level || x0 <= TRANSITIONEDGE + 1 || yTop - w + 1 <= TRANSITIONEDGE + 1 || x0 + w - 1 >= level.width - TRANSITIONEDGE || yTop >= level.height - TRANSITIONEDGE;
      // A tile unchanged since the last frame found its atoms is not asked again (TileScan), while nothing else that
      // decides what is sent has changed: who looks, how, and from where. Not kept for the rare views that send more
      // than the tiles in view or a tile's atoms differently: by the edge of a level, through camera static, with a
      // picture-in-picture window, a t-ray scanner, pipes shown, diagnostic marks or client images
      const keep = !nearEdge && !camStatic && !tray && !this.pictures.size && !mob.pipesShown.size && !marks && !this.images.size;
      const scanKey = keep ? `${mob.id},${mob.eye?.id ?? 0},${sight},${seeInvis},${eye.z}` : null;
      if (scanKey !== this.lastScanKey) {
        this.lastScanKey = scanKey;
        this.tileScans.clear();
      }
      const scans = this.tileScans;
      /** Ask a tile's atoms afresh; with keep, note what was found */
      const scanTile = (t: Turf, inSight: boolean): boolean => {
        let shown = false;
        if (!keep) {
          if (inSight || seeTurfs) shown = consider(t);
          for (const c of t.contents) {
            if (inSight || ((c as Partial<Mob>).isMob?.() ? seeMobs : seeObjs)) shown = consider(c) || shown;
          }
          return shown;
        }
        const scan: TileScan = { frame: frameNo, version: t.viewVersion, inSight, steady: [], asked: [], shown: false };
        const visit = (a: Atom) => {
          const ask = (a as Partial<Mob>).isMob?.() || hudTyped(a.type) || typeof (a as Atom & { visibleTo?: unknown }).visibleTo === "function";
          const sent = consider(a);
          if (ask) scan.asked.push(a);
          else if (sent) {
            scan.steady.push(this.known.get(a.id)!);
            scan.shown = true;
          }
          return sent;
        };
        if (inSight || seeTurfs) shown = visit(t);
        for (const c of t.contents) {
          if (inSight || ((c as Partial<Mob>).isMob?.() ? seeMobs : seeObjs)) shown = visit(c) || shown;
        }
        scans.set(t.id, scan);
        return shown;
      };
      for (let my = 0; my < w; my++) {
        const y = yTop - my;
        for (let mx = 0; mx < w; mx++) {
          const inSight = !!mask[my * w + mx];
          const t = inSight || seeTurfs || seeObjs || seeMobs ? world.turfAt(x0 + mx, y, eye.z) : null;
          const hidden = !!t && !!obscured && obscured(t);
          staticStr += hidden ? "1" : "0";
          let shown = false;
          // Past the edge of space, the level it leads to
          const beyond = t && inSight && !obscured && nearEdge ? mirageTurf(x0 + mx, y, eye.z) : null;
          const scan = keep && t ? scans.get(t.id) : undefined;
          if (t && beyond) {
            const east = t.x - beyond.x;
            const north = t.y - beyond.y;
            shown = consider(beyond, east, north);
            for (const c of beyond.contents) consider(c, east, north);
            for (const c of t.contents) consider(c);
          } else if (t && scan && scan.frame === frameNo - 1 && scan.version === t.viewVersion && scan.inSight === inSight) {
            // Unchanged: what was sent is still there as it was sent
            scan.frame = frameNo;
            for (const k of scan.steady) k.at = frameNo;
            shown = scan.shown;
            for (const a of scan.asked) shown = consider(a) || shown;
          } else if (t && !(hidden && camStatic!.opaque)) shown = scanTile(t, inSight);
          // The client blacks out what isn't marked: a tile shows if it's in sight or something on it was let through
          maskStr += inSight || shown ? "1" : "0";
        }
      }
      const staticKey = obscured ? `${x0},${yTop},${staticStr},${mob.cameraStaticAlpha}` : "";
      if (staticKey !== this.lastStaticKey) {
        this.lastStaticKey = staticKey;
        frame.camStatic = obscured ? { x0, y0: yTop, w, h: w, mask: staticStr, alpha: mob.cameraStaticAlpha } : null;
      }
      const overlayAt = game.weatherOverlays(eye.z);
      let weatherStr = "";
      const kinds: WeatherOverlay[] = [];
      if (overlayAt) {
        for (let i = 0; i < w * w; i++) {
          const t = maskStr[i] === "1" ? world.turfAt(x0 + (i % w), yTop - Math.floor(i / w), eye.z) : null;
          const overlay = t && overlayAt(t);
          if (overlay && !kinds.includes(overlay)) kinds.push(overlay);
          weatherStr += overlay ? kinds.indexOf(overlay) + 1 : 0;
        }
      }
      const weatherKey = kinds.length ? `${x0},${yTop},${weatherStr},${JSON.stringify(kinds)}` : "";
      if (weatherKey !== this.lastWeatherKey) {
        this.lastWeatherKey = weatherKey;
        frame.weather = kinds.length ? { x0, y0: yTop, w, h: w, mask: weatherStr, kinds } : null;
      }
      const aiDetect = game.aiDetectHud(mob);
      const aiDetectKey = aiDetect ? JSON.stringify(aiDetect) : "";
      if (aiDetectKey !== this.lastAiDetectKey) {
        this.lastAiDetectKey = aiDetectKey;
        frame.aiDetect = aiDetect;
      }
      const maskKey = `${x0},${yTop},${maskStr}`;
      if (maskKey !== this.lastMaskKey) {
        this.lastMaskKey = maskKey;
        frame.visible = { x0, y0: yTop, w, h: w, mask: maskStr };
      }
      const movedir = game.parallaxMovedir(eye);
      const eyeKey = `${eye.x},${eye.y},${eye.z},${mob.eye?.id ?? mob.id},${this.pixelX},${this.pixelY},${movedir}`;
      if (eyeKey !== this.lastEye) {
        this.lastEye = eyeKey;
        frame.eye = { x: eye.x, y: eye.y, z: eye.z, follow: (mob.eye ?? mob).isTurf() ? undefined : (mob.eye ?? mob).id, px: this.pixelX || undefined, py: this.pixelY || undefined, movedir: movedir || undefined };
      }
      if (mob.lightingAlpha !== this.lastLightingAlpha) {
        this.lastLightingAlpha = mob.lightingAlpha;
        frame.lightingAlpha = mob.lightingAlpha;
      }
      // Lights around corners and off the edge of the screen still light what you can see, and walls you can't see
      // still stop light; but only what this eye's picture needs is sent (see lightingAround). An eye that sees
      // turfs, objects or mobs through walls is sent the whole neighbourhood
      // Worked out again only when the eye's block or a tile in it has changed since: otherwise it is what was sent
      const lightSight = seeTurfs || seeObjs || seeMobs ? null : mask;
      const lightStamp = this.lightingStamp(x0, yTop, w, eye.z);
      if (lightStamp === null || lightStamp !== this.lastLightingStamp || lightSight !== this.lastLightingSight) {
        // Worked out by the worker pool before the frame (lightingJob()), if what it was worked out from still holds
        const prepared = this.preparedLighting;
        const lighting = prepared && lightStamp !== null && prepared.stamp === lightStamp && prepared.sight === lightSight ? prepared.packet : this.lightingAround(x0, yTop, w, w, eye.z, lightSight);
        const lightingKey = JSON.stringify(lighting);
        if (lightingKey !== this.lastLighting) {
          this.lastLighting = lightingKey;
          frame.lighting = lighting;
        }
        this.lastLightingStamp = lightStamp;
        this.lastLightingSight = lightSight;
      }
      const pictures = this.pictureWindows(consider);
      const picturesKey = pictures.length ? JSON.stringify(pictures) : "";
      if (picturesKey !== this.lastPictures) {
        this.lastPictures = picturesKey;
        frame.pictures = pictures;
      }
    }
    for (const [id, k] of this.known) {
      if (k.at !== frameNo) {
        remove.push(id);
        this.known.delete(id);
        this.knownHuds.delete(id);
      }
    }
    // What the frames found on tiles long out of view
    if (this.tileScans.size > 4 * (this.viewRange * 2 + 1) ** 2) for (const [id, scan] of this.tileScans) if (scan.frame !== frameNo) this.tileScans.delete(id);
    if (Object.keys(huds).length) frame.huds = huds;
    if (add.length) frame.add = add;
    if (update.length) frame.update = update;
    if (move.length) frame.move = move;
    if (remove.length) frame.remove = remove;
    this.pendingAnimations = animations;
    return Object.keys(frame).length ? frame : null;
  }

  /** The picture-in-picture windows, after sending what is in them. vis_contents shows turfs whatever the line of sight,
   *  so a window hides only what its camera static covers */
  private pictureWindows(consider: (a: Atom, shift: number) => boolean): PictureWindow[] {
    const out: PictureWindow[] = [];
    for (const P of this.pictures) {
      const B = P.block();
      const w = B?.w ?? 0;
      const h = B?.h ?? 0;
      const shift = (B?.z ?? 0) * PICTURE_OFFSET;
      const open = new Uint8Array(w * h);
      let hidden = "";
      for (let row = 0; B && row < h; row++) {
        for (let col = 0; col < w; col++) {
          const t = world.turfAt(B.x0 + col, B.yTop - row, B.z);
          const covered = !t || P.obscures(t);
          hidden += covered ? "1" : "0";
          if (covered) continue;
          open[row * w + col] = 1;
          consider(t, shift);
          for (const c of t.contents) consider(c, shift);
        }
      }
      const lighting = B && this.lightingAround(B.x0, B.yTop, w, h, B.z, open);
      if (lighting) {
        lighting.x0 += shift;
        for (const src of lighting.sources) src.x += shift;
      }
      out.push({ id: P.id, loc: P.screenLoc, width: P.width, height: P.height, highlighted: P.highlighted, x0: (B?.x0 ?? 0) + shift, y0: B?.yTop ?? 0, w, h, static: hidden, lighting });
    }
    return out;
  }

  /**
   * The lighting of what the eye sees: opaque tiles, unlit (fullbright) tiles and light sources, over the view plus a
   * margin as wide as the longest light. A light's source is its top atom's tile: whatever it's on, or for a light
   * carried directly by something (a held flashlight), the carrier's tile.
   *
   * `sight` is the frame's mask of tiles in view (null for an eye that sees through walls). With it, only what the
   * eye's own picture needs is sent: the lights that reach a tile in sight (or one beside it, as tiles share their
   * corners), and the opacity of those tiles and of whatever stops such a light short of them. A lamp carried about
   * behind a wall, or a door opening in a room the eye cannot see into, is not in the packet. The client draws the
   * same picture from it as from the whole neighbourhood (lighting.ts computeCorners)
   */
  /**
   * What lightingAround() of a view depends on, as a string that changes when any of it does: the view's place and the
   * grid version of its block. Null where that can't be told: by the edge of a level, where tiles of the next one are
   * read, or on a level that doesn't exist
   */
  private lightingStamp(left: number, top: number, size: number, z: number): string | null {
    const M = LIGHT_MARGIN;
    const g = gridOf(z);
    if (!g) return null;
    const x0 = left - M;
    const y0 = top + M;
    const w = size + M * 2;
    if (x0 <= TRANSITIONEDGE + 1 || y0 - w + 1 <= TRANSITIONEDGE + 1 || x0 + w - 1 >= g.w - TRANSITIONEDGE || y0 >= g.h - TRANSITIONEDGE) return null;
    return `${x0},${y0},${w},${z},${g.versionOf(x0, y0 - w + 1, x0 + w - 1, y0)}`;
  }

  private lightingAround(left: number, top: number, sw: number, sh: number, z: number, sight: Uint8Array | null): LightingPacket {
    const job = this.gatherLighting(left, top, sw, sh, z, sight);
    const trace = lightTraceFor(job);
    traceLights(trace);
    return finishLighting(job, trace.opaqueOut, trace.fullbrightOut, trace.keptOut);
  }

  /** lightingAround()'s block, read off the grids: what the trace works on (engine/kernels/lighting.ts) */
  gatherLighting(left: number, top: number, sw: number, sh: number, z: number, sight: Uint8Array | null): LightingJob {
    const M = LIGHT_MARGIN;
    const x0 = left - M;
    const y0 = top + M;
    const w = sw + M * 2;
    const h = sh + M * 2;
    const op = new Uint8Array(w * h);
    const full = new Uint8Array(w * h);
    const sources: LightingPacket["sources"] = [];
    // Each tile's opacity, lighting and lights, from the grids (engine/grids.ts). A tile by the edge of a level that
    // crosses into the next shows that level's tile (mirageTurf()); one with no turf is unlit and lets light through
    const here = gridOf(z);
    const level = here?.level;
    const nearEdge = !level || x0 <= TRANSITIONEDGE + 1 || y0 - h + 1 <= TRANSITIONEDGE + 1 || x0 + w - 1 >= level.width - TRANSITIONEDGE || y0 >= level.height - TRANSITIONEDGE;
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const x = x0 + col;
        const y = y0 - row;
        let g: LevelGrid | undefined = here;
        let gx = x;
        let gy = y;
        if (nearEdge) {
          const mirage = mirageTurf(x, y, z);
          if (mirage) {
            g = gridOf(mirage.z);
            gx = mirage.x;
            gy = mirage.y;
          }
        }
        const i = row * w + col;
        if (!g || gx < 1 || gy < 1 || gx > g.w || gy > g.h) {
          full[i] = 1;
          continue;
        }
        const tile = (gy - 1) * g.w + (gx - 1);
        const flags = g.tiles[tile];
        if (flags & TILE_MISSING) {
          full[i] = 1;
          continue;
        }
        const lights = g.lights[tile];
        if (lights) for (const L of lights) sources.push({ x, y, range: L.range, power: L.power, color: L.color });
        if (flags & TILE_OPAQUE) op[i] = 1;
        if (flags & TILE_FULLBRIGHT) full[i] = 1;
      }
    }
    return { x0, y0, w, h, sw, sh, op, full, sight, sources };
  }

  /** Stick this player into a mob */
  setMob(mob: Mob | null) {
    // The admin panel is not in the game: its admin takes over mobs from the game page
    if (this.inPanel) {
      this.toChat("<span class='warning'>The admin panel is not in the game. Join the game to do that.</span>");
      return;
    }
    this.pictures.clear();
    // coming out of the lobby (no mob yet): the ticker may already have cleared inLobby
    const fromLobby = this.inLobby || !this.mob;
    const old = this.mob;
    if (old && old.client === this) old.client = null;
    // A key belongs to one mob: the body left behind is nobody's
    if (old && old !== mob) {
      old.heldDir = 0;
      if (old.userkey === this.userkey) old.userkey = null;
    }
    this.mob = mob;
    // Logout(): the mob left behind has no player, and stops using its machine
    if (old && old !== mob) {
      old.unsetMachine();
      world.events.emit("mobLogout", old, this);
    }
    // observer/Logout(): a ghost whose player moved on to another mob is deleted
    if (old && old !== mob && old.isType("/mob/dead/observer")) {
      setImmediate(() => {
        if (!old.client && !old.destroyed) old.qdel();
      });
    }
    if (mob) {
      if (mob.client && mob.client !== this) mob.client.setMob(null);
      mob.client = this;
      mob.userkey = this.userkey;
      // new_player/close_spawn_windows(): joining or observing stops the title music
      if (fromLobby) world.events.emit("leftLobby", this);
      // client.change_view(default_view): only ghosts look further than normal
      if (!mob.isType("/mob/dead")) this.viewRange = VIEW_HALF_W;
      this.inLobby = false;
      // create_character(): the mind the game mode prepared in the lobby goes into the new character
      if (fromLobby && this.mind && !mob.mind && !mob.isType("/mob/dead")) {
        mob.mind = this.mind;
        this.mind.current = mob;
      }
      this.mind = null;
      // Login(): every mob a player takes over (except a ghost) gets its mind synced to the player
      if (!mob.isType("/mob/dead")) syncMind(mob);
      mob.possessedBy(this);
      world.events.emit("mobLogin", mob, this);
      log(LogCategory.Game, `${this.userkey} took control of ${mob.name} (${mob.type})`);
    }
    this.resetView();
  }
}

