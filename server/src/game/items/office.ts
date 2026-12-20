// Folders and clipboards, curtains, the kitchen meat spike, electropacks, shock kits and electric chairs,
// and coins
import { Assembly } from "./assembly";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import type { Overlay } from "@vmstation/shared";
import { Structure } from "../objects/structures";
import { Chair } from "../objects/chairs";
import { POWER_EQUIP } from "../../engine/area";
import { doSparks } from "../effects/effects";
import type { Signal } from "../radio_frequency";
import { CARDINALS, SOUTH } from "@vmstation/shared";
import { newStack } from "./items";
import { addSplatterFloor } from "../objects/cleanables";
import { Living } from "../mobs/living";
import { addFingerprint, transferFingerprints } from "../forensics";
import { Carbon, Human } from "../mobs/human";
import { SSradio, RADIO_SIGNALER } from "../radio_frequency";
import { FREQ_ELECTROPACK, formatFrequency, sanitizeFrequency } from "../communications";
import { distance } from "../../engine/movable";
import { closeUIFor, openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { prompts } from "../input";
import { pick, rand, theName } from "../util";
import { setSuicide, suicideLog } from "../mobs/suicide";

import { Intent } from "../../engine/mob";

/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

// ---- folders ----
/** The folders that come with documents inside */
const FOLDER_DOCUMENTS: ReadonlyMap<string, string> = new Map([
  ["/obj/item/folder/documents", "/obj/item/documents/nanotrasen"],
  ["/obj/item/folder/syndicate/red", "/obj/item/documents/syndicate/red"],
  ["/obj/item/folder/syndicate/blue", "/obj/item/documents/syndicate/blue"],
  ["/obj/item/folder/syndicate/mining", "/obj/item/documents/syndicate/mining"],
]);

/** href links in a browse window: the Topic() of the item */
const topicLink = (label: string, params: Record<string, unknown>) => `<A href='#' data-act='topic' data-p='${escapeHtml(JSON.stringify(params))}'>${label}</A>`;

/** /obj/item/folder */
export class Folder extends Item implements UIHost {
  override type = "/obj/item/folder";
  uiKind = "browse";
  uiSize: [number, number] = [400, 300];
  override initialize() {
    super.initialize();
    const documents = FOLDER_DOCUMENTS.get(this.type);
    if (!documents) return;
    world.spawn(documents, this);
    this.updateIcon();
  }
  override buildOverlays() {
    return this.contents.length ? [{ icon: this.icon, state: "folder_paper" }] : [];
  }
  override async attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/paper") || W.isType("/obj/item/photo") || W.isType("/obj/item/documents")) {
      if (!user.transferItemTo(W, this)) return false;
      user.toChat(`<span class='notice'>You put ${escapeHtml(W.name)} into ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
    } else if (W.isType("/obj/item/pen")) {
      if (!user.isLiterate()) {
        user.toChat(`<span class='notice'>You scribble illegibly on the cover of ${escapeHtml(this.name)}!</span>`);
        return false;
      }
      const nName = escapeHtml((await prompts.text(user, "Folder Labelling", "What would you like to label the folder?", 1024)) ?? "").slice(0, MAX_NAME_LEN - 1);
      if (user instanceof Living && user.canUseTopic(this, true)) this.name = `folder${nName ? ` - '${nName}'` : ""}`;
    }
    // Nothing else is done with it, and afterattack() follows either way
    return false;
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
    addFingerprint(this, user);
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse() {
    return true;
  }
  uiData() {
    let dat = "";
    for (const I of this.contents) if (I instanceof Item) dat += `${topicLink("Remove", { remove: I.id })} - ${topicLink(escapeHtml(I.name), { read: I.id })}<BR>`;
    return { html: dat };
  }
  uiAct(usr: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (usr.stat || usr.restrained()) return false;
    if (this.loc !== usr) return false;
    if (params.remove !== undefined) {
      const I = this.contents.find((c) => c.id === Number(params.remove));
      if (I instanceof Item) {
        I.forceMove(usr.loc);
        usr.putInHands(I);
      }
    }
    if (params.read !== undefined) {
      const I = this.contents.find((c) => c.id === Number(params.read));
      if (I instanceof Item) usr.examinate(I);
    }
    // Update everything
    this.updateIcon();
    return true;
  }
}

// ---- clipboards ----
/** /obj/item/clipboard */
export class Clipboard extends Item implements UIHost {
  override type = "/obj/item/clipboard";
  uiKind = "browse";
  uiSize: [number, number] = [400, 300];
  /** The stored pen. */
  haspen: Item | null = null;
  /** The topmost piece of paper. */
  toppaper: Item | null = null;
  override initialize() {
    this.updateIcon();
    super.initialize();
  }
  override destroy() {
    this.haspen?.qdel();
    this.haspen = null;
    this.toppaper?.qdel();
    this.toppaper = null;
    super.destroy();
  }
  override buildOverlays() {
    const o = [];
    if (this.toppaper) {
      o.push({ icon: this.icon, state: this.toppaper.iconState });
      o.push(...this.toppaper.buildOverlays());
    }
    if (this.haspen) o.push({ icon: this.icon, state: "clipboard_pen" });
    o.push({ icon: this.icon, state: "clipboard_over" });
    return o;
  }
  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/paper")) {
      if (!user.transferItemTo(W, this)) return true;
      this.toppaper = W;
      user.toChat(`<span class='notice'>You clip the paper onto the ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
    } else if (this.toppaper) {
      const held = user.getActiveHeld();
      if (held) this.toppaper.attackBy(held, user);
      this.updateIcon();
    }
    // Falls through to afterattack() either way
    return false;
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
    addFingerprint(this, user);
  }
  uiTitle() {
    return "Clipboard";
  }
  uiCanUse() {
    return true;
  }
  uiData() {
    let dat = "";
    if (this.haspen) dat += `${topicLink("Remove Pen", { pen: 1 })}<BR><HR>`;
    else dat += `${topicLink("Add Pen", { addpen: 1 })}<BR><HR>`;
    // The topmost paper. You can't organise contents directly in byond, so this is what we're stuck with. -Pete
    if (this.toppaper) {
      const P = this.toppaper;
      dat += `${topicLink("Write", { write: P.id })} ${topicLink("Remove", { remove: P.id })} - ${topicLink(escapeHtml(P.name), { read: P.id })}<BR><HR>`;
      for (const Q of this.contents) {
        if (Q === this.toppaper || !Q.isType("/obj/item/paper")) continue;
        dat += `${topicLink("Write", { write: Q.id })} ${topicLink("Remove", { remove: Q.id })} ${topicLink("Move to top", { top: Q.id })} - ${topicLink(escapeHtml(Q.name), { read: Q.id })}<BR>`;
      }
    }
    return { html: dat };
  }
  uiAct(usr: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (usr.stat || usr.restrained()) return false;
    if (this.loc !== usr) return false;
    const inside = (id: unknown) => this.contents.find((c): c is Item => c instanceof Item && c.id === Number(id)) ?? null;
    if (params.pen !== undefined && this.haspen) {
      this.haspen.forceMove(usr.loc);
      usr.putInHands(this.haspen);
      this.haspen = null;
    }
    if (params.addpen !== undefined && !this.haspen) {
      const held = usr.getActiveHeld();
      if (held?.isType("/obj/item/pen")) {
        if (!usr.transferItemTo(held, this)) return true;
        this.haspen = held;
        usr.toChat(`<span class='notice'>You slot ${escapeHtml(held.name)} into ${escapeHtml(this.name)}.</span>`);
      }
    }
    if (params.write !== undefined) {
      const P = inside(params.write);
      const held = usr.getActiveHeld();
      if (P && held) P.attackBy(held, usr);
    }
    if (params.remove !== undefined) {
      const P = inside(params.remove);
      if (P) {
        P.forceMove(usr.loc);
        usr.putInHands(P);
        if (P === this.toppaper) {
          const newtop = this.contents.find((c): c is Item => c instanceof Item && c.isType("/obj/item/paper"));
          this.toppaper = newtop && newtop !== P ? newtop : null;
        }
      }
    }
    if (params.read !== undefined) {
      const P = inside(params.read);
      if (P?.isType("/obj/item/paper")) usr.examinate(P);
    }
    if (params.top !== undefined) {
      const P = inside(params.top);
      if (P) {
        this.toppaper = P;
        usr.toChat(`<span class='notice'>You move ${escapeHtml(P.name)} to the top.</span>`);
      }
    }
    // Update everything
    this.updateIcon();
    return true;
  }
}

