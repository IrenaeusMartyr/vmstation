// People who aren't what they say (a departure, docs/2026-12-21-frontier.md). A few minutes in, somebody in a crew of four or
// more may turn out to be working for one of the others: the station game's traitor, uplink and all, but for who is
// paying. They want the crew they are among to do worse than the one that pays them, and they have a notebook for copying
// ships' logs into, which their paymaster has a use for. A copied console remembers: there is ink on it for a while, the
// ship's log says so a few minutes later, and the notebook is in somebody's bag. It may be a changeling instead, or a devil.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import { registerAntag } from "../antag/antag";
import { Changeling } from "../antag/changeling";
import { makeDevil } from "../antag/devil";
import { AssassinateObjective, EscapeObjective, Objective } from "../antag/objective";
import { SpecialRole } from "../antag/roles";
import { Traitor } from "../antag/traitor";
import { isBannedFrom } from "../ghost_poll";
import { mindOf, type Mind } from "../mind";
import { Human } from "../mobs/human";
import { Storage } from "../items/storage";
import { uplinkOf } from "../uplink/uplink";
import { pick, rand, shuffle } from "../util";
import { FACTIONS, FACTION_IDS, factionOfMind, factionOfMob, membersOf, postOfTitle, standings, type FactionId } from "./factions";
import { addInfluence } from "./influence";
import { isFrontier } from "./mode";
import { SHIP_CONSOLE, SHIP_STORES } from "./parts";
import { note, stateAboard, tellShip } from "./systems";

/** Minutes in when it is settled who they are */
const WHEN: [number, number] = [3, 7];
/** The fewest in a crew for there to be one */
export const ENOUGH = 4;
/** How many different consoles there is a use for, what each is worth to whoever pays, and in telecrystals */
export const COPIES = 4;
const INTELLIGENCE = 8;
const CRYSTALS = 3;
/** How long the ink stays wet, and when the ship's log notices */
const WET = 6000;
const NOTICED = 1800;

export const NOTEBOOK = "/obj/item/turncoats_notebook";
defineType(NOTEBOOK, "/obj/item", {
  name: "small black notebook", desc: "Pocket sized, with an elastic band. The first page says SHOPPING.", icon: SHIP_STORES, iconState: "notebook", itemState: "book", wClass: 1, throwforce: 0, force: 0, resistanceFlags: 0x4,
});
const wet = new Map<Atom, number>();

/** Consoles by what they are, so that two of a kind aren't worth copying twice */
const kindOf = (A: Atom) => A.type;

