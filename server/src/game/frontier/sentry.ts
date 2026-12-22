// The sentry gun (a departure, docs/2026-12-21-frontier.md): what a crew leaves at a marker when it can't leave people.
// It comes in a case, stands where it is unpacked, and shoots whoever serves another faction and any beast that means
// harm. It knows people by who they signed on with, so a stolen uniform doesn't fool it; it leaves those who serve
// nobody alone, until they lay a hand on it. It sees less far than a rifle reaches, it can be broken, and one near
// another gets in its way.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { fireProjectile } from "../combat/weapons";
import { BROKEN, Machinery } from "../machinery/machinery";
import { Living } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { currentSector, sectorOfLevel } from "../overmap/overmap";
import { FACTIONS, FACTION_IDS, factionOfMob, type FactionId } from "./factions";
import { tellFaction } from "./influence";
import { allied } from "./accords";
import { stateAboard } from "./systems";

const ICON = "icons/vm/space/fr_sentry";
export const SENTRY = "/obj/machinery/frontier_sentry";
export const SENTRY_CASE = "/obj/item/frontier_sentry_case";
/** How far it sees, how often it shoots (deciseconds), how near another may stand */
const SIGHT = 6;
const RELOAD = 12;
const APART = 7;
/** How long after spotting somebody it waits before the first shot: long enough to step back round the corner */
const WARNING = 12;

defineType(SENTRY, "/obj/machinery", { name: "sentry gun", desc: "Two barrels, three legs and a short list of people it likes.", icon: ICON, iconState: "nanotrasen", anchored: true, density: true, maxIntegrity: 130, layer: 3.1, usePower: 0 });
defineType(SENTRY_CASE, "/obj/item", { name: "sentry gun case", desc: "A gun, three legs and a page of instructions, most of them about standing behind it. Use it in your hand to set it up where you stand.", icon: ICON, iconState: "nanotrasen_case", itemState: "toolbox_blue", wClass: 4, force: 10, throwforce: 8, throwRange: 4 });
for (const id of FACTION_IDS) {
  defineType(`${SENTRY}/${id}`, SENTRY, { iconState: id });
  defineType(`${SENTRY_CASE}/${id}`, SENTRY_CASE, { iconState: `${id}_case` });
}
const sideOf = (A: Atom): FactionId => FACTION_IDS.find((f) => A.type.endsWith(`/${f}`)) ?? "nanotrasen";

