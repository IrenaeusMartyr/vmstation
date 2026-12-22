// The Lizard Empire's cutter Sees-Far-Horizons (a departure, docs/2026-12-20-space.md and docs/2026-12-21-frontier.md),
// drawn in layers (drafting.ts), bow to the north. She is a hunting ship, and from above she is the thing the Empire
// hunts in the shadow of: a horned drake with her sails spread. The sails are painted whole by
// tools/scripts/art/make_space_scout_icons.py, which reads PLAN below to know where her hull stops, and are cut into the
// tiles marked * there.
//
// Everything in her follows a hunt round. Out: the bridge in her head and the Star-Reader's Glass choose the ground; the
// hunters wake in the den, eat at the long fire, take a kit each from the stalls in the Run, and go down the starboard
// ramp on the gold tracks. Back: the kill comes in at the port lock on the red ones, over the flensing stage; the hide
// goes aft to the tan-room, the meat across to the Pot, the bones, the hunter's own included, next door to the
// bone-mender, the goods to the pads in the hold, and the head goes on one of the plaques round the fire, most of which
// are bare. The forge and its two engine rooms are her hindquarters.
//
// In the station game she is the same ship with three sleepers in her den and no guns or consoles of the frontier's.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { world, type MapJson } from "../../engine/world";
import { defineType } from "../../engine/typetree";
import { Draft, at, light, bulb, many, mount, named, o, paper, type Mark, type Mount, type Obj } from "./drafting";
import type { Legend } from "./planet_builder";
import { HELM } from "./helm";
import { FUEL_PORT } from "./engines";
import { PORT } from "./ships";
import { inSpace, sectorOfLevel, sectors, shipOf, type Sector } from "./overmap";
import { claims, SIDES } from "./claims";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Rack } from "../objects/tables";
import { Butchering } from "../components/butchering";
import { steamSpread } from "../effects/effects";
import { newStack } from "../items/new_stack";
import { Living } from "../mobs/living";
import { addMoodEvent } from "../mood";
import { containingShuttle } from "../shuttle/shuttle";
import { isFrontier } from "../frontier/mode";
import { shipAccess } from "../frontier/access";
import { isCharted } from "../frontier/charts";
import * as FR from "../frontier/parts";

const NAME = "Sees-Far-Horizons";
const AREA = "/area/shuttle/lizard_scout";
defineType(AREA, "/area/shuttle", { name: NAME, blobAllowed: false, canSmoothWithAreas: AREA, ambientsounds: ["sound/ambience/ambigen10.ogg", "sound/ambience/ambigen12.ogg", "sound/ambience/ambimystery.ogg"] });
/** Her decks: a hit, an alarm and a breaker each have a room to name */
const DECK = (id: string, name: string) => {
  const type = `${AREA}/${id}`;
  defineType(type, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA });
  return type;
};
const K = {
  sails: DECK("sails", "the Sails"),
  bridge: DECK("bridge", "the Brow"),
  hall: DECK("hall", "the Long Fire"),
  glass: DECK("glass", "the Star-Reader's Glass"),
  galley: DECK("galley", "the Pot"),
  tan: DECK("tan", "Flensing Floor and Tan-Room"),
  menders: DECK("menders", "Bone-Mender's"),
  den: DECK("den", "the Den"),
  hold: DECK("hold", "the Hold"),
  forge: DECK("forge", "the Forge"),
};
const LIZARDS = "lizard_scouts";

// ---- what she is made of ----
/** The Empire gilds its hulls: titanium under a skin of bronze, with ports of amber glass */
export const HULL = "/turf/closed/wall/mineral/titanium/imperial";
defineType(HULL, "/turf/closed/wall/mineral/titanium", { name: "gilded hull", desc: "Shuttle titanium under a skin of beaten bronze. The Empire does not send plain ships.", color: "#d9a441" });
export const BULKHEAD = "/turf/closed/wall/mineral/titanium/imperial/inner";
defineType(BULKHEAD, HULL, { name: "bronzed bulkhead", desc: "An inner wall, darker than the hull and worn smooth at shoulder height by scaled hides.", color: "#a97a2b" });
const PORT_GLASS = "/obj/structure/window/shuttle/imperial";
defineType(PORT_GLASS, "/obj/structure/window/shuttle", { name: "amber port", desc: "Thick amber glass in a gilded frame. Everything outside looks like late afternoon.", color: "#ffc766" });
export const PORT_SPAWNER = "/obj/effect/spawner/structure/window/shuttle/imperial";
defineType(PORT_SPAWNER, "/obj/effect/spawner/structure/window/shuttle", { spawnList: [{ $type: "/obj/structure/grille" }, { $type: PORT_GLASS }] });
export const HATCH = "/obj/machinery/door/airlock/gold";

