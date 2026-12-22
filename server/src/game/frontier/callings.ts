// Callings (a departure, docs/2026-12-21-frontier.md): what somebody did before they signed on. Any post aboard a ship can be
// taken by somebody with a trade out of the station game: the ship's gunner may be a chaplain, and her hand a clown. They
// bring a sea bag with the whole of that job's outfit in it, whatever that job knows or has wrong with it, and a chit or
// two from Candlewick's outfitters for the machines the trade is done with. Two of a trade to a crew.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType, initial, resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import { newArt } from "../combat/martial";
import { getDNA, hasDNA } from "../genetics/dna";
import { Job, outfitPath, JOBS } from "../jobs";
import { ChaplainJob } from "../religion/religion";
import { LANGUAGES } from "../languages";
import { mindOf } from "../mind";
import { Human } from "../mobs/human";
import { applyPrefName, CustomNameId, fullyReplaceCharacterName } from "../mobs/naming";
import { namesFile } from "../strings";
import { pick } from "../util";
import { FACTION_IDS, factionOfMob, membersOf, type FactionId, type PostId } from "./factions";
import { crated, machines } from "./outfitters";
import { SHIP_STORES } from "./parts";
import { stateAboard } from "./systems";
import { BUILDERS, TONGUE, learn } from "./tongues";
import { deliver, padsOf, waitFor } from "./trade";

const M = "/obj/machinery";
interface Calling {
  /** The job on the station it is */
  job: string;
  path: string;
  /** What it is good for aboard, for the board */
  what: string;
  /** Machines it has a chit for */
  chits: string[];
  /** And what else is in the bag */
  bag?: Record<string, number>;
}
const c = (job: string, path: string, what: string, chits: string[], bag?: Record<string, number>): Calling => ({ job, path: `/datum/job/${path}`, what, chits: chits.map((x) => `${M}/${x}`), bag });
export const CALLINGS: readonly Calling[] = [
  c("Cook", "cook", "Whites, knives, a box of ingredients and Close Quarters Cooking. Brings a deep fryer and a gibber.", ["deepfryer", "gibber"], { "/obj/item/kitchen/knife": 1, "/obj/item/kitchen/rollingpin": 1 }),
  c("Bartender", "bartender", "A waistcoat, a shotgun's worth of beanbags and an ear. Brings the booze and the soda.", ["chem_dispenser/drinks/beer", "chem_dispenser/drinks"], { "/obj/item/reagent_containers/food/drinks/shaker": 1, "/obj/item/reagent_containers/food/drinks/drinkingglass": 4 }),
  c("Botanist", "hydro", "Gloves, an analyser and seeds. Brings two trays and a machine for getting more seeds out of what they grow.", ["hydroponics/constructable", "hydroponics/constructable", "seed_extractor"], { "/obj/item/seeds/random": 3, "/obj/item/cultivator": 1, "/obj/item/shovel/spade": 1, "/obj/item/reagent_containers/glass/bucket": 1 }),
  c("Janitor", "janitor", "Everything a deck wants after a boarding party.", ["vending/wardrobe/jani_wardrobe"], { "/obj/item/mop": 1, "/obj/item/reagent_containers/glass/bucket": 1, "/obj/item/reagent_containers/spray/cleaner": 1, "/obj/item/grenade/chem_grenade/cleaner": 2, "/obj/item/lightreplacer": 1, "/obj/item/storage/bag/trash": 1 }),
  c("Chaplain", "chaplain", "A bible that heals, a null rod, and holy as far as anybody can tell. Ghosts mind them.", ["vending/wardrobe/chap_wardrobe"], { "/obj/item/nullrod": 1, "/obj/item/storage/fancy/candle_box": 1 }),
  c("Clown", "clown", "Honk. Clumsy, and nothing cures it.", ["vending/autodrobe"], { "/obj/item/reagent_containers/food/snacks/pie/cream": 1 }),
  c("Mime", "mime", "A vow, a beret and a book that makes walls.", ["vending/autodrobe"]),
  c("Curator", "curator", "Reads everything. Half of every crew's tongue already, and all of the old ones.", ["bookbinder", "libraryscanner"]),
  c("Lawyer", "lawyer", "A briefcase and a badge. Accords go better with one in the room, or at any rate longer.", ["photocopier"], { "/obj/item/stamp/law": 1 }),
  c("Detective", "detective", "A coat, a scanner, evidence bags and a revolver with six in it.", ["computer/secure_data"], { "/obj/item/gun/ballistic/revolver/detective": 1, "/obj/item/ammo_box/c38": 1 }),
  c("Chemist", "chemist", "Goggles and a steady hand. Brings a dispenser and the machine that makes pills of it.", ["chem_dispenser", "chem_master"], { "/obj/item/storage/box/beakers": 1, "/obj/item/storage/box/syringes": 1 }),
  c("Geneticist", "geneticist", "Brings a scanner and the console for it, and monkeys to begin with.", ["dna_scannernew", "computer/scan_consolenew"], { "/obj/item/storage/box/monkeycubes": 1 }),
  c("Virologist", "virologist", "Brings a PanD.E.M.I.C. and something to put in it. Wash your hands.", ["computer/pandemic"], { "/obj/item/storage/box/beakers": 1, "/obj/item/storage/box/syringes": 1, "/obj/item/reagent_containers/glass/bottle/cold": 1, "/obj/item/reagent_containers/glass/bottle/flu_virion": 1, "/obj/item/storage/box/monkeycubes": 1 }),
  c("Scientist", "scientist", "Brings a research console, a protolathe and somewhere to put things to find out what they are.", ["computer/rdconsole/core", "rnd/production/protolathe", "rnd/destructive_analyzer"], { "/obj/item/disk/tech_disk": 1, "/obj/item/analyzer": 1, "/obj/item/storage/box/beakers": 1 }),
  c("Roboticist", "roboticist", "Tools, and the machine that makes cyborgs and exosuits out of metal.", ["mecha_part_fabricator", "recharge_station"], { "/obj/item/mmi": 1, "/obj/item/assembly/flash/handheld": 2 }),
  c("Medical Doctor", "doctor", "Surgeon's tools and a first aid kit. Brings a cloning pod, and will need the rest of it.", ["clonepod", "computer/operating"], { "/obj/item/storage/backpack/duffelbag/med/surgery": 1 }),
  c("Station Engineer", "engineer", "A full belt and a hard hat. Brings an autolathe and a pipe dispenser.", ["autolathe", "pipedispenser"], { "/obj/item/clothing/gloves/color/yellow": 1 }),
  c("Atmospheric Technician", "atmos", "Air, and what to do when there isn't any. Brings a pipe dispenser and a freezer.", ["pipedispenser", "atmospherics/components/unary/thermomachine/freezer"], { "/obj/item/extinguisher": 1, "/obj/item/clothing/mask/gas": 1 }),
  c("Shaft Miner", "mining", "A voucher, a survival pen and a bag for the ore. Brings the machine that spends what they dig up.", ["mineral/ore_redemption", "mineral/equipment_vendor"]),
  c("Cargo Technician", "cargo_tech", "An export scanner, a hand with crates, and stamps.", ["autolathe"], { "/obj/item/stamp": 1, "/obj/item/hand_labeler": 1 }),
];
export const callingOf = (job: unknown): Calling | null => CALLINGS.find((C) => C.job === job) ?? null;
/** What a post is taken to be when nobody says otherwise */
const NATURAL: Partial<Record<PostId, string>> = { surgeon: "Medical Doctor", engineer: "Station Engineer", chief: "Station Engineer" };
const EACH = 2;

