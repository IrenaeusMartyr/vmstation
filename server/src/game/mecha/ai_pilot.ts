// AI piloting, from mecha.dm transfer_ai()/ai_enter_mech()/attack_ai() and ai.dm's ai_take_control.
// An intelliCard uploads a carded AI into an empty mech, or pulls it back out while maintenance protocols are on.
// An AI in its core can take an unpiloted mech that has an AI control beacon, and a malfunctioning AI with the
// domination module can seize any mech, ejecting its pilot. Once inside, the keys drive the mech, normal clicks
// stay AI interactions and middle clicks use the mech. One AI enters, no AI leaves.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { AI } from "../mobs/silicon";
import { Mecha } from "./mecha";
import { mechTrackers } from "../machinery/control_consoles";

type Card = Item & { ai: AI | null; updateIcon(): void };

function hasControlBeacon(m: Mecha) {
  return mechTrackers(m).some((t) => t.isType("/obj/item/mecha_parts/mecha_tracking/ai_control"));
}

/** ai_enter_mech() */
export function aiEnterMech(m: Mecha, ai: AI) {
  ai.aiRestorePower();
  ai.forceMove(m);
  m.occupant = ai;
  ai.cancelCamera();
  ai.controlledMech = m;
  ai.eye = m;
  if (ai.aiEye) ai.aiEye.forceMove(m.getTurf());
  m.grantActions(ai, false);
  m.updateIcon();
  m.playSound("sound/machines/windowdoor.ogg", 50, true);
  if (!m.internalDamage) ai.client?.sendSound({ file: "sound/mecha/nominal", volume: 50 });
  ai.toChat(ai.canDominateMechs ? `<span class='announce'>Takeover of ${e(m.name)} complete! You are now loaded onto the onboard computer. Do not attempt to leave the station sector!</span>` : "<span class='notice'>You have been uploaded to a mech's onboard computer.</span>");
  ai.toChat("<span class='reallybig boldnotice'>Use Middle-Mouse to activate mech functions and equipment. Click normally for AI interactions.</span>");
  ai.updateHud();
  log(LogCategory.Game, `AI ${ai.ckey} was loaded into ${m.name}`);
}

/** mecha/transfer_ai(): an intelliCard downloads the AI pilot (in maintenance mode) or uploads a carded AI */
export function mechTransferAi(m: Mecha, interaction: number, user: Mob, card: Card) {
  if (interaction === 1) {
    // AI_TRANS_TO_CARD: the mech must be in maintenance mode
    if (!m.state) return user.toChat(`<span class='warning'>${e(m.name)} must have maintenance protocols active in order to allow a transfer.</span>`);
    const ai = m.occupant;
    if (!(ai instanceof AI)) return user.toChat(`<span class='warning'>No AI detected in the ${e(m.name)} onboard computer.</span>`);
    // So the AI has power on the card
    ai.aiRestorePower();
    ai.controlDisabled = true;
    ai.radioEnabled = false;
    ai.disconnectShell();
    m.removeActions(ai);
    m.occupant = null;
    ai.forceMove(card);
    card.ai = ai;
    ai.controlledMech = null;
    if (ai.eye === m) ai.eye = null;
    m.updateIcon();
    ai.updateHud();
    ai.toChat("You have been downloaded to a mobile storage device. Wireless connection offline.");
    user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${e(ai.name)} (${1000 + Math.floor(Math.random() * 9000)}.exe) removed from ${e(m.name)} and stored within local memory.`);
    return;
  }
  if (interaction !== 2) return;
  // AI_TRANS_FROM_CARD
  const ai = card.ai;
  if (!ai) return user.toChat("<span class='warning'>There is no AI currently installed on this device.</span>");
  // Recall a shelled AI so it can be checked for a client
  if (ai.deployedShell) ai.disconnectShell();
  if (ai.stat !== Stat.Conscious || !ai.client) return user.toChat(`<span class='warning'>${e(ai.name)} is currently unresponsive, and cannot be uploaded.</span>`);
  // Normal AIs cannot steal mechs
  if (m.occupant || m.dnaLock) return user.toChat(`<span class='warning'>Access denied. ${e(m.name)} is ${m.occupant ? "currently occupied" : "secured with a DNA lock"}.</span>`);
  ai.controlDisabled = false;
  ai.radioEnabled = true;
  user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${e(ai.name)} (${1000 + Math.floor(Math.random() * 9000)}.exe) installed and executed successfully. Local copy has been removed.`);
  card.ai = null;
  aiEnterMech(m, ai);
}
(Mecha.prototype as Mecha & { transferAi?: unknown }).transferAi = function (this: Mecha, interaction: number, user: Mob, _AI: AI | null, card: Card) {
  mechTransferAi(this, interaction, user, card);
};

