// The clockwork slab and its scripture. Ported from clockcult/clock_items/clockwork_slab.dm, clock_scripture.dm,
// clock_scriptures/*.dm and clock_helpers/slab_abilities.dm. Also the things the Driver scripture makes:
// sigils (clock_effects/clock_sigils.dm), the integration cog, wraith spectacles, replicant manacles and Kindle,
// and their status effects (vanguard, belligerent, kindle, ichorial stain, wraith spectacles).
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import { SOUTH } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat, SEE_TURFS, SEE_MOBS, SEE_OBJS, LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE } from "../../engine/mob";
import { DROPDEL, Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Cyborg } from "../mobs/silicon";
import { Projectile, fireProjectile } from "../combat/weapons";
import { antiMagicCheck } from "../combat/anti_magic";
import { Handcuffs } from "../items/restraints";
import { Clothing } from "../items/items";
import type { Apc } from "../power/apc";
import { SSfastprocess, SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { defineStatus, applyStatus, hasStatus, removeStatus, type StatusEffect } from "../status_effects";
import { getOrgan } from "../medical/organs";
import { findGhost } from "../medical/medical";
import { registerUI } from "../ui";
import { Effect, doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { pick, prob, pTheir, pThem, pTheyre } from "../util";
import { initial } from "../../engine/typetree";
import { prompts } from "../input";
import {
  ClockworkScripture, CreateObjectScripture, RangedAbilityScripture, SlabAbility, SCRIPTURE_PERIPHERAL, allScripture, canReciteScripture, hasVanguard,
  registerScripture, scriptureClass, scriptureInfo,
} from "./clock_scripture";
import { RECOLLECTION_CATEGORIES, recollection, recollectionText } from "./clock_recollection";
import { Trait } from "../../engine/traits";
import { isCultist } from "./cult";
import { pollGhostCandidates } from "../ghost_poll";
import { SpecialRole } from "./roles";
import { messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import {
  clockState, clockObjects, isServant, isEligibleServant, addServant, adjustClockworkPower, hasClockworkPower, hierophantMessage, text2ratvar, clockworkSay, displayPower, componentSpan, componentColorBright, isReebe, scriptureUnlocked, SCRIPT_UNLOCK_THRESHOLD, APPLICATION_UNLOCK_THRESHOLD, SCRIPTURE_DRIVER, SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION, ABSCOND_ABDUCTION_COST, SIGIL_ACCESS_RANGE, MIN_CLOCKCULT_POWER,
} from "./clockcult";

const e = escapeHtml;
const CLOCK_ICON = "icons/mob/actions/actions_clockcult";

// ---- the base clockwork item ----
export class ClockworkItem extends Item {
  override type = "/obj/item/clockwork";
  clockworkDesc = "";
  override initialize() {
    super.initialize();
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const desc = this.desc;
    if ((isServant(user) || user instanceof Observer) && this.clockworkDesc) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    return out;
  }
}

// ---- the clockwork slab (clockwork_slab.dm) ----
/** A quickbound scripture path from the typetree's list */
const scripturePath = (v: unknown) => (v && typeof v === "object" && "$type" in v ? (v as { $type: string }).$type : (v as string | null) ?? null);

export class ClockworkSlab extends ClockworkItem {
  override type = "/obj/item/clockwork/slab";
  /** What the slab is busy with, if anything */
  busy: string | null = null;
  /** Admin slabs need no power and have no scripture locks */
  noCost = false;
  /** Multiplies how fast the slab recites scripture */
  speedMultiplier = 1;
  selectedScripture = SCRIPTURE_DRIVER;
  /** The slab's current bound ability, for ranged scripture */
  slabAbility: SlabAbility | null = null;
  recollecting = false;
  recollectionCategory = "Default";
  /** Quickbound scripture by index, as type paths */
  quickbound: (string | null)[] = [];
  maximumQuickbound = 5;
  /** The ranged ability's overlay on the slab, and on the slab in hand */
  overlayState: string | null = null;
  inhandOverlayState: string | null = null;
  /** Traps waiting to be linked to a trigger */
  linking: Atom | null = null;
  override initialize() {
    super.initialize();
    this.quickbound = (this.quickbound as unknown[]).map(scripturePath);
    this.updateQuickbind();
    SSobj.processing.add(this);
    if (clockState.ratvarApproaches) {
      this.name = `supercharged ${this.name}`;
      this.speedMultiplier = Math.max(0.1, this.speedMultiplier - 0.25);
    }
  }
  override destroy() {
    SSobj.processing.delete(this);
    clockObjects.delete(this);
    if (this.slabAbility?.rangedAbilityUser) this.slabAbility.removeRangedAbility();
    this.slabAbility = null;
    super.destroy();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    // dropped() comes before the slab leaves the slot, so check a moment later
    this.addTimer(() => this.checkOnMob(user), 100);
  }
  override inhandOverlays(hand: "l" | "r") {
    const out = super.inhandOverlays(hand);
    if (out.length && this.inhandOverlayState) out.push({ icon: out[0].icon, state: `slab_${this.inhandOverlayState}` });
    return out;
  }
  checkOnMob(user: Mob) {
    if (user && !user.held.includes(this) && this.slabAbility?.rangedAbilityUser) this.slabAbility.removeRangedAbility();
  }
  /** process(): slabs are very weak power generators */
  process() {
    if (clockState.ratvarApproaches && this.speedMultiplier === (initial<number>(this.type, "speedMultiplier") ?? 1)) {
      this.name = `supercharged ${this.name}`;
      this.speedMultiplier = Math.max(0.1, this.speedMultiplier - 0.25);
    }
    adjustClockworkPower(0.1);
  }
  override updateIcon() {
    this.overlays.length = 0;
    if (this.overlayState) this.overlays.push({ icon: this.icon, state: this.overlayState });
    super.updateIcon?.();
  }
  override examine(user: Mob) {
    const desc = this.desc;
    const servantEyes = isServant(user) || user instanceof Observer;
    if (servantEyes && this.clockworkDesc) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    if (servantEyes) {
      for (const path of this.quickbound) {
        const s = path ? scriptureInfo(path) : null;
        if (s) out.push(`<b>Quickbind</b> button: <span class='${componentSpan(s.primaryComponent ?? "")}'>${e(s.name)}</span>.`);
      }
      out.push(`<b>Available power:</b> <span class='bold brass'>${displayPower(clockState.power)}.</span>`);
    }
    return out;
  }
  override attackSelf(user: Mob) {
    if (!(user instanceof Living)) return;
    if (isCultist(user)) {
      user.toChat("<span class='heavy_brass'>\"You reek of blood. You've got a lot of nerve to even look at that slab.\"</span>");
      user.visibleMessage(`<span class='warning'>A sizzling sound comes from ${e(user.name)}'s hands!</span>`, `<span class='userdanger'>${e(this.name)} suddenly grows extremely hot in your hands!</span>`, undefined, user);
      this.playSound("sound/weapons/sear.ogg", 50, true);
      user.dropItem(this);
      user.emote("scream");
      user.applyDamage(5, "burn", "l_arm");
      user.applyDamage(5, "burn", "r_arm");
      return;
    }
    if (!isServant(user)) {
      user.toChat(`<span class='warning'>The information on ${e(this.name)}'s display shifts rapidly. After a moment, your head begins to pound, and you tear your eyes away.</span>`);
      user.confused += 5;
      user.dizziness += 5;
      return;
    }
    if (this.busy) return user.toChat(`<span class='warning'>${e(this.name)} refuses to work, displaying the message: "${e(this.busy)}!"</span>`);
    if (!this.noCost && !canReciteScripture(user)) return user.toChat(`<span class='nezbere'>${e(this.name)} hums fitfully in your hands, but doesn't seem to do anything...</span>`);
    this.accessDisplay(user);
  }
  override attackHand(user: Mob) {
    if (this.isType("/obj/item/clockwork/slab/debug") && !isServant(user)) addServant(user);
    return super.attackHand(user);
  }
  /** Alt-click cancels a trap link in progress */
  override altClick(user: Mob) {
    if (!isServant(user) || !this.linking || !user.holds(this)) return false;
    this.linking = null;
    user.toChat("<span class='notice'>Object link canceled.</span>");
    return true;
  }
  accessDisplay(user: Mob) {
    if (!isServant(user)) return false;
    if (this.isType("/obj/item/clockwork/slab/cyborg") && !clockState.ratvarAwakens) {
      user.toChat("<span class='warning'>Use the action buttons to recite your limited set of scripture!</span>");
      return false;
    }
    this.openUI(user);
    return true;
  }
  openUI(user: Mob) {
    user.client?.openWindow({ id: `clockslab${this.id}`, kind: "clockwork_slab", title: this.name, width: 800, height: 420, data: this.uiData() });
  }
  /** get_recollection_quickbinds() */
  recollectionQuickbinds() {
    const dat = ["<font color=#BE8700 size=3>Quickbound Scripture</font><br><i>You can have up to five scriptures bound to action buttons for easy use.</i><br><br>"];
    if (this.quickbound.length) {
      for (let i = 0; i < this.maximumQuickbound; i++) {
        const s = this.quickbound[i] ? scriptureInfo(this.quickbound[i]!) : null;
        if (!s) dat.push("A <b>Quickbind</b> slot, currently set to <b><font color=#BE8700>Nothing</font></b>.<br>");
        else dat.push(`A <b>Quickbind</b> slot, currently set to <b><font color=${componentColorBright(s.primaryComponent ?? "")}>${e(s.name)}</font></b>.<br>`);
      }
    }
    return dat.join("");
  }
  uiData() {
    const tier = this.selectedScripture;
    let tierInfo = "<font color=#B18B25><b>These scriptures are permanently unlocked.</b></font>";
    if (tier === SCRIPTURE_SCRIPT && !scriptureUnlocked(SCRIPTURE_SCRIPT)) tierInfo = `<font color=#B18B25><i>These scriptures will automatically unlock when the Ark is halfway ready or if ${displayPower(SCRIPT_UNLOCK_THRESHOLD)} of power is reached.</i></font>`;
    else if (tier === SCRIPTURE_APPLICATION && !scriptureUnlocked(SCRIPTURE_APPLICATION)) tierInfo = `<font color=#B18B25><i>Unlock these optional scriptures by converting another servant or if ${displayPower(APPLICATION_UNLOCK_THRESHOLD)} of power is reached..</i></font>`;
    const scripture = allScripture().filter((s) => s.tier === tier).map((s) => {
      const color = componentColorBright(s.primaryComponent ?? "");
      const found = this.quickbound.indexOf(s.type) + 1;
      let name = `<font color=${color}><b>${e(s.name)}</b></font>`;
      if (s.important) name = `<i>${name}</i>`;
      return {
        name,
        descname: `<font color=${color}>(${e(s.descname)})</font>`,
        tip: `${s.desc}\n${s.usageTip}`,
        required: `(${displayPower(s.powerCost)}${s.specialPowerText ? `+ ${s.specialPowerText.replace("POWERCOST", displayPower(s.specialPowerCost))}` : ""})`,
        type: s.type,
        quickbind: s.quickbind,
        bound: found ? `<b>${found}</b>` : null,
        invokers: s.invokersRequired > 1 ? `<font color=#B18B25>Invokers: <b>${s.invokersRequired}</b></font>` : null,
      };
    });
    return {
      slab: this.id,
      power: `<b><font color=#B18B25>${displayPower(clockState.power)}</b> power is available for scripture and other consumers.</font>`,
      tiers: [SCRIPTURE_DRIVER, SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION],
      tierInfo,
      selected: tier,
      scriptureColors: "<font color=#DAAA18>Scriptures in <b>yellow</b> are related to construction and building.</font><br><font color=#6E001A>Scriptures in <b>red</b> are related to attacking and offense.</font><br><font color=#1E8CE1>Scriptures in <b>blue</b> are related to healing and defense.</font><br><font color=#AF0AAF>Scriptures in <b>purple</b> are niche but still important!</font><br><font color=#DAAA18><i>Scriptures with italicized names are important to success.</i></font>",
      scripture,
      recollection: this.recollecting,
      categories: this.recollecting && !clockState.ratvarAwakens ? RECOLLECTION_CATEGORIES : [],
      recText: this.recollecting ? recollection() : "",
      recSection: this.recollecting && !clockState.ratvarAwakens ? recollectionText(this.recollectionCategory) : "",
      recBinds: this.recollecting && !clockState.ratvarAwakens ? this.recollectionQuickbinds() : "",
    };
  }
  /** recite_scripture() */
  async reciteScripture(path: string | null, user: Mob) {
    const cls = path ? scriptureClass(path) : null;
    if (!cls || !(user instanceof Living) || user.incapacitated() || !user.holds(this) || (!this.noCost && !canReciteScripture(user))) return false;
    if (user.getActiveHeld() !== this) {
      user.toChat("<span class='warning'>You need to hold the slab in your active hand to recite scripture!</span>");
      return false;
    }
    const initialTier = initial<string>(cls.path, "tier");
    if (initialTier !== SCRIPTURE_PERIPHERAL && !clockState.ratvarAwakens && !this.noCost && !scriptureUnlocked(initialTier ?? "")) {
      user.toChat("<span class='warning'>That scripture is not unlocked, and cannot be recited!</span>");
      return false;
    }
    await ClockworkScripture.make(cls, this, user).runScripture();
    return true;
  }
  /** ui_act("bind"): unbinds it if bound, or asks where to bind it */
  async bind(path: string, user: Mob) {
    const found = this.quickbound.indexOf(path);
    if (found >= 0) {
      // The last one is removed rather than leaving a gap, so the others keep their places
      if (found === this.quickbound.length - 1) this.quickbound.splice(found, 1);
      else this.quickbound[found] = null;
      this.updateQuickbind();
      return;
    }
    const targetIndex = await prompts.num(user, "Input", `Position of ${initial<string>(path, "name") ?? "scripture"}, 1 to ${this.maximumQuickbound}?`);
    if (targetIndex === null || targetIndex <= 0 || targetIndex > this.maximumQuickbound || !isServant(user) || !user.holds(this)) return;
    if (this.quickbound[targetIndex - 1] !== path) this.quickbindToSlot(path, targetIndex);
  }
  /** quickbind_to_slot(): index counts from 1 */
  quickbindToSlot(path: string, index: number) {
    if (!scriptureClass(path) || this.quickbound.includes(path)) return;
    while (this.quickbound.length < index) this.quickbound.push(null);
    const slot = this.quickbound[index - 1] ? scriptureInfo(this.quickbound[index - 1]!) : null;
    // Things that can't normally be bound can't be unbound
    if (slot && !slot.quickbind) return;
    this.quickbound[index - 1] = path;
    this.updateQuickbind();
  }
  /** update_quickbind(): an action button for each bound scripture */
  updateQuickbind() {
    const m = this.loc instanceof Living ? this.loc : null;
    for (const a of [...(m?.actions ?? [])]) if (a.id.startsWith(`clockbind${this.id}_`)) m!.removeAction(a.id);
    if (!m) return;
    this.quickbound.forEach((path, i) => {
      const s = path ? scriptureInfo(path) : null;
      if (!s) return;
      m.addAction({ id: `clockbind${this.id}_${i + 1}`, name: `${s.name} (${i + 1})`, desc: s.quickbindDesc, icon: CLOCK_ICON, state: s.name, bg: "bg_clock", isAvailable: (u) => isServant(u) && u.holds(this), use: (u) => void this.reciteScripture(this.quickbound[i], u) });
    });
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.updateQuickbind();
  }
  unequippedBy(user: Mob) {
    for (const a of [...user.actions]) if (a.id.startsWith(`clockbind${this.id}_`)) user.removeAction(a.id);
  }
}
world.events.on("clockScriptureChanged", () => {
  for (const o of clockObjects) if (o instanceof ClockworkSlab) o.updateQuickbind();
});

registerUI("clockwork_slab", (p, action, params) => {
  const user = p.mob;
  const slab = [...clockObjects].find((o): o is ClockworkSlab => o instanceof ClockworkSlab && o.id === Number(params.slab));
  if (!user || !slab || !isServant(user) || !user.holds(slab)) return;
  if (action === "toggle") slab.recollecting = !slab.recollecting;
  else if (action === "recite") void slab.reciteScripture(String(params.category), user);
  else if (action === "select") slab.selectedScripture = String(params.category);
  else if (action === "bind") return void slab.bind(String(params.category), user).then(() => slab.openUI(user));
  else if (action === "rec_category") slab.recollectionCategory = String(params.category);
  slab.openUI(user);
});

// ---- sigils (clock_sigils.dm) ----
export class Sigil extends Effect {
  override type = "/obj/effect/clockwork/sigil";
  /** attack_tk(): you can't stomp one out with your mind, but you can hit it with something */
  override attackTk(_user: Mob) {}
  override density = false;
  clockworkDesc = "A sigil of some purpose.";
  affectsServants = false;
  statAffected: Stat = Stat.Conscious;
  sigilName = "Sigil";
  /** check_antimagic, check_holy: what the sigil's victims may be protected by */
  checkAntimagic = true;
  checkHoly = false;
  resistString = "glows blinding white";
  override initialize() {
    super.initialize();
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const desc = this.desc;
    if ((isServant(user) || user instanceof Observer) && this.clockworkDesc) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.force) {
      if (isServant(user) && user.intent !== "harm") return false;
      user.visibleMessage(`<span class='warning'>${e(user.name)} scatters ${e(this.name)} with ${e(item.name)}!</span>`, `<span class='danger'>You scatter ${e(this.name)} with ${e(item.name)}!</span>`, undefined, user);
      this.qdel();
      return true;
    }
    return false;
  }
  override attackHand(user: Mob) {
    if (user instanceof Carbon && user.stat === Stat.Conscious) {
      if (isServant(user) && user.intent !== "harm") return false;
      user.visibleMessage(`<span class='warning'>${e(user.name)} stamps out ${e(this.name)}!</span>`, `<span class='danger'>You stomp on ${e(this.name)}, scattering it into thousands of particles.</span>`, undefined, user);
      this.qdel();
      return true;
    }
    return false;
  }
  override exAct(_severity: number) {
    this.visibleMessage(`<span class='warning'>${e(this.name)} scatters into thousands of particles.</span>`);
    this.qdel();
  }
  override takeDamage() {
    return 0;
  }
  override crossed(a: Movable, oldLoc: Atom | null) {
    super.crossed(a, oldLoc);
    if (!(a instanceof Living) || a.stat > this.statAffected) return;
    if (isServant(a) && !this.affectsServants) return;
    if (!a.userkey && !hasStatus(a, "sigil_mark")) return;
    if (a.isType("/mob/living/simple_animal/drone")) return;
    const anti = antiMagicCheck(a, this.checkAntimagic, this.checkHoly);
    if (anti) {
      if (anti instanceof Item) a.visibleMessage(`<span class='warning'>${e(a.name)}'s ${e(anti.name)} ${this.resistString}, protecting them from ${e(this.name)}'s effects!</span>`, `<span class='userdanger'>Your ${e(anti.name)} ${this.resistString}, protecting you!</span>`, undefined, a);
      return;
    }
    void this.sigilEffects(a);
  }
  sigilEffects(_l: Living): void | Promise<void> {}
}

/** Sigil of Transgression: stuns the first heretic over it and flashes the rest */
export class SigilTransgression extends Sigil {
  override type = "/obj/effect/clockwork/sigil/transgression";
  override clockworkDesc = "A sigil that will stun the next non-Servant to cross it.";
  override sigilName = "Sigil of Transgression";
  override sigilEffects(l: Living) {
    const flashed = l.flashAct();
    const t = this.getTurf();
    if (t) for (const m of world.mobsInView(t, 5)) if (m instanceof Living && !isServant(m) && m !== l) m.flashAct();
    if (isCultist(l)) {
      l.toChat("<span class='heavy_brass'>\"Watch your step, wretch.\"</span>");
      l.adjustBruteLoss(10);
      l.paralyze(8000);
    }
    l.visibleMessage(`<span class='warning'>${e(this.name)} appears around ${e(l.name)} in a burst of light!</span>`, `<span class='userdanger'>${flashed ? "An unseen force" : "The glowing sigil around you"} holds you in place!</span>`, undefined, l);
    l.stun(4000);
    applyStatus(l, "belligerent");
    if (t) world.spawn("/obj/effect/temp_visual/ratvar/sigil/transgression", t);
    this.qdel();
  }
}

/** Sigil of Submission: eight seconds on it and you're one of us */
export class SigilSubmission extends Sigil {
  override type = "/obj/effect/clockwork/sigil/submission";
  override clockworkDesc = "A sigil that will enslave any non-Servant that remains on it for 8 seconds. Cannot penetrate mindshield implants.";
  override statAffected = Stat.Unconscious;
  override resistString = "glows faintly yellow";
  override sigilName = "Sigil of Submission";
  convertTime = 8000;
  override async sigilEffects(l: Living) {
    const t = this.getTurf();
    if (!t) return;
    const hasSigil = t.contents.some((c) => c instanceof SigilTransgression);
    const hasServant = world.mobsInView(t, 3).some((m) => m instanceof Living && isServant(m) && m.stat === Stat.Conscious && Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) <= 3);
    if (!hasSigil && !hasServant) return this.visibleMessage(`<span class='danger'>${e(this.name)} strains into a gentle violet color, but quietly fades...</span>`);
    l.visibleMessage(`<span class='warning'>${e(this.name)} begins to glow a piercing magenta!</span>`, "<span class='sevtug'>You feel something start to invade your mind...</span>", undefined, l);
    const oldColor = this.color;
    this.color = "#AF0AAF";
    const glow = world.spawn("/obj/effect/temp_visual/ratvar/sigil/submission", t);
    const stayed = await new Promise<boolean>((resolve) => {
      const end = world.time + this.convertTime;
      const poll = () => {
        if (this.destroyed || l.destroyed || l.getTurf() !== t) return resolve(false);
        if (world.time >= end) return resolve(true);
        this.addTimer(poll, 100);
      };
      this.addTimer(poll, 100);
    });
    if (!glow.destroyed) glow.qdel();
    this.color = oldColor;
    if (!stayed) return this.visibleMessage(`<span class='warning'>${e(this.name)} slowly stops glowing!</span>`);
    if (isEligibleServant(l)) {
      l.toChat("<span class='heavy_brass'>\"You belong to me now.\"</span>");
      if (!clockState.applicationUnlocked) {
        clockState.applicationUnlocked = true;
        hierophantMessage("<span class='large_brass bold'>With the conversion of a new servant the Ark's power grows. Application scriptures are now available.</span>");
      }
    }
    if (addServant(l)) {
      log(LogCategory.Attack, `${l.userkey}/${l.name}'s conversion was done with a ${this.sigilName}`);
      if (l instanceof Human && l.handcuffed) {
        const cuffs = l.handcuffed;
        l.unequip(cuffs, true);
        cuffs.forceMove(t);
      }
    }
    l.paralyze(5000);
    if (l instanceof Carbon) l.silent += 5;
    const message = `${this.sigilName} in ${e(t.area.name)} <span class='sevtug'>${isServant(l) ? "successfully converted" : "failed to convert"}</span>`;
    for (const m of world.mobs) {
      if (m instanceof Observer) m.toChat(`<a href='?follow=${l.id}'>(F)</a> <span class='heavy_brass'>${message} ${e(l.realName)}!</span>`);
      else if (isServant(m)) m.toChat(`<span class='heavy_brass'>${message} ${m === l ? "you" : e(l.realName)}!</span>`);
    }
    this.visibleMessage(`<span class='warning'>${e(this.name)} slowly stops glowing!</span>`);
  }
}

/** Sigil of Transmission: the cult's power, reachable from here */
export class SigilTransmission extends Sigil {
  override type = "/obj/effect/clockwork/sigil/transmission";
  override clockworkDesc = "A sigil that serves as power generation and a battery for clockwork structures, linked to all other sigils of its type.";
  override resistString = "glows faintly";
  override sigilName = "Sigil of Transmission";
  override affectsServants = true;
  override initialize() {
    super.initialize();
    this.updateGlow();
  }
  updateGlow() {
    const charge = clockState.power;
    this.alpha = clockState.ratvarAwakens ? 255 : Math.min(Math.ceil((50 + charge * 0.02) / 35) * 35, 255);
    this.lightRange = charge ? this.alpha * 0.02 : 0;
    this.lightPower = Math.max(this.alpha * 0.01, 0.1);
  }
  override exAct(severity: number) {
    if (severity === 3) {
      adjustClockworkPower(500);
      this.visibleMessage(`<span class='warning'>${e(this.name)} flares a brilliant orange!</span>`);
      return;
    }
    super.exAct(severity);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      const t = this.getTurf();
      let n = 0;
      if (t) for (const turf of world.turfsInRange(t, SIGIL_ACCESS_RANGE)) n += turf.contents.filter((c) => c.isType("/obj/structure/destructible/clockwork/powered")).length;
      out.push(`<span class='${clockState.power ? "brass" : "alloy"}'>It is storing <b>${displayPower(clockState.power)}</b> of shared power, and <b>${n}</b> clockwork structure${n === 1 ? " is" : "s are"} in range.</span>`);
      if (user instanceof Cyborg) out.push(`<span class='brass'>You can recharge from the ${this.sigilName} by crossing it.</span>`);
    }
    return out;
  }
  override async sigilEffects(l: Living) {
    if (isServant(l)) {
      if (l instanceof Cyborg) await this.chargeCyborg(l);
    } else if (clockState.power) l.toChat("<span class='brass'>You feel a slight, static shock.</span>");
  }
  cyborgChecks(c: Cyborg, silent = false) {
    const cell = c.cell;
    const say = (m: string) => !silent && c.toChat(`<span class='warning'>${m}</span>`);
    if (!cell) return say("You have no cell!"), false;
    if (!clockState.power) return say("There is no power available across sigils!"), false;
    if (cell.charge > cell.maxcharge - MIN_CLOCKCULT_POWER) return say("You are already at maximum charge!"), false;
    if (hasStatus(c, POWER_REGEN)) return say("You are already regenerating power!"), false;
    return true;
  }
  /** charge_cyborg(): all the network's power or what the cell is missing, given back a tenth a tick */
  async chargeCyborg(c: Cyborg) {
    if (!this.cyborgChecks(c)) return;
    c.toChat(`<span class='brass'>You start to charge from the ${this.sigilName}...</span>`);
    if (!(await c.doAfter(5000, this, { needHands: false })) || !this.cyborgChecks(c, true)) return;
    const cell = c.cell!;
    const giving = Math.min(Math.floor((cell.maxcharge - cell.charge) / MIN_CLOCKCULT_POWER) * MIN_CLOCKCULT_POWER, clockState.power);
    if (adjustClockworkPower(-giving)) {
      c.visibleMessage(`<span class='warning'>${e(c.name)} glows a brilliant orange!</span>`);
      c.color = "#EC8A2D";
      applyStatus(c, POWER_REGEN, giving * 0.1);
      // animate(color = previous_color) fades it over ten seconds; update_atom_colour() settles it
      c.addTimer(() => c.updateAtomColour(), 10000);
    }
  }
}
world.events.on("clockPowerChanged", () => {
  for (const o of clockObjects) if (o instanceof SigilTransmission) o.updateGlow();
});

