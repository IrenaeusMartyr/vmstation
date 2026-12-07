// Clicking on stuff. Ported from _onclick/click.dm, which was 400 lines of if statements.
// This is fewer if statements. Still a lot of if statements though
//
// left click    = use what's in your hand on it (or your hand)
// shift click   = examine
// ctrl click    = pull
// alt click     = alt action / look at tile contents
// middle click  = changeling stings (and drones swap hands), shift+middle = point
// right click   = context menu (client side) -> sends a verb
import type { Atom } from "../engine/atom";
import { Storage } from "./items/storage";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { Movable } from "../engine/movable";
import { world } from "../engine/world";
import { Living, GRAB_AGGRESSIVE } from "./mobs/living";
import { Observer } from "./mobs/observer";
import { AI } from "./mobs/silicon";
import { log, LogCategory } from "../log";
import { Stat } from "../engine/mob";

export interface ClickParams {
  button: "left" | "right" | "middle";
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  px: number;
  py: number;
  /** BYOND's DblClick: the second click of a double click */
  dbl?: boolean;
}

export function clickOn(mob: Mob, target: Atom, params: ClickParams) {
  // Clicking stuff we can't even see is how wallhacks work. No
  if (!canSeeForClick(mob, target)) return;
  // remote consoles (the xenobiology camera console) get every click first, modifiers included
  if ((mob.eye as { remoteMove?: unknown } | null)?.remoteMove) {
    const pre = { handled: false };
    world.events.emit("remoteClick", mob, target, params, pre);
    if (pre.handled) return;
  }

  // The AI has its own ClickOn(), modifiers and double clicks included (_onclick/ai.dm)
  if (mob instanceof AI) return mob.aiClickOn(target, params);
  // Other mobs with their own ClickOn() handle every click themselves (the blob overmind, _onclick/overmind.dm)
  if ((mob as Mob & { customClickOn?(t: Atom, p: ClickParams): boolean }).customClickOn?.(target, params)) return;

  if (params.button === "middle") {
    if (params.shift) return pointAt(mob, target);
    if (params.alt) return;
    // MiddleClickOn(): a changeling with a sting ready stings (antag/changeling.ts listens); carbons and drones
    // otherwise swap hands
    const result = { handled: false };
    world.events.emit("middleClick", mob, target, result);
    if (!result.handled && (mob.isType("/mob/living/carbon") || mob.isType("/mob/living/simple_animal/drone"))) mob.swapHand();
    return;
  }
  if (params.shift && params.ctrl) {
    // CtrlShiftClick: the Skittish quirk's closet dive (Closet listens)
    world.events.emit("ctrlShiftClick", mob, target);
    return;
  }
  if (params.shift) {
    // ShiftClickOn(): some mobs have their own (the morph's disguises)
    if ((mob as Mob & { shiftClickOn?(t: Atom): boolean }).shiftClickOn?.(target)) return;
    mob.examinate(target);
    return;
  }
  if (params.ctrl) return ctrlClick(mob, target);
  if (params.alt) return altClick(mob, target);

  // Things that eat the next click: targeted spells, aimed abilities
  const pre = { handled: false };
  world.events.emit("preClick", mob, target, pre, params);
  if (pre.handled) return;

  // ClickOn / DblClickOn for ghosts live in mobs/ghost_verbs.ts
  if (mob instanceof Observer) return void world.events.emit(params.dbl ? "ghostDoubleClick" : "ghostClick", mob, target);
  if (mob.stat !== Stat.Conscious) return;
  if (mob.incapacitated(true)) return;

  mob.faceAtom(target);
  if (!mob.canClick()) return;

  if (mob.restrained()) {
    mob.changeNextMove(8);
    (target as any).restrainedClick?.(mob);
    return;
  }

  if (mob.throwMode) return throwItem(mob, target);

  const held = mob.getActiveHeld();
  if (held && held === target) {
    held.useInHand(mob);
    mob.updateInhands();
    return;
  }

  // Stuff inside us (backpack contents, held items) or right next to us = melee range
  if (mob.adjacent(target) && target.canReach(mob)) {
    if (held) meleeAttackChain(held, mob, target, params);
    else unarmedAttack(mob, target, params);
    return;
  }
  // Too far
  if (held) held.afterAttack(target, mob, false, params as unknown as Record<string, unknown>);
  else rangedAttack(mob, target, params);
}