// ---- what she is furnished with: sprites of their own, tools/scripts/art/make_space_scout_icons.py ----
const SCOUT_ICONS = "icons/vm/space/scout";
export const BANNER = "/obj/structure/sign/sun_banner";
defineType(BANNER, "/obj/structure/sign", { name: "banner of the Sun", desc: "The Empire's sign on green cloth: a gold sun, and a talon laid across it. Wherever one hangs is the Empire, as far as its crew are concerned.", icon: SCOUT_ICONS, iconState: "sun_banner", buildableSign: 0 });
export const SKULL = "/obj/structure/sign/wall_skull";
defineType(SKULL, "/obj/structure/sign", { name: "mounted skull", desc: "A horned skull on a plaque of dark wood. Whatever it was, it was bigger than the one who killed it.", icon: SCOUT_ICONS, iconState: "wall_skull", buildableSign: 0 });
export const LAMP = "/obj/structure/basking_lamp";
defineType(LAMP, "/obj/structure", { name: "basking lamp", desc: "A heat lamp on a bronze stand, turned up as far as it goes. The crew sleep better for an hour under it.", icon: SCOUT_ICONS, iconState: "basking_lamp", anchored: true, density: true, lightRange: 3, lightPower: 0.9, lightColor: "#FFB45A" });
export const BRAZIER = "/obj/structure/brazier";
defineType(BRAZIER, "/obj/structure", { name: "bronze brazier", desc: "A bowl of coals on three legs. It has not been let go out since the ship was launched, and the air plant has never forgiven it.", icon: SCOUT_ICONS, iconState: "brazier", anchored: true, density: true, lightRange: 3, lightPower: 0.8, lightColor: "#FAA019" });
export const RUG = "/obj/structure/hide_rug";
defineType(RUG, "/obj/structure", { name: "goliath hide", desc: "The plated hide of a goliath, laid flat for a rug. Warm underfoot, if your feet are the right kind.", icon: SCOUT_ICONS, iconState: "hide_rug", anchored: true, density: false, layer: 2.45 });
export const DRUM = "/obj/structure/war_drum";
defineType(DRUM, "/obj/structure", { name: "war drum", desc: "Hide stretched over a bronze-banded shell. It is beaten at landfall, and when the standard goes in.", icon: SCOUT_ICONS, iconState: "war_drum", anchored: true, density: true });
/** /obj/structure/war_drum: beaten with an open hand, and heard through the ship */
class WarDrum extends Structure {
  override type = DRUM;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rested) return true;
    this.rested = world.time + 8;
    this.playSound("sound/effects/woodhit.ogg", 70, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} beats ${e(this.name)}.</span>`, "<span class='notice'>You beat the drum. The deck carries it.</span>");
    return true;
  }
}
registerType(DRUM, WarDrum);
export const ORRERY = "/obj/structure/orrery";
defineType(ORRERY, "/obj/structure", { name: "orrery of the Ninth Sector", desc: "A lit sun of gold glass on a bronze stand, and four worlds on two rings going round it. The Empire's scouts engrave a world when they find it, and pin it when they have planted a standard there.", icon: SCOUT_ICONS, iconState: "orrery", anchored: true, density: true, lightRange: 2, lightPower: 0.7, lightColor: "#F2CF4A" });
/** Whether the Empire knows a world: everybody does, or a crew of its own has charted it */
const known = (S: Sector) => S.known || (isFrontier() && isCharted("lizard", S));
/** /obj/structure/orrery: its worlds say what the scouts have found and what the Empire holds */
class Orrery extends Structure {
  override type = ORRERY;
  override examine(user: Mob) {
    const l = super.examine(user);
    const balls: Record<string, string> = { verdance: "green", isenmark: "white", vesper: "violet", saffra: "amber" };
    for (const [id, ball] of Object.entries(balls)) {
      const S = sectors.get(id);
      if (!S) continue;
      const flags = claims(S);
      const ours = flags.get("lizard") ?? 0;
      const theirs = Math.max(0, ...[...flags].filter(([side]) => side !== "lizard").map(([, n]) => n));
      if (!known(S)) l.push(`The ${ball} ball is smooth. Nobody has engraved it yet.`);
      else if (ours > theirs) l.push(`The ${ball} ball is engraved <b>${e(S.name)}</b>, and a gold pin stands in it: the Empire holds it.`);
      else if (ours) l.push(`The ${ball} ball is engraved <b>${e(S.name)}</b>. Its pin is there, and <span class='warning'>crowded by other flags</span>.`);
      else l.push(`The ${ball} ball is engraved <b>${e(S.name)}</b>, and has no pin in it.`);
    }
    // The Reach has more worlds than the rings have balls: the rest are beads on the stand
    if (isFrontier()) {
      const beads = [...sectors.values()].filter((S) => S.kind === "planet" && !balls[S.id] && known(S));
      if (beads.length) l.push(`Beads are strung round the stand: ${beads.map((S) => `<b>${e(S.name)}</b>${claims(S).get("lizard") ? " (pinned)" : ""}`).join(", ")}.`);
    }
    return l;
  }
}
registerType(ORRERY, Orrery);

/** What the Empire sleeps in, on its frontier ships (its sprite is with the Ninth Noon's: make_frontier_lizard_icons.py) */
export const NEST = "/obj/structure/bed/lizard_nest";
defineType(NEST, "/obj/structure/bed", { name: "sleeping nest", desc: "A bronze bowl as wide as you are tall with your tail round you, padded with hides and warmed from under.", icon: "icons/vm/space/fr_lizard", iconState: "nest_hide", anchored: true });

// ---- her own furniture ----
const furnish = (path: string, iconState: string, name: string, desc: string, more: Record<string, unknown> = {}) => {
  defineType(path, "/obj/structure", { name, desc, icon: SCOUT_ICONS, iconState, anchored: true, density: true, ...more });
  return path;
};
/** Her sails, horns and tail: deck in the open, a tile of the picture each */
const RIG = "/turf/open/floor/plating/airless/sail";
defineType(RIG, "/turf/open/floor/plating/airless", { name: "sail", desc: "Green cloth sewn in arcs on a bronze rib. It drinks starlight, a little, and frightens things, a lot.", icon: SCOUT_ICONS, iconState: "rig_32_6" });
/** Sand over a laid floor, where a beach's would show the pipes under it */
const SAND = "/turf/open/floor/plasteel/pen_sand";
defineType(SAND, "/turf/open/floor/plasteel", { name: "scratched sand", desc: "Swept out of the den whenever the den gets a fresh lot. The hens approve. The goat has eaten some.", icon: "icons/misc/beach", iconState: "sand", iconRegularFloor: "sand" });
const SKY = "/obj/effect/turf_decal/runner_sky";
defineType(SKY, "/obj/effect/turf_decal", { name: "the Runner", icon: SCOUT_ICONS, iconState: "sky_4" });
const TRACK = "/obj/effect/turf_decal/hunt_track";
defineType(TRACK, "/obj/effect/turf_decal", { name: "painted tracks", icon: SCOUT_ICONS, iconState: "track_gold" });
defineType(`${TRACK}/home`, TRACK, { iconState: "track_red" });
const HIDE_FRAME = furnish("/obj/structure/hide_frame", "hide_frame", "stretching frame", "A hide laced into poles, drum-tight. The next one is always too big for it.");
const HOIST = furnish("/obj/structure/game_hoist", "hoist", "game hoist", "A block, a chain and a hook. The brass plate gives a safe load. Somebody has scratched a goliath next to the number.");
const MEAT = "/obj/structure/game_meat";
defineType(MEAT, "/obj/structure", { name: "hanging game", desc: "Four sides of something, going dark. It is ready when the cook says it is, and the cook hasn't.", icon: "icons/vm/space/fr_lizard", iconState: "drying_meat", anchored: true, density: true });

/** A bare plaque on the wall: whatever a hunter hangs on it stays there with their name under it */
const PLAQUE = "/obj/structure/trophy_plaque";
defineType(PLAQUE, "/obj/structure", { name: "bare plaque", desc: "Two hooks and a brass plate with nothing on it. It has been polished anyway.", icon: SCOUT_ICONS, iconState: "plaque", anchored: true, density: false, layer: 3.4 });
class TrophyPlaque extends Structure {
  override type = PLAQUE;
  /** What hangs on it from the start, and what its plate says */
  hung = "";
  plate = "";
  private trophy: Item | null = null;
  override initialize() {
    super.initialize();
    if (this.hung) this.hang(world.spawn<Item>(this.hung, this), this.plate);
  }
  private hang(item: Item, plate: string) {
    this.trophy = item;
    this.plate = plate;
    this.name = `mounted ${item.name}`;
    this.desc = item.desc;
    this.updateIcon();
  }
  override buildOverlays() {
    const T = this.trophy;
    return T ? [{ icon: T.icon, state: T.iconState, color: T.color ?? undefined, layer: 0.1, py: 2 }] : [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.trophy ? `The plate reads: <i>${e(this.plate)}</i>` : "<span class='notice'>Something worth keeping could be hung on it.</span>");
    return l;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (user.intent === Intent.Harm) return super.attackBy(item, user, params);
    if (this.trophy) return user.toChat(`<span class='warning'>${e(this.trophy.name)} already hangs there. Take it down first, if you think yours is better.</span>`), true;
    if (!user.transferItemTo(item, this)) return true;
    const S = sectorOfLevel(this.z);
    this.hang(item, `Brought home by ${user.name}${S ? `, at ${S.name}` : ""}.`);
    this.playSound("sound/items/deconstruct.ogg", 40, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} hangs ${e(item.name)} on the wall.</span>`, `<span class='notice'>You hang ${e(item.name)}, and step back to see if it's straight.</span>`);
    return true;
  }
  override attackHand(user: Mob): boolean {
    const T = this.trophy;
    if (!T) return super.attackHand(user);
    this.trophy = null;
    this.name = "bare plaque";
    this.desc = "Two hooks and a brass plate. There is a pale patch where something hung.";
    this.updateIcon();
    T.forceMove(this.getTurf());
    user.putInHands(T);
    user.toChat(`<span class='notice'>You take ${e(T.name)} down.</span>`);
    return true;
  }
  override destroy() {
    if (this.trophy && !this.trophy.destroyed) this.trophy.forceMove(this.getTurf());
    this.trophy = null;
    super.destroy();
  }
}
registerType(PLAQUE, TrophyPlaque);

/** A hunter's stall: a rack with a name on it. An empty hand takes down and puts on what is laid out there */
const STALL = "/obj/structure/rack/hunters_stall";
defineType(STALL, "/obj/structure/rack", { name: "hunter's stall", desc: "Green cloth, four pegs and a shelf. What a hunter needs, in the order they need it.", icon: SCOUT_ICONS, iconState: "stall", maxIntegrity: 80 });
class HunterStall extends Rack {
  override type = STALL;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>An empty hand kits you out with whatever is laid out on it.</span>");
    return l;
  }
  override attackHand(user: Mob): boolean {
    if (user.intent !== Intent.Help) return super.attackHand(user);
    void this.kitOut(user);
    return true;
  }
  private kit(): Item[] {
    return [...(this.getTurf()?.contents ?? [])].filter((a): a is Item => a.isType("/obj/item") && !(a as Item).anchored);
  }
  private async kitOut(user: Mob) {
    if (!this.kit().length) return user.toChat("<span class='warning'>The stall is empty. Somebody has gone out, or somebody has not tidied up.</span>");
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts kitting up at ${e(this.name)}.</span>`, "<span class='notice'>You start kitting up...</span>");
    if (!(await user.doAfter(15, this))) return;
    let worn = 0;
    // What can be worn goes on, the pack before anything else that would hang there; the rest goes in the hands
    const packs = (I: Item) => (I.isType("/obj/item/storage/backpack") ? 0 : 1);
    for (const I of this.kit().sort((a, b) => packs(a) - packs(b))) if ((user as Mob & { equipToAppropriateSlot?(i: Item): boolean }).equipToAppropriateSlot?.(I)) worn++;
    for (const I of this.kit().sort((a, b) => b.wClass - a.wClass)) if (user.putInHands(I, false)) worn++;
    const left = this.kit().length;
    user.toChat(worn ? `<span class='notice'>You're kitted out.${left ? " There was more than you had room for." : ""}</span>` : "<span class='warning'>You're wearing too much already.</span>");
  }
}
registerType(STALL, HunterStall);
/** The pack on every stall: enough for a world nobody has stood on, a standard, and what its owner is there to do */
const PACK = "/obj/item/storage/backpack/explorer/hunters";
const PACKED = { "/obj/item/storage/box/survival": 1, "/obj/item/flashlight/lantern": 1, "/obj/item/reagent_containers/hypospray/medipen": 1, "/obj/item/reagent_containers/food/snacks/sosjerky": 1, "/obj/item/claim_flag/lizard": 1 };
defineType(PACK, "/obj/item/storage/backpack/explorer", { name: "hunter's pack", desc: "Packed by whoever had the last watch: a light, a needle for a bad moment, lunch, a standard, and one thing nobody else remembered.", startingContents: PACKED });
const packFor = (who: string, more: Record<string, number>) => {
  const type = `${PACK}/${who}`;
  defineType(type, PACK, { startingContents: { ...PACKED, ...more } });
  return type;
};
const PACKS = {
  first: packFor("first", { "/obj/item/flashlight/flare": 1, "/obj/item/kitchen/knife/combat/bone": 1 }),
  thrower: packFor("thrower", { "/obj/item/restraints/legcuffs/bola": 2 }),
  reader: packFor("reader", { "/obj/item/camera": 1, "/obj/item/gps": 1 }),
  forge: packFor("forge", { "/obj/item/flashlight/flare": 2, "/obj/item/storage/bag/ore": 1 }),
  mender: packFor("mender", { "/obj/item/healthanalyzer": 1, "/obj/item/stack/medical/gauze": 1 }),
  cook: packFor("cook", { "/obj/item/storage/bag/plants": 1, "/obj/item/ammo_casing/caseless/crossbow": 3 }),
};

/** The flensing stage: three tiles by three of planking over a drain. A blade put to it takes apart a dead beast that
 *  lies on it, whatever the hunter's intent, and wastes less of it than a knife in the field does */