// ---- curtains (watercloset.dm) ----
/** SIGN_LAYER, an open curtain's */
const CURTAIN_OPEN_LAYER = 3.4;
/** WALL_OBJ_LAYER, a drawn curtain's */
const CURTAIN_CLOSED_LAYER = 4.25;

/** /obj/structure/curtain: shower curtains. Drawn, they block the way but not the view; crayons recolour them */
export class Curtain extends Structure {
  override type = "/obj/structure/curtain";
  /** icon_type: the icon states' prefix */
  iconType = "bathroom";
  open = true;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  /** toggle() */
  toggle() {
    this.open = !this.open;
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `${this.iconType}-${this.open ? "open" : "closed"}`;
    this.layer = this.open ? CURTAIN_OPEN_LAYER : CURTAIN_CLOSED_LAYER;
    this.density = !this.open;
  }
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.isType("/obj/item/toy/crayon")) {
      const colour = await prompts.colour(user, "Choose Color", "", this.color ?? "");
      if (colour) this.color = colour;
      return true;
    }
    return super.attackBy(W, user, params);
  }
  override async wrenchAct(user: Mob, I: Item) {
    await this.defaultUnfastenWrench(user, I, 5000);
    return true;
  }
  override async wirecutterAct(user: Mob, I: Item) {
    if (this.anchored) return true;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} cuts apart ${escapeHtml(this.name)}.</span>`, "<span class='notice'>You start to cut apart " + escapeHtml(this.name) + ".</span>", "You hear cutting.");
    if ((await I.useTool(this, user, 5000, 100)) && !this.anchored) {
      user.toChat(`<span class='notice'>You cut apart ${escapeHtml(this.name)}.</span>`);
      this.deconstruct();
    }
    return true;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    this.playSound("sound/effects/curtain.ogg", 50, true);
    this.toggle();
    return true;
  }
  override deconstruct() {
    const t = this.loc;
    newStack("/obj/item/stack/sheet/cloth", t, 2);
    newStack("/obj/item/stack/sheet/plastic", t, 2);
    newStack("/obj/item/stack/rods", t, 1);
    this.qdel();
  }
}

// ---- wooden barricades ----
// ---- the meat spike (kitchen_spike.dm) ----
/** VIABLE_MOB_CHECK(): living things that aren't silicons or bots */
const viableMob = (X: Atom | null): X is Living => X instanceof Living && !X.isType("/mob/living/silicon") && !X.isType("/mob/living/simple_animal/bot");

/** /obj/structure/kitchenspike: slam a pulled body onto it over twelve seconds; getting off takes much longer */
export class KitchenSpike extends Structure {
  override type = "/obj/structure/kitchenspike";
  override canBuckle = true;
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  /** attack_hand(): ignoring the parent's return value */
  override attackHand(user: Mob) {
    const L = user.pulling;
    if (viableMob(L) && user.intent === Intent.Grab && !this.buckledMobs.length) void this.spike(user, L);
    else if (this.buckledMobs.length) {
      for (const M of [...this.buckledMobs]) this.userUnbuckleMob(M as Mob, user);
    } else super.attackHand(user);
    return true;
  }
  private async spike(user: Mob, L: Living) {
    if (!(await user.doMob(this, 12000))) return;
    // to prevent spam/queing up attacks
    if (this.buckledMobs.length) return;
    if (L.buckledTo) return;
    if (user.pulling !== L) return;
    this.playSound("sound/effects/splat.ogg", 25, true);
    L.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} slams ${escapeHtml(L.name)} onto the meat spike!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} slams you onto the meat spike!</span>`, "<span class='italics'>You hear a squishy wet noise.</span>");
    L.forceMove(this.getTurf());
    L.emote("scream");
    addSplatterFloor(L, L.getTurf());
    L.adjustBruteLoss(30);
    L.dir = SOUTH;
    this.buckleMob(L, true);
    L.turn = (L.turn + 180) % 360;
    L.pixelY = L.getStandardPixelYOffset(180);
    log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} meatspiked ${L.userkey ?? "npc"}/${L.name}`);
  }
  /** user_buckle_mob(): nobody gets put on the rack other than by spiking */
  override userBuckleMob(): boolean {
    return false;
  }
  /** user_unbuckle_mob(): thirty seconds for someone else, opening fresh wounds; two minutes to struggle free yourself */
  override userUnbuckleMob(M: Mob, user: Mob): Mob | null {
    if (M.buckledTo && M instanceof Living) void this.pullFree(M, user);
    return null;
  }
  private async pullFree(M: Living, user: Mob) {
    if (M !== user) {
      M.visibleMessage(`${escapeHtml(user.name)} tries to pull ${escapeHtml(M.name)} free of ${escapeHtml(this.name)}!`, `<span class='notice'>${escapeHtml(user.name)} is trying to pull you off ${escapeHtml(this.name)}, opening up fresh wounds!</span>`, "<span class='italics'>You hear a squishy wet noise.</span>");
      if (!(await user.doAfter(30000, this))) {
        if (!M.destroyed && M.buckledTo) M.visibleMessage(`${escapeHtml(user.name)} fails to free ${escapeHtml(M.name)}!`, `<span class='notice'>${escapeHtml(user.name)} fails to pull you off of ${escapeHtml(this.name)}.</span>`);
        return;
      }
    } else {
      M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} struggles to break free from ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You struggle to break free from ${escapeHtml(this.name)}, exacerbating your wounds! (Stay still for two minutes.)</span>`, "<span class='italics'>You hear a wet squishing noise..</span>");
      M.adjustBruteLoss(30);
      if (!(await M.doAfter(120000, this))) {
        if (!M.destroyed && M.buckledTo) M.toChat("<span class='warning'>You fail to free yourself!</span>");
        return;
      }
    }
    if (!M.buckledTo) return;
    this.releaseMob(M);
  }
  /** release_mob(): turned back over, hurt again and dropped */
  releaseMob(M: Living) {
    M.turn = (M.turn + 180) % 360;
    M.pixelY = M.getStandardPixelYOffset(180);
    M.adjustBruteLoss(30);
    this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} falls free of ${escapeHtml(this.name)}!</span>`);
    this.unbuckleMob(M, true);
    M.emote("scream");
    M.adjustParalyzed(2000);
  }
  override destroy() {
    for (const L of [...this.buckledMobs]) if (L instanceof Living) this.releaseMob(L);
    super.destroy();
  }
  override async crowbarAct(user: Mob, I: Item) {
    if (this.buckledMobs.length) {
      user.toChat("<span class='warning'>You can't do that while something's on the spike!</span>");
      return true;
    }
    if (await I.useTool(this, user, 2000, 100)) {
      user.toChat("<span class='notice'>You pry the spikes out of the frame.</span>");
      this.deconstruct(true);
    }
    return true;
  }
  override deconstruct(disassembled = true) {
    if (disassembled) {
      const F = world.spawn("/obj/structure/kitchenspike_frame", this.loc);
      transferFingerprints(this, F);
    } else newStack("/obj/item/stack/sheet/metal", this.loc, 4);
    newStack("/obj/item/stack/rods", this.loc, 4);
    this.qdel();
  }
}

// ---- electropacks: a radio receiver you wear. Guess what the signal does ----
/** C.back */
function wornOnBack(C: Carbon, I: Item) {
  return (C as Carbon & { slots?: Record<string, Item | null> }).slots?.back === I;
}

/**
 * /obj/item/electropack (devices/radio/electropack.dm): a radio receiver worn on the back. The right code shocks the
 * wearer (once every ten seconds while switched on), and in an electrohelmet it sets off the electric chair.
 */
export class Electropack extends Item implements UIHost {
  override type = "/obj/item/electropack";
  on = true;
  code = 2;
  frequency = FREQ_ELECTROPACK;
  shockCooldown = false;
  /** master: the electrohelmet it went into */
  master: ShockKit | null = null;
  uiKind = "browse";
  /** window=radio */
  uiWindowKey = "radio";

  override initialize() {
    super.initialize();
    SSradio.addObject(this, this.frequency, RADIO_SIGNALER);
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }

  override attackHand(user: Mob) {
    if (user instanceof Carbon && wornOnBack(user, this)) {
      user.toChat("<span class='warning'>You need help taking this off!</span>");
      return true;
    }
    return super.attackHand(user);
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (!W.isType("/obj/item/clothing/head/helmet")) return super.attackBy(W, user, params);
    const A = world.spawn<ShockKit>("/obj/item/assembly/shock_kit", user.getTurf());
    A.icon = "icons/obj/assemblies";
    if (!user.transferItemTo(W, A)) {
      user.toChat(`<span class='warning'>${escapeHtml(W.name)} is stuck to your hand, you cannot attach it to ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    A.part1 = W;
    // transferItemToLoc(src, A, TRUE): forced, wherever it was
    user.unequip(this, true);
    this.forceMove(A);
    this.master = A;
    A.part2 = this;
    user.putInHands(A);
    addFingerprint(A, user);
    return true;
  }

  receiveSignal(signal: Signal) {
    if (!signal || signal.data.code !== this.code) return;
    const L = this.loc;
    if (L instanceof Living && this.on) {
      if (this.shockCooldown) return;
      this.shockCooldown = true;
      this.addTimer(() => (this.shockCooldown = false), 10000);
      L.step(pick(CARDINALS));
      L.toChat("<span class='danger'>You feel a sharp shock!</span>");
      doSparks(3, true, L);
      L.paralyze(10000);
    }
    this.master?.receiveSignal();
  }

  override attackSelf(user: Mob) {
    if (!(user instanceof Human)) return;
    openUI(user, this);
  }

  uiTitle() {
    return this.name;
  }
  uiData() {
    const link = (label: string, p: Record<string, number>) => `<a href='#' data-act='topic' data-p='${JSON.stringify(p)}'>${label}</a>`;
    return {
      html: `<TT>Turned ${this.on ? "On" : "Off"} - ${link("Toggle", { power: 1 })}<BR>
<B>Frequency/Code</B> for electropack:<BR>
Frequency: ${link("-", { freq: -10 })} ${link("-", { freq: -2 })} ${formatFrequency(this.frequency)} ${link("+", { freq: 2 })} ${link("+", { freq: 10 })}<BR>
Code: ${link("-", { code: -5 })} ${link("-", { code: -1 })} ${this.code} ${link("+", { code: 1 })} ${link("+", { code: 5 })}<BR>
</TT>`,
    };
  }

  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (user.stat || user.restrained() || (user instanceof Carbon && wornOnBack(user, this))) return false;
    const T = this.getTurf();
    const near = !!T && !!user.getTurf() && this.loc?.isTurf() && distance(user, this) <= 1;
    if (!((user instanceof Human && this.loc === user) || (this.master && this.master.loc === user) || near)) {
      closeUIFor(user, this);
      return false;
    }
    if (params.freq !== undefined) {
      SSradio.removeObject(this, this.frequency);
      this.frequency = sanitizeFrequency(this.frequency + Number(params.freq));
      SSradio.addObject(this, this.frequency, RADIO_SIGNALER);
    } else if (params.code !== undefined) {
      this.code = Math.max(1, Math.min(100, Math.round(this.code + Number(params.code))));
    } else if (params.power !== undefined) {
      this.on = !this.on;
      this.iconState = `electropack${this.on ? 1 : 0}`;
    }
    return true;
  }
}