export class TurncoatsNotebook extends Item {
  override type = NOTEBOOK;
  paidBy: FactionId = "syndicate";
  copied = new Set<string>();
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (!this.copied.size) return [...out, "The rest of it is blank."];
    return [...out, `<span class='warning'>The other ${this.copied.size === 1 ? "page is" : `${this.copied.size} pages are`} ships' logs, copied small, and headed for the attention of <b style='color:${FACTIONS[this.paidBy].color}'>${e(FACTIONS[this.paidBy].name)}</b>.</span>`];
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>): void {
    if (!proximity || !target.isType(SHIP_CONSOLE)) return super.afterAttack(target, user, proximity, params);
    void this.copy(target, user);
  }
  private async copy(A: Atom, user: Mob) {
    const st = stateAboard(A);
    if (!st) return;
    if (st.faction === this.paidBy) return user.toChat("<span class='notice'>They have that one already.</span>");
    if (this.copied.has(kindOf(A))) return user.toChat("<span class='notice'>You have a page of one of these.</span>");
    if (this.copied.size >= COPIES) return user.toChat("<span class='notice'>It is full. They have all they asked for.</span>");
    user.toChat(`<span class='notice'>You start copying down what ${e(A.name)} has to say, keeping your elbow in the way.</span>`);
    if (!(await user.doAfter(100, A as never)) || this.destroyed || this.copied.has(kindOf(A))) return;
    this.copied.add(kindOf(A));
    wet.set(A, world.time + WET);
    addInfluence(this.paidBy, INTELLIGENCE, "contracts");
    A.playSound("sound/vm/space/registry_write.ogg", 20, true);
    const T = user.mind?.hasAntagDatum(Turncoat) as Turncoat | null;
    const U = T?.uplinkItem && !T.uplinkItem.destroyed ? uplinkOf(T.uplinkItem) : null;
    if (U) U.telecrystals += CRYSTALS;
    user.toChat(`<span class='notice'>That is ${this.copied.size} of ${COPIES}. ${U ? `${CRYSTALS} telecrystals come through for it. ` : ""}There is ink on the console, and on you.</span>`);
    log(LogCategory.Game, `frontier: ${user.userkey ?? user.name} copied ${A.name} aboard ${st.spec.name} for ${this.paidBy}`);
    this.addTimer(() => {
      note(st, `Somebody has been copying the log at the ${A.name}.`, true);
      tellShip(st, `Somebody has been at the <b>${e(A.name)}</b> with a pen. The log has been read, all of it, by hand.`, "sound/vm/space/console_open.ogg", 30);
    }, NOTICED);
  }
}
registerType(NOTEBOOK, TurncoatsNotebook);
world.events.on("examineExtra", (A: Atom, _user: Mob, lines: string[]) => {
  const until = wet.get(A);
  if (!until) return;
  if (until > world.time) lines.push("<span class='warning'>There is a smear of ink along the edge of it. It hasn't dried.</span>");
  else wet.delete(A);
});

// ---- what they are for ----
class SellOutObjective extends Objective {
  override name = "sell out a crew";
  constructor(owner: Mind | null, readonly paidBy: FactionId, readonly crew: FactionId) {
    super(owner);
    this.explanationText = `See that ${FACTIONS[paidBy].theName} finishes with more influence than ${FACTIONS[crew].theName}.`;
  }
  override checkCompletion(): boolean {
    return standings[this.paidBy].influence > standings[this.crew].influence;
  }
}
class CopyObjective extends Objective {
  override name = "copy the ship's logs";
  constructor(owner: Mind | null) {
    super(owner);
    this.explanationText = `Copy the logs of ${COPIES} different kinds of the ship's consoles into your notebook. Use it on them; each takes ten seconds, and is found out in the end.`;
  }
  override checkCompletion(): boolean {
    return this.completed || [...world.instancesOf(TurncoatsNotebook)].some((N) => N.copied.size >= COPIES && books.get(N) === this.owner);
  }
}
const books = new WeakMap<TurncoatsNotebook, Mind | null>();
const crippled = new Set<FactionId>();
class CrippleObjective extends Objective {
  override name = "see her crippled";
  constructor(owner: Mind | null, readonly crew: FactionId) {
    super(owner);
    this.explanationText = "See a ship of the crew you are among crippled, by anybody, once.";
  }
  override checkCompletion(): boolean {
    return this.completed || crippled.has(this.crew);
  }
}

