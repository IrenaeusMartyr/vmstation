// Jumpsuits, their accessories, caps and helmet lights:
//  - clothing/under/_under.dm + clothing.dm: alt-click to wear a jumpsuit casually (rolled down), pick a suit sensor
//    mode, mend shorted sensors with cable, pin an accessory on and alt-click to take it off
//  - clothing/under/accessories.dm: medals (pin them on someone with a commendation), armbands, the lawyer's badge,
//    waistcoats, talismans; an accessory adds its armour to the jumpsuit and shows on it
//  - head/soft_caps.dm: alt-click a cap to flip it backwards
//  - head/helmet.dm: security helmets take a seclite, screwdriver to take it off, toggled from the helmet
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { FlagsInv, type Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import type { ArmorType } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { resolvedVars, initial } from "../../engine/typetree";
import { NO_FEMALE_UNIFORM, FEMALE_UNIFORM_FULL, FEMALE_UNIFORM_TOP } from "./clothing_defines";
import { world } from "../../engine/world";
import { Clothing, Flashlight } from "./items";
import { Human } from "../mobs/human";
import { SpeciesTrait } from "../mobs/species_defines";
import { Living } from "../mobs/living";
import { addMoodEvent } from "../mood";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { prompts } from "../input";

const e = escapeHtml;
const HEAD = 1 << 0;
const CHEST = 1 << 1;
const GROIN = 1 << 2;
// has_sensor
const BROKEN_SENSORS = -1;
const NO_SENSORS = 0;
const LOCKED_SENSORS = 2;
// adjusted
const NORMAL_STYLE = 0;
const ALT_STYLE = 1;
const DIGITIGRADE_STYLE = 2;
const SENSOR_MODES = ["Off", "Binary vitals", "Exact vitals", "Tracking beacon"];
const SENSOR_MESSAGES = ["You disable your suit's remote sensing equipment.", "Your suit will now only report whether you are alive or dead.", "Your suit will now only report your exact vital lifesigns.", "Your suit will now report your exact vital lifesigns as well as your coordinate position."];

/** GLOB.commendations: the medals handed out this round, for the round end report */
export const commendations: string[] = [];

function addArmor(into: Clothing, from: Clothing, sign: 1 | -1) {
  if (!from.armor) return;
  const a = { ...(into.armor ?? {}) } as Record<ArmorType, number>;
  for (const [k, v] of Object.entries(from.armor) as [ArmorType, number][]) a[k] = (a[k] ?? 0) + sign * v;
  into.armor = a;
}

export class Under extends Clothing {
  override type = "/obj/item/clothing/under";
  canAdjust = true;
  adjusted = NORMAL_STYLE;
  /** fitted: for use in alternate clothing styles for women */
  fitted = FEMALE_UNIFORM_FULL;
  /** mutantrace_variation: has a digitigrade-legged version */
  mutantraceVariation = false;
  altCoversChest = false;
  freshlyLaundered = false;
  dodgyColours = false;
  randomSensor = true;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.canAdjust = v.canAdjust !== false && v.canAdjust !== 0;
    this.altCoversChest = !!v.altCoversChest;
    this.randomSensor = v.randomSensor !== false && v.randomSensor !== 0;
    this.hasSensor = Number(v.hasSensor ?? 1);
    // Sensor modes favour the higher levels, except tracking
    if (this.randomSensor && this.hasSensor > NO_SENSORS) this.sensorMode = pick([0, 1, 1, 2, 2, 2, 3, 3]);
    else if (this.hasSensor <= NO_SENSORS) this.sensorMode = 0;
  }
  accessory(): Accessory | null {
    return this.attachedAccessory instanceof Accessory ? this.attachedAccessory : null;
  }
  /** The worn sprite: item_color, _d when rolled down */
  uniformState(base: string) {
    if (this.adjusted === ALT_STYLE) return `${base}_d`;
    if (this.adjusted === DIGITIGRADE_STYLE) return `${base}_l`;
    return base;
  }
  /** worn_overlays(): the accessory on top */
  override wornOverlays(layer = 0): Overlay[] {
    const o = super.wornOverlays(layer);
    const a = this.accessory();
    if (!a) return o;
    return [...o, { icon: "icons/mob/accessories", state: a.itemColor || a.iconState, layer: a.aboveSuit ? 9.5 : 4.5, alpha: a.alpha !== 255 ? a.alpha : undefined, color: a.color ?? undefined }];
  }
  /** update_clothes_damaged_state(): the sensors short out (mending it too, as written) */
  override updateClothesDamagedState(damaging = true) {
    super.updateClothesDamagedState(damaging);
    if (this.hasSensor > NO_SENSORS) this.hasSensor = BROKEN_SENSORS;
  }
  override buildOverlays(): Overlay[] {
    const a = this.accessory();
    const o = super.buildOverlays();
    if (a) o.push({ icon: a.icon, state: a.iconState, layer: 0.1, ...(a.minimizeWhenAttached ? { px: 8, py: -8 } : {}) });
    return o;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.dodgyColours) l.push("The colours are a bit dodgy.");
    if (this.freshlyLaundered) l.push("It looks fresh and clean.");
    if (this.canAdjust) l.push(this.adjusted === ALT_STYLE ? `Alt-click on ${e(this.name)} to wear it normally.` : `Alt-click on ${e(this.name)} to wear it casually.`);
    if (this.hasSensor === BROKEN_SENSORS) l.push("Its sensors appear to be shorted out.");
    else if (this.hasSensor > NO_SENSORS) l.push(["Its sensors appear to be disabled.", "Its binary life sensors appear to be enabled.", "Its vital tracker appears to be enabled.", "Its vital tracker and tracking beacon appear to be enabled."][this.sensorMode] ?? "");
    const a = this.accessory();
    if (a) l.push(`A ${e(a.name)} is attached to it.`);
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.hasSensor === BROKEN_SENSORS && item.isType("/obj/item/stack/cable_coil")) {
      (item as Item & { use(n: number): boolean }).use(1);
      this.hasSensor = 1;
      user.toChat(`<span class='notice'>You repair the suit sensors on ${e(this.name)} with ${e(item.name)}.</span>`);
      return true;
    }
    if (item instanceof Accessory) {
      this.attachAccessory(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** attach_accessory() */
  attachAccessory(a: Accessory, user: Mob | null, notify = true) {
    if (this.attachedAccessory) {
      user?.toChat(`<span class='warning'>${e(this.name)} already has an accessory.</span>`);
      return false;
    }
    if (!a.canAttachAccessory(this, user)) return false;
    if (user && user.holds(a) && !user.dropItem(a)) return false;
    a.forceMove(this);
    this.attachedAccessory = a;
    addArmor(this, a, 1);
    if (user && notify) user.toChat(`<span class='notice'>You attach ${e(a.name)} to ${e(this.name)}.</span>`);
    const wearer = this.wearer();
    if (wearer) a.onUniformEquip(this, wearer);
    this.updateIcon();
    wearer?.updateIcon();
    return true;
  }
  /** remove_accessory() */
  removeAccessory(user: Mob) {
    const a = this.accessory();
    if (!a || user.incapacitated()) return;
    addArmor(this, a, -1);
    const wearer = this.wearer();
    if (wearer) a.onUniformDropped(this, wearer);
    this.attachedAccessory = null;
    a.forceMove(user.getTurf());
    if (user.putInHands(a)) user.toChat(`<span class='notice'>You detach ${e(a.name)} from ${e(this.name)}.</span>`);
    else user.toChat(`<span class='notice'>You detach ${e(a.name)} from ${e(this.name)} and it falls on the floor.</span>`);
    this.updateIcon();
    wearer?.updateIcon();
  }
  wearer(): Human | null {
    return this.loc instanceof Human && this.loc.slots.w_uniform === this ? this.loc : null;
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && !user.holds(this)) return false;
    if (user.incapacitated()) return true;
    if (this.attachedAccessory) this.removeAccessory(user);
    else this.rolldown(user);
    return true;
  }
  /** rolldown() */
  rolldown(user: Mob) {
    if (user.incapacitated()) return;
    if (!this.canAdjust) return user.toChat("<span class='warning'>You cannot wear this suit any differently!</span>");
    user.toChat(this.toggleJumpsuitAdjust() ? "<span class='notice'>You adjust the suit to wear it more casually.</span>" : "<span class='notice'>You adjust the suit back to normal.</span>");
    this.wearer()?.updateIcon();
  }
  /** toggle_jumpsuit_adjust(): rolled down, the chest shows (unless it's one that covers it anyway) */
  toggleJumpsuitAdjust() {
    if (this.adjusted === DIGITIGRADE_STYLE) return false;
    this.adjusted = this.adjusted ? NORMAL_STYLE : ALT_STYLE;
    if (this.adjusted) {
      if (this.fitted !== FEMALE_UNIFORM_TOP) this.fitted = NO_FEMALE_UNIFORM;
      // for the special snowflake suits that expose the chest when adjusted
      if (!this.altCoversChest) this.bodyPartsCovered &= ~CHEST;
    } else {
      this.fitted = initial<number>(this.type, "fitted") ?? FEMALE_UNIFORM_FULL;
      if (!this.altCoversChest) this.bodyPartsCovered |= CHEST;
    }
    return !!this.adjusted;
  }
  override contextVerbs(user: Mob) {
    const v = super.contextVerbs(user).filter((x) => x.name !== "sensors");
    v.push({ name: "sensors", label: "Adjust Suit Sensors" });
    if (this.canAdjust) v.push({ name: "adjust", label: "Adjust Jumpsuit Style" });
    return v;
  }
  override runContextVerb(user: Mob, name: string) {
    if (name === "adjust" && user.holds(this)) return this.rolldown(user);
    if (name !== "sensors") return super.runContextVerb(user, name);
    // toggle(): Adjust Suit Sensors
    if (!user.adjacent(this) && !user.holds(this)) return;
    if (this.hasSensor === LOCKED_SENSORS) return user.toChat("The controls are locked.");
    if (this.hasSensor === BROKEN_SENSORS) return user.toChat("The sensors have shorted out!");
    if (this.hasSensor <= NO_SENSORS) return user.toChat("This suit does not have any sensors.");
    const options = SENSOR_MODES.map((n, i) => (i === this.sensorMode ? `${n} (current)` : n));
    void prompts.choose(user, "Suit Sensor Mode", options).then((m) => {
      if (m) this.setSensorMode(user, options.indexOf(m));
    });
  }
  setSensorMode(user: Mob, mode: number) {
    if (!user.adjacent(this) && !user.holds(this)) return user.toChat("<span class='warning'>You have moved too far away!</span>");
    if (!(mode >= 0 && mode <= 3)) return;
    this.sensorMode = mode;
    if (this.loc === user) user.toChat(`<span class='notice'>${SENSOR_MESSAGES[mode]}</span>`);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.hasSensor > NO_SENSORS) {
      this.sensorMode = pick([0, 0, 0, 1, 1, 2, 2, 3]);
      const m = this.loc as Mob;
      if (m?.isMob?.()) m.toChat(`<span class='warning'>The sensors on the ${e(this.name)} change rapidly!</span>`);
    }
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (this.adjusted) {
      this.adjusted = NORMAL_STYLE;
      this.fitted = initial<number>(this.type, "fitted") ?? FEMALE_UNIFORM_FULL;
      if (!this.altCoversChest) this.bodyPartsCovered |= CHEST;
    }
    if (this.mutantraceVariation && user instanceof Human) {
      if (user.species.has(SpeciesTrait.Digitigrade)) this.adjusted = DIGITIGRADE_STYLE;
      user.updateIcon();
    }
    if (slot === "w_uniform" && this.freshlyLaundered) {
      this.freshlyLaundered = false;
      addMoodEvent(user, "fresh_laundry", "/datum/mood_event/fresh_laundry");
    }
    const a = this.accessory();
    if (a && slot !== "l_hand" && slot !== "r_hand" && user instanceof Human) a.onUniformEquip(this, user);
  }
  override dropped(user: Mob) {
    const a = this.accessory();
    if (a) a.onUniformDropped(this, user);
    super.dropped(user);
  }
}
export class Accessory extends Clothing {
  override type = "/obj/item/clothing/accessory";
  aboveSuit = false;
  minimizeWhenAttached = true;
  attachmentSlot = CHEST;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.aboveSuit = !!v.aboveSuit;
    this.minimizeWhenAttached = v.minimizeWhenAttached !== false && v.minimizeWhenAttached !== 0;
    this.attachmentSlot = v.attachmentSlot === null ? 0 : Number(v.attachmentSlot ?? CHEST);
    this.itemColor = (v.itemColor as string | undefined) ?? this.itemColor;
  }
  /** can_attach_accessory(): somewhere on the suit to put it */
  canAttachAccessory(u: Clothing, user: Mob | null) {
    if (!this.attachmentSlot || u.bodyPartsCovered & this.attachmentSlot) return true;
    user?.toChat(`<span class='warning'>There doesn't seem to be anywhere to put ${e(this.name)}...</span>`);
    return false;
  }
  onUniformEquip(_u: Under, _user: Mob) {}
  onUniformDropped(_u: Under, _user: Mob) {}
  override altClick(user: Mob) {
    if (!user.adjacent(this) && !user.holds(this)) return false;
    if (resolvedVars(this.type).aboveSuit) {
      this.aboveSuit = !this.aboveSuit;
      user.toChat(`${e(this.name)} will be worn ${this.aboveSuit ? "above" : "below"} your suit.`);
    }
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>\\The ${e(this.name)} can be attached to a uniform. Alt-click to remove it once attached.</span>`);
    if (resolvedVars(this.type).aboveSuit) l.push(`<span class='notice'>\\The ${e(this.name)} can be worn above or below your suit. Alt-click to toggle.</span>`);
    return l;
  }
}

export class Medal extends Accessory {
  override type = "/obj/item/clothing/accessory/medal";
  commended = false;
  /** Pinning a medal on someone, with a reason for the record */
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Human) || user.intent !== Intent.Help) return super.attack(target, user);
    if (target.slots.wear_suit && target.slots.wear_suit.flagsInv & FlagsInv.HideJumpsuit) return user.toChat("<span class='warning'>Medals can only be pinned on jumpsuits.</span>");
    const u = target.slots.w_uniform;
    if (!(u instanceof Under)) return user.toChat("<span class='warning'>Medals can only be pinned on jumpsuits!</span>");
    if (user === target) {
      if (u.attachAccessory(this, user, false)) user.toChat(`<span class='notice'>You attach ${e(this.name)} to ${e(u.name)}.</span>`);
      return;
    }
    user.visibleMessage(`${e(user.name)} is trying to pin ${e(this.name)} on ${e(target.name)}'s chest.`, `<span class='notice'>You try to pin ${e(this.name)} on ${e(target.name)}'s chest.</span>`);
    if (!this.commended) {
      user.client?.openWindow({ id: `textinput:commend${this.id}`, kind: "textinput", title: "Commendation", width: 360, height: 200, data: { ui: "commend", action: "pin", arg: "text", extra: { medal: this.id, target: target.id }, prompt: "Please input a reason for this commendation, it will be recorded by Nanotrasen.", maxLength: 140 } });
      return;
    }
    await this.pin(user, target, "");
  }
  async pin(user: Mob, target: Human, reason: string) {
    if (!(await user.doAfter(2000, target))) return;
    const u = target.slots.w_uniform;
    if (!(u instanceof Under) || !u.attachAccessory(this, user, false)) return;
    user.visibleMessage(`${e(user.name)} pins \\the ${e(this.name)} on ${e(target.name)}'s chest.`, `<span class='notice'>You pin \\the ${e(this.name)} on ${e(target.name)}'s chest.</span>`);
    if (!reason) return;
    const by = user.realName || user.name;
    SSblackbox.recordFeedback(FeedbackType.Associative, "commendation", 1, { commender: user.realName, commendee: target.realName, medal: this.name, reason });
    commendations.push(`${by} awarded <b>${e(target.realName || target.name)}</b> the <span class='medaltext'>${e(this.name)}</span>! \n- ${e(reason)}`);
    this.commended = true;
    this.desc += `<br>The inscription reads: ${e(reason)} - ${e(by)}`;
    log(LogCategory.Game, `${target.userkey ?? target.name} was given the following commendation by ${user.userkey ?? user.name}: ${reason}`);
  }
}
registerUI("commend", async (p, _action, params) => {
  const medal = world.get(Number(params.medal));
  const target = world.get(Number(params.target));
  const u = p.mob;
  if (!u || !(medal instanceof Medal) || !(target instanceof Human) || !u.holds(medal) || !u.adjacent(target)) return;
  await medal.pin(u, target, String(params.text ?? "").replace(/[<>]/g, "").slice(0, 140).trim());
});

export class LawyersBadge extends Accessory {
  override type = "/obj/item/clothing/accessory/lawyers_badge";
  override attackSelf(user: Mob) {
    if (Math.random() < 0.01) user.say("The testimony contradicts the evidence!");
    user.visibleMessage(`${e(user.name)} shows their attorney's badge.`, "<span class='notice'>You show your attorney's badge.</span>");
  }
  override onUniformEquip(_u: Under, user: Mob) {
    if (user instanceof Living) user.bubbleIcon = "lawyer";
  }
  override onUniformDropped(_u: Under, user: Mob) {
    if (user instanceof Living) user.bubbleIcon = "default";
  }
}