/** Byond only lets you click what's on your screen. We check view too so people can't click stuff behind walls */
function canSeeForClick(mob: Mob, target: Atom) {
  if (target.holds(mob) || mob.holds(target) || target === mob) return true;
  const t = target.getTurf();
  const eye = (mob.eye ?? mob).getTurf();
  if (!t || !eye || t.z !== eye.z) return false;
  const range = (mob.client?.viewRange ?? 7) + 1;
  if (Math.abs(t.x - eye.x) > range || Math.abs(t.y - eye.y) > range) return false;
  if (mob instanceof Observer) return true;
  // The target needs to be on a turf you can see (you can click walls themselves though)
  return world.lineOfSight(eye, t) || (Math.abs(t.x - eye.x) <= 1 && Math.abs(t.y - eye.y) <= 1);
}

/** Tg's melee_attack_chain(): tool acts, attackby, then afterattack if nothing handled it */
export function meleeAttackChain(item: Item, user: Mob, target: Atom, params: ClickParams) {
  const p = params as unknown as Record<string, unknown>;
  if (item.preAttack(target, user, p)) return;
  world.events.emit("touched", target, user, item);
  // crafting-ish combos (bot assemblies etc) get first dibs on item-on-thing
  const combo = { handled: false };
  world.events.emit("itemUsedOn", item, user, target, combo);
  if (combo.handled) return;
  let resolved = false;
  if (item.toolBehaviour) resolved = toolAct(item, user, target);
  if (!resolved && target instanceof Item) resolved = target.attachmentsAttackedBy(item, user);
  if (!resolved) {
    const r = target.attackBy(item, user, p);
    // Async attackBy (stuff with a do_after) counts as handled right away
    resolved = r instanceof Promise ? true : r;
  }
  if (!resolved && !item.destroyed && !target.destroyed) item.afterAttack(target, user, true, p);
  user.updateInhands();
}

/** Screwdrivers, crowbars, wrenches... atoms implement screwdriverAct(user, tool) etc */
function toolAct(item: Item, user: Mob, target: Atom): boolean {
  const fn = `${item.toolBehaviour}Act` as const;
  const handler = (target as any)[fn];
  if (typeof handler === "function") {
    const r = handler.call(target, user, item);
    if (r === true || r instanceof Promise) return true;
  }
  // Generic fallbacks (machine deconstruction etc) for anything that didn't handle the tool itself
  const out = { handled: false };
  if (item.toolBehaviour === "crowbar") world.events.emit("machineCrowbar", target, user, out);
  return out.handled;
}

