// Chameleon gear (modules/clothing/chameleon.dm). Every chameleon item has a change action that can make it look like
// any other item of its kind; holding or wearing one also gives the outfit action, which dresses every chameleon item
// on you as a job's outfit at once. An EMP scrambles the look every second for half a minute, and the broken ones
// never stop. The drone's holographic hat can turn into a mask and back, or pick a random look
import { Mask } from "./clothing_speech";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat, NODROP } from "../../engine/mob";
import { Item, onItemInitialize } from "../../engine/item";
import { isSubtype, resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { SSprocessing } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Action, ActionCheck } from "../action";
import { Clothing, IdCard } from "./items";
import { Pda } from "./pda";
import { Belt } from "./storage";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Drone, DroneSlot } from "../mobs/drone";
import { JOBS, outfitPath, type Job } from "../jobs";
import { prompts } from "../input";
import { pick } from "../util";
import { addGpsComponent } from "../components/gps";

const EMP_RANDOMISE_TIME = 300;
/** ABSTRACT in item_flags */
const ABSTRACT = 1 << 1;

/** /datum/action/item_action: what every item action checks, and the item it's drawn as */
abstract class ChameleonItemAction extends Action {
  override checkFlags: number = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Lying | ActionCheck.Conscious;
  constructor(readonly target: Item) {
    super();
    this.iconIcon = target.icon;
    this.buttonIconState = target.iconState;
  }
}

/** mob.chameleon_item_actions */
const chameleonItemActions = new WeakMap<Mob, Set<ChameleonChange>>();

/** /datum/action/item_action/chameleon/change */
export class ChameleonChange extends ChameleonItemAction {
  override name = "Chameleon Change";
  /** chameleon_blacklist: a typecache */
  readonly chameleonBlacklist = new Set<string>();
  /** chameleon_list: "name (icon_state)" to the type */
  readonly chameleonList = new Map<string, string>();
  chameleonType: string | null = null;
  chameleonName = "Item";
  /** emp_timer */
  empTimer = 0;
  private processing = false;

  /** Grant(): the first one a mob gets brings the outfit action with it */
  override grant(M: Mob | null) {
    if (M && this.owner !== M) {
      const list = chameleonItemActions.get(M);
      if (!list) {
        chameleonItemActions.set(M, new Set([this]));
        new ChameleonOutfit().grant(M);
      } else list.add(this);
    }
    super.grant(M);
  }

  /** Remove(): the last one going takes the outfit action away */
  override remove(M: Mob | null) {
    if (M && M === this.owner) {
      const list = chameleonItemActions.get(M);
      list?.delete(this);
      if (!list?.size) {
        chameleonItemActions.delete(M);
        ChameleonOutfit.of(M)?.qdel();
      }
    }
    super.remove(M);
  }

  /** initialize_disguises(): every item of its kind with a sprite, but not itself, its subtypes or the blacklist */
  initializeDisguises() {
    this.name = `Change ${this.chameleonName} Appearance`;
    this.chameleonBlacklist.add(this.target.type);
    for (const p of subtypesOf(this.target.type)) this.chameleonBlacklist.add(p);
    if (!this.chameleonType) return;
    for (const V of [this.chameleonType, ...subtypesOf(this.chameleonType)]) {
      if (!isSubtype(V, "/obj/item")) continue;
      const I = resolvedVars(V);
      if (this.chameleonBlacklist.has(V) || Number(I.itemFlags ?? 0) & ABSTRACT || !I.iconState) continue;
      this.chameleonList.set(`${I.name} (${I.iconState})`, V);
    }
  }

  /** select_look() */
  async selectLook(user: Mob) {
    const pickedName = await prompts.choose(user, `Chameleon ${this.chameleonName}: Select ${this.chameleonName} to change into`, [...this.chameleonList.keys()]);
    if (!pickedName) return;
    const pickedItem = this.chameleonList.get(pickedName);
    if (!pickedItem) return;
    this.updateLook(user, pickedItem);
  }

