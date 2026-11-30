// The xenobiology camera console, ported from modules/research/xenobiology/xenobio_camera.dm.
// Using it hands you a remote camera eye limited to the console's area (and xenobiology-compatible
// areas). From there you pick up and place slimes, drop monkeys from stored cubes, recycle dead monkeys
// through a linked recycler, scan slimes and feed them the loaded potion. Click shortcuts: shift-click a
// slime to pick it up or the floor to drop them, ctrl-click a slime to scan it, alt-click a slime to feed
// it the potion, ctrl-click a dead monkey to recycle it or the floor to place a monkey.
import { Mob, Stat, type MobAction } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { dirOffset } from "@vmstation/shared";
import { Computer } from "../machinery/computer";
import { Camera } from "../machinery/consoles";
import { Slime, mutationTable, SLIME_EVOLUTION_THRESHOLD } from "../mobs/slime";
import { Living } from "../mobs/living";
import { MonkeyRecycler } from "./xenobiology";

/** cameranet.checkTurfVis(): a working camera within view of the turf */
function cameraSees(t: Turf | null): boolean {
  if (!t) return false;
  for (const n of world.turfsInRange(t, 7)) {
    for (const c of n.contents) if (c instanceof Camera && c.status && world.lineOfSight(n, t)) return true;
  }
  return false;
}

/** /mob/camera/aiEye/remote/xenobio: stays inside the console's area or xenobiology-compatible ones */
export class XenobioEye extends Mob {
  override type = "/mob/camera/aiEye/remote/xenobio";
  override density = false;
  origin: XenobioConsole | null = null;
  allowedArea = "";
  override initialize() {
    super.initialize();
    this.icon = "icons/mob/cameramob";
    this.iconState = "generic_camera";
    this.mouseOpacity = 0;
    this.invisibility = 0;
    this.allowedArea = this.getTurf()?.area.name ?? "";
  }
  remoteMove(_user: Mob, dir: number) {
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    if (!dest) return;
    const a = dest.area as typeof dest.area & { xenobiologyCompatible?: boolean };
    if (a.name !== this.allowedArea && !a.xenobiologyCompatible) return;
    this.glideMs = 50;
    this.setLoc(dest, true);
  }
}

export function slimeScan(t: Slime, user: Mob) {
  const m = mutationTable(t.colour);
  const lines = ["========================", "<b>Slime scan results:</b>", `<span class='notice'>${escapeHtml(t.colour)} ${t.isAdult ? "adult" : "baby"} slime</span>`,
    `Nutrition: ${t.nutrition}/${t.maxNutrition()}`];
  if (t.nutrition < t.starveNutrition()) lines.push("<span class='warning'>Warning: slime is starving!</span>");
  else if (t.nutrition < t.hungerNutrition()) lines.push("<span class='warning'>Warning: slime is hungry</span>");
  lines.push(`Electric change strength: ${t.powerlevel}`, `Health: ${Math.round((t.health / t.maxHealth) * 100)}%`);
  if (m[3] === t.colour) lines.push("This slime does not evolve any further.");
  else if (m[2] === m[3]) {
    if (m[1] === m[0]) lines.push(`Possible mutation: ${m[2]}`, `Genetic destability: ${t.mutationChance / 2} % chance of mutation on splitting`);
    else lines.push(`Possible mutations: ${m[0]}, ${m[1]}, ${m[2]} (x2)`, `Genetic destability: ${t.mutationChance} % chance of mutation on splitting`);
  } else lines.push(`Possible mutations: ${m.join(", ")}`, `Genetic destability: ${t.mutationChance} % chance of mutation on splitting`);
  if (t.cores > 1) lines.push("Multiple cores detected");
  lines.push(`Growth progress: ${t.amountGrown}/${SLIME_EVOLUTION_THRESHOLD}`, "========================");
  user.toChat(lines.join("<br>"));
}

export class XenobioConsole extends Computer {
  override type = "/obj/machinery/computer/camera_advanced/xenobio";
  storedSlimes: Slime[] = [];
  currentPotion: Item | null = null;
  maxSlimes = 5;
  monkeys = 0;
  connectedRecycler: MonkeyRecycler | null = null;
  eyeobj: XenobioEye | null = null;
  user: Mob | null = null;

  findRecycler() {
    if (this.connectedRecycler && !this.connectedRecycler.destroyed) return this.connectedRecycler;
    const a = this.getTurf()?.area;
    for (const x of world.atoms.values()) if (x instanceof MonkeyRecycler && x.getTurf()?.area === a) return (this.connectedRecycler = x);
    return null;
  }