/** /datum/status_effect/cyborg_power_regen: ten ticks, each giving the cell its share */
const POWER_REGEN = "power_regen";
defineStatus({
  id: POWER_REGEN,
  duration: 10000,
  alert: "power_regen",
  apply(s, perTick) {
    s.data.powerToGive = typeof perTick === "number" ? perTick : 0;
  },
  tick(s) {
    const cyborg = s.owner;
    if (!(cyborg instanceof Cyborg) || !cyborg.cell) return void removeStatus(cyborg, POWER_REGEN);
    cyborg.playSound("sound/effects/light_flicker.ogg", 50, true);
    cyborg.cell.give(Number(s.data.powerToGive));
  },
});

/** Vitality Matrix: drains heretics to heal (and revive) servants */
export class SigilVitality extends Sigil {
  override type = "/obj/effect/clockwork/sigil/vitality";
  override clockworkDesc = "A sigil that will drain non-Servants that remain on it. Servants that remain on it will be healed if it has any vitality drained.";
  override affectsServants = true;
  override statAffected = Stat.Dead;
  override resistString = "glows shimmering yellow";
  override sigilName = "Vitality Matrix";
  reviveCost = 150;
  active = false;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      out.push(`<span class='${clockState.vitality ? "inathneq_small" : "alloy"}'>It has access to <b>${clockState.ratvarAwakens ? "INFINITE" : Math.round(clockState.vitality)}</b> units of vitality.</span>`);
      out.push(clockState.ratvarAwakens ? "<span class='inathneq_small'>It can revive Servants at no cost!</span>" : `<span class='inathneq_small'>It can revive Servants at a cost of <b>${this.reviveCost}</b> vitality.</span>`);
    }
    return out;
  }
  /** Servants whose player isn't there, already asked after */
  private readonly polled = new WeakSet<Living>();
  /** A willing ghost takes the place of a servant whose player isn't there */
  private async replaceInactive(l: Living): Promise<void> {
    if (this.polled.has(l)) return;
    this.polled.add(l);
    const candidates = await pollGhostCandidates(`Do you want to play as a ${l.name}, an inactive clock cultist?`, SpecialRole.ServantOfRatvar, { beSpecialFlag: SpecialRole.ServantOfRatvar, pollTime: 5000 });
    this.polled.delete(l);
    if (!candidates.length || l.destroyed || l.client && !l.client.isAfk()) return;
    const C = pick(candidates);
    l.toChat("<span class='userdanger'>Your physical form has been taken over by another soul due to your inactivity! Ahelp if you wish to regain your form!</span>");
    messageAdminsHtml(`${e(C.userkey)} has taken control of (${e(keyName(l))}) to replace an inactive clock cultist.`);
    l.ghostize(false);
    C.setMob(l);
    const t = this.getTurf();
    if (t) world.spawn("/obj/effect/temp_visual/ratvar/sigil/vitality", t);
    l.playSound("sound/magic/staff_healing.ogg", 50, true);
    l.visibleMessage(`<span class='warning'>${e(l.name)}'s eyes suddenly open wide, gleaming with renewed vigor for the cause!</span>`, `<span class='inathneq'>"${e(text2ratvar("Awaken!"))}"</span>`);
  }
  override async sigilEffects(l: Living) {
    if (this.active) return;
    this.alpha = 255;
    await new Promise<void>((r) => this.addTimer(r, 1000));
    const t = this.getTurf();
    let consumed = false;
    let cycle = 3;
    const stillOn = () => !l.destroyed && !this.destroyed && l.getTurf() === t && !l.buckledTo;
    while (stillOn() && (!isServant(l) || clockState.ratvarAwakens || clockState.vitality > 0)) {
      this.active = true;
      if (++cycle >= 4) {
        if (t) world.spawn("/obj/effect/temp_visual/ratvar/sigil/vitality", t);
        cycle = 0;
      }
      if (!isServant(l)) {
        let drained = 0;
        if (l.stat === Stat.Dead && !consumed) {
          consumed = true;
          drained = l.maxHealth;
          l.playSound("sound/magic/wandodeath.ogg", 50, true);
          l.visibleMessage(`<span class='warning'>${e(l.name)} collapses in on themselves as ${e(this.name)} flares bright blue!</span>`);
          l.toChat(`<span class='inathneq_large'>"${e(text2ratvar("Your life will not be wasted."))}"</span>`);
          if (l instanceof Human) for (const it of [...l.held, ...Object.values(l.slots)]) if (it) { l.unequip(it, true); it.forceMove(t); }
          l.dust();
        } else drained = l.adjustToxLoss(!clockState.ratvarAwakens && l.stat === Stat.Conscious ? 1 : 1.5);
        if (!drained) break;
        clockState.vitality += drained;
      } else {
        if (l.stat === Stat.Dead) {
          // No cost if Ratvar is summoned, or to revive a convert who killed themselves
          const cost = clockState.ratvarAwakens || l.suiciding ? 0 : this.reviveCost;
          const ghost = findGhost(l);
          if (clockState.vitality >= cost && (ghost || l.client)) {
            if (hasStatus(l, "ichorial_stain")) {
              this.visibleMessage(`<span class='boldwarning'>${e(this.name)} strains, but nothing happens...</span>`);
              const puller = l.pulledBy;
              if (puller instanceof Mob) puller.toChat(`<span class='userdanger'>${e(l.name)} was already revived recently by a vitality matrix! Wait a bit longer!</span>`);
            } else {
              l.revive(true, true);
              if (ghost?.mob instanceof Observer) ghost.mob.reenterCorpse();
              if (t) world.spawn("/obj/effect/temp_visual/ratvar/sigil/vitality", t);
              l.playSound("sound/magic/staff_healing.ogg", 50, true);
              l.toChat(`<span class='inathneq'>"${e(text2ratvar("You will be okay, child."))}"</span>`);
              applyStatus(l, "ichorial_stain");
              clockState.vitality -= cost;
            }
          }
          break;
        }
        if ((!l.client || l.client.isAfk())) void this.replaceInactive(l);
        let forCycle = 3;
        if (!clockState.ratvarAwakens) forCycle = Math.min(clockState.vitality, l.stat === Stat.Conscious ? 2 : 3);
        const used = l.healOrderedDamage(forCycle, ["clone", "tox", "burn", "brute", "oxy"]);
        if (!used) break;
        if (!clockState.ratvarAwakens) clockState.vitality -= used;
      }
      await new Promise<void>((r) => this.addTimer(r, 200));
    }
    this.active = false;
    this.alpha = 75;
  }
}

