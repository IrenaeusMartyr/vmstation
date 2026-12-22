// The outfitters (a departure, docs/2026-12-21-frontier.md): every machine the station game has a circuit board for, and
// its vendors and furniture besides, sold in a crate from the back pages of the catalogue (catalogue.ts). Pull the crate to
// where the machine should stand and open it. So a ship can have a cloning bay, a robotics shop, a kitchen garden or a
// slot machine, if her crew will give up the floor for it; and so can a hut on a moon, if there is power to it.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType, initial, resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { Living } from "../mobs/living";
import { Structure } from "../objects/structures";
import { factionOfMob, type FactionId } from "./factions";
import { SHIP_CONSOLE, SHIP_MACHINE, SHIP_STORES } from "./parts";
import { settleIn, type Owned } from "./webs";

export const MACHINE_CRATE = "/obj/structure/machine_crate";
defineType(MACHINE_CRATE, "/obj/structure", {
  name: "crated machine", desc: "Slats, straw and a machine. Pull it to where the machine should stand, and open it with an empty hand.", icon: SHIP_STORES, iconState: "machine_crate", anchored: false, density: true, maxIntegrity: 200,
});

export interface Machine {
  id: string;
  type: string;
  name: string;
  desc: string;
  group: string;
  cost: number;
}
const M = "/obj/machinery";
/** Not for a ship: things that belong to one place, that fly somebody else's shuttle, or that aren't anybody's to sell */
const NOT_SOLD = [
  "/computer/shuttle", "/computer/camera_advanced/syndie", "/computer/camera_advanced/base_construction", "/computer/auxillary_base", "/computer/atmos_control/tank", "/computer/bounty", "/computer/bsa_control", "/computer/card", "/computer/cargo",
  "/computer/communications", "/computer/holodeck", "/computer/prisoner", "/computer/pod", "/computer/sat_control", "/computer/telecomms", "/computer/message_monitor", "/computer/security/mining", "/computer/security/research", "/computer/monitor/secret",
  "/computer/stationalert", "/computer/station_alert", "/computer/atmos_alert", "/power/rtg/abductor", "/announcement_system", "/bsa", "/chem_dispenser/abductor", "/dna_vault", "/gulag_teleporter", "/mineral/equipment_vendor/golem", "/spaceship_navigation_beacon", "/telecomms",
  "/rnd/production/techfab/department/", "/rnd/production/protolathe/department", "/rnd/production/circuit_imprinter/department", "/vending/magivend", "/vending/liberationstation", "/vending/toyliberationstation", "/vending/syndichem", "/vending/boozeomat/", "/vending/medical/", "/vending/cigarette/", "/vending/wallmed", "/vending/cola/random", "/vending/snack/random", "/vending/autodrobe/all_access", "/vending/plasmaresearch", "/vending/security", "/computer/warrant", "/paystand", "/ore_silo",
].map((x) => M + x);
/** And what has no board and is sold all the same */
const BESIDES = [
  "jukebox", "photocopier", "bookbinder", "libraryscanner", "washing_machine", "icecream_vat", "aug_manipulator", "iv_drip", "defibrillator_mount/loaded", "newscaster", "shieldgen", "flasher/portable", "field/generator", "pipedispenser", "pipedispenser/disposal", "doppler_array/research/science",
  "suit_storage_unit/standard_unit", "suit_storage_unit/mining/eva", "suit_storage_unit/engine", "suit_storage_unit/radsuit", "power/shieldwallgen", "syndicatebomb/training",
].map((x) => `${M}/${x}`);
/** Where each goes in the list: the first that fits */
const GROUPS: [string, RegExp][] = [
  ["Machines: vendors", /\/vending/],
  ["Machines: sick bay", /sleeper|stasis|cryo|clone|cloning|dna_scanner|scan_console|med_data|operating|computer\/crew|chem_|smoke_machine|limbgrower|harvester|fat_sucker|pandemic|iv_drip|defib|aug_manip/],
  ["Machines: galley and garden", /biogenerator|condi|drinks|dish_drive|deepfryer|gibber|hydroponics|microwave|monkey|plantgenes|processor$|seed_extractor|smartfridge|icecream|reagentgrinder/],
  ["Machines: science", /rnd|rdcon|rdserv|nanite|xenobio|slime|launchpad|quantumpad|teleport|doppler|experimentor/],
  ["Machines: robotics and minds", /mech|recharge_station|robotics|aifixer|upload|computer\/mecha/],
  ["Machines: power and air", /\/power\/|thermomachine|circulator|turbine|solar|supermatter|field|pipedispenser|space_heater|apc_control|computer\/monitor|atmos_control|liquid_pump/],
  ["Machines: security", /security|secure_data|scanner_gate|flasher|shieldgen|syndicatebomb|recharger/],
  ["Machines: workshop", /autolathe|cell_charger|ore_redemption|stacking|recycler|equipment_vendor|suit_storage/],
  ["Machines: comforts", /./],
];
/** Prices that aren't the usual, the first that fits */
const PRICES: [RegExp, number][] = [
  [/teleport|quantumpad|launchpad/, 2500], [/experimentor|upload|aifixer/, 2000], [/clonepod\/experimental|prototype_cloning/, 3500], [/clonepod|computer\/cloning/, 1800], [/mecha_part|limbgrower|chem_dispenser$/, 1500], [/rnd\/production|rnd\/server|rdconsole|nanite/, 1200],
  [/scan_console|dna_scanner|cryo|stasis|chem_master|smoke_machine|pandemic|harvester|xenobio/, 900], [/power\/|field\/generator|shieldgen|shieldwall/, 800], [/sleeper|chem_|autolathe|biogenerator|ore_redemption|equipment_vendor|robotics|mech/, 700], [/vending|suit_storage/, 500], [/./, 350],
];
/** What wants telling before it is bought */
const NOTES: [RegExp, string][] = [
  [/clone|cloning|dna_scanner|scan_console|prototype/, "The pod, the scanner and the console go side by side."],
  [/rdconsole|rnd\/production\/(proto|circuit)|destructive/, "Consoles find the machines within three paces of them, and work from our own crew's research."],
  [/rnd\/server/, "One running earns our crew research points for the rest of the round."],
  [/teleport/, "Hub, station and console, in a row."], [/quantumpad|launchpad/, "Wants another, or a console, and a multitool to introduce them."],
  [/cryo|thermomachine|circulator|turbine|compressor|liquid_pump/, "Wants pipes. Bring a pipe dispenser."], [/power\/|solar/, "Wants a cable under it."], [/mech_bay|recharge_port/, "The port and its console, either side of where the exosuit stands."],
  [/xenobio/, "It looks over whatever room it is in."],
];

