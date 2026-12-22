// The seed ship (a departure, docs/2026-12-20-space.md): the Free Colonies Vessel Dandelion, a colony ship of twenty
// sleepers at the end of a very long voyage. They wake from cryogenic storage with the journey done and a world to
// settle. They are of many kinds, human, lizard, ethereal, plasmaman and squid, and their common tongue is Galactic
// Uncommon. The ship is a small station of its own, drawn in layers (drafting.ts) at the foot of this file: a bridge,
// the captain's cabins, a muster hall and the executive captain's office with the ship's registry, two cryo bays and
// the gene bank, a sick bay, the marshal's office with an armoury and a cell, a mess with a galley and a garden, a
// workshop with a mech bay, a hold of everything a colony starts with, and engineering with a reactor hall, an air
// plant that feeds a vent and a scrubber in every room, and an engine room for each bank of five thrusters. Its
// doors answer to the ship's own access, which the registry console writes onto cards. By default it takes the whole
// ghost role budget (spawner_budget.ts): VMSTATION_SEED_SHIP turns it off.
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
import { FUEL_PORT } from "./engines";
import { PORT, SHIP_TEMPLATES } from "./ships";
import { Draft, at, bulb, light, many, mount, named, o, paper, type Mount, type Obj } from "./drafting";
import type { Legend } from "./planet_builder";
import { SPACE_OBJECTS, spaceScreen } from "./sprites";
import { world } from "../../engine/world";
import { BROKEN } from "../machinery/machinery";
import { pickWeight } from "../util";
import { isFrontier } from "../frontier/mode";
import { FACTIONS, POST_KINDS, type PostId } from "../frontier/factions";
import { postAccess } from "../frontier/access";
import * as FR from "../frontier/parts";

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
/** The frontier's posts (frontier/factions.ts), which the ship has in place of her own in a frontier round */
const FRONTIER_POSTS: typeof POSTS = POST_KINDS.filter((P) => P.id !== "mind" && P.id !== "unit").map((P) => ({ id: P.id, title: FACTIONS.settlers.titles[P.id], access: postAccess("settlers", P.id) }));
const shipPosts = () => (isFrontier() ? FRONTIER_POSTS : POSTS);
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
    dat += shipPosts().map((P) => link("post", C.assignment === P.title ? `<b>${e(P.title)}</b>` : e(P.title), { post: P.id })).join(" &middot; ");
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
        const P = shipPosts().find((X) => X.id === params.post);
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
// She is drawn in layers (drafting.ts), bow to the north. A spine three tiles wide runs from the muster hall under
// the bridge down to the hold, and every deck hangs off it: the bridge in the bow; the captain's cabins, the muster
// hall with the Colonies' seal in its deck and the executive office with the registry; the two cryo bays behind
// glass; the sick bay and the marshal's office; the mess with its galley and garden, and the workshop with its mech
// bay; the hold, from lock to lock; and in the stern the air plant, the control room, the reactor hall and an engine
// room a side. Air comes from the plant by a main up the spine's west side and goes back by one down its east; power
// from the isotope cells through two cell banks by a trunk under its middle.
const DECK = (id: string, name: string) => {
  const type = `${AREA}/${id}`;
  defineType(type, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA });
  return type;
};
const DECKS = {
  spine: AREA,
  bridge: DECK("bridge", "Bridge"),
  command: DECK("command", "Command Deck"),
  cryo: DECK("cryo", "Cryo Deck"),
  medical: DECK("medical", "Sick Bay"),
  security: DECK("security", "Marshal's Office"),
  mess: DECK("mess", "Mess and Garden"),
  workshop: DECK("workshop", "Workshop"),
  hold: DECK("hold", "Hold"),
  engineering: DECK("engineering", "Engineering"),
};

// ---- what she is furnished with: sprites of their own, tools/scripts/art/make_space_seedship_icons.py ----
const SEED_ICONS = "icons/vm/space/seedship";
/** Drawn for the frontier: tools/scripts/art/make_frontier_settlers_icons.py */
const FRONTIER_ICONS = "icons/vm/space/fr_settlers";
/** The Colonies' seal, three tiles by three, let into the deck: one decal a tile */
const SEAL = "/obj/effect/turf_decal/dandelion_seal";
defineType(SEAL, "/obj/effect/turf_decal", { icon: SEED_ICONS, iconState: "seal_4" });
for (let i = 0; i < 9; i++) defineType(`${SEAL}/t${i}`, SEAL, { iconState: `seal_${i}` });
const FROST = "/obj/effect/turf_decal/rime";
defineType(FROST, "/obj/effect/turf_decal", { icon: SEED_ICONS, iconState: "frost_1" });
for (let i = 2; i <= 3; i++) defineType(`${FROST}/f${i}`, FROST, { iconState: `frost_${i}` });
const HOLO_TABLE = "/obj/structure/holo_chart";
defineType(HOLO_TABLE, "/obj/structure", { name: "chart table", desc: "A slab of dark glass that throws the world below into the air above it, turning, with everything in orbit round it marked in light. The ship has been drawing this picture for longer than anyone aboard has been alive.", icon: SEED_ICONS, iconState: "holo_table", anchored: true, density: true, lightRange: 3, lightPower: 0.7, lightColor: "#59E0F0" });
const PYLON = "/obj/structure/coolant_pylon";
defineType(PYLON, "/obj/structure", { name: "coolant pylon", desc: "A column of something very cold, going round and round. The sleepers either side of it are kept by it. Rime grows at its foot.", icon: SEED_ICONS, iconState: "coolant_pylon", anchored: true, density: true, lightRange: 2, lightPower: 0.6, lightColor: "#6FD0FF" });
const SEED_BANK = "/obj/structure/seed_bank";
defineType(SEED_BANK, "/obj/structure", { name: "gene bank", desc: "Drawers of frozen seed and embryo behind frosted glass: every crop, tree and beast the Colonies thought a new world might want, ten thousand times over. The twenty sleepers are the smaller part of what the Dandelion carries.", icon: SEED_ICONS, iconState: "seed_bank", anchored: true, density: true });
const ALGAE = "/obj/structure/algae_tank";
defineType(ALGAE, "/obj/structure", { name: "algae tank", desc: "Green water under a lamp, bubbling. It makes a little of the ship's air and all of the garden's smell.", icon: SEED_ICONS, iconState: "algae_tank", anchored: true, density: true, lightRange: 2, lightPower: 0.5, lightColor: "#9BE35A" });
const COLONY_BANNER = "/obj/structure/sign/colony_banner";
defineType(COLONY_BANNER, "/obj/structure/sign", { name: "banner of the Free Colonies", desc: "A white dandelion clock on blue, one seed already away on the wind.", icon: SEED_ICONS, iconState: "colony_banner", buildableSign: 0 });
const PLAQUE = "/obj/structure/sign/dandelion_plaque";
defineType(PLAQUE, "/obj/structure/sign", { name: "dedication plaque", desc: "FCV DANDELION. Fourth of her kind. Laid down by the Free Colonies and sent with their hope. 'Settle, and endure.'", icon: SEED_ICONS, iconState: "plaque", buildableSign: 0 });
const MEMORIAL = "/obj/structure/sign/seed_memorial";
defineType(MEMORIAL, "/obj/structure/sign", { name: "memorial to the first three", desc: "A slate with three seeds on it in gold, and under them: FCV THISTLE. FCV MILKWEED. FCV COTTONWOOD. 'Sent before us. Not heard from. Not forgotten.' Somebody has kept the gold polished for the whole voyage, which is odd, since everybody was asleep.", icon: SEED_ICONS, iconState: "memorial", buildableSign: 0 });
const VOYAGE_CLOCK = "/obj/structure/sign/voyage_clock";
defineType(VOYAGE_CLOCK, "/obj/structure/sign", { name: "voyage clock", desc: "It counted the days left of the voyage. It reads 0000, and the bar under it is full.", icon: SEED_ICONS, iconState: "voyage_clock", buildableSign: 0 });

