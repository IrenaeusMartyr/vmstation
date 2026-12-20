// modules/keybindings: every key pressed and released reaches the server by its BYOND name. The client level handles
// the keys anyone may press at any time, an admin's holder the admin keys, then the mob's key_down() runs from the most
// specific type to /mob: the cyborg's and AI's, the human's, the carbon's, the living's and the mob's own.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { Player } from "../net/player";
import { HudStyle, Intent, Mob, Stat } from "../engine/mob";
import type { Item } from "../engine/item";
import { world } from "../engine/world";
import { Living } from "./mobs/living";
import { Carbon, Human } from "./mobs/human";
import { AI, Cyborg } from "./mobs/silicon";
import { Storage } from "./items/storage";
import { Mecha } from "./mecha/mecha";
import { addVerb, runVerb } from "./verbs";
import { movementRemap } from "../net/input";

/** INTENT_HOTKEY_LEFT and INTENT_HOTKEY_RIGHT: not intents, but the directions to cycle them */
export enum IntentHotkey {
  Left = "left",
  Right = "right",
}

/** MOB_FACE_DIRECTION_DELAY */
const MOB_FACE_DIRECTION_DELAY = 100;

/** SSinput.movement_keys: WASD, and the arrow keys (and the numpad with Num Lock off) */
export const MOVEMENT_KEYS: Readonly<Record<string, number>> = {
  W: NORTH, A: WEST, S: SOUTH, D: EAST,
  North: NORTH, West: WEST, South: SOUTH, East: EAST,
};

/** client/keyDown() */
export function keyDown(p: Player, key: string): void {
  p.keysHeld.set(key, world.time);
  // Client-level keybindings are ones anyone should be able to do at any time
  switch (key) {
    case "F1":
      // Ctrl+Shift+F1 opened BYOND's options dialog, which a browser has no counterpart to
      if (!(p.keysHeld.has("Ctrl") && p.keysHeld.has("Shift"))) runVerb(p, "adminhelp_open", {});
      return;
    case "F2":
      // The screenshot is taken by the client itself
      return;
    case "F12":
      if (p.mob) buttonPressedF12(p.mob);
      return;
  }
  if (p.rank) adminKeyDown(p, key);
  if (p.mob) mobKeyDown(p.mob, key, p);
}

/** client/keyUp() */
export function keyUp(p: Player, key: string): void {
  p.keysHeld.delete(key);
  const mob = p.mob;
  if (!mob) return;
  // /mob/key_up()
  if (key === "Alt") toggleMoveIntent(mob);
}

/** /datum/admins/key_down() */
function adminKeyDown(p: Player, key: string): void {
  switch (key) {
    case "F3":
      runVerb(p, "admin_asay", {});
      return;
    case "F5":
      runVerb(p, "admin_aghost", {});
      return;
    case "F6":
      runVerb(p, "admin_panel", {});
      return;
    case "F7":
      runVerb(p, "togglebuildmodeself", {});
      return;
    case "F8":
      runVerb(p, p.keysHeld.has("Ctrl") ? "stealth" : "invisimin", {});
      return;
    case "F10":
      runVerb(p, "admin_dsay", {});
      return;
  }
}

/** The key_down() chain, most specific type first. Each returns true once it has used the key */
function mobKeyDown(mob: Mob, key: string, p: Player): void {
  if (mob instanceof Cyborg && robotKeyDown(mob, key)) return;
  if (mob instanceof AI) {
    // A numpad number is the number itself to the AI, all the way down the chain
    if (/^Numpad\d$/.test(key)) key = key[6];
    if (aiKeyDown(mob, key, p)) return;
  }
  if (mob instanceof Human && p.keysHeld.has("Shift") && humanShiftKeyDown(mob, key, p)) return;
  if (mob instanceof Carbon && carbonKeyDown(mob, key)) return;
  if (mob instanceof Living && key === "B") {
    mob.resist();
    return;
  }
  baseMobKeyDown(mob, key, p);
}

/** /mob/living/silicon/robot/key_down() */
function robotKeyDown(R: Cyborg, key: string): boolean {
  switch (key) {
    case "1":
    case "2":
    case "3":
      R.toggleModule(Number(key));
      return true;
    case "4":
      aIntentChange(R, IntentHotkey.Left);
      return true;
    case "Q":
      R.uneqActive();
      return true;
  }
  return false;
}