  /** random_look(): with a user the item is in use and its icons need updating; without, it's being set up */
  randomLook(user: Mob | null) {
    const pickedName = pick([...this.chameleonList.keys()]);
    const picked = this.chameleonList.get(pickedName)!;
    if (user) this.updateLook(user, picked);
    else this.updateItem(picked);
  }

  /** update_look() */
  updateLook(user: Mob, pickedItem: string) {
    if (user instanceof Living) {
      if (user.stat !== Stat.Conscious) return;
      this.updateItem(pickedItem);
      this.target.updateSlotIcon();
    }
    this.updateButtonIcon();
  }

  /** update_item(): the picked type's name, description and sprites */
  updateItem(pickedItem: string) {
    const v = resolvedVars(pickedItem);
    const target = this.target;
    target.name = String(v.name ?? "");
    target.desc = (v.desc as string | null) ?? null;
    target.iconState = String(v.iconState ?? "");
    target.itemState = (v.itemState as string | null) ?? null;
    if (target instanceof Clothing) target.itemColor = (v.itemColor as string | null) ?? null;
    if (target instanceof Clothing && isSubtype(pickedItem, "/obj/item/clothing")) target.flagsCover = Number(v.flagsCover ?? 0);
    target.icon = String(v.icon ?? "");
    target.updateIcon();
  }

  /** UpdateButtonIcon(): drawn as the item's current look */
  override updateButtonIcon() {
    this.iconIcon = this.target.icon;
    this.buttonIconState = this.target.iconState;
    super.updateButtonIcon();
  }

  override trigger(): boolean {
    if (!this.isAvailable()) return false;
    if (this.owner) void this.selectLook(this.owner);
    return true;
  }

  /** emp_randomise() */
  empRandomise(amount = EMP_RANDOMISE_TIME) {
    if (!this.processing) {
      this.processing = true;
      SSprocessing.processing.add(this);
    }
    this.randomLook(this.owner);
    const newValue = world.time + amount;
    if (newValue > this.empTimer) this.empTimer = newValue;
  }

  process() {
    // Destroy(): the item's actions go with it
    if (this.target.destroyed) {
      this.qdel();
      return PROCESS_KILL;
    }
    if (world.time > this.empTimer) {
      this.processing = false;
      return PROCESS_KILL;
    }
    this.randomLook(this.owner);
  }

  /** apply_job_data() */
  applyJobData(_job: Job | null) {}

  override destroy() {
    SSprocessing.processing.delete(this);
    super.destroy();
  }
}

/** /datum/action/item_action/chameleon/change/id: the agent card takes the copied card's look and label */
class ChameleonChangeId extends ChameleonChange {
  override updateItem(pickedItem: string) {
    super.updateItem(pickedItem);
    const agentCard = this.target;
    if (!(agentCard instanceof IdCard)) return;
    const copied = resolvedVars(pickedItem);
    if (isSubtype(pickedItem, "/obj/item/card/id")) {
      agentCard.usesOverlays = Boolean(copied.usesOverlays ?? true);
      agentCard.idTypeName = String(copied.idTypeName ?? "identification card");
    } else {
      agentCard.usesOverlays = false;
      agentCard.idTypeName = String(copied.name ?? "");
    }
    agentCard.updateLabel();
  }
  override applyJobData(job: Job | null) {
    super.applyJobData(job);
    const agentCard = this.target;
    if (agentCard instanceof IdCard && job) agentCard.assignment = job.title;
  }
}

/** /datum/action/item_action/chameleon/change/pda */
class ChameleonChangePda extends ChameleonChange {
  override updateItem(pickedItem: string) {
    super.updateItem(pickedItem);
    const agentPda = this.target;
    if (agentPda instanceof Pda) {
      agentPda.updateLabel();
      agentPda.updateIcon();
    }
  }
  override applyJobData(job: Job | null) {
    super.applyJobData(job);
    const agentPda = this.target;
    if (agentPda instanceof Pda && job) agentPda.ownjob = job.title;
  }
}