  override attackHand(user: Mob) {
    if (!this.isOperational() || !(user instanceof Living)) return false;
    if (this.user && this.user !== user) {
      user.toChat("<span class='warning'>The console is already in use!</span>");
      return true;
    }
    this.findRecycler();
    if (!this.eyeobj || this.eyeobj.destroyed) {
      this.eyeobj = world.spawn<XenobioEye>("/mob/camera/aiEye/remote/xenobio", this.getTurf());
      this.eyeobj.origin = this;
    }
    this.user = user;
    user.eye = this.eyeobj;
    this.grantActions(user);
    user.toChat("<span class='notice'>You take control of the camera. Use the action buttons, or Hotkey Help for the click shortcuts.</span>");
    return true;
  }

  removeEyeControl(user: Mob) {
    if (user.eye === this.eyeobj) user.eye = null;
    user.actions = user.actions.filter((a) => !a.id.startsWith("xeno_"));
    user.updateHud();
    if (this.user === user) this.user = null;
  }

  grantActions(user: Mob) {
    const icon = "icons/mob/actions/actions_silicon";
    const eye = () => this.eyeobj?.getTurf() ?? null;
    const acts: MobAction[] = [
      { id: "xeno_off", name: "End Camera View", icon: "icons/mob/actions/actions_silicon", state: "camera_off", use: (m) => this.removeEyeControl(m) },
      { id: "xeno_pickup", name: "Pick up Slime", icon, state: "slime_up", use: (m) => this.pickUp(m, eye()) },
      { id: "xeno_place", name: "Place Slimes", icon, state: "slime_down", use: (m) => this.place(m, eye()) },
      { id: "xeno_feed", name: "Place Monkey", icon, state: "monkey_down", use: (m) => this.placeMonkey(m, eye()) },
      { id: "xeno_recycle", name: "Recycle Monkeys", icon, state: "monkey_up", use: (m) => this.recycle(m, eye()) },
      { id: "xeno_scan", name: "Scan Slime", icon, state: "slime_scan", use: (m) => this.scan(m, eye()) },
      { id: "xeno_potion", name: "Apply Potion", icon, state: "slime_potion", use: (m) => this.potion(m, eye()) },
      { id: "xeno_help", name: "Hotkey Help", icon, state: "hotkey_help", use: (m) => m.toChat(["<b>Click shortcuts:</b>", "Shift-click a slime to pick it up, or the floor to drop all held slimes.",
        "Ctrl-click a slime to scan it.", "Alt-click a slime to feed it a potion.", "Ctrl-click or a dead monkey to recycle it, or the floor to place a new monkey."].join("<br>")) },
    ];
    user.actions = [...user.actions.filter((a) => !a.id.startsWith("xeno_")), ...acts];
    user.updateHud();
  }

  private visible(user: Mob, t: Turf | null) {
    if (cameraSees(t)) return true;
    user.toChat("<span class='warning'>Target is not near a camera. Cannot proceed.</span>");
    return false;
  }

  pickUp(user: Mob, t: Turf | null) {
    if (!t || !this.visible(user, t)) return;
    for (const s of t.contents.filter((c): c is Slime => c instanceof Slime)) {
      if (this.storedSlimes.length >= this.maxSlimes) break;
      if (s.ckey) continue;
      if (s.buckledTo) s.feedstop(true);
      s.visibleMessage(`${escapeHtml(s.name)} vanishes in a flash of light!`);
      s.forceMove(this);
      this.storedSlimes.push(s);
    }
  }

  place(user: Mob, t: Turf | null) {
    if (!t || !this.visible(user, t)) return;
    for (const s of this.storedSlimes.splice(0)) {
      if (s.destroyed) continue;
      s.forceMove(t);
      s.visibleMessage(`${escapeHtml(s.name)} warps in!`);
    }
  }

  placeMonkey(user: Mob, t: Turf | null) {
    if (!t || !this.visible(user, t)) return;
    if (this.monkeys < 1) return void user.toChat(`${escapeHtml(this.name)} needs to have at least 1 monkey stored. Currently has ${this.monkeys} monkeys stored.`);
    const food = world.spawn<Living & { lastAssailant?: Mob }>("/mob/living/carbon/monkey", t);
    food.lastAssailant = user;
    this.monkeys = Math.round((this.monkeys - 1) * 10) / 10;
    user.toChat(`${escapeHtml(this.name)} now has ${this.monkeys} monkeys stored.`);
  }

  recycle(user: Mob, t: Turf | null, only?: Living) {
    const r = this.findRecycler();
    if (!r) return void user.toChat("<span class='notice'>There is no connected monkey recycler.  Use a multitool to link one.</span>");
    if (!t || !this.visible(user, t)) return;
    for (const m of (only ? [only] : t.contents.filter((c): c is Living => c instanceof Living && c.isType("/mob/living/carbon/monkey")))) {
      if (!m.stat) continue;
      m.visibleMessage(`${escapeHtml(m.name)} vanishes as they're reclaimed for recycling!`);
      r.usePowerOnce(500);
      this.monkeys = Math.round((this.monkeys + r.cubeProduction) * 10) / 10;
      m.qdel();
      user.toChat(`${escapeHtml(this.name)} now has ${this.monkeys} monkeys available.`);
    }
  }