// shock_kit.dm: put a helmet on an electropack and you have the makings of an electric chair
export class ShockKit extends Assembly {
  override type = "/obj/item/assembly/shock_kit";
  part1: Item | null = null;
  part2: Electropack | null = null;
  override destroy() {
    this.part1?.qdel();
    this.part2?.qdel();
    super.destroy();
  }
  /** receive_signal(): fire the electric chair we're in */
  receiveSignal() {
    if (this.loc instanceof ElectricChair) this.loc.shock();
  }
  override attackSelf(user: Mob) {
    this.part1?.attackSelf(user);
    this.part2?.attackSelf(user);
    addFingerprint(this, user);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      user.toChat(`<span class='notice'>You disassemble ${escapeHtml(this.name)}.</span>`);
      const t = this.getTurf();
      if (this.part1) {
        this.part1.forceMove(t);
        this.part1 = null;
      }
      if (this.part2) {
        this.part2.forceMove(t);
        this.part2.master = null;
        this.part2 = null;
      }
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** electricchair.dm */
export class ElectricChair extends Chair {
  override type = "/obj/structure/chair/e_chair";
  part: ShockKit | null = null;
  lastTime = 100;
  /** The straps and the cap, over whoever sits in it */
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), { icon: "icons/obj/chairs", state: "echair_over", over: 5 }];
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isTool("wrench")) {
      const t = this.getTurf();
      const chair = world.spawn("/obj/structure/chair", t);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      chair.dir = this.dir;
      this.part?.forceMove(t);
      this.part = null;
      this.qdel();
      return true;
    }
    return super.attackBy(item, user, params);
  }
  /** shock(): every five seconds at most, and only while the area's equipment channel is powered */
  shock() {
    if (this.lastTime + 5000 > world.time) return;
    this.lastTime = world.time;
    const area = this.getTurf()?.area;
    if (!area || !area.powered(POWER_EQUIP)) return;
    // The original calls A.use_power(EQUIP, 5000) with its arguments swapped: 5000 is not a channel, so nothing is drawn
    this.flick("echair_shock");
    doSparks(12, true, this);
    for (const m of [...this.buckledMobs]) {
      if (!(m instanceof Living)) continue;
      m.electrocuteAct(85, this, 1);
      m.toChat("<span class='userdanger'>You feel a deep shock course through your body!</span>");
      this.addTimer(() => m.electrocuteAct(85, this, 1), 100);
      log(LogCategory.Attack, `${m.userkey ?? "npc"}/${m.name} was electrocuted by an electric chair`);
    }
    this.visibleMessage("<span class='danger'>The electric chair went off!</span>", "<span class='italics'>You hear a deep sharp shock!</span>");
  }
}

