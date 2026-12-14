// Small structures: the head on a spear, the sacrificial altar and healing fountain (divine.dm), the loom, the
// away-mission signpost, the spirit board and the life candle. From game/objects/structures/headpike.dm, divine.dm,
// loom.dm, spirit_board.dm, life_candle.dm and modules/awaymissions/signpost.dm.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Structure, Chair } from "./structures";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer, notifyGhosts } from "../mobs/observer";
import { Bodypart } from "../mobs/limbs";
import { findSafeTurf } from "../effects/teleport";
import { lit } from "../quirks";
import { messageAdmins } from "../announce";
import { SSobj } from "../../controllers/subsystems";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { rand } from "../util";

const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** The head on a spear, crafted from a head and a spear (or a bone spear) */
export class HeadPike extends Structure {
  override type = "/obj/structure/headpike";
  override density = false;
  victim: Bodypart | null = null;
  spear: Item | null = null;
  override initialize() {
    super.initialize();
    this.pixelX = rand(-8, 8);
  }
  /** CheckParts(): the crafting gives us the head and the spear */
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    this.victim = (parts.find((p) => p instanceof Bodypart && p.isType("/obj/item/bodypart/head")) as Bodypart) ?? null;
    this.spear = (parts.find((p) => p.isType(this.type.endsWith("/bone") ? "/obj/item/twohanded/bonespear" : "/obj/item/twohanded/spear")) as Item) ?? null;
    if (this.victim) this.name = `${this.victim.name} on a spear`;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const h = this.victim;
    return h ? [{ icon: h.icon, state: h.iconState, py: 12, layer: 0.1 }] : [];
  }
  override attackHand(user: Mob) {
    user.toChat(`<span class='notice'>You take down ${e(this.name)}.</span>`);
    const t = this.getTurf();
    this.victim?.forceMove(t);
    this.spear?.forceMove(t);
    this.victim = this.spear = null;
    this.qdel();
    return true;
  }
}

/** The sacrificial altar: buckle someone on and invoke the ritual */
export class SacrificialAltar extends Chair {
  override type = "/obj/structure/sacrificealtar";
  override attackHand(user: Mob) {
    // The original's parent attack_hand unbuckled the victim first, so the ritual could never run; here it does
    const l = this.buckledMobs.find((m): m is Living => m instanceof Living);
    if (!l) return false;
    user.toChat(`<span class='notice'>You attempt to sacrifice ${e(l.name)} by invoking the sacrificial ritual.</span>`);
    messageAdmins(`${user.userkey} has sacrificed ${l.userkey ?? l.name} on the sacrificial altar at ${this.x},${this.y},${this.z}.`);
    log(LogCategory.Attack, `${user.userkey} sacrificed ${l.userkey ?? l.name} on the sacrificial altar`);
    l.gib();
    return true;
  }
}

/** The healing fountain: a dose of god's blood, then it dries up for three minutes */
export class HealingFountain extends Structure {
  override type = "/obj/structure/healingfountain";
  timeBetweenUses = 1800;
  lastProcess = 0;
  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    if (this.lastProcess + this.timeBetweenUses > world.time) return user.toChat("<span class='notice'>The fountain appears to be empty.</span>"), true;
    this.lastProcess = world.time;
    user.toChat("<span class='notice'>The water feels warm and soothing as you touch it. The fountain immediately dries up shortly afterwards.</span>");
    (user as Living & { reagents?: { add(p: string, n: number): void } }).reagents?.add("/datum/reagent/medicine/omnizine/godblood", 20);
    this.updateIcon();
    this.addTimer(() => this.updateIcon(), this.timeBetweenUses);
    return true;
  }
  override updateIconState() {
    this.iconState = this.lastProcess + this.timeBetweenUses > world.time ? "fountain" : "fountain-red";
  }
}

/** The loom: four units of cotton or durathread make a sheet of cloth */
const FABRIC_PER_SHEET = 4;
export class Loom extends Structure {
  override type = "/obj/structure/loom";
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      if (!(await item.useTool(this, user, 5, 50))) return true;
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      return true;
    }
    if (await this.weave(item, user)) return true;
    return super.attackBy(item, user);
  }
  async weave(w: Item, user: Mob) {
    if (!(w instanceof Stack) || !w.isType("/obj/item/stack/sheet/cotton")) return false;
    if (!this.anchored) return user.toChat("<span class='notice'>The loom needs to be wrenched down.</span>"), false;
    if (w.amount < FABRIC_PER_SHEET) return user.toChat(`<span class='notice'>You need at least ${FABRIC_PER_SHEET} units of fabric before using this.</span>`), false;
    user.toChat(`<span class='notice'>You start weaving ${e(w.name)} through the loom..</span>`);
    const effort = Number(initial(w.type, "pullEffort") ?? 30);
    if (await user.doAfter(effort, this)) {
      const result = pathOf(initial(w.type, "loomResult"));
      if (result && w.amount >= FABRIC_PER_SHEET) {
        world.spawn(result, this.getTurf());
        w.use(FABRIC_PER_SHEET);
        user.toChat(`<span class='notice'>You weave ${e(w.name)} into a workable fabric.</span>`);
      }
    }
    return true;
  }
}