/** /mob/living/silicon/ai/key_down(): the camera hotkeys. Ctrl and a number saves the spot, the number jumps back to it */
function aiKeyDown(A: AI, key: string, p: Player): boolean {
  const eye = A.aiEye;
  if (key === "`" || key === "0") {
    if (A.camPrev) eye?.setEyeLoc(A.camPrev);
    return true;
  }
  if (!/^[1-9]$/.test(key)) return false;
  const slot = Number(key);
  if (p.keysHeld.has("Ctrl")) {
    A.camHotkeys[slot - 1] = eye?.loc ?? null;
    A.toChat(`Location saved to Camera Group ${slot}.`);
    return true;
  }
  const saved = A.camHotkeys[slot - 1];
  if (saved) {
    A.camPrev = eye?.loc ?? null;
    eye?.setEyeLoc(saved);
    return true;
  }
  return false;
}

/** /mob/living/carbon/human/key_down() with Shift held: Shift+E the belt, Shift+B the backpack */
function humanShiftKeyDown(H: Human, key: string, p: Player): boolean {
  if (key === "E") {
    quickStore(H, "belt", "You have no belt to take something out of!", "There's nothing in your belt to take out!", p);
    return true;
  }
  if (key === "B") {
    quickStore(H, "back", "You have no backpack to take something out of!", "There's nothing in your backpack to take out!", p);
    return true;
  }
  return false;
}

/** Put the held thing in the worn container, take out the last thing put in it, or wear the held thing there */
function quickStore(H: Human, slot: "belt" | "back", noneMessage: string, emptyMessage: string, p: Player): void {
  if (H.incapacitated()) return;
  const thing = H.getActiveHeld();
  const worn = H.getSlot(slot);
  if (!worn) {
    // We also let you equip a belt or a backpack like this
    if (!thing) {
      p.toChat(`<span class='warning'>${noneMessage}</span>`);
      return;
    }
    if (H.equipToSlot(thing, slot)) H.updateInhands();
    return;
  }
  if (!(worn instanceof Storage)) {
    if (!thing) worn.attackHand(H);
    else p.toChat("<span class='warning'>You can't fit anything in!</span>");
    return;
  }
  if (thing) {
    if (!worn.storageInsert(thing, H)) p.toChat("<span class='warning'>You can't fit anything in!</span>");
    return;
  }
  if (!worn.contents.length) {
    p.toChat(`<span class='warning'>${emptyMessage}</span>`);
    return;
  }
  const stored = worn.contents[worn.contents.length - 1] as Item & { onFound?(finder: Mob): boolean };
  if (!stored || stored.onFound?.(H)) return;
  stored.attackHand(H);
}

/** /mob/living/carbon/key_down() */
function carbonKeyDown(C: Carbon, key: string): boolean {
  switch (key) {
    case "R":
    case "Southwest":
      C.toggleThrowMode();
      return true;
    case "1":
      aIntentChange(C, Intent.Help);
      return true;
    case "2":
      aIntentChange(C, Intent.Disarm);
      return true;
    case "3":
      aIntentChange(C, Intent.Grab);
      return true;
    case "4":
      aIntentChange(C, Intent.Harm);
      return true;
  }
  return false;
}

/** /mob/key_down() */
function baseMobKeyDown(mob: Mob, key: string, p: Player): void {
  switch (key) {
    case "Delete":
    case "H":
      if (!mob.pulling) mob.toChat("<span class='warning'>You are not pulling anything!</span>");
      else {
        mob.stopPulling();
        mob.updateHud();
      }
      return;
    case "Insert":
    case "G":
      aIntentChange(mob, IntentHotkey.Right);
      return;
    case "F":
      aIntentChange(mob, IntentHotkey.Left);
      return;
    case "X":
    case "Northeast":
      mob.swapHand();
      return;
    case "Y":
    case "Z":
    case "Southeast":
      activateHeldObject(mob);
      return;
    case "Q":
    case "Northwest": {
      const I = mob.getActiveHeld();
      if (!I) mob.toChat("<span class='warning'>You have nothing to drop in your hand!</span>");
      else mob.dropItem(I);
      return;
    }
    case "E":
      void quickEquip(mob);
      return;
    case "Alt":
      toggleMoveIntent(mob);
      return;
    case "Numpad8":
      // Repeated presses go head, eyes, mouth
      selectZone(mob, mob.zoneSelected === "head" ? "eyes" : mob.zoneSelected === "eyes" ? "mouth" : "head");
      return;
    case "Numpad4":
      selectZone(mob, "r_arm");
      return;
    case "Numpad5":
      selectZone(mob, "chest");
      return;
    case "Numpad6":
      selectZone(mob, "l_arm");
      return;
    case "Numpad1":
      selectZone(mob, "r_leg");
      return;
    case "Numpad2":
      selectZone(mob, "groin");
      return;
    case "Numpad3":
      selectZone(mob, "l_leg");
      return;
  }
  if (p.keysHeld.has("Ctrl")) {
    const pressed = MOVEMENT_KEYS[key];
    if (pressed) face(mob, movementRemap.get(pressed) ?? pressed, p);
  }
}

