// The wire protocol. Everything the server and client yell at each other lives here.
// If you add a message, add it here first so both sides agree. No freestyling!

/**
 * An icon drawn only where another sprite is opaque: icon(mask) blended to white, then multiplied by the overlay, the
 * way item blood and damaged clothes are made. maskFrame is the mask's animation frame, counted from 0. The result is
 * a one-state icon named for the overlay's state. The icon may itself be a masked or blended one, so the key is read
 * from its end
 */
export const MASKED_ICON_PREFIX = "masked:";
export interface MaskedIcon {
  icon: string;
  state: string;
  maskIcon: string;
  maskState: string;
  maskFrame: number;
}
export function maskedIcon(icon: string, state: string, maskIcon: string, maskState: string, maskFrame = 0): string {
  return `${MASKED_ICON_PREFIX}${icon}:${state}:${maskIcon}:${maskState}:${maskFrame}`;
}
export function parseMaskedIcon(key: string): MaskedIcon | null {
  if (!key.startsWith(MASKED_ICON_PREFIX)) return null;
  const parts = key.slice(MASKED_ICON_PREFIX.length).split(":");
  if (parts.length < 5) return null;
  const [state, maskIcon, maskState, frame] = parts.splice(-4);
  const icon = parts.join(":");
  if (!icon || !maskIcon) return null;
  return { icon, state, maskIcon, maskState, maskFrame: Number(frame) || 0 };
}

/**
 * An icon with another blended over it at a position and a colour then keyed out, as `I.Blend(outline, ICON_OVERLAY,
 * x, 1)` then `I.SwapColor(key, rgb(0, 0, 0, 0))` make the broken bottle. x and y are Blend()'s, 1 being aligned. One
 * state, named for the base's
 */
export const BLENDED_ICON_PREFIX = "blended:";
export function blendedIcon(icon: string, state: string, overIcon: string, overState: string, x: number, y: number, swapColor: string): string {
  return `${BLENDED_ICON_PREFIX}${icon}:${state}:${overIcon}:${overState}:${x}:${y}:${swapColor}`;
}
export function parseBlendedIcon(key: string): { icon: string; state: string; overIcon: string; overState: string; x: number; y: number; swapColor: string } | null {
  if (!key.startsWith(BLENDED_ICON_PREFIX)) return null;
  const [icon, state, overIcon, overState, x, y, swapColor] = key.slice(BLENDED_ICON_PREFIX.length).split(":");
  if (!icon || state === undefined || !overIcon || overState === undefined || !swapColor) return null;
  return { icon, state, overIcon, overState, x: Number(x), y: Number(y), swapColor };
}

/** A picture stuck on top of (or under) an atom. Like BYOND overlays/underlays */
export interface Overlay {
  icon: string;          // "icons/obj/doors/airlocks/station/public" (no .dmi)
  state: string;
  dir?: number;          // 0 = inherit from parent atom
  layer?: number;        // Relative order, higher draws on top. Negative = underlay
  color?: string;        // "#rrggbb" multiplied in
  alpha?: number;        // 0-255
  px?: number;           // Pixel offsets
  py?: number;
  plane?: number;        // Set to LIGHTING_PLANE etc for glowy bits
  over?: number;         // A map layer of its own, so it can be drawn over other atoms (the armrests of a chair)
  crop?: [number, number, number, number]; // x, y, width, height of the frame to keep, from its top left
  resize?: number;       // Uniform scale around its middle (transform = matrix() * n)
  turn?: number;         // Degrees clockwise around its middle (transform = turn(matrix(), n))
  flip?: boolean;        // Mirrored left to right, before it's turned
}