// ---- the integration cog: a cult power siphon in an APC (clock_items/integration_cog.dm) ----
/** COG_MAX_SIPHON_THRESHOLD: the cog won't take from a cell at or below this fraction of its charge */
const COG_MAX_SIPHON_THRESHOLD = 0.25;
export class IntegrationCog extends ClockworkItem {
  override type = "/obj/item/clockwork/integration_cog";
  apc: Apc | null = null;
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
  /** Siphons about 10 W a second from the APC's cell, or 5 W once the cell is low */
  process() {
    if (!this.apc) {
      if (this.loc?.isType("/obj/machinery/power/apc")) this.apc = this.loc as Apc;
      else return PROCESS_KILL;
    } else {
      const cell = this.apc.cell;
      if (cell && cell.charge / cell.maxcharge > COG_MAX_SIPHON_THRESHOLD) {
        cell.use(1);
        adjustClockworkPower(2);
      } else adjustClockworkPower(1);
    }
    return undefined;
  }
}
// The APC installs the cog (apc.dm attackby) and starts it siphoning
world.events.on("integrationCogInstalled", (cog: Item) => {
  if (cog instanceof IntegrationCog) SSfastprocess.processing.add(cog);
});
// is_servant_of_ratvar(), for code that can't import the cult
world.events.on("isServantOfRatvar", (m: Mob, out: { servant: boolean }) => {
  if (isServant(m)) out.servant = true;
});
export function apcHasCog(apc: Apc) {
  return !!apc.integrationCog;
}

