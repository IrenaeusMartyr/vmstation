// The basic items: clothes, id cards, pdas, stacks, tools, bags. The typetree gives them
// names and sprites, these classes give them brains (small ones)
import { cluwneDenied } from "../cluwne";
import type { Overlay } from "@vmstation/shared";
import { Item, WEIGHT_CLASS_SMALL, WEIGHT_CLASS_NORMAL, WEIGHT_CLASS_BULKY, type ItemAttachment } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable, ThrownThing } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { copyEvidences } from "../forensics";
import { log, LogCategory } from "../../log";
import { prob, stationTime } from "../util";
import { Stat, Intent } from "../../engine/mob";
import { caltropCrossed } from "../components/caltrop";
import { hasGravity } from "../power/gravity";
import { Trait } from "../../engine/traits";
import { ChatType } from "@vmstation/shared";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { parentOf, resolvedVars } from "../../engine/typetree";
import path from "node:path";
import { toggleGlassesColour } from "../client_colour";
import { isStationLevel } from "../levels";
import { SSblackbox, FeedbackType } from "../blackbox";

// ---- clothing ----
export class Clothing extends Item {
  override type = "/obj/item/clothing";
  /** The original jumpsuit worn state */
  itemColor: string | null = null;
  alternateWornIcon: string | null = null;
  /** The original clothing_flags: MASKINTERNALS, STOPSPRESSUREDAMAGE, THICKMATERIAL... (internals and space
   * suits read it, so it has to be declared for the typetree value to land) */
  clothingFlags = 0;
  /** Magboots, galoshes etc */
  noslip = false;
  /** Sensor mode for jumpsuits: 0 off, 1 binary, 2 vitals, 3 tracking */
  sensorMode = 0;
  hasSensor = 1;
  /** Gas masks, welding helmets */
  tint = 0;
  /** Flash protection: 1 = sunglasses, 2 = welding */
  flashProtect = 0;
  /** min/max temps this protects against */
  minColdProtectionTemperature = 0;
  maxHeatProtectionTemperature = 0;
  /** Stuff attached to a jumpsuit (ties, medals) */
  attachedAccessory: Item | null = null;
  /** Muzzles stop speech */
  muzzle = false;
  /** species_clothing_blacklist / whitelist (tgstation PR #27761): species ids that can't, or only they can, wear it */
  speciesClothingBlacklist: string[] | null = null;
  speciesClothingWhitelist: string[] | null = null;
  /** Visor toggles on welding helmets etc */
  up = false;
  /** Glasses: vision_flags (SEE_TURFS, SEE_MOBS...) and lighting_alpha (how much of the dark they see through) */
  visionFlags = 0;
  lightingAlpha: number | null = null;
  /** glass_colour_type: the client colour glasses tint their wearer's view with */
  glassColourType: string | null = null;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/clothing/under")) this.sensorMode = this.hasSensor ? 3 : 0;
  }
  contextVerbs(user: Mob) {
    const v: { name: string; label: string }[] = [];
    if (this.isType("/obj/item/clothing/under") && this.hasSensor) v.push({ name: "sensors", label: "Toggle Suit Sensors" });
    return v;
  }
  /** weldingvisortoggle() / visor_toggling(): welding helmets, masks and goggles flip their visor up and down */
  weldingVisorToggle(user: Mob) {
    if (user.incapacitated()) return false;
    const v = resolvedVars(this.type);
    this.up = !this.up;
    this.iconState = `${String(v.iconState ?? this.iconState).replace(/up$/, "")}${this.up ? "up" : ""}`;
    const toggles = Number(v.visorVarsToToggle ?? 3);
    if (toggles & 1) this.flashProtect ^= Number(v.flashProtect ?? 0); // VISOR_FLASHPROTECT
    if (toggles & 2) this.tint ^= Number(v.tint ?? 0); // VISOR_TINT
    user.toChat(`<span class='notice'>You adjust ${escapeHtml(this.name)} ${this.up ? "up" : "down"}.</span>`);
    if (user.holds(this)) {
      user.updateIcon();
      user.updateHud();
    }
    return true;
  }
  isWeldingVisor() {
    return this.isType("/obj/item/clothing/head/welding") || this.isType("/obj/item/clothing/mask/gas/welding") || this.isType("/obj/item/clothing/glasses/welding");
  }
  override attackSelf(user: Mob) {
    if (this.isWeldingVisor()) return void this.weldingVisorToggle(user);
    return super.attackSelf(user);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.glassColourType && user instanceof Human) out.push("<span class='notice'>Alt-click to toggle its colors.</span>");
    return out;
  }
  /** The welding hard hat flips its screen with alt click; coloured glasses toggle the wearer's glasses colours */
  override altClick(user: Mob) {
    if (this.glassColourType && user instanceof Human) {
      if (user.client && user.getSlot("glasses") === this) toggleGlassesColour(user, this);
      return true;
    }
    if (!this.isType("/obj/item/clothing/head/hardhat/weldhat") || !user.adjacent(this)) return false;
    this.weldingVisorToggle(user);
    return true;
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "sensors" && user.holds(this)) {
      this.sensorMode = (this.sensorMode + 1) % 4;
      user.toChat(`<span class='notice'>${["You disable your suit's remote sensing equipment.", "Your suit will now only report whether you are alive or dead.", "Your suit will now only report your exact vital lifesigns.", "Your suit will now report your exact vital lifesigns as well as your coordinate position."][this.sensorMode]}</span>`);
    }
  }
}

