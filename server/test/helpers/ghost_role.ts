// Runs a ghost role event with volunteers standing by, and hands back the event once its spawning is done
import { SSevents } from "../../src/game/events/events";
import { GhostRole, processRunningEvents } from "../../src/game/events/round_event";
import { Player } from "../../src/net/player";

/** Players without a connection, as ghosts answering the poll */
export function volunteers(...userkeys: string[]): Player[] {
  return userkeys.map((ck) => {
    const p: any = new Player(ck, ck, `id_${ck}`, null, null);
    p.send = () => {};
    p.inLobby = false;
    p.openWindow = () => {};
    p.toChat = () => {};
    return p;
  });
}

/** Trigger the event with these candidates instead of a ghost poll; resolves to the event after it tried to spawn */
export async function runGhostRole(id: string, candidates: Player[]): Promise<any> {
  const proto = GhostRole.prototype as any;
  const realCandidates = proto.getCandidates;
  const realTry = proto.trySpawning;
  let ev: any = null;
  let spawning: Promise<void> | null = null;
  proto.getCandidates = async () => [...candidates];
  proto.trySpawning = function (this: any, retry = 0) {
    ev = this;
    spawning = realTry.call(this, retry);
    return spawning;
  };
  try {
    SSevents.trigger(id);
    // the event starts on SSevents' next fire, which the tests run by hand
    processRunningEvents();
    await spawning;
  } finally {
    proto.getCandidates = realCandidates;
    proto.trySpawning = realTry;
  }
  return ev;
}
