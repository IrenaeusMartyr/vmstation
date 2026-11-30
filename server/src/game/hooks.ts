// hooks the network/auth layer calls into. the game layer fills these in at boot.
// this way net/ doesn't have to import half the game just to log someone in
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
  /** returns a reason string if this person may not join */
  async checkBan(ckey: string, ip: string): Promise<string | null> {
    return null;
  },
  async banInfo(ckey: string): Promise<BanInfo | null> {
    return null;
  },
  /** discord id -> ckey. keeps ckeys stable if someone renames on discord */
  async ckeyForDiscord(discordId: string, wanted: string): Promise<string> {
    return wanted;
  },
  async loadPlayer(p: Player): Promise<void> {},
  playerConnected(p: Player): void {},
  playerDisconnected(p: Player): void {},
  /** hud overlays (med/sec huds) the viewer sees on top of this mob. null = none */
  hudOverlays(viewer: import("../engine/mob").Mob, target: import("../engine/atom").Atom): import("@vmstation/shared").Overlay[] | null {
    return null;
  },
  /** stat panel tabs for a player */
  statTabs(p: Player): import("@vmstation/shared").StatTab[] {
    return p.mob?.statTabs() ?? [];
  },
};
