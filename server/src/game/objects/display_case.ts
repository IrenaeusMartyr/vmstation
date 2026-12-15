// Display cases, from game/objects/structures/displaycase.dm: a glass case with a hover field and an anti-theft
// alarm. Swipe an ID with access (or crowbar one without an alarm) to open it, kick it, break it, fix it with glass.
// Built from a wooden chassis, airlock electronics and ten glass. The curator's trophy cases keep what crew put in
// them from round to round, behind a physical lock the curator holds the key to.
import fs from "node:fs";
import path from "node:path";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { DATA } from "../../config";
import { Structure } from "./structures";
import { Stack } from "../items/items";
import { AirlockElectronics } from "../machinery/door_assembly";
import { burglarAlert, type FireArea } from "../atmos/firealarm";
import { cargoBlacklisted } from "../cargo/cargo";
import { registerUI } from "../ui";
import { readJson } from "../../util/json";
import { log, LogCategory } from "../../log";

const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

export class DisplayCase extends Structure {
  override type = "/obj/structure/displaycase";
  override density = true;
  showpiece: Item | null = null;
  alert = true;
  open = false;
  openable = true;
  override broken = false;
  electronics: AirlockElectronics | null = null;
  startShowpieceType: unknown = null;
  startShowpieces: { type?: unknown; trophy_message?: string }[] = [];
  trophyMessage = "";
  /** glass_fix: two glass sheets mend it when broken */
  glassFix = true;