// ---- wraith spectacles: true sight, at the cost of your eyes ----
export class WraithSpectacles extends Clothing {
  override type = "/obj/item/clothing/glasses/wraith_spectacles";
  darknessView = 2;
  override initialize() {
    super.initialize();
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override attackSelf(user: Mob) {
    this.up = !this.up;
    user.toChat(`<span class='notice'>You push ${e(this.name)} ${this.up ? "up out of" : "down into"} your face.</span>`);
    if (!(user instanceof Human) || user.slots.glasses !== this) return;
    this.setVisionVars(user);
    world.events.emit("equipChanged", user);
    if (!this.up) this.lookThrough(user, "push the spectacles down", !clockState.ratvarAwakens, false);
  }
  /** set_vision_vars(): true sight for servants, and nothing at all for anyone else */
  private setVisionVars(user: Mob) {
    const sees = !this.up && isServant(user);
    this.tint = this.up || sees ? 0 : 3;
    this.visionFlags = sees ? SEE_TURFS | SEE_MOBS | SEE_OBJS : 0;
    this.lightingAlpha = sees ? LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE : null;
    this.darknessView = sees ? 3 : 2;
    if (!(user instanceof Carbon)) return;
    Carbon.updateTintHook?.(user);
    user.updateSight();
  }
  /** blind_cultist(): Nar'Sie's dogs lose their eyes */
  blindCultist(v: Human) {
    if (!isCultist(v)) return false;
    v.toChat("<span class='heavy_brass'>\"It looks like Nar'Sie's dogs really don't value their eyes.\"</span>");
    v.toChat("<span class='userdanger'>Your eyes explode with horrific pain!</span>");
    v.emote("scream");
    const eyes = getOrgan(v, "eye_sight");
    eyes?.setDamage(eyes.maxHealth);
    v.eyeBlurry += 30;
    v.eyeBlind += 30;
    return true;
  }
  /** What whoever has them over their eyes sees, and what it does to them */
  private lookThrough(user: Human, action: string, hurts: boolean, puttingOn: boolean) {
    if (user.hasTrait(Trait.Blind)) return user.toChat("<span class='heavy_brass'>\"You're blind, idiot. Stop embarrassing yourself.\"</span>");
    if (this.blindCultist(user)) return;
    // Only now: the glass is opaque to anyone else, and they'd be told they are blind
    if (puttingOn) this.setVisionVars(user);
    if (!isServant(user)) return user.toChat(`<span class='heavy_brass'>You ${action}, but you can't see through the glass.</span>`);
    user.toChat(`<span class='heavy_brass'>${action.startsWith("push") ? `You ${action}, and` : `As you ${action},`} all is revealed to you.${hurts ? " Your eyes begin to itch - you cannot do this for long." : ""}</span>`);
    const ws = hasStatus(user, "wraith_spectacles");
    if (ws) wraithEyeDamage(ws);
    else applyStatus(user, "wraith_spectacles");
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "glasses" || this.up || !(user instanceof Human)) return;
    this.lookThrough(user, "put on the spectacles", !clockState.ratvarAwakens && !clockState.ratvarApproaches, true);
  }
}
/** The alert's description, worked out as it's looked at */
function wraithAlertDesc(s: StatusEffect): string {
  const h = s.owner;
  if (!(h instanceof Human)) return "";
  const worn = h.slots.glasses instanceof WraithSpectacles;
  const looking = worn && !(h.slots.glasses as WraithSpectacles).up;
  const bold = (text: string | number) => `<font color=#DAAA18><b>${text}</b></font>`;
  let desc = looking ? bold("You are wearing wraith spectacles!") : `You are ${worn ? "" : "not "}wearing wraith spectacles.`;
  desc += `<br>You have taken ${bold(Number(s.data.done ?? 0))} eye damage from them.<br>`;
  if (h.hasTrait(Trait.Nearsight)) desc += `${bold("You are nearsighted!")}<br>`;
  else if (looking) desc += `You will become nearsighted at ${bold(WRAITH_NEARSIGHT_BREAKPOINT)} eye damage.<br>`;
  if (h.hasTrait(Trait.Blind)) desc += bold("You are blind!");
  else if (looking) desc += `You will become blind at ${bold(WRAITH_BLIND_BREAKPOINT)} eye damage.`;
  return desc;
}
/** The eye damage the spectacles have to do before their wearer goes nearsighted, then blind */
const WRAITH_NEARSIGHT_BREAKPOINT = 30;
const WRAITH_BLIND_BREAKPOINT = 45;
function wraithEyeDamage(s: StatusEffect) {
  const h = s.owner;
  if (!(h instanceof Human) || h.hasTrait(Trait.Blind)) return;
  const eyes = getOrgan(h, "eye_sight");
  eyes?.applyDamage(0.5);
  const done = ((s.data.done as number) ?? 0) + 0.5;
  s.data.done = done;
  if (done >= 20) h.eyeBlurry += 2;
  if (done >= WRAITH_NEARSIGHT_BREAKPOINT) {
    if (!h.hasTrait(Trait.Nearsight)) h.toChat("<span class='nzcrentr'>Your vision doubles, then trembles. Darkness begins to close in. You can't keep this up!</span>");
    h.becomeNearsighted("eye_damage");
  }
  if (done >= WRAITH_BLIND_BREAKPOINT) {
    if (!h.hasTrait(Trait.Blind)) h.toChat("<span class='nzcrentr_large'>A piercing white light floods your vision. Suddenly, all goes dark!</span>");
    eyes?.applyDamage(eyes.maxHealth);
  }
  if (prob(Math.min(20, 5 + done))) h.toChat("<span class='nzcrentr_small'><i>Your eyes continue to burn.</i></span>");
}
defineStatus({
  id: "wraith_spectacles",
  duration: -1,
  tickInterval: 2000,
  alert: "wraith_spectacles",
  alertDesc: wraithAlertDesc,
  apply(s) {
    if (!(s.owner instanceof Human)) return false;
    s.data.done = 0;
    wraithEyeDamage(s);
  },
  tick(s) {
    const h = s.owner;
    if (!(h instanceof Human)) return void removeStatus(h, "wraith_spectacles");
    const g = h.slots.glasses;
    const eyes = getOrgan(h, "eye_sight");
    if (g instanceof WraithSpectacles && !g.up && !clockState.ratvarAwakens && !clockState.ratvarApproaches) return wraithEyeDamage(s);
    const done = (s.data.done as number) ?? 0;
    if (clockState.ratvarAwakens) {
      h.cureNearsighted("eye_damage");
      h.cureBlind("eye_damage");
      eyes?.applyDamage(-done);
      s.data.done = 0;
    } else if (prob(50) && done) {
      eyes?.applyDamage(-1);
      s.data.done = Math.max(0, done - 1);
    }
    if (!s.data.done) removeStatus(h, "wraith_spectacles");
  },
});

