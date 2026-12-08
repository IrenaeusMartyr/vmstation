// THERE CAN BE ONLY ONE, from admin/verbs/onlyone.dm, antagonists/highlander and the highlander claymore in
// weaponry.dm. Every living player gets a kilt, a beret, a nuke pinpointer and a claymore they can't let go of,
// with the objectives to take the nuclear disk and be the only one on the shuttle. Killing another highlander with
// the claymore heals you, dusts them and notches the blade. The shuttle is called right away.
import { globalProc } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum, registerAntag } from "./antag";
import { StealObjective, HijackObjective } from "./objective";
import { allStationAccess } from "../access";
import { messageAdmins } from "../announce";
import type { Player } from "../../net/player";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { mindOf } from "../mind";

const NODROP = 2;
/** GLOB.highlander: the admin button was pressed (claymores spawned some other way get left alone) */
export const highlanderState = { active: false };

// ---- the claymore ----
const NOTCHES: [string, string][] = [
  ["notched claymore", "<span class='notice'>Your first kill - hopefully one of many. You scratch a notch into %s's blade.</span><br><span class='warning'>You feel your fallen foe's soul entering your blade, restoring your wounds!</span>"],
  ["double-notched claymore", "<span class='notice'>Another falls before you. Another soul fuses with your own. Another notch in the blade.</span>"],
  ["triple-notched claymore", "<span class='notice'>You're beginning to</span> <span class='danger'><b>relish</b> the <b>thrill</b> of <b>battle.</b></span>"],
  ["many-notched claymore", "<span class='notice'>You've lost count of</span> <span class='boldannounce'>how many you've killed.</span>"],
  ["battle-tested claymore", "<span class='boldannounce'>Five voices now echo in your mind, cheering the slaughter.</span>"],
  ["battle-scarred claymore", "<span class='boldannounce'>Is this what the vikings felt like? Visions of glory fill your head as you slay your sixth foe.</span>"],
  ["vicious claymore", "<span class='boldannounce'>Kill. Butcher. <i>Conquer.</i></span>"],
  ["bloodthirsty claymore", "<span class='userdanger'>IT NEVER GETS OLD. THE <i>SCREAMING</i>. THE <i>BLOOD</i> AS IT <i>SPRAYS</i> ACROSS YOUR <i>FACE.</i></span>"],
  ["gore-stained claymore", "<span class='userdanger'>ANOTHER ONE FALLS TO YOUR BLOWS. ANOTHER WEAKLING UNFIT TO LIVE.</span>"],
];
const TINTS = ["", "#ffebeb", "#ffd7d7", "#ffc3c3", "#ffafaf", "#ff9b9b", "#ff8787", "#ff7373", "#ff5f5f"];

/** The trait source for the claymore's powers */
const HIGHLANDER = "highlander";