/** The outfit vars a job outfit's get_chameleon_disguise_info() lists */
const DISGUISE_SLOTS = ["uniform", "suit", "back", "belt", "gloves", "shoes", "head", "mask", "neck", "ears", "glasses", "id", "lPocket", "rPocket", "suitStore", "rHand", "lHand"] as const;

/** /datum/outfit/job/get_chameleon_disguise_info(): every item it's made of, its three bags in place of the plain backpack */
function chameleonDisguiseInfo(outfit: string): string[] {
  const v = resolvedVars(outfit);
  const types = DISGUISE_SLOTS.map((k) => outfitPath(v[k]));
  const extras = v.chameleonExtras;
  if (Array.isArray(extras)) types.push(...extras.map(outfitPath));
  else types.push(outfitPath(extras));
  const out = types.filter((t): t is string => !!t);
  const plainBackpack = out.indexOf("/obj/item/storage/backpack");
  if (plainBackpack >= 0) out.splice(plainBackpack, 1);
  for (const k of ["backpack", "satchel", "duffelbag"]) {
    const bag = outfitPath(v[k]);
    if (bag) out.push(bag);
  }
  return out;
}

/** initialize_outfits(): every job outfit an admin could equip, by name */
let standardOutfitOptions: Map<string, string> | null = null;
function outfitOptions(): Map<string, string> {
  if (!standardOutfitOptions) {
    const options: [string, string][] = [];
    for (const path of subtypesOf("/datum/outfit/job")) {
      const O = resolvedVars(path);
      if (O.canBeAdminEquipped ?? true) options.push([String(O.name ?? "Naked"), path]);
    }
    options.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    standardOutfitOptions = new Map(options);
  }
  return standardOutfitOptions;
}

/** /datum/action/chameleon_outfit */
class ChameleonOutfit extends Action {
  override name = "Select Chameleon Outfit";
  override buttonIconState = "chameleon_outfit";
  private static readonly byOwner = new WeakMap<Mob, ChameleonOutfit>();
  static of(M: Mob) {
    return ChameleonOutfit.byOwner.get(M) ?? null;
  }
  override grant(M: Mob | null) {
    super.grant(M);
    if (M) ChameleonOutfit.byOwner.set(M, this);
  }
  override remove(M: Mob | null) {
    if (M && ChameleonOutfit.byOwner.get(M) === this) ChameleonOutfit.byOwner.delete(M);
    super.remove(M);
  }
  override trigger(): boolean {
    if (this.owner) void this.selectOutfit(this.owner);
    return true;
  }

  /** select_outfit() */
  async selectOutfit(user: Mob): Promise<boolean> {
    if (!this.isAvailable()) return false;
    const options = outfitOptions();
    const selected = await prompts.choose(user, "Chameleon Outfit: Select outfit to change into", [...options.keys()]);
    if (!this.isAvailable() || this.destroyed || user.destroyed) return false;
    const outfitType = selected ? options.get(selected) : null;
    if (!outfitType) return false;
    const outfitTypes = chameleonDisguiseInfo(outfitType);
    const O = resolvedVars(outfitType);
    const jobtype = outfitPath(O.jobtype);
    const jobDatum = [...JOBS.values()].find((j) => j.path === jobtype) ?? null;

    for (const A of chameleonItemActions.get(user) ?? []) {
      const listed = new Set(A.chameleonList.values());
      const T = outfitTypes.find((t) => listed.has(t));
      if (!T) continue;
      A.applyJobData(jobDatum);
      A.updateLook(user, T);
      outfitTypes.splice(outfitTypes.indexOf(T), 1);
    }

    // hardsuit helmets/suit hoods
    const suit = outfitPath(O.suit);
    if (O.toggleHelmet && suit && (isSubtype(suit, "/obj/item/clothing/suit/space/hardsuit") || isSubtype(suit, "/obj/item/clothing/suit/hooded")) && user instanceof Human) {
      // make sure they are actually wearing the suit, not just holding it, and that they have a chameleon hat
      const H = user;
      if (H.slots.wear_suit?.isType("/obj/item/clothing/suit/chameleon") && H.slots.head?.isType("/obj/item/clothing/head/chameleon")) {
        const sv = resolvedVars(suit);
        const helmetType = isSubtype(suit, "/obj/item/clothing/suit/space/hardsuit") ? outfitPath(sv.helmettype) : outfitPath(sv.hoodtype);
        const hat = H.slots.head;
        if (helmetType && typeExists(helmetType)) chameleonActionOf(hat)?.updateLook(user, helmetType);
      }
    }
    return true;
  }
}