/** Signposts send you (and whatever you're pulling) back somewhere safe on the station, with their semiotic magic */
export class Signpost extends Structure {
  override type = "/obj/structure/signpost";
  question = "Travel back?";
  zlevels: number[] = [];
  override initialize() {
    super.initialize();
    this.lightRange = 2;
    this.zlevels = world.levelsWithTrait("station").map((l) => l.z);
  }
  interact(user: Mob) {
    // alert(question, name, "Yes", "No")
    user.client?.openWindow({ id: `alert:signpost${this.id}`, kind: "alert", title: this.name, width: 300, height: 140, data: { message: this.question, buttons: ["Yes", "No"], ui: "signpost", action: "go", arg: "answer", extra: { post: this.id } } });
    return true;
  }
  travel(user: Mob) {
    if (!this.adjacent(user)) return;
    const T = findSafeTurf(null, this.zlevels);
    if (!T) return user.toChat("Nothing happens. You feel that this is a bad sign.");
    const AM = user.pulling;
    AM?.forceMove(T);
    user.forceMove(T);
    if (AM && user instanceof Living) user.startPulling(AM);
    user.toChat(`<span class='notice'>You blink and find yourself in ${e(T.area.name)}.</span>`);
  }
  override attackHand(user: Mob) {
    return this.interact(user);
  }
  override attackBy(_item: Item, user: Mob) {
    return this.interact(user);
  }
  override attackPaw(user: Mob) {
    return this.interact(user);
  }
  override attackRobot(user: Mob) {
    if (this.adjacent(user)) return this.interact(user);
    return false;
  }
  override attackSlime(user: Mob): boolean {
    return this.interact(user);
  }
  override attackAnimal(user: Mob) {
    return this.interact(user);
  }
}

/** /obj/structure/signpost/exit: anywhere but CentCom. No easy victory, even with meme signposts */
export class ExitSignpost extends Signpost {
  override initialize() {
    super.initialize();
    const centcom = new Set(world.levelsWithTrait("centcom").map((l) => l.z));
    this.zlevels = world.levels.filter((l) => l && !centcom.has(l.z)).map((l) => l.z);
  }
}
registerUI("signpost", (p, _action, params) => {
  const s = world.get(Number(params.post));
  if (s instanceof Signpost && p.mob && params.answer === "Yes") s.travel(p.mob);
});

/** The spirit board: two or more people in the dark can move the planchette */
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
export class SpiritBoard extends Structure {
  override type = "/obj/structure/spirit_board";
  override anchored = false;
  virgin = true;
  nextUse = 0;
  planchette = "A";
  lastuser: string | null = null;
  override examine(user: Mob) {
    this.desc = `${String(initial(this.type, "desc") ?? "")} The planchette is sitting at "${this.planchette}".`;
    return super.examine(user);
  }
  override attackHand(user: Mob) {
    this.pickLetter(user);
    return true;
  }
  override attackGhost(user: Mob) {
    this.pickLetter(user);
    return true;
  }
  pickLetter(m: Mob) {
    if (!this.checks(m)) return;
    if (this.virgin) {
      this.virgin = false;
      notifyGhosts(`Someone has begun playing with a ${this.name} in ${this.getTurf()?.area.name ?? "somewhere"}!`, { source: this });
    }
    m.client?.openWindow({ id: `picker:spiritboard${this.id}`, kind: "picker", title: "Seance!", width: 220, height: 420, data: { ui: "spiritboard", action: "pick", arg: "letter", extra: { board: this.id }, options: LETTERS.map((l) => ({ id: l, name: l })) } });
  }
  setLetter(m: Mob, letter: string) {
    if (!LETTERS.includes(letter) || !m.adjacent(this) || this.nextUse > world.time) return;
    this.planchette = letter;
    log(LogCategory.Game, `${m.userkey} picked a letter on ${this.name}, which was "${letter}".`);
    this.nextUse = world.time + rand(30, 50);
    this.lastuser = m.userkey;
    // the blind message is the same, because not everyone brings night vision to seances
    const msg = `<span class='notice'>The planchette slowly moves... and stops at the letter "${letter}".</span>`;
    this.visibleMessage(msg, undefined, msg);
  }
  /** spirit_board_checks(): off cooldown, dark enough, and at least two attentive people next to it */
  checks(m: Mob) {
    const bonus = m.userkey && m.userkey === this.lastuser ? 10 : 0;
    if (this.nextUse - bonus > world.time) return false;
    const t = this.getTurf();
    if (t && lit(t)) return m.toChat(`<span class='warning'>It's too bright here to use ${e(this.name)}!</span>`), false;
    let users = 0;
    for (const l of world.mobsInView(this, 1)) {
      if (!(l instanceof Living) || l.getTurf() === null || Math.max(Math.abs(l.x - this.x), Math.abs(l.y - this.y)) > 1 || (l.x === this.x && l.y === this.y)) continue;
      if (!l.userkey || !l.client) continue;
      if (l.stat !== Stat.Conscious || l.restrained()) m.toChat(`<span class='warning'>${e(l.name)} doesn't seem to be paying attention...</span>`);
      else users++;
    }
    if (users < 2) return m.toChat(`<span class='warning'>There aren't enough people to use the ${e(this.name)}!</span>`), false;
    return true;
  }
}
registerUI("spiritboard", (p, _action, params) => {
  const b = world.get(Number(params.board));
  if (b instanceof SpiritBoard && p.mob) b.setLetter(p.mob, String(params.letter ?? ""));
});