  override initialize() {
    super.initialize();
    if (Array.isArray(this.startShowpieces) && this.startShowpieces.length && !this.startShowpieceType) {
      const entry = this.startShowpieces[Math.floor(Math.random() * this.startShowpieces.length)];
      if (entry?.type) {
        this.startShowpieceType = entry.type;
        if (entry.trophy_message) this.trophyMessage = entry.trophy_message;
      }
    }
    const start = pathOf(this.startShowpieceType);
    if (start && typeExists(start)) this.showpiece = world.spawn<Item>(start, this);
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.alert) l.push("<span class='notice'>Hooked up with an anti-theft system.</span>");
    if (this.showpiece) l.push(`<span class='notice'>There's ${e(this.showpiece.name)} inside.</span>`);
    if (this.trophyMessage) l.push(`The plaque reads:\n ${e(this.trophyMessage)}`);
    return l;
  }
  override updateIconState() {
    this.iconState = this.broken ? "glassboxb0" : this.open ? "glassbox_open" : "glassbox0";
  }
  override buildOverlays(): Overlay[] {
    const s = this.showpiece;
    // the showpiece floats inside, under the glass
    return s ? [{ icon: s.icon, state: s.iconState, layer: -0.1, py: 4 }] : [];
  }
  dump() {
    if (!this.showpiece) return;
    this.showpiece.forceMove(this.getTurf());
    this.showpiece = null;
    this.updateIcon();
  }
  triggerAlarm() {
    if (!this.alert) return;
    const area = this.getTurf()?.area as FireArea | undefined;
    if (area) burglarAlert(area, this);
    this.playSound("sound/effects/alert.ogg", 50, true);
  }
  override objBreak() {
    if (this.broken) return;
    this.density = false;
    this.broken = true;
    world.spawn("/obj/item/shard", this.getTurf());
    this.playSound("sound/effects/glassbr3.ogg", 70, true);
    this.updateIcon();
    this.triggerAlarm();
  }
  override deconstruct(disassembled = true) {
    this.dump();
    if (!disassembled) {
      world.spawn("/obj/item/shard", this.getTurf());
      this.triggerAlarm();
    }
    this.qdel();
  }
  toggleLock() {
    this.open = !this.open;
    this.updateIcon();
  }
  override async attackBy(item: Item, user: Mob) {
    const id = (item as Item & { getId?(): unknown }).getId?.();
    if (id && !this.broken && this.openable) {
      if (this.allowed(user)) {
        user.toChat(`<span class='notice'>You ${this.open ? "close" : "open"} ${e(this.name)}.</span>`);
        this.toggleLock();
      } else user.toChat("<span class='warning'>Access denied.</span>");
      return true;
    }
    if (item.isTool("welder") && user.intent === "help" && !this.broken) {
      if (this.objIntegrity >= this.maxIntegrity) return user.toChat(`<span class='warning'>${e(this.name)} is already in good condition!</span>`), true;
      user.toChat(`<span class='notice'>You begin repairing ${e(this.name)}.</span>`);
      if (await item.useTool(this, user, 40, 50)) {
        this.objIntegrity = this.maxIntegrity;
        this.updateIcon();
        user.toChat(`<span class='notice'>You repair ${e(this.name)}.</span>`);
      }
      return true;
    }
    // only the lab cage and player-made cases (no alarm) can be crowbarred
    if (!this.alert && item.isTool("crowbar") && this.openable) {
      if (this.broken) {
        if (this.showpiece) user.toChat("<span class='notice'>Remove the displayed object first.</span>");
        else {
          user.toChat("<span class='notice'>You remove the destroyed case</span>");
          this.qdel();
        }
        return true;
      }
      user.toChat(`<span class='notice'>You start to ${this.open ? "close" : "open"} ${e(this.name)}.</span>`);
      if (await item.useTool(this, user, 20)) {
        user.toChat(`<span class='notice'>You ${this.open ? "close" : "open"} ${e(this.name)}.</span>`);
        this.toggleLock();
      }
      return true;
    }
    if (this.open && !this.showpiece) {
      if (user.transferItemTo(item, this)) {
        this.showpiece = item;
        user.toChat(`<span class='notice'>You put ${e(item.name)} on display</span>`);
        this.updateIcon();
      }
      return true;
    }
    if (this.glassFix && item instanceof Stack && item.isType("/obj/item/stack/sheet/glass") && this.broken) {
      if (item.amount < 2) return user.toChat("<span class='warning'>You need two glass sheets to fix the case!</span>"), true;
      user.toChat(`<span class='notice'>You start fixing ${e(this.name)}...</span>`);
      if ((await user.doAfter(20, this)) && item.use(2)) {
        this.broken = false;
        this.density = true;
        this.objIntegrity = this.maxIntegrity;
        this.updateIcon();
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    user.changeNextMove(8);
    if (this.showpiece && (this.broken || this.open)) {
      user.toChat("<span class='notice'>You deactivate the hover field built into the case.</span>");
      log(LogCategory.Attack, `${user.userkey} deactivated the hover field of ${this.name}`);
      this.dump();
      return true;
    }
    if (!user.adjacent(this)) return false;
    user.visibleMessage(`<span class='danger'>${e(user.name)} kicks the display case.</span>`);
    log(LogCategory.Attack, `${user.userkey} kicked ${this.name}`);
    this.takeDamage(2);
    return true;
  }
  override destroy() {
    this.electronics?.qdel();
    this.showpiece?.qdel();
    this.electronics = this.showpiece = null;
    super.destroy();
  }
}

/** The wooden chassis a case is built on */
export class DisplayCaseChassis extends Structure {
  override type = "/obj/structure/displaycase_chassis";
  override density = false;
  electronics: AirlockElectronics | null = null;
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      user.toChat(`<span class='notice'>You start disassembling ${e(this.name)}...</span>`);
      if (await item.useTool(this, user, 30)) {
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        world.spawn("/obj/item/stack/sheet/mineral/wood", this.getTurf(), { amount: 5 });
        this.qdel();
      }
      return true;
    }
    if (item instanceof AirlockElectronics) {
      user.toChat(`<span class='notice'>You start installing the electronics into ${e(this.name)}...</span>`);
      if ((await user.doAfter(30, this)) && user.transferItemTo(item, this)) {
        this.electronics = item;
        user.toChat("<span class='notice'>You install the airlock electronics.</span>");
      }
      return true;
    }
    if (item instanceof Stack && item.isType("/obj/item/stack/sheet/glass")) {
      if (item.amount < 10) return user.toChat("<span class='warning'>You need ten glass sheets to do this!</span>"), true;
      user.toChat(`<span class='notice'>You start adding ${e(item.name)} to ${e(this.name)}...</span>`);
      if (!(await user.doAfter(20, this)) || !item.use(10)) return true;
      const d = world.spawn<DisplayCase>("/obj/structure/displaycase", this.getTurf());
      if (this.electronics) {
        this.electronics.forceMove(d);
        d.electronics = this.electronics;
        if (this.electronics.oneAccess) d.reqOneAccess = [...this.electronics.accesses];
        else d.reqAccess = [...this.electronics.accesses];
        this.electronics = null;
      }
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- trophy cases and their persistence (SSpersistence trophies) ----
interface TrophyData {
  path: string;
  message: string;
  placer_key: string;
}
const SAVE = path.join(DATA, "runtime/trophy_items.json");
let savedTrophies: TrophyData[] | null = null;
function trophies(): TrophyData[] {
  if (savedTrophies) return savedTrophies;
  try {
    const d = readJson(SAVE) as { data?: TrophyData[] };
    savedTrophies = Array.isArray(d.data) ? d.data : [];
  } catch {
    savedTrophies = [];
  }
  return savedTrophies;
}

export class TrophyCase extends DisplayCase {
  override type = "/obj/structure/displaycase/trophy";
  placerUserkey = "";
  addedRoundstart = true;
  isLocked = true;
  override alert = true;
  override openable = false;
  override async attackBy(item: Item, user: Mob) {
    // no telekinetic museology
    if (!user.adjacent(this)) return true;
    if (user.intent === "harm") return super.attackBy(item, user);
    if (user.held.some((h) => h?.isType("/obj/item/key/displaycase"))) {
      if (this.addedRoundstart) {
        this.isLocked = !this.isLocked;
        user.toChat(`You ${!this.isLocked ? "un" : ""}lock the case.`);
      } else user.toChat("<span class='warning'>The lock is stuck shut!</span>");
      return true;
    }
    if (this.isLocked) return user.toChat("<span class='warning'>The case is shut tight with an old fashioned physical lock. Maybe you should ask the curator for the key?</span>"), true;
    if (!this.addedRoundstart) return user.toChat("<span class='warning'>You've already put something new in this case!</span>"), true;
    if (cargoBlacklisted(item)) return user.toChat(`<span class='warning'>The case rejects the ${e(item.name)}!</span>`), true;
    if (!user.transferItemTo(item, this)) return user.toChat(`<span class='warning'>${e(item.name)} is stuck to your hand, you can't put it in the ${e(this.name)}!</span>`), true;
    if (this.showpiece) {
      user.toChat(`<span class='notice'>You press a button, and ${e(this.showpiece.name)} descends into the floor of the case.</span>`);
      this.showpiece.qdel();
    }
    user.toChat(`<span class='notice'>You insert ${e(item.name)} into the case.</span>`);
    this.showpiece = item;
    this.addedRoundstart = false;
    this.placerUserkey = user.userkey ?? "";
    this.trophyMessage = item.desc ?? "";
    this.updateIcon();
    user.client?.openWindow({ id: `textinput:trophy${this.id}`, kind: "textinput", title: "Trophy Plaque", width: 340, height: 180, data: { ui: "trophycase", action: "plaque", arg: "text", extra: { case: this.id }, prompt: "What would you like the plaque to say? Default value is item's description.", maxLength: 256 } });
    this.saveTrophy();
    return true;
  }
  setPlaque(user: Mob, text: string) {
    const t = text.replace(/[<>]/g, "").trim();
    if (!t || this.addedRoundstart || this.placerUserkey !== (user.userkey ?? "")) return;
    if (!user.adjacent(this)) return user.toChat("<span class='warning'>You are too far to set the plaque's text!</span>");
    this.trophyMessage = t;
    user.toChat("<span class='notice'>You set the plaque's text.</span>");
    this.saveTrophy();
  }
  /** SaveTrophy() */
  saveTrophy() {
    if (this.addedRoundstart || !this.showpiece) return;
    const list = trophies();
    const prior = list.findIndex((t) => t.placer_key === this.placerUserkey && t.path === this.showpiece!.type && (t as TrophyData & { case?: number }).case === this.id);
    const entry = { path: this.showpiece.type, message: this.trophyMessage, placer_key: this.placerUserkey, case: this.id };
    if (prior >= 0) list[prior] = entry;
    else list.push(entry);
  }
  /** dump(): last round's trophies are only replicas, and crumble when taken out */
  override dump() {
    if (!this.showpiece) return;
    if (this.addedRoundstart) {
      this.visibleMessage(`<span class='danger'>The ${e(this.showpiece.name)} crumbles to dust!</span>`);
      world.spawn("/obj/effect/decal/cleanable/ash", this.getTurf());
      this.showpiece.qdel();
      this.showpiece = null;
      this.updateIcon();
      return;
    }
    super.dump();
  }
}
registerUI("trophycase", (p, _action, params) => {
  const c = world.get(Number(params.case));
  if (c instanceof TrophyCase && p.mob) c.setPlaque(p.mob, String(params.text ?? ""));
});

/** SetUpTrophies(): each empty trophy case gets a replica of something saved in an earlier round */
export function setUpTrophies() {
  const pool = [...trophies()];
  for (const t of [...world.instancesOf(TrophyCase)]) {
    if (t.showpiece || !pool.length) continue;
    t.addedRoundstart = true;
    const data = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    if (!data?.path || !typeExists(data.path)) continue;
    const dummy = world.spawn<Item>("/obj/item/showpiece_dummy", t);
    dummy.name = String(initial(data.path, "name") ?? dummy.name);
    dummy.icon = String(initial(data.path, "icon") ?? dummy.icon).replace(/\.dmi$/, "");
    dummy.iconState = String(initial(data.path, "iconState") ?? "");
    t.showpiece = dummy;
    t.trophyMessage = data.message;
    t.placerUserkey = data.placer_key;
    t.updateIcon();
  }
}
world.events.on("roundStart", () => setUpTrophies());
/** CollectTrophies(): written out at the end of the round, duplicates removed */
world.events.on("roundEnd", () => {
  if (process.env.VMSTATION_ENV === "testing") return;
  const seen = new Set<string>();
  const data = trophies().filter((t) => {
    const k = `${t.path}-${t.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).map(({ path: p, message, placer_key }) => ({ path: p, message, placer_key }));
  try {
    fs.mkdirSync(path.dirname(SAVE), { recursive: true });
    fs.writeFileSync(SAVE, JSON.stringify({ data }));
  } catch (err) {
    log(LogCategory.Game, `couldn't save trophies: ${err}`);
  }
});

registerType("/obj/structure/displaycase", DisplayCase);
registerType("/obj/structure/displaycase_chassis", DisplayCaseChassis);
registerType("/obj/structure/displaycase/trophy", TrophyCase);
