// The xenobiology camera console (modules/research/xenobiology/xenobio_camera.dm): an advanced camera console whose
// eye is kept to the console's own area (and xenobiology-compatible ones). From there you pick up and place slimes,
// drop monkeys from stored cubes, recycle dead monkeys through a linked recycler, scan slimes and feed them the
// loaded potion. Click shortcuts: shift-click a slime to pick it up or the floor to drop them, ctrl-click a slime to
// scan it, alt-click a slime to feed it the potion, ctrl-click a dead monkey to recycle it or the floor to place a
// monkey.
import type { Mob, MobAction } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { CameraAdvanced, RemoteEye } from "../machinery/camera_advanced";
import { cameranet } from "../silicon/cameranet";
import { Slime, mutationTable, SLIME_EVOLUTION_THRESHOLD } from "../mobs/slime";
import { Living } from "../mobs/living";
import { pTheyre } from "../util";
import { MonkeyRecycler } from "./xenobiology";
import { slimeCrossing, SLIME_EXTRACT_CROSSING_REQUIRED } from "./crossbreeding";

const NOT_NEAR_CAMERA = "<span class='warning'>Target is not near a camera. Cannot proceed.</span>";

/** cameranet.checkTurfVis(). The console's eye streams the chunks around it, so the turf's chunk exists */
function cameraSees(t: Turf | null): boolean {
  if (!t) return false;
  cameranet.getCameraChunk(t.x, t.y, t.z);
  return cameranet.checkTurfVis(t);
}

/** /mob/camera/aiEye/remote/xenobio: stays inside the area it was made in, or xenobiology-compatible ones */
export class XenobioEye extends RemoteEye {
  override type = "/mob/camera/aiEye/remote/xenobio";
  override visibleIcon = true;
  allowedArea = "";

  override initialize() {
    super.initialize();
    this.icon = "icons/mob/cameramob";
    this.iconState = "generic_camera";
    this.allowedArea = this.getTurf()?.area.name ?? "";
  }

  /** Whether an area is one it may look at */
  allows(A: Area | null | undefined) {
    return !!A && (A.name === this.allowedArea || A.xenobiologyCompatible);
  }

  override setEyeLoc(T: Turf | null, glide = false) {
    if (T && this.allows(T.area)) super.setEyeLoc(T, glide);
  }
}

export function slimeScan(t: Slime, user: Mob) {
  const m = mutationTable(t.colour);
  const lines = ["========================", "<b>Slime scan results:</b>", `<span class='notice'>${escapeHtml(t.colour)} ${t.isAdult ? "adult" : "baby"} slime</span>`,
    `Nutrition: ${t.nutrition}/${t.maxNutrition()}`];
  if (t.nutrition < t.starveNutrition()) lines.push("<span class='warning'>Warning: slime is starving!</span>");
  else if (t.nutrition < t.hungerNutrition()) lines.push("<span class='warning'>Warning: slime is hungry</span>");
  lines.push(`Electric change strength: ${t.powerlevel}`, `Health: ${Math.round((t.health / t.maxHealth) * 100) / 100 * 100}%`);
  if (m[3] === t.colour) lines.push("This slime does not evolve any further.");
  else if (m[2] === m[3]) {
    if (m[1] === m[0]) lines.push(`Possible mutation: ${m[2]}`, `Genetic destability: ${t.mutationChance / 2} % chance of mutation on splitting`);
    else lines.push(`Possible mutations: ${m[0]}, ${m[1]}, ${m[2]} (x2)`, `Genetic destability: ${t.mutationChance} % chance of mutation on splitting`);
  } else lines.push(`Possible mutations: ${m.join(", ")}`, `Genetic destability: ${t.mutationChance} % chance of mutation on splitting`);
  if (t.cores > 1) lines.push("Multiple cores detected");
  lines.push(`Growth progress: ${t.amountGrown}/${SLIME_EVOLUTION_THRESHOLD}`);
  const crossing = slimeCrossing(t);
  if (crossing?.effectmod) {
    lines.push(`<span class='notice'>Core mutation in progress: ${escapeHtml(crossing.effectmod)}</span>`);
    lines.push(`<span class='notice'>Progress in core mutation: ${crossing.applied} / ${SLIME_EXTRACT_CROSSING_REQUIRED}</span>`);
  }
  lines.push("========================");
  user.toChat(lines.join("<br>"));
}