/** Each chameleon item's change action */
const chameleonActions = new WeakMap<Item, ChameleonChange>();
export function chameleonActionOf(I: Item | null | undefined): ChameleonChange | null {
  return I ? (chameleonActions.get(I) ?? null) : null;
}

/** Each chameleon item, its kind and its blacklist (only_root_path: just those exact types) */
interface ChameleonKind {
  readonly path: string;
  readonly chameleonType: string;
  readonly chameleonName: string;
  readonly blacklist?: readonly string[];
  readonly action?: new (target: Item) => ChameleonChange;
  /** emp_act() scrambles it */
  readonly empable: boolean;
}
const KINDS: readonly ChameleonKind[] = [
  { path: "/obj/item/clothing/under/chameleon", chameleonType: "/obj/item/clothing/under", chameleonName: "Jumpsuit", blacklist: ["/obj/item/clothing/under", "/obj/item/clothing/under/color", "/obj/item/clothing/under/rank", "/obj/item/clothing/under/changeling"], empable: true },
  { path: "/obj/item/clothing/suit/chameleon", chameleonType: "/obj/item/clothing/suit", chameleonName: "Suit", blacklist: ["/obj/item/clothing/suit/armor/abductor", "/obj/item/clothing/suit/changeling"], empable: true },
  { path: "/obj/item/clothing/glasses/chameleon", chameleonType: "/obj/item/clothing/glasses", chameleonName: "Glasses", blacklist: ["/obj/item/clothing/glasses/changeling"], empable: true },
  { path: "/obj/item/clothing/gloves/chameleon", chameleonType: "/obj/item/clothing/gloves", chameleonName: "Gloves", blacklist: ["/obj/item/clothing/gloves", "/obj/item/clothing/gloves/color", "/obj/item/clothing/gloves/changeling"], empable: true },
  { path: "/obj/item/clothing/head/chameleon", chameleonType: "/obj/item/clothing/head", chameleonName: "Hat", blacklist: ["/obj/item/clothing/head/changeling"], empable: true },
  { path: "/obj/item/clothing/mask/chameleon", chameleonType: "/obj/item/clothing/mask", chameleonName: "Mask", blacklist: ["/obj/item/clothing/mask/changeling"], empable: true },
  { path: "/obj/item/clothing/shoes/chameleon", chameleonType: "/obj/item/clothing/shoes", chameleonName: "Shoes", blacklist: ["/obj/item/clothing/shoes/changeling"], empable: true },
  { path: "/obj/item/storage/backpack/chameleon", chameleonType: "/obj/item/storage/backpack", chameleonName: "Backpack", empable: true },
  { path: "/obj/item/storage/belt/chameleon", chameleonType: "/obj/item/storage/belt", chameleonName: "Belt", empable: true },
  { path: "/obj/item/radio/headset/chameleon", chameleonType: "/obj/item/radio/headset", chameleonName: "Headset", empable: true },
  { path: "/obj/item/pda/chameleon", chameleonType: "/obj/item/pda", chameleonName: "PDA", blacklist: ["/obj/item/pda/heads", "/obj/item/pda/ai", "/obj/item/pda/ai/pai"], action: ChameleonChangePda, empable: true },
  { path: "/obj/item/stamp/chameleon", chameleonType: "/obj/item/stamp", chameleonName: "Stamp", empable: false },
  // Yes this code is the same as normal chameleon glasses, but we don't have multiple inheritance, okay?
  { path: "/obj/item/clothing/glasses/hud/security/chameleon", chameleonType: "/obj/item/clothing/glasses", chameleonName: "Glasses", blacklist: ["/obj/item/clothing/glasses/changeling"], empable: true },
  { path: "/obj/item/card/id/syndicate", chameleonType: "/obj/item/card/id", chameleonName: "ID Card", action: ChameleonChangeId, empable: false },
];