const crate = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate", { name }), ...objs];
const big = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate/large", { name }), ...objs];
const sheets = (type: string, amount: number) => o(type, { amount });
const door = (type: string, name: string, ...access: number[]): Obj[] => [o(type, access.length ? { name, reqAccess: access } : { name }), "/obj/machinery/door/firedoor"];
/** A locker that answers to the ship's access, in the colours of its department */
const locker = (name: string, access: number, look: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/secure_closet", { name, reqAccess: [access], iconState: look }), ...objs];

const SPECIMENS = "/obj/structure/closet/specimen_cabinet";
defineType(SPECIMENS, "/obj/structure/closet", { name: "specimen cabinet", desc: "Glass-fronted drawers, labelled in three hands. Most of them are empty, and somebody means to do something about that.", icon: FRONTIER_ICONS, iconState: "specimen_cabinet", iconDoor: "specimen_cabinet", anchored: true });
const CHARTER_SIGN = "/obj/structure/sign/colonies_charter";
defineType(CHARTER_SIGN, "/obj/structure/sign", { name: "the Colonies' charter", desc: "Framed. A page of small print, twenty signatures under it in twenty hands, and room at the bottom for more.", icon: FRONTIER_ICONS, iconState: "charter_frame" });

// ---- what is written aboard her in a frontier round ----
const TI = FACTIONS.settlers.titles;
const ARRIVAL = "<center><b>FCV DANDELION</b><br>AUTOMATED ARRIVAL REPORT</center><br>Voyage complete. Destination: <b>the Lantern Reach</b>.<br><br>All sleepers viable. Pods opened. Hull sound. Reactor nominal. Gene bank at temperature.<br><br><b>The charts said:</b> eight worlds round an old orange star, unclaimed.<br><b>The long glass says:</b> eight worlds, a port the size of a town by the star, and three other flags.<br><br>The port calls itself <b>Candlewick</b> and will dock anybody. Our tender <i>Burdock</i>, sent ahead under her own power, is on a berth there with the rent paid.<br><br>Every world has steel markers standing on it that nobody here put up. The other flags count a world by them. So must we.<br><br>The Colonies' instruction stands: <i>settle, and endure</i>.";
const WATCH = "Watch the plasma gauge. Then watch it again.<br>Anything that hails us gets an answer: who we are, and that we were asleep when this started.<br>Anything that <b>doesn't</b> hail us gets the shields.<br><br>The horn for the gun bays is the intercom. Say which side.";
const RECKONING = "<b>Where we are.</b> In the Lantern Reach, a long burn out from the star.<br><br><b>The worlds, as the long glass sees them.</b><br>A green one: water, weather, things growing. <i>The one the Colonies sent us for.</i><br>A white one: ice, forest, a breathable cold.<br>A violet one: the air is plasma. Nothing of ours lives there, but the ship drinks plasma.<br>A golden one: sand, and something large under it.<br>And four more the charts didn't have at all.<br><br><b>Rules of the road.</b> Coasting is free. Lifting off a world costs three times what leaving a dock does. She is broad: put her on a pad, or on ground you have looked at first.";
const SIGNALS = "<b>The company:</b> talks on every band at once, mostly to itself.<br><b>The Empire:</b> drums, then coordinates.<br><b>The Syndicate:</b> nothing. We can see their ship. They still say nothing.<br><b>Candlewick:</b> prices.<br><b>Someone else:</b> between the worlds, no transponder, asking after our cargo in a friendly way. Told them it was dandelions.<br><br>The open channel is open: everyone in the Reach hears it. What is ours goes on the Colonies' channel.";
const CHARTER = `<center><b>THE FREE COLONIES</b><br><i>to those who wake</i></center><br>You were chosen from every people the Colonies hold, because a colony of one kind fails the first time the weather is wrong for that kind.<br><br><b>The ${TI.captain}</b> chooses the ground, and answers for it.<br><b>The ${TI.mate}</b> keeps the watches, the registry and the peace.<br><b>The ${TI.helm}</b> gets us there; <b>the ${TI.gunner}</b> sees that we arrive.<br><b>The ${TI.chief}</b> and engineers keep the ship alive, and build what she leaves behind.<br><b>The doctors</b> keep us all at that.<br><b>The naturalists</b> write down what is there before we tread on it.<br><b>The deputies</b> go first down the ramp.<br><b>The ${TI.quartermaster}</b> keeps the hold, and gives out of it.<br><b>The settlers</b> are the colony.<br><br>Plant the flag. Raise walls. Put seed in the ground before you do anything clever.`;
const manifest = () => `<center><b>FCV DANDELION: MANIFEST</b></center><br>${POST_KINDS.map((P) => `<b>${TI[P.id]}</b>${P.slots > 1 ? `, ${P.slots} of them` : P.slots < 0 ? ", as many as wake" : ""}`).join("<br>")}<br><br><b>The registry.</b> Use a card on the console, pick the post, and the card opens that post's doors: Crew, Command, Security, Sick Bay, Engineering, Stores. Blank cards are in the locker in Records. The Burdock's doors take the same cards. Nobody else's do.<br><br><b>The desk.</b> The counter in the wall opens onto the muster hall. Hand cards across it; do not let the hall into the office.`;
const WAKING = `<b>First:</b> the doctors, to see to the rest.<br><b>Then:</b> the ${TI.chief}, to see to the ship.<br><b>Then:</b> the captain and myself.<br><b>Then:</b> the pilot, the marshal and deputies, the engineers, the naturalists, the storekeeper.<br><b>Last:</b> the settlers, when there is somewhere to put them.<br><br><i>The ship woke us all at once. I have stopped arguing with it.</i>`;
const LAW = "<b>One.</b> Nobody is left outside.<br><b>Two.</b> The hold belongs to the colony. Taking from it without the storekeeper's word is theft from all of us.<br><b>Three.</b> The armoury opens on the captain's word or the marshal's, and for the colony's defence only.<br><b>Four.</b> The guns are the marshal's too. We load them. We do not fire first at anyone who has answered a hail.<br><b>Five.</b> We needed a boarding bay more than we needed a cell. Whoever has earned the cell can sit on the bench and think about that.";
const LOADER = "<b>The loader</b> lifts a tonne and digs through rock. She is the only one we have. The shutters open onto the hold: drive her through, do not carry her equipment. Charge her on the pad before she goes out, not after she stops.<br><br><b>Aunt Prudence</b> was going to cut the town's first quarry. Now she takes shields off people. She wants no shells, only power, so ask Engineering for some before you ask her for anything.<br><br>Do not stand between her and the hull. There is a mark on the deck. That is why there is a mark on the deck.";
const LEDGER = "<b>What the Dandelion carries.</b><br><br><b>North wall, port:</b> building stock, power kits, fittings, the seed vault, rations, the field hospital, prospecting gear, survey and signals.<br><b>North wall, starboard:</b> suits and air, shelter, the schoolroom, the orchard, the instruments.<br><b>Deck bays:</b> the same again, so that losing one bay loses nothing outright. Two rovers. Fuel and water.<br><b>The pen:</b> one cow, two hens. They slept the voyage as we did and woke in a better temper.<br><br><b>The pad.</b> Orders land on it and goods sell off it. Keep it clear, or the next crate comes down on the last one.<br><b>The guns.</b> Eight shells to a rack, two racks a side. They are not stock. Do not sell them.<br><br>Everything goes out against a signature. <i>It all belongs to the colony, which is why one person holds the pen.</i>";
const STANDING = "<b>The reactor.</b> One, in the hall aft, feeding two cell banks, feeding a trunk under the spine with a breaker on every deck. That runs the lights. What is left over is shared from the engineering station between the engines, the shields, the guns and the sensors, and there is never enough for all four. <b>Ask what the bridge is about to do before you decide.</b><br><br><b>In the same hall:</b> the shield generator to starboard of it, the works of the sensor dish to port. If any of the three is hit, that is where you run.<br><br><b>The air.</b> Two tanks on the plant, and in reserve two canisters of air, one of oxygen, one of nitrogen, a scrubber and a pump. Shut a deck's fire doors before you patch it.<br><br><b>The thrusters.</b> Ten, in two banks of five, each with its own engine room and fuel port. Two moles a thruster for a second of thrust or for setting down, four to leave a dock, twelve to lift off a world. A reserve canister stands on each port, not yet wrenched on: wrench them on before you need them.<br><br><b>Outposts.</b> Everything a building wants is in the hold. The blueprints are in my bag.";
const NATURALIST = "Three scanners. Take one, bring it back.<br><br>They tick faster near anything nobody has logged. Stand within two paces of the thing and use the scanner on it. <b>The first to log it is the one who found it</b>, and there are three other ships' worth of people who know that.<br><br>So far:<br>- something under the sand (do not go and look)<br>- lichens, eleven kinds<br>- pillars, one a world, which are not natural and are therefore not my department, except that they are the most interesting thing I have ever seen<br><br>Press flowers flat. Label the drawer.";

const COLS = 39;
const ROWS = 36;
/** A layer that is blank but for these rows, the first of them at `top` */
/** A layer that is blank but for the rows given by number */
const pick = (rows: Record<number, string>): string[] => Array.from({ length: ROWS }, (_, r) => rows[r] ?? " ".repeat(COLS));
const from = (top: number, ...lines: string[]): string[] => [...new Array<string>(top).fill(" ".repeat(COLS)), ...lines, ...new Array<string>(ROWS - top - lines.length).fill(" ".repeat(COLS))];
/** A layer drawn by its lines: for the pipes and cables, which run the length of her */
class Lines {
  private g = Array.from({ length: ROWS }, () => new Array<string>(COLS).fill(" "));
  /** A run along a row */
  h(c0: number, c1: number, r: number, ch = "-"): this {
    for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) this.g[r][c] = ch;
    return this;
  }
  /** A run down a column */
  v(c: number, r0: number, r1: number, ch = "-"): this {
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) this.g[r][c] = ch;
    return this;
  }
  dot(c: number, r: number, ch: string): this {
    this.g[r][c] = ch;
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(""));
  }
}

/**
 * In a frontier round (docs/2026-12-21-frontier.md) she is a flagship rather than an arrival: the crew wake in pods
 * already open, the bridge has sensors, tactical and the chart of the Reach, a reactor stands where the isotope cells
 * did, the hold has a cargo pad and a gun in each quarter, the workshop a beam projector, and what was the cell is
 * the boarding bay. `fr` picks between the two
 */
