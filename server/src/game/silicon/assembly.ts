// Building cyborgs. Ported (simplified) from modules/mob/living/silicon/robot/robot_parts.dm + posibrain.dm.
// robot suit + the six robot limbs + a power cell + an occupied positronic brain (or an MMI with a real
// brain in it, see medical/organs.ts) = a new cyborg.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Observer } from "../mobs/observer";
import { AI, Cyborg, spawnSilicon } from "../mobs/silicon";
import { Cell } from "../combat/weapons";
import { MMI } from "../medical/organs";
import { registerUI } from "../ui";
import { playersByCkey } from "../../net/room";
import { log, LogCategory } from "../../log";

const LIMBS = ["chest", "head", "l_arm", "r_arm", "l_leg", "r_leg"];

export class Posibrain extends Item {
  override type = "/obj/item/mmi/posibrain";
  ghostCkey: string | null = null;
  searchingUntil = 0;
  override attackSelf(user: Mob) {
    if (this.ghostCkey) return user.toChat("<span class='notice'>The positronic brain is already active.</span>");
    if (Date.now() < this.searchingUntil) return user.toChat(String(initial(this.type, "rechargeMessage") ?? "It's still searching."));
    this.searchingUntil = Date.now() + 60_000;
    user.toChat(String(initial(this.type, "beginActivationMessage") ?? "You boot the positronic brain."));
    for (const p of world.players) if (p.mob instanceof Observer && !p.roleBans.has("Cyborg")) {
      p.toChat(`<span class='ghostalert'>Someone is booting a positronic brain! <a href='#' data-action='ui' data-ui='posibrain' data-act='volunteer' data-brain='${this.id}'>(Become a cyborg brain)</a></span>`);
      p.notify("Positronic brain", "Want to be a cyborg?");
    }
  }
  override updateIconState() {
    this.iconState = this.ghostCkey ? "posibrain-occupied" : "posibrain";
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.ghostCkey ? "Its lights are flashing. Someone is home." : String(initial(this.type, "deadMessage") ?? "It's inactive."));
    return l;
  }
}

registerUI("posibrain", (p, action, params) => {
  const b = world.get(Number(params.brain));
  if (action !== "volunteer" || !(b instanceof Posibrain) || b.ghostCkey || !(p.mob instanceof Observer) || Date.now() > b.searchingUntil) return p.toChat("<span class='warning'>Too late.</span>");
  b.ghostCkey = p.ckey;
  b.updateIcon();
  b.visibleMessage(String(initial(b.type, "successMessage") ?? "The positronic brain pings."));
  p.toChat("<span class='notice'>You're in a positronic brain now. Once robotics puts you in a cyborg body you'll wake up. ALL PAST LIVES ARE FORGOTTEN.</span>");
});

export class RobotSuit extends Item {
  override type = "/obj/item/robot_suit";
  limbs = new Set<string>();
  cell: Cell | null = null;

  limbOf(item: Item) {
    const m = item.type.match(/^\/obj\/item\/bodypart\/(\w+)\/robot/);
    return m && LIMBS.includes(m[1]) ? m[1] : null;
  }