// ---- coins (mining/ores_coins.dm): flip them, string them, spend them ----
export class Coin extends Item {
  override type = "/obj/item/coin";
  /** string_attached: a length of cable tied on, which stops it flipping */
  stringAttached = false;
  sideslist = ["heads", "tails"];
  /** cmineral: the metal in its icon states */
  cmineral: string | null = null;
  private cooldown = 0;
  /** value: what it's worth in credits */
  value = 1;
  /** The side it last landed on */
  coinflip: string | null = null;
  override initialize() {
    super.initialize();
    this.pixelX = rand(0, 16) - 8;
    this.pixelY = rand(0, 8) - 8;
  }
  /** get_item_credit_value() */
  override getItemCreditValue(): number | null {
    return this.value;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.value) out.push(`<span class='info'>It's worth ${this.value} credit${this.value === 1 ? "" : "s"}.</span>`);
    return out;
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.stringAttached) o.push({ icon: this.icon, state: "coin_string_overlay" });
    return o;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (!W.isType("/obj/item/stack/cable_coil")) return super.attackBy(W, user, params);
    if (this.stringAttached) {
      user.toChat("<span class='warning'>There already is a string attached to this coin!</span>");
      return true;
    }
    if ((W as Item & { use(n: number): boolean }).use(1)) {
      this.stringAttached = true;
      this.updateIcon();
      user.toChat("<span class='notice'>You attach a string to the coin.</span>");
    } else user.toChat("<span class='warning'>You need one length of cable to attach a string to the coin!</span>");
    return true;
  }
  override wirecutterAct(user: Mob, I: Item) {
    super.wirecutterAct(user, I);
    if (!this.stringAttached) return true;
    world.spawn("/obj/item/stack/cable_coil", this.dropLocation(), { amount: 1 });
    this.stringAttached = false;
    this.updateIcon();
    user.toChat("<span class='notice'>You detach the string from the coin.</span>");
    return true;
  }
  /** attack_self(): true when it flipped, which the suicide waits on */
  override async attackSelf(user: Mob): Promise<boolean> {
    if (this.cooldown < world.time) {
      // does the coin have a wire attached
      if (this.stringAttached) {
        user.toChat("<span class='warning'>The coin won't flip very well with something attached!</span>");
        return false;
      }
      this.coinflip = pick(this.sideslist);
      this.cooldown = world.time + 1500;
      this.flick(`coin_${this.cmineral}_flip`);
      user.loc?.playSound("sound/items/coinflip.ogg", 50, true);
      const oldloc = this.loc;
      await new Promise<void>((r) => this.addTimer(r, 1500));
      if (this.loc === oldloc && !user.destroyed && !user.incapacitated()) {
        user.visibleMessage(`${escapeHtml(user.name)} has flipped ${escapeHtml(this.name)}. It lands on ${this.coinflip}.`, `<span class='notice'>You flip ${escapeHtml(this.name)}. It lands on ${this.coinflip}.</span>`, "<span class='italics'>You hear the clattering of loose change.</span>");
      }
    }
    return true;
  }
  /** suicide_act(): tails, and they fall over dead */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} contemplates suicide with ${theName(escapeHtml(this.name))}!</span>`);
    if (!(await this.attackSelf(user))) {
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} couldn't flip ${theName(escapeHtml(this.name))}!</span>`);
      return SuicideDamage.Shame;
    }
    // The time the flip animation takes
    if (user instanceof Living) this.addTimer(() => this.manualSuicide(user), 1000);
    return SuicideDamage.ManualNonlethal;
  }
  /** manual_suicide() */
  manualSuicide(user: Living) {
    if (this.sideslist.indexOf(this.coinflip ?? "") === 1) {
      user.visibleMessage(`<span class='suicide'>${theName(escapeHtml(this.name))} lands on ${this.coinflip}! ${escapeHtml(user.name)} promptly falls over, dead!</span>`);
      user.adjustOxyLoss(200);
      user.death(false);
      setSuicide(user, true);
      suicideLog(user);
    } else user.visibleMessage(`<span class='suicide'>${theName(escapeHtml(this.name))} lands on ${this.coinflip}! ${escapeHtml(user.name)} keeps on living!</span>`);
  }
}

registerType("/obj/item/folder", Folder);
registerType("/obj/item/clipboard", Clipboard);
registerType("/obj/structure/curtain", Curtain);
registerType("/obj/structure/kitchenspike", KitchenSpike);
registerType("/obj/item/electropack", Electropack);
registerType("/obj/item/assembly/shock_kit", ShockKit);
registerType("/obj/structure/chair/e_chair", ElectricChair);
registerType("/obj/item/coin", Coin);
