// The basic items: clothes, id cards, pdas, stacks, tools, bags. The typetree gives them
// names and sprites, these classes give them brains (small ones)
import { cluwneDenied } from "../cluwne";
import type { Overlay } from "@vmstation/shared";
import { Item, SuicideDamage, WEIGHT_CLASS_TINY, WEIGHT_CLASS_SMALL, WEIGHT_CLASS_NORMAL, WEIGHT_CLASS_BULKY, type ItemAttachment } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable, ThrownThing } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import type { ArmorType } from "../../engine/obj";
import { globalProc } from "../../engine/datum";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { addFingerprint, copyEvidences } from "../forensics";
import { log, LogCategory } from "../../log";
import { prob, stationTime, pTheir, pTheyre } from "../util";
import { ItemAction } from "../action";
import { XRAY } from "../genetics/mutation";
import { Stat, Intent } from "../../engine/mob";
import { caltropCrossed } from "../components/caltrop";
import { hasGravity } from "../power/gravity";
import { Trait } from "../../engine/traits";
import { ChatType, EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { parentOf, resolvedVars, isSubtype, initial } from "../../engine/typetree";
import { Reagents } from "../reagents/holder";
import { hotspotExpose, atmosSpawnAir } from "../atmos/air";
import { dynExplosion } from "../explosion";
import { messageAdmins } from "../announce";
import { getBodypart, checkZone, BODYPART_ROBOTIC } from "../mobs/bodyparts";
import type { Turf } from "../../engine/turf";
import { prompts } from "../input";
import { validWindowLocation, FULLTILE_WINDOW_DIR } from "../objects/window_location";
import path from "node:path";
import { toggleGlassesColour } from "../client_colour";
import { isStationLevel } from "../levels";
import { SSblackbox, FeedbackType } from "../blackbox";

// ---- clothing ----
/** clothing_flags */
export enum ClothingFlag {
  LavaProtect = 1 << 0,
  /** SUIT and HEAD items which stop pressure damage, both together for all of it */
  StopsPressureDamage = 1 << 1,
  BlockGasSmokeEffect = 1 << 2,
  MaskInternals = 1 << 3,
  NoSlip = 1 << 4,
  ThickMaterial = 1 << 5,
  VoiceboxTogglable = 1 << 6,
  VoiceboxDisabled = 1 << 7,
  ScanReagents = 1 << 9,
  BlocksShoveKnockdown = 1 << 10,
  SnugFit = 1 << 11,
  AntiTinfoilManeuver = 1 << 12,
}
/** What min_cold_protection_temperature is set to for space-suit quality jumpsuits or suits */
export const SPACE_SUIT_MIN_TEMP_PROTECT = 2.0;

export class Clothing extends Item {
  override type = "/obj/item/clothing";
  /** The original jumpsuit worn state */
  itemColor: string | null = null;
  alternateWornIcon: string | null = null;
  /** The original clothing_flags: MASKINTERNALS, STOPSPRESSUREDAMAGE, THICKMATERIAL... (internals and space
   * suits read it, so it has to be declared for the typetree value to land) */
  clothingFlags = 0;
  /** obj_destruction(): blown or torn apart, it leaves shreds (a tick later, so they survive the blast's turf change) */
  override objDestruction(damageFlag: ArmorType | null) {
    if (damageFlag !== "bomb" && damageFlag !== "melee") return super.objDestruction(damageFlag);
    const T = this.getTurf();
    const name = this.name;
    globalProc.addTimer(() => {
      const Shreds = world.spawn("/obj/effect/decal/cleanable/shreds", T);
      Shreds.desc = `The sad remains of what used to be ${name}.`;
    }, 1);
    this.deconstruct(false);
  }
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
  /** Set by items/pockets.ts: what the clothing's pockets hold, for its examine */
  static pocketExamine: (C: Clothing) => string | null = () => null;
  override examine(user: Mob) {
    const out = super.examine(user);
    const heat = this.maxHeatProtectionTemperature;
    if (heat >= 400 && heat <= 1000) out.push(`${escapeHtml(this.name)} offers the wearer limited protection from fire.`);
    else if (heat >= 1001 && heat <= 1600) out.push(`${escapeHtml(this.name)} offers the wearer some protection from fire.`);
    else if (heat >= 1601 && heat <= 35000) out.push(`${escapeHtml(this.name)} offers the wearer robust protection from fire.`);
    const pockets = Clothing.pocketExamine(this);
    if (pockets) out.push(pockets);
    if (this.glassColourType && user instanceof Human) out.push("<span class='notice'>Alt-click to toggle its colors.</span>");
    return out;
  }
  /** The welding hard hat flips its screen with alt click; coloured glasses toggle the wearer's glasses colours */
  override altClick(user: Mob): unknown {
    if (this.glassColourType && user instanceof Human) {
      if (user.client && user.getSlot("glasses") === this) toggleGlassesColour(user, this);
      return true;
    }
    if (!this.isType("/obj/item/clothing/head/hardhat/weldhat")) return super.altClick(user);
    if (user.adjacent(this)) this.weldingVisorToggle(user);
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
  /** Sends a messaging signal to the receivers (set by machinery/message_server.ts): whether it went out, and to whom */
  static messageRoute: ((from: Pda, targets: string[], text: string) => { done: boolean; target: string }) | null = null;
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
  /** msg_input(): a message typed while it's still in reach */
  async msgInput(user: Mob): Promise<string | null> {
    const t = (await prompts.text(user, this.name, "Please enter message", 1024))?.trim();
    if (!t) return null;
    if (user.incapacitated() || !(user.adjacent(this) || user.isHolding(this))) return null;
    return t;
  }
  /** suicide_act(): a last message, recorded as sent to the Grim Reaper */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const deathMessage = (await this.msgInput(user)) || "i ded";
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is sending a message to the Grim Reaper! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.messages.unshift({ from: "→ The Grim Reaper", text: deathMessage, time: stationTime(world.time) });
    return SuicideDamage.Brute;
  }
  sendMessage(user: Mob, target: Pda, text: string) {
    // Out through telecomms: the message server logs it and the signal's broadcast delivers it
    const route = Pda.messageRoute?.(this, [`${target.owner} (${target.ownjob})`], text) ?? { done: false, target: "" };
    if (!route.done) {
      user.toChat("<span class='notice'>ERROR: Server isn't responding.</span>");
      return;
    }
    this.messages.unshift({ from: `→ ${target.owner}`, text, time: stationTime(world.time) });
    log(LogCategory.Pda, `${user.ckey}/${this.owner} -> ${target.owner}: ${text}`);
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

// ---- stacks (sheets, rods, tiles, cable coil): game/objects/items/stacks/stack.dm ----
/** /datum/stack_recipe */
export interface StackRecipe {
  title: string;
  result: string;
  /** req_amount */
  cost: number;
  /** res_amount */
  amount?: number;
  /** max_res_amount: more than one means the result is a stack itself */
  maxAmount?: number;
  time?: number;
  oneInTurf?: boolean | number;
  onFloor?: boolean | number;
  windowChecks?: boolean | number;
  placementChecks?: number;
}
/** /datum/stack_recipe_list: a submenu */
export interface StackRecipeList {
  title: string;
  recipes: StackRecipeEntry[];
}
/** An entry of a recipe list: a recipe, a submenu, or a separator (null in the original's lists) */
export type StackRecipeEntry = StackRecipe | StackRecipeList | null;
const isRecipeList = (e: StackRecipeEntry): e is StackRecipeList => !!e && "recipes" in e;

/** STACK_CHECK_CARDINALS and STACK_CHECK_ADJACENT */
export enum StackPlacementCheck {
  Cardinals = 1,
  Adjacent = 2,
}

let recipeData: { lists: Record<string, StackRecipeEntry[]>; stacks: Record<string, string> } | null = null;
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
/** Recipes ported content adds (clay molds, the broom), at the end of a list. A new list is given to `stackType` if it
 * has none */
export function addStackRecipes(stackType: string, list: string, recipes: StackRecipe[]) {
  const d = stackRecipeData();
  if (!d.stacks[stackType]) d.stacks[stackType] = list;
  const into = (d.lists[list] ??= []);
  for (const r of recipes) if (!into.some((x) => x && !isRecipeList(x) && x.title === r.title)) into.push(r);
}
/** A stack type's recipe list (the GLOB.*_recipes its Initialize() picks): its own, or the nearest parent's */
export function recipesFor(type: string): StackRecipeEntry[] {
  stackRecipeData();
  for (let t: string | null = type; t && t !== "/obj/item/stack"; t = parentOf(t)) {
    const list = recipeData!.stacks[t];
    if (list) return recipeData!.lists[list] ?? [];
  }
  return [];
}

/** /datum/robot_energy_storage: what a cyborg's synthesized stacks draw on */
export class RobotEnergyStorage {
  name = "Generic energy storage";
  maxEnergy = 30000;
  rechargeRate = 1000;
  energy: number;
  constructor(init: Partial<Pick<RobotEnergyStorage, "name" | "maxEnergy" | "rechargeRate">> = {}) {
    Object.assign(this, init);
    this.energy = this.maxEnergy;
  }
  /** use_charge(): 0 if there wasn't enough, 1 if that emptied it, 2 otherwise */
  useCharge(amount: number): number {
    if (this.energy < amount) return 0;
    this.energy -= amount;
    return this.energy === 0 ? 1 : 2;
  }
  addCharge(amount: number) {
    this.energy = Math.min(this.energy + amount, this.maxEnergy);
  }
}

/** Initialize()'s merge argument: whether a new stack merges into one of its kind where it appears */
let mergeOnSpawn = true;
/** new type(loc, new_amount, merge): a stack of a given size, which (unless told not to) merges into a stack of its kind
 * where it appears, and splits into full stacks past its maximum */
export function newStack<T extends Stack = Stack>(type: string, loc: Atom | null, amount?: number, merge = true): T {
  const was = mergeOnSpawn;
  mergeOnSpawn = merge;
  try {
    return world.spawn<T>(type, loc, amount === undefined ? undefined : { amount });
  } finally {
    mergeOnSpawn = was;
  }
}

/** A user's position in a stack's recipe menu: the submenu they have open */
const openSublists = new WeakMap<Mob, number | null>();

export class Stack extends Item implements UIHost {
  override type = "/obj/item/stack";
  /** microwave_act(): a microwave gets a unit dirtier per item in the stack; wet leather comes out dried */
  override microwaveAct(M: Atom | null): Item | null {
    const mw = M as (Atom & { dirty?: number }) | null;
    if (mw?.isType("/obj/machinery/microwave") && (mw.dirty ?? 0) < 100) mw.dirty = (mw.dirty ?? 0) + this.amount;
    if (this.isType("/obj/item/stack/sheet/wetleather")) {
      const leather = newStack("/obj/item/stack/sheet/leather", this.getTurf(), this.amount);
      this.qdel();
      return leather;
    }
    return null;
  }
  uiKind = "stack";
  uiSize: [number, number] = [400, 400];
  amount = 1;
  maxAmount = 50;
  singularName = "";
  /** is_cyborg: synthesized from a cyborg's energy storage */
  isCyborg = false;
  source: RobotEnergyStorage | null = null;
  /** How much of the storage's energy one takes */
  cost = 1;
  /** This path and its children merge with this stack; its own type by default */
  mergeType: string | null = null;
  /** The weight class past two thirds of the maximum */
  fullWClass = WEIGHT_CLASS_NORMAL;
  /** Whether the sprite stays the same whatever the amount */
  novariants = true;
  /** Tiles place this floor */
  turfType: string | null = null;
  /** recipes: the original GLOB.*_recipes lists (server/data/vm/stack_recipes.json) */
  recipes: StackRecipeEntry[] = [];

  override initialize() {
    super.initialize();
    const merge = mergeOnSpawn;
    if (!this.recipes.length) this.recipes = recipesFor(this.type);
    while (this.amount > this.maxAmount) {
      this.amount -= this.maxAmount;
      newStack(this.type, this.loc, this.maxAmount, false);
    }
    if (!this.mergeType) this.mergeType = this.type;
    if (merge && this.loc) {
      for (const S of [...this.loc.contents]) if (S instanceof Stack && S.mergeType === this.mergeType) this.merge(S);
    }
    this.updateWeight();
    this.updateIcon();
  }

  get stackType() {
    return this.mergeType ?? this.type;
  }

  /** update_weight(): two classes lighter up to a third full, one lighter up to two thirds */
  updateWeight() {
    if (this.amount <= this.maxAmount / 3) this.wClass = Math.max(WEIGHT_CLASS_TINY, Math.min(this.fullWClass, this.fullWClass - 2));
    else if (this.amount <= (this.maxAmount * 2) / 3) this.wClass = Math.max(WEIGHT_CLASS_TINY, Math.min(this.fullWClass, this.fullWClass - 1));
    else this.wClass = this.fullWClass;
  }

  /** update_icon(): a fuller sprite past each third, unless the stack has no variants */
  override updateIconState() {
    if (this.novariants) return;
    const initialState = String(resolvedVars(this.type).iconState ?? "");
    if (this.amount <= this.maxAmount / 3) this.iconState = initialState;
    else if (this.amount <= (this.maxAmount * 2) / 3) this.iconState = `${initialState}_2`;
    else this.iconState = `${initialState}_3`;
  }

  /** on_grind(): the grind results are per sheet */
  onGrind() {
    if (!this.grindResults) return;
    for (const k of Object.keys(this.grindResults)) this.grindResults[k] *= this.getAmount();
  }
  /** grind_requirements() */
  grindRequirements(user: Mob | null) {
    if (this.isCyborg) {
      user?.toChat(`<span class='warning'>${escapeHtml(this.name)} is electronically synthesized in your chassis and can't be ground up!</span>`);
      return false;
    }
    return true;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const n = this.getAmount();
    const singular = escapeHtml(this.singularName);
    if (this.isCyborg) {
      l.push(this.singularName ? `There is enough energy for ${n} ${singular}${n === 1 ? "" : "s"}.` : `There is enough energy for ${n}.`);
      return l;
    }
    if (this.singularName) l.push(n > 1 ? `There are ${n} ${singular}s in the stack.` : `There is ${n} ${singular} in the stack.`);
    else l.push(n > 1 ? `There are ${n} in the stack.` : `There is ${n} in the stack.`);
    l.push("<span class='notice'>Alt-click to take a custom amount.</span>");
    return l;
  }

  /** get_amount(): a cyborg's is however many its storage's energy makes */
  getAmount(): number {
    return this.isCyborg && this.source ? Math.floor(this.source.energy / this.cost) : this.amount;
  }

  /** tool_use_check(): enough of the stack for the job */
  override toolUseCheck(user: Mob, amount = 0): boolean {
    if (this.getAmount() >= amount) return true;
    if (this.singularName) user.toChat(`<span class='warning'>You need at least ${amount} ${escapeHtml(this.singularName)}${amount > 1 ? "s" : ""} to do this!</span>`);
    else user.toChat(`<span class='warning'>You need at least ${amount} to do this!</span>`);
    return false;
  }

  /** use(): false if there wasn't enough. With check, an emptied stack is deleted */
  override use(used: number, _transfer = false, check = true): boolean {
    if (check && this.zeroAmount()) return false;
    if (this.isCyborg && this.source) return this.source.useCharge(used * this.cost) !== 0;
    if (this.amount < used) return false;
    this.amount -= used;
    if (check) this.zeroAmount();
    this.updateIcon();
    this.updateWeight();
    return true;
  }

  /** zero_amount(): an empty stack is deleted; a cyborg's is empty while its storage can't make one */
  zeroAmount(): boolean {
    if (this.isCyborg && this.source) return this.source.energy < this.cost;
    if (this.amount < 1) {
      this.qdel();
      return true;
    }
    return false;
  }

  /** add(): no cap; merging is what keeps stacks under their maximum */
  add(amount: number) {
    if (this.isCyborg && this.source) this.source.addCharge(amount * this.cost);
    else this.amount += amount;
    this.updateIcon();
    this.updateWeight();
  }

  /** merge(): as much of this stack as fits moves into S, and whoever was pulling this pulls S */
  merge(S: Stack): number {
    if (S.destroyed || this.destroyed || S === this) return 0;
    let transfer = this.getAmount();
    if (S.isCyborg && S.source) transfer = Math.min(transfer, Math.floor((S.source.maxEnergy - S.source.energy) / S.cost));
    else transfer = Math.min(transfer, S.maxAmount - S.amount);
    if (this.pulledBy instanceof Living) this.pulledBy.startPulling(S);
    copyEvidences(this, S);
    this.use(transfer, true);
    S.add(transfer);
    return transfer;
  }

  /** Crossed(): a stack of this kind sliding over it (not thrown) takes this one in */
  override crossed(o: Movable, oldLoc: Atom | null) {
    if (o instanceof Stack && o.isType(this.stackType) && !o.throwing) this.merge(o);
    super.crossed(o, oldLoc);
  }

  /** hitby(): a stack of the same kind thrown at this one takes it in */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Stack && AM.isType(this.stackType)) this.merge(AM);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** attack_hand(): from the other hand, one comes off */
  override attackHand(user: Mob): boolean {
    if (user.getInactiveHeld() !== this) return super.attackHand(user);
    if (this.zeroAmount()) return true;
    this.changeStack(user, 1);
    return true;
  }

  /** AltClick(): take out as many as asked for, when it's held or carried */
  override altClick(user: Mob) {
    super.altClick(user);
    if (this.loc?.isTurf()) return;
    if (!(user instanceof Living) || !this.canTakeFrom(user) || this.isCyborg || this.zeroAmount()) return;
    void (async () => {
      const max = this.getAmount();
      const asked = await prompts.num(user, "Stack", `How many sheets do you wish to take out of this stack? (Maximum  ${max})`);
      if (asked === null) return;
      const stackmaterial = Math.min(this.getAmount(), Math.round(asked));
      if (stackmaterial <= 0 || !this.canTakeFrom(user)) return;
      this.changeStack(user, stackmaterial);
      user.toChat(`<span class='notice'>You take ${stackmaterial} sheets out of the stack.</span>`);
    })();
  }
  /** canUseTopic(BE_CLOSE): conscious and within reach */
  private canTakeFrom(user: Living) {
    return !user.incapacitated() && (user.adjacent(this) || user.holds(this));
  }

  /** change_stack(): a new stack of the amount, into the user's hands (or at their feet), without merging */
  changeStack(user: Mob | null, amount: number): Stack | null {
    if (!this.use(amount, true, false)) return null;
    const F = newStack(this.type, user ?? this.getTurf(), amount, false);
    copyEvidences(this, F);
    if (user) {
      if (!user.putInHands(F, false, false)) F.forceMove(user.getTurf());
    }
    this.zeroAmount();
    return F;
  }

  /** attackby(): a stack of this kind used on it takes this one in */
  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof Stack) || !item.isType(this.stackType)) return false;
    if (this.merge(item)) user.toChat(`<span class='notice'>Your ${escapeHtml(item.name)} stack now contains ${item.getAmount()} ${escapeHtml(item.singularName)}s.</span>`);
    return true;
  }

  /** put_in_hands()'s merge: into the held stack of this kind, the active hand's first */
  override mergeIntoHands(user: Mob, merge: boolean): boolean | null {
    if (this.zeroAmount()) return null;
    if (!merge) return false;
    const active = user.getActiveHeld();
    const target = active instanceof Stack ? (this.isType(active.stackType) ? active : null) : user.getInactiveHeld();
    if (!(target instanceof Stack) || !this.isType(target.stackType) || !this.merge(target)) return false;
    user.toChat(`<span class='notice'>Your ${escapeHtml(target.name)} stack now contains ${target.getAmount()} ${escapeHtml(target.singularName)}s.</span>`);
    return true;
  }

  override attackSelf(user: Mob) {
    openSublists.set(user, null);
    this.interact(user);
  }
  /** interact(): the recipe menu, or a submenu of it */
  interact(user: Mob, sublist: number | null = null) {
    if (!this.recipes.length) return;
    openSublists.set(user, sublist);
    openUI(user, this);
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.getActiveHeld() === this && !user.restrained() && !user.stat;
  }
  /** The list a user has open: the recipes, or the submenu picked */
  private openList(sublist: number | null | undefined): StackRecipeEntry[] {
    const entry = sublist ? this.recipes[sublist - 1] : null;
    return entry && isRecipeList(entry) ? entry.recipes : this.recipes;
  }
  /** ui_interact(): the amount left and the list, one entry a line, separators as rules; each recipe its cost and the
   * multiples it can be made in */
  uiData(user: Mob) {
    const sublist = openSublists.get(user) ?? null;
    const list = this.openList(sublist);
    const amount = this.getAmount();
    const singular = this.singularName;
    const entries = list.map((E, i) => {
      if (E === null) return { separator: true };
      if (isRecipeList(E)) return { sublist: i + 1, title: E.title };
      const res = E.amount ?? 1;
      let maxMultiplier = Math.floor(amount / E.cost);
      const title = `${res > 1 ? `${res}x ${E.title}s` : E.title} (${E.cost} ${singular}s)`;
      const multipliers: { n: number; label: string }[] = [];
      if (maxMultiplier > 0 && (E.maxAmount ?? 1) > 1 && maxMultiplier > 1) {
        maxMultiplier = Math.min(maxMultiplier, Math.floor((E.maxAmount ?? 1) / res));
        for (const n of [5, 10, 25]) if (maxMultiplier >= n) multipliers.push({ n, label: `${n * res}x` });
        if (![5, 10, 25].includes(maxMultiplier)) multipliers.push({ n: maxMultiplier, label: `${maxMultiplier * res}x` });
      }
      return { make: i + 1, title, canBuild: maxMultiplier > 0, multipliers };
    });
    return { amount, sublist, entries };
  }
  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (user.restrained() || user.stat || user.getActiveHeld() !== this) return false;
    const sublist = Number(params.sublist) || null;
    if (action === "sublist") {
      this.interact(user, sublist);
      return true;
    }
    if (action === "make") void this.make(user, sublist, Number(params.make), Number(params.multiplier));
    return true;
  }

  /** building_checks(): enough of the stack, room for a window, one per tile, a clear floor, and the spacing */
  buildingChecks(user: Mob, R: StackRecipe, multiplier: number): boolean {
    const title = escapeHtml(R.title);
    if (this.getAmount() < R.cost * multiplier) {
      if (R.cost * multiplier > 1) user.toChat(`<span class='warning'>You haven't got enough ${escapeHtml(this.name)} to build the ${R.cost * multiplier} ${title}s!</span>`);
      else user.toChat(`<span class='warning'>You haven't got enough ${escapeHtml(this.name)} to build the ${title}!</span>`);
      return false;
    }
    const T = user.getTurf();
    if (R.windowChecks && !validWindowLocation(T, resolvedVars(R.result).dir === FULLTILE_WINDOW_DIR ? FULLTILE_WINDOW_DIR : user.dir)) {
      user.toChat(`<span class='warning'>The ${title} won't fit here!</span>`);
      return false;
    }
    if (R.oneInTurf && T?.contents.some((c) => c.isType(R.result))) {
      user.toChat(`<span class='warning'>There is another ${title} here!</span>`);
      return false;
    }
    if (R.onFloor) {
      if (!T?.isType("/turf/open/floor")) {
        user.toChat(`<span class='warning'>The ${title} must be constructed on the floor!</span>`);
        return false;
      }
      for (const AM of T.contents) {
        if (!AM.isType("/obj")) continue;
        if (AM.isType("/obj/structure/grille") || AM.isType("/obj/structure/table")) continue;
        if (AM.isType("/obj/structure/window") && !(AM as Atom & { fulltile?: boolean }).fulltile) continue;
        if (AM.density) {
          user.toChat(`<span class='warning'>Theres a ${escapeHtml(AM.name)} here. You cant make a ${title} here!</span>`);
          return false;
        }
      }
    }
    if (R.placementChecks === StackPlacementCheck.Cardinals && T) {
      for (const d of [1, 2, 4, 8]) {
        if (T.getStep(d)?.contents.some((c) => c.isType(R.result))) {
          user.toChat(`<span class='warning'>The ${title} must not be built directly adjacent to another!</span>`);
          return false;
        }
      }
    } else if (R.placementChecks === StackPlacementCheck.Adjacent && T) {
      if ([...world.inRange(T, 1)].some((c) => c.isType(R.result))) {
        user.toChat(`<span class='warning'>The ${title} must be constructed at least one tile away from others of its type!</span>`);
        return false;
      }
    }
    return true;
  }

  /** Topic()'s make: a recipe from the list (or submenu) made the number of times asked */
  async make(user: Mob, sublist: number | null, make: number, multiplier: number) {
    if (this.getAmount() < 1 && !this.isCyborg) this.qdel();
    const list = this.openList(sublist);
    const R = list[make - 1];
    if (!R || isRecipeList(R)) return;
    if (!multiplier || multiplier <= 0) return;
    if (!this.buildingChecks(user, R, multiplier)) return;
    if (R.time) {
      const a = escapeHtml(R.title);
      const article = /^[aeiou]/i.test(R.title) ? "an" : "a";
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts building ${article} ${a}.</span>`, `<span class='notice'>You start building ${article} ${a}...</span>`);
      if (!(await user.doAfter(R.time, user))) return;
      if (!this.buildingChecks(user, R, multiplier)) return;
    }
    const where = user.loc;
    let O: Atom | null = null;
    if ((R.maxAmount ?? 1) > 1) O = newStack(R.result, where, (R.amount ?? 1) * multiplier);
    else if (isSubtype(R.result, "/turf")) {
      if (!where?.isTurf()) return;
      (where as Turf).placeOnTop(R.result);
    } else O = world.spawn(R.result, where);
    if (O) O.dir = user.dir;
    this.use(R.cost * multiplier);
    if (O?.isType("/obj/item/restraints/handcuffs/cable")) {
      (O as Item & { itemColor?: unknown }).itemColor = (this as Stack & { itemColor?: unknown }).itemColor;
      O.updateIcon();
    }
    // A new stack may already have merged away
    if (!O || O.destroyed) return;
    if (O instanceof Item) user.putInHands(O);
    // So newly formed boxes are empty
    if (O.isType("/obj/item/storage")) for (const I of [...O.contents]) if (I instanceof Item) I.qdel();
  }
}

/** Metal sheets: everything in the original metal_recipes (stools to airlock assemblies) comes from the data */
export class MetalSheet extends Stack {
  override type = "/obj/item/stack/sheet/metal";
}

// ---- tools ----
/** Ticks a lit welder burns before it uses up a unit of fuel */
const WELDER_FUEL_BURN_INTERVAL = 13;
const FUEL = "/datum/reagent/fuel";
const REFILLABLE = 1 << 2;
const WELDER_OPENCONTAINER = (1 << 2) | (1 << 3) | (1 << 4);

/** /obj/item/weldingtool (weldingtool.dm): welding fuel in its tank, burnt a unit every thirteen ticks while lit and
 *  for each job; a screwdriver opens it to be refilled or built into a flamethrower; plasma in the tank blows it up
 *  when it's switched on */
export class Welder extends Item {
  override type = "/obj/item/weldingtool";
  /** Whether or not the welding tool is on */
  welding = false;
  /** Whether the welder is secured or unsecured (able to attach rods to it to make a flamethrower) */
  status = true;
  /** The max amount of fuel the welder can hold */
  maxFuel = 20;
  changeIcons = true;
  canOffProcess = false;
  /** how powerful the emitted light is when used */
  lightIntensity = 2;
  progressFlashDivisor = 10;
  /** when fuel was last removed */
  burnedFuelFor = 0;
  actiSound = "sound/items/welderactivate.ogg";
  deacSound = "sound/items/welderdeactivate.ogg";
  reagents!: Reagents;
  reagentFlags = 0;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.maxFuel, this);
    this.reagents.add(FUEL, this.maxFuel);
    this.updateIcon();
  }

  /** Open, beakers can pour into it */
  get acceptsReagents() {
    return !!(this.reagentFlags & REFILLABLE);
  }

  /** get_fuel() */
  getFuel() {
    return this.reagents.amount(FUEL);
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const base = String(initial(this.type, "iconState") ?? this.iconState);
    if (this.changeIcons) {
      const ratio = Math.ceil((this.getFuel() / this.maxFuel) * 4) * 25;
      o.push({ icon: this.icon, state: `${base}${ratio}` });
    }
    // update_torch()
    if (this.welding) o.push({ icon: this.icon, state: `${base}-on` });
    return o;
  }
  override updateIconState() {
    const base = String(initial(this.type, "itemState") ?? "welder");
    this.itemState = this.welding ? `${base}1` : base;
  }

  process() {
    if (!this.welding) {
      this.force = 3;
      this.damtype = "brute";
      this.updateIcon();
      return this.canOffProcess ? undefined : PROCESS_KILL;
    }
    // Welders left on now use up fuel, but lets not have them run out quite that fast
    this.force = 15;
    this.damtype = "fire";
    if (++this.burnedFuelFor >= WELDER_FUEL_BURN_INTERVAL) this.use(1);
    this.updateIcon();
    // This is to start fires. process() is only called if the welder is on.
    if (this.loc?.isTurf()) hotspotExpose(this.loc as Turf, 700, 5);
    return undefined;
  }

  /** attackby(): a screwdriver unsecures it for a flamethrower, and a rod starts one */
  override attackBy(I: Item, user: Mob) {
    if (I.toolBehaviour === "screwdriver") this.flamethrowerScrewdriver(user);
    else if (I.isType("/obj/item/stack/rods")) this.flamethrowerRods(I, user);
    else return super.attackBy(I, user);
    this.updateIcon();
    return true;
  }

  /** explode(): twenty plasma in a standard welder has a 4 power explosion */
  explode() {
    const T = this.getTurf();
    const plasmaAmount = this.reagents.amount("/datum/reagent/toxin/plasma");
    dynExplosion(T, plasmaAmount / 5, 0);
    this.qdel();
  }

  /** attack(): on help or disarm, it mends the dents in the robotic limb being aimed at */
  override attack(target: Mob, user: Mob): unknown {
    if (!(target instanceof Human)) return super.attack(target, user);
    const affecting = getBodypart(target, checkZone(user.zoneSelected));
    if (!affecting || affecting.status !== BODYPART_ROBOTIC || user.intent === Intent.Harm) return super.attack(target, user);
    return this.mendDents(target, user);
  }
  private async mendDents(H: Human, user: Mob) {
    if (!(await this.useTool(H, user, 0, 50, 1))) return;
    if (user === H) {
      const where = escapeHtml(getBodypart(H, checkZone(user.zoneSelected))?.name ?? "limb");
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts to fix some of the dents on ${escapeHtml(H.name)}'s ${where}.</span>`, `<span class='notice'>You start fixing some of the dents on your ${where}.</span>`);
      if (!(await user.doAfter(50, H))) return;
    }
    const { itemHealRobotic } = await import("../mobs/limbs");
    itemHealRobotic(H, user, 15, 0);
  }

  override afterAttack(O: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const other = O as Atom & { reagents?: Reagents; reagentFlags?: number; acceptsReagents?: boolean };
    if (!this.status && other.reagents && ((other.reagentFlags ?? 0) & REFILLABLE || other.acceptsReagents)) {
      this.reagents.transferTo(other.reagents, this.reagents.total);
      user.toChat(`<span class='notice'>You empty ${escapeHtml(this.name)}'s fuel tank into ${escapeHtml(O.name)}.</span>`);
      this.updateIcon();
    }
    if (!this.isOn()) return;
    this.use(1);
    const location = user.getTurf();
    if (location) hotspotExpose(location, 700, 50, true);
    if (this.getFuel() <= 0) this.lightRange = 0;
    if (O instanceof Living && O.igniteMob()) {
      messageAdmins(`${escapeHtml(user.ckey ?? user.name)} set ${escapeHtml(O.ckey ?? O.name)} on fire with ${escapeHtml(this.name)}`);
      log(LogCategory.Game, `${user.ckey ?? user.name} set ${O.ckey ?? O.name} on fire with ${this.name}`);
    }
  }

  /** attack_self(): a rigged welder goes off as it's switched on */
  override attackSelf(user: Mob) {
    if (this.reagents.has("/datum/reagent/toxin/plasma")) {
      messageAdmins(`${escapeHtml(user.ckey ?? user.name)} activated a rigged welder.`);
      this.explode();
    }
    this.switchedOn(user);
    if (this.welding) this.lightRange = this.lightIntensity;
    this.updateIcon();
  }

  /** ignition_effect(): a lit welder lights it for one unit of fuel */
  override ignitionEffect(A: Atom, user: Mob): string {
    if (!this.toolStartCheck(user, 1) || !this.use(1)) return "";
    return `<span class='notice'>${escapeHtml(user.name)} casually lights ${escapeHtml(A.name)} with ${escapeHtml(this.name)}, what a badass.</span>`;
  }

  /** use(): fuel for a job */
  override use(used = 0) {
    if (!this.isOn() || !this.checkFuel()) return false;
    if (used) this.burnedFuelFor = 0;
    if (this.getFuel() < used) return false;
    this.reagents.remove(FUEL, used);
    this.checkFuel();
    return true;
  }

  /** check_fuel(): turns it off when the fuel runs out */
  checkFuel(user: Mob | null = null) {
    if (this.getFuel() <= 0 && this.welding) {
      this.switchedOn(user);
      this.updateIcon();
      this.holder?.updateInhands();
      return false;
    }
    return true;
  }

  /** switched_on(): flips it, if it's secured and has a unit of fuel to light with */
  switchedOn(user: Mob | null) {
    if (!this.status) return void user?.toChat(`<span class='warning'>${escapeHtml(this.name)} can't be turned on while unsecured!</span>`);
    this.welding = !this.welding;
    if (this.welding) {
      if (this.getFuel() >= 1) {
        user?.toChat(`<span class='notice'>You switch ${escapeHtml(this.name)} on.</span>`);
        this.playSound(this.actiSound, 50, true);
        this.force = 15;
        this.damtype = "fire";
        this.hitsound = "sound/items/welder.ogg";
        this.updateIcon();
        SSobj.processing.add(this);
      } else {
        user?.toChat("<span class='warning'>You need more fuel!</span>");
        this.switchedOff();
      }
    } else {
      user?.toChat(`<span class='notice'>You switch ${escapeHtml(this.name)} off.</span>`);
      this.playSound(this.deacSound, 50, true);
      this.switchedOff();
    }
  }

  /** switched_off() */
  switchedOff() {
    this.welding = false;
    this.lightRange = 0;
    this.force = 3;
    this.damtype = "brute";
    this.hitsound = "swing_hit";
    this.updateIcon();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const fuel = this.getFuel();
    l.push(`It contains ${fuel} unit${fuel === 1 ? "" : "s"} of fuel out of ${this.maxFuel}.`);
    return l;
  }

  override isHot(): number {
    return this.welding ? this.heat : 0;
  }

  isOn() {
    return this.welding;
  }

  /** tool_start_check(): the usual check, then a flash for whoever's next to it */
  override toolStartCheck(user: Mob, amount = 0) {
    const ok = this.toolUseCheck(user, amount);
    if (ok && user instanceof Living && this.withinOne(user)) user.flashAct(this.lightIntensity);
    return ok;
  }

  /** tool_check_callback(): the welding flashes them again every so often as the job goes on */
  override toolCheckCallback(user: Mob, amount: number, extraChecks?: () => boolean) {
    const ok = super.toolCheckCallback(user, amount, extraChecks);
    if (ok && user instanceof Living && this.withinOne(user)) {
      if (this.progressFlashDivisor === 0) {
        user.flashAct(Math.min(this.lightIntensity, 1));
        this.progressFlashDivisor = Number(initial(this.type, "progressFlashDivisor") ?? 10);
      } else this.progressFlashDivisor--;
    }
    return ok;
  }
  private withinOne(user: Mob) {
    const a = this.getTurf();
    const b = user.getTurf();
    return !!a && !!b && a.z === b.z && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1;
  }

  /** tool_use_check(): it has to be lit, with enough fuel for the job */
  override toolUseCheck(user: Mob, amount = 0) {
    if (!this.isOn() || !this.checkFuel()) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} has to be on to complete this task!</span>`);
      return false;
    }
    if (this.getFuel() >= amount) return true;
    user.toChat("<span class='warning'>You need more welding fuel to complete this task!</span>");
    return false;
  }

  /** flamethrower_screwdriver(): only off; the industrial and emergency welders can't be opened */
  flamethrowerScrewdriver(user: Mob) {
    if (this.isType("/obj/item/weldingtool/largetank") || this.isType("/obj/item/weldingtool/mini")) return;
    if (this.welding) return void user.toChat("<span class='warning'>Turn it off first!</span>");
    this.status = !this.status;
    if (this.status) {
      user.toChat(`<span class='notice'>You resecure ${escapeHtml(this.name)} and close the fuel tank.</span>`);
      this.reagentFlags &= ~WELDER_OPENCONTAINER;
    } else {
      user.toChat(`<span class='notice'>${escapeHtml(this.name)} can now be attached, modified, and refuelled.</span>`);
      this.reagentFlags |= WELDER_OPENCONTAINER;
    }
    addFingerprint(this, user);
  }
  /** flamethrower_rods(): an unsecured welder and a rod are the start of a flamethrower */
  flamethrowerRods(I: Item, user: Mob) {
    if (this.status) return;
    const R = I as Item & { use(n: number): boolean };
    if (!R.use(1)) return void user.toChat("<span class='warning'>You need one rod to start building a flamethrower!</span>");
    const F = world.spawn<Item & { weldtool: Welder | null }>("/obj/item/flamethrower", user.loc);
    // remove_item_from_storage(): out of a bag it goes straight in, otherwise out of the user's hands
    const bag = this.loc as (Atom & { removeFromStorage?(item: Item, user: Mob): void }) | null;
    if (bag?.removeFromStorage) {
      bag.removeFromStorage(this, user);
      this.forceMove(F);
    } else user.transferItemTo(this, F);
    F.weldtool = this;
    addFingerprint(this, user);
    user.toChat("<span class='notice'>You add a rod to a welder, starting to build a flamethrower.</span>");
    user.putInHands(F);
  }
}

/** /obj/item/weldingtool/largetank/cyborg: switched off when the module is put away */
export class CyborgWelder extends Welder {
  override type = "/obj/item/weldingtool/largetank/cyborg";
  override cyborgUnequip(user: Mob) {
    if (!this.isOn()) return;
    this.switchedOn(user);
  }
}

/** /obj/item/weldingtool/abductor: whatever fuel it uses, it never runs out */
export class AbductorWelder extends Welder {
  override type = "/obj/item/weldingtool/abductor";
  override process() {
    if (this.getFuel() <= this.maxFuel) this.reagents.add(FUEL, 1);
    return super.process();
  }
}

/** /obj/item/weldingtool/experimental: makes a unit of its own fuel every second, even off */
export class ExperimentalWelder extends Welder {
  override type = "/obj/item/weldingtool/experimental";
  nextrefueltick = 0;
  override process() {
    const r = super.process();
    if (this.getFuel() < this.maxFuel && this.nextrefueltick < world.time) {
      this.nextrefueltick = world.time + 10;
      this.reagents.add(FUEL, 1);
    }
    return r;
  }
}

/** /datum/action/item_action/toggle_light */
class ToggleLightAction extends ItemAction {
  override name = "Toggle Light";
}

/** /obj/item/flashlight (devices/flashlight.dm): click to switch on; on help, shine it in someone's eyes or mouth */
export class Flashlight extends Item {
  override type = "/obj/item/flashlight";
  on = false;
  /** range of light when on */
  brightnessOn = 4;
  /** strength of the light when on */
  flashlightPower = 1;
  /** actions_types: the toggle button, which flares and eyelights don't have */
  protected readonly hasToggleAction: boolean = true;
  private toggleAction: ItemAction | null = null;

  /** Initialize(): already lit if it's mapped with its -on sprite, or on = TRUE (desk lamps) */
  override initialize() {
    super.initialize();
    if (this.iconState === `${initial(this.type, "iconState")}-on`) this.on = true;
    if (this.hasToggleAction) this.toggleAction = new ToggleLightAction(this);
    this.updateBrightness();
  }
  override destroy() {
    this.toggleAction?.qdel();
    this.toggleAction = null;
    super.destroy();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    // item_action_slot_check(): not in a bag or round the ankles
    if (slot !== "in_backpack" && slot !== "legcuffed") this.toggleAction?.grant(user);
  }
  override dropped(user: Mob) {
    this.toggleAction?.remove(user);
    super.dropped(user);
  }
  /** ui_action_click() */
  uiActionClick(user: Mob) {
    this.attackSelf(user);
  }

  /** update_brightness() */
  updateBrightness(_user: Mob | null = null) {
    const base = String(initial(this.type, "iconState") ?? "");
    if (this.on) {
      this.iconState = `${base}-on`;
      this.lightRange = this.brightnessOn;
      if (this.flashlightPower) this.lightPower = this.flashlightPower;
    } else {
      this.iconState = base;
      this.lightRange = 0;
    }
    this.changed();
  }
  override attackSelf(user: Mob): unknown {
    this.on = !this.on;
    this.updateBrightness(user);
    this.toggleAction?.updateButtonIcon();
    return true;
  }

  override attack(M: Mob, user: Mob) {
    addFingerprint(this, user);
    if (!(M instanceof Carbon) || !this.on || (user.zoneSelected !== "eyes" && user.zoneSelected !== "mouth")) return super.attack(M, user);
    // too dumb to use flashlight properly: just hit them in the head
    if (user instanceof Living && (user.hasTrait(Trait.Clumsy) || user.hasTrait(Trait.Dumb)) && prob(50)) return super.attack(M, user);
    if (!user.isAdvancedToolUser()) return user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
    if (M instanceof Human && !M.getBodypart("head")) return user.toChat(`<span class='warning'>${escapeHtml(M.name)} doesn't have a head!</span>`);
    if (this.flashlightPower < 1) return user.toChat(`<span class='warning'>The ${escapeHtml(this.name)} isn't bright enough to see anything!</span> `);
    if (user.zoneSelected === "eyes") this.lookInEyes(M, user);
    else this.lookInMouth(M, user);
  }

  private lookInEyes(M: Carbon, user: Mob) {
    const covered = M instanceof Human ? M.isEyesCovered() : null;
    if (covered) {
      const S = (M as Carbon & { slots?: Record<string, Item | null> }).slots;
      const what = covered === S?.head ? "helmet" : covered === S?.wear_mask ? "mask" : "glasses";
      return user.toChat(`<span class='warning'>You're going to need to remove that ${what} first!</span>`);
    }
    if (!M.getOrganSlot("eye_sight")) return user.toChat(`<span class='warning'>${escapeHtml(M.name)} doesn't have any eyes!</span>`);
    // they're using it on themselves
    if (M === user) {
      if (M.flashAct(1, false, false, true)) M.visibleMessage(`${escapeHtml(M.name)} directs ${escapeHtml(this.name)} to ${pTheir(M)} eyes.`, "<span class='notice'>You wave the light in front of your eyes! Trippy!</span>");
      else M.visibleMessage(`${escapeHtml(M.name)} directs ${escapeHtml(this.name)} to ${pTheir(M)} eyes.`, "<span class='notice'>You wave the light in front of your eyes.</span>");
      return;
    }
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} directs ${escapeHtml(this.name)} to ${escapeHtml(M.name)}'s eyes.</span>`, `<span class='danger'>You direct ${escapeHtml(this.name)} to ${escapeHtml(M.name)}'s eyes.</span>`);
    // mob is dead or fully blind
    if (M.stat === Stat.Dead || M.hasTrait(Trait.Blind) || !M.flashAct(1, false, false, true)) user.toChat(`<span class='warning'>${escapeHtml(M.name)}'s pupils don't react to the light!</span>`);
    else if (M instanceof Human && M.hasMutation(XRAY)) user.toChat(`<span class='danger'>${escapeHtml(M.name)}'s pupils give an eerie glow!</span>`);
    else user.toChat(`<span class='notice'>${escapeHtml(M.name)}'s pupils narrow.</span>`);
  }

  private lookInMouth(M: Carbon, user: Mob) {
    if (M.isMouthCovered()) {
      const head = (M as Carbon & { slots?: Record<string, Item | null> }).slots?.head;
      return user.toChat(`<span class='warning'>You're going to need to remove that ${head && head.flagsCover & HEADCOVERSMOUTH ? "helmet" : "mask"} first!</span>`);
    }
    const their = pTheir(M);
    const mouthOrgans = (M instanceof Human ? M.internalOrgans() : []).filter((O) => O.zone === "mouth");
    let organList = "";
    mouthOrgans.forEach((O, i) => {
      if (i > 0) organList += i === mouthOrgans.length - 1 ? ", and " : ", ";
      organList += (O as Item & { gender?: string }).gender === "plural" ? escapeHtml(O.name) : `${/^[aeiou]/i.test(O.name) ? "an" : "a"} ${escapeHtml(O.name)}`;
    });
    const organCount = mouthOrgans.length;
    // the dental implants' buttons
    const pillCount = M.actions.filter((A: { id: string }) => A.id.startsWith("pill_")).length;
    if (M === user) {
      let canUseMirror = false;
      if (user.loc?.isTurf()) {
        const mirror = user.loc.contents.find((c) => c.isType("/obj/structure/mirror"));
        if (mirror) {
          if (user.dir === NORTH) canUseMirror = mirror.pixelY > 0;
          else if (user.dir === SOUTH) canUseMirror = mirror.pixelY < 0;
          else if (user.dir === EAST) canUseMirror = mirror.pixelX > 0;
          else if (user.dir === WEST) canUseMirror = mirror.pixelX < 0;
        }
      }
      M.visibleMessage(`${escapeHtml(M.name)} directs ${escapeHtml(this.name)} to ${their} mouth.`, `<span class='notice'>You point ${escapeHtml(this.name)} into your mouth.</span>`);
      if (!canUseMirror) return user.toChat("<span class='notice'>You can't see anything without a mirror.</span>");
      user.toChat(organCount ? `<span class='notice'>Inside your mouth ${organCount > 1 ? "are" : "is"} ${organList}.</span>` : "<span class='notice'>There's nothing inside your mouth.</span>");
      if (pillCount) user.toChat(`<span class='notice'>You have ${pillCount} implanted pill${pillCount > 1 ? "s" : ""}.</span>`);
      return;
    }
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} directs ${escapeHtml(this.name)} to ${escapeHtml(M.name)}'s mouth.</span>`, `<span class='notice'>You direct ${escapeHtml(this.name)} to ${escapeHtml(M.name)}'s mouth.</span>`);
    user.toChat(organCount ? `<span class='notice'>Inside ${their} mouth ${organCount > 1 ? "are" : "is"} ${organList}.</span>` : `<span class='notice'>${escapeHtml(M.name)} doesn't have any organs in ${their} mouth.</span>`);
    if (pillCount) user.toChat(`<span class='notice'>${escapeHtml(M.name)} has ${pillCount} pill${pillCount > 1 ? "s" : ""} implanted in ${their} teeth.</span>`);
  }
}
/** HEADCOVERSMOUTH */
const HEADCOVERSMOUTH = 1 << 4;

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

