// Which game this server runs (VMSTATION_GAME): the frontier (docs/2026-12-21-frontier.md) or the station. Imports only
// the settings, so anything may ask.
import type { MusterPacket } from "@vmstation/shared";
import { settings } from "../../config";
import type { Player } from "../../net/player";

export const isFrontier = () => settings.server.game === "frontier";

/** What the ticker and the lobby ask of the frontier, filled in by frontier/index.ts: they are loaded long before it, and
 *  importing it from them would go round in a circle */
export const frontierGame = {
  musterPacket: (_p: Player): MusterPacket | undefined => undefined,
  musterAction: (_p: Player, _action: string, _payload: Record<string, unknown>): boolean => false,
  assignPosts: (_ready: Player[]): Map<Player, string> => new Map(),
  statLines: (_p: Player | null): [string, string][] => [],
};