// ---- id cards ----
export class IdCard extends Item {
  override type = "/obj/item/card/id";
  access: number[] = [];
  registeredName: string | null = null;
  assignment: string | null = null;
  /** Bank account number for the economy */
  account: number | null = null;
  /** Points from the ore redemption machine, spent at the mining vendor */
  miningPoints = 0;
  override slotFlags = 1 << 8;
  getId() {
    return this;
  }
  updateLabel() {
    this.name = `${this.registeredName ?? "Unknown"}'s ID Card${this.assignment ? ` (${this.assignment})` : ""}`;
  }
  /** Original: alt-click your id to pull credits out as a holochip (the "cash" ui lives in machinery/slots.ts) */
  override altClick(user: Mob) {
    if (!user.isHolding(this) && this.loc !== user) return false;
    if (!this.account) return user.toChat("<span class='warning'>This card has no account.</span>"), true;
    user.client?.openWindow({ id: `withdraw${this.id}`, kind: "textinput", title: "Withdraw", width: 280, height: 160, data: { ui: "cash", action: "withdraw", arg: "text", extra: { c: this.id }, prompt: "How many credits do you want to withdraw?", maxLength: 7 } });
    return true;
  }
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} shows you: ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You show ${escapeHtml(this.name)}.</span>`, undefined, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.registeredName) l.push(`The card belongs to ${escapeHtml(this.registeredName)}${this.assignment ? `, ${escapeHtml(this.assignment)}` : ""}.`);
    return l;
  }
}

/** emag. The cryptographic sequencer. Ruins everyones day */
export class Emag extends Item {
  override type = "/obj/item/card/emag";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (target.emagAct(user)) log(LogCategory.Game, `${user.ckey} emagged ${target.name} (${target.type}) at ${target.x},${target.y}`);
  }
  override preAttack(target: Atom, user: Mob) {
    // Emags don't whack things, they go straight to emagging. Stops you hitting the door with it
    if (target instanceof Living) return false;
    if (user.adjacent(target) && target.emagAct(user)) {
      log(LogCategory.Game, `${user.ckey} emagged ${target.name} (${target.type}) at ${target.x},${target.y}`);
      return true;
    }
    return false;
  }
}

// ---- pda ----
/** Something attached to a PDA that listens to it (the uplink) */
export interface PdaAttachment extends ItemAttachment {
  /** COMSIG_PDA_CHANGE_RINGTONE: true stops the ringtone change */
  ringtoneChanged?(user: Mob, ringtone: string): boolean;
  /** COMSIG_PDA_CHECK_DETONATE: true when it keeps the PDA from being blown up */
  blocksDetonation?(): boolean;
}

/** The PDAs too well protected for a detomatix (the captain's, and the AI's and pAIs') */
const UNDETONATABLE_PDAS = ["/obj/item/pda/captain", "/obj/item/pda/ai"];

export class Pda extends Item implements UIHost {
  /** attack_self_tk() */
  override attackSelfTk(user: Mob) {
    user.toChat("<span class='warning'>The PDA's capacitive touch screen doesn't seem to respond!</span>");
  }
  override type = "/obj/item/pda";

  /** COMSIG_PDA_CHECK_DETONATE & COMPONENT_PDA_NO_DETONATE */
  blocksDetonation(): boolean {
    if (UNDETONATABLE_PDAS.some((path) => this.isType(path))) return true;
    return (this.attachments as PdaAttachment[]).some((attachment) => attachment.blocksDetonation?.());
  }
  idCard: IdCard | null = null;
  owner: string | null = null;
  ownjob: string | null = null;
  ttone = "beep";
  silent = false;
  hidden = false;
  /** messages received, newest first */
  messages: { from: string; text: string; time: string }[] = [];
  note = "Congratulations, your station has chosen the Thinktronic 5230 Personal Data Assistant!";
  /** cartridge bits live in items/cartridges.ts, hooked in through the pda* events */
  cartridge: Item | null = null;
  scanmode = 0;
  fon = false;
  honkamt = 0;
  program = "";
  uiKind = "pda";
  // browse(dat, "window=pda;size=400x450") in the original
  uiSize: [number, number] = [400, 450];
  uiTitle() {
    return "Personal Data Assistant";
  }
  getId() {
    return this.idCard;
  }
  /** Set by the messaging server (machinery/message_server.ts): did it go out, and did it arrive */
  static messageRoute: ((from: Pda, target: Pda, text: string) => { done: boolean; delivered: boolean }) | null = null;
  override initialize() {
    super.initialize();
    world.events.emit("pdaInit", this);
  }
  setOwner(name: string, job: string) {
    this.owner = name;
    this.ownjob = job;
    this.name = `PDA-${name} (${job})`;
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiCanUse(user: Mob) {
    return user.holds(this) || user.adjacent(this);
  }
  uiData(user: Mob) {
    const pdas = [...world.instancesOf(Pda)].filter((a) => (a as Pda).owner && !(a as Pda).hidden && a !== this) as Pda[];
    return {
      owner: this.owner,
      job: this.ownjob,
      id: this.idCard ? { name: this.idCard.registeredName, assignment: this.idCard.assignment } : null,
      note: this.note,
      messages: this.messages.slice(0, 30),
      contacts: pdas.map((p) => ({ ref: p.id, name: `${p.owner} (${p.ownjob})` })),
      time: stationTime(world.time),
      silent: this.silent,
      ringtone: this.ttone,
      ...this.extData(user),
    };
  }
  extData(user: Mob) {
    const out: Record<string, unknown> = {};
    world.events.emit("pdaData", this, user, out);
    return out;
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const ext = { handled: false, changed: false };
    world.events.emit("pdaAct", this, user, action, params, ext);
    if (ext.handled) return ext.changed;
    switch (action) {
      case "note":
        this.note = String(params.text ?? "").slice(0, 2048);
        return true;
      case "eject":
        if (this.idCard) {
          const card = this.idCard;
          this.idCard = null;
          card.forceMove(user.getTurf());
          user.putInHands(card);
        }
        return true;
      case "silent":
        this.silent = !this.silent;
        return true;
      case "ringtone": {
        const text = String(params.text ?? "beep").slice(0, 20);
        // Traitor uplinks unlock when you type the code in here
        if ((this.attachments as PdaAttachment[]).some((attachment) => attachment.ringtoneChanged?.(user, text))) return true;
        this.ttone = text;
        return true;
      }
      case "send": {
        if (cluwneDenied(user, "PDA messages")) return false;
        const target = world.get<Pda>(Number(params.ref));
        const text = String(params.text ?? "").trim().slice(0, 280);
        if (!target || !(target instanceof Pda) || !text) return false;
        this.sendMessage(user, target, text);
        return true;
      }
    }
    return false;
  }
  sendMessage(user: Mob, target: Pda, text: string) {
    // Out through telecomms: no server, no message
    const route = Pda.messageRoute?.(this, target, text) ?? { done: true, delivered: true };
    if (!route.done) {
      user.toChat("<span class='notice'>ERROR: Server isn't responding.</span>");
      return;
    }
    this.messages.unshift({ from: `→ ${target.owner}`, text, time: stationTime(world.time) });
    log(LogCategory.Pda, `${user.ckey}/${this.owner} -> ${target.owner}: ${text}`);
    if (route.delivered) target.receiveMessage(this.owner ?? "?", this.ownjob ?? "?", text);
    updateUIs(this);
    // Ghosts with ghost PDA read every message, with a follow link to the sender
    for (const p of world.players) {
      if (!p.mob?.isType("/mob/dead") || p.prefs.ghostPda === false) continue;
      const link = `<a href='#' data-action='ui' data-ui='ghost' data-act='follow' data-id='${user.id}'>(F)</a>`;
      p.toChat(`${link} <span class='name'>${escapeHtml(this.owner ?? "?")} </span><span class='game say'>PDA Message</span> --> <span class='name'>${escapeHtml(target.owner ?? "?")}</span>: <span class='message'>${escapeHtml(text)}</span>`, ChatType.Pda);
    }
  }
  /** receive_message(): log it, ring, and tell whoever's carrying it */
  receiveMessage(name: string, job: string, text: string) {
    this.messages.unshift({ from: `${name} (${job})`, text, time: stationTime(world.time) });
    if (!this.silent) this.audibleMessage(`<span class='notice'>${escapeHtml(this.name)} goes "${escapeHtml(this.ttone)}".</span>`, 2);
    this.holder?.toChat(`<span class='notice'><b>Message from ${escapeHtml(name)} (${escapeHtml(job)}), </b>"${escapeHtml(text)}"</span>`, ChatType.Pda);
    updateUIs(this);
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof IdCard && !this.idCard) {
      user.unequip(item, true);
      item.forceMove(this);
      this.idCard = item;
      user.toChat("<span class='notice'>You insert the ID into the PDA.</span>");
      updateUIs(this);
      return true;
    }
    const ext = { handled: false };
    world.events.emit("pdaAttackBy", this, item, user, ext);
    return ext.handled;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity) world.events.emit("pdaAfterAttack", this, target, user);
  }
  override buildOverlays(): Overlay[] {
    return this.idCard ? [{ icon: this.icon, state: "pda-id", layer: 0.1 }] : [];
  }
}

// ---- stacks (sheets, rods, tiles, cable coil) ----
export interface StackRecipe { title: string; result: string; cost: number; time?: number; amount?: number; maxAmount?: number; oneInTurf?: boolean | number; onFloor?: boolean | number; windowChecks?: boolean | number; placementChecks?: number; group?: string }
let recipeData: { lists: Record<string, StackRecipe[]>; stacks: Record<string, string> } | null = null;
function stackRecipeData() {
  if (!recipeData) {
    try {
      recipeData = readJson(path.join(DATA, "vm", "stack_recipes.json"));
    } catch {
      recipeData = { lists: {}, stacks: {} };
    }
  }
  return recipeData!;
}
/** Recipes ported content adds (clay molds, the broom). A new list is given to `stackType` if it has none */
export function addStackRecipes(stackType: string, list: string, recipes: StackRecipe[]) {
  const d = stackRecipeData();
  if (!d.stacks[stackType]) d.stacks[stackType] = list;
  const into = (d.lists[list] ??= []);
  for (const r of recipes) if (!into.some((x) => x.title === r.title)) into.push(r);
}
/** A stack type's recipe list: its own, or the nearest parent's */
export function recipesFor(type: string): StackRecipe[] {
  stackRecipeData();
  for (let t: string | null = type; t && t !== "/obj/item/stack"; t = parentOf(t)) {
    const list = recipeData!.stacks[t];
    if (list) return recipeData!.lists[list] ?? [];
  }
  return [];
}

export class Stack extends Item implements UIHost {
  override type = "/obj/item/stack";
  uiKind = "stack";
  uiSize: [number, number] = [340, 420];
  amount = 1;
  maxAmount = 50;
  singularName = "sheet";
  /** The stack type to merge with */
  mergeType: string | null = null;
  /** Tiles place this floor */
  turfType: string | null = null;
  /** recipes for crafting walls/tables/chairs from sheets (the original GLOB.*_recipes, server/data/vm/stack_recipes.json) */
  recipes: StackRecipe[] = [];

  override initialize() {
    super.initialize();
    if (!this.recipes.length) this.recipes = recipesFor(this.type);
    this.updateIcon();
  }

  get stackType() {
    return this.mergeType ?? this.type;
  }

  /** tool_use_check(): enough of the stack for the job */
  override toolUseCheck(user: Mob, amount = 0): boolean {
    if (this.amount < amount) {
      if (this.singularName) user.toChat(`<span class='warning'>You need at least ${amount} ${escapeHtml(this.singularName)}${amount > 1 ? "s" : ""} to do this!</span>`);
      else user.toChat(`<span class='warning'>You need at least ${amount} to do this!</span>`);
      return false;
    }
    return true;
  }

  override use(n: number): boolean {
    if (this.amount < n) return false;
    this.amount -= n;
    if (this.amount <= 0) {
      this.holder?.unequip(this, true);
      this.qdel();
    } else this.updateIcon();
    return true;
  }

  add(n: number) {
    this.amount = Math.min(this.maxAmount, this.amount + n);
    this.updateIcon();
  }

  /** merge(): as much of this stack as fits moves into S, and whoever was pulling this pulls S */
  merge(S: Stack): number {
    if (S.destroyed || this.destroyed || S === this) return 0;
    const transfer = Math.min(this.amount, S.maxAmount - S.amount);
    if (this.pulledBy instanceof Living) this.pulledBy.startPulling(S);
    copyEvidences(this, S);
    this.use(transfer);
    S.add(transfer);
    return transfer;
  }

  /** hitby(): a stack of the same kind thrown at this one takes it in (this one merges into it) */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Stack && AM.isType(this.stackType)) this.merge(AM);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** Clicking a stack with another stack of the same kind merges them */
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Stack && item.stackType === this.stackType && item !== this) {
      const space = this.maxAmount - this.amount;
      const moved = Math.min(space, item.amount);
      if (moved <= 0) return true;
      this.add(moved);
      item.use(moved);
      user.toChat(`<span class='notice'>Your ${escapeHtml(this.name)} stack now contains ${this.amount} ${escapeHtml(this.singularName)}s.</span>`);
      return true;
    }
    return false;
  }

  override attackSelf(user: Mob) {
    if (!this.recipes.length) return;
    openUI(user, this);
  }
  uiCanUse(user: Mob) {
    return user.holds(this) && !user.incapacitated();
  }
  uiData() {
    return { amount: this.amount, recipes: this.recipes.map((r) => ({ title: `${r.group ? `${r.group}: ` : ""}${(r.amount ?? 1) > 1 ? `${r.amount}x ` : ""}${r.title}`, cost: r.cost })) };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "build") void this.build(user, Number(params.index));
    return true;
  }

  /** split off some (click an item in your other hand with an empty hand. Or ctrl click in the original) */
  split(n: number): Stack | null {
    if (n >= this.amount || n <= 0) return null;
    const t = this.getTurf();
    const fresh = world.spawn<Stack>(this.type, t);
    fresh.amount = n;
    fresh.updateIcon();
    this.use(n);
    return fresh;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`There ${this.amount === 1 ? "is" : "are"} ${this.amount} ${escapeHtml(this.singularName)}${this.amount === 1 ? "" : "s"} in the stack.`);
    return l;
  }

  /** building_checks(): enough material, room for windows, one per tile, on a clear floor */
  buildingChecks(user: Mob, r: StackRecipe) {
    const title = escapeHtml(r.title);
    if (this.amount < r.cost) return user.toChat(`<span class='warning'>You haven't got enough ${escapeHtml(this.name)} to build the ${title}!</span>`), false;
    const t = user.getTurf();
    if (!t) return false;
    if (r.windowChecks) {
      const fulltile = r.result.includes("/fulltile");
      const blocked = t.contents.some((c) => c.isType("/obj/structure/window") && ((c as Atom & { fulltile?: boolean }).fulltile || fulltile || c.dir === user.dir));
      if (blocked) return user.toChat(`<span class='warning'>The ${title} won't fit here!</span>`), false;
    }
    if (r.oneInTurf && t.contents.some((c) => c.isType(r.result))) return user.toChat(`<span class='warning'>There is another ${title} here!</span>`), false;
    if (r.onFloor) {
      if (!t.isType("/turf/open/floor")) return user.toChat(`<span class='warning'>The ${title} must be constructed on the floor!</span>`), false;
      for (const c of t.contents) {
        if (c.isType("/obj/structure/grille") || c.isType("/obj/structure/table") || (c.isType("/obj/structure/window") && !(c as Atom & { fulltile?: boolean }).fulltile)) continue;
        if (c.density && !(c instanceof Living)) return user.toChat(`<span class='warning'>Theres a ${escapeHtml(c.name)} here. You cant make a ${title} here!</span>`), false;
      }
    }
    // STACK_CHECK_CARDINALS: never right next to another one
    if (r.placementChecks === 1) for (const n of world.neighbours(t, false)) if (n.contents.some((c) => c.isType(r.result))) return user.toChat(`<span class='warning'>The ${title} must not be built directly adjacent to another!</span>`), false;
    return true;
  }

  /** The hand-crafting window sends this */
  async build(user: Mob, index: number) {
    const r = this.recipes[index];
    if (!r || !user.holds(this)) return;
    if (!this.buildingChecks(user, r)) return;
    if (r.time && !(await user.doAfter(r.time, null))) return;
    // Things may have changed while we worked
    if (!user.holds(this) || !this.buildingChecks(user, r) || !this.use(r.cost)) return;
    const t = user.getTurf()!;
    const thing = world.spawn(r.result, t, (r.amount ?? 1) > 1 && r.result.startsWith("/obj/item/stack") ? { amount: r.amount } : undefined);
    thing.dir = user.dir;
    user.toChat(`<span class='notice'>You make ${escapeHtml(r.title)}.</span>`);
  }
}