/** Who has said they are what, for as long as the server is up */
const chosen = new Map<string, string>();
export const callingFor = (p: Player | null) => (p ? (chosen.get(p.userkey) ?? null) : null);
export function chooseCalling(p: Player, job: unknown) {
  const C = callingOf(job);
  if (C) chosen.set(p.userkey, C.job);
  else chosen.delete(p.userkey);
}

export const CHIT = "/obj/item/outfitters_chit";
defineType(CHIT, "/obj/item", { name: "outfitters' chit", desc: "Good for one machine, crated, from the outfitters at Candlewick.", icon: SHIP_STORES, iconState: "chit", wClass: 1, throwRange: 3 });
/** Good for a machine: used in the hand aboard, it comes down on the pad */
export class Chit extends Item {
  override type = CHIT;
  machine = `${M}/autolathe`;
  private used = false;
  goodFor(type: string): this {
    this.machine = type;
    this.name = `outfitters' chit (${String(initial(type, "name") ?? "machine")})`;
    return this;
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), `It is made out for: <b>${e(String(initial(this.machine, "name") ?? "machine"))}</b>. Use it in your hand aboard one of our ships, and it comes down on her cargo pad.`];
  }
  override attackSelf(user: Mob): void {
    const f = factionOfMob(user);
    const st = stateAboard(user) ?? null;
    if (this.used) return;
    if (!f || !st || st.faction !== f) return user.toChat("<span class='warning'>There is nobody here to hand it to. Aboard one of our own ships, the requisitions line will take it.</span>");
    if (!padsOf(st).length) return user.toChat("<span class='warning'>She has no working cargo pad for it to come down on.</span>");
    this.used = true;
    const type = this.machine;
    const wait = waitFor(st, false);
    user.toChat(`<span class='notice'>You read out the number on it. ${Math.round(wait / 10)} seconds, they say.</span>`);
    deliver(st, `Crated ${String(initial(type, "name") ?? "machine")}`, (T) => [crated(type, T)], false, wait, () => this.qdel(), () => void (this.used = false));
  }
}
registerType(CHIT, Chit);

