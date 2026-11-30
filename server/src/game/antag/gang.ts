// GANG WAR. this mode got removed from /tg/station in 2018, vm/station brings it back (feature list).
// based on the old tg gang code: gang bosses get a gangtool, spraypaint tags claim territory,
// influence buys gear, recruitment pens bring people in, and a dominator held for long enough wins it
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { Effect } from "../effects/effects";
import { Human } from "../mobs/human";
import { AntagDatum, Objective, pickCandidates } from "./antag";
import { registerMode } from "../gamemodes/modes";
import { registerUI } from "../ui";
import { SSticker } from "../ticker";
import { Subsystem, Master } from "../../controllers/master";
import { priorityAnnounce } from "../announce";
import { log, LogCategory } from "../../log";
import { shuffle, pick } from "../util";
import type { Player } from "../../net/player";
import { Trait } from "../../engine/traits";

const GANG_NAMES = ["Omni", "Newton", "Clandestine", "Prima", "Zero-G", "Osiris", "Sirius", "Waffle", "Donk", "Gene", "Cyber", "Tunnel", "Diablo", "Psyke", "Kitty", "Electra"];
const GANG_COLORS = ["#ff4040", "#4080ff", "#40ff40", "#ffcc00", "#ff80ff", "#40ffff"];

export interface Gang {
  name: string;
  color: string;
  bosses: Human[];
  members: Human[];
  territories: Set<string>;
  influence: number;
  dominator: Dominator | null;
}

export const gangs: Gang[] = [];

class DominateObjective extends Objective {
  gang: Gang;
  explanation: string;
  constructor(owner: AntagDatum, g: Gang) {
    super(owner);
    this.gang = g;
    this.explanation = `Take over the station with a Dominator for the ${g.name} Gang.`;
  }
  check() {
    return gangWinner === this.gang;
  }
}

let gangWinner: Gang | null = null;

export class Gangster extends AntagDatum {
  override id = "gangster";
  override name = "Gangster";
  gang: Gang;
  boss: boolean;
  constructor(h: Human, g: Gang, boss: boolean) {
    super(h);
    this.gang = g;
    this.boss = boss;
    this.roleColor = g.color;
    this.name = boss ? `${g.name} Gang Boss` : `${g.name} Gangster`;
  }
  override onGain() {
    super.onGain();
    this.objectives.push(new DominateObjective(this, this.gang));
    (this.boss ? this.gang.bosses : this.gang.members).push(this.body!);
  }
  override greet() {
    super.greet();
    if (this.boss) this.body?.toChat("<span class='notice'>You have a gangtool (in your hands or bag): use it to buy gear with influence. Tag areas with your spraycan to claim territory, recruit with your pen (stab people with it). Get a Dominator running in your territory and hold it to win.</span>");
    else this.body?.toChat(`<span class='notice'>Follow your bosses: ${this.gang.bosses.map((b) => escapeHtml(b.realName)).join(", ")}.</span>`);
  }
}

export function gangOf(m: Mob | null | undefined): Gang | null {
  return m instanceof Human ? ((m.antags.get("gangster") as Gangster | undefined)?.gang ?? null) : null;
}

/** spraycan tags. one per area, most recent tag owns the area */
export class GangTag extends Effect {
  override type = "/obj/effect/decal/gang_tag";
  gangName = "";
  override initialize() {
    super.initialize();
    this.icon = "icons/effects/crayondecal";
    this.iconState = pick(["a", "b", "c", "d", "e", "f", "g", "h"]);
    this.layer = 2.04;
  }
}

export class GangSpraycan extends Item {
  override type = "/obj/item/toy/crayon/spraycan/gang";
  uses = 20;
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    const g = gangOf(user);
    if (!proximity || !g || !target.isTurf()) return;
    const t = target;
    const area = t.area;
    if (this.uses <= 0) {
      user.toChat("<span class='warning'>It's empty!</span>");
      return;
    }
    user.toChat("<span class='notice'>You start spraying your gang's tag...</span>");
    if (!(await user.doAfter(50, t))) return;
    for (const a of area.turfs) for (const c of [...a.contents]) if (c instanceof GangTag) c.qdel();
    for (const other of gangs) other.territories.delete(area.type);
    const tag = world.spawn<GangTag>("/obj/effect/decal/gang_tag", t);
    tag.gangName = g.name;
    tag.color = g.color;
    g.territories.add(area.type);
    this.uses--;
    this.playSound("sound/effects/spray.ogg", 5, true);
    log(LogCategory.Game, `${user.ckey} tagged ${area.name} for ${g.name}`);
  }
}

