// The PDAs as seen from beneath items/pda.ts in the import graph (the message server, the silicons, the newscaster,
// the uplinks): get_viewable_pdas() and the AI's and pAI's built-in messenger (silicon.dm's cmd_*_pda* procs)
import { world } from "../engine/world";
import { Stat, type Mob } from "../engine/mob";
import type { Atom } from "../engine/atom";
import { classFor } from "../engine/registry";
import { prompts } from "./input";
import type { Pda } from "./items/pda";
import type { Picture } from "./items/camera";

const PDA_PATH = "/obj/item/pda";

/** istype(A, /obj/item/pda) */
export const isPda = (A: Atom | null | undefined): A is Pda => !!A && A.isType(PDA_PATH);

/** Every PDA in the world */
export const allPdas = (): ReadonlySet<Pda> => world.instancesOf(classFor(PDA_PATH) as unknown as typeof Pda);

/** get_viewable_pdas(): the PDAs with an owner and their messenger on */
export function getViewablePdas(): Pda[] {
  return [...allPdas()].filter((P) => P.owner && !P.toff && !P.hidden);
}

/** A silicon with a built-in PDA */
export interface PdaSilicon extends Mob {
  aiPDA: Pda | null;
  aicamera?: { stored: readonly Picture[]; selectPicture(user: Mob): Promise<Picture | null> } | null;
}

/** cmd_send_pdamesg() */
export async function cmdSendPdamesg(S: PdaSilicon, user: Mob) {
  const pda = S.aiPDA;
  if (!pda) return;
  if (pda.toff) {
    user.toChat("Turn on your receiver in order to send messages.");
    return;
  }
  const plist = new Map<string, Pda>();
  const namecounts = new Map<string, number>();
  for (const P of getViewablePdas()) {
    if (P === pda) continue;
    // avoid_assoc_duplicate_keys()
    let key = P.owner!;
    const n = namecounts.get(key);
    if (n) {
      namecounts.set(key, n + 1);
      key = `${key} (${n + 1})`;
    } else namecounts.set(key, 1);
    plist.set(key, P);
  }
  const c = await prompts.choose(user, "Please select a PDA", [...plist.keys()].sort());
  if (!c) return;
  const selected = plist.get(c) ?? null;
  if (S.aicamera?.stored.length) {
    const addPhoto = await prompts.choose(user, "Photo: Do you want to attach a photo?", ["Yes", "No"]);
    if (addPhoto === "Yes") pda.picture = await S.aicamera.selectPicture(user);
  }
  if (S.incapacitated()) return;
  await pda.createMessage(S, selected);
}

/** cmd_toggle_pda_receiver() */
export function cmdTogglePdaReceiver(S: PdaSilicon) {
  if (S.stat === Stat.Dead) return;
  if (S.aiPDA) {
    S.aiPDA.toff = !S.aiPDA.toff;
    S.toChat(`<span class='notice'>PDA sender/receiver toggled ${S.aiPDA.toff ? "Off" : "On"}!</span>`);
  } else S.toChat("You do not have a PDA. You should make an issue report about this.");
}

/** cmd_toggle_pda_silent() */
export function cmdTogglePdaSilent(S: PdaSilicon) {
  if (S.stat === Stat.Dead) return;
  if (S.aiPDA) {
    S.aiPDA.silent = !S.aiPDA.silent;
    S.toChat(`<span class='notice'>PDA ringer toggled ${S.aiPDA.silent ? "Off" : "On"}!</span>`);
  } else S.toChat("You do not have a PDA. You should make an issue report about this.");
}

/** cmd_show_message_log() */
export function cmdShowMessageLog(S: PdaSilicon, user: Mob) {
  if (S.incapacitated()) return;
  if (S.aiPDA) user.client?.openWindow({ id: "log", kind: "browse", title: "AI PDA Message Log", width: 400, height: 444, data: { html: S.aiPDA.tnote } });
  else user.toChat("You do not have a PDA. You should make an issue report about this.");
}