const SLOTS = ["uniform", "suit", "head", "mask", "neck", "glasses", "gloves", "shoes", "belt", "suitStore", "lPocket", "rPocket", "lHand", "rHand", "accessory"];
/** Everything the job is sent to work in, in a bag */
export function seaBag(C: Calling, at: Atom, owner: string): Item {
  const B = world.spawn<Item>("/obj/item/storage/backpack/duffelbag", at);
  B.name = `sea bag (${C.job.toLowerCase()})`;
  const put = (t: string | null, n = 1) => {
    if (!t || !typeExists(t)) return;
    for (let i = 0; i < n; i++) {
      const I = world.spawn<Item>(t, B);
      if (I.isType("/obj/item/pda")) {
        Object.assign(I, { owner, ownjob: C.job });
        (I as Item & { updateLabel?(): void }).updateLabel?.();
      }
    }
  };
  const v = resolvedVars(outfitPath(resolvedVars(C.path).outfit) ?? "/datum/outfit/job/assistant");
  for (const s of SLOTS) put(outfitPath(v[s]));
  for (const [t, n] of Object.entries((v.backpackContents ?? {}) as Record<string, number>)) put(t, Number(n) || 1);
  for (const [t, n] of Object.entries(C.bag ?? {})) put(t, n);
  for (const t of C.chits) if (machines().has(`machine:${t}`)) world.spawn<Chit>(CHIT, B).goodFor(t);
  return B;
}

const taken = (f: FactionId, job: string) => membersOf(f).filter((m) => m.mind?.calling === job).length;
/** Somebody comes aboard with their trade, or with what their post makes them */
export function takeUp(H: Mob, post: PostId, p: Player | null, want = callingFor(p)) {
  const mind = H.mind;
  const f = factionOfMob(H);
  if (!mind || !f) return;
  mind.calling = null;
  const C = callingOf(want);
  if (!C || !(H instanceof Human)) return void (mind.calling = NATURAL[post] ?? null);
  if (taken(f, C.job) >= EACH) {
    mind.calling = NATURAL[post] ?? null;
    return H.toChat(`<span class='warning'>This crew has ${EACH} of the trade of ${e(C.job.toLowerCase())} already, and hid the third one's bag.</span>`);
  }
  mind.calling = C.job;
  for (const t of new Job(C.path).mindTraits) mind.traits.add(t);
  WAYS[C.job]?.(H, p);
  const B = seaBag(C, H.getTurf()!, H.realName);
  if (!H.putInHands(B, false)) B.forceMove(H.getTurf()!);
  H.toChat(`<div class='notice'>You were a <b>${e(C.job.toLowerCase())}</b> before this, and still are. ${e(C.what)} It is all in your sea bag. The <b>chits</b> in it are for machines: use one in your hand aboard, and it comes down on the cargo pad.</div>`);
  mind.memory += `<br>Your trade is ${e(C.job)}.`;
  log(LogCategory.Game, `frontier: ${p?.userkey ?? "npc"}/${H.realName} came aboard as a ${C.job}`);
}
/** What a trade does to whoever has it, besides the bag: the jobs' own post_equip() and after_spawn() */
const WAYS: Record<string, (H: Human, p: Player | null) => void> = {
  Clown: (H, p) => {
    fullyReplaceCharacterName(H, H.realName, pick(namesFile("clown")));
    if (hasDNA(H)) {
      const dna = getDNA(H);
      dna.addMutation("/datum/mutation/human/clumsy");
      for (const X of dna.mutations) if (X.type === "/datum/mutation/human/clumsy") X.mutadoneProof = true;
    }
    applyPrefName(H, CustomNameId.Clown, p);
  },
  Mime: (H, p) => void applyPrefName(H, CustomNameId.Mime, p),
  Cook: (H) => {
    world.spawn(pick(subtypesOf("/obj/item/storage/box/ingredients")), H.slots.back ?? H.getTurf());
    newArt("under_siege")?.teach(H);
  },
  Curator: (H) => {
    // Every language of the station's, and half of each crew's. Nobody has read the Builders'
    const own = factionOfMob(H);
    const theirs: string[] = [BUILDERS, ...FACTION_IDS.filter((f) => f !== own).map((f) => TONGUE[f])];
    for (const id of Object.keys(LANGUAGES)) if (!theirs.includes(id)) H.grantLanguage(id);
    for (const f of FACTION_IDS) if (f !== own) learn(H, TONGUE[f], 0.5);
  },
  Chaplain: (H, p) => {
    if (H.mind) mindOf(H).isHoly = true;
    (JOBS.get("Chaplain") ?? new ChaplainJob("/datum/job/chaplain")).afterSpawn(H, p, false);
  },
};
export const callingList = () => CALLINGS.map((C) => ({ id: C.job, what: C.what }));