// ---- replicant manacles: like zipties, and they break when removed ----
export class ClockworkManacles extends Handcuffs {
  override type = "/obj/item/restraints/handcuffs/clockwork";
  override itemFlags = DROPDEL;
}
// However they come off, they come apart (DROPDEL deletes them as they're dropped)
world.events.on("itemUnequipped", (item: Item, user: Mob) => {
  if (item instanceof ClockworkManacles) {
    user.visibleMessage(`<span class='danger'>${e(user.name)}'s ${e(item.name)} come apart at the seams!</span>`, `<span class='userdanger'>Your ${e(item.name)} break apart as they're removed!</span>`, undefined, user);
  } else if (item instanceof ClockworkSlab) item.unequippedBy(user);
});

// ---- Kindle's bolt ----
export class KindleBolt extends Projectile {
  override type = "/obj/item/projectile/kindle";
  override nodamage = true;
  override range = 3;
  override destroy() {
    this.visibleMessage(`<span class='warning'>${e(this.name)} flickers out!</span>`);
    super.destroy();
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Living) {
      if (isServant(target) || target.stat || hasStatus(target, "kindle")) return BulletAct.Hit;
      const anti = antiMagicCheck(target);
      target.playSound("sound/magic/fireball.ogg", 50, true, 0, { frequency: 1.25 });
      if (anti) {
        if (anti instanceof Item) target.visibleMessage(`<span class='warning'>${e(target.name)}'s eyes flare with dim light!</span>`, `<span class='userdanger'>Your ${e(anti.name)} glows white-hot against you as it absorbs ${e(this.name)}'s power!</span>`);
        else if (anti instanceof Mob) target.visibleMessage(`<span class='warning'>${e(target.name)}'s eyes flare with dim light!</span>`);
        target.playSound("sound/weapons/sear.ogg", 50, true);
      } else {
        target.visibleMessage(`<span class='warning'>${e(target.name)}'s eyes blaze with brilliant light!</span>`, "<span class='userdanger'>Your vision suddenly screams with white-hot light!</span>");
        target.paralyze(1500);
        applyStatus(target, "kindle");
        target.flashAct(1, true);
        if (isCultist(target)) target.adjustFireLoss(15);
      }
    }
    // the parent's result is thrown away: the kindle hit returns nothing
    super.onHit(target, blocked);
    return false;
  }
}