/** The life candle: touch it and it brings you back, five seconds after you die */
export class LifeCandle extends Structure {
  override type = "/obj/structure/life_candle";
  iconStateActive = "candle1_lit";
  iconStateInactive = "candle1";
  litLuminosity = 2;
  /** the people linked to it, by userkey (the original linked minds) */
  linked = new Set<string>();
  /** a respawn already queued for these */
  private pending = new Set<string>();
  mobType = "/mob/living/carbon/human";
  outfit: unknown = null;
  respawnTime = 50;
  respawnSound = "sound/magic/staff_animation.ogg";
  override attackHand(user: Mob) {
    if (!user.userkey) return false;
    if (this.linked.has(user.userkey)) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} reaches out and pinches the flame of ${e(this.name)}.</span>`, `<span class='warning'>You sever the connection between yourself and ${e(this.name)}.</span>`);
      this.linked.delete(user.userkey);
    } else {
      user.visibleMessage(`<span class='notice'>${e(user.name)} touches ${e(this.name)}. It seems to respond to their presence!</span>`, `<span class='warning'>You create a connection between you and ${e(this.name)}.</span>`);
      this.linked.add(user.userkey);
    }
    this.updateIcon();
    if (this.linked.size) {
      SSobj.processing.add(this);
      this.lightRange = this.litLuminosity;
    } else {
      SSobj.processing.delete(this);
      this.lightRange = 0;
    }
    return true;
  }
  override updateIconState() {
    this.iconState = this.linked.size ? this.iconStateActive : this.iconStateInactive;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.linked.size ? `${e(this.name)} is active, and linked to ${this.linked.size} souls.` : "It is static, still, unmoving.");
    return l;
  }
  /** mind.current: the living body this person is in, or the body their ghost left */
  static current(userkey: string): Mob | null {
    for (const m of world.mobs) if (m.userkey === userkey) return m instanceof Observer ? m.body ?? null : m;
    return null;
  }
  process() {
    if (!this.linked.size || this.destroyed) return SSobj.processing.delete(this);
    for (const userkey of this.linked) {
      const cur = LifeCandle.current(userkey);
      if ((!cur || cur.stat === Stat.Dead) && !this.pending.has(userkey)) {
        this.pending.add(userkey);
        this.addTimer(() => {
          this.pending.delete(userkey);
          this.respawn(userkey);
        }, this.respawnTime);
      }
    }
  }
  respawn(userkey: string) {
    const t = this.getTurf();
    if (!t) return;
    let body = LifeCandle.current(userkey) as Living | null;
    if (body && body.stat !== Stat.Dead) return;
    const player = [...world.players].find((p) => p.userkey === userkey);
    if (!body || body.destroyed) {
      body = world.spawn<Living>(this.mobType, t);
      (player as unknown as { prefs?: { copyTo?(h: Human): void } } | undefined)?.prefs?.copyTo?.(body as Human);
    } else {
      body.forceMove(t);
      body.revive(true);
    }
    // grab_ghost(): back into the body
    if (player && player.mob !== body) player.setMob(body);
    body.flashAct();
    const outfit = pathOf(this.outfit);
    if (body instanceof Human && outfit) (body as Human & { equipOutfit?(p: string): void }).equipOutfit?.(outfit);
    world.playSound(t, this.respawnSound, 50, true);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

registerType("/obj/structure/headpike", HeadPike);
registerType("/obj/structure/sacrificealtar", SacrificialAltar);
registerType("/obj/structure/healingfountain", HealingFountain);
registerType("/obj/structure/loom", Loom);
registerType("/obj/structure/signpost", Signpost);
registerType("/obj/structure/signpost/exit", ExitSignpost);
registerType("/obj/structure/spirit_board", SpiritBoard);
registerType("/obj/structure/life_candle", LifeCandle);