/** AI_MECH_HACK: the AI leaves a dead core behind and takes the mech */
export function aiTakeControl(m: Mecha, ai: AI) {
  if (!ai.canDominateMechs && !hasControlBeacon(m)) return;
  if (ai.controlledMech) return ai.toChat("<span class='warning'>You are already loaded into an onboard computer!</span>");
  if (m.z !== ai.z) return ai.toChat("<span class='warning'>Exosuit is no longer near active cameras.</span>");
  if (!ai.loc?.isTurf()) return ai.toChat("<span class='warning'>You aren't in your core!</span>");
  if (m.occupant) {
    if (!ai.canDominateMechs) return ai.toChat("<span class='warning'>This exosuit has a pilot and cannot be controlled.</span>");
    ai.toChat("<span class='warning'>Pilot detected! Forced ejection initiated!</span>");
    m.occupant.toChat("<span class='danger'>You have been forcibly ejected!</span>");
    m.goOut(true);
  }
  world.spawn("/obj/structure/AIcore/deactivated", ai.getTurf());
  aiEnterMech(m, ai);
  log(LogCategory.Game, `AI ${ai.ckey} took control of ${m.name}${ai.canDominateMechs ? " (domination)" : ""}`);
}

/** attack_ai(): diagnostics, and the offer to take control */
function attackAI(m: Mecha, ai: AI) {
  for (const l of m.examine(ai)) ai.toChat(l);
  const beacons = mechTrackers(m);
  if (ai.canDominateMechs) {
    const b = beacons[0];
    if (b) ai.toChat(`<span class='danger'>Warning: Tracking Beacon detected. Enter at your own risk. Beacon Data:</span><br>${b.info() ?? ""}`);
  } else {
    if (m.occupant) return ai.toChat("<span class='warning'>This exosuit has a pilot and cannot be controlled.</span>");
    const b = beacons.find((t) => t.isType("/obj/item/mecha_parts/mecha_tracking/ai_control"));
    if (!b) return ai.toChat("<span class='warning'>You cannot control exosuits without AI control beacons installed.</span>");
    ai.toChat(`<span class='notice'>Status of ${e(m.name)}:</span><br>${b.info() ?? ""}`);
  }
  ai.client?.openWindow({
    id: `picker:mechai${m.id}`, kind: "picker", title: e(m.name), width: 300, height: 160,
    data: { ui: "mechai", action: "take", arg: "what", extra: { mech: m.id }, options: [{ id: "take", name: ai.canDominateMechs ? "ASSUME DIRECT CONTROL?" : "Take control of exosuit?" }] },
  });
}

registerUI("mechai", (p, _a, params) => {
  const m = world.get(Number(params.mech));
  const ai = p.mob;
  if (m instanceof Mecha && ai instanceof AI && ai.stat === Stat.Conscious && !ai.controlDisabled) aiTakeControl(m, ai);
});

// The AI clicking a mech from its core
world.events.on("aiClickMech", (ai: AI, m: Mecha) => attackAI(m, ai));


// Middle click: an AI pilot uses the mech's equipment
world.events.on("middleClick", (mob: Mob, target: Atom) => {
  if (!(mob instanceof AI) || !(mob.loc instanceof Mecha) || mob.loc.occupant !== mob || mob.stat !== Stat.Conscious) return;
  void mob.loc.use(target, {});
});
