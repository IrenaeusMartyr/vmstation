// Mining & lavaland. Ported from modules/mining. random ore veins, ores, the ORM, mining points,
// the equipment vendor and kinetic accelerators. Lavaland gets loaded as its own z-level
import { sendRcSignal, ReqPriority } from "../machinery/requests";
import { EXPLODE_NONE } from "../explosion";
import { doSparks } from "../effects/effects";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Mineral } from "../turfs/turfs";
import { Machinery } from "../machinery/machinery";
import { Stack } from "../items/items";
import { Human } from "../mobs/human";
import { registerUI, type UIHost } from "../ui";
import type { Atom } from "../../engine/atom";
import { MATERIAL_SHEETS, SHEET_VALUE, allDesigns } from "../research/research";
import { siloOf } from "./silo";
import { getAccount, charge } from "../economy";
import { ACCESS } from "../access";
import { log, LogCategory } from "../../log";
import { prob, pick, rand } from "../util";
import { PENDING_CAVES } from "./lavaland_gen";
import { SSblackbox, FeedbackType } from "../blackbox";

/** Ores added to a random rock type's mineralSpawnChanceList by ported content (clay and adamantine) */
export const EXTRA_MINERALS = new Map<string, Record<string, number>>();

/** /turf/closed/mineral/random: rolls an ore type when the map loads (Initialize in the original) */
export class RandomMineral extends Mineral {
  override type = "/turf/closed/mineral/random";
  mineralSpawnChanceList: Record<string, number> = {};
  mineralChance = 13;
  rolled = false;
  override initialize() {
    super.initialize();
    if (this.rolled) return;
    this.rolled = true;
    if (!prob(this.mineralChance)) return;
    const entries = Object.entries({ ...this.mineralSpawnChanceList, ...EXTRA_MINERALS.get(this.type) }).filter(([p]) => typeExists(p));
    if (!entries.length) return;
    const total = entries.reduce((a, [, w]) => a + Number(w), 0);
    let r = Math.random() * total;
    let chosen = entries[0][0];
    for (const [p, w] of entries) {
      r -= Number(w);
      if (r <= 0) {
        chosen = p;
        break;
      }
    }
    // A cave: it digs its tunnels once the ruins and rivers are in (mining/lavaland_gen.ts)
    if (chosen.startsWith("/turf/open/floor/plating/asteroid/airless/cave")) {
      PENDING_CAVES.push(this);
      return;
    }
    // Can't changeTurf mid-map-load safely, so we just steal the ore stats of the chosen type
    const v = resolvedVars(chosen);
    if (chosen.startsWith("/turf/closed/mineral/gibtonite")) {
      // gibtonite: an explosive deposit (mining/gibtonite.ts)
      this.gibtoniteStage = 0;
      this.detTime = 8 + Math.floor(Math.random() * 3);
      this.scanState = "rock_Gibtonite";
      return;
    }
    const ore = (v.mineralType as any)?.$type ?? v.mineralType;
    if (typeof ore === "string") {
      this.mineralType = ore;
      this.mineAmount = Number(v.mineAmount ?? 3) || 3;
      const scan = typeof v.scanState === "string" ? v.scanState : null;
      if (scan) this.scanState = scan;
      if (typeof v.scanIcon === "string") this.scanIcon = v.scanIcon;
      if (typeof v.name === "string") this.name = v.name;
    }
  }
}

export class Ore extends Stack {
  override type = "/obj/item/stack/ore";
  /** Only a devastating blast destroys ore; sand goes in any blast */
  override exAct(severity: number) {
    if (this.isType("/obj/item/stack/ore/glass") ? severity === EXPLODE_NONE : !severity || severity >= 2) return;
    this.qdel();
  }
  refinedType: string | null = null;
  points = 0;
  override maxAmount = 50;
  /** fire_act(): some of it is smelted where it lies */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    const r = super.fireAct(exposedTemperature, exposedVolume);
    if (!this.refinedType) return r;
    const probability = rand(0, 100) / 100;
    const burnValue = probability * this.amount;
    const amountrefined = Math.round(burnValue);
    if (amountrefined >= 1) world.spawn(this.refinedType, this.getTurf(), { amount: amountrefined });
    this.qdel();
    return r;
  }
}