/** The /broken subtypes: emp_randomise(INFINITY) from the start */
const BROKEN = [
  "/obj/item/clothing/under/chameleon/broken",
  "/obj/item/clothing/suit/chameleon/broken",
  "/obj/item/clothing/glasses/chameleon/broken",
  "/obj/item/clothing/gloves/chameleon/broken",
  "/obj/item/clothing/head/chameleon/broken",
  "/obj/item/clothing/mask/chameleon/broken",
  "/obj/item/clothing/shoes/chameleon/noslip/broken",
  "/obj/item/storage/backpack/chameleon/broken",
  "/obj/item/storage/belt/chameleon/broken",
  "/obj/item/radio/headset/chameleon/broken",
  "/obj/item/pda/chameleon/broken",
  "/obj/item/stamp/chameleon/broken",
];

/** Initialize(): the change action made and its disguises listed */
function setUpChameleon(I: Item): ChameleonChange | null {
  const kind = KINDS.find((k) => I.isType(k.path));
  if (!kind) return null;
  const A = new (kind.action ?? ChameleonChange)(I);
  A.chameleonType = kind.chameleonType;
  A.chameleonName = kind.chameleonName;
  for (const b of kind.blacklist ?? []) A.chameleonBlacklist.add(b);
  A.initializeDisguises();
  chameleonActions.set(I, A);
  if (BROKEN.includes(I.type)) A.empRandomise(Infinity);
  return A;
}

/** Every item action the item has: the change action, and the drone's two */
const itemActions = new WeakMap<Item, Action[]>();
function addItemAction(I: Item, A: Action) {
  const list = itemActions.get(I) ?? [];
  list.push(A);
  itemActions.set(I, list);
}

onItemInitialize((I) => {
  const A = setUpChameleon(I);
  if (A) addItemAction(I, A);
});

// item/equipped(): the buttons, unless it went into a bag or round the ankles. item/dropped(): taken away
world.events.on("itemEquipped", (I: Item, user: Mob, slot: string) => {
  if (slot === "in_backpack" || slot === "legcuffed") return;
  for (const A of itemActions.get(I) ?? []) A.grant(user);
});
world.events.on("itemUnequipped", (I: Item, user: Mob) => {
  for (const A of itemActions.get(I) ?? []) A.remove(user);
});

// emp_act(): the look scrambles for a while
world.events.on("empAct", (I: unknown) => {
  if (!(I instanceof Item)) return;
  const kind = KINDS.find((k) => I.isType(k.path));
  if (kind?.empable) chameleonActionOf(I)?.empRandomise();
});

/** /obj/item/clothing/mask/chameleon: the voice changer speaks with the ID's name */
class ChameleonMask extends Mask {
  override type = "/obj/item/clothing/mask/chameleon";
  vchange = 1;
  override attackSelf(user: Mob) {
    this.vchange = this.vchange ? 0 : 1;
    user.toChat(`<span class='notice'>The voice changer is now ${this.vchange ? "on" : "off"}!</span>`);
  }
}

/** /obj/item/clothing/mask/chameleon/gps: the lavaland syndicate's comms agent can be tracked */
class ChameleonGpsMask extends ChameleonMask {
  override type = "/obj/item/clothing/mask/chameleon/gps";
  override initialize() {
    super.initialize();
    addGpsComponent(this, "Encrypted Signal");
  }
}

