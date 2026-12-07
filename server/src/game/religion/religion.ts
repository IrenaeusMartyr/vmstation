// The clergy update (feature list): religious sects like newer /tg/. the chaplain picks a sect the
// first time they use their bible. Each sect earns favor its own way and spends it on rites at the altar
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon, Cyborg, spawnSilicon } from "../mobs/silicon";
import { Cell } from "../combat/weapons";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import { Stat, Intent } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { mindOf } from "../mind";

interface Sect {
  id: string;
  name: string;
  desc: string;
  /** What the bible does when you whack someone on help intent */
  bless(user: Human, target: Living): boolean;
  /** Offering something on the altar. Returns favor gained */
  offer?(item: Item, user: Human): number;
  rites: { id: string; name: string; desc: string; cost: number; run(user: Human, altar: Altar): void }[];
}

/** The station's religion. `deity` is GLOB.deity, the name the chaplain gave their god */
export const religion = { sect: null as Sect | null, favor: 0, chaplainCkey: null as string | null, deity: null as string | null };

function heal(target: Living, amt: number) {
  target.adjustBruteLoss(-amt);
  target.adjustFireLoss(-amt);
}

const SECTS: Sect[] = [
  {
    id: "puritanism",
    name: "Puritanism (Default)",
    desc: "Nanotrasen-approved 2563 branch of Christianity. Your bible heals the faithful, and you gain favor by... praying. Boring, but reliable.",
    bless(user, target) {
      if (target instanceof Silicon) return false;
      heal(target, 10);
      return true;
    },
    offer(item) {
      return item.isType("/obj/item/reagent_containers/food/snacks") ? 5 : 0;
    },
    rites: [
      { id: "holywater", name: "Bless Water", desc: "Turns the water in containers on the altar into holy water.", cost: 25, run(user, altar) {
        for (const c of altar.getTurf()?.contents ?? []) { const r = (c as any).reagents; if (r?.has("/datum/reagent/water")) { const n = r.amount("/datum/reagent/water"); r.remove("/datum/reagent/water", n); r.add("/datum/reagent/water/holywater", n); } }
      } },
    ],
  },
  {
    id: "technophile",
    name: "Technophile",
    desc: "Followers of the Omnissiah. Your bible repairs silicons instead of the meatbags. Feed power cells to the altar for favor.",
    bless(user, target) {
      if (!(target instanceof Silicon)) return false;
      heal(target, 15);
      return true;
    },
    offer(item) {
      return item instanceof Cell ? Math.round(item.charge / 500) : 0;
    },
    rites: [
      { id: "synthconvert", name: "Synthetic Conversion", desc: "Turns a (willing, buckled or lying) human on the altar into a cyborg.", cost: 200, run(user, altar) {
        const victim = altar.getTurf()?.contents.find((c) => c instanceof Human && c !== user) as Human | undefined;
        if (!victim?.client) {
          user.toChat("<span class='warning'>There's nobody (awake in spirit) on the altar!</span>");
          religion.favor += 200;
          return;
        }
        const t = victim.getTurf()!;
        const p = victim.client;
        victim.visibleMessage(`<span class='warning'>${escapeHtml(victim.name)}'s flesh gives way to the machine!</span>`);
        spawnSilicon(p, "Cyborg", t);
        victim.dropAllHeld();
        victim.qdel();
        log(LogCategory.Game, `${user.ckey} converted ${p.ckey} into a cyborg via technophile rite`);
      } },
    ],
  },
  {
    id: "candle",
    name: "Ever-Burning Candle",
    desc: "The candle's flame must never go out. Lit candles on the altar slowly give favor, and your bible blesses people with burn immunity for a while.",
    bless(user, target) {
      target.traits.add(Trait.ResistHeat);
      target.addTimer(() => target.traits.delete(Trait.ResistHeat), 600);
      target.extinguish();
      target.toChat("<span class='notice'>You feel the warmth of the eternal flame. Fire can't hurt you for now.</span>");
      return true;
    },
    offer(item) {
      return item.isType("/obj/item/candle") ? 10 : 0;
    },
    rites: [
      { id: "flame", name: "Rite of the Pyre", desc: "Ignites everyone except the faithful around the altar. Use responsibly (don't).", cost: 150, run(user, altar) {
        for (const m of world.mobsInView(altar, 2)) if (m instanceof Living && m !== user) { m.adjustFireStacks(3); m.igniteMob(); }
        log(LogCategory.Attack, `${user.ckey} used the Rite of the Pyre`);
      } },
    ],
  },
  {
    id: "greedy",
    name: "The Greedy God",
    desc: "Money is holy. Offer cash and ID funds at the altar for favor. Your bible can't heal, but your rites can buy things.",
    bless() {
      return false;
    },
    offer(item, user) {
      if (item.isType("/obj/item/stack/spacecash")) return ((item as any).amount ?? 1) * 2;
      return 0;
    },
    rites: [
      { id: "vend", name: "Holy Vending", desc: "Summons a vending machine of the faithful.", cost: 100, run(user, altar) { world.spawn("/obj/machinery/vending/snack", altar.getTurf()); } },
    ],
  },
];

