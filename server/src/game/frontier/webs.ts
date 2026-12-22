// What each crew has worked out (a departure, docs/2026-12-21-frontier.md): a research web to a faction, in place of the
// one the station game has. The lathes, consoles, servers and the rest of the original's science work from the web of
// whoever's ship they stand in, or whoever set them up; the old station keeps the original's. A server aboard earns points
// as it always did, one to a crew, and everything the assay bench learns is worth some as well.
import type { Atom } from "../../engine/atom";
import type { Machinery } from "../machinery/machinery";
import { Production } from "../research/production";
import { RndConsole } from "../research/rdconsole";
import { RndServer } from "../research/servers";
import { SSresearch, ScienceTechweb, TECHWEB_POINT_TYPE_DEFAULT } from "../research/techweb";
import { FACTIONS, type FactionId } from "./factions";
import { stateAboard, stateHooks, type ShipState } from "./systems";

/** Research points to the datum */
export const POINTS_A_DATUM = 120;
const webs = new Map<FactionId, ScienceTechweb>();
export function webOf(f: FactionId): ScienceTechweb {
  let W = webs.get(f);
  if (!W) {
    webs.set(f, (W = new ScienceTechweb()));
    W.organization = FACTIONS[f].name;
  }
  return W;
}
/** Whose a machine is when it stands on nobody's ship: whoever unpacked it (outfitters.ts) */
export type Owned = Atom & { setUpBy?: FactionId | null };
export function resetWebs() {
  webs.clear();
  SSresearch.webFor = (A) => {
    if (!A) return SSresearch.scienceTech;
    const f = stateAboard(A)?.faction ?? (A as Owned).setUpBy ?? null;
    return f ? webOf(f) : SSresearch.scienceTech;
  };
}
export const webHooks = {
  /** Something has been learnt by assay, or by whatever else a crew learns by */
  learnt(f: FactionId, data: number) {
    webOf(f).addPointType(TECHWEB_POINT_TYPE_DEFAULT, Math.round(data * POINTS_A_DATUM));
  },
};
/** A machine that was made before anybody could say whose it was works from its own crew's web, and asks for no card of
 *  the station's */
export function settleIn(A: Atom) {
  const M = A as Machinery & { reqAccess?: number[]; reqOneAccess?: number[] | null };
  const W = SSresearch.webFor(A);
  if (A instanceof Production) {
    A.hostResearch = W;
    A.updateResearch();
  } else if (A instanceof RndConsole) {
    A.storedResearch.consolesAccessing.delete(A);
    A.storedResearch = W;
    W.consolesAccessing.add(A);
    A.syncRDevices();
  } else if (A instanceof RndServer) A.storedResearch = W;
  else if ((A as { linkedTechweb?: unknown }).linkedTechweb) (A as { linkedTechweb?: unknown }).linkedTechweb = W;
  if (stateAboard(A) || (A as Owned).setUpBy) {
    M.reqAccess = [];
    M.reqOneAccess = null;
  }
}
stateHooks.fitted = (st: ShipState) => {
  for (const T of st.S.shuttle.turfs()) for (const A of [...T.contents]) if (A.isType("/obj/machinery/rnd") || A.isType("/obj/machinery/computer/rdconsole") || A.isType("/obj/machinery/computer/rdservercontrol") || A.isType("/obj/machinery/doppler_array") || A.isType("/obj/machinery/mecha_part_fabricator")) settleIn(A);
};