const STAGE = "/obj/structure/flensing_stage";
defineType(STAGE, "/obj/structure", { name: "flensing stage", desc: "Scrubbed planks that slope to a drain, with bone cleats to make a line fast to. Drag a kill onto it and put a blade to the planks.", icon: SCOUT_ICONS, iconState: "stage_4", anchored: true, density: false, layer: 2.45, maxIntegrity: 400 });
class FlensingStage extends Structure {
  override type = STAGE;
  private busy = false;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!item.sharpness) return super.attackBy(item, user, params);
    const T = this.getTurf();
    if (!T) return true;
    const kill = [...world.turfsInRange(T, 2)].filter((t) => t.contents.some((a) => a instanceof FlensingStage)).flatMap((t) => [...t.contents]).find((a): a is Living => a instanceof Living && a.stat === Stat.Dead && !!(a.butcherResults || a.guaranteedButcherResults));
    if (!kill) return user.toChat("<span class='warning'>There is nothing on the stage to flense.</span>"), true;
    if (!this.busy) void this.flense(kill, user);
    return true;
  }
  private async flense(kill: Living, user: Mob) {
    this.busy = true;
    try {
      user.visibleMessage(`<span class='notice'>${e(user.name)} makes the first cut in ${e(kill.name)}.</span>`, `<span class='notice'>You make the first cut in ${e(kill.name)}...</span>`);
      kill.playSound("sound/weapons/slice.ogg", 50, true, -1);
      if (!(await user.doAfter(60, this)) || kill.destroyed || !kill.getTurf()?.contents.some((a) => a instanceof FlensingStage)) return;
      new Butchering(60, 140).butcher(user, kill);
    } finally {
      this.busy = false;
    }
  }
}
registerType(STAGE, FlensingStage);

/** The den's basking pit, five tiles by three */
const PIT = "/obj/structure/basking_pit";
defineType(PIT, "/obj/structure", { name: "basking pit", desc: "Hot sand in a kerb of flat stones, raked every watch into rings by whoever can't sleep. The pipes from the reactor run under it, and nobody has ever asked the forge-hand to move them.", icon: SCOUT_ICONS, iconState: "pit_7", anchored: true, density: false, layer: 2.45, maxIntegrity: 400 });
const smithy = (path: string, iconState: string, name: string, desc: string, more: Record<string, unknown> = {}) => furnish(path, iconState, name, desc, { icon: "icons/vm/space/fr_lizard", ...more });
const COALS = smithy("/obj/structure/cutter_forge", "forge_fire", "small forge", "Coals in a stone bed, fed off the reactor's warm side. Big enough for a spearhead, or for a hinge, if the hinge is patient.", { lightRange: 3, lightPower: 0.9, lightColor: "#FF8A3C" });
const ANVIL = smithy("/obj/structure/cutter_anvil", "anvil", "travelling anvil", "Half the size of the Galleon's and carried off to every world she has landed on, because once, on one, it would have been useful.");
const QUENCH = smithy("/obj/structure/cutter_quench", "quench", "quenching trough", "Water with oil on top. The cook has asked for it back twice.");

/** The tanning tub: scraped hides go in and wet leather comes out, for the drying racks */
const TUB = furnish("/obj/structure/tanning_tub", "tan_tub", "tanning tub", "Bark, brine and something the bone-mender supplies and won't discuss. Scraped hides go in. Wet leather comes out, and then goes on a drying rack.");
class TanningTub extends Structure {
  override type = TUB;
  private soaking = 0;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.isType("/obj/item/stack/sheet/animalhide")) return user.toChat("<span class='warning'>It has to be scraped first. Put a knife to it.</span>"), true;
    if (!item.isType("/obj/item/stack/sheet/hairlesshide")) return super.attackBy(item, user, params);
    if (this.soaking) return user.toChat("<span class='warning'>There is one in there already.</span>"), true;
    this.soaking = (item as Item & { amount: number }).amount;
    item.qdel();
    this.iconState = "tan_tub_full";
    this.updateIcon();
    this.playSound("sound/effects/slosh.ogg", 40, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} works a hide down into ${e(this.name)}.</span>`, "<span class='notice'>You work the hide down into the tub, and try not to breathe in.</span>");
    this.addTimer(() => this.lift(), 200);
    return true;
  }
  private lift() {
    const T = this.getTurf();
    if (this.soaking && T) newStack("/obj/item/stack/sheet/wetleather", T, this.soaking);
    this.soaking = 0;
    this.iconState = "tan_tub";
    this.updateIcon();
    this.visibleMessage("<span class='notice'>The hide floats up. It's ready for the racks.</span>");
  }
}
registerType(TUB, TanningTub);

/** The long fire: three tiles end to end. Raw food held over it is cooked */
const FIRE = furnish("/obj/structure/long_fire", "fire_1", "long fire", "A trench of coals in a kerb of stones, one from each world she has set down on. Hold meat over it. Tell the story while it cooks.", { lightRange: 4, lightPower: 1, lightColor: "#FFA850" });
class LongFire extends Structure {
  override type = FIRE;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!item.isType("/obj/item/reagent_containers/food/snacks")) return super.attackBy(item, user, params);
    if (!(item as Item & { cookedType?: unknown }).cookedType) return user.toChat(`<span class='warning'>The fire has nothing to teach ${e(item.name)}.</span>`), true;
    void this.roast(item, user);
    return true;
  }
  private async roast(item: Item, user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} holds ${e(item.name)} over the fire.</span>`, `<span class='notice'>You hold ${e(item.name)} over the fire...</span>`);
    this.playSound("sound/effects/comfyfire.ogg", 40, true);
    if (!(await user.doAfter(40, this)) || item.destroyed || user.getActiveHeld() !== item) return;
    const done = item.microwaveAct(null);
    if (done) user.putInHands(done);
    user.toChat("<span class='notice'>It's done. It was done a little while ago, on one side.</span>");
  }
  override attackHand(user: Mob): boolean {
    user.visibleMessage(`<span class='notice'>${e(user.name)} holds their hands out to the fire.</span>`, "<span class='notice'>You warm your hands. The coals settle, and settle again.</span>");
    return true;
  }
}
registerType(FIRE, LongFire);
const SPIT = furnish("/obj/structure/fire_spit", "spit", "spit", "A haunch on an iron. It belongs to whoever turned it last.", { density: false, layer: 3.1, mouseOpacity: 0 });

/** The sweat-lodge's stones: water on them, and everybody in with them breathes easier */
const STONES = furnish("/obj/structure/sweat_stones", "sweat_stones", "sweat stones", "River stones from the first world in a bronze cradle, red underneath. The ladle is for water. It is <b>only</b> for water. There was an incident.", { lightRange: 2, lightPower: 0.6, lightColor: "#FF9A4A" });
class SweatStones extends Structure {
  override type = STONES;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rested) return user.toChat("<span class='notice'>The stones are still spitting. Sit down and sweat.</span>"), true;
    this.rested = world.time + 300;
    this.playSound("sound/items/welder2.ogg", 40, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} ladles water over the stones.</span>`, "<span class='notice'>You ladle water over the stones, and the room goes away.</span>");
    steamSpread(5, false, this).start();
    for (const L of world.mobsInView(this.getTurf()!, 1)) {
      if (!(L instanceof Living) || L.stat === Stat.Dead) continue;
      L.adjustStaminaLoss(-40);
      L.adjustToxLoss(-3);
      addMoodEvent(L, "shower", "/datum/mood_event/nice_shower");
      L.toChat("<span class='notice'>The heat gets in behind your eyes and lets go of things you had been holding.</span>");
    }
    return true;
  }
}
registerType(STONES, SweatStones);

/** The long glass: which worlds are nearest, which way, and whose they are */
const GLASS = furnish("/obj/structure/long_glass", "long_glass", "long glass", "Three draws of brass and a lens the size of a hand. The dish sees farther. The dish has to be asked the right question.");
const COMPASS = ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"];
class LongGlass extends Structure {
  override type = GLASS;
  private busy = false;
  override attackHand(user: Mob): boolean {
    if (!this.busy) void this.sight(user);
    return true;
  }
  private async sight(user: Mob) {
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} puts an eye to ${e(this.name)}.</span>`, "<span class='notice'>You put an eye to the glass and swing it slowly round...</span>");
    const still = await user.doAfter(40, this);
    this.busy = false;
    if (!still) return;
    const S = shipOf(containingShuttle(this));
    const from = S && inSpace(S) ? S : sectorOfLevel(this.z);
    if (!from) return user.toChat("<span class='warning'>Nothing but glare.</span>");
    const seen = [...sectors.values()].filter((s) => s.kind === "planet" && s !== from).map((s) => ({ s, d: Math.hypot(s.x - from.x, s.y - from.y) })).sort((a, b) => a.d - b.d).slice(0, 4);
    const lines = seen.map(({ s, d }) => {
      if (d < 0.7) return `Under the keel: <b>${known(s) ? e(s.name) : "a world with no name on the chart"}</b>.`;
      const way = COMPASS[Math.round((Math.atan2(s.y - from.y, s.x - from.x) / Math.PI) * 4 + 8) % 8];
      const far = `${Math.round(d)} sector${Math.round(d) === 1 ? "" : "s"} ${way}`;
      if (!known(s)) return `A light, ${far}, that isn't on the chart.`;
      const top = [...claims(s)].sort((a, b) => b[1] - a[1])[0];
      const side = top ? SIDES.find((x) => x.id === top[0]) : null;
      return `<b>${e(s.name)}</b>, ${far}. ${side ? `Most of the flags on it are ${side.id === "lizard" ? "ours" : `those of ${e(side.name)}`}.` : "No flags."}`;
    });
    user.toChat(lines.length ? `<span class='notice'>${lines.join("<br>")}</span>` : "<span class='notice'>Stars. A great many of them.</span>");
  }
}
registerType(GLASS, LongGlass);
const SHELF = "/obj/structure/rack/sample_shelf";
defineType(SHELF, "/obj/structure/rack", { name: "sample shelf", desc: "Jars, boxes, one claw and an egg, each with a label. The labels say where, when, and <i>do not lick</i>.", icon: SCOUT_ICONS, iconState: "sample_shelf", maxIntegrity: 80 });