/** /obj/item/storage/belt/chameleon: ComponentInitialize() makes its storage silent */
class ChameleonBelt extends Belt {
  override type = "/obj/item/storage/belt/chameleon";
  override initialize() {
    super.initialize();
    this.silentStorage = true;
  }
}

/** /datum/action/item_action/chameleon/drone/randomise */
class DroneRandomise extends ChameleonItemAction {
  override name = "Randomise Headgear";
  override trigger(): boolean {
    if (!this.isAvailable()) return false;
    // Damn our lack of abstract interfeces
    chameleonActionOf(this.target)?.randomLook(this.owner);
    return true;
  }
  override updateButtonIcon() {
    this.iconIcon = "icons/mob/actions/actions_items";
    this.buttonIconState = "random";
    super.updateButtonIcon();
  }
}

/** /datum/action/item_action/chameleon/drone/togglehatmask */
class DroneToggleHatmask extends ChameleonItemAction {
  override name = "Toggle Headgear Mode";
  override updateButtonIcon() {
    this.iconIcon = "icons/mob/actions/actions_silicon";
    if (this.target.isType("/obj/item/clothing/head/chameleon/drone")) this.buttonIconState = "drone_camogear_helm";
    if (this.target.isType("/obj/item/clothing/mask/chameleon/drone")) this.buttonIconState = "drone_camogear_mask";
    super.updateButtonIcon();
  }
  override trigger(): boolean {
    if (!this.isAvailable()) return false;
    // No point making the code more complicated if no non-drone is ever going to use one of these
    const D = this.owner;
    if (!(D instanceof Drone)) return false;
    const oldHeadgear = this.target;
    let newHeadgear: Item | null = null;
    if (oldHeadgear.isType("/obj/item/clothing/head/chameleon/drone")) newHeadgear = world.spawn<Item>("/obj/item/clothing/mask/chameleon/drone", null);
    else if (oldHeadgear.isType("/obj/item/clothing/mask/chameleon/drone")) newHeadgear = world.spawn<Item>("/obj/item/clothing/head/chameleon/drone", null);
    else D.toChat("<span class='warning'>You shouldn't be able to toggle a camogear helmetmask if you're not wearing it</span>");
    if (newHeadgear) {
      // Force drop the item in the headslot, even though it has TRAIT_NODROP
      D.dropItemToGround(oldHeadgear);
      oldHeadgear.qdel();
      D.equipToSlot(newHeadgear, DroneSlot.Head, true);
    }
    return true;
  }
}

/** The drone's holographic hat: part of the drone, undroppable, no protection, a random look, and its two buttons */
function setUpDroneCamogear(I: Item) {
  I.itemFlags |= NODROP;
  chameleonActionOf(I)?.randomLook(null);
  const toggle = new DroneToggleHatmask(I);
  toggle.updateButtonIcon();
  addItemAction(I, toggle);
  const randomise = new DroneRandomise(I);
  randomise.updateButtonIcon();
  addItemAction(I, randomise);
}

/** /obj/item/clothing/head/chameleon/drone */
class DroneCamogear extends Clothing {
  override type = "/obj/item/clothing/head/chameleon/drone";
  override initialize() {
    super.initialize();
    setUpDroneCamogear(this);
  }
}

/** /obj/item/clothing/mask/chameleon/drone: can drones use the voice changer part? Let's not find out */
class DroneCamomask extends ChameleonMask {
  override type = "/obj/item/clothing/mask/chameleon/drone";
  override vchange = 0;
  override initialize() {
    super.initialize();
    setUpDroneCamogear(this);
  }
  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>${e(this.name)} does not have a voice changer.</span>`);
  }
}

registerType("/obj/item/clothing/mask/chameleon", ChameleonMask);
registerType("/obj/item/clothing/mask/chameleon/gps", ChameleonGpsMask);
registerType("/obj/item/storage/belt/chameleon", ChameleonBelt);
registerType("/obj/item/clothing/head/chameleon/drone", DroneCamogear);
registerType("/obj/item/clothing/mask/chameleon/drone", DroneCamomask);