/** What an atom looks like. Sent once when you first see it and then as diffs */
export interface Appearance {
  name: string;
  icon: string;
  state: string;
  dir: number;
  layer: number;
  plane: number;
  color?: string;
  alpha?: number;
  px?: number;
  py?: number;
  overlays?: Overlay[];
  /** Rotation in degrees (lying down mobs are 90) */
  turn?: number;
  /** Vertical scale, bottom anchored (short people) */
  scale?: number;
  /** Uniform scale from the middle of the tile (the original's resize/transform scale: expanded cyborgs) */
  resize?: number;
  invisible?: boolean;
  /** 0 = clicks go through, 1 = pixel perfect, 2 = whole tile. Same as byond mouse_opacity */
  mouseOpacity?: number;
  /** mouse_drag_pointer is MOUSE_ACTIVE_POINTER: while it's dragged, the thing itself is drawn under the cursor */
  dragPointer?: boolean;
  /** maptext shown on the atom (runechat bubbles live elsewhere): plain text, optionally behind a "#rrggbb|" colour */
  maptext?: string;
  /** maptext_x and maptext_y, from the atom's bottom left corner. Without them the text is centred on the atom */
  maptextAt?: { x: number; y: number };
  /** Turfs only: always lit (space, areas with dynamic lighting off). Otherwise darkness until a light hits it */
  fullbright?: boolean;
  /** Blocks light (walls, closed doors). The client lighting pass uses it for shadows */
  opaque?: boolean;
  /** light this thing emits, used by the client lighting pass */
  light?: { range: number; power: number; color: string };
  /** lights carried in its direct contents, which shine from its tile (light_source top_atom) */
  lights?: { range: number; power: number; color: string }[];
}

/** The right click menu: what is on the tile, the clicked thing first, and what can be done to each */
export interface ContextPacket {
  atoms: ContextAtom[];
}
export interface ContextItem {
  label: string;
  verb: string;
  args?: Record<string, unknown>;
}
export interface ContextAtom {
  id: number;
  name: string;
  items: ContextItem[];
  /** The little picture beside its name */
  look: Pick<Appearance, "icon" | "state" | "dir" | "color" | "alpha" | "overlays">;
}

export interface AtomSnapshot extends Appearance {
  id: number;
  x: number;
  y: number;
  z: number;
  /** True for turfs. Turfs never move and are drawn first */
  turf?: boolean;
}

export interface AtomMove {
  id: number;
  x: number;
  y: number;
  /** How long the slide should take in ms. 0 = teleport */
  glide: number;
  dir: number;
}

/** Sent every tick that something changed in your view */
export interface FramePacket {
  /** per-viewer hud icons (med/sec huds) drawn on top of an atom. An empty list clears it */
  huds?: Record<number, Overlay[]>;
  add?: AtomSnapshot[];
  update?: (Partial<Appearance> & { id: number })[];
  move?: AtomMove[];
  remove?: number[];
  /** Turfs you can currently see. Anything else is darkness */
  visible?: { x0: number; y0: number; w: number; h: number; mask: string };
  /** The AI camera net's static over the view ("1" = static), or null when the viewer sees none */
  camStatic?: { x0: number; y0: number; w: number; h: number; mask: string; alpha: number } | null;
  /** The weather over the tiles in sight: its areas' overlays, and for each tile "0" for none or the number of its
   *  overlay in kinds, from 1. null when there is none */
  weather?: { x0: number; y0: number; w: number; h: number; mask: string; kinds: WeatherOverlay[] } | null;
  /** DATA_HUD_AI_DETECT: the blocks of turfs AI eyes are looking at, tinted in each eye's colour, or null for none */
  aiDetect?: { x0: number; y0: number; x1: number; y1: number; color: string }[] | null;
  /** Where the view is centred; px/py are client.pixel_x/pixel_y, the camera pushed off it in pixels. movedir is the way
   *  the shuttle it's on flies through hyperspace, which the stars stream past */
  eye?: { x: number; y: number; z: number; follow?: number; px?: number; py?: number; movedir?: number };
  /** lighting_alpha: how dark the dark is for this viewer, 255 normal, lower for night vision */
  lightingAlpha?: number;
  /** The view size changed (a ghost's View Range): tiles wide and high */
  view?: { w: number; h: number };
  /** What the lighting around the view needs, whether or not you can see it (the original lit corners on the
   *  server): a block of tiles from (x0, y0) (top left) w by h, row by row from the top, "1" where something opaque
   *  stands and where there's no dynamic lighting, and every light in or near it */
  lighting?: LightingPacket;
  /** The picture-in-picture windows on the screen, later ones on top. Sent whole whenever one changes */
  pictures?: PictureWindow[];
}

/** What an area under weather shows (weather_effects.dmi): over everything in it, or only over its floors */
export interface WeatherOverlay {
  state: string;
  color?: string;
  floor?: boolean;
}

/**
 * A picture-in-picture window (/obj/screen/movable/pic_in_pic): a block of tiles from (x0, y0) (top left) w by h.
 * What it shows comes with the frame's other atoms, on tiles PICTURE_OFFSET to the east for each z level, as it can be
 * on another level than the view
 */