  override attackBy(item: Item, user: Mob) {
    // a bare frame + a metal sheet = the start of an ED-209
    if (item.isType("/obj/item/stack/sheet/metal") && !this.limbs.size && !this.cell) {
      const st = item as Item & { use(n: number): boolean };
      if (!st.use(1)) return user.toChat("<span class='warning'>You need one sheet of metal to start building ED-209!</span>"), true;
      const t = this.getTurf();
      const held = user.isHolding(this);
      if (held) user.unequip(this, true);
      this.qdel();
      if (!t) return true;
      const a = world.spawn<Item>("/obj/item/bot_assembly/ed209", t);
      if (held) user.putInHands(a);
      user.toChat("<span class='notice'>You arm the robot frame.</span>");
      return true;
    }
    const limb = this.limbOf(item);
    if (limb) {
      if (this.limbs.has(limb)) return user.toChat("<span class='warning'>That part is already attached.</span>"), true;
      user.unequip(item);
      item.qdel();
      this.limbs.add(limb);
      user.toChat(`<span class='notice'>You attach the ${limb.replace("_", " ")}. (${this.limbs.size}/6)</span>`);
      return true;
    }
    if (item instanceof Cell && !this.cell) {
      if (!user.transferItemTo(item, this)) return true;
      this.cell = item;
      user.toChat("<span class='notice'>You put the power cell in the chest.</span>");
      return true;
    }
    // An AI shell board instead of a brain: a body for the AI to deploy into
    if (item.isType("/obj/item/borg/upgrade/ai")) {
      if (this.limbs.size < 6 || !this.cell) return user.toChat(`<span class='warning'>The frame isn't finished: ${[...LIMBS.filter((l) => !this.limbs.has(l)), ...(this.cell ? [] : ["a power cell"])].join(", ")} missing.</span>`), true;
      const t = this.loc?.isTurf() ? this.loc : null;
      if (!t) return user.toChat(`<span class='warning'>You cannot install ${escapeHtml(item.name)}, the frame has to be standing on the ground to be perfectly precise!</span>`), true;
      if (user.unequip(item) === null) return user.toChat(`<span class='warning'>${escapeHtml(item.name)} is stuck to your hand!</span>`), true;
      item.qdel();
      const borg = world.spawn<Cyborg>("/mob/living/silicon/robot/shell", t);
      borg.cell?.qdel();
      borg.cell = this.cell;
      this.cell.forceMove(borg);
      this.cell = null;
      const ai = [...world.mobs].find((m): m is AI => m instanceof AI && m.stat !== Stat.Dead);
      if (ai) {
        borg.laws = { zeroth: ai.laws.zeroth, inherent: [...ai.laws.inherent], supplied: [...ai.laws.supplied], ion: [...ai.laws.ion], hacked: [...(ai.laws.hacked ?? [])] };
        borg.lawupdate = true;
      }
      log(LogCategory.Game, `${user.ckey} built an AI shell`);
      this.qdel();
      return true;
    }
    if (item instanceof Posibrain || item instanceof MMI) {
      if (this.limbs.size < 6 || !this.cell) return user.toChat(`<span class='warning'>The frame isn't finished: ${[...LIMBS.filter((l) => !this.limbs.has(l)), ...(this.cell ? [] : ["a power cell"])].join(", ")} missing.</span>`), true;
      const ck = item instanceof Posibrain ? item.ghostCkey : item.brain?.ownerCkey ?? null;
      const p = ck ? playersByCkey.get(ck) : undefined;
      if (!p || !(p.mob instanceof Observer)) return user.toChat(item instanceof MMI ? "<span class='warning'>The brain in the MMI doesn't respond.</span>" : "<span class='warning'>The positronic brain is inactive. Boot it first.</span>"), true;
      const t = this.getTurf() ?? user.getTurf();
      if (!t) return true;
      user.unequip(item);
      user.unequip(this, true);
      const borg = spawnSilicon(p, "Cyborg", t) as Cyborg;
      // The brain goes in with it, and the frame's own cell powers it (the nocell subtype)
      item.forceMove(borg);
      borg.mmi = item;
      if (this.cell) {
        borg.cell?.qdel();
        borg.cell = this.cell;
        this.cell.forceMove(borg);
        this.cell = null;
      }
      // Fresh borgs come slaved to the AI if there's one
      const ai = [...world.mobs].find((m): m is AI => m instanceof AI && m.stat !== Stat.Dead);
      if (ai) {
        borg.laws = { zeroth: ai.laws.zeroth, inherent: [...ai.laws.inherent], supplied: [...ai.laws.supplied], ion: [...ai.laws.ion], hacked: [...(ai.laws.hacked ?? [])] };
        borg.lawupdate = true;
        borg.showLaws();
      }
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} slots the positronic brain into the frame. ${escapeHtml(borg.name)} whirs to life!</span>`);
      world.events.emit("cyborgBuilt", borg, item);
      log(LogCategory.Game, `${user.ckey} built cyborg ${borg.name} for ${p.ckey}`);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`Parts: ${this.limbs.size}/6${this.cell ? ", cell installed" : ", no cell"}.`);
    return l;
  }
}

registerType("/obj/item/mmi/posibrain", Posibrain);
registerType("/obj/item/robot_suit", RobotSuit);