/** /obj/item/slime_scanner */
export class SlimeScanner extends Item {
  override type = "/obj/item/slime_scanner";
  override attack(M: Mob, user: Mob) {
    if (user.stat || (user instanceof Living && user.eyeBlind)) return;
    if (!(M instanceof Slime)) {
      user.toChat("<span class='warning'>This device can only scan slimes!</span>");
      return;
    }
    slimeScan(M, user);
  }
}

/** /obj/machinery/computer/camera_advanced/xenobio */
export class XenobioConsole extends CameraAdvanced {
  override type = "/obj/machinery/computer/camera_advanced/xenobio";
  declare eyeobj: XenobioEye | null;
  storedSlimes: Slime[] = [];
  currentPotion: Item | null = null;
  maxSlimes = 5;
  monkeys = 0;
  connectedRecycler: MonkeyRecycler | null = null;

  /** Initialize(): the recycler in its own area */
  override initialize() {
    super.initialize();
    this.findRecycler();
  }

  /** GLOB.monkey_recyclers in the console's area. A destroyed recycler unlinks itself */
  private findRecycler() {
    if (this.connectedRecycler?.destroyed) this.connectedRecycler = null;
    if (this.connectedRecycler) return;
    const A = this.getTurf()?.area;
    for (const recycler of world.instancesOf(MonkeyRecycler)) if (recycler.getTurf()?.area === A) this.connectedRecycler = recycler;
  }

  private recycler() {
    if (this.connectedRecycler?.destroyed) this.connectedRecycler = null;
    return this.connectedRecycler;
  }

  /** on_contents_del(): slimes and the potion deleted while stored */
  private slimes() {
    this.storedSlimes = this.storedSlimes.filter((S) => !S.destroyed);
    return this.storedSlimes;
  }

  private potionLoaded() {
    if (this.currentPotion?.destroyed) this.currentPotion = null;
    return this.currentPotion;
  }

  /** CreateEye(): made on the console, so its area is the one it's kept to */
  override createEye() {
    this.eyeobj = world.spawn<XenobioEye>("/mob/camera/aiEye/remote/xenobio", this.getTurf());
    this.eyeobj.origin = this;
  }

  /** GrantActions(): the slime and monkey buttons, and the recycler checked for again */
  protected override consoleActions(): MobAction[] {
    const icon = "icons/mob/actions/actions_silicon";
    const eye = () => this.eyeobj?.getTurf() ?? null;
    const living = (m: Mob) => m instanceof Living;
    return [
      { id: "xeno_pickup", name: "Pick up Slime", icon, state: "slime_up", use: (m) => living(m) && this.pickUp(m, eye()) },
      { id: "xeno_place", name: "Place Slimes", icon, state: "slime_down", use: (m) => living(m) && this.place(m, eye()) },
      { id: "xeno_feed", name: "Feed Slimes", icon, state: "monkey_down", use: (m) => living(m) && this.placeMonkey(m, eye()) },
      { id: "xeno_recycle", name: "Recycle Monkeys", icon, state: "monkey_up", use: (m) => living(m) && this.recycle(m, eye()) },
      { id: "xeno_scan", name: "Scan Slime", icon, state: "slime_scan", use: (m) => living(m) && this.scan(m, eye()) },
      { id: "xeno_potion", name: "Apply Potion", icon, state: "slime_potion", use: (m) => living(m) && this.potion(m, eye()) },
      { id: "xeno_help", name: "Hotkey Help", icon, state: "hotkey_help", use: (m) => living(m) && this.hotkeyHelp(m) },
    ];
  }

  override grantActions(user: Mob) {
    super.grantActions(user);
    // Checks for recycler on every interact, prevents issues with load order on certain maps
    this.findRecycler();
  }

  private hotkeyHelp(user: Mob) {
    user.toChat("<b>Click shortcuts:</b>");
    user.toChat("Shift-click a slime to pick it up, or the floor to drop all held slimes.");
    user.toChat("Ctrl-click a slime to scan it.");
    user.toChat("Alt-click a slime to feed it a potion.");
    user.toChat("Ctrl-click or a dead monkey to recycle it, or the floor to place a new monkey.");
  }

  /** slime_pick_up: the slimes under the eye without a player, until storage is full */
  pickUp(user: Mob, t: Turf | null) {
    if (!t || !cameraSees(t)) return user.toChat(NOT_NEAR_CAMERA);
    for (const S of t.contents.filter((c): c is Slime => c instanceof Slime)) {
      if (this.slimes().length >= this.maxSlimes) break;
      if (S.ckey) continue;
      this.storeSlime(S);
    }
  }