export class Bible extends Item {
  override type = "/obj/item/storage/book/bible";
  override attackSelf(user: Mob) {
    if (!(user instanceof Human) || user.job !== "Chaplain") return;
    if (!religion.sect) {
      user.client?.openWindow({ id: "picker:sect", kind: "picker", title: "Choose your sect", width: 420, height: 380, data: { ui: "sect", action: "pick", arg: "id", options: SECTS.map((s) => ({ id: s.id, name: `${s.name}: ${s.desc}` })) } });
      return;
    }
    user.toChat(`<span class='notice'>Sect: ${escapeHtml(religion.sect.name)}. Favor: ${religion.favor}.</span>`);
  }
  override attack(target: Mob, user: Mob) {
    if (!(user instanceof Human) || user.job !== "Chaplain" || user.intent !== Intent.Help || !(target instanceof Living)) return super.attack(target, user);
    user.changeNextMove(8);
    const sect = religion.sect ?? SECTS[0];
    if (target.stat === Stat.Dead) {
      user.toChat("<span class='warning'>It's too late for them. Maybe the medbay can help.</span>");
      return;
    }
    if (sect.bless(user, target)) {
      target.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} heals ${escapeHtml(target.name)} with the power of ${escapeHtml(sect.name.split(" (")[0])}!</span>`);
      this.playSound("sound/effects/pray_chaplain.ogg", 50, true);
      religion.favor += 2;
    } else {
      // Bible thumping. The original had a chance to give brain damage instead. Still funny
      if (prob(20)) target.adjustBrainLoss(5);
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} beats ${escapeHtml(target.name)} over the head with ${escapeHtml(this.name)}!</span>`);
    }
  }
}

export class Altar extends Structure {
  override type = "/obj/structure/altar_of_gods";
  override attackBy(item: Item, user: Mob) {
    const sect = religion.sect;
    if (!sect || !(user instanceof Human) || user.job !== "Chaplain") return super.attackBy(item, user);
    const favor = sect.offer?.(item, user) ?? 0;
    if (!favor) {
      user.toChat(`<span class='warning'>${escapeHtml(sect.name)} has no use for ${escapeHtml(item.name)}.</span>`);
      return true;
    }
    user.unequip(item);
    item.qdel();
    religion.favor += favor;
    user.toChat(`<span class='notice'>You offer ${escapeHtml(item.name)}. Favor: ${religion.favor} (+${favor})</span>`);
    return true;
  }
  override attackHand(user: Mob) {
    const sect = religion.sect;
    if (!sect || !(user instanceof Human) || user.job !== "Chaplain") return false;
    user.client?.openWindow({ id: "picker:rites", kind: "picker", title: `Rites (favor ${religion.favor})`, width: 380, height: 300, data: { ui: "sect", action: "rite", arg: "id", extra: { altar: this.id }, options: sect.rites.map((r) => ({ id: r.id, name: `${r.name} (${r.cost} favor): ${r.desc}` })) } });
    return true;
  }
}

// /datum/job/chaplain/after_spawn(): the chaplain's mind is holy
world.events.on("jobEquipped", (h: Human, title: string) => {
  if (title === "Chaplain") mindOf(h).isHoly = true;
});

registerUI("sect", async (p, action, params) => {
  const u = p.mob;
  if (!(u instanceof Human) || u.job !== "Chaplain") return;
  if (action === "pick" && !religion.sect) {
    const s = SECTS.find((x) => x.id === params.id);
    if (!s) return;
    religion.sect = s;
    religion.chaplainCkey = u.ckey;
    world.broadcast(`<span class='notice'><b>The station's religion is now ${escapeHtml(s.name)}.</b></span>`);
    log(LogCategory.Game, `${u.ckey} chose the sect ${s.name}`);
  }
  if (action === "rite") {
    const s = religion.sect;
    const r = s?.rites.find((x) => x.id === params.id);
    const altar = world.get(Number(params.altar));
    if (!s || !r || !(altar instanceof Altar) || !u.adjacent(altar)) return;
    if (religion.favor < r.cost) {
      u.toChat("<span class='warning'>You don't have enough favor!</span>");
      return;
    }
    u.say(`O great ${s.name.split(" (")[0]}, hear my plea!`);
    if (!(await u.doAfter(50, altar))) return;
    religion.favor -= r.cost;
    r.run(u, altar);
  }
});

world.events.on("roundStart", () => {
  religion.sect = null;
  religion.favor = 0;
});

registerType("/obj/item/storage/book/bible", Bible);
registerType("/obj/structure/altar_of_gods", Altar);
void Cyborg;
void ({} as Atom);