/** /datum/antagonist/traitor/turncoat */
export class Turncoat extends Traitor {
  override type = "/datum/antagonist/traitor/turncoat";
  override name = "Turncoat";
  override roundendCategory = "turncoats";
  override shouldGiveCodewords = false;
  uplinkItem: Item | null = null;
  constructor(public paidBy: FactionId = "syndicate") {
    super();
    this.specialRole = "turncoat";
    this.employer = FACTIONS[paidBy].theName.replace(/^the /, "The ");
  }
  protected override forgeTraitorObjectives(): void {
    const crew = factionOfMind(this.owner) ?? "nanotrasen";
    this.objectives.push(new SellOutObjective(this.owner, this.paidBy, crew), new CopyObjective(this.owner));
    if (Math.random() < 0.5) this.objectives.push(new CrippleObjective(this.owner, crew));
    else {
      const kill = new AssassinateObjective(this.owner);
      kill.findTarget();
      this.objectives.push(kill);
    }
    this.objectives.push(new EscapeObjective(this.owner));
  }
  override greet(): void {
    const F = FACTIONS[this.paidBy];
    this.owner?.current?.toChat(`<span class='alertsyndie'>You are a turncoat.</span><br>You signed on with this crew because <b style='color:${F.color}'>${e(F.name)}</b> asked you to, and paid. They don't know. Keep it that way for as long as you can.`);
    this.owner?.announceObjectives();
  }
  override equip(silent = false): void {
    super.equip(silent);
    const H = this.owner?.current;
    if (!(H instanceof Human)) return;
    this.uplinkItem = allCarried(H).find((I) => uplinkOf(I)) ?? null;
    const N = world.spawn<TurncoatsNotebook>(NOTEBOOK, H.getTurf());
    N.paidBy = this.paidBy;
    books.set(N, this.owner);
    const back = H.slots.back;
    if (!(back instanceof Storage && back.storageInsert(N, null, true)) && !H.putInHands(N, false)) N.forceMove(H.getTurf()!);
    if (!silent) H.toChat("There is a <b>small black notebook</b> among your things. Use it on your ship's consoles when nobody is looking.");
    this.antagMemory += `You are in the pay of ${e(FACTIONS[this.paidBy].name)}. They want four of the ship's logs, in the notebook.<br>`;
  }
}
registerAntag(Turncoat);
const allCarried = (A: Atom): Item[] => A.contents.flatMap((I) => [...(I instanceof Item ? [I] : []), ...allCarried(I)]);

// ---- who ----
type Kind = "none" | "turncoat" | "changeling" | "devil";
const ODDS: [Kind, number, SpecialRole | null][] = [["none", 40, null], ["turncoat", 38, SpecialRole.Traitor], ["changeling", 14, SpecialRole.Changeling], ["devil", 8, SpecialRole.Devil]];
let settled = new Set<FactionId>();
let at = Infinity;
export function clearTurncoats() {
  settled = new Set();
  crippled.clear();
  wet.clear();
  at = world.time + rand(WHEN[0] * 600, WHEN[1] * 600);
}

/** Those of a crew who could be one: people who asked for it, who aren't in charge of her and aren't anything already */
function willing(f: FactionId, role: SpecialRole): Player[] {
  const members = new Set(membersOf(f));
  return shuffle([...world.players].filter((p) => {
    const M = p.mob;
    return !!M && members.has(M) && M instanceof Human && M.stat !== Stat.Dead && !!M.mind && !M.mind.antagDatums.length && p.prefs.beSpecial.includes(role) && !isBannedFrom(p, role) && postOfTitle(M.mind.assignedRole)?.post !== "captain";
  }));
}
/** Makes somebody of a crew into one, whoever is paying */
export function turn(H: Human, kind: Exclude<Kind, "none">, paidBy?: FactionId) {
  const f = factionOfMob(H);
  const others = FACTION_IDS.filter((x) => x !== f);
  // Somebody with a crew out here, if anybody has
  const manned = others.filter((x) => membersOf(x).length);
  log(LogCategory.Game, `frontier: ${H.userkey ?? H.name} of ${f} is a ${kind}`);
  if (kind === "devil") return makeDevil(H, false);
  return mindOf(H).addAntagDatum(kind === "changeling" ? new Changeling() : new Turncoat(paidBy ?? pick(manned.length ? manned : others)));
}
export function tickTurncoats() {
  if (!settings.game.frontierTurncoats || world.time < at) return;
  for (const f of FACTION_IDS) {
    if (settled.has(f) || membersOf(f).filter((M) => M instanceof Human).length < ENOUGH) continue;
    settled.add(f);
    let r = Math.random() * 100;
    const [kind, , role] = ODDS.find(([, n]) => (r -= n) <= 0) ?? ODDS[0];
    if (kind === "none" || !role) continue;
    const [who] = willing(f, role);
    if (who?.mob instanceof Human) turn(who.mob, kind);
  }
}

if (isFrontier()) world.events.on("shipCrippled", (f: FactionId) => void crippled.add(f));