// ---- status effects ----
defineStatus({
  id: "belligerent",
  duration: 7000,
  tickInterval: 100,
  statusType: "replace",
  alert: "belligerent",
  apply: (s) => belligerentToggle(s, true),
  tick(s) {
    if (!belligerentToggle(s)) removeStatus(s.owner, "belligerent");
  },
  remove(s) {
    if (s.owner.moveIntent === "walk") s.owner.moveIntent = "run";
  },
});
function belligerentToggle(s: StatusEffect, force = false) {
  const o = s.owner;
  if (!(o instanceof Carbon) || isServant(o) || antiMagicCheck(o, true, false, false, 0)) return false;
  if (force || o.moveIntent !== "walk") {
    if (clockState.ratvarAwakens) o.paralyze(2000);
    const dmg = isCultist(o) ? 10 : 2;
    o.applyDamage(dmg * 0.5, "burn", "l_leg");
    o.applyDamage(dmg * 0.5, "burn", "r_leg");
  }
  if (o.moveIntent !== "walk") {
    o.toChat(isCultist(o) ? "<span class='warning'>Your legs burn with pain!</span>" : "<span class='warning'>Your legs shiver with pain!</span>");
    o.moveIntent = "walk";
    o.updateHud();
  }
  return true;
}
defineStatus({
  id: "vanguard",
  duration: 20000,
  tickInterval: 500,
  statusType: "replace",
  alert: "vanguard",
  alertDesc(s) {
    const absorbed = s.owner.stunAbsorption.get("vanguard")?.absorbed ?? 0;
    const desc = `You're absorbing stuns! 25% of all stuns taken will affect you after this effect ends.<br><b>${Math.floor(absorbed / 1000)}</b> seconds of stuns held back.`;
    return clockState.ratvarAwakens ? desc : `${desc}<br><b>${Math.floor(Math.min(absorbed / 4000, 20))}</b> seconds of stun will affect you.`;
  },
  apply(s) {
    const o = s.owner;
    log(LogCategory.Attack, `${o.userkey}/${o.name} gained Vanguard stun immunity`);
    o.addStunAbsorption("vanguard", Infinity, 1, "'s yellow aura momentarily intensifies!", "Your ward absorbs the stun!", " radiating with a soft yellow light!");
    o.visibleMessage(`<span class='warning'>${e(o.name)} begins to faintly glow!</span>`, "<span class='brass'>You will absorb all stuns for the next twenty seconds.</span>", undefined, o);
    o.stunnedUntil = o.knockdownUntil = o.paralyzedUntil = 0;
    o.updateMobility();
  },
  remove(s) {
    const o = s.owner;
    const v = o.stunAbsorption.get("vanguard");
    let blocked = 0;
    if (v) {
      blocked = Math.floor(Math.min(v.absorbed * 0.25, 40000));
      v.endTime = 0;
    }
    if (o.stat === Stat.Dead) return;
    let msg = "<span class='warning'>You feel your Vanguard quietly fade...</span>";
    const others = [...o.stunAbsorption.values()].some((a) => a !== v && a.endTime > world.time && a.priority > (v?.priority ?? 0));
    if (!clockState.ratvarAwakens && blocked && !others) {
      o.paralyze(blocked);
      msg = "<span class='boldwarning'>The weight of the Vanguard's protection crashes down upon you!</span>";
      if (blocked >= 30000) {
        msg += "<br><span class='userdanger'>You faint from the exertion!</span>";
        o.unconscious(blocked * 2);
      }
    } else blocked = 0;
    o.visibleMessage(`<span class='warning'>${e(o.name)}'s glowing aura fades!</span>`, msg, undefined, o);
    log(LogCategory.Attack, `${o.userkey}/${o.name} lost Vanguard stun immunity${blocked ? ` and was stunned for ${blocked}` : ""}`);
  },
});
defineStatus({
  id: "kindle",
  duration: 10000,
  tickInterval: 500,
  alert: "kindle",
  apply(s) {
    s.data.oldHealth = s.owner.health;
  },
  tick(s) {
    const o = s.owner;
    o.paralyze(1500);
    if (o instanceof Carbon) {
      o.silent = Math.max(2, o.silent);
      o.stuttering = Math.max(5, o.stuttering);
    }
    const diff = (s.data.oldHealth as number) - o.health;
    if (!diff) return;
    o.visibleMessage(`<span class='warning'>The light in ${e(o.name)}'s eyes dims as they're harmed!</span>`, "<span class='boldannounce'>The dazzling lights dim as you're harmed!</span>", undefined, o);
    s.expires -= diff * 2;
    s.data.oldHealth = o.health;
  },
  remove(s) {
    s.owner.visibleMessage(`<span class='warning'>The light in ${e(s.owner.name)}'s eyes fades!</span>`, "<span class='boldannounce'>You snap out of your daze!</span>", undefined, s.owner);
  },
});
defineStatus({
  id: "ichorial_stain",
  duration: 60000,
  alert: "ichorial_stain",
  examineText: "<span class='warning'>SUBJECTPRONOUN is drenched in thick, blue ichor!</span>",
  apply(s) {
    s.owner.visibleMessage(`<span class='danger'>${e(s.owner.name)} gets back up, their body dripping blue ichor!</span>`, "<span class='userdanger'>Thick blue ichor covers your body; you can't be revived like this again until it dries!</span>", undefined, s.owner);
  },
  remove(s) {
    s.owner.visibleMessage(`<span class='danger'>The blue ichor on ${e(s.owner.name)}'s body dries out!</span>`, "<span class='boldnotice'>The ichor on your body is dry - you can now be revived by vitality matrices again!</span>", undefined, s.owner);
  },
});