export class Sentry extends Machinery {
  override type = SENTRY;
  private nextShot = 0;
  /** Who it is looking at, and since when */
  private mark: Living | null = null;
  private seenAt = 0;
  private firing = false;
  private told = 0;
  /** Those who have hit it: they are on the list now, whoever they serve */
  private readonly grudges = new WeakSet<Mob>();
  get side(): FactionId {
    return sideOf(this);
  }
  get wrecked() {
    return !!(this.stat & BROKEN);
  }
  override powerChange() {}
  override updateIcon() {
    this.iconState = this.wrecked ? "wreck" : `${this.side}${this.firing ? "_firing" : ""}`;
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const F = FACTIONS[this.side];
    if (this.wrecked) return [...out, "<span class='warning'>It is past mending. A few hits more would clear it away.</span>"];
    out.push(`It guards for <b style='color:${F.color}'>${e(F.theName)}</b>.`);
    if (factionOfMob(user) === this.side) out.push("<span class='notice'>An empty hand folds it back into its case.</span>");
    return out;
  }
  /** Whether it would shoot them */
  hates(M: Living): boolean {
    if (M.stat === Stat.Dead || M.invisibility > 25) return false;
    if (this.grudges.has(M)) return true;
    if (M instanceof HostileAnimal) return !M.faction.includes("neutral") && !FACTION_IDS.some((f) => M.faction.includes(f) && (f === this.side || allied(f, this.side)));
    const f = factionOfMob(M);
    return !!f && f !== this.side && !allied(f, this.side);
  }
  override process() {
    if (this.wrecked || !this.loc || sectorOfLevel(this.z)?.id === "candlewick") return;
    const all = [...world.mobsInView(this, SIGHT)].filter((M): M is Living => M instanceof Living && this.hates(M));
    if (!all.length) return void (this.mark = null);
    const d = (M: Living) => Math.max(Math.abs(M.x - this.x), Math.abs(M.y - this.y));
    const near = all.sort((a, b) => d(a) - d(b))[0];
    if (this.mark !== near) {
      this.mark = near;
      this.seenAt = world.time;
      this.face(near);
      this.playSound("sound/machines/twobeep.ogg", 45, false);
      this.visibleMessage(`<span class='danger'>${e(this.name)} swings round to ${e(near.name)}!</span>`);
      if (near.client && world.time >= this.told) {
        this.told = world.time + 900;
        const s = sectorOfLevel(this.z);
        tellFaction(this.side, `<span class='warning'>Our sentry at ${e(this.getTurf()?.area.name ?? "a marker")}${s ? `, ${e(s.name)},` : ""} has somebody in its sights.</span>`);
      }
      return;
    }
    if (world.time < this.seenAt + WARNING || world.time < this.nextShot) return;
    const T = this.getTurf();
    if (!T) return;
    this.nextShot = world.time + RELOAD;
    this.face(near);
    this.firing = true;
    this.updateIcon();
    this.addTimer(() => {
      this.firing = false;
      this.updateIcon();
    }, 4);
    this.playSound("sound/weapons/laser.ogg", 60, true);
    fireProjectile("/obj/item/projectile/beam/laser", T, near, null);
  }
  private face(M: Atom) {
    const dx = M.x - this.x;
    const dy = M.y - this.y;
    this.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? EAST : WEST) : dy > 0 ? NORTH : SOUTH;
    this.updateIcon();
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (factionOfMob(user) !== this.side || this.wrecked) return super.attackHand(user);
    void this.fold(user);
    return true;
  }
  private async fold(user: Mob) {
    user.toChat("<span class='notice'>You start folding the legs in...</span>");
    if (!(await user.doAfter(50, this)) || this.destroyed || this.wrecked) return;
    const box = world.spawn<Item>(`${SENTRY_CASE}/${this.side}`, this.getTurf());
    (box as SentryCase).left = this.objIntegrity;
    user.putInHands(box);
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    this.qdel();
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (factionOfMob(user) !== this.side && item.force) this.grudges.add(user);
    return super.attackBy(item, user, params);
  }
  override objBreak() {
    if (this.wrecked) return;
    this.stat |= BROKEN;
    this.density = false;
    this.mark = null;
    this.playSound("sound/effects/bang.ogg", 60, true);
    this.updateIcon();
    tellFaction(this.side, `Our sentry at <b>${e(this.getTurf()?.area.name ?? "a marker")}</b> has stopped answering.`, "sound/vm/space/marker_lost.ogg");
  }
  override objDestruction() {
    // Shot to pieces it is a wreck first, and only then gone
    if (!this.wrecked) {
      this.objIntegrity = Math.round(this.maxIntegrity * 0.3);
      return this.objBreak();
    }
    this.qdel();
  }
}
registerType(SENTRY, Sentry);

export class SentryCase extends Item {
  override type = SENTRY_CASE;
  /** What was left of the gun when it was folded away, if it has been out before */
  left: number | null = null;
  override attackSelf(user: Mob): void {
    void this.unpack(user);
  }
  private async unpack(user: Mob) {
    const T = user.getTurf();
    if (!T || !(user instanceof Living)) return;
    const no = refusal(user);
    if (no) return void user.toChat(`<span class='warning'>${no}</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts setting up a sentry gun.</span>`, "<span class='notice'>You kick the legs out and start on the head...</span>");
    this.playSound("sound/items/ratchet.ogg", 50, true);
    if (!(await user.doAfter(40, this)) || this.destroyed || refusal(user)) return;
    const side = sideOf(this);
    const S = world.spawn<Sentry>(`${SENTRY}/${side}`, user.getTurf());
    if (this.left !== null) S.objIntegrity = this.left;
    S.dir = user.dir;
    S.updateIcon();
    S.playSound("sound/machines/twobeep.ogg", 50);
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} set up a ${side} sentry at ${S.x},${S.y},${S.z}`);
    this.qdel();
  }
}
registerType(SENTRY_CASE, SentryCase);

/** Why a sentry can't be set up where somebody stands */
function refusal(user: Mob): string | null {
  const T = user.getTurf();
  if (!T || !T.isType("/turf/open") || T.isType("/turf/open/space") || T.contents.some((a) => a !== user && a.density)) return "It needs clear, solid ground.";
  if (sectorOfLevel(T.z)?.id === "candlewick" || (stateAboard(user) && currentSector(stateAboard(user)!.S)?.id === "candlewick")) return "Not under the lamp. The harbourmaster would have it in the furnace inside the hour.";
  if ([...world.instancesOf(Sentry)].some((S) => !S.destroyed && !S.wrecked && S.z === T.z && Math.max(Math.abs(S.x - T.x), Math.abs(S.y - T.y)) < APART)) return `There is another within ${APART} paces, and they would only shoot each other's legs.`;
  return null;
}