// Gloves whose Touch() (the ninja's drain) didn't end the click hand it back to the unarmed attack
world.events.on("resumeUnarmedAttack", (mob: Mob, target: Atom) => {
  if (mob.stat === Stat.Conscious && mob.adjacent(target)) unarmedAttack(mob, target, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
});

/** Clicking something next to you with an empty hand */
function unarmedAttack(mob: Mob, target: Atom, params: ClickParams) {
  if (!mob.hasHands() && !(mob instanceof Living && (mob as any).unarmedAttackSpecial)) {
    (mob as any).unarmedAttackSpecial?.(target);
    return;
  }
  if ((mob as any).unarmedAttackSpecial?.(target)) return;
  world.events.emit("touched", target, mob, null);
  // COMSIG_ATOM_ATTACK_HAND: components (clothing pockets) can take the click first
  const pre = { handled: false };
  world.events.emit("preAttackHand", target, mob, pre);
  if (pre.handled) return;
  target.attackHand(mob);
}

/** Clicking something far away with an empty hand. Telekinesis, lasers eyes, etc go here */
function rangedAttack(mob: Mob, target: Atom, params: ClickParams) {
  (mob as any).rangedAttack?.(target, params);
}

function ctrlClick(mob: Mob, target: Atom) {
  // Some mobs have their own ctrl click (the Eminence's commands)
  if ((mob as Mob & { ctrlClickOn?(t: Atom): boolean }).ctrlClickOn?.(target)) return;
  if ((target as any).ctrlClick?.(mob)) return;
  if (!(mob instanceof Living)) return;
  if (!(target instanceof Movable) || target.anchored) return;
  if (!mob.adjacent(target)) return;
  if (target === mob) return;
  if (mob.holds(target)) return;
  mob.startPulling(target);
}

function altClick(mob: Mob, target: Atom) {
  // carbon/AltClickOn(): a changeling with a sting ready stings (antag/changeling.ts listens)
  const sting = { handled: false };
  world.events.emit("carbonAltClick", mob, target, sting);
  if (sting.handled) return;
  // AltClickOn(): some mobs have their own alt click (guardians' bombs and beacons)
  if ((mob as Mob & { altClickOn?(t: Atom): boolean }).altClickOn?.(target)) return;
  // COMSIG_CLICK_ALT: components (clothing pockets) can take the click first
  const pre = { handled: false };
  world.events.emit("preAltClick", target, mob, pre);
  if (pre.handled) return;
  if ((target as any).altClick?.(mob)) return;
  // Default (turf AltClick): list that tile's contents in a stat panel tab, or stop listing it
  const t = target.getTurf();
  if (!t || !mob.canSee(t)) return;
  // TurfAdjacent(): next to it, unless you see everything anyway (the AI, ghosts)
  if (!mob.adjacent(t) && !mob.isType("/mob/living/silicon/ai") && !mob.isType("/mob/dead")) return;
  mob.listedTurf = mob.listedTurf === t ? null : t;
  mob.listedTurfSeq++;
  if (mob.client) mob.client.statTick = 19;
}

export function pointAt(mob: Mob, target: Atom) {
  if (!(mob instanceof Observer) && (mob.incapacitated() || !mob.canClick())) return;
  const t = target.getTurf();
  if (!t) return;
  mob.changeNextMove(20);
  world.fx({ kind: "flick", target: target.id, icon: "icons/mob/screen_gen", state: "arrow", duration: 2000, x: t.x, y: t.y }, mob);
  // observer/pointed(): a ghost's point is a deadsay line
  if (mob instanceof Observer) return mob.visibleMessage(`<span class='deadsay'><b>${escapeHtml(mob.name)}</b> points to ${escapeHtml(target.name)}.</span>`);
  mob.visibleMessage(`<b>${escapeHtml(mob.name)}</b> points at ${escapeHtml(target.name)}.`);
}

export function throwItem(mob: Mob, target: Atom) {
  mob.throwMode = false;
  mob.updateHud();
  const t = target.getTurf();
  const from = mob.getTurf();
  if (!t || !from) return;
  // Throwing someone you're aggressively grabbing (or worse)
  const grabbed = mob instanceof Living && mob.pulling instanceof Living && mob.grabState >= GRAB_AGGRESSIVE ? mob.pulling : null;
  if (grabbed && !mob.getActiveHeld()) {
    mob.stopPulling();
    mob.changeNextMove(8);
    grabbed.throwAt(t, 4, 1, mob);
    mob.visibleMessage(`<span class='danger'>${escapeHtml(mob.name)} throws ${escapeHtml(grabbed.name)}!</span>`);
    log(LogCategory.Attack, `${mob.ckey}/${mob.name} threw ${grabbed.ckey ?? "npc"}/${grabbed.name}`);
    return;
  }
  const item = mob.getActiveHeld();
  if (!item) return;
  if (!mob.dropItem(item)) return;
  mob.changeNextMove(8);
  item.throwAt(t, item.throwRange, item.throwSpeed, mob);
  mob.visibleMessage(`<span class='danger'>${escapeHtml(mob.name)} has thrown ${escapeHtml(item.name)}.</span>`);
  log(LogCategory.Attack, `${mob.ckey}/${mob.name} threw ${item.name}`);
}

/** Drag and drop: dragging stuff onto you (pick up), onto tables, onto hud slots, mobs into machines */
export function dragDrop(mob: Mob, from: Atom, to: Atom | null, slot?: string) {
  if (mob.incapacitated()) return;
  if (slot && from instanceof Item) {
    (mob as any).equipFromDrag?.(from, slot);
    return;
  }
  if (!to) return;
  // A dragged bag decides first (the storage component's COMPONENT_NO_MOUSEDROP): it opens or empties
  if (from instanceof Storage && from.mouseDragTo(to, mob)) return;
  if ((to as any).mouseDrop?.(from, mob)) return;
  if ((from as any).mouseDragTo?.(to, mob)) return;
  // Modules that add drag behaviour to things they don't own (folding chairs up)
  const out = { handled: false };
  world.events.emit("mouseDropOnto", from, to, mob, out);
  if (out.handled) return;
  // Dragging an item onto yourself picks it up
  if (to === mob && from instanceof Item && mob.adjacent(from) && !from.anchored) {
    mob.putInActiveHand(from);
  }
}