// ---- the slab abilities (slab_abilities.dm) ----
/** Hateful Manacles: replicant handcuffs on the target */
class HatefulManaclesAbility extends SlabAbility {
  override type = "/obj/effect/proc_holder/slab/hateful_manacles";
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom) {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser!;
    if (!this.userTurf()) return true;
    if (target instanceof Carbon && target.adjacent(user)) {
      const L = target;
      if (isServant(L)) return user.toChat(`<span class='neovgre'>"${pTheyre(L, true)} a servant."</span>`), true;
      if (L.stat) return user.toChat("<span class='neovgre'>\"There is use in shackling the dead, but for examples.\"</span>"), true;
      if (L.handcuffed instanceof ClockworkManacles) return user.toChat(`<span class='neovgre'>"${pTheyre(L, true)} already helpless, no?"</span>`), true;
      this.playSound("sound/weapons/handcuffs.ogg", 30, true);
      user.visibleMessage(`<span class='danger'>${e(user.name)} begins forming manacles around ${e(L.name)}'s wrists!</span>`, `<span class='neovgre_small'>You begin shaping replicant alloy into manacles around ${e(L.name)}'s wrists...</span>`, undefined, user);
      L.toChat(`<span class='userdanger'>${e(user.name)} begins forming manacles around your wrists!</span>`);
      this.inProgress = true;
      void user.doMob(L, 3000).then((ok) => {
        this.inProgress = false;
        if (ok) {
          if (!(L.handcuffed instanceof ClockworkManacles)) {
            const cuffs = world.spawn<Item>("/obj/item/restraints/handcuffs/clockwork", L);
            L.cuffHands(cuffs);
            user.toChat(`<span class='neovgre_small'>You shackle ${e(L.name)}.</span>`);
            log(LogCategory.Attack, `${user.userkey}/${user.name} handcuffed ${L.userkey ?? "npc"}/${L.name}`);
          }
        } else user.toChat(`<span class='warning'>You fail to shackle ${e(L.name)}.</span>`);
        this.successful = true;
        this.removeRangedAbility();
      });
    }
    return true;
  }
  private playSound(file: string, vol: number, vary: boolean) {
    this.rangedAbilityUser?.playSound(file, vol, vary);
  }
}
/** Sentinel's Compromise: a servant's brute, burn and oxygen damage becomes half as much toxin */
class CompromiseAbility extends SlabAbility {
  override type = "/obj/effect/proc_holder/slab/compromise";
  override rangedMousepointer = "icons/effects/compromise_target";
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom) {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser!;
    const T = this.userTurf();
    if (!T) return true;
    if (target instanceof Living && world.inView(T, target)) {
      const L = target;
      if (!isServant(L)) return user.toChat(`<span class='inathneq'>"${e(L.name)} does not yet serve Ratvar."</span>`), true;
      if (L.stat === Stat.Dead) return user.toChat(`<span class='inathneq'>"${pTheyre(L, true)} dead. ${text2ratvar("Oh, child. To have your life cut short...")}"</span>`), true;
      const brute = L.getBruteLoss();
      const burn = L.getFireLoss();
      const oxy = L.getOxyLoss();
      const total = brute + burn + oxy;
      const reagents = (L as Living & { reagents?: { amount(path: string): number; remove(path: string, amount: number): void } }).reagents;
      const hasHolyWater = (reagents?.amount("/datum/reagent/water/holywater") ?? 0) > 0;
      if (!total && !hasHolyWater) return user.toChat(`<span class='inathneq'>"${e(L.name)} is unhurt and untainted."</span>`), true;
      this.successful = true;
      user.toChat(`<span class='brass'>You bathe ${L === user ? "yourself" : e(L.name)} in Inath-neq's power!</span>`);
      const targetTurf = L.getTurf();
      // One glow per twenty damage healed
      const severity = Math.max(Math.round(total * 0.05), 1);
      for (let i = 0; i < severity; i++) world.spawn("/obj/effect/temp_visual/heal", targetTurf, { color: "#1E8CE1" });
      if (total) {
        L.adjustBruteLoss(-brute);
        L.adjustFireLoss(-burn);
        L.adjustOxyLoss(-oxy);
        L.adjustToxLoss(total * 0.5, true, true);
        clockworkSay(user, text2ratvar(`${hasHolyWater ? "Heal tainted" : "Mend wounded"} flesh!`));
        log(LogCategory.Attack, `${user.userkey}/${user.name} healed ${L.userkey ?? "npc"}/${L.name} with Sentinel's Compromise`);
        L.visibleMessage(`<span class='warning'>A blue light washes over ${e(L.name)}, ${hasHolyWater ? `causing ${pThem(L)} to briefly glow as it mends` : " mending"} ${pTheir(L)} bruises and burns!</span>`, `<span class='heavy_brass'>You feel Inath-neq's power healing your wounds${hasHolyWater ? " and purging the darkness within you" : ""}, but a deep nausea overcomes you!</span>`, undefined, L);
      } else {
        clockworkSay(user, text2ratvar("Purge foul darkness!"));
        log(LogCategory.Attack, `${user.userkey}/${user.name} purged ${L.userkey ?? "npc"}/${L.name} of holy water with Sentinel's Compromise`);
        L.visibleMessage(`<span class='warning'>A blue light washes over ${e(L.name)}, causing ${pThem(L)} to briefly glow!</span>`, "<span class='heavy_brass'>You feel Inath-neq's power purging the darkness within you!</span>", undefined, L);
      }
      targetTurf?.playSound("sound/magic/staff_healing.ogg", 50, true);
      if (hasHolyWater) reagents!.remove("/datum/reagent/water/holywater", 1000);
      this.removeRangedAbility();
    }
    return true;
  }
}
/** Kindle: a bolt of Ratvar's light */
class KindleAbility extends SlabAbility {
  override type = "/obj/effect/proc_holder/slab/kindle";
  override rangedMousepointer = "icons/effects/volt_target";
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom) {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser!;
    const T = this.userTurf();
    if (!T) return true;
    if (world.inView(T, target)) {
      this.successful = true;
      const U = target.getTurf();
      user.toChat("<span class='brass'>You release the light of Ratvar!</span>");
      clockworkSay(user, text2ratvar("Purge all untruths and honor Engine!"));
      log(LogCategory.Attack, `${user.userkey}/${user.name} fired at ${U?.x},${U?.y},${U?.z} with Kindle`);
      user.playSound("sound/magic/blink.ogg", 50, true, 0, { frequency: 0.5 });
      fireProjectile("/obj/item/projectile/kindle", T, target, caller);
      this.removeRangedAbility();
    }
    return true;
  }
}