/** recruitment pen: stab someone to bring them into the gang (unless they're mindshielded or a head) */
export class RecruitmentPen extends Item {
  override type = "/obj/item/pen/gang";
  cooldown = 0;
  override async attack(target: Mob, user: Mob) {
    const g = gangOf(user);
    if (!g || !(target instanceof Human) || Date.now() < this.cooldown) return super.attack(target, user);
    if (gangOf(target)) {
      user.toChat("<span class='warning'>They're already in a gang!</span>");
      return;
    }
    this.cooldown = Date.now() + 30_000;
    target.toChat("<span class='warning'>You feel a tiny prick!</span>");
    if (target.hasTrait(Trait.Mindshield) || ["Captain", "Head of Security", "Head of Personnel"].includes(target.job ?? "")) {
      target.toChat("<span class='warning'>You feel a headache, but it passes.</span>");
      return;
    }
    const gs = new Gangster(target, g, false);
    gs.onGain();
    gs.greet();
    log(LogCategory.Game, `${user.ckey} recruited ${target.ckey}/${target.realName} into ${g.name}`);
  }
}

const SHOP: { id: string; name: string; cost: number; path: string }[] = [
  { id: "spraycan", name: "Territory Spraycan", cost: 5, path: "/obj/item/toy/crayon/spraycan/gang" },
  { id: "pen", name: "Recruitment Pen", cost: 25, path: "/obj/item/pen/gang" },
  { id: "switchblade", name: "Switchblade", cost: 10, path: "/obj/item/switchblade" },
  { id: "pistol", name: "10mm Pistol", cost: 25, path: "/obj/item/gun/ballistic/automatic/pistol" },
  { id: "ammo", name: "10mm Ammo", cost: 10, path: "/obj/item/ammo_box/magazine/m10mm" },
  { id: "uzi", name: "Uzi SMG", cost: 60, path: "/obj/item/gun/ballistic/automatic/mini_uzi" },
  { id: "vest", name: "Bulletproof Vest", cost: 15, path: "/obj/item/clothing/suit/armor/bulletproof" },
  { id: "c4", name: "C4 Explosive", cost: 10, path: "/obj/item/grenade/c4" },
  { id: "dominator", name: "Station Dominator", cost: 30, path: "/obj/machinery/dominator" },
];

export class Gangtool extends Item {
  override type = "/obj/item/device/gangtool";
  override initialize() {
    super.initialize();
    // this type doesn't exist in the 2019 typetree (gangs were deleted), so we set the looks here
    this.name = "suspicious device";
    this.desc = "A strange device of sorts. Hard to really make out what it actually does.";
    this.icon = "icons/obj/device";
    this.iconState = "gangtool-blue";
    this.wClass = 2;
  }
  override attackSelf(user: Mob) {
    const g = gangOf(user);
    if (!g) {
      user.toChat("<span class='warning'>The screen is just static.</span>");
      return;
    }
    user.client?.openWindow({ id: "gangtool", kind: "gangtool", title: `${g.name} Gangtool`, width: 380, height: 480, data: toolData(g) });
  }
}
function toolData(g: Gang) {
  return {
    gang: g.name,
    influence: Math.floor(g.influence),
    territories: [...g.territories].map((a) => world.areas.get(a)?.name ?? a),
    members: g.members.length + g.bosses.length,
    shop: SHOP,
  };
}
registerUI("gangtool", (p, action, params) => {
  const u = p.mob;
  const g = gangOf(u);
  if (!g || !u || action !== "buy") return;
  const item = SHOP.find((s) => s.id === params.id);
  if (!item || g.influence < item.cost) return;
  if (item.id === "dominator" && g.dominator) return;
  g.influence -= item.cost;
  const thing = world.spawn(item.path, u.getTurf());
  if (thing instanceof Item) u.putInHands(thing);
  if (thing instanceof Dominator) thing.gang = g;
  p.updateWindow("gangtool", toolData(g));
  log(LogCategory.Game, `${u.ckey} bought ${item.name} for ${g.name}`);
});

