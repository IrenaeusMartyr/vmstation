// The lists the Secrets panel shows: GLOB.admin_log, GLOB.bombers, GLOB.lastsignalers and GLOB.lawchanges
import { world } from "../engine/world";
import { stationTime } from "../game/util";

export const secretsLogs = {
  admin: [] as string[],
  bombers: [] as string[],
  signalers: [] as string[],
  lawChanges: [] as string[],
};
const stamp = () => `${stationTime(world.time)}`;
/** The original kept the last hundred signalers and law changes */
function push(list: string[], line: string) {
  list.push(`${stamp()} : ${line}`);
  if (list.length > 100) list.shift();
}
/** Through log_bomber() (game/bomber_log.ts), except for what has its own words */
export const addBomber = (line: string) => push(secretsLogs.bombers, line);
export const logSignaler = (line: string) => push(secretsLogs.signalers, line);
export const logLawChange = (line: string) => push(secretsLogs.lawChanges, line);