// ---- the Driver scripture (scripture_drivers.dm) ----
/** Integration Cog: siphons power from an APC */
class IntegrationCogScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/integration_cog";
}
/** Sigil of Transgression: stuns the next non-servant to cross it and applies Belligerent */
class SigilOfTransgressionScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/sigil_of_transgression";
}
/** Sigil of Submission: converts a non-servant who stays on it */
class SigilOfSubmissionScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/sigil_of_submission";
}
/** Kindle: charges the slab to stun and silence a target */
class KindleScripture extends RangedAbilityScripture {
  static override readonly path = "/datum/clockwork_scripture/ranged_ability/kindle";
  readonly ability = KindleAbility;
}
/** Hateful Manacles: restraints that break on removal */
class HatefulManaclesScripture extends RangedAbilityScripture {
  static override readonly path = "/datum/clockwork_scripture/ranged_ability/hateful_manacles";
  readonly ability = HatefulManaclesAbility;
}
/** Vanguard: twenty seconds of stun immunity, a quarter of it paid back at the end */
class VanguardScripture extends ClockworkScripture {
  static override readonly path = "/datum/clockwork_scripture/vanguard";
  override checkSpecialRequirements() {
    if (!clockState.ratvarAwakens && hasVanguard(this.invoker)) {
      this.invoker.toChat("<span class='warning'>You are already shielded by a Vanguard!</span>");
      return false;
    }
    return true;
  }
  override scriptureEffects() {
    if (clockState.ratvarAwakens) {
      const T = this.invoker.getTurf();
      for (const L of T ? world.mobsInView(T, 7) : []) if (L instanceof Living && L.stat !== Stat.Dead && isServant(L)) applyStatus(L, "vanguard");
    } else applyStatus(this.invoker, "vanguard");
    return true;
  }
}
/** Sentinel's Compromise: heals a servant's damage into half as much toxin */
class SentinelsCompromiseScripture extends RangedAbilityScripture {
  static override readonly path = "/datum/clockwork_scripture/ranged_ability/sentinels_compromise";
  readonly ability = CompromiseAbility;
}
/** Abscond's client colour, #AF0AAF */
const ABSCOND_PURPLE = [0xaf / 255, 0, 0, 0, 0x0a / 255, 0, 0, 0, 0xaf / 255, 0, 0, 0];
/** animate(client, color = ..., time = ...) from wherever the view is now */
function animateClientColour(m: Mob, from: number[] | null, to: number[] | null, ms: number) {
  m.client?.sendFx({ kind: "color", colorSteps: [{ matrix: from, ms: 0 }, { matrix: to, ms }] });
}

/** Abscond: back to Reebe, with whatever's being pulled, for a price */
class AbscondScripture extends ClockworkScripture {
  static override readonly path = "/datum/clockwork_scripture/abscond";
  private clientColor: number[] | null = null;
  override checkSpecialRequirements() {
    if (isReebe(this.invoker.z)) {
      this.invoker.toChat("<span class='danger'>You're already at Reebe.</span>");
      return false;
    }
    return true;
  }
  override recital() {
    this.clientColor = this.invoker.clientColours[0]?.colour ?? null;
    animateClientColour(this.invoker, this.clientColor, ABSCOND_PURPLE, 5000);
    return super.recital();
  }
  override scriptureEffects() {
    const invoker = this.invoker;
    const takePulling = invoker.pulling instanceof Living && hasClockworkPower(ABSCOND_ABDUCTION_COST);
    const ark = clockState.ark;
    const T = ark ? ark.getTurf()?.getStep(SOUTH) : pick(clockState.servantSpawns).getTurf();
    invoker.visibleMessage(`<span class='warning'>${e(invoker.name)} flickers and phases out of existence!</span>`, "<span class='bold sevtug_small'>You feel a dizzying sense of vertigo as you're yanked back to Reebe!</span>", undefined, invoker);
    T!.visibleMessage(`<span class='warning'>${e(invoker.name)} flickers and phases into existence!</span>`);
    invoker.playSound("sound/magic/magic_missile.ogg", 50, true);
    T!.playSound("sound/magic/magic_missile.ogg", 50, true);
    doSparks(5, true, invoker);
    doSparks(5, true, T!);
    if (takePulling) {
      adjustClockworkPower(-this.specialPowerCost);
      invoker.pulling!.forceMove(T!);
    }
    invoker.forceMove(T!);
    animateClientColour(invoker, ABSCOND_PURPLE, this.clientColor, 2500);
    return true;
  }
  override scriptureFail() {
    if (this.invoker) animateClientColour(this.invoker, ABSCOND_PURPLE, this.clientColor, 1000);
  }
}
/** Replicant: a new clockwork slab */
class ReplicantScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/replicant";
}
/** Wraith Spectacles: true sight at the cost of the eyes */
class WraithSpectaclesScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/wraith_spectacles";
}
for (const cls of [IntegrationCogScripture, SigilOfTransgressionScripture, SigilOfSubmissionScripture, KindleScripture, HatefulManaclesScripture, VanguardScripture, SentinelsCompromiseScripture, AbscondScripture, ReplicantScripture, WraithSpectaclesScripture]) registerScripture(cls);

registerType("/obj/item/clockwork", ClockworkItem);
registerType("/obj/item/clockwork/slab", ClockworkSlab);
registerType("/obj/item/clockwork/integration_cog", IntegrationCog);
registerType("/obj/item/clothing/glasses/wraith_spectacles", WraithSpectacles);
registerType("/obj/item/restraints/handcuffs/clockwork", ClockworkManacles);
registerType("/obj/item/projectile/kindle", KindleBolt);
registerType("/obj/effect/clockwork/sigil", Sigil);
registerType("/obj/effect/clockwork/sigil/transgression", SigilTransgression);
registerType("/obj/effect/clockwork/sigil/submission", SigilSubmission);
registerType("/obj/effect/clockwork/sigil/transmission", SigilTransmission);
registerType("/obj/effect/clockwork/sigil/vitality", SigilVitality);