  scan(user: Mob, t: Turf | null) {
    if (!t || !this.visible(user, t)) return;
    for (const s of t.contents) if (s instanceof Slime) slimeScan(s, user);
  }

  potion(user: Mob, t: Turf | null, only?: Slime) {
    if (!this.currentPotion || this.currentPotion.destroyed) return void user.toChat("<span class='warning'>No potion loaded.</span>");
    if (!t || !this.visible(user, t)) return;
    const s = only ?? t.contents.find((c): c is Slime => c instanceof Slime);
    if (s) this.currentPotion.attack(s, user);
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/reagent_containers/food/snacks/monkeycube")) {
      this.monkeys++;
      user.toChat(`<span class='notice'>You feed ${escapeHtml(item.name)} to ${escapeHtml(this.name)}. It now has ${this.monkeys} monkey cubes stored.</span>`);
      item.qdel();
      return true;
    }
    if (item.isType("/obj/item/storage/bag")) {
      const cubes = item.contents.filter((c) => c.isType("/obj/item/reagent_containers/food/snacks/monkeycube"));
      for (const c of cubes) { this.monkeys++; c.qdel(); }
      if (cubes.length) user.toChat(`<span class='notice'>You fill ${escapeHtml(this.name)} with the monkey cubes stored in ${escapeHtml(item.name)}. ${escapeHtml(this.name)} now has ${this.monkeys} monkey cubes stored.</span>`);
      return true;
    }
    if (item.isType("/obj/item/slimepotion/slime")) {
      user.unequip(item, true);
      item.forceMove(this);
      const replaced = !!this.currentPotion && !this.currentPotion.destroyed;
      if (replaced) this.currentPotion!.forceMove(this.getTurf());
      this.currentPotion = item;
      user.toChat(`<span class='notice'>You load ${escapeHtml(item.name)} in the console's potion slot${replaced ? ", replacing the one that was there before" : ""}.</span>`);
      return true;
    }
    if (item.isType("/obj/item/multitool")) {
      const buf = (item as Item & { buffer?: Atom }).buffer;
      if (buf instanceof MonkeyRecycler) {
        this.connectedRecycler = buf;
        user.toChat(`<span class='notice'>You link ${escapeHtml(this.name)} with ${escapeHtml(buf.name)} in ${escapeHtml(item.name)} buffer.</span>`);
        return true;
      }
    }
    return super.attackBy(item, user, params);
  }

  override destroy() {
    for (const s of this.storedSlimes) if (!s.destroyed) s.forceMove(this.getTurf());
    if (this.user) this.removeEyeControl(this.user);
    this.eyeobj?.qdel();
    super.destroy();
  }
}

// the click shortcuts while controlling the eye
world.events.on("remoteClick", (user: Mob, target: Atom, params: { shift?: boolean; ctrl?: boolean; alt?: boolean }, pre: { handled: boolean }) => {
  const eye = user.eye;
  if (!(eye instanceof XenobioEye) || !eye.origin) return;
  const x = eye.origin;
  const t = target.getTurf();
  if (!t) return;
  const area = t.area as typeof t.area & { xenobiologyCompatible?: boolean };
  if (area.name !== eye.allowedArea && !area.xenobiologyCompatible) return;
  if (target instanceof Slime) {
    if (params.shift) { x.pickUp(user, t); pre.handled = true; }
    else if (params.ctrl) { if (cameraSees(t)) slimeScan(target, user); else user.toChat("<span class='warning'>Target is not near a camera. Cannot proceed.</span>"); pre.handled = true; }
    else if (params.alt) { x.potion(user, t, target); pre.handled = true; }
  } else if (target instanceof Living && target.isType("/mob/living/carbon/monkey") && params.ctrl) {
    x.recycle(user, t, target);
    pre.handled = true;
  } else if (target.isTurf() && target.isType("/turf/open")) {
    if (params.shift) { x.place(user, t); pre.handled = true; }
    else if (params.ctrl) { x.placeMonkey(user, t); pre.handled = true; }
  }
});

// walking away from the console (or it losing power) ends the remote control, like remove_eye_control
world.events.on("mobMoved", (m: Mob) => {
  const eye = m.eye;
  if (eye instanceof XenobioEye && eye.origin && !m.adjacent(eye.origin)) eye.origin.removeEyeControl(m);
});

registerType("/obj/machinery/computer/camera_advanced/xenobio", XenobioConsole);
registerType("/mob/camera/aiEye/remote/xenobio", XenobioEye);
void Stat;