export interface PictureWindow {
  id: number;
  /** screen_loc of its bottom left tile */
  loc: string;
  /** Its size in tiles; w and h are less where the map ends */
  width: number;
  height: number;
  highlighted: boolean;
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** "1" where camera static covers a tile, row by row from the top */
  static: string;
  lighting: LightingPacket | null;
}
/** How far apart the levels seen in picture-in-picture windows are laid out */
export const PICTURE_OFFSET = 1000;

export interface LightingPacket {
  x0: number;
  y0: number;
  w: number;
  h: number;
  opaque: string;
  fullbright: string;
  sources: { x: number; y: number; range: number; power: number; color: string }[];
}

/** Which kind of chat line this is. The client's chat tabs filter on these, and they double as css classes */
export enum ChatType {
  Info = "info",
  Say = "say",
  Whisper = "whisper",
  Emote = "emote",
  Radio = "radio",
  Examine = "examine",
  Pda = "pda",
  RoundEnd = "roundend",
  Announce = "announce",
  Warning = "warning",
  Ooc = "ooc",
  Looc = "looc",
  Deadchat = "deadchat",
  AdminPm = "adminpm",
  AdminHelp = "adminhelp",
  Admin = "admin",
  AdminChat = "adminchat",
}

export interface ChatMessage {
  /** pre-escaped html from the server. Server is responsible for escaping player text! */
  html: string;
  type: ChatType;
}

/** Websocket close codes we use. Colyseus owns 4000-4099 (4000 = normal leave, which is also what you get when the server shuts down) */
/** Why the server closed a connection. Colyseus keeps 4000 to 4010 for itself */
export enum CloseCode {
  LoggedInElsewhere = 4100,
  Kicked = 4101,
  Banned = 4102,
}

export interface SoundPacket {
  file: string;          // "sound/effects/bang" (no .ogg)
  volume: number;        // 0-100
  /** How many tiles east and north of the listener it is. Without these it has no place */
  dx?: number;
  dy?: number;
  /** Within how many tiles it's at its full volume */
  falloff?: number;
  /** A random pitch */
  vary?: boolean;
  /** This pitch: a multiplier up to 100 (negative plays it backwards), or a sample rate in Hz */
  frequency?: number;
  channel?: string;      // "lobby", "ambience", "admin", "jukebox" etc
  loop?: boolean;
  url?: string;          // For admin youtube/url music
  stop?: boolean;
  /** sound(wait = 1): queue after whatever is already playing on the channel instead of replacing it (AI VOX) */
  wait?: boolean;
}

export interface UIWindowPacket {
  id: string;
  /** Which client side window component to draw: "airlock", "vendor", "paper", "generic" ... */
  kind: string;
  title: string;
  width?: number;
  height?: number;
  data: unknown;
  /** A ghost looking at a machine's window: it shows, but the controls don't work */
  readOnly?: boolean;
}

export interface HudSlot {
  slot: string;          // "l_hand", "r_hand", "head", "back" etc
  /** count: a storage box standing for this many of a kind (display_numerical_stacking) */
  item?: { id: number; name: string; icon: string; state: string; overlays?: Overlay[]; color?: Overlay["color"]; count?: number; maptext?: string; maptextAt?: { x: number; y: number } };
  /** The slot's screen_loc, for a HUD that puts it somewhere other than its usual place (the dextrous guardian's
   *  internal storage at ui_id) */
  loc?: string;
}

