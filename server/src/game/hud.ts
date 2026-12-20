// HUD buttons and hotkeys. intent, swap hands, drop, throw, resist, rest, inventory slots...
import { Storage } from "./items/storage";
import type { Player } from "../net/player";
import { Carbon, Human, type SlotName } from "./mobs/human";
import { Living } from "./mobs/living";
import type { Item } from "../engine/item";
import { world } from "../engine/world";
import { CLICK_CD_RESIST, Intent, NODROP, type Mob } from "../engine/mob";
import { quickEquip, aIntentChange, IntentHotkey } from "./keybindings";
import { moodOf } from "./mood";
import { openLanguageMenu } from "./languages";
import { createArea } from "./items/blueprints";
import { isAdminGhost } from "./mobs/observer";
import { actionButtonClick, actionButtonDrop, hideToggleClick, hideToggleDrop } from "./action_buttons";
import { escapeHtml } from "../engine/atom";

const INTENTS = [Intent.Help, Intent.Disarm, Intent.Grab, Intent.Harm];
const ZONES = ["head", "eyes", "mouth", "chest", "groin", "l_arm", "r_arm", "l_leg", "r_leg", "l_hand", "r_hand", "l_foot", "r_foot"];

export function hudAction(p: Player, payload: Record<string, unknown>) {
  const mob = p.mob;
  if (!mob) return;
  const action = String(payload.action);
  switch (action) {
    case "intent": {
      const i = String(payload.intent);
      const picked = INTENTS.find((x) => x === i);
      // act_intent/segmented/Click(): the quarter clicked with INTENT_STYLE on, else round to the next
      if (picked && !p.prefs.intentStyle) return aIntentChange(mob, IntentHotkey.Right);
      if (picked) mob.intent = picked;
      else if (i === "cycle") mob.intent = INTENTS[(INTENTS.indexOf(mob.intent) + 1) % 4];
      // act_intent/Click(): the single-button selector steps to the mob's next intent
      else if (i === "right") return aIntentChange(mob, IntentHotkey.Right);
      mob.updateHud();
      return;
    }
    case "zone": {
      const z = String(payload.zone);
      if (ZONES.includes(z)) mob.zoneSelected = z;
      mob.updateHud();
      return;
    }
    case "mood": {
      // obj/screen/mood: click to print_mood()
      const m = moodOf(mob);
      if (m) mob.toChat(m.print());
      return;
    }
    case "swap":
      mob.swapHand();
      return;
    case "storage": {
      // /obj/screen/storage and its close button: an empty box takes what's in your hand. The things in the other
      // boxes are atoms of their own, and are clicked as such
      const s = mob.viewingStorage;
      if (!(s instanceof Storage)) return;
      if (payload.act === "close" || !s.uiCanUse(mob)) return s.closeStorage(mob);
      const held = mob.getActiveHeld();
      if (payload.act === "insert" && held) s.storageInsert(held, mob);
      return;
    }
    case "activate": {
      // Z key / clicking the held item: use it in hand
      const held = mob.getActiveHeld();
      if (held && !mob.incapacitated()) {
        held.useInHand(mob);
        mob.updateInhands();
      }
      return;
    }
    case "drop": {
      if (mob.incapacitated(true)) return;
      mob.dropItem(mob.getActiveHeld());
      return;
    }
    case "throw":
      if (mob instanceof Carbon) mob.toggleThrowMode();
      return;
    case "resist":
      if (mob instanceof Living) mob.resist();
      return;
    case "rest":
      if (mob instanceof Living) void mob.layDown();
      return;
    case "pull":
      mob.stopPulling();
      mob.updateHud();
      return;
    case "walk":
      mob.moveIntent = mob.moveIntent === "run" ? "walk" : "run";
      mob.updateHud();
      return;
    case "equip": {
      // E: put the held item in an appropriate slot
      if (!(mob instanceof Human) || mob.incapacitated()) return;
      void quickEquip(mob);
      return;
    }
    case "healthdoll": {
      // /obj/screen/healthdoll/Click()
      if (mob instanceof Human) mob.checkSelfForInjuries();
      return;
    }
    case "internals": {
      // /obj/screen/internals/Click(): if(C.incapacitated()) return
      if (mob.incapacitated()) return;
      (mob as any).toggleInternals?.();
      return;
    }
    case "alert": {
      const id = String(payload.id);
      // Screen objects don't do the normal Click() stuff so we'll cheat
      if (payload.shift) {
        const alert = mob.hudData().alerts?.find((a) => a.id === id);
        if (alert) mob.toChat(`<span class='boldnotice'>${escapeHtml(alert.name)}</span> - <span class='info'>${escapeHtml(alert.desc)}</span>`);
        return;
      }
      const L = mob as Living;
      if ((id === "handcuffed" || id === "legcuffed" || id === "buckled") && L.canResist?.()) {
        // /obj/screen/alert/restrained/Click() and restrained/buckled/Click()
        L.changeNextMove(CLICK_CD_RESIST);
        if (id === "buckled") {
          if (L.lastSpecial <= world.time) L.resistBuckle();
        } else if (L.canMove() && L.lastSpecial <= world.time) L.resistRestraints();
      } else if (id === "fire") L.resist?.();
      else {
        world.events.emit("alertClicked", mob, id);
        (mob as any).clickAlert?.(id);
      }
      return;
    }
    case "slot":
      return slotClick(p, String(payload.slot), payload);
    case "action":
      return actionButtonClick(p, mob, String(payload.id), payload);
    case "actiondrag":
      return actionButtonDrop(p, mob, String(payload.id), payload.over ? String(payload.over) : null, payload.loc ? String(payload.loc) : null);
    case "actiontoggle":
      return hideToggleClick(p, mob, payload);
    case "actiontoggledrag":
      return hideToggleDrop(mob, payload.loc ? String(payload.loc) : null);
    // /obj/screen/movable/pic_in_pic
    case "picture":
      for (const P of [...p.pictures]) if (P.id === Number(payload.id)) P.button(String(payload.button));
      return;
    case "picturedrag":
      for (const P of p.pictures) if (P.id === Number(payload.id)) P.drop(String(payload.loc));
      return;
    case "ghost":
      world.events.emit("ghostButton", p, String(payload.button));
      return;
    case "language":
      openLanguageMenu(p);
      return;
    // /obj/screen/area_creator/Click()
    case "area":
      if (mob.incapacitated() || (mob.isType("/mob/dead") && !isAdminGhost(mob))) return;
      if (!mob.getTurf()?.area.outdoors) return void mob.toChat("<span class='warning'>There is already a defined structure here.</span>");
      void createArea(mob);
      return;
    case "craft":
      world.events.emit("openCrafting", mob);
      return;
    // datum/hud/robot's buttons
    case "robot":
      world.events.emit("robotHudButton", mob, String(payload.button));
      return;
  }
}