  private storeSlime(S: Slime) {
    if (S.buckledTo) S.feedstop(true);
    S.visibleMessage(`${escapeHtml(S.name)} vanishes in a flash of light!`);
    S.forceMove(this);
    this.storedSlimes.push(S);
  }

  /** slime_place: every stored slime, under the eye */
  place(user: Mob, t: Turf | null) {
    if (!t || !cameraSees(t)) return user.toChat(NOT_NEAR_CAMERA);
    this.placeSlimes(t);
  }

  private placeSlimes(t: Turf) {
    for (const S of this.slimes().splice(0)) {
      S.forceMove(t);
      S.visibleMessage(`${escapeHtml(S.name)} warps in!`);
    }
  }

  /** feed_slime: a monkey from a stored cube */
  placeMonkey(user: Mob, t: Turf | null) {
    if (!t || !cameraSees(t)) return user.toChat(NOT_NEAR_CAMERA);
    this.spawnMonkey(user, t);
  }

  private spawnMonkey(user: Mob, t: Turf) {
    if (this.monkeys < 1) return user.toChat(`${escapeHtml(this.name)} needs to have at least 1 monkey stored. Currently has ${this.monkeys} monkeys stored.`);
    const food = world.spawn<Living & { lastAssailant?: Mob }>("/mob/living/carbon/monkey", t);
    if (food.destroyed) return;
    food.lastAssailant = user;
    // round() prevents rounding errors
    this.monkeys = Math.round((this.monkeys - 1) * 10) / 10;
    user.toChat(`${escapeHtml(this.name)} now has ${this.monkeys} monkeys stored.`);
  }

  /** monkey_recycle: every dead or downed monkey under the eye, through the linked recycler */
  recycle(user: Mob, t: Turf | null) {
    const recycler = this.recycler();
    if (!recycler) return user.toChat("<span class='notice'>There is no connected monkey recycler.  Use a multitool to link one.</span>");
    if (!t || !cameraSees(t)) return user.toChat(NOT_NEAR_CAMERA);
    for (const M of t.contents.filter((c): c is Living => c instanceof Living && c.isType("/mob/living/carbon/monkey"))) {
      if (!M.stat) continue;
      this.reclaim(user, M, recycler, M);
    }
  }

  /** The monkey reclaimed (the click shortcut's message names the console's pronoun, as the original's does) */
  private reclaim(user: Mob, M: Living, recycler: MonkeyRecycler, pronounOf: Atom) {
    M.visibleMessage(`${escapeHtml(M.name)} vanishes as ${pTheyre(pronounOf)} reclaimed for recycling!`);
    recycler.usePowerOnce(500);
    this.monkeys = Math.round((this.monkeys + recycler.cubeProduction) * 10) / 10;
    M.qdel();
    user.toChat(`${escapeHtml(this.name)} now has ${this.monkeys} monkeys available.`);
  }

  /** slime_scan: every slime under the eye */
  scan(user: Mob, t: Turf | null) {
    if (!t || !cameraSees(t)) return user.toChat(NOT_NEAR_CAMERA);
    for (const S of t.contents) if (S instanceof Slime) slimeScan(S, user);
  }

  /** feed_potion: the loaded potion, on the first slime under the eye */
  potion(user: Mob, t: Turf | null) {
    const potion = this.potionLoaded();
    if (!potion) return user.toChat("<span class='warning'>No potion loaded.</span>");
    if (!t || !cameraSees(t)) return user.toChat(NOT_NEAR_CAMERA);
    const S = t.contents.find((c): c is Slime => c instanceof Slime);
    if (S) potion.attack(S, user);
  }

  // ---- the click shortcuts (XenoSlimeClickCtrl() and the rest): a camera must see it, then the eye's areas ----

  /** Ctrl-click a slime: scan it */
  slimeClickCtrl(user: Mob, S: Slime) {
    if (!cameraSees(S.getTurf())) return user.toChat(NOT_NEAR_CAMERA);
    if (this.eyeobj?.allows(S.getTurf()?.area)) slimeScan(S, user);
  }

  /** Alt-click a slime: feed it the potion */
  slimeClickAlt(user: Mob, S: Slime) {
    if (!cameraSees(S.getTurf())) return user.toChat(NOT_NEAR_CAMERA);
    const potion = this.potionLoaded();
    if (!potion) return user.toChat("<span class='warning'>No potion loaded.</span>");
    if (this.eyeobj?.allows(S.getTurf()?.area)) potion.attack(S, user);
  }