export interface HudPacket {
  slots?: HudSlot[];
  activeHand?: "l" | "r";
  /** /obj/screen/inventory/hand/update_icon(): the cuffs over both hand slots, and the hands that are missing */
  handcuffed?: boolean;
  blockedHands?: ("l" | "r")[];
  intent?: "help" | "disarm" | "grab" | "harm";
  health?: { state: string; value: number } | null;
  /** /obj/screen/healthdoll: its icon state and the per-limb overlays on it */
  healthDoll?: { state: string; overlays: string[] } | null;
  status?: Record<string, string | number | boolean>;
  moveIntent?: "run" | "walk";
  throwMode?: boolean;
  /** canMobMousedown(): the active held item wants MouseDown, MouseDrag and MouseUp */
  mouseDown?: boolean;
  pulling?: boolean;
  resting?: boolean;
  internals?: boolean;
  zone?: string;
  /** hud_version: 1 the full HUD, 2 the reduced one (hands, intent and the info displays), 3 none */
  hudStyle?: number;
  /** hotkey_ui_hidden: the hotkey buttons (resist and throw on the human HUD) are hidden */
  hotkeyUiHidden?: boolean;
  /** client.color: the highest priority client colour as BYOND's twelve-number colour matrix, null for none */
  clientColour?: number[] | null;
  /** Which hud kind to draw. "human", "ghost", "silicon", "lobby", "none" */
  kind?: string;
  /** alerts down the right side. Like "oxy", "hot", "cold", "buckled" */
  alerts?: { id: string; icon: string; state: string; name: string; desc: string; dir?: number; overlay?: { icon: string; state: string }; angle?: number; image?: { icon: string; state: string; color?: string; px?: number; py?: number; crop?: [number, number, number, number] }[] }[];
  /** Ghosts: draw the ghost buttons (jump to mob, orbit, re-enter corpse, teleport, pAI) */
  ghostButtons?: boolean;
  /** Screen objects placed by their original screen_loc ("WEST:6,SOUTH:5", "CENTER-3:14,SOUTH:5", "EAST-1:28,CENTER:17"),
   *  optionally with maptext. Clicking one sends it as an action (the blob overmind's and blobbernaut's HUDs) */
  screenObjs?: { id: string; icon: string; state: string; loc: string; name: string; desc?: string; text?: string; textColor?: string; clickable?: boolean; angle?: number; dir?: number }[];
  /** Action buttons along the top (toggle flashlight, use internals...) */
  /** Action buttons (datum/action): bg is the background state, unavailable tints the button red as UpdateButtonIcon() does */
  /** cooldown: while it recharges, the deciseconds of it left and in all, for the button's tint to drain upwards */
  actions?: { id: string; name: string; icon: string; state: string; bg?: string; unavailable?: boolean; loc?: string; maptext?: string; cooldown?: { left: number; total: number }; color?: Overlay["color"]; overlays?: Overlay[] }[];
  /** hide_actions_toggle: where it sits, and whether the buttons are hidden (it shows "show" then); null off the screen */
  actionToggle?: { loc: string; hidden: boolean } | null;
  /** The fullscreen overlays (mob.screens), each drawn over the view in layer order. tiled: screen_loc WEST,SOUTH to
   *  EAST,NORTH rather than one image stretched over the view. fade: being cleared, alpha to 0 over this many
   *  deciseconds */
  fullscreens?: { category: string; icon: string; state: string; layer: number; tiled: boolean; alpha?: number; color?: string; fade?: number }[];
  /** eye_blurry, the strength of the blur over the game world (the plane masters' filter) */
  eyeBlur?: number;
  /** obj/screen/mood and obj/screen/sanity icon states (screen_gen), click for print_mood() */
  mood?: { state: string; color?: string; sanity: string } | null;
  /** The cyborg's HUD (datum/hud/robot): its three module slots and the selected one (0 for none), the module
   *  button's icon state, the headlamp's level, the thrusters, the store button and the module menu (its rows of
   *  eight tools when shown), and the health icon state */
  robot?: {
    inv: (NonNullable<HudSlot["item"]> | null)[];
    selected: number;
    moduleIcon: string;
    lamp: number;
    thrusters: boolean;
    store: boolean;
    menu: { rows: number; items: NonNullable<HudSlot["item"]>[] } | null;
    health: string;
  };
  /** The open backpack/box, drawn on the hud like the original storage boxes */
  storage?: { id: number; name: string; cols: number; rows: number; items: NonNullable<HudSlot["item"]>[] } | null;
}

export interface StatTab {
  name: string;
  lines: [string, string][];
  /** obj/effect/statclick: a line's value clicks through to a UI action, by the line's index */
  clicks?: Record<number, { ui: string; act: string; params?: Record<string, unknown> }>;
  /** verbs you can click in this tab */
  verbs?: { name: string; label: string }[];
  /** Things listed with their icons; clicking one clicks it in the world (the alt-click turf listing) */
  atoms?: { id: number; name: string; icon: string; state: string }[];
  /** Switch the panel to this tab whenever this number changes (client.statpanel = T.name on each alt click) */
  focus?: number;
}