function seedShip(): MapJson {
  const F = isFrontier();
  const fr = <A, B>(frontier: A, station: B) => (F ? frontier : station);
  const D = Draft.ship(NAME, [
    "...............#GGGGGGG#...............",
    ".............#GbbbpppbbbG#.............",
    "...........#GbbbbbpppbbbbbG#...........",
    "..........#bbbbbbbpppbbbbbbb#..........",
    ".........GbbbbbbbbbbbbbbbbbbbG.........",
    ".....##############B##############.....",
    ".....#qqq%QQQQQ%uuuuuuu%xxxxxx%zz#.....",
    ".....Gqqq%QQQQQ%uuuuuuu5xxxxxx%zzG.....",
    ".....#qqq3QQQQQ1uuuuuuu2xxxxxx4zz#.....",
    ".....#qqq%QQQQQ%uuuuuuu%xxxxxx%zz#.....",
    "..################CCC################..",
    "..#yyyyyyyyyyyyyyWcccWYYYYYYYYYYYYYY#..",
    "..Gyyyyyyyyyyyyyy6ccc7YYYYYYYYYYYYYYG..",
    "..GyyyyyyyyyyyyyyWcccWYYYYYYYYYYYYYYG..",
    "..#yyyyyyyyyyyyyyWcccWYYYYYYYYYYYYYY#..",
    ".#################CCC#################.",
    ".#mmmmmmmmmWnnnnn%ccc%sssssss%aaa%jjj#.",
    ".Gmmmmmmmmm8nnnnnDcXcJsssssssKaaa%jjj#.",
    fr(".#mmmmmmmmmWnnnnn%ccc%sssssss%%%%Wjjj#.", ".#mmmmmmmmmWnnnnn%ccc%sssssss%%%%WjjjG."),
    ".#mmmmmmmmmWnnnnn%ccc%sssssssssssLjjj#.",
    "##################CCC##################",
    "GggggggWoookkkkkk%ccc%wwwwwwwwwwvvvvvv#",
    "Ggggggg!oookkkkkk9ccc0wwwwwwwwwwvvvvvv#",
    fr("GggggggWoookkkkkk%ccc%wwwwwwwwwwvvvvvv#", "GggggggWoookkkkkk%ccc%wwwwwwwwwwvvvvvvG"),
    "#ggggggWoookkkkkk%ccc%wwwwwwwwwwvvvvvv#",
    "##################CCC#############SS###",
    "###hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh###",
    "<lIhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhOl>",
    "###hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh###",
    fr("#uuhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhuu#".replaceAll("u", "$"), "###hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh###"),
    "###################N###################",
    "#eeeeee%ttttttttt%fff%rrrrrrrrr%eeeeee#",
    "#eeeeee{tttttttttAfffRrrrrrrrrr}eeeeee#",
    "#eeeeee%ttttttttt%fff%rrrrrrrrr%eeeeee#",
    "##HHHHH#ttttttttt%fff%rrrrrrrrr#HHHHH##",
    "..EEEEEi################VVVVV###EEEEE..",
  ]);

  // ---- what she is made of ----
  const HULL = "/turf/closed/wall/mineral/titanium";
  const BULKHEAD = "/turf/closed/wall/mineral/titanium/nodiagonal";
  const WHITE = "/turf/open/floor/mineral/titanium/white";
  const BLUE = "/turf/open/floor/mineral/titanium/blue";
  const YELLOW = "/turf/open/floor/mineral/titanium/yellow";
  const PLATING = "/turf/open/floor/plating";
  const DARK = "/turf/open/floor/plasteel/dark";
  const STEEL = "/turf/open/floor/plasteel";
  const CIRCUIT = "/turf/open/floor/circuit";
  const K = DECKS;
  const floor = (turf: string, area: string, ...objs: (Obj | Obj[])[]): Legend => ({ turf, area, objs: objs.flat() });
  const PORTHOLE = "/obj/effect/spawner/structure/window/shuttle";
  const GLASS = "/obj/effect/spawner/structure/window/reinforced";
  const cycle = (dir: number) => o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir });
  D.lay({
    "#": { turf: HULL, area: AREA },
    "%": { turf: BULKHEAD, area: AREA },
    G: floor(PLATING, AREA, PORTHOLE),
    V: floor(PLATING, K.engineering, PORTHOLE),
    W: floor(PLATING, AREA, GLASS),
    // The bridge, with a dais under the helm
    b: floor(BLUE, K.bridge),
    p: floor(DARK, K.bridge),
    B: floor(BLUE, K.bridge, door("/obj/machinery/door/airlock/command/glass", "Bridge", A.command)),
    // The command deck
    q: floor("/turf/open/floor/carpet", K.command),
    Q: floor("/turf/open/floor/wood", K.command),
    u: floor(WHITE, K.command),
    x: floor(STEEL, K.command),
    z: floor(DARK, K.command),
    3: floor("/turf/open/floor/wood", K.command, door("/obj/machinery/door/airlock/wood", "Captain's Cabin", A.command)),
    1: floor(WHITE, K.command, door("/obj/machinery/door/airlock/command", "Captain's Quarters", A.command)),
    2: floor(WHITE, K.command, door("/obj/machinery/door/airlock/command/glass", "Executive Office", A.command)),
    4: floor(DARK, K.command, door("/obj/machinery/door/airlock/vault", "Records", A.command)),
    // The registry desk: a counter in the wall, with a shutter of glass the executive captain opens
    5: floor(STEEL, K.command, "/obj/structure/table/reinforced", o("/obj/machinery/door/window/brigdoor/westright", { name: "Registry Desk", reqAccess: [A.command] })),
    // The spine, and the frames where a deck's fire doors come down across it
    c: floor(WHITE, K.spine),
    C: floor(DARK, K.spine, "/obj/machinery/door/firedoor"),
    X: floor(WHITE, K.spine, o("/obj/docking_port/mobile", { ...PORT, id: SEED_SHIP, name: NAME, callTime: 250, ignitionTime: 100 })),
    // The cryo deck: nobody is locked in with the sleepers
    y: floor("/turf/open/floor/plasteel/freezer", K.cryo),
    Y: floor("/turf/open/floor/plasteel/freezer", K.cryo),
    6: floor(WHITE, K.cryo, door("/obj/machinery/door/airlock/glass", "Cryo Bay, Port")),
    7: floor(WHITE, K.cryo, door("/obj/machinery/door/airlock/glass", "Cryo Bay, Starboard")),
    // Sick bay
    m: floor("/turf/open/floor/plasteel/white", K.medical),
    n: floor("/turf/open/floor/plasteel/white", K.medical),
    D: floor("/turf/open/floor/plasteel/white", K.medical, door("/obj/machinery/door/airlock/medical/glass", "Sick Bay", A.medical)),
    8: floor("/turf/open/floor/plasteel/white", K.medical, door("/obj/machinery/door/airlock/medical/glass", "Ward")),
    // The marshal's office, the armoury and the cell
    s: floor(DARK, K.security),
    a: floor("/turf/open/floor/vault", K.security),
    j: floor(STEEL, K.security),
    J: floor(DARK, K.security, door("/obj/machinery/door/airlock/security/glass", "Marshal's Office", A.security)),
    K: floor(DARK, K.security, door("/obj/machinery/door/airlock/highsecurity", "Armoury", A.security, A.command)),
    L: floor(STEEL, K.security, door("/obj/machinery/door/airlock/security/glass", fr("Boarding Bay", "Cell"), A.security)),
    // The mess: garden, galley and tables
    g: floor("/turf/open/floor/grass", K.mess),
    o: floor("/turf/open/floor/plasteel/cafeteria", K.mess),
    k: floor("/turf/open/floor/wood", K.mess),
    "!": floor(STEEL, K.mess, door("/obj/machinery/door/airlock/glass", "Garden")),
    9: floor("/turf/open/floor/wood", K.mess, door("/obj/machinery/door/airlock/public/glass", "Mess")),
    // The workshop and its mech bay
    w: floor(STEEL, K.workshop),
    v: floor(DARK, K.workshop),
    0: floor(STEEL, K.workshop, door("/obj/machinery/door/airlock/engineering/glass", "Workshop")),
    S: floor(PLATING, K.workshop, o("/obj/machinery/door/poddoor/shutters", { id: "dandelion_bay", name: "mech bay shutters" })),
    // The hold and its two locks
    h: floor(STEEL, K.hold),
    l: floor(PLATING, K.hold),
    // The gun bays let into her quarters
    $: floor(PLATING, K.hold),
    "<": floor(PLATING, K.hold, o("/obj/machinery/door/airlock/external", { name: "port lock", reqAccess: [A.crew] }), cycle(EAST)),
    I: floor(PLATING, K.hold, o("/obj/machinery/door/airlock/external", { name: "port inner hatch", reqAccess: [A.crew] }), cycle(WEST)),
    O: floor(PLATING, K.hold, o("/obj/machinery/door/airlock/external", { name: "starboard inner hatch", reqAccess: [A.crew] }), cycle(EAST)),
    ">": floor(PLATING, K.hold, o("/obj/machinery/door/airlock/external", { name: "starboard lock", reqAccess: [A.crew] }), cycle(WEST)),
    // Engineering
    N: floor(YELLOW, K.engineering, door("/obj/machinery/door/airlock/engineering/glass", "Engineering", A.engineering)),
    f: floor(YELLOW, K.engineering),
    t: floor(DARK, K.engineering),
    r: floor("/turf/open/floor/engine", K.engineering),
    e: floor(PLATING, K.engineering),
    A: floor(DARK, K.engineering, door("/obj/machinery/door/airlock/atmos/glass", "Air Plant", A.engineering)),
    R: floor(DARK, K.engineering, door("/obj/machinery/door/airlock/engineering", "Reactor Hall", A.engineering)),
    "{": floor(PLATING, K.engineering, door("/obj/machinery/door/airlock/engineering", "Port Engine Room", A.engineering)),
    "}": floor(PLATING, K.engineering, door("/obj/machinery/door/airlock/engineering", "Starboard Engine Room", A.engineering)),
    H: floor(PLATING, K.engineering, "/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })),
    E: floor("/turf/open/floor/plating/airless", K.engineering, "/obj/structure/shuttle/engine/propulsion/burst"),
    // Where the air plant vents what the scrubbers take out
    i: floor("/turf/open/floor/plating/airless", K.engineering),
  });

  // ---- the paint on her decks ----
  D.trim("b", "blue").trim("p", "blue", "other").trim("uc", "blue").trim("x", "blue").trim("mn", "blue").trim("s", "red").trim("j", "red").trim("w", "yellow").trim("h", "brown").trim("o", "green").trim("f", "yellow").trim("t", "neutral");

  const table = "/obj/structure/table/reinforced";
  const glass = "/obj/structure/table/glass";
  const wood = "/obj/structure/table/wood";
  const rack = "/obj/structure/rack";
  const plant = "/obj/item/twohanded/required/kirbyplants/random";
  const seat = (dir: number, name?: string) => o("/obj/structure/chair/comfy/shuttle", name ? { dir, name } : { dir });
  const console = (type: string, name: string, dir = SOUTH) => o(`/obj/machinery/computer/${type}`, { name, dir });

  // ================= the bridge =================
  D.lay(
    {
      H: o(HELM, { dir: SOUTH }),
      c: seat(NORTH, "captain's chair"),
      C: console("crew", "sleeper monitor"),
      r: [glass, at("/obj/item/radio", -6, 4, { name: "bridge radio" }), at("/obj/item/gps", 6, 2), at("/obj/item/megaphone", 0, -6)],
      A: console("station_alert", "ship's alarms"),
      7: o(FR.SENSORS, { dir: SOUTH }),
      8: o(FR.TACTICAL, { dir: SOUTH }),
      6: FR.WAR_TABLE,
      n: [
        glass,
        F ? paper("arrival report", ARRIVAL) : paper("arrival report", `<center><b>FCV DANDELION</b><br>AUTOMATED ARRIVAL REPORT</center><br>Voyage complete. Destination: <b>${seedShipDestination.name}</b>.<br><br>All twenty sleepers viable. Hull sound. Reactor nominal. Air plant nominal. Gene bank at temperature.<br><b>Plasma at one tenth.</b> Braking used the rest. A landing costs little and a launch from a world costs a great deal: put her down where you mean to stay.<br><br>Unexpected: a station of the Nanotrasen company holds the middle of this sector, and other ships are abroad. None of this was here when the charts were drawn.<br><br>The Colonies' instruction stands: <i>settle, and endure</i>.`),
        at("/obj/item/twohanded/binoculars", 6, -4),
      ],
      T: [
        glass,
        F ? paper("charter of the Dandelion", CHARTER) : paper("charter of the Dandelion", "<center><b>THE FREE COLONIES</b><br><i>to those who wake</i></center><br>You were chosen from every people the Colonies hold, because a colony of one kind fails the first time the weather is wrong for that kind.<br><br><b>The captain</b> flies the ship and chooses the ground.<br><b>The executive captain</b> keeps the manifest, the registry and the peace between departments.<br><b>The marshal</b> and deputies keep the law, which is short: nobody is left outside.<br><b>The chief engineer</b> and engineers keep the ship alive, and then take her apart to build the town.<br><b>The doctors</b> keep the twenty at twenty.<br><b>The quartermaster</b> keeps the hold, and gives out of it.<br><b>The settlers</b> are the colony. Everyone else is there to keep them alive long enough to become one.<br><br>Plant the flag. Raise walls. Put seed in the ground before you do anything clever."),
        at("/obj/item/flashlight/lamp", -8, 6),
      ],
      a: console("atmos_alert", "air plant alarms"),
      g: [glass, at("/obj/item/paper_bin", -6, 2), at("/obj/item/pen", 6, 0), at("/obj/item/folder/blue", 4, -6)],
      M: console("monitor", "power monitor"),
      "<": seat(NORTH, "port watch seat"),
      ">": seat(NORTH, "starboard watch seat"),
      y: plant,
      j: [glass, at("/obj/item/reagent_containers/food/drinks/mug/coco", -4, 4), at("/obj/item/clipboard", 6, -2), F ? paper("port watch, standing orders", WATCH) : paper("port watch, standing orders", "Watch the plasma gauge. Then watch it again.<br>Anything that hails us gets the captain, not an answer.<br>If the company's station sends a ship, <b>do not run</b>: we cannot afford the burn, and they will know it.")],
      J: [glass, at("/obj/item/reagent_containers/food/drinks/mug", 4, 4), at("/obj/item/camera", -6, 0), "/obj/item/camera_film"],
      h: HOLO_TABLE,
      o: seat(EAST, "astrogator's seat"),
      O: seat(WEST, "signaller's seat"),
      w: [glass, F ? paper("pilot's reckoning", RECKONING) : paper("astrogator's reckoning", "<b>Where we are.</b> Where the Colonies' charts said there would be four quiet worlds round a small star, and nothing else.<br><br><b>What is here.</b> The four worlds, and in the middle of them a station that was not on any chart, with a burning moon beside it that it is busy digging up. Ships come and go from it all day.<br><br><b>The worlds, as the long glass sees them.</b><br>A green one: water, weather, things growing. <i>The one the Colonies sent us for.</i><br>A white one: ice, forest, a breathable cold.<br>A violet one: the air is plasma. Nothing of ours lives there, but the ship drinks plasma.<br>A golden one: sand, and something large under it.<br><br>The ship put herself in orbit over whichever was nearest when her fuel ran low. It may not be the one we would have chosen."), at("/obj/item/twohanded/binoculars", -6, 4), at("/obj/item/pen", 8, -4)],
      x: o("/obj/structure/chair/office/light", { dir: WEST }),
      z: o("/obj/structure/chair/office/light", { dir: EAST }),
      W: [glass, at("/obj/item/radio", -6, 4, { name: "long-range set" }), at("/obj/item/taperecorder", 6, 2), F ? paper("signals log", SIGNALS) : paper("signals log", "<b>Hailed on waking:</b> nobody.<br><b>Heard:</b> a great deal. The station talks on every band at once, mostly to itself, in a Common that has drifted a long way from the one in our books.<br><br>They do not know what we are. Our transponder says FREE COLONIES VESSEL and they have never heard of the Free Colonies.<br><br>Recommend we say who we are before somebody guesses.")],
      k: ["/obj/structure/closet/emcloset", "/obj/item/storage/toolbox/emergency", "/obj/item/tank/internals/emergency_oxygen", "/obj/item/tank/internals/emergency_oxygen"],
      f: "/obj/structure/closet/firecloset",
    },
    from(1,
      fr("               Ar7nHT8gM               ", "               CrAnHTagM               "),
      "             y  j< c >J  y             ",
      fr("           wx    o 6 O    zW           ", "           wx    o h O    zW           "),
      "          k                 f          ",
    ),
    "the bridge",
  );

  // ================= the command deck =================
  D.lay(
    {
      // The captain's cabin
      b: ["/obj/structure/bed", "/obj/item/bedsheet/captain"],
      n: [wood, at("/obj/item/flashlight/lamp/green", -4, 6), at("/obj/item/storage/photo_album", 4, -2, { name: "album: home", desc: "Pictures of a place that is a very long way behind the ship, and of people who are a very long time ago." })],
      k: locker("captain's locker", A.command, "cap", "/obj/item/gun/energy/e_gun", "/obj/item/clothing/suit/armor/vest/capcarapace", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/card/id/gold"),
      D: "/obj/structure/dresser",
      s: [o("/obj/structure/closet/crate/secure/gear", { name: "ship's strongbox", reqAccess: [A.command] }), ...many("/obj/item/stack/spacecash/c1000", 5), "/obj/item/coin/gold", "/obj/item/coin/gold", sheets("/obj/item/stack/sheet/mineral/gold", 10), sheets("/obj/item/stack/sheet/mineral/diamond", 4)],
      // The day cabin
      B: "/obj/structure/bookcase/random",
      t: [wood, at("/obj/item/pen", 8, 2), at("/obj/item/folder/blue", -6, 4), paper("captain's log, before the sleep", "Last entry before I go under.<br><br>We are the fourth seed. The first three were never heard from, and the Colonies sent us anyway, because that is what a seed ship is: you throw enough of them and one takes.<br><br>Twenty of us. Five peoples. One language between us that none of us grew up speaking well. If it works here it can work anywhere, and that is the whole point.<br><br>To whoever wakes first: count the pods. If the number is twenty, we have already been luckier than the others.")],
      T: [wood, at("/obj/item/reagent_containers/food/drinks/bottle/champagne", -6, 8), at("/obj/item/reagent_containers/food/drinks/drinkingglass", 6, 6), at("/obj/item/reagent_containers/food/drinks/drinkingglass", 10, 0), paper("note under the bottle", "For landfall. Not before.<br><br>Twenty glasses are in the galley. I counted.")],
      y: o("/obj/structure/chair/comfy/brown", { dir: NORTH }),
      c: o("/obj/structure/chair/comfy/brown", { dir: EAST }),
      m: [o("/obj/structure/table/wood/fancy", { name: "low table" }), at("/obj/item/toy/cards/deck", -6, 2), at("/obj/item/storage/fancy/cigarettes/cigars", 6, 4), at("/obj/item/lighter", 2, -6)],
      C: o("/obj/structure/chair/comfy/brown", { dir: WEST }),
      f: crate("the Colonies' flags", ...many("/obj/item/claim_flag/settlers", 6)),
      // The muster hall
      o: "/obj/structure/reagent_dispensers/water_cooler",
      v: "/obj/machinery/vending/coffee",
      e: o("/obj/structure/chair/comfy/teal", { dir: EAST }),
      x: plant,
      H: o("/obj/machinery/holopad", { name: "muster holopad" }),
      // The executive office
      R: o(REGISTRY, { dir: SOUTH }),
      z: o("/obj/structure/chair/office/light", { dir: WEST }),
      u: [
        glass, at("/obj/item/paper_bin", -8, 4), at("/obj/item/pen", -8, 4), at("/obj/item/stamp", 8, 6),
        F ? paper("ship's manifest", manifest()) : paper("ship's manifest", `<center><b>FCV DANDELION: MANIFEST</b></center><br>${POSTS.map((P) => `<b>${P.title}</b>`).join("<br>")}<br><br>One captain, one executive captain, one marshal, two deputies, one chief engineer, two engineers, two doctors, one quartermaster, nine settlers.<br><br><b>The registry.</b> Use a card on the console, pick the post, and the card opens that post's doors: Crew, Command, Security, Sick Bay, Engineering, Stores. Blank cards are in the locker in Records. The ship's cards mean nothing to the company's doors, and theirs mean nothing to ours.<br><br><b>The desk.</b> The counter in the wall opens onto the muster hall. Hand cards across it; do not let the hall into the office.`),
      ],
      U: [glass, at("/obj/item/flashlight/lamp", -6, 8), at("/obj/item/clipboard", 6, 0), at("/obj/item/hand_labeler", -4, -6), F ? paper("the order of waking", WAKING) : paper("the order of waking", "<b>First:</b> the doctors, to see to the rest.<br><b>Then:</b> the chief engineer, to see to the ship.<br><b>Then:</b> the captain and myself.<br><b>Then:</b> the marshal and deputies, the engineers, the quartermaster.<br><b>Last:</b> the settlers, when there is somewhere to put them.<br><br><i>The ship wakes us in whatever order it likes. I have stopped arguing with it.</i>")],
      Y: o("/obj/structure/chair/office/light", { dir: NORTH }),
      l: locker("executive captain's locker", A.command, "hop", "/obj/item/gun/energy/e_gun/mini", "/obj/item/megaphone", "/obj/item/clothing/suit/armor/vest", "/obj/item/storage/box/survival", "/obj/item/gps"),
      j: "/obj/structure/filingcabinet/chestdrawer",
      p: "/obj/machinery/photocopier",
      g: o("/obj/structure/chair/comfy/teal", { dir: NORTH }),
      // Records
      i: locker("registry locker", A.command, "hop", "/obj/item/storage/box/ids", "/obj/item/storage/box/ids", "/obj/item/storage/box/silver_ids", "/obj/item/hand_labeler", "/obj/item/clothing/accessory/armband", "/obj/item/clothing/accessory/armband/deputy", "/obj/item/clothing/accessory/armband/engine", "/obj/item/clothing/accessory/armband/med", "/obj/item/clothing/accessory/armband/cargo"),
      J: "/obj/structure/filingcabinet",
      L: [table, at("/obj/item/folder/white", -6, 4), at("/obj/item/folder/red", 2, 2), at("/obj/item/folder/yellow", 8, -2), paper("the sleepers' files", "Twenty folders. Each one has a name, a people, a trade, and a page headed <i>why this one</i>.<br><br>Most of the pages say much the same thing in different hands: <b>because they asked to go, and because they would not be talked out of it.</b>")],
    },
    from(6,
      "      bnk BBtT  o     v R uU l ij      ",
      "            y   e       z Y            ",
      "                                       ",
      "      D s cmC f x  H  x jp g x JL      ",
    ),
    "the command deck",
  );
  // A rug under the captain's desk
  D.lay({ r: { turf: "/turf/open/floor/carpet" } }, from(7, "           rrr                         ", "           rrr                         "));
  // The Colonies' seal in the deck of the muster hall
  for (let i = 0; i < 9; i++) D.put(18 + (i % 3), 6 + Math.floor(i / 3), `${SEAL}/t${i}`);

  // ================= the cryo deck: twenty sleepers =================
  const start = (post: PostId): Legend => ({ turf: CIRCUIT, objs: [OPEN_POD, o(FR.CREW_START, { post })] });
  const pod = (id?: string): Legend => ({ turf: CIRCUIT, objs: [o(id ? `${SPAWN}/${id}` : SPAWN, { budgetGroup: SEED_GROUP })] });
  const waking = (...extra: Obj[]): Obj[] => [o("/obj/structure/closet/wardrobe/mixed", { name: "waking locker" }), ...many("/obj/item/storage/box/survival", 2), ...many("/obj/item/clothing/suit/hooded/wintercoat", 2), "/obj/item/clothing/under/colony", "/obj/item/clothing/under/dress/colony", ...extra];
  D.lay(
    {
      p: PYLON,
      1: pod("captain"),
      2: pod("executive"),
      3: pod("marshal"),
      4: pod("deputy"),
      5: pod("chief"),
      6: pod("engineer"),
      7: pod("doctor"),
      8: pod("quartermaster"),
      9: pod(),
      Y: waking("/obj/item/tank/internals/plasmaman/belt/full"),
      K: [glass, at("/obj/item/reagent_containers/food/drinks/coffee", -8, 6), at("/obj/item/reagent_containers/food/drinks/coffee", 0, 6), at("/obj/item/reagent_containers/food/drinks/coffee", 8, 6), at("/obj/item/reagent_containers/food/drinks/coffee", -4, -2), at("/obj/item/storage/box/donkpockets", 6, -4), paper("to whoever wakes", "You have been asleep a very long time and you are going to feel it.<br><br>1. <b>Sit down.</b> The floor is cold. That is the pods, not you.<br>2. Drink something hot. Eat something. It will taste of nothing for a day.<br>3. There is a coat in the locker. Put it on.<br>4. If you breathe plasma, your tank is in the locker and it is full. Change it <b>now</b>.<br>5. Then count the pods that are open, and go and find the others.")],
      Z: console("crew", "cryo deck monitor", NORTH),
      S: o("/obj/machinery/space_heater", { name: "warming unit" }),
      t: [table, at("/obj/item/bedsheet/blue", -4, 4), at("/obj/item/bedsheet/blue", 2, 0), at("/obj/item/storage/firstaid/regular", 6, -6), "/obj/item/healthanalyzer"],
      r: ["/obj/structure/bed/roller", "/obj/item/bedsheet/medical"],
      G: SEED_BANK,
      // The frontier's crew, each at the foot of their own pod
      a: start("captain"),
      b: start("mate"),
      c: start("helm"),
      d: start("gunner"),
      e: start("chief"),
      f: start("engineer"),
      g: start("surgeon"),
      h: start("surveyor"),
      i: start("marine"),
      j: start("quartermaster"),
      k: start("hand"),
      "+": FR.CREW_ARRIVAL,
    },
    F ? from(11,
      "   pabpcdpef YYK       KYY iipijpkkp   ",
      "           +               +           ",
      "              +                        ",
      "   pfgpghphZ Str       Zt pkkpkkpGGp   ",
    ) : from(11,
      "   p12p34p45 YYK       KYY 99p99p9Gp   ",
      "                                       ",
      "                                       ",
      "   p66p77p8Z Str       Zt p99p99pGGp   ",
    ),
    "the cryo deck",
  );
  // Rime on the deck by the pods, thickest outboard
  D.each(from(12, "   fff f  f f            f f  f fff    ", "   ff f f   f             f   f f ff   "), (_ch, _x, _y, c, r) => {
    D.put(c, r, [FROST, `${FROST}/f2`, `${FROST}/f3`][(c * 7 + r * 3) % 3]);
  });

  // ================= sick bay, and the marshal's office =================
  D.lay(
    {
      // The theatre, behind its curtain
      q: [glass, at("/obj/item/storage/backpack/duffelbag/med/surgery", 0, 4), at("/obj/item/surgical_drapes", -6, -4), at("/obj/item/tank/internals/anesthetic", 8, 0), "/obj/item/clothing/mask/breath/medical"],
      V: console("operating", "theatre console"),
      U: "/obj/structure/table/optable",
      I: "/obj/machinery/iv_drip",
      c: o("/obj/structure/curtain", { name: "theatre curtain" }),
      g: "/obj/machinery/stasis",
      F: [o("/obj/structure/closet/crate/freezer", { name: "blood and milk" }), ...many("/obj/item/reagent_containers/blood/OMinus", 4), ...many("/obj/item/reagent_containers/food/condiment/milk", 4)],
      3: ["/obj/structure/closet/l3closet", "/obj/item/storage/box/bodybags", "/obj/item/storage/box/masks", "/obj/item/storage/box/gloves"],
      // The ward
      B: ["/obj/structure/bed", "/obj/item/bedsheet/medical"],
      e: [glass, at("/obj/item/reagent_containers/glass/beaker/waterbottle/large", -6, 6), at("/obj/item/storage/pill_bottle/charcoal", 6, 2), "/obj/item/reagent_containers/hypospray/medipen"],
      r: ["/obj/structure/bed/roller", "/obj/item/roller", "/obj/item/roller"],
      p: plant,
      h: o("/obj/structure/chair/comfy/teal", { dir: NORTH }),
      // The front room
      M: o("/obj/machinery/sleeper", { dir: EAST }),
      d: "/obj/machinery/chem_dispenser",
      H: "/obj/machinery/chem_master",
      S: [glass, at("/obj/item/storage/firstaid/regular", -6, 6), at("/obj/item/storage/firstaid/brute", 0, 4), at("/obj/item/storage/firstaid/fire", 6, 2), at("/obj/item/storage/firstaid/toxin", -4, -2), at("/obj/item/storage/firstaid/o2", 4, -4)],
      v: "/obj/machinery/vending/medical",
      L: locker("doctors' locker", A.medical, "med", "/obj/item/defibrillator/loaded", "/obj/item/clothing/suit/space/hardsuit/medical", "/obj/item/storage/belt/medical", "/obj/item/healthanalyzer", "/obj/item/healthanalyzer", "/obj/item/clothing/glasses/hud/health", "/obj/item/reagent_containers/glass/bottle/epinephrine", "/obj/item/storage/pill_bottle/charcoal"),
      R: console("med_data", "the sleepers' records", NORTH),
      T: [glass, at("/obj/item/storage/box/syringes", -6, 4), at("/obj/item/storage/box/beakers", 6, 4), at("/obj/item/reagent_containers/glass/beaker/large", 0, -4), paper("doctors' round", "<b>Twenty to keep at twenty.</b><br><br>Five peoples, five sets of insides. What is in the files:<br><b>Lizards</b> run cold after the sleep. Warm them first, ask questions after.<br><b>Ethereals</b> wake hungry for charge, not food. Sit them by a cell charger.<br><b>Plasmamen</b> stay in their suits. If the suit is open, that is the emergency.<br><b>Squid</b> dry out. Water, and plenty.<br><b>Humans</b> complain. It is not a symptom.<br><br>The theatre is behind the curtain. The stasis bed buys an hour; use it to think.")],
      w: ["/obj/machinery/iv_drip"],
      // The marshal's office
      $: locker("deputy's locker", A.security, "sec", "/obj/item/clothing/suit/armor/vest", "/obj/item/clothing/head/helmet/sec", "/obj/item/melee/baton/loaded", "/obj/item/assembly/flash/handheld", "/obj/item/restraints/handcuffs", "/obj/item/restraints/handcuffs", "/obj/item/flashlight/seclite"),
      "&": [table, "/obj/machinery/recharger", at("/obj/item/taperecorder", 8, -6)],
      "%": [table, at("/obj/item/storage/box/handcuffs", -6, 4), at("/obj/item/storage/box/zipties", 6, 4), at("/obj/item/twohanded/binoculars", 0, -6)],
      f: "/obj/structure/filingcabinet",
      m: [wood, at("/obj/item/flashlight/lamp/green", -8, 8), at("/obj/item/pen", 6, 0), F ? paper("the law aboard", LAW) : paper("the law aboard", "<b>One.</b> Nobody is left outside.<br><b>Two.</b> The hold belongs to the colony. Taking from it without the quartermaster's word is theft from all twenty.<br><b>Three.</b> The armoury opens on the captain's word or the marshal's, and for the colony's defence only.<br><b>Four.</b> A stranger is a guest until they are a threat. Decide which slowly.<br><b>Five.</b> The cell is for a night. A colony of twenty cannot afford a prisoner.")],
      N: [wood, at("/obj/item/storage/fancy/donut_box", -2, 4), at("/obj/item/reagent_containers/food/drinks/coffee", 10, -2), at("/obj/item/clipboard", -6, -6)],
      C: o("/obj/structure/chair/office/light", { dir: NORTH, name: "marshal's chair" }),
      b: o("/obj/structure/chair", { dir: EAST, name: "bench" }),
      E: ["/obj/structure/closet/secure_closet/brig", "/obj/item/clothing/under/color/orange", "/obj/item/clothing/shoes/sneakers/orange"],
      // The armoury: everything on the racks where it can be counted
      A: [rack, at("/obj/item/gun/energy/e_gun", 0, 6), at("/obj/item/gun/energy/e_gun", 0, 0), at("/obj/item/gun/energy/laser", 0, -6)],
      a: [rack, at("/obj/item/gun/ballistic/shotgun/doublebarrel", 0, 4), at("/obj/item/storage/box/beanbag", -6, -4), at("/obj/item/storage/box/flashbangs", 6, -4)],
      k: [rack, at("/obj/item/shield/riot", -4, 2), at("/obj/item/shield/riot", 4, 2), "/obj/item/clothing/suit/space/hardsuit/security", paper("armoury tally", "2 energy guns. 1 laser. 1 shotgun, with beanbags: start with those.<br>2 shields. 1 hard suit.<br><br>Signed out to: <i>nobody, and I would like it to stay that way.</i>")],
      // The boarding bay, where the cell would be: what goes across with the party, and the pod it goes in
      "<": [rack, at("/obj/item/clothing/suit/space/hardsuit/security", 0, 4), at("/obj/item/clothing/suit/space/hardsuit/security", 0, -4), "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen"],
      ",": [rack, at("/obj/item/crowbar/power", -4, 4), at("/obj/item/twohanded/fireaxe", 0, -2), at("/obj/item/restraints/handcuffs/cable/zipties", 6, 6), at("/obj/item/restraints/handcuffs/cable/zipties", 8, 2)],
      ">": ["/obj/structure/closet/emcloset", ...many("/obj/item/clothing/mask/breath", 3)],
      ";": o(FR.POD_TUBE, { dir: EAST }),
      // The cell
      J: ["/obj/structure/bed", "/obj/item/bedsheet/orange"],
      t: "/obj/structure/toilet",
      i: [o("/obj/structure/table", { name: "cell table" }), at("/obj/item/toy/cards/deck", -4, 2), at("/obj/item/reagent_containers/food/drinks/mug", 8, 4), "/obj/item/book/random"],
    },
    from(16,
      fr("  qVIcBeB B MdHSv      $$&%fp Aak <,>  ", "  qVIcBeB B MdHSv      $$&%fp Aak J t  "),
      "   U                                   ",
      fr("     c                b mN  E       ;  ", "     c                b mN  E       i  "),
      "  gF3cr Bhp LRT w       C              ",
    ),
    "sick bay and the marshal's office",
  );

  // ================= the mess and garden, and the workshop =================
  const messRows = from(21,
    " ,,,,(n ?*@oG:;x       AA]{}wcv PC| qS ",
    fr(" F           II                      6 ", " F           II                        "),
    fr(" f 2  b R =sT1tT        iBzi           ", " f    b R =sT1tT        iBzi           "),
    fr(" )[34Wh d #suuuu      -- U  /OHmX   Q  ", " )[aaWh d #suuuu      -- U  /OHmX   Q  "),
  );
  D.lay(
    {
      // The garden
      ",": "/obj/machinery/hydroponics/constructable",
      "(": "/obj/machinery/vending/hydroseeds",
      n: "/obj/machinery/vending/hydronutrients",
      ")": "/obj/machinery/seed_extractor",
      "[": "/obj/machinery/biogenerator",
      a: ALGAE,
      W: "/obj/structure/reagent_dispensers/watertank",
      h: [wood, at("/obj/item/cultivator", -6, 4), at("/obj/item/shovel/spade", 4, 4), at("/obj/item/plant_analyzer", 8, -4), at("/obj/item/reagent_containers/glass/bucket", -6, -6), paper("gardener's almanac", "Four trays. They fed nobody on the voyage, because nobody was awake to eat. They are here so that somebody remembers how before it matters.<br><br><b>Wheat first.</b> Then potatoes. Then whatever you miss most.<br><br>The algae tanks are not food. People have tried.<br><br>The real seed is not here. It is in the gene bank on the cryo deck, and in the vault crates in the hold, and it does not come out until there is ground to put it in.")],
      // The naturalist's corner, in a frontier round
      2: o("/obj/structure/chair/office/light", { dir: SOUTH, name: "naturalist's stool" }),
      3: [glass, at(FR.FIELD_SCANNER, -7, 6), at(FR.FIELD_SCANNER, 7, 6), at(FR.FIELD_SCANNER, 0, -2), paper("naturalist's notes", NATURALIST)],
      4: [SPECIMENS, "/obj/item/camera", "/obj/item/camera_film", "/obj/item/storage/box/beakers"],
      // The rock cutter that became a gun
      6: o(`${FR.GUN}/laser`, { dir: EAST, name: "Aunt Prudence", desc: "A rock cutter from the town's quarry stores, bolted to the deck and pointed at a hole in the hull. It is a beam projector now. Somebody has painted a dandelion on the housing, and a name." }),
      F: "/obj/structure/flora/ausbushes/ywflowers",
      f: "/obj/structure/flora/ausbushes/ppflowers",
      b: "/obj/structure/flora/ausbushes/fernybush",
      // The galley
      "?": ["/obj/structure/closet/secure_closet/freezer/kitchen", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 4), ...many("/obj/item/reagent_containers/food/condiment/milk", 2), "/obj/item/storage/box/donkpockets", "/obj/item/storage/box/donkpockets"],
      "*": "/obj/machinery/microwave",
      "@": [table, at("/obj/item/kitchen/knife", -8, 2), at("/obj/item/kitchen/rollingpin", 6, 6), at("/obj/item/reagent_containers/food/condiment/flour", -4, 8), "/obj/item/reagent_containers/food/condiment/flour", at("/obj/item/reagent_containers/food/condiment/rice", 4, -2), at("/obj/item/reagent_containers/food/condiment/saltshaker", 10, -6), at("/obj/item/storage/fancy/egg_box", -6, -6)],
      "#": [table, at("/obj/item/storage/box/drinkingglasses", -4, 4), at("/obj/item/storage/box/drinkingglasses", 4, 0), at("/obj/item/reagent_containers/food/condiment/peppermill", 10, 8)],
      "=": [table, at("/obj/item/storage/bag/tray", 0, 2), at("/obj/item/reagent_containers/food/snacks/store/bread/plain", 0, 4), at("/obj/item/kitchen/fork", 8, -4)],
      d: "/obj/machinery/vending/dinnerware",
      R: "/obj/machinery/processor",
      // The tables
      o: "/obj/structure/reagent_dispensers/water_cooler",
      G: [o("/obj/structure/table/wood/poker", { name: "card table" }), at("/obj/item/toy/cards/deck", -4, 2), at("/obj/item/storage/pill_bottle/dice", 6, 4)],
      ":": "/obj/machinery/vending/snack",
      ";": "/obj/machinery/vending/coffee",
      x: plant,
      s: o("/obj/structure/chair/stool/bar", { dir: WEST }),
      T: wood,
      t: [wood, at("/obj/item/reagent_containers/food/drinks/mug/coco", -6, 4), at("/obj/item/candle", 6, 6)],
      1: [wood, at("/obj/item/trash/plate", 0, 2), at("/obj/item/kitchen/fork", 8, 0), paper("mess rota", "Whoever wakes first cooks first.<br>Whoever cooks does not wash up.<br>Nobody microwaves fish. <i>This was a rule on the last ship too, and look what happened to them.</i>")],
      u: o("/obj/structure/chair/wood/normal", { dir: NORTH }),
      I: o("/obj/structure/chair/wood/normal", { dir: SOUTH }),
      i: "/obj/structure/chair/stool",
      H: "/obj/structure/closet/toolcloset",
      X: crate("loader spares", ...many("/obj/item/stock_parts/cell/high", 2), "/obj/item/stack/sheet/metal/fifty", "/obj/item/storage/toolbox/mechanical", "/obj/item/weldingtool/largetank"),
      m: named("/obj/structure/frame/machine", "half-built machine", "Somebody started this before the sleep and meant to finish it after."),
      // The workshop
      A: "/obj/machinery/autolathe",
      "]": crate("machine boards", "/obj/item/circuitboard/machine/autolathe", "/obj/item/circuitboard/machine/protolathe", "/obj/item/circuitboard/machine/circuit_imprinter", "/obj/item/circuitboard/machine/ore_redemption", "/obj/item/circuitboard/machine/smes", "/obj/item/circuitboard/machine/pacman", "/obj/item/circuitboard/machine/biogenerator", "/obj/item/circuitboard/machine/seed_extractor", "/obj/item/circuitboard/machine/sleeper", "/obj/item/circuitboard/machine/chem_dispenser", "/obj/item/circuitboard/machine/microwave", "/obj/item/circuitboard/machine/recharger", "/obj/item/circuitboard/machine/cell_charger", ...many("/obj/item/circuitboard/machine/hydroponics", 6), "/obj/item/circuitboard/computer/solar_control", "/obj/item/circuitboard/computer/crew", "/obj/item/circuitboard/computer/operating"),
      "{": [rack, at("/obj/item/storage/toolbox/mechanical", -4, 6), at("/obj/item/storage/toolbox/mechanical", 0, 2), at("/obj/item/storage/toolbox/electrical", 4, -2), "/obj/item/storage/belt/utility/full", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/multitool", "/obj/item/lightreplacer", "/obj/item/inducer"],
      "}": [rack, at("/obj/item/construction/rcd/loaded", -4, 4), at("/obj/item/construction/rcd/loaded", 4, 0), ...many("/obj/item/rcd_ammo/large", 4), "/obj/item/pipe_dispenser", "/obj/item/storage/part_replacer", "/obj/item/storage/box/stockparts/deluxe"],
      w: crate("stock parts and cells", "/obj/item/storage/box/stockparts/basic", "/obj/item/storage/box/stockparts/basic", "/obj/item/storage/box/stockparts/deluxe", ...many("/obj/item/stock_parts/cell/high", 3), "/obj/item/stock_parts/cell/super"),
      c: [table, "/obj/machinery/cell_charger", at("/obj/item/stock_parts/cell/high", 0, 2)],
      v: "/obj/machinery/vending/tool",
      "-": big("building stock", ...many("/obj/item/stack/sheet/metal/fifty", 4), ...many("/obj/item/stack/sheet/glass/fifty", 2), "/obj/item/stack/sheet/plasteel/fifty", "/obj/item/stack/rods/fifty", "/obj/item/stack/sheet/mineral/wood/fifty"),
      U: "/obj/structure/reagent_dispensers/fueltank",
      "/": "/obj/machinery/mineral/ore_redemption",
      O: "/obj/structure/ore_box",
      B: [table, at("/obj/item/areaeditor/blueprints", 0, 4, { name: "town plan", desc: "Blueprints of a town that has not been built yet, on ground nobody has seen. The street names are already filled in." }), at("/obj/item/pen", 8, -6)],
      z: [table, at("/obj/item/storage/toolbox/electrical", -4, 4), at("/obj/item/weldingtool", 6, 0), at("/obj/item/stack/cable_coil", 0, -6), "/obj/item/screwdriver", "/obj/item/wirecutters"],
      // The mech bay
      P: o("/obj/machinery/computer/mech_bay_power_console", { dir: SOUTH }),
      C: o("/obj/machinery/mech_bay_recharge_port", { dir: EAST }),
      "|": { turf: "/turf/open/floor/mech_bay_recharge_floor", objs: ["/obj/mecha/working/ripley"] },
      q: [rack, at("/obj/item/mecha_parts/mecha_equipment/drill", -4, 4), at("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp", 4, -2)],
      S: "/obj/machinery/suit_storage_unit/standard_unit",
      Q: [rack, at("/obj/item/storage/toolbox/mechanical", 0, 4), at("/obj/item/stock_parts/cell/high", -6, -4), at("/obj/item/stock_parts/cell/high", 6, -4), F ? paper("the loader, and Aunt Prudence", LOADER) : paper("the loader", "She lifts a tonne and digs through rock. She is the only one we have.<br><br>The shutters in the deck-side wall open onto the hold: drive her through, do not carry her equipment.<br>Charge her on the pad before she goes out, not after she stops.")],
    },
    messRows,
    "the mess and the workshop",
  );

  // ================= the hold: everything a colony starts with =================
  const bay = (type: string, name: string, ...objs: Obj[]): Obj[] => [o(type, { name }), ...objs];
  const holdRows = F ? from(26,
    "   Eaabb cde fgh          kls tu       ",
    "                                       ",
    "   12 J    a de mm        bc C z  32   ",
    " 4    qTyn c fg xw  RO    de W  H    5 ",
  ) : from(26,
    "   Eaabb cde fgh      kls bci tu       ",
    "                                       ",
    "   J     aa de mm     hk bc fg  C z    ",
    "   qTyn  bc fg xw     la de kl W z H   ",
  );
  D.lay(
    {
      E: ["/obj/structure/closet/emcloset", "/obj/item/storage/toolbox/emergency"],
      a: big("building stock", ...many("/obj/item/stack/sheet/metal/fifty", 4), ...many("/obj/item/stack/sheet/glass/fifty", 2), "/obj/item/stack/sheet/plasteel/fifty", "/obj/item/stack/rods/fifty", sheets("/obj/item/stack/sheet/rglass", 50)),
      b: big("power kit", "/obj/machinery/power/port_gen/pacman/super", sheets("/obj/item/stack/sheet/mineral/uranium", 20), sheets("/obj/item/stack/sheet/mineral/plasma", 20), ...many("/obj/item/solar_assembly", 6), "/obj/item/electronics/tracker", "/obj/item/circuitboard/computer/solar_control", ...many("/obj/item/stack/cable_coil", 4), ...many("/obj/item/wallframe/apc", 3), ...many("/obj/item/electronics/apc", 3), ...many("/obj/item/stock_parts/cell/high", 3)),
      c: crate("fittings", ...many("/obj/item/wallframe/airalarm", 3), ...many("/obj/item/electronics/airalarm", 3), ...many("/obj/item/wallframe/light_fixture", 6), ...many("/obj/item/wallframe/light_fixture/small", 6), "/obj/item/storage/box/lights/mixed", "/obj/item/storage/box/lights/mixed", ...many("/obj/item/electronics/airlock", 6)),
      d: bay("/obj/structure/closet/crate/hydroponics", "seed vault", "/obj/item/seeds/wheat", "/obj/item/seeds/wheat", "/obj/item/seeds/potato", "/obj/item/seeds/potato", "/obj/item/seeds/corn", "/obj/item/seeds/tomato", "/obj/item/seeds/carrot", "/obj/item/seeds/apple", "/obj/item/seeds/soya", "/obj/item/seeds/cotton", "/obj/item/seeds/tower", "/obj/item/seeds/ambrosia", "/obj/item/cultivator", "/obj/item/cultivator", "/obj/item/hatchet", "/obj/item/shovel/spade", "/obj/item/plant_analyzer", "/obj/item/storage/bag/plants", "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/glass/bucket"),
      e: bay("/obj/structure/closet/crate/freezer", "rations", ...many("/obj/item/storage/box/donkpockets", 4), ...many("/obj/item/reagent_containers/food/condiment/flour", 4), ...many("/obj/item/reagent_containers/food/condiment/rice", 2), ...many("/obj/item/reagent_containers/food/condiment/milk", 2), "/obj/item/storage/fancy/egg_box", "/obj/item/storage/box/monkeycubes", ...many("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 4)),
      f: bay("/obj/structure/closet/crate/medical", "field hospital", "/obj/item/circuitboard/machine/sleeper", "/obj/item/circuitboard/computer/operating", "/obj/item/storage/backpack/duffelbag/med/surgery", ...many("/obj/item/storage/firstaid/regular", 3), "/obj/item/storage/firstaid/fire", "/obj/item/storage/firstaid/toxin", "/obj/item/roller", "/obj/item/roller", ...many("/obj/item/reagent_containers/blood/OMinus", 2)),
      g: bay("/obj/structure/closet/crate/engineering", "prospecting gear", ...many("/obj/item/pickaxe/drill", 2), ...many("/obj/item/pickaxe", 3), ...many("/obj/item/shovel", 3), ...many("/obj/item/storage/bag/ore", 3), ...many("/obj/item/mining_scanner", 2), "/obj/item/t_scanner/adv_mining_scanner", ...many("/obj/item/clothing/glasses/meson", 3), ...many("/obj/item/flashlight/lantern", 4), "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/stack/marker_beacon/thirty"),
      h: crate("survey and signals", ...many("/obj/item/claim_flag/settlers", 4), ...many("/obj/item/gps", 4), ...many("/obj/item/radio", 8), ...many("/obj/item/twohanded/binoculars", 2), "/obj/item/camera", "/obj/item/camera_film", ...many("/obj/item/flashlight/flare", 6)),
      i: bay("/obj/structure/closet/crate/critter", "livestock crate, empty"),
      k: bay("/obj/structure/closet/crate/internals", "suits and air", ...many("/obj/item/clothing/suit/space/eva", 3), ...many("/obj/item/clothing/head/helmet/space/eva", 3), ...many("/obj/item/tank/internals/oxygen", 4), ...many("/obj/item/clothing/mask/breath", 4), ...many("/obj/item/clothing/mask/gas", 4), ...many("/obj/item/tank/internals/plasmaman/full", 3), ...many("/obj/item/clothing/suit/hooded/wintercoat", 4)),
      l: big("shelter", ...many("/obj/item/survivalcapsule", 3), "/obj/item/survivalcapsule/luxury", "/obj/machinery/space_heater", "/obj/machinery/space_heater", ...many("/obj/item/stack/sheet/mineral/wood/fifty", 2), sheets("/obj/item/stack/sheet/cloth", 30)),
      m: ["/obj/vehicle/ridden/atv", "/obj/item/key"],
      s: bay("/obj/structure/closet/crate/wooden", "schoolroom", ...many("/obj/item/book/random", 4), "/obj/item/storage/crayons", ...many("/obj/item/paper_bin", 2), ...many("/obj/item/pen", 4), "/obj/item/toy/cards/deck", paper("on the lid", "<i>For the first child born there, and the ones after. Somebody will have to learn to teach.</i>")),
      t: bay("/obj/structure/closet/crate/wooden", "the first orchard", ...many("/obj/item/seeds/apple", 3), ...many("/obj/item/reagent_containers/food/snacks/grown/apple", 2), "/obj/item/shovel/spade", "/obj/item/reagent_containers/glass/bucket", paper("planting note", "Three apple pips from the tree in the square at home, and two of its apples, kept cold the whole way so that somebody would know what they are meant to taste of.<br><br>Plant them where the town will be. They will outlast the ship.")),
      u: bay("/obj/structure/closet/crate/wooden", "instruments", "/obj/item/instrument/guitar", "/obj/item/instrument/violin", "/obj/item/instrument/harmonica", ...many("/obj/item/candle", 6), "/obj/item/storage/box/matches"),
      x: "/obj/structure/reagent_dispensers/fueltank",
      w: "/obj/structure/reagent_dispensers/watertank",
      // The gun bays: a cannon in each quarter, its shells on the rack inside the coaming
      1: `${FR.SHELL_RACK}/slug`,
      2: `${FR.SHELL_RACK}/breacher`,
      3: `${FR.SHELL_RACK}/ion`,
      4: o(`${FR.GUN}/cannon`, { dir: WEST, name: "port cannon" }),
      5: o(`${FR.GUN}/cannon`, { dir: EAST, name: "starboard cannon" }),
      // The trading corner
      R: o(FR.REQUISITIONS, { dir: NORTH }),
      O: o(FR.CONTRACTS, { dir: NORTH }),
      // The quartermaster's cage
      J: "/obj/structure/filingcabinet/chestdrawer",
      q: locker("quartermaster's locker", A.stores, "qm", "/obj/item/clipboard", "/obj/item/hand_labeler", "/obj/item/storage/belt/utility/full", "/obj/item/flashlight/seclite", "/obj/item/gps", "/obj/item/radio", "/obj/item/megaphone"),
      T: [table, at("/obj/item/paper_bin", -6, 4), at("/obj/item/pen", -6, 4), at("/obj/item/stamp", 8, 2), F ? paper("hold ledger", LEDGER) : paper("hold ledger", "<b>What the Dandelion carries, by bay.</b><br><br><b>North wall, port:</b> building stock, power kits, fittings, the seed vault, rations, the field hospital, prospecting gear, survey and signals.<br><b>North wall, starboard:</b> suits and air, shelter, the schoolroom, a power kit, fittings, the orchard, the instruments.<br><b>Deck bays:</b> the same again, so that losing one bay loses nothing outright. Two rovers. Fuel and water.<br><b>The pen:</b> one cow, two hens. They slept the voyage as we did and woke in a better temper.<br><br>Everything goes out against a signature. <i>It all belongs to the colony, which is why one person holds the pen.</i>")],
      y: o("/obj/structure/chair/office/light", { dir: NORTH }),
      n: [table, at("/obj/item/hand_labeler", -4, 4), at("/obj/item/clipboard", 6, 0), "/obj/item/storage/box/lights/mixed"],
      // The pen
      C: { turf: "/turf/open/floor/grass", objs: ["/mob/living/simple_animal/cow"] },
      z: { turf: "/turf/open/floor/grass", objs: ["/mob/living/simple_animal/chicken"] },
      W: { turf: "/turf/open/floor/grass", objs: [named("/obj/structure/reagent_dispensers/watertank", "water trough")] },
      H: { turf: "/turf/open/floor/grass", objs: bay("/obj/structure/closet/crate/wooden", "feed bin", ...many("/obj/item/reagent_containers/food/snacks/grown/wheat", 6)) },
    },
    holdRows,
    "the hold",
  );
  const pen = fr("                             PPPP      ", "                               PPPPP   ");
  D.lay({ P: { turf: "/turf/open/floor/grass" } }, from(28, pen, pen));
  if (F) for (let r = 27; r <= 29; r++) for (let c = 22; c <= 24; c++) D.put(c, r, FR.CARGO_PAD);
  // The cage and the pen are fenced with glass, each with a gate in its north side
  const pane = (dir: number) => o("/obj/structure/window/reinforced", { dir });
  const cage = fr([6, 7, 9], [3, 4, 6]);
  for (const c of cage) D.put(c, 28, pane(NORTH));
  D.put(fr(8, 5), 28, o("/obj/machinery/door/window/brigdoor/northleft", { name: "Quartermaster's Cage", reqAccess: [A.stores] }));
  for (const r of [28, 29]) D.put(fr(9, 6), r, pane(EAST));
  for (const c of fr([29, 30, 32], [31, 32, 34, 35])) D.put(c, 28, pane(NORTH));
  D.put(fr(31, 33), 28, o("/obj/machinery/door/window/northleft", { name: "pen gate" }));
  for (const r of [28, 29]) D.put(fr(29, 31), r, pane(WEST));
  // In a frontier round the guns are beyond them, so each is closed on that side too
  if (F) for (const r of [28, 29]) D.put(6, r, pane(WEST)).put(32, r, pane(EAST));

  // ================= engineering: the engine rooms, the air plant, the control room, the reactor hall =================
  D.lay(
    {
      // The engine rooms: a fuel port a bank, with its reserve canister standing on it
      j: [rack, at("/obj/item/tank/internals/plasma/full", -6, 2), at("/obj/item/tank/internals/plasma/full", 6, 2), "/obj/item/wrench", "/obj/item/analyzer", sheets("/obj/item/stack/sheet/mineral/plasma", 25)],
      x: "/obj/structure/reagent_dispensers/fueltank",
      w: "/obj/structure/reagent_dispensers/watertank",
      u: "/obj/machinery/suit_storage_unit/engine",
      F: "/obj/structure/closet/firecloset",
      k: [rack, at("/obj/item/weldingtool/largetank", -6, 4), at("/obj/item/clothing/head/welding", 6, 4), at("/obj/item/storage/toolbox/mechanical", 0, -4), "/obj/item/extinguisher"],
      P: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
      // The air plant
      D: "/obj/machinery/pipedispenser",
      a: "/obj/machinery/portable_atmospherics/canister/air",
      o: "/obj/machinery/portable_atmospherics/canister/oxygen",
      n: "/obj/machinery/portable_atmospherics/canister/nitrogen",
      s: "/obj/machinery/portable_atmospherics/scrubber",
      p: "/obj/machinery/portable_atmospherics/pump",
      c: "/obj/machinery/portable_atmospherics/canister/air",
      h: "/obj/machinery/space_heater",
      m: console("atmos_alert", "air plant monitor", NORTH),
      W: [table, at("/obj/item/analyzer", -6, 4), at("/obj/item/wrench", 6, 2), at("/obj/item/pipe_dispenser", 0, -4), paper("the air, as plumbed", "<b>Blue is what we breathe.</b> Two tanks of air on the south wall feed the header, the pump lifts it into the main, and the main goes up the port side of the spine with a branch to every deck and a vent in every room.<br><br><b>Red is what we breathed.</b> A scrubber in every room, a main down the starboard side of the spine, and out through the hull by the port thrusters. The plant does not clean it and put it back: the ship was built to carry sleepers, who do not breathe much.<br><br><b>Pale blue is coolant</b> and none of our business: it goes round the cryo bays from the chillers there.<br><br>The canister on the port by the tanks is the top-up. The four along the north wall are the reserve, and they are for the first building, not for us.")],
      // The control room
      L: locker("engineer's locker", A.engineering, "eng", "/obj/item/clothing/suit/space/hardsuit/engine", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/shoes/magboots", "/obj/item/storage/belt/utility/full", "/obj/item/clothing/gloves/color/yellow", "/obj/item/extinguisher/advanced", "/obj/item/holosign_creator/atmos"),
      A: console("station_alert", "engineering alarms", NORTH),
      q: console("monitor", "reactor monitor", NORTH),
      N: [
        table,
        at("/obj/item/clipboard", -6, 2),
        F ? paper("chief engineer's standing notes", STANDING) : paper("chief engineer's standing notes", "<b>The reactor.</b> Four sealed isotope cells in the hall aft, feeding two cell banks, feeding a trunk under the spine with a breaker on every deck. They have run the ship for the whole voyage and will run her another: nothing aboard needs wiring. On the ground, a building wants its own power. There is a generator, solar panels and wall frames in the hold's power kits, and blueprints in my bag.<br><br><b>The air.</b> Two tanks on the plant, and in reserve two canisters of air, one of oxygen, one of nitrogen, a scrubber and a pump. Enough to fill the first building. After that we breathe what the world gives us, or we scrub it.<br><br><b>The thrusters.</b> Ten, in two banks of five, each bank with its own engine room and its own fuel port. They burn plasma out of the heaters: two moles a thruster for a second of thrust or for setting down, four to leave a dock, twelve to lift off a world, and there are ten of them. We arrive with six hundred moles, a tenth of what she holds. <b>That is a landing, one change of mind, and a little flying between.</b> A reserve canister stands on each port, not yet wrenched on: wrench them on before you need them. A tank or sheets of solid plasma feed her too. After that, we find plasma or she is a building."),
      ],
      // The reactor hall
      M: console("monitor", "cell bank monitor"),
      t: [table, at("/obj/item/geiger_counter", -6, 4), at("/obj/item/multitool", 6, 2), at("/obj/item/stack/cable_coil", 0, -6)],
      S: o("/obj/machinery/power/smes/engineering", { charge: 2e6 }),
      T: o("/obj/machinery/power/terminal", { dir: NORTH }),
      C: o("/obj/machinery/power/rtg/advanced", { name: "isotope cell", desc: "One of the four sealed cells that have powered the Dandelion since before her crew was born. It ticks, very quietly." }),
      g: [rack, at("/obj/item/clothing/suit/radiation", 0, 2), at("/obj/item/clothing/head/radiation", 0, 8), "/obj/item/clothing/glasses/meson", "/obj/item/clothing/gloves/color/yellow"],
      R: "/obj/structure/closet/radiation",
      e: "/obj/structure/closet/firecloset",
      1: o(FR.REACTOR, { name: "the Dandelion's reactor", desc: "She was built round it. It has been lit since the day she left, and the frost on the cryo deck is the only thing aboard that is older than its last service." }),
      2: FR.SHIELD_GENERATOR,
      3: FR.SENSOR_ARRAY,
      4: o(FR.ENGINEERING, { dir: NORTH }),
      z: bay("/obj/structure/closet/crate/radiation", "spent cell casings"),
    },
    from(31,
      " jxu F  Daaon sp  L L  MtS SgR   F uwj ",
      "                         T T           ",
      fr(" k  P                  3  1  2    P  k ", " k  P                    C C      P  k "),
      fr("           c hmW  q4N e       z        ", "           c hmW  AqN e  C C  z        "),
    ),
    "engineering",
  );
  // The cells stand in a pit of live deck, between two columns of their coolant, with a lamp let into the floor before them
  D.lay({ P: { turf: "/turf/open/floor/circuit/green" } }, from(33, "                         PPP           ", "                         PPP           "));
  if (F) D.put(26, 34, PYLON);
  D.put(fr(25, 24), 34, PYLON).put(fr(27, 28), 34, PYLON).put(26, 32, "/obj/machinery/light/floor");

  // ================= what hangs on her walls =================
  const sign = (type: string, side?: number) => mount(type, "sign", undefined, side);
  const fittings = (side?: number): Record<string, Mount | Mount[]> => ({
    L: light(side),
    l: bulb(side),
    A: mount("/obj/machinery/airalarm/all_access", "alarm", undefined, side),
    F: mount("/obj/machinery/firealarm", "fire", undefined, side),
    P: mount("/obj/machinery/power/apc", "apc", undefined, side),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet", undefined, side),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }, side),
    B: sign(COLONY_BANNER, side),
    Q: sign(PLAQUE, side),
    K: sign(VOYAGE_CLOCK, side),
    O: sign(MEMORIAL, side),
    V: sign("/obj/structure/sign/warning/vacuum/external", side),
    R: sign("/obj/structure/sign/warning/radiation", side),
    Z: sign("/obj/structure/sign/warning/electricshock", side),
    S: sign("/obj/structure/sign/warning/securearea", side),
    T: sign("/obj/structure/sign/warning/fire", side),
    H: sign(CHARTER_SIGN, side),
    N: sign("/obj/structure/sign/departments/science", side),
    M: sign("/obj/structure/sign/departments/medbay/alt", side),
    Y: sign("/obj/structure/sign/departments/security", side),
    G: sign("/obj/structure/sign/departments/botany", side),
    C: sign("/obj/structure/sign/departments/cargo", side),
    E: sign("/obj/structure/sign/departments/engineering", side),
    k: mount("/obj/structure/sink/kitchen", "sink", { name: "galley sink" }, side),
    W: mount("/obj/machinery/vending/wallmed", "mirror", undefined, side),
    m: mount("/obj/structure/mirror", "mirror", undefined, side),
    1: mount("/obj/machinery/button/door", "button", { id: "dandelion_bay", name: "mech bay shutters" }, side),
  });
  // On the wall to the north of each
  D.hang(
    fittings(),
    pick({
      1: "                L     L                ",
      3: "           L               L           ",
      6: "       l   L    ABL LBF   L     l      ",
      11: "     L    L  AP        F     L   L     ",
      16: "   L   L A   L FP     P L A F  l   l   ",
      21: "    L   L   L  AP     P L A  LF   L    ",
      26: "      L    L  A LP   F  L    L   1     ",
      27: " V                                   V ",
      31: "  l  l   L A  L   P F  L  R  L   l  l  ",
    }),
    "the fittings on north walls",
  );
  // On the wall to the south
  D.hang(
    fittings(SOUTH),
    pick({
      4: "            KALF       PLI             ",
      9: fr("       l    L   PQ   HI   L F  l       ", "       l    L   PQ   KI   L F  l       "),
      14: "     L    L   I        K     L   L     ",
      19: "   L   X L    L        L I L   l   l   ",
      24: "    L    k   L F          L   X  1  L  ",
      27: " l                                   l ",
      29: "        L    L   E      L     L        ",
      34: "            L   X  L  l       l        ",
    }),
    "the fittings on south walls",
  );
  // Along the spine, and where a room's only wall is to its side
  D.hang(fittings(WEST), new Lines().dot(18, 16, "M").dot(18, 18, "L").dot(18, 19, "A").dot(18, 21, "G").dot(18, 23, "L").dot(18, 24, "C").dot(1, 32, "l").dot(12, 18, "W").rows(), "the fittings on west walls");
  D.hang(fittings(EAST), new Lines().dot(20, 21, "O").dot(20, 16, "Y").dot(20, 18, "L").dot(20, 19, "P").dot(20, 23, "L").dot(20, 24, "E").dot(37, 32, "l").dot(36, fr(16, 17), "l").rows(), "the fittings on east walls");
  D.put(18, 19, plant).put(20, 21, "/obj/structure/closet/emcloset").put(18, 24, "/obj/structure/closet/firecloset").put(20, 11, plant).put(18, 14, plant);
  // Lights let into the deck where the spine's walls are glass
  for (const r of [11, 14]) D.put(19, r, "/obj/machinery/light/floor");

  // ================= the marks on her decks =================
  const BOT = "/obj/effect/turf_decal/bot";
  D.decal("abcdefghiklstuxw", F ? holdRows.map((row) => row.replace(/[123456]/g, " ")) : holdRows, BOT);
  D.decal("aon", from(31, "         aaon                          "), BOT);
  D.decal("]w-O", messRows, BOT);
  D.stripes("s", from(21, "                                  s    "));
  D.stripes("s", from(24, "                                  ss   "));
  D.stripes("s", from(26, "                                  ss   ", " s                                   s "));
  D.stripes("s", from(33, "    s    sssss           sss      s    ", "         sss             sss           "));
  // The loader's way from its pad to the shutters
  D.decal("|", from(22, "                                  |    ", "                                  |    "), "/obj/effect/turf_decal/stripes/line", { dir: WEST });
  D.decal("|", from(22, "                                   |   ", "                                   |   "), "/obj/effect/turf_decal/stripes/line", { dir: EAST });
  D.decal("d", from(27, "   d                               d   "), "/obj/effect/turf_decal/delivery");
  D.decal("<", from(27, "      <     <   <                      "), "/obj/effect/turf_decal/arrows", { dir: WEST });
  D.decal(">", from(27, fr("                          >     >      ", "                      >   >     >      ")), "/obj/effect/turf_decal/arrows", { dir: EAST });
  if (F) {
    // The cargo pad's edge, the gun bays, and the boarding pod's deck
    D.stripes("s", from(27, "                      sss              ", "                      sss              ", "                      sss              "));
    D.stripes("s", from(29, " ss                                 ss "), "red");
    D.stripes("s", from(17, "                                   ss  ", "                                   ss  "), "red");
    D.stripes("s", from(21, "                                     s ", "                                     s ", "                                     s "), "red");
  }
  // The apron in front of the sleepers, where a pod's lid comes down
  D.stripes("a", from(12, "    aaaaaaaa               aaaaaaa     ", "    aaaaaaa                aaaaa       "), "white");

  // ================= her power: four cells, two banks, a trunk under the spine and a breaker a deck =================
  D.cables(
    new Lines()
      // What the cells make, as far as the banks' terminals
      .v(25, 32, 34).v(27, 32, 34).h(25, 27, 33).h(25, 27, 34)
      // What the banks give out: along the hall's north wall, and up the spine
      .h(19, 27, 31).v(19, 4, 31)
      .h(19, 23, 4).h(16, 19, 9).h(14, 19, 11).h(16, 22, 16).dot(20, 19, "-").h(16, 22, 21).h(17, 19, 26).dot(18, 31, "-")
      .rows(),
  );

  // ================= her air =================
  const VENT = "/obj/machinery/atmospherics/components/unary/vent_pump/on";
  const SCRUBBER = "/obj/machinery/atmospherics/components/unary/vent_scrubber/on/layer1";
  // The plant: two tanks and a top-up port on a header, in plain sight, and the pump that lifts it into the main
  D.pipes(new Lines().h(9, 13, 33).dot(9, 34, "T").dot(10, 34, "T").dot(11, 34, "C").rows(), { T: "/obj/machinery/atmospherics/components/unary/tank/air", C: "/obj/machinery/atmospherics/components/unary/portables_connector/visible" }, { visible: true });
  D.put(12, 33, "/obj/machinery/meter");
  D.put(14, 33, o("/obj/machinery/atmospherics/components/binary/pump/on", { dir: EAST, name: "air plant to main" }));
  // The supply main up the port side of the spine, a branch a deck, a vent a room
  D.pipes(
    new Lines()
      .h(15, 17, 33).v(18, 4, 33)
      .h(14, 17, 4).dot(13, 4, "v")
      .h(8, 17, 8).dot(7, 8, "v").dot(17, 9, "v").dot(13, 7, "v")
      .h(19, 31, 8).dot(32, 8, "v").dot(28, 9, "v")
      .h(10, 17, 12).dot(9, 12, "v")
      .h(19, 28, 12).dot(29, 12, "v")
      .h(6, 17, 17).dot(5, 17, "v").dot(14, 18, "v")
      .h(19, 30, 17).dot(31, 17, "v").dot(23, 18, "v")
      .v(27, 18, 19).h(28, 33, 19).dot(34, 19, "v")
      .h(5, 17, 22).dot(4, 22, "v").dot(16, 21, "v").dot(9, 23, "v")
      .h(19, 33, 22).dot(34, 22, "v").dot(29, 23, "v")
      .h(9, 17, 27).dot(8, 27, "v")
      .h(19, 29, 27).dot(30, 27, "v")
      .h(7, 17, 31).dot(6, 31, "v").dot(13, 32, "v")
      .h(19, 32, 32).dot(33, 32, "v").dot(19, 31, "v").dot(22, 31, "v")
      .rows(),
    { v: VENT },
  );
  // The waste main down the starboard side, on the lower layer so that the two may cross, and out through the hull
  const before = new Set<unknown>();
  for (const list of D.g.objs.values()) for (const a of list) before.add(a);
  D.pipes(
    new Lines()
      .v(20, 4, 34).h(7, 19, 34).dot(7, 33, "-").dot(6, 33, "s").dot(7, 35, "O").dot(8, 33, "s")
      .h(21, 24, 4).dot(25, 4, "s")
      .h(8, 19, 7).dot(7, 7, "s").dot(17, 6, "s").dot(14, 6, "s")
      .h(21, 31, 7).dot(32, 7, "s").dot(28, 6, "s")
      .h(8, 19, 13).dot(7, 13, "s")
      .h(21, 30, 13).dot(31, 13, "s")
      .h(5, 19, 18).dot(4, 18, "s").dot(15, 19, "s")
      .h(21, 33, 18).dot(34, 18, "s").dot(32, 17, "s").dot(26, 19, "s")
      .h(3, 19, 23).dot(2, 23, "s").dot(16, 24, "s").dot(9, 24, "s")
      .h(21, 34, 23).dot(35, 23, "s").dot(24, 24, "s")
      .h(8, 19, 28).dot(7, 28, "s")
      .h(21, 29, 28).dot(30, 28, "s")
      .dot(19, 33, "s")
      .h(21, 32, 33).dot(33, 33, "s").dot(23, 34, "s")
      .rows(),
    { s: SCRUBBER, O: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer1" },
    { colour: "scrubbers" },
  );
  for (const list of D.g.objs.values()) for (const a of list) if (!before.has(a) && a.type.startsWith("/obj/machinery/atmospherics/pipe/")) a.type += "/layer1";
  // The coolant that keeps the sleepers: a loop a bay, from a chiller, past every pylon
  const coolant = {
    F: o("/obj/machinery/atmospherics/components/unary/thermomachine/freezer/on", { name: "coolant chiller" }),
    R: o("/obj/machinery/atmospherics/components/unary/tank/nitrogen", { name: "coolant reservoir", desc: "Nitrogen, kept a long way below freezing by the chiller at the other end of the loop." }),
  };
  D.pipes(new Lines().h(3, 11, 11).v(3, 11, 14).h(3, 11, 14).dot(12, 14, "F").dot(12, 11, "R").rows(), coolant, { colour: "cyan", visible: true });
  D.pipes(new Lines().h(27, 35, 11).v(35, 11, 14).h(26, 35, 14).dot(25, 14, "F").dot(26, 11, "R").rows(), coolant, { colour: "cyan", visible: true });

  return D.toMap();
}
SHIP_TEMPLATES[SEED_SHIP] = seedShip;