/** hold one of these for the timer in your territory and your gang wins */
export class Dominator extends Machinery {
  override type = "/obj/machinery/dominator";
  gang: Gang | null = null;
  ends = 0;
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/machines/dominator";
    this.iconState = "dominator";
    this.density = true;
    this.maxIntegrity = this.objIntegrity = 300;
  }
  override attackHand(user: Mob) {
    const g = gangOf(user);
    if (!g || g !== this.gang || this.ends) return false;
    const area = this.getTurf()?.area;
    if (!area || !g.territories.has(area.type)) {
      user.toChat("<span class='warning'>The dominator must be activated in your own territory!</span>");
      return true;
    }
    this.anchored = true;
    // the old formula: more territory = shorter timer. 7-ish minutes baseline
    const secs = Math.max(180, 480 - g.territories.size * 20);
    this.ends = Date.now() + secs * 1000;
    g.dominator = this;
    this.iconState = "dominator-active";
    priorityAnnounce(`Network breach detected in ${area.name}. The ${g.name} Gang is attempting to seize control of the station!`, "Station Takeover Alert", "sound/ai/intercept");
    log(LogCategory.Game, `${g.name} activated a dominator in ${area.name} (${secs}s)`);
    return true;
  }
  override destroy() {
    if (this.gang?.dominator === this) {
      this.gang.dominator = null;
      if (this.ends) priorityAnnounce("All hostile activity within station systems has ceased.", "Network Alert", null);
    }
    super.destroy();
  }
  override process(seconds: number) {
    super.process(seconds);
    if (this.ends && Date.now() >= this.ends && this.gang && !gangWinner) {
      gangWinner = this.gang;
      SSticker.endRound(`The ${this.gang.name} Gang has taken over the station!`);
    }
    return undefined;
  }
}

/** influence: 1 per territory per minute-ish, like the original gangtool income */
class GangSubsystem extends Subsystem {
  override name = "gangs";
  override wait = 600;
  override priority = 87;
  override fire() {
    for (const g of gangs) {
      g.influence += 5 + g.territories.size * 2;
      for (const b of g.bosses) b.toChat(`<span class='notice'>${escapeHtml(g.name)} Gang influence: ${Math.floor(g.influence)} (${g.territories.size} territories)</span>`);
    }
  }
}
Master.add(new GangSubsystem());

registerType("/obj/effect/decal/gang_tag", GangTag);
registerType("/obj/item/toy/crayon/spraycan/gang", GangSpraycan);
registerType("/obj/item/pen/gang", RecruitmentPen);
registerType("/obj/item/device/gangtool", Gangtool);
registerType("/obj/machinery/dominator", Dominator);

registerMode("gang", () => ({
  name: "gang",
  publicName: "secret",
  minPlayers: 20,
  probability: 2,
  postSetup(crew: Player[]) {
    gangs.length = 0;
    gangWinner = null;
    const nGangs = crew.length >= 40 ? 3 : 2;
    const names = shuffle([...GANG_NAMES]);
    const bosses = pickCandidates(crew, "gangster", nGangs * 2, ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "Head of Personnel", "AI", "Cyborg"]);
    for (let i = 0; i < nGangs; i++) {
      const g: Gang = { name: names[i], color: GANG_COLORS[i], bosses: [], members: [], territories: new Set(), influence: 50, dominator: null };
      gangs.push(g);
      for (const h of bosses.slice(i * 2, i * 2 + 2)) {
        const gs = new Gangster(h, g, true);
        gs.onGain();
        for (const p of ["/obj/item/device/gangtool", "/obj/item/pen/gang", "/obj/item/toy/crayon/spraycan/gang"]) {
          const it = world.spawn<Item>(p, h.getTurf());
          if (!h.putInHands(it, false)) (h.slots.back as any)?.storageInsert?.(it, null, true);
        }
        gs.greet();
      }
    }
  },
  announce() {
    world.broadcast("<b>The current game mode is - Gang War!</b><br><b>A violent turf war has erupted on the station!<br>Gangsters - Take over the station with a dominator.<br>Crew - The gangs will try to keep you on the station. Successfully evacuate the station to win.</b>");
  },
}));