/** An opening time of the server schedule: a day (0 is Sunday) and minutes past midnight in the schedule's time zone */
export interface ServerScheduleWindow {
  day: number;
  open: number;
  /** At or before open, it closes the next day */
  close: number;
}

/** The server schedule as the sign-in page and the lobby show it; times are epoch milliseconds */
export interface ServerScheduleInfo {
  enabled: boolean;
  open: boolean;
  closesAt?: number;
  opensAt?: number;
  /** This round is the last before the server shuts down */
  lastRound?: boolean;
  /** The next openings, as start and end */
  upcoming?: [number, number][];
}

export interface LobbyPacket {
  /** Whether the player is in it, or has only just left it */
  inLobby: boolean;
  phase: "lobby" | "setup" | "playing" | "ending";
  timeLeft: number;
  players: number;
  ready: boolean;
  roundId: number;
  map: string;
  mode: string;
  titleScreen?: string;
  jobs?: { id: string; title: string; slots: number; filled: number; department: string; banned?: string }[];
  canJoinLate: boolean;
  /** new_player_panel()'s Show Player Polls: true marks it (NEW!), absent hides it (guests, or no database) */
  newPolls?: boolean;
  /** Pregame choice: "ready", "notready" or "observe" */
  readyState?: "ready" | "notready" | "observe";
  /** Late join menu (LateChoices): departments in the original order, coloured like their head's job */
  lateJoin?: {
    roundDuration: string;
    notice: string | null;
    categories: { name: string; color: string; jobs: { title: string; filled: number; command: boolean; priority: boolean }[] }[];
  };
  /** The server let this player through to the latejoin menu (Topic()'s late_join) */
  openLateChoices?: boolean;
  /** The server schedule, when it has one */
  schedule?: ServerScheduleInfo;
  /** A frontier round's muster board (not in the original): it takes the place of the ready button and the job list */
  muster?: MusterPacket;
}

export interface MusterPost {
  id: string;
  title: string;
  duty: string;
  brief: string;
  officer: boolean;
  /** -1 for as many as come */
  slots: number;
  filled: number;
  holders: string[];
  banned: boolean;
}
export interface MusterFaction {
  id: string;
  name: string;
  color: string;
  motto: string;
  desc: string;
  ship: { id: string; name: string; hull: string; desc: string; integrity: number; shields: number; sensors: number; quiet: boolean };
  cutter: { name: string; hull: string };
  crew: number;
  influence: number;
  /** Why it isn't taking anyone on */
  closed: string | null;
  posts: MusterPost[];
}
export interface MusterPacket {
  /** What the player has signed for, before the round */
  mine: { faction: string; post: string } | null;
  /** The influence that wins, and how long the round has left in seconds (null before it starts) */
  target: number;
  secondsLeft: number | null;
  factions: MusterFaction[];
  /** The trade the player means to bring aboard a ship, and those there are */
  calling: string | null;
  callings: { id: string; what: string }[];
  /** The old station, when it is there to work on: its jobs, by department */
  station: { name: string; plan: string; crew: number; departments: { name: string; posts: MusterPost[] }[] } | null;
}

export interface HelloPacket {
  serverName: string;
  /** Browser tab title (settings.server.tabTitle), used until the station has a name */
  tabTitle: string;
  /** world.name: the station's name, which is the tab's title */
  stationName?: string;
  userkey: string;
  displayName: string;
  rank: string | null;
  links: Record<string, string>;
  viewWidth: number;
  viewHeight: number;
  tickMs: number;
  changelogUrl: string;
  motd: string;
  /** SSparallax: where this round's planet hangs (its layer moves with the view from here), and the station's z
   *  (the planet only shows over station levels) */
  parallax?: { planetX: number; planetY: number; stationZ: number; layers: number };
  /** The changelog's hash now, and the one this player last read ("" if never): shown once, then the Changelog
   *  button just goes bold when there's something new (client/New: lastchangelog != changelog_hash) */
  changelogHash?: string;
  lastChangelog?: string;
  /** set_macros(): the Hotkeys macro set ("default") when true, the old input-focused one ("old_default") when false */
  hotkeys: boolean;
  /** A key that makes clicks alt-clicks while it's held, by its BYOND name */
  altClickKey: string;
}

// ---- client -> server ----
export type ClickButton = "left" | "right" | "middle";