/** A mob with inventory slots besides its hands: humans, and drones with their hat and internal storage */
type SlotWearer = Mob & { getSlot(slot: string): Item | null; slotOf(item: Item): string | null; equipToSlot(item: Item, slot: string): boolean };
const isSlotWearer = (m: Mob | null): m is SlotWearer => !!m && typeof (m as Partial<SlotWearer>).getSlot === "function" && typeof (m as Partial<SlotWearer>).equipToSlot === "function";

/** Clicking an inventory slot on the hud */
function slotClick(p: Player, slot: string, payload: Record<string, unknown>) {
  const mob = p.mob;
  if (!isSlotWearer(mob)) return;
  if (mob.incapacitated(true) && slot !== "l_hand" && slot !== "r_hand") return;
  const inSlot = mob.getSlot(slot);
  const held = mob.getActiveHeld();
  if (payload.shift && inSlot) {
    mob.examinate(inSlot);
    return;
  }
  if (payload.alt && inSlot) {
    (inSlot as any).altClick?.(mob);
    return;
  }
  // Clicking a hand slot
  if (slot === "l_hand" || slot === "r_hand") {
    const hand = slot === "l_hand" ? 0 : 1;
    if (hand !== mob.activeHand) {
      // hand/Click(): the empty part of the other hand, around what it holds, swaps to it
      if (inSlot && payload.slotOnly && !payload.shift && !payload.alt && !payload.ctrl) {
        mob.swapHand();
        return;
      }
      // Clicking your other hand: if its got an item and your active hand has one too, use it on it
      if (inSlot && held) {
        mob.clickOn(inSlot, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
        return;
      }
      // An empty hand on the item in your other hand: ClickOn() it, so its attack_hand() runs (a bag opens, a pizza
      // comes out of its box, anything else moves across). Ctrl moves a bag across without opening it
      if (inSlot && !held) {
        if (!payload.ctrl) {
          mob.clickOn(inSlot, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
          mob.updateHud();
          return;
        }
        mob.unequip(inSlot, true);
        mob.putInActiveHand(inSlot);
        mob.updateHud();
        return;
      }
      if (mob.activeHand !== hand) mob.swapHand();
      return;
    }
    if (inSlot) {
      inSlot.useInHand(mob);
      mob.updateInhands();
    }
    return;
  }
  if (inSlot) {
    if (held) {
      // Using the held thing on the worn thing (putting stuff in your backpack mostly)
      mob.clickOn(inSlot, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
      return;
    }
    if (inSlot.attackHandWorn(mob)) return;
    // Empty hand on a storage item opens it, anything else takes it off
    if ((inSlot as any).openStorage && !payload.ctrl) {
      (inSlot as any).openStorage(mob);
      return;
    }
    takeOff(mob, inSlot);
    return;
  }
  if (held) {
    const equip = mob instanceof Human ? mob.putOn(held, slot as SlotName) : Promise.resolve(mob.equipToSlot(held, slot));
    void equip.then((worn) => worn || mob.toChat("<span class='warning'>You are unable to equip that!</span>"));
  }
}

async function takeOff(mob: SlotWearer, item: Item) {
  if (item.equipDelaySelf && !(await mob.doAfter(item.equipDelaySelf, item, { needHands: false }))) return;
  if (mob.slotOf(item) === null) return;
  if (mob.getActiveHeld()) return;
  // canUnEquip(): TRAIT_NODROP keeps it on
  if (item.itemFlags & NODROP) return;
  mob.unequip(item);
  mob.putInActiveHand(item);
}