/** a_intent_change(): pick an intent the mob has, or cycle left or right through them */
export function aIntentChange(mob: Mob, input: Intent | IntentHotkey): void {
  const possible = mob.possibleAIntents;
  if (!possible?.length) return;
  if (possible.includes(input as Intent)) mob.intent = input as Intent;
  else {
    // Failsafe for an intent the mob doesn't have: start from the first
    let current = Math.max(0, possible.indexOf(mob.intent));
    if (input === IntentHotkey.Right) current += 1;
    if (input === IntentHotkey.Left) current -= 1;
    if (current < 0) current = possible.length - 1;
    if (current >= possible.length) current = 0;
    mob.intent = possible[current];
  }
  mob.updateHud();
  mob.intentChanged();
}

/** mode(), "Activate Held Object": use the held item in hand, unless in a mech or incapacitated */
function activateHeldObject(mob: Mob): void {
  if (mob.loc instanceof Mecha) return;
  if (mob.incapacitated()) return;
  const I = mob.getActiveHeld();
  if (!I) return;
  I.attackSelf(mob);
  mob.updateInhands();
}

/** quick_equip() and equip_to_best_slot(): wear it, or failing that put it in the open container, the other hand's,
 * the belt or the backpack */
export async function quickEquip(mob: Mob): Promise<void> {
  const I = mob.getActiveHeld();
  if (!I) return;
  if (mob instanceof Human && (await mob.putOn(I))) {
    mob.updateInhands();
    return;
  }
  if (I.equipDelaySelf) return;
  const open = mob.viewingStorage;
  if (open instanceof Storage && open.storageInsert(I, mob)) return;
  const wearer = mob as Mob & { getSlot?(slot: string): Item | null };
  const possible = [mob.getInactiveHeld(), ...(wearer.getSlot ? [wearer.getSlot(mob.getBeltSlot()), wearer.getSlot(mob.getBackSlot())] : [])];
  for (const container of possible) if (container instanceof Storage && container.storageInsert(I, mob)) return;
  mob.toChat("<span class='warning'>You are unable to equip that!</span>");
}

/** toggle_move_intent() */
function toggleMoveIntent(mob: Mob): void {
  mob.moveIntent = mob.moveIntent === "run" ? "walk" : "run";
  mob.updateHud();
}

/** The zone selector's set_selected_zone(), from the body_* verbs */
function selectZone(mob: Mob, zone: string): void {
  mob.zoneSelected = zone;
  mob.updateHud();
}

/** button_pressed_F12(): the next HUD style, standard then reduced then none */
function buttonPressedF12(mob: Mob): void {
  mob.hudVersion = mob.hudVersion === HudStyle.NoHud ? HudStyle.Standard : mob.hudVersion + 1;
  mob.updateHud();
  mob.toChat("<span class='info'>Switched HUD mode. Press F12 to toggle.</span>");
}

/** canface(): not before the last turn has settled, while dead or out cold, anchored, transforming or restrained;
 * a living mob also needs to be able to move */
function canface(mob: Mob, p: Player): boolean {
  if (world.time < p.lastTurn) return false;
  if (mob.stat === Stat.Dead || mob.stat === Stat.Unconscious) return false;
  if (mob.anchored) return false;
  if (mob instanceof Living) {
    if (mob.notransform) return false;
    // mobility_flags & MOBILITY_MOVE
    if (!mob.canMove()) return false;
  }
  if (mob.restrained()) return false;
  return true;
}

/** northface(), southface(), eastface() and westface() */
function face(mob: Mob, dir: number, p: Player): void {
  if (!canface(mob, p)) return;
  mob.dir = dir;
  p.lastTurn = world.time + MOB_FACE_DIRECTION_DELAY;
}

/** toggle_hotkey_verbs(), "Toggle hotkey buttons": the human HUD's resist and throw buttons off and back on */
addVerb({
  name: "toggle_hotkey_verbs",
  label: "Toggle hotkey buttons",
  category: "OOC",
  available: (p) => p.mob instanceof Human,
  run: (p) => {
    const mob = p.mob;
    if (!(mob instanceof Human)) return;
    mob.hotkeyUiHidden = !mob.hotkeyUiHidden;
    mob.updateHud();
  },
});