export interface ClickInput {
  id: number;
  button: ClickButton;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  /** Pixel within the tile, 0-31 */
  px?: number;
  py?: number;
  /** Clicked a hud slot instead of a map atom */
  slot?: string;
  /** The slot's empty part around the item in it, not the item */
  slotOnly?: boolean;
  /** screen-loc: the mouse in pixels from the eye's place on the screen (x right, y up), client.pixel_x/y and all */
  sx?: number;
  sy?: number;
}

/** A mouse press, drag or release over the map: what's under the mouse and where (client.mouseParams) */
export interface MouseInput {
  id: number;
  px?: number;
  py?: number;
  sx?: number;
  sy?: number;
}

export interface SayInput {
  text: string;
  mode: "say" | "me" | "ooc" | "looc" | "whisper" | "adminhelp" | "asay" | "msay" | "dsay";
}

/** A radial menu (_onclick/hud/radial.dm): the slices of its page around the anchor atom, px/py from its middle */
export interface RadialPacket {
  id: number;
  anchor?: number;
  elements?: { id: string; name: string; px: number; py: number; image: Overlay[] | null; next?: boolean }[];
  /** The entry animation: each slice grows out from the middle */
  anim?: boolean;
  close?: boolean;
}

export const S2C = {
  hello: "hello",
  frame: "frame",
  chat: "chat",
  sound: "sound",
  uiOpen: "ui:open",
  uiUpdate: "ui:update",
  uiClose: "ui:close",
  hud: "hud",
  stat: "stat",
  lobby: "lobby",
  kicked: "kicked",
  fx: "fx",
  /** A runechat message over an atom (RunechatPacket in the server's game/runechat.ts) */
  runechat: "runechat",
  /** The keyboard preferences changed: the macro set and the alt-click key ({ hotkeys, altClickKey }) */
  macro: "macro",
  /** update_parallax_pref(): the parallax layers the preference allows ({ layers }) */
  parallaxPref: "parallax:pref",
  /** A radial menu shown, turned to its next page, or closed (RadialPacket) */
  radial: "radial",
  /** The preferences the client applies itself (ClientPrefsPacket) */
  clientPrefs: "client:prefs",
  /** window_flash(): flash the window to get the player's attention */
  windowFlash: "window:flash",
  /** set_station_name(): world.name changed, and the tab title with it */
  stationName: "station:name",
  /** client.mouse_pointer_icon ({ icon }, null for the default pointer) */
  mousePointer: "mouse:pointer",
  /** fit_viewport(): fit the map pane's width to the view */
  fitViewport: "viewport:fit",
  /** winget(client, "input", "text"): ask for the input bar's text ({ id }), answered with C2S.inputText */
  inputGet: "input:get",
  /** winset(client, "input", "text=..."): set the input bar's text ({ text }) */
  inputSet: "input:set",
  /** The Ping verb: answered at once with C2S.ping ({ id }) */
  ping: "ping",
  /** chatOutput's ehjax_send(): an instruction ("pang", "pong", "roundrestart", "stopMusic") or JSON data for the chat */
  chatEhjax: "chat:ehjax",
  /** The web admin panel's own state (AdminPanelPacket) */
  adminPanel: "panel",
} as const;

/** What the web admin panel (/admin) knows about its admin: the powers they hold now, and where its map looks */
export interface AdminPanelPacket {
  /** Null while they are de-adminned */
  rank: string | null;
  /** The rank they can take back with Readmin */
  heldRank: string | null;
  /** They may open the map (R_ADMIN) */
  canMap: boolean;
  /** The map is open: the server is sending it */
  mapOpen: boolean;
  place: { area: string; x: number; y: number; z: number; following: string | null } | null;
  /** The camera network being gone through (null for every one), and the camera the map looks through now */
  feed: { network: string | null; camera: string | null } | null;
  levels: { z: number; name: string }[];
}

/** clientfps, ambientocclusion, auto_fit_viewport and the UI style's icon */
export interface ClientPrefsPacket {
  fps: number;
  ambientOcclusion: boolean;
  autoFitViewport: boolean;
  uiStyle: string;
  /** The admin music volume, 0 to 100 */
  adminMusicVolume: number;
}

