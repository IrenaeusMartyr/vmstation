// Hooks the network/auth layer calls into. The game layer fills these in at boot.
// This way net/ doesn't have to import half the game just to log someone in
import type { Player } from "../net/player";

export interface BanInfo {
  reason: string;
  /** ms timestamp, 0 = permanent */
  expires: number;
  admin: string;
  bannedAt: number;
  kind: "server" | "cluwne";
}

export const game = {
  /** Returns a reason string if this person may not join */
  async checkBan(userkey: string, ip: string, key: string = userkey, isAdmin = false, discordId?: string): Promise<string | null> {
    return null;
  },
  async banInfo(userkey: string, ip?: string, discordId?: string): Promise<BanInfo | null> {
    return null;
  },
  /** Discord id -> userkey. Keeps userkeys stable if someone renames on discord */
  async userkeyForDiscord(discordId: string, wanted: string): Promise<string> {
    return wanted;
  },
  async loadPlayer(p: Player): Promise<void> {},
  /** The server schedule: whether it's open, and when it next closes or opens */
  scheduleInfo(): import("@vmstation/shared").ServerScheduleInfo {
    return { enabled: false, open: true };
  },
  /** A time zone the server knows, from a browser */
  validTimezone(tz: unknown): tz is string {
    return false;
  },
  /** The proxy check and the search for alternate accounts. `seen`: the accounts the browser has signed in with */
  checkConnection(p: Player, seen: readonly string[]): void {},
  playerConnected(p: Player): void {},
  playerDisconnected(p: Player): void {},
  /** An admin opened or closed the web admin panel, which is a connection of its own and not a player */
  async panelOpened(p: Player): Promise<void> {},
  panelClosed(p: Player): void {},
  /** client.images: what this viewer alone sees of an atom (hallucinations). Returns the appearance to send */
  viewerAppearance(viewer: import("../engine/mob").Mob, target: import("../engine/atom").Atom, ap: import("@vmstation/shared").Appearance): import("@vmstation/shared").Appearance {
    return ap;
  },
  /** area.parallax_movedir: the way the stars stream past a view centred here, or 0 */
  parallaxMovedir(at: import("../engine/turf").Turf): number {
    return 0;
  },
  /** HUD overlays (med/sec huds) the viewer sees on top of this mob. null = none */
  /** The images a mob's HUDs put on the map itself */
  hudImages(viewer: import("../engine/mob").Mob): Map<import("../engine/atom").Atom, import("@vmstation/shared").Overlay[]> | null {
    return null;
  },
  hudOverlays(viewer: import("../engine/mob").Mob, target: import("../engine/atom").Atom): import("@vmstation/shared").Overlay[] | null {
    return null;
  },
  /** The AI camera net's static: a test for turfs this viewer sees as static, and whether it hides what is under
   *  it (obscured) or not (obscured_transparent), or null if it sees none (cameranet) */
  cameraStatic(viewer: import("../engine/mob").Mob): { obscured: (t: import("../engine/turf").Turf) => boolean; opaque: boolean } | null {
    return null;
  },
  /** DATA_HUD_AI_DETECT: the blocks of turfs the AI eyes see, for a viewer with the HUD, or null */
  aiDetectHud(viewer: import("../engine/mob").Mob): { x0: number; y0: number; x1: number; y1: number; color: string }[] | null {
    return null;
  },
  /** The weather on a level: what its areas show over a turf, or null where there's none */
  weatherOverlays(z: number): ((t: import("../engine/turf").Turf) => import("@vmstation/shared").WeatherOverlay | null) | null {
    return null;
  },
  /** Stat panel tabs for a player */
  statTabs(p: Player): import("@vmstation/shared").StatTab[] {
    return p.mob?.statTabs() ?? [];
  },
};
