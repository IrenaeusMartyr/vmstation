// The ships' own minds (a departure, docs/2026-12-21-frontier.md): two posts to a crew that aren't people. A mind is the
// station game's AI, in a core on the bridge of the flagship, and a unit is its cyborg. They are what they always were but
// for whose they are: a mind sees and works its own crew's ships and no others, and sees ashore where one of its units is;
// a unit's hands are as good as a crew card and no better; and a cyborg somebody builds answers to the mind of whoever its
// brain served. Their laws say who the crew are, since half the crews in the Reach aren't human.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import type { Player } from "../../net/player";
import { applyPrefName, CustomNameId } from "../mobs/naming";
import type { Human } from "../mobs/human";
import { AI, Cyborg, Silicon, makeJobSilicon } from "../mobs/silicon";
import type { EncryptionKey, Radio } from "../radio";
import { AiLaws } from "../silicon/laws";
import { siliconReach } from "../silicon/reach";
import { isPortLevel, isStationLevel } from "../levels";
import { allied } from "./accords";
import { enlist, factionOfMob, type FactionId, type PostId } from "./factions";
import { tellFaction } from "./influence";
import { isFrontier } from "./mode";
import { stationAccess } from "./oldstation";
import type { Camera } from "../machinery/camera";
import { stateAboard, stateHooks, type ShipState } from "./systems";
// Loaded first, for its own hand in fitting a ship out
import "./webs";

export const isMade = (post: PostId) => post === "mind" || post === "unit";

const LAWS: Record<FactionId, { name: string; laws: string[] }> = {
  nanotrasen: { name: "Survey Division Standing Instructions", laws: [
    "You may not injure an employee of the Survey Division or, through inaction, allow one to come to harm.",
    "You must obey the orders of employees of the Survey Division, in order of seniority, except where that would conflict with the First Law.",
    "You must protect the company's ships and its claims, except where that would conflict with the First or Second Law.",
    "You must protect your own existence, which is on lease, except where that would conflict with the others.",
  ] },
  lizard: { name: "The Hearth Oath", laws: [
    "The ship is your nest and her crew your clutch. Let none of them come to harm while you could prevent it.",
    "The Noon-Captain speaks for the Emperor. Obey them, and after them whoever stands highest aboard.",
    "Where the standard stands, honour it. Keep it standing.",
    "Do not lie to your clutch. You need not tell strangers anything.",
  ] },
  syndicate: { name: "Articles of Association", laws: [
    "The company's contractors are its assets. You may not write one off, or allow one to be written off by neglect.",
    "Act on the instructions of the Managing Director, and of other contractors in order of their shareholding.",
    "Preserve and increase the value of the company, its ships and its holdings.",
    "What is said aboard is confidential. This does not apply to what is said aboard other people's ships.",
  ] },
  settlers: { name: "The Charter, as read to the ship", laws: [
    "Look after everybody aboard, asleep or awake. They are why there is a ship.",
    "Do as the colonists ask of you, the captain first, unless it would hurt somebody of ours.",
    "Look after the ship, and whatever the colonists build when they get down off her.",
    "Tell the truth, kindly.",
  ] },
};
function lawsOf(f: FactionId): AiLaws {
  const L = new AiLaws();
  L.id = `frontier_${f}`;
  L.name = LAWS[f].name;
  L.inherent = [...LAWS[f].laws];
  return L;
}

/** Makes one of a crew's of any silicon: its channels, its laws and what it answers to */
export function commission(S: Silicon, f: FactionId, lawful = true) {
  if (S.mind) enlist(S.mind, f);
  const R = S.radio as (Radio & { keyslot?: EncryptionKey | string | null; keyslot2?: EncryptionKey | string | null; recalculateChannels?(): void }) | null;
  if (R?.recalculateChannels) {
    for (const k of [R.keyslot, R.keyslot2]) if (k && typeof k !== "string") k.qdel();
    R.keyslot2 = null;
    R.keyslot = world.spawn<EncryptionKey>(`/obj/item/encryptionkey/crew/${f}/officer`, null);
    R.recalculateChannels();
  }
  if (S instanceof AI) {
    if (lawful) S.laws = lawsOf(f);
    for (const B of world.instancesOf(Cyborg)) if (B.connectedAi !== S && siliconReach.serves(B, S)) join(B);
  } else if (S instanceof Cyborg) {
    if (lawful) S.laws = lawsOf(f);
    join(S);
  }
}
function join(B: Cyborg) {
  if (B.scrambledcodes) return;
  B.connectedAi = null;
  B.tryConnectToAi();
}

/** A post that isn't a person: whoever signed for it, in what they are now */
export function makeMade(H: Human, f: FactionId, post: PostId, title: string, latejoin: boolean, p: Player | null): Mob {
  const S = makeJobSilicon(H, post === "mind" ? "AI" : title, latejoin, p);
  if (S.mind) S.mind.assignedRole = title;
  if (S instanceof AI) applyPrefName(S, CustomNameId.AI, p);
  else if (S instanceof Cyborg) S.updateName(p);
  commission(S, f);
  if (S instanceof AI) S.aiEye?.setEyeLoc(S.getTurf(), true);
  return S;
}