export const C2S = {
  move: "move",
  face: "face",
  click: "click",
  drag: "drag",
  /** client/MouseDown, MouseUp and MouseDrag: only sent while the hud says the active item takes them (MouseInput) */
  mouseDown: "mousedown",
  mouseUp: "mouseup",
  mouseDrag: "mousedrag",
  say: "say",
  verb: "verb",
  ui: "ui",
  ui_close: "ui:close",
  hud: "hud",
  lobby: "lobby",
  typing: "typing",
  /** keyDown/keyUp: a key pressed or released, by its BYOND name ({ key, down }) */
  key: "key",
  /** The input bar's text, as BYOND's input box would read ('Say "hello'), for S2C.inputGet ({ id, text }) */
  inputText: "input:text",
  /** The chat's Topic() calls on its chatOutput ({ proc, params }) */
  chatTopic: "chat:topic",
  /** The answer to S2C.ping ({ id }) */
  ping: "ping",
} as const;

/** Visual effects that don't need an atom: flashes, emotes over heads, damage numbers, item attack anims */
/** One animate(client, color = ...) step: the matrix (BYOND's twelve numbers, null for none) reached over `ms` */
export interface ClientColorStep {
  matrix: number[] | null;
  ms: number;
  /** SINE_EASING|EASE_OUT instead of linear */
  easeOut?: boolean;
}

/** A runechat message over an atom, for one listener (datums/chatmessage.dm) */
export interface RunechatPacket {
  target: number;
  text: string;
  /** The span's colour, or null where the speaker's name made no colour */
  color: string | null;
  classes: string[];
  /** In deciseconds */
  lifespan: number;
  /** The language's icon in front of the words, for a language that shows one to this listener (display_icon_type()) */
  lang?: { icon: string; state: string };
}

export interface FxPacket {
  /** splash: the title screen over the view, fading out (obj/screen/splash, for latejoiners arriving). card: `title` across
   * the view with `text` under it, for `duration` ms: where a frontier ship has come to */
  kind: "attack" | "flick" | "shake" | "beam" | "speech" | "splash" | "card" | "maptext" | "cinematic" | "screen" | "color" | "animate";
  /** animate: the atom's sprites translated through these pixel offsets, each reached over `ms`, looping while `loop`;
   * an empty list puts it back (animate() on a transform). A step may also fade the atom to an alpha (0-255), turn
   * its sprites about their middles to an angle (degrees clockwise) or grow it to a multiple of its size; left out,
   * they stay where the last step put them */
  offsets?: { px: number; py: number; ms: number; alpha?: number; turn?: number; scale?: number }[];
  loop?: boolean;
  /** color: client.color set to the first step's matrix, then animated through the rest */
  colorSteps?: ClientColorStep[];
  /** cinematic: datums/cinematic.dm, a full-view sequence of station_explosion states. Each step either flicks the
   * state's animation once or shows it for `ms`; the last step stays up until the cinematic ends */
  steps?: { state?: string; ms: number; flick?: boolean }[];
  /** maptext: text floating over a tile for a moment (the radiation scanner's readings) */
  text?: string;
  title?: string;
  color?: string;
  id?: number;
  target?: number;
  icon?: string;
  state?: string;
  x?: number;
  y?: number;
  duration?: number;
  /** flick with an icon: drop the sprite onto the tile from far away at this angle (degrees), like a drop pod */
  fall?: number;
  /** flick with an icon: the sprite rises 200 pixels off the tile instead, like a drop pod flying back up */
  rise?: boolean;
  /** flick with an icon and overlay: flick_overlay_view(), the icon state drawn over the atom for `duration` ms */
  overlay?: boolean;
  /** attack: the icon is a visual effect (ATTACK_EFFECT_*) played through its frames; left out, it is the item used */
  effect?: boolean;
  /** flick with an icon and overlay: the overlay's pixel offsets */
  px?: number;
  py?: number;
  /** shake: shake_camera()'s strength, in tiles of offset */
  strength?: number;
  /** screen: the transform of the map planes (not the hud), as BYOND's [a, b, d, e] (y up), animated to over `duration` ms */
  matrix?: [number, number, number, number];
  /** screen: after reaching `matrix`, sway between it and this one forever, `duration` ms each way */
  back?: [number, number, number, number];
}

/** joblessrole: what happens to a player none of whose job preferences could be met at round start */
export enum JoblessRole {
  BeOverflow = 1,
  BeRandomJob = 2,
  ReturnToLobby = 3,
}
