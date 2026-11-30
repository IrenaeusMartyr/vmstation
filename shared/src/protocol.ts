// the wire protocol. everything the server and client yell at each other lives here.
// if you add a message, add it here first so both sides agree. no freestyling!!

/** a picture stuck on top of (or under) an atom. like BYOND overlays/underlays */
export interface Overlay {
  icon: string;          // "icons/obj/doors/airlocks/station/public" (no .dmi)
  state: string;
  dir?: number;          // 0 = inherit from parent atom
  layer?: number;        // relative order, higher draws on top. negative = underlay
  color?: string;        // "#rrggbb" multiplied in
  alpha?: number;        // 0-255
  px?: number;           // pixel offsets
  py?: number;
  plane?: number;        // set to LIGHTING_PLANE etc for glowy bits
}

/** what an atom looks like. sent once when you first see it and then as diffs */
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
  /** rotation in degrees (lying down mobs are 90) */
  turn?: number;
  /** vertical scale, bottom anchored (short people) */
  scale?: number;
  invisible?: boolean;
  /** 0 = clicks go through, 1 = pixel perfect, 2 = whole tile. same as byond mouse_opacity */
  mouseOpacity?: number;
  /** maptext shown under the atom (runechat bubbles live elsewhere) */
  maptext?: string;
  /** turfs only: always lit (space, areas with dynamic lighting off). otherwise darkness until a light hits it */
  fullbright?: boolean;
  /** blocks light (walls, closed doors). the client lighting pass uses it for shadows */
  opaque?: boolean;
  /** light this thing emits, used by the client lighting pass */
  light?: { range: number; power: number; color: string };
}

export interface AtomSnapshot extends Appearance {
  id: number;
  x: number;
  y: number;
  z: number;
  /** true for turfs. turfs never move and are drawn first */
  turf?: boolean;
}

export interface AtomMove {
  id: number;
  x: number;
  y: number;
  /** how long the slide should take in ms. 0 = teleport */
  glide: number;
  dir: number;
}

/** sent every tick that something changed in your view */
export interface FramePacket {
  /** per-viewer hud icons (med/sec huds) drawn on top of an atom. an empty list clears it */
  huds?: Record<number, Overlay[]>;
  add?: AtomSnapshot[];
  update?: (Partial<Appearance> & { id: number })[];
  move?: AtomMove[];
  remove?: number[];
  /** turfs you can currently see. anything else is darkness */
  visible?: { x0: number; y0: number; w: number; h: number; mask: string };
  eye?: { x: number; y: number; z: number; follow?: number };
}

/** which kind of chat line this is. the client's chat tabs filter on these, and they double as css classes */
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
  /** pre-escaped html from the server. server is responsible for escaping player text!! */
  html: string;
  type: ChatType;
  /** speaker atom id for runechat bubbles */
  speaker?: number;
  /** plain text for the bubble */
  bubble?: string;
  /** read this out loud with the robot voice (AI/borg speech, AI announcements) */
  tts?: string;
}

/** websocket close codes we use. colyseus owns 4000-4099 (4000 = normal leave, which is also what you get when the server shuts down) */
export enum CloseCode {
  LoggedInElsewhere = 4100,
}

export interface SoundPacket {
  file: string;          // "sound/effects/bang" (no .ogg)
  volume: number;        // 0-100
  x?: number;
  y?: number;
  vary?: boolean;
  channel?: string;      // "lobby", "ambience", "admin", "jukebox" etc
  loop?: boolean;
  url?: string;          // for admin youtube/url music
  stop?: boolean;
}

export interface UIWindowPacket {
  id: string;
  /** which client side window component to draw: "airlock", "vendor", "paper", "generic" ... */
  kind: string;
  title: string;
  width?: number;
  height?: number;
  data: unknown;
}

export interface HudSlot {
  slot: string;          // "l_hand", "r_hand", "head", "back" etc
  item?: { id: number; name: string; icon: string; state: string; overlays?: Overlay[] };
}

export interface HudPacket {
  slots?: HudSlot[];
  activeHand?: "l" | "r";
  intent?: "help" | "disarm" | "grab" | "harm";
  health?: { state: string; value: number } | null;
  status?: Record<string, string | number | boolean>;
  moveIntent?: "run" | "walk";
  throwMode?: boolean;
  pulling?: boolean;
  resting?: boolean;
  internals?: boolean;
  zone?: string;
  /** which hud kind to draw. "human", "ghost", "silicon", "lobby", "none" */
  kind?: string;
  /** alerts down the right side. like "oxy", "hot", "cold", "buckled" */
  alerts?: { id: string; icon: string; state: string; name: string; desc: string }[];
  /** action buttons along the top (toggle flashlight, use internals...) */
  actions?: { id: string; name: string; icon: string; state: string }[];
  /** full screen overlays like blindness, flash, nearsighted, crit */
  screens?: string[];
  /** the open backpack/box, drawn on the hud like the original storage boxes */
  storage?: { id: number; name: string; cols: number; rows: number; items: NonNullable<HudSlot["item"]>[] } | null;
}

export interface StatTab {
  name: string;
  lines: [string, string][];
  /** verbs you can click in this tab */
  verbs?: { name: string; label: string }[];
}

export interface LobbyPacket {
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
  /** pregame choice: "ready", "notready" or "observe" */
  readyState?: "ready" | "notready" | "observe";
  /** late join menu (LateChoices): departments in the original order, coloured like their head's job */
  lateJoin?: {
    roundDuration: string;
    notice: string | null;
    categories: { name: string; color: string; jobs: { title: string; filled: number; command: boolean }[] }[];
  };
}

export interface HelloPacket {
  serverName: string;
  /** browser tab title (settings.server.tabTitle) */
  tabTitle: string;
  ckey: string;
  displayName: string;
  rank: string | null;
  links: Record<string, string>;
  viewWidth: number;
  viewHeight: number;
  tickMs: number;
  changelogUrl: string;
  motd: string;
}

// ---- client -> server ----
export type ClickButton = "left" | "right" | "middle";

export interface ClickInput {
  id: number;
  button: ClickButton;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  /** pixel within the tile, 0-31 */
  px?: number;
  py?: number;
  /** clicked a hud slot instead of a map atom */
  slot?: string;
}

export interface SayInput {
  text: string;
  mode: "say" | "me" | "ooc" | "looc" | "whisper" | "adminhelp" | "asay" | "msay" | "dsay";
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
  notify: "notify",
  kicked: "kicked",
  fx: "fx",
} as const;

export const C2S = {
  move: "move",
  face: "face",
  click: "click",
  drag: "drag",
  say: "say",
  verb: "verb",
  ui: "ui",
  ui_close: "ui:close",
  hud: "hud",
  lobby: "lobby",
  prefs: "prefs",
  typing: "typing",
} as const;

/** visual effects that don't need an atom: flashes, emotes over heads, damage numbers, item attack anims */
export interface FxPacket {
  kind: "attack" | "flick" | "shake" | "flash" | "beam" | "speech";
  id?: number;
  target?: number;
  icon?: string;
  state?: string;
  x?: number;
  y?: number;
  duration?: number;
}