// ---- caps ----
export class SoftCap extends Clothing {
  override type = "/obj/item/clothing/head/soft";
  flipped = false;
  colour() {
    return String(resolvedVars(this.type).itemColor ?? this.itemColor ?? "cargo");
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && !user.holds(this)) return false;
    this.flip(user);
    return true;
  }
  override contextVerbs(user: Mob) {
    return [...super.contextVerbs(user), { name: "flipcap", label: "Flip cap" }];
  }
  override runContextVerb(user: Mob, name: string) {
    if (name === "flipcap") return this.flip(user);
    return super.runContextVerb(user, name);
  }
  flip(user: Mob) {
    if (user.incapacitated()) return;
    this.flipped = !this.flipped;
    this.iconState = `${this.colour()}soft${this.flipped ? "_flipped" : ""}`;
    user.toChat(this.flipped ? "<span class='notice'>You flip the hat backwards.</span>" : "<span class='notice'>You flip the hat back in normal position.</span>");
    this.changed();
    if (this.loc instanceof Human) this.loc.updateIcon();
  }
  override dropped(user: Mob) {
    this.iconState = `${this.colour()}soft`;
    this.flipped = false;
    super.dropped(user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Alt-click the cap to flip it ${this.flipped ? "forwards" : "backwards"}.</span>`);
    return l;
  }
}

// ---- helmets with a seclite ----
export class Helmet extends Clothing {
  override type = "/obj/item/clothing/head/helmet";
  canFlashlight = false;
  attachedLight: Flashlight | null = null;
  /** can_toggle: it has a visor to raise, or a siren to set off */
  canToggle = false;
  override up = false;
  toggleCooldown = 0;
  toggleMessage = "";
  altToggleMessage = "";
  /** What it sounds like, over and over, while it's on */
  activeSound: string | null = null;
  visorFlagsInv = 0;
  visorFlagsCover = 0;
  private lastToggle = -Infinity;
  override initialize() {
    super.initialize();
    this.canFlashlight = this.isType("/obj/item/clothing/head/helmet/sec") || !!resolvedVars(this.type).canFlashlight;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.attachedLight) {
      l.push(`It has a ${e(this.attachedLight.name)} ${this.canFlashlight ? "" : "permanently "}mounted on it.`);
      if (this.canFlashlight) l.push(`<span class='info'>${e(this.attachedLight.name)} looks like it can be <b>unscrewed</b> from ${e(this.name)}.</span>`);
    } else if (this.canFlashlight) l.push("It has a mounting point for a <b>seclite</b>.");
    return l;
  }
  override handleAtomDel(A: Atom) {
    if (A === this.attachedLight) {
      this.attachedLight = null;
      this.updateHelmlight();
      this.updateIcon();
    }
    super.handleAtomDel(A);
  }
  override updateIconState() {
    const base = String(resolvedVars(this.type).iconState ?? this.iconState).replace(/-flight(-on)?$/, "");
    if (this.up) this.iconState = `${base}up`;
    else this.iconState = this.attachedLight ? `${base}-flight${this.attachedLight.on ? "-on" : ""}` : base;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/flashlight/seclite") && this.canFlashlight && !this.attachedLight) {
      if (!user.dropItem(item)) return true;
      item.forceMove(this);
      user.toChat(`<span class='notice'>You click ${e(item.name)} into place on ${e(this.name)}.</span>`);
      this.attachedLight = item as Flashlight;
      this.attachedLight.lightRange = 0;
      this.updateHelmlight();
      return true;
    }
    // A signaller on a light-less security helmet starts a beepsky
    if (this.isType("/obj/item/clothing/head/helmet/sec") && item.isType("/obj/item/assembly/signaler")) {
      if (this.attachedLight) return user.toChat("<span class='warning'>The mounted flashlight is in the way, remove it first!</span>"), true;
      if ((item as Item & { secured?: boolean }).secured !== false) {
        item.qdel();
        const a = world.spawn<Item>("/obj/item/bot_assembly/secbot", user.getTurf());
        user.putInHands(a);
        user.toChat("<span class='notice'>You add the signaler to the helmet.</span>");
        this.qdel();
        return true;
      }
    }
    if (item.isTool("screwdriver") && this.canFlashlight && this.attachedLight) {
      item.playSound("sound/items/screwdriver.ogg", 50, true);
      const light = this.attachedLight;
      user.toChat(`<span class='notice'>You unscrew ${e(light.name)} from ${e(this.name)}.</span>`);
      this.attachedLight = null;
      light.forceMove(user.getTurf());
      if (user.adjacent(this) && !user.isType("/mob/living/silicon")) user.putInHands(light);
      light.updateBrightness();
      this.updateHelmlight();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (this.attachedLight) return this.toggleHelmlight(user);
    if (this.canToggle) return this.toggleVisor(user);
    return super.attackSelf(user);
  }
  private toggleVisor(user: Mob) {
    if (user.incapacitated() || world.time <= this.lastToggle + this.toggleCooldown) return;
    this.lastToggle = world.time;
    this.up = !this.up;
    this.flagsInv ^= this.visorFlagsInv;
    this.flagsCover ^= this.visorFlagsCover;
    this.updateIcon();
    user.toChat(`${this.up ? this.altToggleMessage : this.toggleMessage} ${e(this.theName())}`);
    user.updateIcon();
    if (this.up) this.soundSiren();
  }
  private soundSiren() {
    if (!this.activeSound || !this.up || this.destroyed) return;
    this.playSound(this.activeSound, 100, false, 4);
    this.addTimer(() => this.soundSiren(), 1500);
  }
  override contextVerbs(user: Mob) {
    const v = super.contextVerbs(user);
    if (this.attachedLight) v.push({ name: "helmlight", label: "Toggle Helmetlight" });
    return v;
  }
  override runContextVerb(user: Mob, name: string) {
    if (name === "helmlight") return this.toggleHelmlight(user);
    return super.runContextVerb(user, name);
  }
  /** toggle_helmlight() */
  toggleHelmlight(user: Mob) {
    if (!this.attachedLight || user.incapacitated()) return;
    this.attachedLight.on = !this.attachedLight.on;
    user.toChat(`<span class='notice'>You toggle the helmet-light ${this.attachedLight.on ? "on" : "off"}.</span>`);
    user.playSound("sound/weapons/empty.ogg", 100, true);
    this.updateHelmlight();
  }
  /** update_helmlight() */
  updateHelmlight() {
    this.lightRange = this.attachedLight?.on ? this.attachedLight.brightnessOn : 0;
    this.updateIcon();
    if (this.loc instanceof Human) this.loc.updateIcon();
  }
  override destroy() {
    this.attachedLight?.qdel();
    this.attachedLight = null;
    super.destroy();
  }
}

// ---- hard hats: a built-in flashlight ----
export class Hardhat extends Clothing {
  override type = "/obj/item/clothing/head/hardhat";
  on = false;
  brightnessOn = 4;
  override initialize() {
    super.initialize();
    this.brightnessOn = Number(resolvedVars(this.type).brightnessOn ?? 4);
    this.updateIcon();
  }
  colour() {
    return String(resolvedVars(this.type).itemColor ?? "yellow");
  }
  override attackSelf(user: Mob) {
    this.toggleHelmetLight(user);
  }
  /** toggle_helmet_light() */
  toggleHelmetLight(user: Mob) {
    this.on = !this.on;
    this.lightRange = this.on ? this.brightnessOn : 0;
    this.updateIcon();
    user.updateInhands();
  }
  override updateIconState() {
    this.iconState = `hardhat${this.on ? 1 : 0}_${this.colour()}`;
    this.itemState = this.iconState;
    if (this.loc instanceof Human) this.loc.updateIcon();
  }
  isWeldhat() {
    return this.isType("/obj/item/clothing/head/hardhat/weldhat");
  }
  /** Welding hard hats: the visor drawn on top */
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.isWeldhat() && !this.up) o.push({ icon: this.icon, state: "weldvisor", layer: 0.1 });
    return o;
  }
  override wornOverlays(layer = 0): Overlay[] {
    const o = super.wornOverlays(layer);
    if (!this.isWeldhat()) return o;
    o.push({ icon: "icons/mob/head", state: "weldhelmet", layer: 13.1 });
    if (!this.up) o.push({ icon: "icons/mob/head", state: "weldvisor", layer: 13.2 });
    return o;
  }
  /** AltClick(): the welding hard hat's screen */
  override altClick(user: Mob) {
    if (!this.isWeldhat()) return false;
    if (!user.adjacent(this) && !user.holds(this)) return false;
    this.toggleWeldingScreen(user);
    return true;
  }
  /** toggle_welding_screen(): visors don't just come from nothing */
  toggleWeldingScreen(user: Mob) {
    if (this.weldingVisorToggle(user)) this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    this.updateIcon();
  }
}

registerType("/obj/item/clothing/head/hardhat", Hardhat);
registerType("/obj/item/clothing/under", Under);
registerType("/obj/item/clothing/accessory", Accessory);
registerType("/obj/item/clothing/accessory/medal", Medal);
registerType("/obj/item/clothing/accessory/lawyers_badge", LawyersBadge);
registerType("/obj/item/clothing/head/soft", SoftCap);
registerType("/obj/item/clothing/head/helmet", Helmet);
void HEAD;
void GROIN;