let sold: Map<string, Machine> | null = null;
/** Everything in the back pages, by id */
export function machines(): Map<string, Machine> {
  if (sold) return sold;
  sold = new Map();
  const types = new Set<string>(BESIDES);
  for (const b of subtypesOf("/obj/item/circuitboard")) {
    const t = resolvedVars(b).buildPath as { $type?: string } | string | null;
    const path = typeof t === "string" ? t : t?.$type;
    if (path) types.add(path);
  }
  for (const v of subtypesOf(`${M}/vending`)) types.add(v);
  for (const type of types) {
    if (!typeExists(type) || !type.startsWith(`${M}/`) || type === `${M}/vending/wardrobe` || type.startsWith(SHIP_MACHINE) || type.startsWith(SHIP_CONSOLE) || NOT_SOLD.some((x) => type === x || type.startsWith(x.endsWith("/") ? x : `${x}/`))) continue;
    const name = String(initial(type, "name") ?? "machine");
    const note = NOTES.find(([re]) => re.test(type))?.[1] ?? "";
    sold.set(`machine:${type}`, {
      id: `machine:${type}`, type, name: name[0].toUpperCase() + name.slice(1), desc: [String(initial(type, "desc") ?? ""), note].filter(Boolean).join(" "),
      group: GROUPS.find(([, re]) => re.test(type))![0], cost: PRICES.find(([re]) => re.test(type))![1],
    });
  }
  return sold;
}

export class MachineCrate extends Structure {
  override type = MACHINE_CRATE;
  machine = `${M}/autolathe`;
  private busy = false;
  packed(type: string): this {
    this.machine = type;
    this.name = `crated ${String(initial(type, "name") ?? "machine")}`;
    this.updateIcon();
    return this;
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), `Stencilled on the side: <b>${e(String(initial(this.machine, "name") ?? "machine"))}</b>. An empty hand sets it up where the crate stands.`];
  }
  /** Why it can't stand here, or null */
  blocked(T: Turf | null): string | null {
    if (!T || !T.isType("/turf/open") || T.isType("/turf/open/space") || T.isType("/turf/open/lava") || T.isType("/turf/open/water")) return "It wants a floor under it.";
    const wide = Math.max(1, Math.round(Number(initial(this.machine, "boundWidth") ?? 32) / 32));
    for (let i = 0; i < wide; i++) {
      const X = world.turfAt(T.x + i, T.y, T.z);
      if (!X || X.density || X.contents.some((A) => A !== this && !(A instanceof Living) && A.density)) return "There is something in the way.";
      if (X.contents.some((A) => A.isType("/obj/machinery/door") || A.isType("/obj/structure/ladder") || A.isType("/obj/machinery/ship/cargo_pad"))) return "Not there: people will want to get through.";
    }
    return null;
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living) || user.intent !== Intent.Help) return super.attackHand(user);
    void this.unpack(user);
    return true;
  }
  async unpack(user: Living) {
    if (this.busy) return;
    const no = this.blocked(this.getTurf());
    if (no) return user.toChat(`<span class='warning'>${no}</span>`);
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts taking the slats off ${e(this.name)}.</span>`, "<span class='notice'>You start on the slats...</span>");
    this.playSound("sound/items/crowbar.ogg", 50, true);
    const ok = await user.doAfter(50, this);
    this.busy = false;
    const T = this.getTurf();
    if (!ok || this.destroyed || !T || this.blocked(T)) return;
    this.setUp(T, factionOfMob(user));
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} set up ${this.machine} at ${T.x},${T.y},${T.z}`);
  }
  setUp(T: Turf, f: FactionId | null): Atom {
    const A = world.spawn<Atom>(this.machine, T, { setUpBy: f } satisfies Partial<Owned>);
    (A as Atom & { anchored?: boolean }).anchored = !A.isType("/obj/machinery/flasher/portable") && !A.isType("/obj/machinery/iv_drip") && !A.isType("/obj/machinery/space_heater") && !A.isType("/obj/machinery/icecream_vat");
    (A as Owned).setUpBy = f;
    if (f) settleIn(A);
    (A as Atom & { powerChange?(): void }).powerChange?.();
    A.updateIcon();
    T.playSound("sound/items/ratchet.ogg", 50, true);
    this.qdel();
    return A;
  }
}
registerType(MACHINE_CRATE, MachineCrate);
/** One of them, in its crate */
export const crated = (type: string, T: Atom): MachineCrate => world.spawn<MachineCrate>(MACHINE_CRATE, T).packed(type);