/** Metal sheets: everything in the original metal_recipes (stools to airlock assemblies) comes from the data */
export class MetalSheet extends Stack {
  override type = "/obj/item/stack/sheet/metal";
}

// ---- tools ----
export class Welder extends Item {
  override type = "/obj/item/weldingtool";
  welding = false;
  maxFuel = 20;
  fuel = 20;
  override initialize() {
    super.initialize();
    this.fuel = this.maxFuel;
  }
  isOn() {
    return this.welding && this.fuel > 0;
  }
  override attackSelf(user: Mob) {
    this.toggle(user);
  }
  toggle(user: Mob | null) {
    if (!this.welding && this.fuel <= 0) {
      user?.toChat("<span class='warning'>You need more fuel!</span>");
      return;
    }
    this.welding = !this.welding;
    this.force = this.welding ? 15 : 3;
    this.damtype = this.welding ? "fire" : "brute";
    this.hitsound = this.welding ? "sound/items/welder.ogg" : "sound/weapons/genhit.ogg";
    this.heat = this.welding ? 3800 : 0;
    this.lightRange = this.welding ? 2 : 0;
    this.lightColor = "#ffaa44";
    this.iconState = this.welding ? `${this.baseIconState()}1` : this.baseIconState();
    this.itemState = this.welding ? "welder1" : "welder";
    user?.toChat(`<span class='notice'>You ${this.welding ? "switch on" : "switch off"} ${escapeHtml(this.name)}.</span>`);
    this.playSound("sound/items/welderactivate.ogg", 50, true);
    if (this.welding) SSobj.processing.add(this);
    this.holder?.updateInhands();
  }
  private baseState: string | null = null;
  baseIconState() {
    if (!this.baseState) this.baseState = this.iconState.replace(/1$/, "");
    return this.baseState;
  }
  process() {
    if (!this.welding) return PROCESS_KILL;
    // Burns a bit of fuel just being on, like the original
    this.fuel = Math.max(0, this.fuel - 0.05);
    if (this.fuel <= 0) {
      this.toggle(this.holder);
      return PROCESS_KILL;
    }
    return undefined;
  }
  /** tool_use_check(): it has to be lit, with enough fuel for the job */
  override toolUseCheck(user: Mob, amount = 0) {
    if (!this.isOn()) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} has to be on to complete this task!</span>`);
      return false;
    }
    if (this.fuel >= amount) return true;
    user.toChat("<span class='warning'>You need more welding fuel to complete this task!</span>");
    return false;
  }
  /** use(): burn fuel for a job */
  override use(used = 0) {
    if (!this.isOn()) return false;
    if (this.fuel < used) return false;
    this.fuel -= used;
    if (this.fuel <= 0) this.toggle(this.holder);
    return true;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    // Refuel from a fuel tank
    if (target.isType("/obj/structure/reagent_dispensers/fueltank")) {
      if (this.welding) {
        user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} welds the fuel tank. that was a bad idea.</span>`);
        (target as any).boom?.();
        return;
      }
      this.fuel = this.maxFuel;
      user.toChat("<span class='notice'>Welder refueled.</span>");
      this.playSound("sound/effects/refill.ogg", 50, true);
    }
    // Lighting cigs and people on fire
    if (this.isOn() && target instanceof Living && user.intent === Intent.Harm) {
      target.adjustFireStacks(1);
      target.igniteMob();
    }
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It contains ${Math.round(this.fuel)} unit${this.fuel === 1 ? "" : "s"} of fuel out of ${this.maxFuel}.`);
    return l;
  }
}

export class Flashlight extends Item {
  override type = "/obj/item/flashlight";
  on = false;
  brightnessOn = 4;
  /** flashlight_power: the light's power when set (lanterns, slime lights), otherwise the default 1 */
  flashlightPower = 0;
  /** Initialize(): already lit if it's mapped with its -on sprite, or on = TRUE (desk lamps) */
  override initialize() {
    super.initialize();
    const base = String(resolvedVars(this.type).iconState ?? this.iconState).replace(/-on$/, "");
    if (this.iconState === `${base}-on`) this.on = true;
    this.updateBrightness();
  }
  /** update_brightness() */
  updateBrightness() {
    const base = String(resolvedVars(this.type).iconState ?? this.iconState).replace(/-on$/, "");
    if (this.on) {
      this.iconState = `${base}-on`;
      if (this.flashlightPower) this.lightPower = this.flashlightPower;
      this.lightRange = this.brightnessOn;
    } else {
      this.iconState = base;
      this.lightRange = 0;
    }
  }
  override attackSelf(user: Mob) {
    this.on = !this.on;
    this.playSound(this.on ? "sound/weapons/magin.ogg" : "sound/weapons/magout.ogg", 40, true);
    this.updateBrightness();
    if (this.itemState) this.itemState = this.itemState.replace(/-on$/, "") + (this.on ? "-on" : "");
    user.updateInhands();
  }
  override attack(target: Mob, user: Mob) {
    // Shining a light in someones eyes on help intent (doctors do this)
    if (this.on && user.intent === Intent.Help && user.zoneSelected === "eyes" && target instanceof Human) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} directs ${escapeHtml(this.name)} to ${escapeHtml(target.name)}'s eyes.</span>`);
      user.toChat(target.stat === Stat.Dead ? `<span class='danger'>${escapeHtml(target.name)}'s pupils don't react to the light!</span>` : `<span class='notice'>${escapeHtml(target.name)}'s pupils narrow.</span>`);
      return;
    }
    super.attack(target, user);
  }
}