/** ore_values: credits per ore, by material */
const ORE_VALUES: Record<string, number> = { "/datum/material/iron": 1, "/datum/material/glass": 1, "/datum/material/plasma": 15, "/datum/material/silver": 16, "/datum/material/gold": 18, "/datum/material/titanium": 30, "/datum/material/uranium": 30, "/datum/material/diamond": 50, "/datum/material/bluespace": 50, "/datum/material/bananium": 60 };
const SMELTER = 1 << 7;
const MINERAL_STOREROOM = 64;
/** The material a refined sheet is made of */
const sheetMaterial = (sheet: string) => Object.keys(MATERIAL_SHEETS).find((m) => MATERIAL_SHEETS[m] === sheet) ?? null;

/** ORM (machine_redemption.dm): ore on the input side (or fed by hand) is smelted into the station's ore silo, or
 * kept locally without one. The points it's worth go to the miner's bank account when they claim them. It also
 * smelts alloys, and tells the request consoles what's new */
export class OreRedemption extends Machinery implements UIHost {
  override type = "/obj/machinery/mineral/ore_redemption";
  override exAct(severity: number, target?: Atom) {
    doSparks(5, this);
    super.exAct(severity, target);
  }
  points = 0;
  orePickupRate = 15;
  sheetPerOre = 1;
  inputDir = 1;
  outputDir = 2;
  messageSent = true;
  /** stored materials: the silo's, shared, when one is connected */
  storedMaterials = new Map<string, number>();
  buildType = 0;
  uiKind = "orm";
  uiSize: [number, number] = [440, 550];
  override initialize() {
    super.initialize();
    this.storedMaterials = new Map();
    world.events.emit("remoteMaterials", this);
  }
  override process() {
    if (!this.powered()) return undefined;
    // pull ore off the input side, out of an ore box if there is one
    const t = this.getTurf()?.getStep(this.inputDir);
    if (t) {
      const box = t.contents.find((c) => c.isType("/obj/structure/ore_box"));
      const from = box ?? t;
      const ores = from.contents.filter((c): c is Ore => c instanceof Ore).slice(0, this.orePickupRate);
      if (ores.length) {
        this.messageSent = false;
        for (const o of ores) this.smeltOre(o);
      } else if (!this.messageSent) this.sendConsoleMessage();
    }
    return undefined;
  }
  /** smelt_ore() */
  smeltOre(o: Ore) {
    if (!o.refinedType) return;
    this.points += o.points * o.amount;
    const mat = sheetMaterial(o.refinedType);
    if (!mat) {
      o.qdel();
      return;
    }
    const amount = o.amount;
    this.storedMaterials.set(mat, (this.storedMaterials.get(mat) ?? 0) + amount * SHEET_VALUE * this.sheetPerOre);
    world.events.emit("latheMaterials", this, "smelted", amount, "someone", { [mat]: SHEET_VALUE });
    o.holder?.unequip(o, true);
    o.qdel();
  }
  /** send_console_message(): request consoles that want ore updates hear what's in stock */
  sendConsoleMessage() {
    this.messageSent = true;
    if (this.z !== world.stationZ) return;
    let msg = `Now available in ${this.getTurf()?.area.name ?? "the ORM"}:<br>`;
    let any = false;
    for (const [m, n] of this.storedMaterials) {
      const sheets = n / SHEET_VALUE;
      if (sheets) any = true;
      msg += `${matName(m)}: ${Math.floor(sheets)} sheets<br>`;
    }
    if (!any) return;
    sendRcSignal(this, { oreUpdate: true, sender: "Ore Redemption Machine", message: msg, verified: "<font color='green'><b>Verified by Ore Redemption Machine</b></font>", priority: ReqPriority.Normal });
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Ore || item.isType("/obj/item/storage/bag/ore")) {
      if (item instanceof Ore && !item.refinedType) {
        user.toChat(`<span class='notice'>${escapeHtml(item.name)} has already been refined!</span>`);
        return true;
      }
      if (!this.powered()) return super.attackBy(item, user);
      // feeding it by hand: straight onto the belt
      const ores = item instanceof Ore ? [item] : (item.contents.filter((c) => c instanceof Ore) as Ore[]);
      let n = 0;
      for (const o of ores) {
        n += o.amount;
        this.smeltOre(o);
      }
      if (n) user.toChat(`<span class='notice'>You insert ${n} ore${n === 1 ? "" : "s"}. The machine hums.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** can_smelt_alloy(): how many it can make */
  canSmeltAlloy(d: { materials: Record<string, number> }) {
    let build = 0;
    for (const [m, need] of Object.entries(d.materials)) {
      const have = this.storedMaterials.get(m) ?? 0;
      if (!need || !have) return 0;
      const n = Math.floor(have / Number(need));
      if (!n) return 0;
      build = build ? Math.min(build, n) : n;
    }
    return build;
  }
  alloys() {
    return allDesigns().filter((d) => d.buildType & SMELTER);
  }
  /** unload_mineral(): out the output side */
  output() {
    return this.getTurf()?.getStep(this.outputDir) ?? this.getTurf();
  }
  uiData(user: Mob) {
    const silo = siloOf(this);
    return {
      points: this.points,
      card: (user as Mob & { getIdCard?(): { registeredName?: string } | null }).getIdCard?.() ? { name: (user as any).getIdCard().registeredName } : null,
      sheets: [...this.storedMaterials.entries()].map(([m, amount]) => ({ path: m, name: matName(m), amount: Math.floor(amount / SHEET_VALUE), value: ORE_VALUES[m] ?? 0 })),
      alloys: this.alloys().map((d) => ({ id: d.id, name: d.name, amount: this.canSmeltAlloy(d) })),
      disconnected: !silo ? "no ore silo connection is available; storing locally" : silo.onHold.has(this) ? "mineral withdrawal is on hold" : null,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "claim") {
      // the points go to the ID's bank account
      const card = (user as Mob & { getIdCard?(): { account: number | null } | null }).getIdCard?.();
      const acct = getAccount(card?.account);
      if (!this.points) return user.toChat("<span class='warning'>No points to claim.</span>"), false;
      if (!acct) return user.toChat("<span class='warning'>No ID detected.</span>"), false;
      acct.balance += this.points;
      log(LogCategory.Economy, `${user.ckey} claimed ${this.points} mining credits`);
      this.points = 0;
      return true;
    }
    const silo = siloOf(this);
    if ((action === "release" || action === "smelt") && silo?.onHold.has(this)) {
      user.toChat("<span class='warning'>Mineral access is on hold, please contact the quartermaster.</span>");
      return false;
    }
    if ((action === "release" || action === "smelt") && !this.allowed(user)) {
      user.toChat("<span class='warning'>Required access not found.</span>");
      this.deny(user);
      return false;
    }
    if (action === "release") {
      const m = String(params.path);
      const sheet = MATERIAL_SHEETS[m];
      const have = Math.floor((this.storedMaterials.get(m) ?? 0) / SHEET_VALUE);
      const n = Math.min(50, have, Math.max(1, Number(params.amount) || have));
      if (!sheet || !n) return false;
      this.storedMaterials.set(m, (this.storedMaterials.get(m) ?? 0) - n * SHEET_VALUE);
      const s = world.spawn<Stack>(sheet, this.output());
      s.amount = n;
      world.events.emit("latheMaterials", this, "released", -n, "sheets", { [m]: SHEET_VALUE });
      return true;
    }
    if (action === "smelt") {
      const d = this.alloys().find((x) => x.id === params.id);
      if (!d) return false;
      const n = Math.min(50, Math.max(1, Number(params.amount) || 1), this.canSmeltAlloy(d));
      if (!n) return false;
      for (const [m, need] of Object.entries(d.materials)) this.storedMaterials.set(m, (this.storedMaterials.get(m) ?? 0) - Number(need) * n);
      world.events.emit("latheMaterials", this, "released", -n, "sheets", d.materials);
      const out = world.spawn<Stack>(d.buildPath, this.output());
      if ("amount" in out) out.amount = n;
      return true;
    }
    return false;
  }
  /** AltClick() with the panel open: turn the input and output sides */
  override altClick(user: Mob) {
    if (!(this as Machinery & { panelOpen?: boolean }).panelOpen || !user.adjacent(this)) return;
    const turnCw = (d: number) => ({ 1: 4, 4: 2, 2: 8, 8: 1 } as Record<number, number>)[d] ?? d;
    this.inputDir = turnCw(this.inputDir);
    this.outputDir = turnCw(this.outputDir);
    const name = (d: number) => ({ 1: "north", 2: "south", 4: "east", 8: "west" } as Record<number, string>)[d];
    user.toChat(`<span class='notice'>You change ${escapeHtml(this.name)}'s I/O settings, setting the input to ${name(this.inputDir)} and the output to ${name(this.outputDir)}.</span>`);
  }
}
const matName = (m: string) => String(resolvedVars(m).name ?? m.split("/").pop());
void MINERAL_STOREROOM;

/** prize_list: everything the mining vendor sells, for credits from the ID's bank account */
const MINING_PRIZES: [string, string, number][] = [
  ["1 Marker Beacon", "/obj/item/stack/marker_beacon", 10],
  ["10 Marker Beacons", "/obj/item/stack/marker_beacon/ten", 100],
  ["30 Marker Beacons", "/obj/item/stack/marker_beacon/thirty", 300],
  ["Whiskey", "/obj/item/reagent_containers/food/drinks/bottle/whiskey", 100],
  ["Absinthe", "/obj/item/reagent_containers/food/drinks/bottle/absinthe/premium", 100],
  ["Cigar", "/obj/item/clothing/mask/cigarette/cigar/havana", 150],
  ["Soap", "/obj/item/soap/nanotrasen", 200],
  ["Laser Pointer", "/obj/item/laser_pointer", 300],
  ["Alien Toy", "/obj/item/clothing/mask/facehugger/toy", 300],
  ["Stabilizing Serum", "/obj/item/hivelordstabilizer", 400],
  ["Fulton Beacon", "/obj/item/fulton_core", 400],
  ["Shelter Capsule", "/obj/item/survivalcapsule", 400],
  ["GAR Meson Scanners", "/obj/item/clothing/glasses/meson/gar", 500],
  ["Explorer's Webbing", "/obj/item/storage/belt/mining", 500],
  ["Survival Medipen", "/obj/item/reagent_containers/hypospray/medipen/survival", 500],
  ["Brute First-Aid Kit", "/obj/item/storage/firstaid/brute", 600],
  ["Tracking Implant Kit", "/obj/item/storage/box/minertracker", 600],
  ["Jaunter", "/obj/item/wormhole_jaunter", 750],
  ["Kinetic Crusher", "/obj/item/twohanded/kinetic_crusher", 750],
  ["Kinetic Accelerator", "/obj/item/gun/energy/kinetic_accelerator", 750],
  ["Advanced Scanner", "/obj/item/t_scanner/adv_mining_scanner", 800],
  ["Resonator", "/obj/item/resonator", 800],
  ["Fulton Pack", "/obj/item/extraction_pack", 1000],
  ["Lazarus Injector", "/obj/item/lazarus_injector", 1000],
  ["Silver Pickaxe", "/obj/item/pickaxe/silver", 1000],
  ["Mining Conscription Kit", "/obj/item/storage/backpack/duffelbag/mining_conscript", 1500],
  ["Jetpack Upgrade", "/obj/item/tank/jetpack/suit", 2000],
  ["Mining Hardsuit", "/obj/item/clothing/suit/space/hardsuit/mining", 2000],
  ["Diamond Pickaxe", "/obj/item/pickaxe/diamond", 2000],
  ["Super Resonator", "/obj/item/resonator/upgraded", 2500],
  ["Jump Boots", "/obj/item/clothing/shoes/bhop", 2500],
  ["Luxury Shelter Capsule", "/obj/item/survivalcapsule/luxury", 3000],
  ["Nanotrasen Minebot", "/mob/living/simple_animal/hostile/mining_drone", 800],
  ["Minebot Melee Upgrade", "/obj/item/mine_bot_upgrade", 400],
  ["Minebot Armor Upgrade", "/obj/item/mine_bot_upgrade/health", 400],
  ["Minebot Cooldown Upgrade", "/obj/item/borg/upgrade/modkit/cooldown/minebot", 600],
  ["Minebot AI Upgrade", "/obj/item/slimepotion/slime/sentience/mining", 1000],
  ["KA Minebot Passthrough", "/obj/item/borg/upgrade/modkit/minebot_passthrough", 100],
  ["KA White Tracer Rounds", "/obj/item/borg/upgrade/modkit/tracer", 100],
  ["KA Adjustable Tracer Rounds", "/obj/item/borg/upgrade/modkit/tracer/adjustable", 150],
  ["KA Super Chassis", "/obj/item/borg/upgrade/modkit/chassis_mod", 250],
  ["KA Hyper Chassis", "/obj/item/borg/upgrade/modkit/chassis_mod/orange", 300],
  ["KA Range Increase", "/obj/item/borg/upgrade/modkit/range", 1000],
  ["KA Damage Increase", "/obj/item/borg/upgrade/modkit/damage", 1000],
  ["KA Cooldown Decrease", "/obj/item/borg/upgrade/modkit/cooldown", 1000],
  ["KA AoE Damage", "/obj/item/borg/upgrade/modkit/aoe/mobs", 2000],
];
/** The golem ship's vendor has a few more */
const GOLEM_PRIZES: [string, string, number][] = [
  ["Extra Id", "/obj/item/card/id/mining", 250],
  ["Science Goggles", "/obj/item/clothing/glasses/science", 250],
  ["Monkey Cube", "/obj/item/reagent_containers/food/snacks/monkeycube", 300],
  ["Toolbelt", "/obj/item/storage/belt/utility", 350],
  ["Royal Cape of the Liberator", "/obj/item/bedsheet/rd/royal_cape", 500],
  ["Grey Slime Extract", "/obj/item/slime_extract/grey", 1000],
  ["Modification Kit", "/obj/item/borg/upgrade/modkit/trigger_guard", 1700],
  ["The Liberator's Legacy", "/obj/item/storage/box/rndboards", 2000],
];
/** RedeemVoucher(): what a mining voucher can be swapped for */
const VOUCHER_KITS: Record<string, string[]> = {
  "Survival Capsule and Explorer's Webbing": ["/obj/item/storage/belt/mining/vendor"],
  "Resonator Kit": ["/obj/item/extinguisher/mini", "/obj/item/resonator"],
  "Minebot Kit": ["/mob/living/simple_animal/hostile/mining_drone", "/obj/item/weldingtool/hugetank", "/obj/item/clothing/head/welding", "/obj/item/borg/upgrade/modkit/minebot_passthrough"],
  "Extraction and Rescue Kit": ["/obj/item/extraction_pack", "/obj/item/fulton_core", "/obj/item/stack/marker_beacon/thirty"],
  "Crusher Kit": ["/obj/item/extinguisher/mini", "/obj/item/twohanded/kinetic_crusher"],
  "Mining Conscription Kit": ["/obj/item/storage/backpack/duffelbag/mining_conscript"],
};

export class MiningVendor extends Machinery implements UIHost {
  override type = "/obj/machinery/mineral/equipment_vendor";
  override exAct(severity: number) {
    doSparks(5, this);
    if (prob(50 / severity) && severity < 3) this.qdel();
  }
  uiKind = "miningvendor";
  uiSize: [number, number] = [400, 480];
  prizes() {
    const list = this.isType("/obj/machinery/mineral/equipment_vendor/golem") ? [...MINING_PRIZES, ...GOLEM_PRIZES] : MINING_PRIZES;
    return list.filter(([, path]) => typeExists(path)).map(([name, path, cost]) => ({ name, path, cost }));
  }
  uiData(user: Mob) {
    const card = (user as Mob & { getIdCard?(): { account: number | null } | null }).getIdCard?.();
    const acct = getAccount(card?.account);
    return { points: acct?.balance ?? 0, hasCard: !!acct, prizes: this.prizes() };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "buy") return false;
    const card = (user as Mob & { getIdCard?(): { account: number | null } | null }).getIdCard?.() ?? null;
    if (!getAccount(card?.account)) return user.toChat("<span class='warning'>Error: An ID with a registered account is required!</span>"), false;
    const prize = this.prizes().find((p) => p.path === params.path);
    if (!prize) return user.toChat("<span class='warning'>Error: Invalid choice!</span>"), false;
    if (!charge(card, prize.cost, prize.name)) return user.toChat(`<span class='warning'>Error: Insufficient credits for ${escapeHtml(prize.name)}!</span>`), false;
    user.toChat(`<span class='notice'>${escapeHtml(this.name)} clanks to life briefly before vending ${escapeHtml(prize.name)}!</span>`);
    world.spawn(prize.path, this.getTurf());
SSblackbox.recordFeedback(FeedbackType.NestedTally, "mining_equipment_bought", 1, [this.type, prize.path]);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/mining_voucher")) {
      user.client?.openWindow({ id: "picker:voucher", kind: "picker", title: "Mining Voucher Redemption", width: 320, height: 260, data: { ui: "miningvoucher", action: "redeem", arg: "kit", extra: { vendor: this.id, voucher: item.id }, options: Object.keys(VOUCHER_KITS).map((k) => ({ id: k, name: k })) } });
      return true;
    }
    return super.attackBy(item, user);
  }
}
registerUI("miningvoucher", (p, action, params) => {
  const u = p.mob;
  const vendor = world.get(Number(params.vendor));
  const voucher = world.get(Number(params.voucher));
  const kit = VOUCHER_KITS[String(params.kit)];
  if (action !== "redeem" || !u || !kit || !(vendor instanceof MiningVendor) || !voucher || voucher.destroyed || voucher.loc !== u || !u.adjacent(vendor)) return;
  const t = vendor.getTurf();
  for (const path of kit) {
    const thing = world.spawn(path, t);
    // the vendor's webbing comes with a shelter capsule
    if (path === "/obj/item/storage/belt/mining/vendor" && !thing.contents.length) world.spawn("/obj/item/survivalcapsule", thing);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "mining_voucher_redeemed", 1, String(params.kit));
  voucher.qdel();
});

/** The conscription kit's access card: swipe it on an ID for mining access */
export class MiningAccessCard extends Item {
  override type = "/obj/item/card/mining_access_card";
}
registerType("/obj/item/card/mining_access_card", MiningAccessCard);
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof MiningAccessCard) || !target.isType("/obj/item/card/id")) return;
  const id = target as Atom & { access: number[] };
  for (const a of [ACCESS.mining, ACCESS.mining_station, ACCESS.mech_mining, ACCESS.mineral_storeroom, ACCESS.cargo]) if (!id.access.includes(a)) id.access.push(a);
  user.toChat(`You upgrade ${escapeHtml(target.name)} with mining access.`);
  item.qdel();
  out.handled = true;
});

/** Pickaxes get their mining speed from toolspeed, the turf code handles the rest */

registerType("/turf/closed/mineral/random", RandomMineral);
registerType("/obj/item/stack/ore", Ore);
registerType("/obj/machinery/mineral/ore_redemption", OreRedemption);
registerType("/obj/machinery/mineral/equipment_vendor", MiningVendor);
void escapeHtml;
void Human;
void pick;
void ({} as Turf);