/** trash.dm's coal: burnt, it's a diamond */
class Coal extends Trash {
  override type = "/obj/item/trash/coal";
  override burn() {
    this.visibleMessage(`${escapeHtml(this.name)} fuses into a diamond! Someone wasn't so naughty after all...`);
    world.spawn("/obj/item/stack/ore/diamond", this.loc);
    this.qdel();
  }
}

/** mineral.dm's plasma sheets: lit, they turn into burning gas */
class PlasmaSheet extends Stack {
  override type = "/obj/item/stack/sheet/mineral/plasma";
  override attackBy(W: Item, user: Mob) {
    // If the temperature of the object is over 300, then ignite
    if (W.isHot() > 300) {
      const T = this.getTurf();
      messageAdmins(`Plasma sheets ignited by ${escapeHtml(user.ckey ?? user.name)} in ${T?.x},${T?.y},${T?.z}`);
      log(LogCategory.Game, `Plasma sheets ignited by ${user.ckey}/${user.name} in ${T?.area.name} (${T?.x},${T?.y},${T?.z})`);
      this.fireAct(W.isHot(), 0);
      return true;
    }
    return super.attackBy(W, user);
  }
  override fireAct(exposedTemperature: number, _exposedVolume: number) {
    atmosSpawnAir(this, `plasma=${this.amount * 10};TEMP=${exposedTemperature}`);
    this.qdel();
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
registerType("/obj/item/weldingtool/largetank/cyborg", CyborgWelder);
registerType("/obj/item/weldingtool/abductor", AbductorWelder);
registerType("/obj/item/weldingtool/experimental", ExperimentalWelder);
registerType("/obj/item/flashlight", Flashlight);
registerType("/obj/item/shard", Shard);
registerType("/obj/item/trash", Trash);
registerType("/obj/item/trash/coal", Coal);
registerType("/obj/item/stack/sheet/mineral/plasma", PlasmaSheet);
void [WEIGHT_CLASS_SMALL, WEIGHT_CLASS_NORMAL, WEIGHT_CLASS_BULKY, prob];