export class HighlanderClaymore extends Item {
  override type = "/obj/item/claymore/highlander";
  notches = 0;
  /** IsReflect(): YOU THINK YOUR PUNY LASERS CAN STOP ME? */
  override isReflect(): boolean {
    return true;
  }
  nukeDisk: Item | null = null;
  adminSpawned = false;
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
    this.lightRange = 3;
    this.addTimer(() => this.tick(), 20);
  }
  /** process(): no hiding, no bleeding out, and no existing outside a highlander's hand */
  tick() {
    if (this.destroyed) return;
    const h = this.loc;
    if (h instanceof Human) {
      (h as Human & { bleedsuppress?: boolean }).bleedsuppress = true;
    } else if (!this.adminSpawned) {
      this.qdel();
      return;
    }
    this.addTimer(() => this.tick(), 20);
  }
  /** pickup(): the power of Scotland */
  onPickup(user: Mob) {
    if (!(user instanceof Living)) return;
    user.toChat("<span class='notice'>The power of Scotland protects you! You are shielded from all stuns and knockdowns.</span>");
    user.addStunAbsorption("highlander", Infinity, 1, " is protected by the power of Scotland!", "The power of Scotland absorbs the stun!", " is protected by the power of Scotland!");
    user.ignoreSlowdown(HIGHLANDER);
  }
  override destroy() {
    if (this.nukeDisk) {
      const t = this.getTurf();
      this.nukeDisk.forceMove(t);
      this.nukeDisk.visibleMessage("<span class='warning'>The nuke disk is vulnerable!</span>");
      this.nukeDisk = null;
    }
    super.destroy();
  }
  /** dropped(): if this ever happens, it's because you lost an arm */
  override dropped(user: Mob) {
    super.dropped(user);
    if (user instanceof Living) user.unignoreSlowdown(HIGHLANDER);
    if (!this.destroyed) this.addTimer(() => this.qdel(), 0);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It has ${!this.notches ? "nothing" : `${this.notches} notches`} scratched into the blade.`);
    if (this.nukeDisk) l.push("<span class='boldwarning'>It's holding the nuke disk!</span>");
    return l;
  }
  override attack(target: Mob, user: Mob) {
    const r = super.attack(target, user);
    if (!target.destroyed && target instanceof Human && target.stat === Stat.Dead && !!target.mind?.hasAntagDatum(Highlander) && user instanceof Living) {
      // steal the life of our fallen foes
      user.fullyHeal();
      this.addNotch(user);
      target.visibleMessage(`<span class='warning'>${e(target.name)} crumbles to dust beneath ${e(user.name)}'s blows!</span>`, "<span class='userdanger'>As you fall, your body crumbles to dust!</span>");
      target.dust();
    }
    return r;
  }
  /** attack_self(): point to the nearest other highlander */
  override attackSelf(user: Mob) {
    let closest: Human | null = null;
    let best = 255;
    for (const p of world.players) {
      const h = p.mob;
      if (!(h instanceof Human) || h === user || !h.mind?.hasAntagDatum(Highlander)) continue;
      const d = h.z === user.z ? Math.max(Math.abs(h.x - user.x), Math.abs(h.y - user.y)) : 255;
      if (!closest || d < best) {
        closest = h;
        best = d;
      }
    }
    if (!closest) return user.toChat(`<span class='warning'>${e(this.name)} thrums for a moment and falls dark. Perhaps there's nobody nearby.</span>`);
    user.toChat(`<span class='danger'>${e(this.name)} thrums and points to the ${dirText(user, closest)}.</span>`);
  }
  /** add_notch(): the dynamic claymore progression system */
  addNotch(user: Mob) {
    this.notches++;
    this.force++;
    if (this.notches <= 9) {
      const [name, msg] = NOTCHES[this.notches - 1];
      user.toChat(msg.replace("%s", e(this.name)));
      this.name = name;
      this.color = TINTS[this.notches - 1] || null;
    } else if (this.notches === 10) {
      user.visibleMessage(`<span class='warning'>${e(user.name)}'s eyes light up with a vengeful fire!</span>`, "<span class='userdanger'>YOU FEEL THE POWER OF VALHALLA FLOWING THROUGH YOU! <i>THERE CAN BE ONLY ONE!!!</i></span>");
      this.name = `GORE-DRENCHED CLAYMORE OF ${pick(["THE WHIMSICAL SLAUGHTER", "A THOUSAND SLAUGHTERED CATTLE", "GLORY AND VALHALLA", "ANNIHILATION", "OBLITERATION"])}`;
      this.iconState = "claymore_valhalla";
      this.color = null;
    }
    this.updateIcon();
    user.playSound("sound/items/screwdriver2.ogg", 50, true);
  }
}
registerType("/obj/item/claymore/highlander", HighlanderClaymore);

function dirText(from: Atom, to: Atom) {
  const dx = Math.sign(to.x - from.x), dy = Math.sign(to.y - from.y);
  return (dy > 0 ? "north" : dy < 0 ? "south" : "") + (dx > 0 ? "east" : dx < 0 ? "west" : "") || "here";
}

// The nuke disk: hit it with the claymore to keep it in the blade
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof HighlanderClaymore) || !target.isType("/obj/item/disk/nuclear") || target.isType("/obj/item/disk/nuclear/fake")) return;
  out.handled = true;
  if (item.nukeDisk) {
    user.toChat("<span class='notice'>Wait... what?</span>");
    item.nukeDisk.qdel();
    item.nukeDisk = null;
    return;
  }
  user.visibleMessage(`<span class='warning'>${e(user.name)} captures ${e(target.name)}!</span>`, "<span class='userdanger'>You've got the disk! Defend it with your life!</span>");
  (target as Item).forceMove(item);
  item.nukeDisk = target as Item;
});