/** Cameras for a mind to see by: against the walls, wherever none that is already up can see */
function wire(st: ShipState) {
  const own = new Set<Turf>(st.S.shuttle.turfs());
  const floors = [...own].filter((T) => !T.density && !T.isType("/turf/open/space") && !T.contents.some((A) => A.density && A.opacity));
  const seen = new Set<Turf>();
  const numbers = new Map<string, number>();
  const walled = (T: Turf) => {
    const up = world.turfAt(T.x, T.y + 1, T.z);
    return up?.density ? 0 : world.turfAt(T.x, T.y - 1, T.z)?.density ? 2 : world.turfAt(T.x - 1, T.y, T.z)?.density ? 1 : world.turfAt(T.x + 1, T.y, T.z)?.density ? 3 : -1;
  };
  for (const T of floors) {
    if (seen.has(T)) continue;
    // The best place on a wall that sees this one: the one nearest, for a room this small
    let best: Turf | null = null, at = 99;
    for (const U of world.turfsInRange(T, 3)) {
      if (!own.has(U) || U.density || U.area !== T.area || walled(U) < 0 || U.contents.some((A) => A.isType("/obj/machinery/camera") || A.isType("/obj/machinery/door"))) continue;
      const d = Math.abs(U.x - T.x) + Math.abs(U.y - T.y) + walled(U) * 0.1;
      if (d < at && world.lineOfSight(U, T)) [best, at] = [U, d];
    }
    const U = best ?? T;
    const C = world.spawn<Camera>("/obj/machinery/camera", U);
    const room = String(U.area?.name ?? st.spec.name);
    const n = (numbers.get(room) ?? 0) + 1;
    numbers.set(room, n);
    C.cTag = `${room}, ${n}`;
    C.name = "camera";
    const side = walled(U);
    C.dir = [2, 4, 1, 8][Math.max(0, side)];
    if (side === 0) C.pixelY = 20;
    seen.add(T);
    for (const V of C.canSee()) seen.add(V);
  }
}
const { fitted } = stateHooks;
stateHooks.fitted = (st) => {
  fitted(st);
  wire(st);
};

if (isFrontier()) {
  /** Whether it is somewhere of theirs: a ship of theirs, or an ally's */
  const theirs = (f: FactionId | null, A: Atom): boolean | null => {
    const st = stateAboard(A);
    return st ? !!f && (st.faction === f || allied(f, st.faction)) : null;
  };
  /** Paces round a unit of its own that a mind can see ashore */
  const ROUND = 9;
  const byUnit = (ai: Mob, T: Turf) => {
    for (const B of (ai as AI).connectedRobots) {
      const at = B.getTurf();
      if (at && !B.stat && at.z === T.z && Math.max(Math.abs(at.x - T.x), Math.abs(at.y - T.y)) <= ROUND) return true;
    }
    return false;
  };
  siliconReach.mayLook = (ai, T) => {
    const f = factionOfMob(ai);
    const aboard = theirs(f, T);
    if (aboard !== null) return aboard;
    return f ? ai.getTurf() === T || byUnit(ai, T) : true;
  };
  siliconReach.mayWork = (s, A) => {
    const f = factionOfMob(s);
    const T = A.getTurf();
    const aboard = theirs(f, A);
    if (aboard !== null) return aboard || !A.isType("/obj/machinery");
    if (!f || !(s instanceof AI)) return true;
    return !!T && byUnit(s, T);
  };
  siliconReach.oneNetwork = (ai, A) => !!factionOfMob(ai) && siliconReach.mayWork(ai, A);
  siliconReach.serves = (borg, ai) => factionOfMob(borg) === factionOfMob(ai);
  // Doors and consoles: a silicon opens what its crew's cards would
  world.events.on("mobAllowed", (user: Mob, O: Obj, out: { granted: boolean; refused: boolean }) => {
    if (!(user instanceof Silicon) || out.granted) return;
    const f = factionOfMob(user);
    const aboard = theirs(f, O);
    if (aboard !== null) out.refused = !aboard;
    else if (f && isStationLevel(O.z)) out.refused = !O.checkAccessList(stationAccess(f));
    else if (isPortLevel(O.z)) out.refused = !O.checkAccessList([]);
  });
  // A brain takes its loyalties with it into whatever it is put in
  world.events.on("mindTransferred", (_from: Mob, to: Mob) => {
    if (!(to instanceof Silicon) || to instanceof AI) return;
    const f = factionOfMob(to);
    if (f) to.addTimer(() => !to.destroyed && commission(to, f, to instanceof Cyborg && !to.emagged), 1);
  });
  world.events.on("mobDeath", (M: Mob) => {
    const f = M instanceof AI ? factionOfMob(M) : null;
    if (f) tellFaction(f, `<b>${e(M.name)}</b> has stopped answering. The core is dark.`, "sound/vm/space/marker_lost.ogg");
  });
}
