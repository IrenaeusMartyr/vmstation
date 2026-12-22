// Which game this server runs (VMSTATION_GAME): the frontier (docs/2026-12-21-frontier.md) or the station. Imports only
// the settings, so anything may ask.
import type { MusterPacket } from "@vmstation/shared";
import { settings } from "../../config";
import type { Player } from "../../net/player";

export const isFrontier = () => settings.server.game === "frontier";

/** Whether the old station is out there too, with its own jobs to be had (oldstation.ts) */
export const hasStation = () => isFrontier() && process.env.VMSTATION_NO_STATION !== "1";

/** What the ticker and the lobby ask of the frontier, filled in by frontier/index.ts: they are loaded long before it, and
 *  importing it from them would go round in a circle */
export const frontierGame = {
  musterPacket: (_p: Player): MusterPacket | undefined => undefined,
  musterAction: (_p: Player, _action: string, _payload: Record<string, unknown>): boolean => false,
  assignPosts: (_ready: Player[]): Map<Player, string> => new Map(),
  /** The round's mode for these players, given what the admins have asked for (trouble.ts) */
  chooseRound: (_ready: Player[], _choice: string): import("../gamemodes/game_mode").GameMode | null => null,
  /** Whether a player hears the old station's announcements, and how many living people are there for its events */
  hearsStation: (_p: Player): boolean => true,
  onStation: (): Player[] => [],
  /** Where the station's own events are, and where an admin wants one (aboard.ts) */
  station: null as import("../events/stage").Stage | null,
  pickStage: async (_p: Player): Promise<import("../events/stage").Stage | null> => null,
  /** Whose crew somebody is of, if they came by ship */
  crewOf: (_m: import("../mind").Mind | null): string | null => null,
  statLines: (_p: Player | null): [string, string][] => [],
};
