// The crews (a departure, docs/2026-12-21-frontier.md): every post of every faction is a job, and whoever takes it
// wakes aboard their faction's flagship, in its outfit, with a card that opens its doors. The station's jobs aren't
// loaded in a frontier round (jobs.ts, loadJobs()), and these aren't in a station one.
import { takeUp } from "./callings";
import { isMade, makeMade } from "./minds";
import { schooled } from "./tongues";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Player } from "../../net/player";
import { defineType } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Job, JOBS, registerJob, registerPostEquip } from "../jobs";
import { Landmark } from "../effects/effects";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { IdCard } from "../items/items";
import { SSshuttle } from "../shuttle/emergency";
import type { Shuttle } from "../shuttle/shuttle";
import { pick, shuffle } from "../util";
import { postAccess } from "./access";
import { FACTIONS, POST_KINDS, SHIP_SPECS, enlist, factionOf, membersOf, postKind, postOfTitle, type FactionId, type PostId } from "./factions";
import { ordersHtml } from "./orders";
import { welcomeAboard } from "./flight";
import { fillOutfits, outfitOf } from "./outfits";
import { CREW_ARRIVAL, CREW_START } from "./parts";
import "./crew_nanotrasen";
import "./crew_lizard";
import "./crew_syndicate";
import "./crew_settlers";

fillOutfits();

export const FRONTIER_JOBS = "/datum/job/frontier";
for (const F of Object.values(FACTIONS)) {
  for (const P of POST_KINDS) {
    const path = `${FRONTIER_JOBS}/${F.id}/${P.id}`;
    defineType(path, "/datum/job", {
      title: F.titles[P.id],
      faction: "Station",
      totalPositions: P.slots,
      spawnPositions: P.slots,
      supervisors: P.id === "captain" ? F.answersTo : P.id === "mate" ? `the ${F.titles.captain}` : `the ${F.titles.captain} and the ${F.titles.mate}`,
      selectionColor: F.color,
      outfit: { $type: outfitOf(F.id, P.id) },
      access: postAccess(F.id, P.id),
      minimalAccess: postAccess(F.id, P.id),
      minimalPlayerAge: 0,
      expRequirements: 0,
      paycheck: P.officer ? 100 : 50,
      paycheckDepartment: "CIV",
      displayOrder: Object.keys(FACTIONS).indexOf(F.id) * 20 + POST_KINDS.indexOf(P),
    });
  }
}

/** A post aboard a faction's flagship */
export class Post extends Job {
  readonly crewOf: FactionId;
  readonly post: PostId;
  constructor(path: string) {
    super(path);
    const [faction, post] = path.split("/").slice(-2);
    this.crewOf = faction as FactionId;
    this.post = post as PostId;
  }

  /** Where they wake: a start of their post's aboard, or for late crew one of the arrival places */
  override place(H: Mob, latejoin: boolean): boolean {
    const spot = crewSpot(this.crewOf, latejoin ? null : this.post);
    if (!spot) return false;
    H.forceMove(spot);
    return true;
  }

  override equip(H: Human, visualsOnly = false, announce = true, latejoin = false, outfitOverride: string | null = null, p: Player | null = null): Mob {
    if (isMade(this.post) && !visualsOnly) return makeMade(H, this.crewOf, this.post, this.title, latejoin, p);
    // The Empire crews its ships with its own
    const species = FACTIONS[this.crewOf].species;
    if (species && !visualsOnly && H.species.type !== species) {
      H.setSpecies(species);
      const name = H.species.randomName(H.gender, true);
      H.realName = H.name = name;
      if (H.mind) H.mind.name = name;
    }
    return super.equip(H, visualsOnly, announce, latejoin, outfitOverride, p);
  }