  /** Shift-click a slime: pick it up */
  slimeClickShift(user: Mob, S: Slime) {
    if (!cameraSees(S.getTurf())) return user.toChat(NOT_NEAR_CAMERA);
    if (!this.eyeobj?.allows(S.getTurf()?.area)) return;
    if (this.slimes().length >= this.maxSlimes) return user.toChat("<span class='warning'>Slime storage is full.</span>");
    if (S.ckey) return user.toChat("<span class='warning'>The slime wiggled free!</span>");
    this.storeSlime(S);
  }

  /** Shift-click the floor: place the slimes */
  turfClickShift(user: Mob, T: Turf) {
    if (!cameraSees(T)) return user.toChat(NOT_NEAR_CAMERA);
    if (this.eyeobj?.allows(T.area)) this.placeSlimes(T);
  }

  /** Ctrl-click the floor: place a monkey */
  turfClickCtrl(user: Mob, T: Turf) {
    if (!cameraSees(T)) return user.toChat(NOT_NEAR_CAMERA);
    if (this.eyeobj?.allows(T.area)) this.spawnMonkey(user, T);
  }

  /** Ctrl-click a monkey: recycle it if it's down */
  monkeyClickCtrl(user: Mob, M: Living) {
    if (!cameraSees(M.getTurf())) return user.toChat(NOT_NEAR_CAMERA);
    const recycler = this.recycler();
    if (!recycler) return user.toChat("<span class='notice'>There is no connected monkey recycler.  Use a multitool to link one.</span>");
    if (!this.eyeobj?.allows(M.getTurf()?.area) || !M.stat) return;
    this.reclaim(user, M, recycler, this);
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
      for (const c of cubes) {
        this.monkeys++;
        c.qdel();
      }
      if (cubes.length) user.toChat(`<span class='notice'>You fill ${escapeHtml(this.name)} with the monkey cubes stored in ${escapeHtml(item.name)}. ${escapeHtml(this.name)} now has ${this.monkeys} monkey cubes stored.</span>`);
      return true;
    }
    if (item.isType("/obj/item/slimepotion/slime")) {
      if (!user.transferItemTo(item, this)) return true;
      const old = this.potionLoaded();
      if (old) old.forceMove(this.getTurf());
      this.currentPotion = item;
      user.toChat(`<span class='notice'>You load ${escapeHtml(item.name)} in the console's potion slot${old ? ", replacing the one that was there before" : ""}.</span>`);
      return true;
    }
    return super.attackBy(item, user, params);
  }

  /** multitool_act(): link the recycler in the multitool's buffer */
  override multitoolAct(user: Mob, I: Item) {
    const buffer = (I as Item & { buffer?: Atom }).buffer;
    if (I.isType("/obj/item/multitool") && buffer instanceof MonkeyRecycler) {
      user.toChat(`<span class='notice'>You link ${escapeHtml(this.name)} with ${escapeHtml(buffer.name)} in ${escapeHtml(I.name)} buffer.</span>`);
      this.connectedRecycler = buffer;
      return true;
    }
    return super.multitoolAct(user, I);
  }

  override destroy() {
    this.storedSlimes = [];
    this.currentPotion?.qdel();
    this.currentPotion = null;
    for (const S of [...this.contents]) if (S instanceof Slime) S.forceMove(this.getTurf());
    super.destroy();
  }
}

// The click shortcuts, for whoever's looking through a xenobiology console's eye
world.events.on("remoteClick", (user: Mob, target: Atom, params: { shift?: boolean; ctrl?: boolean; alt?: boolean }, pre: { handled: boolean }) => {
  const eye = user.remoteControl;
  if (!(eye instanceof XenobioEye) || !(eye.origin instanceof XenobioConsole)) return;
  const X = eye.origin;
  if (target instanceof Slime) {
    if (params.ctrl) X.slimeClickCtrl(user, target);
    else if (params.alt) X.slimeClickAlt(user, target);
    else if (params.shift) X.slimeClickShift(user, target);
    else return;
  } else if (target instanceof Living && target.isType("/mob/living/carbon/monkey") && params.ctrl) X.monkeyClickCtrl(user, target);
  else if (target.isTurf() && target.isType("/turf/open") && (params.shift || params.ctrl)) {
    if (params.shift) X.turfClickShift(user, target as Turf);
    else X.turfClickCtrl(user, target as Turf);
  } else return;
  pre.handled = true;
});

registerType("/obj/item/slime_scanner", SlimeScanner);
registerType("/obj/machinery/computer/camera_advanced/xenobio", XenobioConsole);
registerType("/mob/camera/aiEye/remote/xenobio", XenobioEye);