// ---- the antagonist ----
export class Highlander extends AntagDatum {
  override type = "/datum/antagonist/highlander";
  override showNameInCheckAntagonists = true;
  override name = "highlander";
  sword: HighlanderClaymore | null = null;
  override applyInnateEffects(mobOverride: Mob | null = null) {
    const L = this.owner?.current ?? mobOverride;
    if (L instanceof Living) L.traits.add(Trait.NoGuns, "highlander");
  }
  override removeInnateEffects(mobOverride: Mob | null = null) {
    const L = this.owner?.current ?? mobOverride;
    if (L instanceof Living) L.traits.delete(Trait.NoGuns, "highlander");
  }
  override onGain() {
    const steal = new StealObjective(this.owner);
    steal.setTargetItem("/obj/item/disk/nuclear");
    const hijack = new HijackObjective(this.owner);
    hijack.explanationText = "Escape on the shuttle alone. Ensure that nobody else makes it out.";
    this.objectives.push(steal, hijack);
    this.giveEquipment();
    super.onGain();
  }
  override greet() {
    const b = this.body;
    if (!b) return;
    b.toChat(`<span class='boldannounce'>Your ${e(this.sword?.name ?? "claymore")} cries out for blood. Claim the lives of others, and your own will be restored!<br>Activate it in your hand, and it will lead to the nearest target. Attack the nuclear authentication disk with it, and you will store it.</span>`);
    this.objectives.forEach((o, i) => b.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanationText)}`));
  }
  giveEquipment() {
    const h = this.body;
    if (!h) return;
    for (const i of [...h.allItems()]) i.qdel();
    const put = (path: string, slot: string) => {
      const i = world.spawn<Item>(path, h);
      if (!h.equipToSlot(i, slot as never, true)) i.qdel();
      return i;
    };
    put("/obj/item/clothing/under/costume/kilt/highlander", "w_uniform");
    put("/obj/item/radio/headset/heads/captain", "ears");
    put("/obj/item/clothing/head/beret/highlander", "head");
    put("/obj/item/clothing/shoes/combat", "shoes");
    const pin = put("/obj/item/pinpointer/nuke", "l_store");
    pin.attackSelf(h);
    const id = world.spawn<Item & { access: number[]; assignment: string | null; registeredName: string | null; updateLabel(): void }>("/obj/item/card/id/centcom", h);
    id.access = [...allStationAccess(), ...centcomAccess()];
    id.assignment = "Highlander";
    id.registeredName = h.realName;
    id.itemFlags |= NODROP;
    id.updateLabel();
    if (!h.equipToSlot(id, "wear_id", true)) id.qdel();
    const sword = world.spawn<HighlanderClaymore>("/obj/item/claymore/highlander", h);
    sword.adminSpawned = !highlanderState.active;
    this.sword = sword;
    h.putInHands(sword);
    sword.onPickup(h);
    // compulsion of honor: nothing else in the other hand until you're the last one left
    const hand = world.spawn<Item>("/obj/item/bloodcrawl", h);
    hand.name = "compulsion of honor";
    hand.desc = "You are unable to hold anything in this hand until you're the last one left!";
    hand.iconState = "bloodhand_right";
    h.putInHands(hand);
  }
}
function centcomAccess(): number[] {
  // get_all_centcom_access(): the CentCom access numbers start at 101
  const out: number[] = [];
  for (let i = 101; i <= 112; i++) out.push(i);
  return out;
}

/** make_scottish() */
export function makeScottish(h: Human) {
  if (h.mind?.hasAntagDatum(Highlander)) return null;
  return mindOf(h).addAntagDatum(new Highlander());
}

/** only_one(): everyone, at once */
export function onlyOne(p: Player | null) {
  highlanderState.active = true;
  for (const pl of world.players) if (pl.mob && !pl.mob.isType("/mob/dead")) pl.toChat("<span class='boldannounce'><font size=6>THERE CAN BE ONLY ONE</font></span>");
  for (const pl of world.players) {
    const h = pl.mob;
    if (!(h instanceof Human) || h.stat === Stat.Dead) continue;
    makeScottish(h);
  }
  messageAdmins(`${p?.ckey ?? "?"} used THERE CAN BE ONLY ONE!`);
  log(LogCategory.Admin, `${p?.ckey ?? "?"} used THERE CAN BE ONLY ONE.`);
  globalProc.addTimer(() => void import("../shuttle/emergency").then(({ SSshuttle }) => SSshuttle.request(null, "", false)), 50);
}
// AttemptLateSpawn(): latejoiners are Scottish too, once it has begun
world.events.on("latejoin", (h: Human) => {
  if (!highlanderState.active) return;
  h.toChat("<span class='userdanger'><i>THERE CAN BE ONLY ONE!!!</i></span>");
  makeScottish(h);
});

/** only_one_delayed(): bagpipes first */
export function onlyOneDelayed(p: Player | null) {
  for (const pl of world.players) if (pl.mob && !pl.mob.isType("/mob/dead")) pl.toChat("<span class='userdanger'>Bagpipes begin to blare. You feel Scottish pride coming over you.</span>");
  messageAdmins(`${p?.ckey ?? "?"} used (delayed) THERE CAN BE ONLY ONE!`);
  log(LogCategory.Admin, `${p?.ckey ?? "?"} used delayed THERE CAN BE ONLY ONE.`);
  globalProc.addTimer(() => onlyOne(p), 420);
}
registerAntag(Highlander);