  override afterSpawn(H: Mob, p: Player | null, latejoin: boolean): void {
    super.afterSpawn(H, p, latejoin);
    if (H.mind) enlist(H.mind, this.crewOf);
    schooled(H, this.crewOf);
    takeUp(H, this.post, p);
    const F = FACTIONS[this.crewOf];
    const ship = homeShip(this.crewOf);
    H.toChat(
      `<div class='notice' style='border-left:4px solid ${F.color};padding-left:8px'><b style='color:${F.color}'>${e(F.name)}</b> <i>${e(F.motto)}</i><br>${e(postKind(this.post).brief)}` +
        `<br>You are aboard <b>${e(ship?.name ?? "your ship")}</b>. Speak to every ${e(F.member)} in the Reach with <b>:h</b>, and to everyone else on the open channel with <b>;</b><br><a href='#' data-action='ui' data-ui='frontier' data-act='manual'>Open the field manual</a></div>`,
    );
    const orders = ordersHtml(this.crewOf);
    if (orders) H.toChat(`<div class='notice' style='border-left:4px solid ${F.color};padding-left:8px'>${orders}</div>`);
    welcomeAboard(p, this.crewOf, ship?.name ?? F.name, F.titles[this.post]);
    H.mind?.storeMemory(`You serve ${F.theName} as ${F.titles[this.post]}.`);
  }
  override radioHelpMessage(): void {}
  /** place() has already put them aboard */
  override overrideLatejoinSpawn(): boolean {
    return true;
  }
}
for (const F of Object.values(FACTIONS)) for (const P of POST_KINDS) registerJob(`${FRONTIER_JOBS}/${F.id}/${P.id}`, Post);

/** Fewer than this aboard, and every card opens every door of theirs */
const SHORT_HANDED = 5;
/** A crew member's card: their name, their post, and their own ships' doors */
registerPostEquip("/datum/outfit/crew", (h: Human, visualsOnly: boolean) => {
  if (visualsOnly) return;
  const who = postOfTitle(h.job);
  const C = h.slots.wear_id;
  if (!who || !(C instanceof IdCard)) return;
  // A short-handed crew can't wait for whoever has the key: while it is small, everyone is given them all
  C.access = postAccess(who.faction, membersOf(who.faction).length < SHORT_HANDED ? "captain" : who.post);
  C.registeredName = h.realName;
  C.assignment = FACTIONS[who.faction].titles[who.post];
  C.updateLabel();
  if (h.accountId !== null) C.account = h.accountId;
});

/** A post's place aboard, as the ships are drawn: `post` is whose */
export class CrewStart extends Landmark {
  override type = CREW_START;
  post: PostId = "hand";
}
registerType(CREW_START, CrewStart);

// ---- where they start ----
/** A faction's ships still flying, its flagship first */
export function shipsOf(faction: FactionId): Shuttle[] {
  const out: Shuttle[] = [];
  for (const S of SHIP_SPECS) {
    if (S.faction !== faction) continue;
    const sh = SSshuttle.getShuttle(S.id);
    if (sh?.tiles.length) out.push(sh);
  }
  return out;
}
export const homeShip = (faction: FactionId): Shuttle | null => shipsOf(faction)[0] ?? null;

const clear = (T: Turf | null) => !!T && !T.isBlocked() && !T.contents.some((a) => a instanceof Living);
function marks(sh: Shuttle, type: string): Atom[] {
  return sh.turfs().flatMap((T) => T.contents.filter((a) => a.isType(type)));
}

/** A tile to start on: a post's own while one is free, an arrival place, any clear deck aboard, or the port's bunks */
export function crewSpot(faction: FactionId, post: PostId | null): Turf | null {
  for (const sh of shipsOf(faction)) {
    const starts = marks(sh, CREW_START);
    const postOf = (a: Atom) => (a as CrewStart).post;
    const lists = [post ? starts.filter((a) => postOf(a) === post) : [], marks(sh, CREW_ARRIVAL), starts.filter((a) => postOf(a) === "hand"), starts];
    for (const list of lists) {
      const free = shuffle(list).map((a) => a.getTurf()).find(clear);
      if (free) return free;
    }
    const deck = sh.turfs().filter((T) => T.isType("/turf/open/floor") && !T.isType("/turf/open/floor/plating/airless") && clear(T));
    if (deck.length) return pick(deck);
  }
  const port = [...world.atoms.values()].filter((a) => a.isType(CREW_ARRIVAL) && a.loc && clear(a.getTurf()));
  return port.length ? pick(port).getTurf() : null;
}

/** The job of a post */
export const jobOf = (faction: FactionId, post: PostId): Post | null => {
  const J = JOBS.get(FACTIONS[faction].titles[post]);
  return J instanceof Post ? J : null;
};
export const validPost = (faction: unknown, post: unknown): { faction: FactionId; post: PostId } | null => {
  const F = factionOf(String(faction));
  return F && POST_KINDS.some((P) => P.id === post) ? { faction: F.id, post: post as PostId } : null;
};