const BRONZE = "/turf/open/floor/bronze";
const DARK = "/turf/open/floor/plasteel/dark";
const STEEL = "/turf/open/floor/plasteel";
const PLATING = "/turf/open/floor/plating";
const WOOD = "/turf/open/floor/wood";
const POD = "/turf/open/floor/pod/dark";

// ---- the drawing ----
/** Her hull, and her sails (*) where the picture of them falls: the script that paints them reads this */
const PLAN = [
  "**..........**.#GGG#.**..........**", // 0
  ".****........*##nnn##*........****.", // 1
  ".******......#GbbbbbG#......******.", // 2
  ".*******....#GbbbbbbbG#....*******.", // 3
  ".*******....GbbbbbbbbbG....*******.", // 4
  ".*******#G#G%bbbbbbbbb%#GG#*******.", // 5
  "********#ggg%bbbbbbbbb%sss#********", // 6
  "********Gggg%%%%%1%%%%%sssG********", // 7
  "********#ggg2lllllllll3sss#********", // 8
  ".****#GG#%%%%lllllllll%%%%##GG#***.", // 9
  ".***#ooooooo%lllllllll%kkkkkkk#***.", // 10
  "***Goooooooo4lllllllll5kkkkkkkkG***", // 11
  "***Goooooooo%lllllllll%kkkkkqqqG***", // 12
  ".**#oooooooo%%%%AAA%%%%kkkkkqqq#**.", // 13
  "..*##########rrrrrrrrr##########*..", // 14
  "...###ffffff%rrrrrrrrr###..........", // 15
  "...<xIffffffXrrrrrrrrrYxO..........", // 16
  "...###ffffff%rrrrrrrrr###..........", // 17
  "..####6###7##rrrrrrrrr###########..", // 18
  ".*#tttt%mmmm%%%%CCC%%%%ddddddddd#*.", // 19
  ".*Gtttt%mmmm%hhhhhhhhh%dddddddddG*.", // 20
  "**#tttt%mmmm8hhhhhhhhh9dddddd%L%#**", // 21
  "**Gtttt%mmmm%hhhhhhhhh%dddddd%wwG**", // 22
  "**#tttt%mmmm%hhhhhhhhh%dddddd%ww#**", // 23
  "**####%%%%%%%%%%%0%%%%%%%%%%%%###**", // 24
  "****#eeeee%ppppppppppppp%eeeee#****", // 25
  "****GeeeeeEpppppppppppppFeeeeeG****", // 26
  "****#eeeee%ppppppppppppp%eeeee#****", // 27
  "**.*##HH#####GGGGGGGGG#####HH##*.**", // 28
  "*.....TT.......*****.......TT.....*", // 29
];
const COLS = PLAN[0].length;
const ROWS = PLAN.length;
const blank = () => Array.from({ length: ROWS }, () => new Array<string>(COLS).fill(" "));
/** A layer that is blank but for one room, its top left corner at a column and row */
const room = (c: number, r: number, ...lines: string[]): string[] => {
  const g = blank();
  lines.forEach((line, i) => [...line].forEach((ch, j) => (g[r + i][c + j] = ch)));
  return g.map((row) => row.join(""));
};
/** A layer given by its tiles: each character, and the "column,row" of every place it goes */
const spots = (where: Record<string, string>): string[] => {
  const g = blank();
  for (const [ch, list] of Object.entries(where))
    for (const place of list.split(" ").filter(Boolean)) {
      const [c, r] = place.split(",").map(Number);
      if (g[r][c] !== " ") throw new Error(`${NAME}: '${ch}' and '${g[r][c]}' are both at ${place}`);
      g[r][c] = ch;
    }
  return g.map((row) => row.join(""));
};
/** A layer drawn by its lines: pipes and cables */
class Lines {
  private g = blank();
  h(c0: number, c1: number, r: number): this {
    for (let c = c0; c <= c1; c++) this.g[r][c] = "-";
    return this;
  }
  v(c: number, r0: number, r1: number): this {
    for (let r = r0; r <= r1; r++) this.g[r][c] = "-";
    return this;
  }
  end(ch: string, ...places: [number, number][]): this {
    for (const [c, r] of places) this.g[r][c] = ch;
    return this;
  }
  rows(): string[] {
    return this.g.map((row) => row.join(""));
  }
}

