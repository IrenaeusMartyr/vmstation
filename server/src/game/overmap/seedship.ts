// The seed ship (a departure, docs/2026-12-20-space.md): the Free Colonies Vessel Dandelion, a colony ship of twenty
// sleepers at the end of a very long voyage. They wake from cryogenic storage with the journey done and a world to
// settle. They are of many kinds, human, lizard, ethereal, plasmaman and squid, and their common tongue is Galactic
// Uncommon. The ship is a small station of its own: a bridge, the captain's quarters and the executive captain's
// office with the ship's registry, a cryo deck, a sick bay, a security office with a cell, a mess with a garden,
// a workshop, a hold of everything a colony starts with, and engineering with the reactor, the air stores and the
// fuel ports of ten thrusters. Its doors answer to the ship's own access, which the registry console writes onto
// cards. By default it takes the whole ghost role budget (spawner_budget.ts): VMSTATION_SEED_SHIP turns it off.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { MapJson } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { IdCard } from "../items/items";
import { MobSpawn } from "../mob_spawn";
import type { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import type { UIHost } from "../ui";
import { HELM } from "./helm";
import { PORT, SHIP_TEMPLATES, build, hull, o, paper, type Obj } from "./ships";
import { SPACE_OBJECTS, spaceScreen } from "./sprites";
import { world } from "../../engine/world";
import { BROKEN } from "../machinery/machinery";
import { pickWeight } from "../util";

export const SEED_SHIP = "seed_ship";
export const SEED_GROUP = "seed_ship";
const NAME = "FCV Dandelion";
const AREA = "/area/shuttle/seed_ship";
defineType(AREA, "/area/shuttle", { name: NAME, blobAllowed: false, ambientsounds: ["sound/ambience/ambitech.ogg", "sound/ambience/ambitech2.ogg", "sound/ambience/ambigen10.ogg", "sound/ambience/ambigen12.ogg"] });

/** The world the ship was sent to: named on the bridge's arrival report (setup.ts picks it before the ship is built) */
export const seedShipDestination: { id: string | null; name: string } = { id: null, name: "a world not yet named" };
/** What it costs the ghost role budget: a point a sleeper */
export const SEED_SHIP_COST = 20;
/** How full its heaters are on arrival: braking from a voyage that long used the rest */
export const SEED_SHIP_FUEL = 0.1;

// ================= the ship's own access =================
/** The ship's doors and lockers answer to these, and to nothing the station issues */
export const SHIP_ACCESS = { crew: 250, command: 251, security: 252, medical: 253, engineering: 254, stores: 255 } as const;
const ACCESS_LABELS: [number, string][] = [
  [SHIP_ACCESS.crew, "Crew"],
  [SHIP_ACCESS.command, "Command"],
  [SHIP_ACCESS.security, "Security"],
  [SHIP_ACCESS.medical, "Sick Bay"],
  [SHIP_ACCESS.engineering, "Engineering"],
  [SHIP_ACCESS.stores, "Stores"],
];
const A = SHIP_ACCESS;

/** The ship's posts: what each is called, and the doors it opens */
const POSTS: { id: string; title: string; access: number[] }[] = [
  { id: "captain", title: "Captain", access: [A.crew, A.command, A.security, A.medical, A.engineering, A.stores] },
  { id: "executive", title: "Executive Captain", access: [A.crew, A.command, A.security, A.medical, A.engineering, A.stores] },
  { id: "marshal", title: "Ship's Marshal", access: [A.crew, A.command, A.security] },
  { id: "deputy", title: "Deputy", access: [A.crew, A.security] },
  { id: "chief", title: "Chief Engineer", access: [A.crew, A.command, A.engineering] },
  { id: "engineer", title: "Ship's Engineer", access: [A.crew, A.engineering] },
  { id: "doctor", title: "Ship's Doctor", access: [A.crew, A.medical] },
  { id: "quartermaster", title: "Quartermaster", access: [A.crew, A.stores] },
  { id: "settler", title: "Settler", access: [A.crew] },
];
const postOf = (id: string) => POSTS.find((P) => P.id === id)!;

// ================= who is aboard =================
const T = (path: string) => ({ $type: path });
const SPAWN = "/obj/effect/mob_spawn/human/seed_ship";
/** The kinds the Free Colonies are made of, and how many of each in a crew of twenty or so */
const KINDS = { "/datum/species/human": 7, "/datum/species/lizard": 4, "/datum/species/ethereal": 3, "/datum/species/plasmaman": 3, "/datum/species/squid": 2 };

// Everyone wears the Free Colonies' teal (clothing.ts), with a handheld radio: the ship has no telecommunications of its own
defineType("/datum/outfit/seed_ship", "/datum/outfit", {
  name: "Dandelion Settler",
  uniform: T("/obj/item/clothing/under/colony"),
  shoes: T("/obj/item/clothing/shoes/workboots"),
  gloves: T("/obj/item/clothing/gloves/color/black"),
  head: T("/obj/item/clothing/head/soft/blue"),
  back: T("/obj/item/storage/backpack/satchel"),
  belt: T("/obj/item/storage/belt/utility"),
  id: T("/obj/item/card/id"),
  lPocket: T("/obj/item/radio"),
  rPocket: T("/obj/item/flashlight"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/crowbar": 1, "/obj/item/shovel/spade": 1, "/obj/item/claim_flag/settlers": 1 },
});
defineType("/datum/outfit/seed_ship/captain", "/datum/outfit/seed_ship", {
  name: "Dandelion Captain",
  uniform: T("/obj/item/clothing/under/colony/command"),
  suit: T("/obj/item/clothing/suit/jacket/miljacket"),
  shoes: T("/obj/item/clothing/shoes/laceup"),
  head: T("/obj/item/clothing/head/beret/black"),
  neck: T("/obj/item/clothing/neck/cloak"),
  belt: null,
  id: T("/obj/item/card/id/gold"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/megaphone": 1, "/obj/item/twohanded/binoculars": 1, "/obj/item/gun/energy/e_gun/mini": 1, "/obj/item/claim_flag/settlers": 2 },
});
defineType("/datum/outfit/seed_ship/executive", "/datum/outfit/seed_ship", {
  name: "Dandelion Executive Captain",
  uniform: T("/obj/item/clothing/under/colony/command"),
  shoes: T("/obj/item/clothing/shoes/laceup"),
  head: T("/obj/item/clothing/head/beret"),
  belt: null,
  id: T("/obj/item/card/id/silver"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/clipboard": 1, "/obj/item/pen": 1, "/obj/item/storage/box/ids": 1, "/obj/item/stack/spacecash/c1000": 2 },
});
defineType("/datum/outfit/seed_ship/marshal", "/datum/outfit/seed_ship", {
  name: "Dandelion Marshal",
  uniform: T("/obj/item/clothing/under/colony/command"),
  suit: T("/obj/item/clothing/suit/armor/vest/alt"),
  shoes: T("/obj/item/clothing/shoes/jackboots"),
  head: T("/obj/item/clothing/head/beret/sec/navyofficer"),
  glasses: T("/obj/item/clothing/glasses/hud/security/sunglasses"),
  belt: T("/obj/item/storage/belt/security/full"),
  id: T("/obj/item/card/id/silver"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/gun/energy/e_gun": 1, "/obj/item/storage/box/handcuffs": 1 },
});
defineType("/datum/outfit/seed_ship/deputy", "/datum/outfit/seed_ship", {
  name: "Dandelion Deputy",
  suit: T("/obj/item/clothing/suit/armor/vest"),
  shoes: T("/obj/item/clothing/shoes/jackboots"),
  head: T("/obj/item/clothing/head/beret/sec"),
  belt: T("/obj/item/storage/belt/security/full"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/gun/energy/disabler": 1, "/obj/item/restraints/handcuffs": 2 },
});
defineType("/datum/outfit/seed_ship/chief", "/datum/outfit/seed_ship", {
  name: "Dandelion Chief Engineer",
  uniform: T("/obj/item/clothing/under/colony/command"),
  suit: T("/obj/item/clothing/suit/hazardvest"),
  gloves: T("/obj/item/clothing/gloves/color/yellow"),
  head: T("/obj/item/clothing/head/hardhat/white"),
  glasses: T("/obj/item/clothing/glasses/meson/engine"),
  back: T("/obj/item/storage/backpack/industrial"),
  belt: T("/obj/item/storage/belt/utility/chief/full"),
  id: T("/obj/item/card/id/silver"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/areaeditor/blueprints": 1, "/obj/item/construction/rcd/loaded": 1, "/obj/item/pipe_dispenser": 1, "/obj/item/analyzer": 1 },
});
defineType("/datum/outfit/seed_ship/engineer", "/datum/outfit/seed_ship", {
  name: "Dandelion Engineer",
  suit: T("/obj/item/clothing/suit/hazardvest"),
  gloves: T("/obj/item/clothing/gloves/color/yellow"),
  head: T("/obj/item/clothing/head/hardhat"),
  glasses: T("/obj/item/clothing/glasses/meson"),
  back: T("/obj/item/storage/backpack/industrial"),
  belt: T("/obj/item/storage/belt/utility/full"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/stack/cable_coil": 2, "/obj/item/analyzer": 1, "/obj/item/t_scanner": 1 },
});
defineType("/datum/outfit/seed_ship/doctor", "/datum/outfit/seed_ship", {
  name: "Dandelion Doctor",
  uniform: T("/obj/item/clothing/under/colony/medic"),
  suit: T("/obj/item/clothing/suit/toggle/labcoat"),
  shoes: T("/obj/item/clothing/shoes/sneakers/white"),
  gloves: T("/obj/item/clothing/gloves/color/latex/nitrile"),
  head: null,
  glasses: T("/obj/item/clothing/glasses/hud/health"),
  back: T("/obj/item/storage/backpack/medic"),
  belt: T("/obj/item/storage/belt/medical"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/storage/firstaid/regular": 1, "/obj/item/healthanalyzer": 1, "/obj/item/reagent_containers/hypospray/medipen": 2 },
});
defineType("/datum/outfit/seed_ship/quartermaster", "/datum/outfit/seed_ship", {
  name: "Dandelion Quartermaster",
  suit: T("/obj/item/clothing/suit/jacket/puffer/vest"),
  head: T("/obj/item/clothing/head/soft"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/clipboard": 1, "/obj/item/hand_labeler": 1, "/obj/item/export_scanner": 1, "/obj/item/gps": 1 },
});

const WOKE = "<span class='big bold'>The long sleep is over.</span><b> The <i>Dandelion</i> left the Free Colonies before you were old, and has arrived: the bridge's report names the world she was sent to. You and nineteen others, of every kind the Colonies are made of, were frozen to settle it. You speak Galactic Uncommon, the Colonies' tongue. ";
const SETTLE = " Land the ship, raise the first buildings from the hold, plant the Colonies' flag, and make a place that will still be standing when the next ship comes. Whoever was here first is a neighbour until they prove otherwise.</b>";
defineType(SPAWN, "/obj/effect/mob_spawn/human", {
  name: "cryogenic sleeper",
  desc: "A colonist of the Free Colonies sleeps in it, frosted over, as they have for longer than anyone aboard has been alive.",
  icon: SPACE_OBJECTS,
  iconState: "cryo_pod",
  roundstart: false,
  death: false,
  random: true,
  mobName: "a Dandelion settler",
  outfit: T("/datum/outfit/seed_ship"),
  idJob: "Settler",
  assignedrole: "Dandelion Settler",
  idAccessList: postOf("settler").access,
  flavourText: `${WOKE}You are a <u>settler</u>: the hands the colony is built with. Farm, dig, build, and do what the captain and the executive captain ask.${SETTLE}`,
});
function post(id: string, outfit: string, mobName: string, what: string) {
  const P = postOf(id);
  defineType(`${SPAWN}/${id}`, SPAWN, {
    name: `${P.title.toLowerCase()}'s cryogenic sleeper`,
    mobName,
    outfit: T(`/datum/outfit/seed_ship/${outfit}`),
    idJob: P.title,
    assignedrole: `Dandelion ${P.title}`,
    idAccessList: P.access,
    flavourText: `${WOKE}${what}${SETTLE}`,
  });
}
post("captain", "captain", "the captain of the Dandelion", "You are her <u>captain</u>. The ship is yours to fly and the colony yours to found: choose the ground, give the order to land, and answer for all twenty.");
post("executive", "executive", "the Dandelion's executive captain", "You are the <u>executive captain</u>: the captain flies the ship, and you run it. The registry console in your office writes the ship's access onto cards, the manifest is yours, and so is every argument about who does what. If the captain falls, you are the captain.");
post("marshal", "marshal", "the Dandelion's marshal", "You are the ship's <u>marshal</u>. Keep the peace aboard and on the ground, keep the armoury locked, and keep the colony safe from whatever this world holds. You answer to the captain.");
post("deputy", "deputy", "a Dandelion deputy", "You are a <u>deputy</u> of the ship's marshal: the colony's watch, and its first line when something comes out of the dark.");
post("chief", "chief", "the Dandelion's chief engineer", "You are the <u>chief engineer</u>. The reactor, the air and the ten thrusters are yours, and they burn plasma: watch the gauge, because lifting off a world costs three times what leaving a dock does. On the ground, the blueprints in your bag turn walls into a building with power.");
post("engineer", "engineer", "a Dandelion engineer", "You are a ship's <u>engineer</u>. Keep her flying, then take her hold apart and build a town out of it: walls, power, air, machines.");
post("doctor", "doctor", "a Dandelion doctor", "You are a ship's <u>doctor</u>. Twenty people are all the colony there is: none of them is spare. The sick bay comes with you when you land.");
post("quartermaster", "quartermaster", "the Dandelion's quartermaster", "You are the <u>quartermaster</u>. Everything the colony will ever start with is in the hold, and you are the one who knows where. Hand it out so that it lasts.");

// What a sleeper leaves behind: the pod, open and empty. It will still do for a bed
const OPEN_POD = "/obj/structure/bed/seed_pod";
defineType(OPEN_POD, "/obj/structure/bed", {
  name: "empty cryogenic sleeper",
  desc: "Its canopy is up and its cushion still holds the shape of whoever slept the voyage in it. The frost is gone. It would do for a bed.",
  icon: SPACE_OBJECTS,
  iconState: "cryo_pod_open",
});

/** A sleeper of the seed ship: whoever wakes is of one of the Colonies' kinds, and speaks its tongue */
export class SeedShipSpawn extends MobSpawn {
  override type = SPAWN;
  /** The kind this sleeper holds, when it isn't left to chance */
  kind: string | null = null;
  override equip(m: Living) {
    if (m instanceof Human) {
      const kind = this.kind ?? pickWeight(KINDS);
      if (kind) m.setSpecies(kind);
      // A plasmaman wakes already sealed in: the ship's air is the kind that burns them
      m.species.beforeEquipJob(null, m);
    }
    super.equip(m);
  }
  /** The pod stays where it was, opened */
  override create(player: Parameters<MobSpawn["create"]>[0]) {
    const T = this.getTurf();
    super.create(player);
    if (!T || !this.destroyed) return;
    world.spawn(OPEN_POD, T);
    T.playSound("sound/vm/space/cryo_open.ogg", 55, false);
  }
  override special(m: Living) {
    // What their kind gets on taking up a post: a lizard's Draconic
    if (m instanceof Human) m.species.afterEquipJob(null, m);
    speaksUncommon(m);
  }
}
registerType(SPAWN, SeedShipSpawn);

/** Galactic Uncommon in place of Galactic Common; whatever else their kind speaks, they keep */
export function speaksUncommon(m: Living) {
  // The body's holder and the mind's, where there is one: Common goes from both, and from what the body shadows
  for (const H of new Set([m.getLanguageHolder(false), m.getLanguageHolder()])) {
    H.removeLanguage("galactic_common");
    H.removeLanguage("galactic_common", true);
    H.grantLanguage("galactic_uncommon");
    H.selectedDefaultLanguage = "galactic_uncommon";
  }
}

// ================= the registry =================
const REGISTRY = "/obj/machinery/computer/ship_registry";
defineType(REGISTRY, "/obj/machinery/computer", {
  name: "ship's registry console",
  desc: "The Dandelion's own identification console. It writes the ship's access onto a card, and knows nothing of anybody else's.",
  iconScreen: "id",
  iconKeyboard: "id_key",
  lightColor: "#7DE1E1",
  reqAccess: [SHIP_ACCESS.command],
});
/** /obj/machinery/computer/ship_registry: the executive captain's console. A card goes in, and comes out with a post */
export class ShipRegistry extends Computer implements UIHost {
  override type = REGISTRY;
  uiKind = "browse";
  uiSize: [number, number] = [440, 420];
  card: IdCard | null = null;

  /** Its own screen: a card, and the manifest beside it */
  protected override screenOverlays() {
    return this.stat & BROKEN ? super.screenOverlays() : spaceScreen("registry");
  }

  uiTitle() {
    return "Ship's Registry";
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof IdCard) {
      if (this.card) user.toChat("<span class='warning'>There's already a card in the console.</span>");
      else if (user.transferItemTo(I, this)) {
        this.card = I;
        this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
        user.toChat("<span class='notice'>You slot the card into the registry.</span>");
      }
      return true;
    }
    return super.attackBy(I, user, params);
  }

  override destroy() {
    this.card?.forceMove(this.getTurf());
    this.card = null;
    super.destroy();
  }

  uiData() {
    const link = (act: string, label: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    let dat = `<h3 style='margin:2px 0'>${e(NAME)}: Registry</h3>`;
    const C = this.card;
    if (!C) return { html: `${dat}<i>No card. Use an identification card on the console.</i><br><br><span style='color:#888'>A card with Command access on the one using the console unlocks it.</span>` };
    dat += `<b>Card:</b> ${e(C.registeredName ?? "unregistered")} <span style='color:#888'>(${e(C.assignment ?? "no post")})</span> ${link("eject", "[Eject]")}<br><br>`;
    dat += "<b>Post</b><br>";
    dat += POSTS.map((P) => link("post", C.assignment === P.title ? `<b>${e(P.title)}</b>` : e(P.title), { post: P.id })).join(" &middot; ");
    dat += `<br>${link("post", "Strike from the manifest", { post: "" })}<br><br><b>Access</b><br>`;
    for (const [n, label] of ACCESS_LABELS) dat += `${link("access", C.access.includes(n) ? `<span style='color:#60ff80'>&#9632; ${label}</span>` : `&#9633; ${label}`, { access: n })}<br>`;
    return { html: dat };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const C = this.card;
    if (!C) return false;
    if (action === "eject") {
      C.forceMove(this.getTurf());
      user.putInHands(C);
      this.card = null;
      this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
      return true;
    }
    if (!this.allowed(user)) {
      this.playSound("sound/machines/buzz-sigh.ogg", 30);
      user.toChat("<span class='danger'>Access denied: the registry answers to the ship's command.</span>");
      return false;
    }
    const own = ACCESS_LABELS.map(([n]) => n);
    switch (action) {
      case "post": {
        const P = POSTS.find((X) => X.id === params.post);
        C.access = [...C.access.filter((n) => !own.includes(n as never)), ...(P?.access ?? [])];
        C.assignment = P?.title ?? "Unassigned";
        C.updateLabel();
        this.playSound("sound/vm/space/registry_write.ogg", 30, false);
        return true;
      }
      case "access": {
        const n = Number(params.access);
        if (!own.includes(n as never)) return false;
        C.access = C.access.includes(n) ? C.access.filter((x) => x !== n) : [...C.access, n];
        this.playSound("terminal_type", 40, false);
        return true;
      }
    }
    return false;
  }
}
registerType(REGISTRY, ShipRegistry);

// ================= the ship =================
const crate = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate", { name }), ...objs];
const big = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate/large", { name }), ...objs];
const many = (type: string, n: number): string[] => new Array<string>(n).fill(type);
const sheets = (type: string, amount: number) => o(type, { amount });
const door = (type: string, name: string, access: number) => o(type, { name, reqAccess: [access] });
const sleeper = (id?: string) => ({ objs: [o(id ? `${SPAWN}/${id}` : SPAWN, { budgetGroup: SEED_GROUP })] });
const locker = (name: string, access: number, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/secure_closet", { name, reqAccess: [access] }), ...objs];

function seedShip(): MapJson {
  const white = "/turf/open/floor/mineral/titanium/white";
  const blue = "/turf/open/floor/mineral/titanium/blue";
  const yellow = "/turf/open/floor/mineral/titanium/yellow";
  const plating = "/turf/open/floor/plating";
  const L = hull(
    {
      area: AREA,
      wall: "/turf/closed/wall/mineral/titanium",
      floor: white,
      window: "/obj/effect/spawner/structure/window/shuttle",
      door: "/obj/machinery/door/airlock/shuttle/glass",
      port: { ...PORT, id: SEED_SHIP, name: NAME, callTime: 250, ignitionTime: 100 },
    },
    {
      // The docking port is amidships, so that she fits a landing pad whichever way her locks face
      X: { objs: [o("/obj/docking_port/mobile", { ...PORT, id: SEED_SHIP, name: NAME, callTime: 250, ignitionTime: 100 })] },
      "«": { floor: plating, objs: [door("/obj/machinery/door/airlock/external", "port lock", A.crew), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: EAST })] },
      "»": { floor: plating, objs: [door("/obj/machinery/door/airlock/external", "starboard lock", A.crew), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: WEST })] },
      // ---- doors ----
      B: { floor: blue, objs: [door("/obj/machinery/door/airlock/command/glass", "Bridge", A.command)] },
      C: { objs: [door("/obj/machinery/door/airlock/command", "Captain's Quarters", A.command)] },
      E: { objs: [door("/obj/machinery/door/airlock/command/glass", "Executive Office", A.command)] },
      D: { objs: [door("/obj/machinery/door/airlock/medical/glass", "Sick Bay", A.medical)] },
      J: { objs: [door("/obj/machinery/door/airlock/security/glass", "Marshal's Office", A.security)] },
      K: { objs: [door("/obj/machinery/door/airlock/security/glass", "Cell", A.security)] },
      N: { floor: yellow, objs: [door("/obj/machinery/door/airlock/engineering/glass", "Engineering", A.engineering)] },
      // ---- the bridge ----
      H: { floor: blue, objs: [o(HELM, { dir: SOUTH })] },
      c: { floor: blue, objs: [o("/obj/structure/chair/comfy/shuttle", { dir: NORTH, name: "captain's chair" })] },
      n: {
        floor: blue,
        objs: [
          "/obj/structure/table/glass",
          paper("arrival report", `<center><b>FCV DANDELION</b><br>AUTOMATED ARRIVAL REPORT</center><br>Voyage complete. Destination: <b>${seedShipDestination.name}</b>.<br><br>All twenty sleepers viable. Hull sound. Reactor nominal.<br><b>Plasma at one tenth.</b> Braking used the rest. A landing costs little and a launch from a world costs a great deal: put her down where you mean to stay.<br><br>Unexpected: a station of the Nanotrasen company holds the middle of this sector, and other ships are abroad. None of this was here when the charts were drawn.<br><br>The Colonies' instruction stands: <i>settle, and endure</i>.`),
          "/obj/item/twohanded/binoculars",
        ],
      },
      T: {
        floor: blue,
        objs: [
          "/obj/structure/table/glass",
          paper("charter of the Dandelion", "<center><b>THE FREE COLONIES</b><br><i>to those who wake</i></center><br>You were chosen from every people the Colonies hold, because a colony of one kind fails the first time the weather is wrong for that kind.<br><br><b>The captain</b> flies the ship and chooses the ground.<br><b>The executive captain</b> keeps the manifest, the registry and the peace between departments.<br><b>The marshal</b> and deputies keep the law, which is short: nobody is left outside.<br><b>The chief engineer</b> and engineers keep the ship alive, and then take her apart to build the town.<br><b>The doctors</b> keep the twenty at twenty.<br><b>The quartermaster</b> keeps the hold, and gives out of it.<br><b>The settlers</b> are the colony. Everyone else is there to keep them alive long enough to become one.<br><br>Plant the flag. Raise walls. Put seed in the ground before you do anything clever."),
          "/obj/item/megaphone",
        ],
      },
      a: { floor: blue, objs: ["/obj/structure/table/glass", o("/obj/item/radio", { name: "bridge radio" }), "/obj/item/gps", "/obj/item/flashlight/lamp"] },
      d: { floor: blue, objs: ["/obj/machinery/computer/crew"] },
      // ---- the captain's quarters ----
      k: { objs: locker("captain's locker", A.command, "/obj/item/gun/energy/e_gun", "/obj/item/clothing/suit/armor/vest/capcarapace", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/card/id/gold") },
      b: { objs: ["/obj/structure/bed", "/obj/item/bedsheet/captain"] },
      s: { objs: [o("/obj/structure/closet/crate/secure/gear", { name: "ship's strongbox", reqAccess: [A.command] }), ...many("/obj/item/stack/spacecash/c1000", 5), "/obj/item/coin/gold", "/obj/item/coin/gold", sheets("/obj/item/stack/sheet/mineral/gold", 10), sheets("/obj/item/stack/sheet/mineral/diamond", 4)] },
      t: { objs: ["/obj/structure/table/wood", "/obj/item/pen", "/obj/item/folder/blue", "/obj/item/reagent_containers/food/drinks/bottle/champagne", paper("captain's log, before the sleep", "Last entry before I go under.<br><br>We are the fourth seed. The first three were never heard from, and the Colonies sent us anyway, because that is what a seed ship is: you throw enough of them and one takes.<br><br>Twenty of us. Five peoples. One language between us that none of us grew up speaking well. If it works here it can work anywhere, and that is the whole point.<br><br>To whoever wakes first: count the pods. If the number is twenty, we have already been luckier than the others.")] },
      y: { objs: [o("/obj/structure/chair/office/light", { dir: EAST })] },
      f: { objs: crate("the Colonies' flags", ...many("/obj/item/claim_flag/settlers", 6)) },
      x: { objs: ["/obj/item/twohanded/required/kirbyplants/random"] },
      // ---- the hall ----
      m: { objs: [o("/obj/machinery/holopad", { name: "muster holopad" })] },
      // ---- the executive office ----
      R: { objs: [o(REGISTRY, { dir: SOUTH })] },
      i: { objs: locker("registry locker", A.command, "/obj/item/storage/box/ids", "/obj/item/storage/box/ids", "/obj/item/storage/box/silver_ids", "/obj/item/hand_labeler", "/obj/item/clothing/accessory/armband", "/obj/item/clothing/accessory/armband/deputy", "/obj/item/clothing/accessory/armband/engine", "/obj/item/clothing/accessory/armband/med", "/obj/item/clothing/accessory/armband/cargo") },
      j: { objs: ["/obj/structure/filingcabinet/chestdrawer"] },
      u: {
        objs: [
          "/obj/structure/table/glass", "/obj/item/paper_bin", "/obj/item/pen", "/obj/item/stamp",
          paper("ship's manifest", `<center><b>FCV DANDELION: MANIFEST</b></center><br>${POSTS.map((P) => `<b>${P.title}</b>`).join("<br>")}<br><br>One captain, one executive captain, one marshal, two deputies, one chief engineer, two engineers, two doctors, one quartermaster, nine settlers.<br><br><b>The registry.</b> Use a card on the console, pick the post, and the card opens that post's doors: Crew, Command, Security, Sick Bay, Engineering, Stores. Blank cards are in the locker. The ship's cards mean nothing to the company's doors, and theirs mean nothing to ours.`),
        ],
      },
      z: { objs: [o("/obj/structure/chair/office/light", { dir: NORTH })] },
      l: { objs: locker("executive captain's locker", A.command, "/obj/item/gun/energy/e_gun/mini", "/obj/item/megaphone", "/obj/item/clothing/suit/armor/vest", "/obj/item/storage/box/survival", "/obj/item/gps") },
      // ---- the cryo deck ----
      1: sleeper("captain"),
      2: sleeper("executive"),
      3: sleeper("marshal"),
      4: sleeper("deputy"),
      5: sleeper("chief"),
      6: sleeper("engineer"),
      7: sleeper("doctor"),
      8: sleeper("quartermaster"),
      9: sleeper(),
      Y: { objs: [o("/obj/structure/closet/wardrobe/mixed", { name: "waking locker" }), ...many("/obj/item/storage/box/survival", 4), ...many("/obj/item/reagent_containers/food/drinks/coffee", 4), ...many("/obj/item/clothing/suit/hooded/wintercoat", 3), ...many("/obj/item/clothing/under/colony", 2), ...many("/obj/item/clothing/under/dress/colony", 2), "/obj/item/tank/internals/plasmaman/belt/full", "/obj/item/tank/internals/plasmaman/belt/full"] },
      Z: { objs: [o("/obj/machinery/computer/crew", { name: "cryo deck monitor", dir: NORTH })] },
      // ---- sick bay ----
      M: { objs: [o("/obj/machinery/sleeper", { dir: EAST })] },
      U: { objs: ["/obj/structure/table/optable", "/obj/item/storage/backpack/duffelbag/med/surgery"] },
      V: { objs: [o("/obj/machinery/computer/operating", { dir: SOUTH })] },
      q: { objs: ["/obj/machinery/chem_dispenser"] },
      r: { objs: ["/obj/machinery/vending/medical"] },
      S: { objs: ["/obj/structure/table/glass", "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/brute", "/obj/item/storage/firstaid/fire", "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/o2", "/obj/item/storage/box/syringes", "/obj/item/storage/box/beakers"] },
      L: { objs: locker("doctors' locker", A.medical, "/obj/item/defibrillator/loaded", "/obj/item/clothing/suit/space/hardsuit/medical", "/obj/item/storage/belt/medical", "/obj/item/healthanalyzer", "/obj/item/healthanalyzer", "/obj/item/clothing/glasses/hud/health", "/obj/item/reagent_containers/glass/bottle/epinephrine", "/obj/item/storage/pill_bottle/charcoal") },
      F: { objs: ["/obj/machinery/iv_drip", "/obj/item/roller", "/obj/item/roller"] },
      0: { objs: [o("/obj/structure/closet/crate/freezer", { name: "blood and milk" }), ...many("/obj/item/reagent_containers/blood/OMinus", 4), ...many("/obj/item/reagent_containers/food/condiment/milk", 4)] },
      g: { objs: ["/obj/machinery/stasis"] },
      // ---- the marshal's office ----
      $: { objs: locker("deputies' locker", A.security, "/obj/item/clothing/suit/armor/vest", "/obj/item/clothing/head/helmet/sec", "/obj/item/melee/baton/loaded", "/obj/item/assembly/flash/handheld", "/obj/item/restraints/handcuffs", "/obj/item/restraints/handcuffs", "/obj/item/flashlight/seclite") },
      "!": { objs: [o("/obj/structure/closet/secure_closet", { name: "armoury", reqAccess: [A.security, A.command] }), "/obj/item/gun/energy/e_gun", "/obj/item/gun/energy/e_gun", "/obj/item/gun/energy/laser", "/obj/item/gun/ballistic/shotgun/doublebarrel", "/obj/item/storage/box/beanbag", "/obj/item/shield/riot", "/obj/item/shield/riot", "/obj/item/clothing/suit/space/hardsuit/security", "/obj/item/storage/box/flashbangs"] },
      "~": { objs: ["/obj/structure/bed", "/obj/item/bedsheet/orange"] },
      "%": { objs: ["/obj/structure/table/reinforced", "/obj/item/storage/box/handcuffs", "/obj/item/storage/box/zipties", "/obj/item/taperecorder", "/obj/item/twohanded/binoculars", paper("the law aboard", "<b>One.</b> Nobody is left outside.<br><b>Two.</b> The hold belongs to the colony. Taking from it without the quartermaster's word is theft from all twenty.<br><b>Three.</b> The armoury opens on the captain's word or the marshal's, and for the colony's defence only.<br><b>Four.</b> A stranger is a guest until they are a threat. Decide which slowly.<br><b>Five.</b> The cell is for a night. A colony of twenty cannot afford a prisoner.")] },
      "&": { objs: ["/obj/structure/table/reinforced", "/obj/machinery/recharger"] },
      // ---- the mess and the garden ----
      "@": { objs: ["/obj/structure/table/reinforced", "/obj/item/kitchen/knife", "/obj/item/kitchen/rollingpin", "/obj/item/reagent_containers/food/condiment/flour", "/obj/item/reagent_containers/food/condiment/flour", "/obj/item/reagent_containers/food/condiment/rice", "/obj/item/reagent_containers/food/condiment/saltshaker", "/obj/item/storage/fancy/egg_box"] },
      "*": { objs: ["/obj/machinery/microwave"] },
      "?": { objs: ["/obj/structure/closet/secure_closet/freezer/kitchen", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 4), ...many("/obj/item/reagent_containers/food/condiment/milk", 2), "/obj/item/storage/box/donkpockets", "/obj/item/storage/box/donkpockets"] },
      ":": { objs: ["/obj/machinery/vending/snack"] },
      ";": { objs: ["/obj/machinery/vending/coffee"] },
      "#": { objs: ["/obj/structure/table/glass"] },
      ",": { objs: ["/obj/machinery/hydroponics/constructable"] },
      "(": { objs: ["/obj/machinery/vending/hydroseeds"] },
      ")": { objs: ["/obj/machinery/seed_extractor"] },
      "[": { objs: ["/obj/machinery/biogenerator"] },
      // ---- the workshop ----
      A: { objs: ["/obj/machinery/autolathe"] },
      "]": { objs: crate("machine boards", "/obj/item/circuitboard/machine/autolathe", "/obj/item/circuitboard/machine/protolathe", "/obj/item/circuitboard/machine/circuit_imprinter", "/obj/item/circuitboard/machine/ore_redemption", "/obj/item/circuitboard/machine/smes", "/obj/item/circuitboard/machine/pacman", "/obj/item/circuitboard/machine/biogenerator", "/obj/item/circuitboard/machine/seed_extractor", "/obj/item/circuitboard/machine/sleeper", "/obj/item/circuitboard/machine/chem_dispenser", "/obj/item/circuitboard/machine/microwave", "/obj/item/circuitboard/machine/recharger", "/obj/item/circuitboard/machine/cell_charger", ...many("/obj/item/circuitboard/machine/hydroponics", 6), "/obj/item/circuitboard/computer/solar_control", "/obj/item/circuitboard/computer/crew", "/obj/item/circuitboard/computer/operating") },
      "{": { objs: ["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/toolbox/electrical", "/obj/item/storage/belt/utility/full", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/multitool", "/obj/item/lightreplacer", "/obj/item/inducer"] },
      "}": { objs: ["/obj/structure/rack", "/obj/item/construction/rcd/loaded", "/obj/item/construction/rcd/loaded", ...many("/obj/item/rcd_ammo/large", 4), "/obj/item/pipe_dispenser", "/obj/item/storage/part_replacer", "/obj/item/storage/box/stockparts/deluxe"] },
      "|": { floor: plating, objs: ["/obj/mecha/working/ripley"] },
      "-": { objs: big("building stock", ...many("/obj/item/stack/sheet/metal/fifty", 4), ...many("/obj/item/stack/sheet/glass/fifty", 2), "/obj/item/stack/sheet/plasteel/fifty", "/obj/item/stack/rods/fifty", "/obj/item/stack/sheet/mineral/wood/fifty") },
      w: { objs: crate("stock parts and cells", "/obj/item/storage/box/stockparts/basic", "/obj/item/storage/box/stockparts/basic", "/obj/item/storage/box/stockparts/deluxe", ...many("/obj/item/stock_parts/cell/high", 4), "/obj/item/stock_parts/cell/super", "/obj/machinery/cell_charger") },
      "/": { objs: ["/obj/machinery/mineral/ore_redemption"] },
      // ---- the hold: everything a colony starts with ----
      α: { objs: big("building stock", ...many("/obj/item/stack/sheet/metal/fifty", 4), ...many("/obj/item/stack/sheet/glass/fifty", 2), "/obj/item/stack/sheet/plasteel/fifty", "/obj/item/stack/rods/fifty", sheets("/obj/item/stack/sheet/rglass", 50)) },
      β: { objs: big("power kit", "/obj/machinery/power/port_gen/pacman/super", sheets("/obj/item/stack/sheet/mineral/uranium", 20), sheets("/obj/item/stack/sheet/mineral/plasma", 20), ...many("/obj/item/solar_assembly", 6), "/obj/item/electronics/tracker", "/obj/item/circuitboard/computer/solar_control", ...many("/obj/item/stack/cable_coil", 4), ...many("/obj/item/wallframe/apc", 3), ...many("/obj/item/electronics/apc", 3), ...many("/obj/item/stock_parts/cell/high", 3)) },
      γ: { objs: crate("fittings", ...many("/obj/item/wallframe/airalarm", 3), ...many("/obj/item/electronics/airalarm", 3), ...many("/obj/item/wallframe/light_fixture", 6), ...many("/obj/item/wallframe/light_fixture/small", 6), "/obj/item/storage/box/lights/mixed", "/obj/item/storage/box/lights/mixed", ...many("/obj/item/electronics/airlock", 6)) },
      δ: { objs: [o("/obj/structure/closet/crate/hydroponics", { name: "seed vault" }), "/obj/item/seeds/wheat", "/obj/item/seeds/wheat", "/obj/item/seeds/potato", "/obj/item/seeds/potato", "/obj/item/seeds/corn", "/obj/item/seeds/tomato", "/obj/item/seeds/carrot", "/obj/item/seeds/apple", "/obj/item/seeds/soya", "/obj/item/seeds/cotton", "/obj/item/seeds/tower", "/obj/item/seeds/ambrosia", "/obj/item/cultivator", "/obj/item/cultivator", "/obj/item/hatchet", "/obj/item/shovel/spade", "/obj/item/plant_analyzer", "/obj/item/storage/bag/plants", "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/glass/bucket"] },
      ε: { objs: [o("/obj/structure/closet/crate/freezer", { name: "rations" }), ...many("/obj/item/storage/box/donkpockets", 4), ...many("/obj/item/reagent_containers/food/condiment/flour", 4), ...many("/obj/item/reagent_containers/food/condiment/rice", 2), ...many("/obj/item/reagent_containers/food/condiment/milk", 2), "/obj/item/storage/fancy/egg_box", "/obj/item/storage/box/monkeycubes", ...many("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 4)] },
      ζ: { objs: [o("/obj/structure/closet/crate/medical", { name: "field hospital" }), "/obj/item/circuitboard/machine/sleeper", "/obj/item/circuitboard/computer/operating", "/obj/item/storage/backpack/duffelbag/med/surgery", ...many("/obj/item/storage/firstaid/regular", 3), "/obj/item/storage/firstaid/fire", "/obj/item/storage/firstaid/toxin", "/obj/item/roller", "/obj/item/roller", ...many("/obj/item/reagent_containers/blood/OMinus", 2)] },
      η: { objs: [o("/obj/structure/closet/crate/engineering", { name: "prospecting gear" }), ...many("/obj/item/pickaxe/drill", 2), ...many("/obj/item/pickaxe", 3), ...many("/obj/item/shovel", 3), ...many("/obj/item/storage/bag/ore", 3), ...many("/obj/item/mining_scanner", 2), "/obj/item/t_scanner/adv_mining_scanner", ...many("/obj/item/clothing/glasses/meson", 3), ...many("/obj/item/flashlight/lantern", 4), "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/stack/marker_beacon/thirty"] },
      θ: { objs: crate("survey and signals", ...many("/obj/item/claim_flag/settlers", 4), ...many("/obj/item/gps", 4), ...many("/obj/item/radio", 8), ...many("/obj/item/twohanded/binoculars", 2), "/obj/item/camera", "/obj/item/camera_film", ...many("/obj/item/flashlight/flare", 6)) },
      ι: { objs: [o("/obj/structure/closet/crate/critter", { name: "livestock crate" }), "/mob/living/simple_animal/cow", "/mob/living/simple_animal/chicken", "/mob/living/simple_animal/chicken"] },
      κ: { objs: [o("/obj/structure/closet/crate/internals", { name: "suits and air" }), ...many("/obj/item/clothing/suit/space/eva", 3), ...many("/obj/item/clothing/head/helmet/space/eva", 3), ...many("/obj/item/tank/internals/oxygen", 4), ...many("/obj/item/clothing/mask/breath", 4), ...many("/obj/item/clothing/mask/gas", 4), ...many("/obj/item/tank/internals/plasmaman/full", 3), ...many("/obj/item/clothing/suit/hooded/wintercoat", 4)] },
      λ: { objs: big("shelter", ...many("/obj/item/survivalcapsule", 3), "/obj/item/survivalcapsule/luxury", "/obj/machinery/space_heater", "/obj/machinery/space_heater", ...many("/obj/item/stack/sheet/mineral/wood/fifty", 2), sheets("/obj/item/stack/sheet/cloth", 30)) },
      μ: { floor: plating, objs: ["/obj/vehicle/ridden/atv", "/obj/item/key"] },
      // ---- engineering: air, the reactor, and the fuel ----
      σ: { floor: yellow, objs: ["/obj/machinery/portable_atmospherics/canister/air"] },
      τ: { floor: yellow, objs: ["/obj/machinery/portable_atmospherics/canister/oxygen"] },
      υ: { floor: yellow, objs: ["/obj/machinery/portable_atmospherics/canister/nitrogen"] },
      φ: { floor: yellow, objs: ["/obj/machinery/portable_atmospherics/scrubber"] },
      χ: { floor: yellow, objs: ["/obj/machinery/portable_atmospherics/pump"] },
      Σ: { floor: yellow, objs: ["/obj/machinery/power/smes/engineering"] },
      π: {
        floor: yellow,
        objs: [
          o("/obj/machinery/computer/monitor", { name: "reactor monitor", dir: SOUTH }),
          paper("chief engineer's standing notes", "<b>The reactor.</b> Four sealed isotope cells. They have run the ship for the whole voyage and will run her another: nothing aboard needs wiring. On the ground, a building wants its own power. There is a generator, solar panels and wall frames in the hold's power kits, and blueprints in my bag.<br><br><b>The air.</b> Two canisters of air, one of oxygen, one of nitrogen, a scrubber and a pump. Enough to fill the first building. After that we breathe what the world gives us, or we scrub it.<br><br><b>The thrusters.</b> Ten, in two banks of five, each bank with its own fuel port. They burn plasma out of the heaters: two moles a thruster for a second of thrust or for setting down, four to leave a dock, twelve to lift off a world, and there are ten of them. We arrive with six hundred moles, a tenth of what she holds. <b>That is a landing, one change of mind, and a little flying between.</b> A reserve canister stands on each port, not yet wrenched on: wrench them on before you need them. A tank or sheets of solid plasma feed her too. After that, we find plasma or she is a building."),
        ],
      },
      ρ: { floor: yellow, objs: [o("/obj/machinery/power/rtg/advanced", { name: "isotope cell", desc: "One of the four sealed cells that have powered the Dandelion since before her crew was born. It ticks, very quietly." })] },
      ψ: { floor: yellow, objs: ["/obj/structure/reagent_dispensers/fueltank"] },
      Ψ: { floor: yellow, objs: ["/obj/structure/reagent_dispensers/watertank"] },
      ω: { floor: yellow, objs: ["/obj/structure/rack", "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full", "/obj/item/wrench", "/obj/item/analyzer", sheets("/obj/item/stack/sheet/mineral/plasma", 25)] },
      Ω: { floor: yellow, objs: locker("engineers' locker", A.engineering, "/obj/item/clothing/suit/space/hardsuit/engine", "/obj/item/clothing/suit/space/hardsuit/engine", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/shoes/magboots", "/obj/item/storage/belt/utility/full", "/obj/item/holosign_creator/atmos", "/obj/item/extinguisher/advanced", "/obj/item/clothing/gloves/color/yellow", "/obj/item/clothing/gloves/color/yellow") },
    },
  );
  const wall = "WWWWWWWWWWWWWWW___WWWWWWWWWWWWWWW";
  /** A deck either side of the spine: its west room, what stands in the walls of the corridor, its east room */
  const deck = (west: string, walls: string, east: string) => `W${west}${walls[0]}_${walls[1]}_${walls[2]}${east}W`;
  return build(NAME, [
    // The bridge
    "............WWGGGGGWW............",
    "..........WWW_^_H_^_WWW..........",
    ".........WW_n___c___T_WW.........",
    "........WW_a_________d_WW........",
    "........W_______________W........",
    "WWWWWWWWWWWWWWWWBWWWWWWWWWWWWWWWW",
    // The captain's quarters, the muster hall, the executive office
    "Wk_b_____s_^W_^___^_W^_R___i_j__W",
    "W________t__W___m___W__u________W",
    "W_______yt__C_______E__z________W",
    "Wf_________xW_______Wl_________xW",
    wall,
    // The cryo deck: twenty sleepers
    deck("1_2_3_4_4_^_Y", "W_W", "Y_^_8_9_9_9_9"),
    deck("_____________", "+_+", "_____________"),
    deck("_____________", "W_W", "_____________"),
    deck("5_6_6_7_7___Z", "W_W", "Z___9_9_9_9_9"),
    wall,
    // Sick bay, and the marshal's office with its cell
    deck("M_U_V___q_r_^", "W_W", "^_$_$_!__W_~_"),
    deck("_____________", "DXJ", "_________K___"),
    deck("_____________", "W_W", "_________W___"),
    deck("S_L_F___0_g__", "W_W", "%_z_&____W___"),
    wall,
    // The mess and its garden, and the workshop
    deck("@_*_?_____:_;", "W_W", "^_A_A_]___{_}"),
    deck("____#_#______", "+_+", "_____________"),
    deck("____#_#_____^", "W_W", "_____________"),
    deck(",_,_,_,_(_)_[", "W_W", "|______-_w_/_"),
    wall,
    // The hold, with a lock on either side
    "WWα_β_γ_δ_ε_ζ_η___θ_ι_κ_λ_α_β_γWW",
    "«=I___________________________I=»",
    "WW_μ_______________________μ___WW",
    "W_δ_ε_ζ_η_α_β_γ___α_α_β_κ_λ_η_ι_W",
    "WWWWWWWWWWWWWWWWNWWWWWWWWWWWWWWWW",
    // Engineering: the air stores, the reactor, the fuel ports, and under them the heaters and thrusters
    "Wσ_σ_τ_υ_φ_χ___^_^___Σ_π_Σ_ψ_Ψ_ΩW",
    "Wω___P___ρ_ρ_________ρ_ρ___P___ωW",
    "WWWhhhhhWWWWWWWWWWWWWWWWWhhhhhWWW",
    "...eeeee.................eeeee...",
  ], L);
}
SHIP_TEMPLATES[SEED_SHIP] = seedShip;