export class Shard extends Item {
  override type = "/obj/item/shard";
  override initialize() {
    super.initialize();
    this.iconState = ["large", "medium", "small"][Math.floor(Math.random() * 3)];
    this.pixelX = Math.floor(Math.random() * 16) - 8;
    this.pixelY = Math.floor(Math.random() * 16) - 8;
    const T = this.getTurf();
    if (T && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_created", 1, this.name);
  }
  /** Crossed(): a crunch underfoot (quieter with TRAIT_LIGHT_STEP), and the caltrop component at its force */
  override crossed(thing: import("../../engine/movable").Movable) {
    if (thing instanceof Living && hasGravity(this.getTurf())) this.playSound("sound/effects/glass_step.ogg", thing.hasTrait("light_step" as Trait) ? 30 : 50, true);
    caltropCrossed(this, thing, this.force);
  }
}

/** /obj/item/trash: the station's litter, counted as it's made and cleaned up */
export class Trash extends Item {
  override type = "/obj/item/trash";
  override initialize() {
    const T = this.getTurf();
    if (T && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_created", 1, this.name);
    super.initialize();
  }
  override destroy() {
    const T = this.getTurf();
    if (T && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_destroyed", 1, this.name);
    super.destroy();
  }
}

/** /obj/item/clothing/gloves */
export class Gloves extends Clothing {
  override type = "/obj/item/clothing/gloves";
  /** Touch(): a special glove's power, before the hand's attack_hand(); true stops that (an awaited true, for one that
   *  takes time) */
  touch(_A: Atom, _proximity: boolean): boolean | Promise<boolean> {
    return false;
  }
}

registerType("/obj/item", Item);
registerType("/obj/item/clothing", Clothing);
registerType("/obj/item/clothing/gloves", Gloves);
registerType("/obj/item/card/id", IdCard);
registerType("/obj/item/card/emag", Emag);
registerType("/obj/item/pda", Pda);
registerType("/obj/item/stack", Stack);
registerType("/obj/item/stack/sheet/metal", MetalSheet);
registerType("/obj/item/weldingtool", Welder);
registerType("/obj/item/flashlight", Flashlight);
registerType("/obj/item/shard", Shard);
registerType("/obj/item/trash", Trash);
void [WEIGHT_CLASS_SMALL, WEIGHT_CLASS_NORMAL, WEIGHT_CLASS_BULKY, prob];