/** The ship, for whichever game is on: `fr` picks between the frontier's fittings and the station game's */
export function lizardScout(): MapJson {
  const F = isFrontier();
  const fr = <X, Y>(frontier: X, station: Y) => (F ? frontier : station);
  const A = shipAccess("lizard");
  const D = Draft.ship(NAME, PLAN);
  const AIRLOCK = "/obj/machinery/door/airlock";
  const floor = (turf: string, area: string, ...objs: Obj[]): Legend => ({ turf, area, objs });
  const door = (name: string, area: string, access: number, type = HATCH) => floor(DARK, area, o(type, fr({ name, reqAccess: [access] }, { name })), "/obj/machinery/door/firedoor");
  const lock = (name: string, dir: number) => floor(PLATING, K.hall, o(`${AIRLOCK}/external`, fr({ name, reqAccess: [A.crew] }, { name })), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir }));
  D.lay({
    "#": { turf: HULL, area: AREA },
    "%": { turf: BULKHEAD, area: AREA },
    G: floor(PLATING, AREA, PORT_SPAWNER),
    "*": { turf: RIG, area: K.sails },
    n: floor(BRONZE, K.bridge),
    b: floor(DARK, K.bridge),
    g: floor(DARK, K.hall),
    s: floor("/turf/open/floor/carpet", K.hall),
    l: floor(WOOD, K.hall),
    r: floor(POD, K.hall),
    o: floor("/turf/open/floor/carpet/black", K.glass),
    k: floor("/turf/open/floor/plasteel/cafeteria", K.galley),
    q: floor(SAND, K.galley),
    f: floor(DARK, K.tan),
    t: floor("/turf/open/floor/plasteel/grimy", K.tan),
    m: floor("/turf/open/floor/plasteel/white", K.menders),
    d: floor(WOOD, K.den),
    w: floor(WOOD, K.den),
    h: floor(STEEL, K.hold),
    p: floor(DARK, K.forge),
    e: floor(PLATING, K.forge),
    A: floor(BRONZE, K.hall, "/obj/machinery/door/firedoor"),
    C: floor(BRONZE, K.hold, "/obj/machinery/door/firedoor"),
    1: door("The Brow", K.bridge, A.crew, `${AIRLOCK}/command/glass`),
    2: door("Sharp Word", K.hall, A.crew, `${AIRLOCK}/security/glass`),
    3: door("Shrine of the Sun", K.hall, A.crew),
    4: door("Star-Reader's Glass", K.glass, A.crew, `${AIRLOCK}/glass`),
    5: door("The Pot", K.galley, A.crew, `${AIRLOCK}/glass`),
    6: door("Tan-Room", K.tan, A.crew),
    7: door("Bone-Mender", K.menders, A.crew, `${AIRLOCK}/medical/glass`),
    8: door("Bone-Mender", K.menders, A.crew, `${AIRLOCK}/medical/glass`),
    9: door("The Den", K.den, A.crew),
    0: door("Forge", K.forge, A.crew, `${AIRLOCK}/engineering/glass`),
    E: door("Port Engine", K.forge, A.crew, `${AIRLOCK}/engineering`),
    F: door("Starboard Engine", K.forge, A.crew, `${AIRLOCK}/engineering`),
    L: floor(WOOD, K.den, o("/obj/structure/curtain", { name: "hide curtain", desc: "A goliath's belly-hide on rings. It keeps the steam in and the forge-hand's opinions out.", color: "#a8794a", alpha: 255 })),
    X: floor(DARK, K.tan, o("/obj/structure/plasticflaps", { name: "hide flaps", desc: "Strips of old hide. You push a kill through them with your shoulder, and wash your shoulder.", color: "#b98a5c" }), "/obj/machinery/door/firedoor"),
    // The kill comes in to port and the hunters go out to starboard, which is where she docks
    "<": lock("game door", EAST),
    x: floor(PLATING, K.hall),
    I: lock("game door, inner", WEST),
    Y: lock("inner lock", EAST),
    O: floor(PLATING, K.hall, o(`${AIRLOCK}/external`, fr({ name: "landing ramp", reqAccess: [A.crew] }, { name: "landing ramp" })), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: WEST }), o("/obj/docking_port/mobile", { ...PORT, id: "lizard_scout", name: NAME })),
    H: floor(PLATING, K.forge, "/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })),
    T: floor("/turf/open/floor/plating/airless", K.forge, "/obj/structure/shuttle/engine/propulsion/burst"),
  });
  D.each(PLAN, (ch, x, y, c, r) => {
    if (ch === "*") D.g.setTurf(x, y, RIG, { iconState: `rig_${c}_${r}` });
  });

  // ================= the paint on her decks =================
  D.trim("b", "yellow").trim("g", "red").trim("o", "blue").trim("k", "green").trim("f", "red").trim("m", "blue").trim("h", "brown").trim("p", "yellow").trim("r", "yellow");
  // Bronze from the bridge door to the forge's, round the fire and through the Run
  D.lay({ b: { turf: BRONZE } }, room(15, 2, " b b ", " bbb ", "  b  ", "  b  ", "  b  "), "the bridge's floor");
  D.lay({ b: { turf: BRONZE } }, room(16, 8, "bbb", "bbb", "bbb", "bbb", "bbb"), "the fire's floor");
  D.lay({ b: { turf: BRONZE } }, room(13, 14, "   bbb   ", "   bbb   ", "bbbbbbbbb", "   bbb   ", "   bbb   "), "the Run's floor");
  D.lay({ e: { turf: "/turf/open/floor/engine" } }, room(14, 26, "eeeeeee", "eeeeeee"), "the reactor's floor");
  for (let i = 0; i < 9; i++) D.put(6 + (i % 3), 11 + Math.floor(i / 3), o(SKY, { iconState: `sky_${i}` }));
  for (let i = 0; i < 9; i++) D.put(7 + (i % 3), 15 + Math.floor(i / 3), o(STAGE, { iconState: `stage_${i}` }));
  for (let i = 0; i < 15; i++) D.put(24 + (i % 5), 20 + Math.floor(i / 5), o(PIT, { iconState: `pit_${i}` }));
  // Gold tracks from the stalls out to the ramp, red ones from the game door in
  D.decal("t", spots({ t: "19,16 20,16 21,16" }), TRACK, { dir: EAST });
  D.decal("t", spots({ t: "17,13 17,14 17,15" }), TRACK, { dir: SOUTH });
  D.decal("t", spots({ t: "6,16 11,16 13,16 14,16" }), `${TRACK}/home`, { dir: EAST });
  D.decal("t", spots({ t: "17,17 17,18 17,20" }), `${TRACK}/home`, { dir: SOUTH });

  // ================= what stands in her =================
  const table = "/obj/structure/table/reinforced";
  const bronze = "/obj/structure/table/bronze";
  const wood = "/obj/structure/table/wood";
  const rack = "/obj/structure/rack";
  const crate = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate", { name }), ...objs];
  const chest = (name: string, ...objs: Obj[]): Obj[] => [named("/obj/structure/closet/crate/wooden", name), ...objs];
  const seat = (dir: number, name: string, desc?: string) => o("/obj/structure/chair/bronze", desc ? { dir, name, desc } : { dir, name });
  const stool = named("/obj/structure/chair/stool", "carved stool");
  const pike = named("/obj/structure/headpike/bone", "trophy pike", "A skull on a spear of bone. The scouts do not say what it was, only where they killed it.");
  const cactus = named("/obj/structure/flora/ash/cacti", "potted cactus", "Somebody brought it from home. It is doing better than the crew.");
  const flag = "/obj/item/claim_flag/lizard";
  const put = (legend: Record<string, Mark>, c: number, r: number, what: string, ...lines: string[]) => D.lay(legend, room(c, r, ...lines), what);

  // ---- the Brow: the lookout in her snout, the helm under it, and a station at each eye ----
  put(
    {
      g: GLASS,
      b: [bronze, at("/obj/item/twohanded/binoculars", -4, 4), at("/obj/item/camera", 6, -2), "/obj/item/camera_film"],
      i: named("/obj/structure/chair/stool", "lookout's stool", "Worn to the shape of somebody patient."),
      H: o(HELM, { dir: SOUTH }),
      P: seat(NORTH, "the Far-Seer's seat", "Cast bronze, with a notch cut in its back for a tail. Whoever sits in it flies the ship."),
      S: fr<Obj | Obj[], Obj[]>(o(FR.SENSORS, { dir: SOUTH }), [bronze, at("/obj/item/gps", -6, 2), at("/obj/item/radio", 6, 4, { name: "ship's radio" })]),
      T: fr<Obj | Obj[], Obj[]>(o(FR.TACTICAL, { dir: SOUTH }), [bronze, "/obj/item/camera_film", at("/obj/item/flashlight/lamp/green", -4, 6)]),
      3: seat(NORTH, "port watch seat"),
      4: seat(NORTH, "starboard watch seat"),
      E: fr<Obj, Obj>(o(FR.ENGINEERING, { dir: EAST }), "/obj/item/twohanded/required/kirbyplants/random"),
      C: o("/obj/machinery/computer/crew", { dir: WEST, name: "hunting party monitor" }),
      R: fr<Obj, Obj>(FR.SIGNAL_RACK, named("/obj/structure/closet/cabinet", "cloak press")),
      A: fr<Obj, Obj>(FR.SENSOR_ARRAY, BRAZIER),
      O: ORRERY,
      W: fr<Obj, Obj>(FR.WAR_TABLE, DRUM),
      "-": BRAZIER,
      c: cactus,
      l: [bronze, "/obj/machinery/recharger", at("/obj/item/gun/energy/laser", 0, 8, { name: "the Far-Seer's laser", desc: "The ship's one energy weapon, kept on the bridge. Its grip is wrapped in hide." })],
      r: [bronze, at("/obj/item/paper_bin", -6, 4), at("/obj/item/pen", 7, -6), paper("watch log", fr(
        "<b>First watch.</b> The Lantern. Everything out here is the colour of late afternoon.<br><b>Second watch.</b> Four crews on the open channel, all being polite. Somebody is going to be hurt.<br><b>Third watch.</b> The Galleon beats her drum at noon and we beat ours back. We are not in step. We have never been in step.<br><b>Fourth watch.</b> Sleeps-In-Sun says the desert world hums. I said the heater hums. He says it is not the heater.",
        "<b>First watch.</b> Nothing. Stars.<br><b>Second watch.</b> The warm-bloods' station talks all day on every band and says nothing.<br><b>Third watch.</b> A very large ship came out of the dark near one of the uncharted worlds and stopped. No engines burning. Old. It has not hailed anyone.<br><b>Fourth watch.</b> Sleeps-In-Sun says the desert world hums. I told him the heater hums. He says it is not the heater."))],
      v: [bronze, paper("orders of the Voice-of-Fleets", fr(
        "<center><b>BY THE WILL OF THE EMPIRE</b></center><br>To the <i>Sees-Far-Horizons</i>, from the <i>Ninth Noon</i>:<br><br>1. You are quicker than we are. Go first.<br>2. Look at a world before you stand on it, and stand on it before you say it is ours.<br>3. Plant the standard in the steel stone. The steel stone is chest high and is not ours. Do not carve anything on it.<br>4. You have one gun. It is for telling others that you are leaving.<br><br>Bring back something for the wall.",
        "<center><b>BY THE WILL OF THE EMPIRE</b></center><br>To the three of the <i>Sees-Far-Horizons</i>:<br><br>1. Chart the worlds of this sector and plant the standard on every one you can stand on.<br>2. Learn the strength of the Nanotrasen station: its ships, its guns, how many it holds. Do not let them count you.<br>3. The ship drinks plasma. There is a world here that is made of it. Find it before you need it.<br>4. You are scouts, not raiders. If the warm-bloods attack, show them why they should not have. Otherwise, leave them their pride.<br><br>A standard pulled down is an insult to the Empire. Answer it as you see fit.")), at("/obj/item/stamp", 8, 6, { name: "seal of the Voice-of-Fleets" })],
    },
    13, 1, "the bridge",
    "   bgi   ",
    "  S H T  ",
    " E3 P 4C ",
    "R       A",
    "  O   W  ",
    "lc-   -vr",
  );

  // ---- the shoulders: a gun in one, the Sun in the other ----
  put(
    fr<Record<string, Mark>, Record<string, Mark>>(
      {
        G: o(`${FR.GUN}/cannon`, { dir: NORTH, name: "Sharp Word", desc: "A breech cannon in the ship's right shoulder, where a cutter was never meant to have one. The deck round it has been strengthened twice, once before it was fired and once after." }),
        s: `${FR.SHELL_RACK}/slug`,
        t: [table, at("/obj/item/clothing/ears/earmuffs", -5, 5), at("/obj/item/extinguisher", 8, -2), paper("how to say it", "Breech open. Slug in. Breech shut. <b>Tail behind the line.</b><br>The bridge says when. You say what.<br><br>More slugs come up from the pads. Carry them one at a time. The last person to carry two is why there is a dent.")],
      },
      {
        G: [named("/obj/structure/closet/crate/secure/weapon", "hunt-master's chest"), "/obj/item/gun/ballistic/automatic/speargun/crossbow", ...many("/obj/item/ammo_casing/caseless/crossbow", 3), "/obj/item/grenade/flashbang", "/obj/item/grenade/smokebomb"],
        s: [rack, at("/obj/item/clothing/head/helmet/roman/legionnaire", 0, 6), at("/obj/item/clothing/head/helmet/roman", -6, -2), at("/obj/item/clothing/head/helmet/roman", 6, -2)],
        t: [table, at("/obj/item/hatchet", -6, 2), at("/obj/item/sharpener", 6, 4), paper("armourer's rule", "A spear is counted out and counted in.<br>The laser stays on the bridge. It is the Far-Seer's, and there is one.<br>Bone armour is mended the night it is torn, not the morning it is needed.<br>Traps are for beasts. If you set one for a warm-blood, do not let me hear of it.")],
      },
    ),
    9, 6, "the gun's shoulder",
    " Gt",
    "   ",
    "s  ",
  );
  put(
    {
      "*": named("/obj/structure/fluff/drake_statue", "the First Drake", "Black stone, wings half open, older than the ship by a long way. From outside, the ship is meant to look like it. From inside, it is meant to look like it has noticed you."),
      S: [named("/obj/structure/table/wood/fancy", "altar of the Sun", "A low altar draped in red. The Empire's sun is worked into the cloth in gold thread: a disc, and a talon across it."), at("/obj/item/candle/infinite", -9, 6), at("/obj/item/candle/infinite", 9, 6), at("/obj/item/reagent_containers/food/drinks/trophy/gold_cup", 0, 2, { name: "offering cup" })],
      K: chest("reliquary", ...many("/obj/item/candle", 4), "/obj/item/storage/box/matches", ...many("/obj/item/clothing/accessory/talisman", 3), "/obj/item/reagent_containers/food/drinks/bottle/lizardwine", paper("the Sun-prayer", "<i>Sun that warmed the first egg,<br>warm the hull that carries us.<br>Where we plant your sign, be seen.<br>Where we fall, be the last thing seen.</i><br><br>Said at every landfall, before the standard goes in. A standard planted without it does not count, whatever the Voice-of-Fleets says.")),
      m: named("/obj/structure/hide_rug", "kneeling hide", "Worn bald in two places, a knee's width apart."),
    },
    23, 6, "the shrine",
    " *K",
    " S ",
    " m ",
  );

  // ---- the hall: a fire, two tables, and the walls ----
  put({ 0: o(FIRE, { iconState: "fire_0" }), 1: [FIRE, SPIT], 2: o(FIRE, { iconState: "fire_2" }) }, 17, 9, "the long fire", "0", "1", "2");
  put(
    {
      s: stool,
      a: [named(wood, "long table"), at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", -6, 6), at("/obj/item/reagent_containers/food/snacks/kebab/tail", 5, -2, { name: "something on a stick", desc: "Nobody aboard will say whose." })],
      b: [named(wood, "long table"), at("/obj/item/toy/cards/deck", -5, 0), at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 7, 8), at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 3, -6)],
      c: [named(wood, "long table"), paper("roll of the wall", "<b>The horned one by the bridge:</b> Goes-First, alone, with a spear, in the snow.<br><b>The same:</b> Goes-First, with a spear, and the rest of us with a truck.<br><b>The skull that isn't a skull:</b> do not touch it, it is still thinking.<br><b>The bare ones:</b> are bare. We have been here nine days. The Galleon's hall has forty and most of those were asleep.<br><br>Hang what you kill. Your name goes on the plate by itself. We have stopped asking how."), at("/obj/item/pen", 8, 8)],
      d: [named(wood, "long table"), at("/obj/item/reagent_containers/food/snacks/meat/steak/plain", -3, 0), at("/obj/item/kitchen/fork", 9, 2), at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 5, 9)],
      e: [named(wood, "long table"), at("/obj/item/reagent_containers/food/snacks/soup/stew", 0, 3), at("/obj/item/instrument/harmonica", 8, -7)],
      f: [named(wood, "long table"), at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", -7, 8), at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 0, 9), at("/obj/item/stack/sheet/bone", 5, -4)],
      p: pike,
      D: DRUM,
      j: [named("/obj/structure/displaycase/trophy", "the first kill"), "/obj/item/crusher_trophy/legion_skull"],
      i: ["/obj/structure/table/wood/fancy", at("/obj/item/instrument/recorder", -4, 4), at("/obj/item/instrument/violin", 4, -2)],
      x: chest("hall chest", ...many("/obj/item/candle", 4), "/obj/item/storage/box/matches", "/obj/item/toy/cards/deck", ...many("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 3), "/obj/item/storage/fancy/cigarettes/cigars", "/obj/item/lighter"),
    },
    13, 8, "the hall",
    " p     p ",
    " sa   ds ",
    " sb   es ",
    " sc   fs ",
    "xD     ij",
  );

  // ---- the Run: six stalls by the ramp, suits by the way in ----
  const stall = (name: string, desc: string, pack: string, ...objs: Obj[]): Obj[] => [named(STALL, name, desc), ...objs, at(pack, 3, -5)];
  const spear = at("/obj/item/twohanded/spear", -8, 3);
  put(
    {
      1: stall("Goes-First's stall", "The nearest to the ramp. There was a discussion about it, and then there wasn't.", PACKS.first, spear, at("/obj/item/clothing/suit/armor/bone", 3, 5), at("/obj/item/clothing/head/helmet/roman/legionnaire", 4, 12), at("/obj/item/shield/riot/roman", 11, 3)),
      2: stall("Throws-Twice's stall", "Two of everything that can be thrown.", PACKS.thrower, spear, at("/obj/item/twohanded/spear", -3, 3), at("/obj/item/clothing/suit/armor/bone", 6, 6)),
      3: stall("Reads-the-Wind's stall", "The star-reader's. Everything on it ticks, clicks or has a lens in it.", PACKS.reader, at("/obj/item/twohanded/binoculars", -6, 9), at(fr(FR.FIELD_SCANNER, "/obj/item/analyzer"), 8, 9)),
      4: stall("Carries-the-Fire's stall", "The forge-hand's. The pack is the lightest thing on it.", PACKS.forge, at("/obj/item/pickaxe", -6, 5), at("/obj/item/storage/toolbox/mechanical", 7, 9)),
      5: stall("Mends-the-Bite's stall", "The bone-mender's. Nobody has ever aimed at anyone standing in front of it.", PACKS.mender, at("/obj/item/storage/firstaid/brute", -7, 8), at("/obj/item/storage/firstaid/toxin", 7, 9)),
      6: stall("Stirs-the-Pot's stall", "The cook's. They say it's only for looking at the vegetables.", PACKS.cook, at("/obj/item/gun/ballistic/automatic/speargun/crossbow", 0, 10), at("/obj/item/hatchet", -9, 0)),
      u: "/obj/machinery/suit_storage_unit/standard_unit",
      o: "/obj/structure/tank_dispenser/oxygen",
      m: [rack, ...many("/obj/item/clothing/mask/gas", 3), ...many("/obj/item/clothing/mask/breath", 3), at("/obj/item/tank/jetpack/oxygen", 0, 2)],
      f: "/obj/structure/closet/firecloset",
    },
    13, 14, "the Run",
    "uuu   321",
    "         ",
    "         ",
    "         ",
    "omf   654",
  );

  // ---- the flensing floor and the tan-room ----
  put(
    {
      h: HOIST,
      k: [table, at("/obj/item/kitchen/knife/butcher", -7, 4), at("/obj/item/kitchen/knife/combat/bone", 6, 4), at("/obj/item/hatchet", 0, -4), paper("the flenser's rule", "Shut the outer door before you open the inner one. It isn't only the air. The last one <b>wasn't dead</b>.<br><br>Kill on the planks. Blade to the planks. Hide aft, meat through the flaps, bones where they fall.<br>If it has a name, ask first.")],
      m: MEAT,
      s: "/obj/structure/kitchenspike",
    },
    6, 15, "the flensing floor",
    "h   ks",
    "      ",
    "     m",
  );
  put(
    {
      D: o("/obj/machinery/smartfridge/drying_rack", { name: "drying rack", desc: "For wet leather, strips of meat and the crew's socks, in that order. Tell it when to start." }),
      F: HIDE_FRAME,
      T: TUB,
      w: [table, at("/obj/item/kitchen/knife", -7, 4), at("/obj/item/stack/sheet/sinew", 5, 5), at("/obj/item/stack/sheet/leather", 4, -5), paper("from beast to boot", "1. <b>Scrape it.</b> Knife to the hide, hair on the floor, floor to the hatchling.<br>2. <b>Drown it.</b> In the tub. Twenty breaths. Hold most of them.<br>3. <b>Dry it.</b> On the rack, and set the rack going, it does not know by itself.<br>4. <b>Leather.</b><br><br>A goliath's plates won't tan. Lace them to your armour as they are, or to a cloak with sinew.")],
      c: crate("green hides", ...many("/obj/item/stack/sheet/animalhide/generic", 3), "/obj/item/stack/sheet/animalhide/goliath_hide"),
      l: [rack, at("/obj/item/clothing/suit/hooded/cloak/goliath", -3, 2), at("/obj/item/clothing/gloves/bracer", 6, -4), at("/obj/item/stack/sheet/animalhide/goliath_hide", 5, 6)],
      b: ["/obj/structure/mopbucket", at("/obj/item/mop", 4, 4)],
      W: "/obj/structure/reagent_dispensers/watertank",
    },
    3, 19, "the tan-room",
    "DD  ",
    "F  W",
    "F  T",
    "l   ",
    "cwbT",
  );

  // ---- the bone-mender's ----
  put(
    {
      d: "/obj/machinery/chem_dispenser",
      M: "/obj/machinery/chem_master",
      O: "/obj/structure/table/optable",
      C: o("/obj/machinery/computer/operating", { dir: EAST }),
      S: o("/obj/machinery/sleeper", { dir: EAST }),
      t: [table, at("/obj/item/storage/backpack/duffelbag/med/surgery", 0, 4), at("/obj/item/clothing/mask/surgical", 6, -6)],
      e: [table, at("/obj/item/storage/firstaid/regular", -5, 6), at("/obj/item/storage/firstaid/fire", 5, 4), at("/obj/item/storage/box/beakers", 0, -5), paper("bone-mender's teaching", "Bones first: they are what the rest hangs on.<br>Then blood. <b>Ours is in the cold chest.</b> The warm sort will kill a lizard slowly and the paperwork will do the rest.<br>Burns last. Everyone aboard has some, and is proud of them.<br><br>The good knives are mine. The flenser's are next door. They are <b>not the same knives</b>.")],
      I: "/obj/machinery/iv_drip",
      F: [named("/obj/structure/closet/crate/freezer", "blood, cold-blooded"), ...many("/obj/item/reagent_containers/blood/lizard", 4)],
      r: ["/obj/structure/bed/roller", "/obj/item/bedsheet/medical"],
      L: LAMP,
    },
    8, 19, "the bone-mender's",
    "dM e",
    "S   ",
    "L   ",
    "O  F",
    "CtIr",
  );

  // ---- the hold ----
  put(
    {
      R: fr<Obj, Obj[]>(o(FR.REQUISITIONS, { dir: SOUTH }), [table, at("/obj/item/storage/toolbox/mechanical", 0, 4), at("/obj/item/clipboard", 4, -6)]),
      C: fr<Obj, Obj>(o(FR.CONTRACTS, { dir: SOUTH }), "/obj/structure/closet/emcloset"),
      t: [table, at("/obj/item/clipboard", -6, 4), at("/obj/item/hand_labeler", 6, 6), paper("hold tally", fr(
        "Keep the pads clear. What stands on them when an order lands is under the order.<br><br>Standards: two in the crate and one to a stall. <b>Count them back in.</b><br>Hides sell. Leather sells better. The cook's jerky has not sold.<br>The rover is for the white world. It does not like sand. It likes the purple world less.<br>The goat is not cargo. The goat is <b>staff</b>.",
        "5 standards, and one to a stall. <b>Count them back in.</b><br>Ore boxes: empty. Fill them or explain why not.<br>The rover is for the white world. It does not like sand. It likes the purple world less.<br>The goat is not cargo. The goat is <b>staff</b>."))],
      p: fr<Obj, Obj[]>(FR.CARGO_PAD, ["/obj/effect/turf_decal/bot"]),
      1: crate("crate of imperial standards", ...many(flag, fr(2, 5))),
      2: crate("ship's stores", ...many("/obj/item/storage/box/survival", 3), ...many("/obj/item/flashlight/flare", 3), "/obj/item/gps", "/obj/item/gps", ...many("/obj/item/radio", 3), "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty"),
      3: "/obj/structure/ore_box",
      4: [rack, at("/obj/item/pickaxe", -4, 2), at("/obj/item/pickaxe", 4, 2), "/obj/item/shovel", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", "/obj/item/clothing/glasses/meson"],
      5: [named("/obj/structure/closet/crate/large", "trade goods"), ...many("/obj/item/stack/sheet/animalhide/goliath_hide", 2), "/obj/item/stack/sheet/mineral/gold", "/obj/item/stack/sheet/mineral/silver", ...many("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 3)],
      6: [named("/obj/structure/closet/crate/critter", "snare crate"), ...many("/obj/item/restraints/legcuffs/beartrap", 2), ...many("/obj/item/restraints/legcuffs/bola", 2)],
      7: ["/obj/vehicle/ridden/atv", "/obj/item/key"],
      8: [named("/obj/structure/closet/crate/large", "specimen crate", "Air holes down one side. Something has scratched at the inside of them."), "/obj/item/stack/sheet/bone"],
      w: "/obj/structure/reagent_dispensers/watertank",
      f: "/obj/structure/reagent_dispensers/fueltank",
      b: fr<Obj, Obj>(`${FR.SHELL_RACK}/breacher`, "/obj/structure/closet/firecloset"),
    },
    13, 20, "the hold",
    "RCt   123",
    "   ppp   ",
    "7  ppp  4",
    "586   wfb",
  );

  // ---- the den, and the lodge in its corner ----
  const nest = fr<Obj, Obj>(NEST, o("/obj/effect/mob_spawn/human/lizard_scout", { budgetGroup: LIZARDS }));
  put(
    {
      N: nest,
      M: NEST,
      a: fr<Obj[], Obj[]>([NEST, FR.CREW_ARRIVAL], [NEST]),
      L: LAMP,
      R: RUG,
      c: cactus,
      w: [named("/obj/structure/closet/cabinet", "cloak press"), ...many("/obj/item/clothing/suit/hooded/cloak/goliath", 3), "/obj/item/clothing/under/color/darkgreen", "/obj/item/clothing/shoes/jackboots", "/obj/item/clothing/head/lizard"],
      1: chest("sea chest", ...many("/obj/item/flashlight/lantern", 2), "/obj/item/toy/cards/deck", "/obj/item/reagent_containers/food/drinks/bottle/lizardwine"),
      2: chest("sea chest", "/obj/item/toy/plush/carpplushie", "/obj/item/storage/box/matches", "/obj/item/clothing/accessory/talisman", paper("letter, unsent", "Clutch-mother,<br><br>The ship is small and the Far-Seer snores. We have seen a great many worlds that somebody owns and a few that nobody does yet.<br><br>I have a stall of my own by the ramp, with my name on it, and a plaque by the fire, without. When I have put something on it I will say the prayer properly, the way you taught it, not the way the priests shorten it.<br><br>Keep my place by the sand warm.")),
      t: [named(wood, "low table"), at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 8, 8), at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 0, -4), at("/obj/item/bedsheet/green", -5, 3, { name: "warm towel", desc: "It has been on the stones all morning." })],
      D: "/obj/structure/dresser",
      S: STONES,
      s: named("/obj/structure/chair/stool", "sweating stool", "Low, slatted, and never quite dry."),
      b: ["/obj/structure/reagent_dispensers/watertank", at("/obj/item/reagent_containers/glass/bucket", 6, 6, { name: "ladle bucket" })],
    },
    23, 19, "the den",
    "N1NLN2acw",
    "R      Rt",
    "         ",
    "       sS",
    "aLcaMD sb",
  );

  // ---- the Pot: the cook's end, and the larder on its feet ----
  const pane = (dir: number) => o("/obj/structure/window/reinforced", { dir });
  put(
    {
      f: ["/obj/structure/closet/secure_closet/freezer/meat/open", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 4), ...many("/obj/item/reagent_containers/food/snacks/meat/slab/goliath", 2)],
      F: "/obj/structure/closet/secure_closet/freezer/fridge/open",
      p: "/obj/machinery/processor",
      D: "/obj/machinery/deepfryer",
      w: [table, "/obj/machinery/microwave"],
      c: [table, at("/obj/item/kitchen/knife/butcher", -6, 2), at("/obj/item/kitchen/rollingpin", 5, 4), at("/obj/item/reagent_containers/food/condiment/saltshaker", 9, -6)],
      C: [table, at("/obj/item/reagent_containers/glass/bowl", -5, 4), at("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 7, 6), paper("what's in the Pot", "<b>If it walked in, ask.</b> If it was carried in, it's dinner.<br>Big cuts go on the spit in the hall, where people can see them. Small ones go in the fryer, where they can't.<br>The hens lay when they feel like it. The goat gives milk to people she respects, so take a bucket and an attitude.<br>Goliath wants an hour and a prayer. You have neither. Slice it thin.")],
      m: MEAT,
      k: named("/obj/structure/reagent_dispensers/beerkeg", "homecoming keg", "Not to be opened until everybody who went out has come back. It is opened a lot."),
      h: crate("feed", ...many("/obj/item/reagent_containers/food/snacks/grown/wheat", 5), "/obj/item/reagent_containers/glass/bucket", "/obj/item/storage/bag/plants"),
      s: stool,
      1: [pane(WEST), pane(NORTH), "/mob/living/simple_animal/chicken", "/obj/item/reagent_containers/food/snacks/egg"],
      2: [pane(NORTH), "/mob/living/simple_animal/chicken"],
      3: [o("/obj/machinery/door/window/northleft", { name: "larder pen" }), "/obj/item/reagent_containers/food/snacks/grown/wheat"],
      4: [pane(WEST), o("/mob/living/simple_animal/hostile/retaliate/goat", { name: "Second-in-Command" })],
      5: ["/mob/living/simple_animal/chick"],
      6: [named("/obj/structure/reagent_dispensers/watertank", "larder water")],
    },
    23, 10, "the Pot",
    "fFpDwc ",
    "       h",
    "  Cs 132",
    "mmk  456",
  );

  // ---- the Star-Reader's Glass ----
  put(
    {
      A: fr<Obj, Obj[]>(FR.ASSAY_BENCH, [table, at("/obj/machinery/chem_heater", 0, 4)]),
      j: [SHELF, at("/obj/item/storage/box/beakers", -6, -8), at("/obj/item/reagent_containers/glass/beaker/large", 7, -8)],
      b: crate("sample crate, empty", "/obj/item/storage/bag/plants", "/obj/item/storage/bag/ore", ...many("/obj/item/reagent_containers/glass/beaker", 2)),
      g: named(GLASS, "star-reader's glass", "The other long glass, with a softer lens and a better stool. The lookout and the star-reader each say theirs is the original."),
      i: stool,
      B: "/obj/structure/bookcase/random/reference",
      a: [bronze, at("/obj/item/folder/blue", -5, 2), at(fr(FR.FIELD_SCANNER, "/obj/item/analyzer"), 6, 4), at("/obj/item/pen", 8, -6)],
      d: [bronze, at("/obj/item/flashlight/lamp/green", -8, 8), paper("star-reader's notes", fr(
        "Bring it back whole. If it can't be whole, bring it back labelled. If it can't be labelled, <b>bring back whoever touched it</b>.<br><br>Samples go on the shelf, worst at the bottom. The bench takes one at a time and asks what you think it is. It is not being rhetorical.<br><br>The beast in the floor is the Runner. It is chasing the Lantern, or being chased. I have been under it for a year and it depends on supper.",
        "<b>Sector 9-Gamma, as the long eyes see it.</b><br><br>One station of the warm-bloods' company, with a burning world beside it that they dig in.<br>Four worlds uncharted. The priests want the green one. The quartermaster wants the purple one: it is made of ship fuel.<br><br>Fly to each. Plant the standard. Photograph everything. <i>Come home.</i>"))],
      c: cactus,
      s: seat(SOUTH, "star-reader's seat"),
    },
    4, 10, "the Star-Reader's Glass",
    " g   Ajb",
    "Bi      ",
    "B     s ",
    "c     ad",
  );

  // ---- the forge, and an engine room to each haunch ----
  put(
    {
      R: fr<Obj, Obj>(o(FR.REACTOR, { name: "the Ember", desc: "The cutter's reactor, sealed at the yard and warm to the hand. The Galleon has the Small Noon. The cutter has this, and has never been heard to complain." }), o("/obj/machinery/power/port_gen/pacman", { anchored: true })),
      S: fr<Obj, Obj>(FR.SHIELD_GENERATOR, o("/obj/machinery/power/smes/engineering", { charge: 2e6 })),
      E: fr<Obj, Obj[]>(o(FR.ENGINEERING, { dir: NORTH }), [rack, o("/obj/item/stack/sheet/mineral/uranium", { amount: 10 }), "/obj/item/t_scanner"]),
      s: seat(SOUTH, "forge-hand's seat"),
      a: "/obj/machinery/autolathe",
      t: [table, at("/obj/item/storage/toolbox/electrical", -4, 5), at("/obj/item/multitool", 8, 4), paper("engineer's scratchings", "PORT and STARBOARD drink apart. If one side runs dry the ship still flies, at half the push.<br><br>Wrench the can onto the port. Watch the gauge. When the can is empty, <b>take it to the purple world and fill it from the air</b>: the port keeps the plasma and throws the rest away.<br><br>Lifting off a world costs three times what leaving a dock costs. Count before you land.")],
      l: [named("/obj/structure/closet/crate/engineering", "forge stores"), "/obj/item/storage/belt/utility/full", ...many("/obj/item/clothing/gloves/color/yellow", 1), "/obj/item/clothing/head/welding", "/obj/item/weldingtool/largetank", ...many("/obj/item/stack/cable_coil", 3), "/obj/item/stock_parts/cell/high", "/obj/item/storage/box/lights/mixed"],
      p: [named("/obj/structure/closet/crate/engineering", "bracing"), "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/rods/fifty"],
      x: "/obj/structure/closet/radiation",
      b: [rack, o("/obj/item/stack/sheet/mineral/plasma", { amount: 25 }), at("/obj/item/sharpener", 6, 5), at("/obj/item/tank/internals/plasma/full", -5, 0)],
      o: "/obj/machinery/portable_atmospherics/canister/air",
      u: "/obj/machinery/portable_atmospherics/scrubber",
      v: "/obj/machinery/portable_atmospherics/pump",
      f: COALS,
      A: ANVIL,
      q: QUENCH,
    },
    11, 25, "the forge",
    "ovu a   tlpbx",
    "      s      ",
    "    R E S fAq",
  );
  const engine: Record<string, Mark> = {
    X: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
    c: "/obj/machinery/portable_atmospherics/canister/toxins",
    r: [rack, ...many("/obj/item/tank/internals/plasma/full", 2), "/obj/item/wrench", "/obj/item/analyzer"],
    e: [rack, at("/obj/item/extinguisher", -4, 0), at("/obj/item/extinguisher", 4, 0), "/obj/item/clothing/head/hardhat/red"],
    f: "/obj/structure/reagent_dispensers/fueltank",
    h: "/obj/machinery/space_heater",
    d: crate("spare parts", "/obj/item/stack/rods/fifty", "/obj/item/stack/cable_coil", "/obj/item/electronics/apc", "/obj/item/electronics/airalarm"),
  };
  put(engine, 5, 25, "the port engine room", "rec  ", "     ", "hX  d");
  put(engine, 25, 25, "the starboard engine room", "  cer", "     ", "f  Xh");

  // ================= what hangs on her walls =================
  const sign = (type: string, side?: number, vars?: Record<string, unknown>) => mount(type, "sign", vars, side);
  const fittings = (side: number): Record<string, Mount | Mount[]> => ({
    L: light(side),
    l: bulb(side),
    A: mount("/obj/machinery/airalarm/all_access", "alarm", undefined, side),
    F: mount("/obj/machinery/firealarm", "fire", undefined, side),
    P: mount("/obj/machinery/power/apc", "apc", undefined, side),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet", undefined, side),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }, side),
    B: sign(BANNER, side),
    K: sign(SKULL, side),
    T: sign(PLAQUE, side),
    1: sign(PLAQUE, side, { hung: "/obj/item/crusher_trophy/goliath_tentacle", plate: "Goes-First. The snow was up to here." }),
    2: sign(PLAQUE, side, { hung: "/obj/item/crusher_trophy/watcher_wing", plate: "Reads-the-Wind, who says it flew into the spear." }),
    V: sign("/obj/structure/sign/warning/vacuum/external", side),
    f: sign("/obj/structure/sign/warning/fire", side),
    Z: sign("/obj/structure/sign/warning/electricshock", side),
    R: sign("/obj/structure/sign/warning/radiation", side),
    S: sign("/obj/structure/sign/warning/securearea", side),
    k: mount("/obj/structure/sink/kitchen", "sink", { name: "sink" }, side),
    s: mount("/obj/structure/sink", "sink", undefined, side),
    W: mount("/obj/machinery/vending/wallmed", "mirror", undefined, side),
    m: mount("/obj/structure/mirror", "mirror", undefined, side),
  });
  D.hang(fittings(NORTH), spots({
    L: "15,2 19,2 8,15 5,19 24,19 28,19 14,20 20,20 24,10 8,10 14,25 20,25",
    l: "8,25 26,25",
    A: "7,15 3,19 8,19 25,19 15,20 25,10 11,10 18,25 23,6",
    F: "9,19 27,19 19,20 26,10 15,25",
    P: "13,14 9,15 16,25",
    X: "19,25",
    I: "31,19 21,20 12,25",
    B: "26,19 29,19",
    K: "16,8 18,8 20,14",
    T: "19,8", 1: "15,8",
    f: "5,25 29,25", Z: "13,25", R: "21,25", W: "11,19",
  }), "the fittings on north walls");
  D.hang(fittings(SOUTH), spots({
    L: "14,6 20,6 14,12 20,12 14,18 20,18 5,23 9,23 25,23 15,23 19,23 25,13 6,13 9,13",
    P: "10,13", A: "15,12", F: "19,12 13,18", X: "10,8 14,23 24,13", I: "13,6 21,12 8,13", B: "24,8 11,23", K: "4,23 27,23", k: "27,13", s: "7,17",
  }), "the fittings on south walls");
  D.hang(fittings(WEST), spots({
    P: "13,5 23,13 8,21 23,20 13,22", F: "6,17", l: "9,8", A: "9,6", B: "23,7", T: "13,10 13,12", 2: "13,9", V: "6,15", K: "13,15", X: "13,17", s: "8,20",
  }), "the fittings on west walls");
  D.hang(fittings(EAST), spots({
    F: "11,13 6,20 21,5", A: "21,6", l: "25,8 31,23 11,20", X: "21,17 28,23", T: "21,9 21,10 21,12", V: "21,15", m: "28,22", s: "6,22", S: "11,7",
  }), "the fittings on east walls");

  // ================= the marks on her decks =================
  D.stripes("s", room(16, 21, "sss", "sss"));
  D.stripes("s", spots({ s: "10,6" }), "red");
  D.stripes("s", spots({ s: "4,16 23,16" }));
  D.stripes("s", spots({ s: "6,27 28,27" }));
  D.decal("b", spots({ b: "13,20 14,20 19,20 20,20 21,20 13,23 14,23 15,23 13,22 13,14 14,14 15,14 7,25 27,25" }), "/obj/effect/turf_decal/bot");
  D.decal("d", spots({ d: "22,16" }), "/obj/effect/turf_decal/arrows", { dir: EAST });
  D.decal("d", spots({ d: "9,21 10,21" }), "/obj/effect/turf_decal/delivery/white");

  // ================= her power: the reactor, a trunk up her middle, and a breaker to a deck =================
  D.cables(new Lines().v(16, 5, 27).h(15, 19, 27).h(13, 16, 5).v(10, 12, 13).h(10, 23, 12).v(23, 12, 13).h(13, 16, 14).h(9, 16, 15).h(8, 16, 21).h(16, 23, 20).h(13, 16, 22).rows());

  // ================= her air =================
  // Two tanks in the forge feed one main up her starboard side, with a branch to each room
  D.pipes(
    new Lines()
      .v(18, 4, 26).h(9, 25, 26)
      .h(11, 22, 8).h(10, 24, 11).h(11, 17, 16).h(6, 22, 22)
      .end("v", [18, 3], [10, 8], [23, 8], [17, 12], [9, 11], [25, 11], [19, 15], [10, 16], [5, 22], [10, 21], [19, 21], [23, 22], [14, 25], [8, 26], [26, 26])
      .end("T", [11, 27], [12, 27])
      .rows(),
    { v: "/obj/machinery/atmospherics/components/unary/vent_pump/on", T: "/obj/machinery/atmospherics/components/unary/tank/air" },
  );
  // What is used up goes back down her port side, a layer lower so that the two may cross, and out under her tail
  const before = new Set<unknown>();
  for (const list of D.g.objs.values()) for (const a of list) before.add(a);
  D.pipes(
    new Lines()
      .v(16, 5, 28).h(10, 15, 12).h(17, 23, 12).h(11, 15, 17).h(6, 15, 21).h(17, 22, 21)
      .end("s", [16, 4], [15, 8], [9, 12], [24, 12], [15, 16], [10, 17], [5, 21], [9, 20], [15, 22], [23, 21], [17, 25])
      .end("O", [16, 29])
      .rows(),
    { s: "/obj/machinery/atmospherics/components/unary/vent_scrubber/on/layer1", O: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer1" },
    { colour: "scrubbers" },
  );
  for (const list of D.g.objs.values()) for (const a of list) if (!before.has(a) && a.type.startsWith("/obj/machinery/atmospherics/pipe/")) a.type += "/layer1";
  return D.toMap();
}
